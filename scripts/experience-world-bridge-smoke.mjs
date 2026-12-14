// Isolated browser profile and workspace. Providers return deterministic fixtures.
import assert from 'node:assert/strict'
import { createServer, preview } from 'vite'
import { chromium } from 'playwright'
const server = await createServer({ cacheDir: '/tmp/pinax-world-bridge-vite', optimizeDeps: { force: true }, server: { host: '127.0.0.1', port: 5207, strictPort: true }, logLevel: 'error' })
await server.listen()
let browser, production
try {
  browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1520, height: 1024 } })
  page.setDefaultTimeout(10000)
  const source = '桌上放着钥匙。'
  let images = 0, proposals = 0
  await page.route('**/*', async route => {
    const request = route.request()
    if (request.url().includes('/images/generations')) {
      images++
      return route.fulfill({ json: { data: [{ b64_json: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jWioAAAAASUVORK5CYII=' }] } })
    }
    if (request.method() !== 'POST' || !request.postData()?.includes('submit_world_turn')) return route.fallback()
    proposals++
    const input = { summary: source, mutations: [
      { op: 'entity', id: 'room', kind: 'place', name: '门厅' }, { op: 'entity', id: 'key', kind: 'item', name: '钥匙' },
      { op: 'connect', id: 'on-table', kind: 'located-at', fromId: 'key', toId: 'room' }
    ] }
    const events = [{ type: 'step.start', stepId: 'world' }, { type: 'tool.input.delta', callId: 'c1', input },
      { type: 'tool.call', callId: 'c1', toolName: 'submit_world_turn' }, { type: 'step.finish', finishReason: 'tool_calls' }]
    return route.fulfill({ contentType: 'text/event-stream', body: events.map(event => 'data: ' + JSON.stringify({ schemaVersion: 1, ...event })).join('\n\n') + '\n\n' })
  })
  await page.goto('http://127.0.0.1:5207/experience')
  await page.waitForSelector('.input-area')
  await page.evaluate(async source => {
    const pinia = document.querySelector('#app').__vue_app__.config.globalProperties.$pinia
    const world = pinia._s.get('world'), store = pinia._s.get('game')
    await world.ensureActiveWorldbook()
    store.createSession({ title: '原会话' })
    const books = await import('/src/services/writing/writingBooksRepository.js')
    books.saveWritingBooks([{ id: 'novel', title: '门厅', worldbookId: world.activeWorldbook?.id, chapters: [{ id: 'ch', title: '第一章', content: source }] }])
    const cfg = await import('/src/services/media/imageProviderConfigStore.js')
    const image = cfg.saveImageProviderConfig({ name: 'fixture', type: 'openai_dalle', baseUrl: window.location.origin + '/image-fixture', defaultModel: 'fixture' })
    cfg.saveSelectedImageProviderConfigId(image.id)
  }, source)
  await page.getByText('从小说开始体验', { exact: true }).click()
  await page.getByRole('combobox', { name: '作品', exact: true }).selectOption('novel')
  await page.getByLabel('开场章节').selectOption('ch')
  await page.getByRole('button', { name: '预览开场' }).click()
  const bridge = page.locator('details').filter({ has: page.locator('summary', { hasText: '从小说开始体验' }) }).last()
  await Promise.race([page.getByRole('button', { name: '使用此开场' }).waitFor(), bridge.getByRole('status').waitFor().then(async () => { throw new Error(await bridge.innerText()) })])
  assert.equal(proposals, 1)
  await page.getByRole('button', { name: '使用此开场' }).click()
  await page.getByRole('button', { name: '将最近进展提交为本书候选事实' }).click()
  await page.getByText('已送至本书事实账本的候选列表').waitFor()
  await page.getByText('体验配图', { exact: true }).click()
  const item = page.getByRole('checkbox', { name: '物品', exact: true })
  assert.equal(await item.isChecked(), false)
  await item.check()
  const generate = page.getByRole('button', { name: '查看或生成配图' })
  await generate.click()
  await page.getByRole('img', { name: '钥匙' }).waitFor()
  await generate.click()
  await generate.waitFor()
  assert.equal(images, 1)
  await page.reload()
  await page.getByText('体验配图', { exact: true }).click()
  assert.equal(await item.isChecked(), true)
  await generate.click()
  await page.getByRole('img', { name: '钥匙' }).waitFor()
  assert.equal(images, 1)
  const ledger = await page.evaluate(async source => {
    const { readSettlementHeads, applyChapterFactChange } = await import('/src/services/worldbook/chapterFactSettlement.js')
    const { readForeshadowProposals } = await import('/src/services/worldbook/foreshadowProposals.js')
    const { withLedgerDb } = await import('/src/services/memory/ledger/ledgerDb.js')
    const { adoptProposal } = await import('/src/services/memory/ledger/factLedger.js')
    const { createAuthoringRunRepositoryAdapters } = await import('/src/services/agents/authoring/authoringRunRepositories.js')
    const scope = { domain: 'book', bookId: 'novel' }
    const context = { bookId: 'novel', chapter: '第一章', source, ledger: '' }
    const readRevision = async () => (await createAuthoringRunRepositoryAdapters().readProjectContext({ target: { projectId: 'novel', chapterId: 'ch' } })).dependencyRevisions['author-note:ledger:novel']
    const before = await readRevision()
    const [candidate] = readForeshadowProposals({ proposals: [{ action: 'add-fact', subject: '钥匙', predicate: '位于', object: '桌上', quote: source }] }, context)
    if ((await readSettlementHeads('novel')).length) throw new Error('未采纳提议不应该创建正式事实')
    const accepted = await applyChapterFactChange(context, candidate)
    const replay = await applyChapterFactChange(context, candidate)
    if (accepted.proposal.id !== replay.proposal.id) throw new Error('重复提交创建了多份候选')
    const decision = await withLedgerDb(db => adoptProposal(db, { scope, proposalId: accepted.proposal.id, commandId: 'smoke-adopt', actorRef: 'smoke' }))
    if (!decision.ok) throw new Error(decision.reason)
    const heads = await readSettlementHeads('novel')
    const [retirement] = readForeshadowProposals({ proposals: [{ action: 'retire-fact', factVersionId: heads[0].factVersionId, quote: source }] }, { ...context, heads })
    const after = await readRevision()
    await applyChapterFactChange(context, retirement)
    return { original: before, adopted: after, count: (await readSettlementHeads('novel')).length }
  }, source)
  assert.notEqual(ledger.original, ledger.adopted)
  assert.equal(ledger.count, 0)
  const graphJson = await page.evaluate(async () => {
    const { inspectInteractiveStory } = await import('/src/services/experience/interactiveStory.js')
    const graph = { title: '钥匙', start: 'hall', flags: { key: false }, nodes: [
      { id: 'hall', text: '门厅', choices: [
        { label: '拾起钥匙', to: 'hall', when: { key: false }, set: { key: true } },
        { label: '开门', to: 'exit', when: { key: true } }] },
      { id: 'exit', text: '走出门厅。</script>', choices: [] }] }
    const invalid = structuredClone(graph)
    invalid.nodes[0].choices.push({ ...invalid.nodes[0].choices[1], label: '打开门' })
    try { inspectInteractiveStory(invalid); throw new Error('漏检重复选项') }
    catch (error) { if (!error.message.includes('相同的结果')) throw error }
    const result = inspectInteractiveStory(graph)
    if (result.states !== 3 || result.scenes !== 2) throw new Error('状态数量有误')
    return JSON.stringify(graph)
  })
  production = await preview({ preview: { host: '127.0.0.1', port: 5208, strictPort: true }, logLevel: 'error' })
  const built = await browser.newPage()
  await built.goto('http://127.0.0.1:5208/experience')
  await built.getByRole('button', { name: '更多体验设置' }).click()
  const transfer = built.waitForEvent('download')
  await built.locator('input[type=file][accept*="json"]').first().setInputFiles({ name: 'hall.json', mimeType: 'application/json', buffer: Buffer.from(graphJson) })
  const download = await transfer
  const chunks = []
  for await (const chunk of await download.createReadStream()) chunks.push(chunk)
  const html = Buffer.concat(chunks).toString('utf8')
  const offline = await browser.newPage()
  await offline.context().setOffline(true)
  await offline.setContent(html)
  await offline.getByRole('button', { name: '拾起钥匙' }).click()
  await offline.getByRole('button', { name: '开门' }).click()
  assert.equal(await offline.locator('p').innerText(), '走出门厅。</script>')
  await offline.getByRole('button', { name: '从头体验' }).click()
  await offline.getByRole('button', { name: '拾起钥匙' }).waitFor()
  process.stdout.write('PASS book opening preview, confirmed session, candidate fact, session illustration preference reload cache and offline branching HTML\n')
} finally { await browser?.close(); if (production) await new Promise(resolve => production.httpServer.close(resolve)); await server.close() }
