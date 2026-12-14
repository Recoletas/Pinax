// No Electron window or model account. Use the real renderer store and
// editor transactions with only the synchronous IPC transport in-process.
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { chmodSync, copyFileSync, cpSync, mkdtempSync, mkdirSync, readFileSync, statSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createServer } from 'vite'
import { createPinia, setActivePinia } from 'pinia'
import { effectScope, ref } from 'vue'
import { createKernelProjectHost } from '../server/services/dataKernel/projectHost.mjs'
import { checkStoryTime } from '../server/services/dataKernel/storyTime.mjs'
import { kernelManuscript } from '../electron/projects/kernelManuscript.mjs'
import { createProjectService } from '../electron/projects/projectService.mjs'
import { closeProjectDatabase, openProjectDatabase } from '../electron/projects/projectDatabase.mjs'
import { hashText } from '../electron/projects/projectFiles.mjs'
import { stableMigrationId } from '../electron/migration/legacyProjectConverter.mjs'
import { kernelReviewProject, openKernelToolChannel } from '../electron/harness/kernelTools.mjs'
import { requestTool } from '../electron/harness/toolSocket.mjs'
import { createWritingBlockHistoryEntry } from '../shared/writingBlockHistoryContract.js'

const temp = mkdtempSync(join(tmpdir(), 'pinax-editor-kernel-'))
const vite = await createServer({ configFile: false, cacheDir: join(temp, 'vite'), optimizeDeps: { noDiscovery: true, include: [] },
  server: { middlewareMode: true, hmr: false, watch: null } })
const host = createKernelProjectHost({ userRoot: join(temp, 'author'), scanIntervalMs: 0 })
const desktop = createProjectService()
const app = Object.assign(new EventEmitter(), { getPath: () => temp })
const sender = Object.assign(new EventEmitter(), { id: 1, isDestroyed: () => false, send: () => {} })
const projectId = 'fiction'
const root = join(temp, projectId)
const read = path => readFileSync(join(root, path), 'utf8')
const write = (path, data) => writeFileSync(join(root, path), typeof data === 'string' ? data : JSON.stringify(data))
const dispatch = (kind, operation, input) => {
  const result = host.dispatch(kind, { operation, input, projectId })
  assert.ok(result.ok, result.error?.message)
  return result.value
}
const query = (operation, input) => dispatch('query', operation, input)
const load = path => vite.ssrLoadModule('/src/' + path + '.js')
const storage = new Map()
globalThis.localStorage = { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) }
globalThis.pinaxDesktop = { kernel: { query: input => host.dispatch('query', input), command: input => host.dispatch('command', input) }, project: { manuscript: input => kernelManuscript(host, input) } }
try {
  for (const path of ['.pinax', 'manuscript', 'narrative', 'documents']) mkdirSync(join(root, path), { recursive: true })
  write('.pinax/project.json', { schemaVersion: 1, projectId, name: '雾港' })
  write('manuscript/order.json', { volumes: [], chapters: ['one', 'two'].map((chapterId, i) => ({
    chapterId, title: ['来信', '晨雾'][i], relativePath: 'manuscript/' + chapterId + '.md'
  })) })
  const first = '城门关了。\r\n\r\n船还在水面上。'
  const second = '天亮了。\n\n林舟推开门。'
  write('manuscript/one.md', first)
  write('manuscript/two.md', second)
  write('documents/info.md', '档案记载：旧渡口有钟。')
  write('narrative/outline.json', { nodes: [{ id: 'beat', title: '晨雾', intent: '相遇' }], edges: [] })
  assert.ok(host.open(root).ok)
  const [doc] = query('document.list')
  assert.equal(doc.title, 'info.md')
  const readDoc = id => host.dispatch('query', { projectId, operation: 'document.read', input: { id, expectedHash: doc.contentHash } })
  assert.equal(readDoc('manuscript/two.md').error.code, 'NOT_FOUND')
  assert.equal(readDoc(doc.id).ok, true)
  const character = { id: 'lin', title: '林舟', aliases: ['小舟'], tags: ['人物', '商人'], type: 'entity', status: 'canon',
    updatedAt: '2026-01-01T00:00:00Z', profile: { age: 19 }, canonical_facts: '在河边开店。', author_notes: '幕后真相',
    open_questions: '船去哪了', in_universe_notes: '邻居误读', relations: [{ target: 'shop', type: 'owns', covert: true }] }
  dispatch('command', 'object.upsert', { object: character, expectedHash: null })
  const channel = await openKernelToolChannel({ host: '' })
  try {
    const turn = kernelReviewProject(host, host.getActive())
    const priorText = '城门' + '甲'.repeat(1798) + '乙'.repeat(400)
    write('manuscript/one.md', priorText)
    const signal = new AbortController().signal
    assert.equal(turn.chapter('two').text, second)
    channel.begin(turn, { turnId: 'pinned', currentId: 'two', chapters: turn.chapters(), signal })
    const pinned = (action, input) => requestTool(channel.address, { turnId: 'pinned', action, input })
    assert.equal((await pinned('search', { terms: ['城门'] })).results[0].count, 1)
    const downstream = await pinned('search', { terms: ['城门', '推开门'], scope: 'following', anchorChapterId: 'one' })
    assert.equal(downstream.searched, 1)
    assert.deepEqual(downstream.results.map(row => row.count), [0, 1])
    assert.equal(downstream.results[1].excerpts[0].offset, second.indexOf('推开门'))
    assert.equal((await pinned('search', { scope: 'following' })).chapterCount, 0)
    await assert.rejects(pinned('search', { scope: 'following', previousCount: 1 }))
    await pinned('chapter', { chapterId: 'two', around: '天亮了' })
    await pinned('chapter', { chapterId: 'one', around: '甲' })
    assert.deepEqual(turn.passages().map(row => row.locator.matchText), ['天亮了', '城门', '推开门'])
    write('manuscript/two.md', '另一版。')
    write('manuscript/one.md', '新'.repeat(100) + priorText)
    assert.equal(await pinned('chapter', { chapterId: 'two' }), second)
    assert.equal((await pinned('chapter', { chapterId: 'one' })).slice(1800), '乙'.repeat(400))
    assert.deepEqual((await pinned('search', { terms: ['另一版', '新'] })).results.map(r => r.count), [0, 0])
    channel.end()
    assert.equal(kernelReviewProject(host, host.getActive()).chapter('two').text, '另一版。')
    write('manuscript/one.md', first)
    write('manuscript/two.md', second)
    const abort = new AbortController()
    const readTool = turnId => requestTool(channel.address, { turnId, action: 'chapter', input: { chapterId: 'two' } })
    await assert.rejects(readTool('early'), { code: 'TURN_ENDED' })
    channel.begin({ tool: () => second }, { turnId: 'current', chapters: [{ id: 'two' }], signal: abort.signal })
    await assert.rejects(readTool('previous'), { code: 'TURN_ENDED' })
    assert.deepEqual(await Promise.all([readTool('current'), readTool('current')]), [second, second])
    abort.abort()
    await assert.rejects(readTool('current'), { code: 'TURN_ENDED' })
    channel.end()
    await assert.rejects(readTool('current'), { code: 'TURN_ENDED' })
  } finally { await channel.close() }
  const { registerHarness } = await vite.ssrLoadModule('/electron/harness/register.mjs')
  const binary = join(temp, 'agy')
  copyFileSync(new URL('../electron/__tests__/fixtures/kernelHarness.cjs', import.meta.url), binary)
  chmodSync(binary, 0o700)
  writeFileSync(join(temp, 'assistant-installations.json'), JSON.stringify([{ name: 'agy', host: '', binary }]))
  let handler
  registerHarness({ ipcMain: { handle: (_, callback) => { handler = callback } }, trusted: () => true, app,
    kernelHost: host, project: desktop })
  const invoke = (action, options) => handler({ sender }, action, { runtime: '["","agy"]', bookId: projectId,
    chapterId: 'two', sessionId: 'kernel-acp', settings: [{ name: '林舟', content: '过期副本' }], ...options })
  globalThis.pinaxDesktop.chapterReview = invoke
  const reply = await invoke('run', { question: '前文用的是什么词', requestId: 'r1' })
  const viewed = JSON.parse(reply.text)
  assert.equal(viewed.previous.results[0].count, 1, reply.text)
  const [source] = reply.passages
  assert.equal(source.locator.chapterId, 'one')
  assert.equal(source.locator.matchText, '城门')
  assert.equal(source.locator.start, 0)
  assert.equal(source.locator.contentHash, query('manuscript.read', { chapterId: 'one' }).contentHash)
  assert.equal(source.excerpt, first.replaceAll('\r\n', '\n'))
  assert.equal(viewed.previous.chapterCount, 1)
  assert.equal(viewed.current, second)
  assert.equal(viewed.prior.text, first.replaceAll('\r\n', '\n'))
  assert.match(JSON.stringify(viewed.settings), /在河边开店/u)
  assert.doesNotMatch(reply.text, /幕后真相|船去哪了|邻居误读|过期副本/u)
  assert.equal(viewed.root, undefined)
  assert.ok(viewed.invalid.error)
  assert.ok(viewed.edit.error)
  assert.equal(reply.edits, undefined)
  const revised = await invoke('run', { question: '调整动作', requestId: 'r2', previousMessageId: 'r1', permission: { mode: 'review' } })
  assert.equal(revised.sessionState, 'warm-reused')
  assert.equal(revised.edits[0].before, '推开门')
  assert.equal(revised.edits[0].source.offset, second.indexOf('推开门'))
  assert.equal(read('manuscript/two.md'), second)
  const report = await invoke('run', { question: '', requestId: 'review1' })
  assert.equal(report.findings[0].sourceRefs[0].line, 3)
  assert.equal((await invoke('list'))[0].stale, false)
  write('manuscript/two.md', '改动')
  assert.equal((await invoke('list'))[0].stale, true)
  write('manuscript/one.md', '\uFEFF来信。\r\n七点四十分，林舟动身离开书屋。')
  write('manuscript/two.md', '从书屋到渡口步行至少要三十五分钟。\n八点整，渡船开走。')
  {
    const { actual, missing, truncated, invented, guessed } = JSON.parse((await invoke('run', {
      question: '核算渡船', sessionId: 'check-time', requestId: 'ferry'
    })).text)
    assert.equal(actual.status, 'late')
    assert.equal(actual.slackMinutes, -15)
    assert.equal(actual.latestDeparture, '07:25')
    assert.equal(actual.sources[0].offset, 4)
    assert.equal(actual.sources[0].sourceRevision, query('manuscript.read', { chapterId: 'one' }).contentHash)
    assert.equal(missing.status, 'insufficient')
    assert.equal(missing.availableMinutes, 20)
    assert.equal(truncated.status, 'insufficient')
    assert.deepEqual(truncated.sources.map(row => row.role), ['departure', 'deadline'])
    assert.ok(invented.error && guessed.error)
    // The protocol above covers file bindings. Exercise time expressions in memory.
    const trip = (departure, deadline, duration) => {
      const cite = quote => ({ chapterId: 'two', quote })
      return checkStoryTime({ departure: cite(departure), deadline: cite(deadline), duration: cite(duration) },
        () => ({ text: [departure, deadline, duration].join('，') }))
    }
    assert.equal(trip('夜里十一点五十分', '次日零点十分', '一刻钟').slackMinutes, 5)
    assert.equal(trip('晚上十一点出发', '次日一点到港', '船程两小时').latestDeparture, '23:00')
    assert.equal(trip('下午四点出门', '五点钟开船', '大约三十五分钟').status, 'insufficient')
    assert.equal(trip('23:50', '00:10', '十分钟').status, 'insufficient')
    assert.equal(trip('7:30', '08:00', '最快半小时').status, 'possible')
    assert.equal(trip('7:35', '8:00', '最多三十五分钟').status, 'insufficient')
    assert.equal(trip('下午两点半', '16:00', '一个半小时').slackMinutes, 0)
  }
  write('manuscript/one.md', first)
  write('manuscript/two.md', second)
  const kernel = await load('services/writing/kernelWritingBook')
  const repo = await load('services/writing/writingBooksRepository')
  const { createAuthoringAssistantConversationStore } = await load('services/agents/authoring/authoringAssistantConversationStore')
  const { createAuthoringStoryAgent } = await load('services/agents/storyagent/authoringIntegration')
  const { useAuthoringBookActivation } = await load('composables/useAuthoringBookActivation')
  const { useWorldStore, readWorldbookSnapshot } = await load('stores/worldStore')
  const { getAgentRequestTraces } = await load('services/agents/agentRequestTrace')
  const { readAssistantEditReceipt } = await load('services/storage/kernelAssistantStorage')
  setActivePinia(createPinia())
  const store = useWorldStore()
  const books = { value: [] }, chapters = { value: [] }
  const getBook = () => books.value[0]
  const getChapter = () => getBook().chapters.find(row => row.id === 'two')
  const pageMessages = []
  const page = useAuthoringBookActivation({ books, chapters, notify: message => pageMessages.push(message) })
  let agent
  async function open() {
    kernel.openWritingWorkspace(host.getActive())
    page.acceptPageBooks(repo.loadWritingBooks())
    assert.ok(page.refreshChapterForSelection(projectId, 'two'))
    assert.ok(await store.loadWorldbookForProject(getBook().worldbookId), store.lastError)
    agent = createAuthoringStoryAgent({
      getBook, getChapter, projectId: { value: projectId }, readBooks: repo.loadWritingBooks, getWorldbook: () => store.activeWorldbook,
      getOutline: () => [{ id: 'beat', title: '晨雾', intent: '计划明日登船' }],
      readWorldbookSnapshot, persistCurrent: () => true, readDesktopAssistantChapter: page.refreshChapterForSelection,
      persistDesktopAssistantEdit: page.persistDesktopAssistantEdit, publishBooks: page.acceptPageBooks,
      publishWorldbook: value => store.publishPersistedWorldbook(value)
    })
  }
  await open()
  assert.ok(getChapter().editorDocument?.content.length)
  {
    const { openSettlementLedger, chapterEvidence, readSettlementChapter,
      confirmedSettlementHeads, settlementReview, selectedFactEvidence } = await load('services/worldbook/settlementLedger')
    const { readForeshadowProposals } = await load('services/worldbook/foreshadowProposals')
    const { useSettlementLedger } = await load('composables/useSettlementLedger')
    const { readChapterWritingDirection } = await load('services/agents/context/projectWritingContextReaders')
    const { ledger, save } = useSettlementLedger(store, () => store.activeWorldbook)
    assert.equal(ledger.value.exists, false)
    const old = ledger.value
    await save({}, ['foreshadow'])
    await assert.rejects(save({}, ['foreshadow'], old), { code: 'CONFLICT' })
    assert.equal(ledger.value.exists, true)
    const clue = { fid: '钥匙', content: '林舟丢过一把钥匙', plantedAt: '来信', dueBy: '晨雾', status: 'open' }
    await save({ foreshadow: [clue, { ...clue, fid: 'paid', status: 'paid', content: '旧债已清' }] }, ['foreshadow'])
    assert.equal(ledger.value.rows[0].fid, '钥匙')
    const handoff = { chapterId: 'one', handoffRevision: readSettlementChapter('one').contentHash, handoff: ['寻找暗仓', '对照船期', '询问船主'] }
    await save({ ...handoff, chapterCard: { summary: '城门关闭' } }, ['chapterCard', 'handoff'])
    const current = () => query('narrative.read', { kind: 'ledger' }).data
    assert.equal(current().foreshadow[0].due.chapterId, 'two')
    const id = current().foreshadow[0].id
    assert.equal(current().chapterCards[0].summary, '城门关闭')
    assert.equal(query('assistant.findSettings', { query: '暗仓', review: true }).length, 0)
    assert.equal(query('object.directory', {}).length, 1)
    const compose = (target, question) => readChapterWritingDirection(projectId, store.activeWorldbook, target, second, 0, question)
    assert.doesNotMatch(compose('one', '参考线索续写'), /寻找暗仓/u)
    const activePrompt = compose('two', '参考线索续写')
    assert.match(activePrompt, /林舟丢过一把钥匙/u)
    assert.match(activePrompt, /寻找暗仓/u)
    assert.doesNotMatch(activePrompt, /旧债已清/u)
    const prompt = async (question, requestId, previousMessageId) => JSON.parse((await invoke('run',
      { requestId, previousMessageId, sessionId: 'writing', question, writingDirection: '伪造的创作方向', cursor: 0 })).text).prompt
    const actual = await prompt('参考线索续写', 'write1')
    assert.ok(actual.includes(activePrompt), actual)
    const order = read('manuscript/order.json')
    write('manuscript/order.json', order.replace('晨雾', '雾里的钟'))
    assert.match(await prompt('参考线索续写', 'changedTitle'), /预计回收 雾里的钟/u)
    assert.equal(openSettlementLedger(store.activeWorldbook).rows[0].dueBy, '雾里的钟')
    write('manuscript/order.json', order)
    write('manuscript/one.md', '改稿。\n' + first)
    await assert.rejects(save({ ...handoff, handoff: ['新的交接', '对照船期', '询问船主'] }, ['handoff']), {
      code: 'CONFLICT', details: { field: 'handoffRevision', chapterId: 'one' }, message: /^本章已修改/u
    })
    assert.deepEqual(current().chapterCards[0].handoff, handoff.handoff)
    assert.equal(query('assistant.continuity', { mode: 'impact', chapterId: 'one', query: '完全无关' }).total, 0)
    assert.equal(query('assistant.continuity', { mode: 'impact', chapterId: 'one', query: '船主' }).total, 1)
    assert.match(await prompt('参考线索续写', 'changedSource'), /上章已修改/u)
    assert.equal(query('assistant.continuity', { mode: 'impact', chapterId: 'one' }).recheck[0].kind, 'handoff')
    write('manuscript/one.md', first)
    const lookup = await prompt('查前几章我看看', 'write2', 'write1')
    assert.doesNotMatch(lookup, /林舟丢过一把钥匙|寻找暗仓|伪造的创作方向/u)
    assert.match(await prompt('查完前文再续写', 'continue'), /寻找暗仓/u)
    await save({ foreshadow: [{ ...clue, status: 'paid' }] }, ['foreshadow'])
    assert.equal(current().foreshadow[0].id, id)
    assert.doesNotMatch(await prompt('参考线索续写', 'write3', 'write2'), /林舟丢过一把钥匙/u)
    const chapter = readSettlementChapter('two')
    const [fact] = readForeshadowProposals({ proposals: [{ action: 'add-fact', subject: '林舟', predicate: '打开', object: '店门', quote: '林舟推开门。' }] },
      { bookId: projectId, chapter: '晨雾', source: second, ledger: ledger.value.foreshadowText })
    const evidence = chapterEvidence(chapter, second, fact)
    await save({ fact, evidence }, ['facts'])
    const candidate = current().facts[0]
    assert.equal(candidate.status, 'candidate')
    assert.deepEqual(query('assistant.continuity', { chapterId: 'two' }).facts, [])
    write('manuscript/two.md', '原稿换过了')
    await assert.rejects(save({ fact: { action: 'confirm', id: candidate.id }, evidence }, ['facts']), { code: 'CONFLICT' })
    assert.equal(current().facts[0].status, 'candidate')
    write('manuscript/two.md', second)
    await save({ fact: { action: 'confirm', id: candidate.id }, evidence }, ['facts'])
    await save({ remove: 'paid' }, ['foreshadow'])
    assert.equal(current().facts[0].status, 'confirmed')
    {
      const { entityLedger } = await load('services/worldbook/ledgerPerspective')
      const { createAuthoringRunRepositoryAdapters } = await load('services/agents/authoring/authoringRunRepositories')
      const adapter = createAuthoringRunRepositoryAdapters({ projectId, chapterId: 'two' })
      const priorChapter = createAuthoringRunRepositoryAdapters({ projectId, chapterId: 'one' })
      const role = (storyAt, scope = adapter) => scope.readViewpointKnowledge({ projectId, worldbookId: projectId, actorId: 'lin', storyAt })
      const event = attrs => save({ fact: { action: 'record-knowledge', id: candidate.id, event: { objectId: 'lin', ...attrs } }, evidence }, ['facts'])
      let panel
      const stop = entityLedger()({ book: getBook(), worldbook: store.activeWorldbook, entry: store.activeWorldbook.entries.find(x => x.id === 'lin') },
        result => { panel = result }, error => { throw error })
      assert.deepEqual(await role(4), [])
      await save({ fact: { action: 'link-object', id: candidate.id, objectIds: ['lin'] } }, ['facts'])
      assert.equal(panel.facts.items[0].id, candidate.id)
      assert.deepEqual(panel.knowledge.items, [])
      await assert.rejects(event({ kind: 'belief', belief: 'confirmed', storyAt: 3 }), { code: 'INVALID_NARRATIVE_SCHEMA' })
      await assert.rejects(event({ kind: 'known', channel: 'heard', objectId: 'unknown', storyAt: 3 }), { code: 'INVALID_INPUT' })
      await event({ kind: 'known', channel: 'witnessed', storyAt: 4 })
      assert.equal(panel.knowledge.items[0].channel, 'witnessed')
      assert.equal(panel.knowledge.items[0].knownAt, 4)
      assert.equal(panel.knowledge.items[0].belief, null)
      assert.deepEqual(await role(4, priorChapter), [])
      assert.equal((await role(4))[0].predicate, candidate.predicate)
      const reassigned = current()
      reassigned.facts[0].predicate = '烧毁了'
      const rejected = host.dispatch('command', { projectId, operation: 'narrative.save', input: { kind: 'ledger', data: reassigned,
        expectedHash: query('narrative.read', { kind: 'ledger' }).contentHash } })
      assert.equal(rejected.error.code, 'INVALID_INPUT')
      write('manuscript/two.md', '新标题\n' + second)
      const staleEvents = settlementReview(ledger.value, 'two')
      assert.equal(staleEvents.records.length, 0)
      const shared = staleEvents.pending[0]
      assert.equal(shared.state, 'recheck')
      assert.equal(shared.sharedEvents[0].objectId, 'lin')
      assert.equal(await role(4), null)
      const confirmBoth = { action: 'reconfirm', id: candidate.id, includeSharedKnowledge: true }
      await save({ fact: confirmBoth, evidence: shared.evidence }, ['facts'])
      assert.deepEqual(current().facts[0].knowledge[0], { ...shared.sharedEvents[0], ...shared.evidence })
      assert.equal((await role(4))[0].channel, 'witnessed')
      write('manuscript/two.md', second)
      await save({ fact: confirmBoth, evidence }, ['facts'])
      await event({ kind: 'belief', belief: 'forgotten', storyAt: 10 })
      await event({ kind: 'belief', belief: 'disputed', storyAt: 7 })
      assert.deepEqual(panel.knowledge.items, [])
      assert.deepEqual(await role(2), [])
      assert.equal((await role(7))[0].belief, 'disputed')
      assert.deepEqual(await role(10), [])
      const record = await adapter.readProjectContext({ target: { projectId, chapterId: 'two' }, document: {}, worldbook: store.activeWorldbook })
      assert.equal(record.dependencyRevisions['author-note:ledger:' + projectId], ledger.value.contentHash)
      const [early, aware, uncertain, forgotten] = JSON.parse((await invoke('run', {
        question: '核对林舟见闻', sessionId: 'actor', requestId: 'seen'
      })).text)
      assert.deepEqual(early.knowledge, [])
      assert.equal(aware.knowledge[0].source.quote, '林舟推开门。')
      assert.equal(uncertain.knowledge[0].belief, 'disputed')
      assert.deepEqual(forgotten.knowledge, [])
      assert.doesNotMatch(JSON.stringify([early, forgotten]), /推开门|店门/u)
      stop()
      for (const row of current().facts[0].knowledge.reverse()) {
        await save({ fact: { action: 'remove-knowledge', id: candidate.id, eventId: row.id } }, ['facts'])
      }
    }
    const verified = JSON.parse((await invoke('run', { question: '查看结算事实', requestId: 'facts', sessionId: 'facts' })).text)
    for (const name of ['check_continuity', 'read_reference', 'check_story_time']) assert.ok(verified.available.includes(name), name)
    assert.deepEqual(confirmedSettlementHeads(ledger.value, 'one'), [])
    assert.equal(confirmedSettlementHeads(ledger.value, 'two')[0].factVersionId, candidate.id)
    assert.equal(verified.now.facts[0].quote, '林舟推开门。')
    assert.equal(verified.then.facts.length, 0)
    assert.deepEqual(verified.matches, [])
    assert.deepEqual(verified.impact.dependencies, [])
    assert.doesNotMatch(JSON.stringify(verified), /寻找暗仓/u)
    const planning = JSON.parse((await invoke('run', { question: '查看结算事实，比较大纲和下一章计划', requestId: 'compare',
      sessionId: 'facts', previousMessageId: 'facts' })).text)
    assert.equal(planning.impact.dependencies[0].targetChapterId, 'two')
    assert.equal(planning.matches[0].kind, 'outline')
    const lookupAgain = JSON.parse((await invoke('run', { question: '查看结算事实', authorQuestion: '林舟什么时候得知船开走了？',
      requestId: 'factAgain', sessionId: 'facts', previousMessageId: 'compare' })).text)
    assert.deepEqual(lookupAgain.matches, [])
    assert.deepEqual(lookupAgain.impact.dependencies, [])
    const fake = current()
    fake.facts[0].quote = '林舟凭空飞走了。'
    const poisoned = host.dispatch('command', { projectId, operation: 'narrative.save', input: { kind: 'ledger', data: fake,
      expectedHash: query('narrative.read', { kind: 'ledger' }).contentHash } })
    assert.equal(poisoned.error.code, 'ERR_REVIEW_EVIDENCE_REQUIRED')
    write('manuscript/two.md', '标题改了。\n' + second)
    const moved = query('assistant.continuity', { chapterId: 'two' })
    assert.deepEqual(moved.facts, [])
    assert.equal(moved.recheck[0].state, 'recheck')
    assert.equal(moved.recheck[0].offset, evidence.offset + 6)
    assert.deepEqual(confirmedSettlementHeads(ledger.value, 'two'), [])
    const [movedRow] = settlementReview(ledger.value, 'two').pending
    assert.equal(movedRow.state, 'recheck')
    await save({ fact: { action: 'reconfirm', id: candidate.id }, evidence: movedRow.evidence }, ['facts'])
    assert.equal(query('assistant.continuity', { chapterId: 'two' }).facts[0].offset, movedRow.evidence.offset)
    const duplicate = second + second
    write('manuscript/two.md', duplicate)
    const repeated = settlementReview(ledger.value, 'two')
    assert.equal(repeated.pending[0].state, 'ambiguous')
    assert.deepEqual(repeated.pending[0].sharedEvents, [])
    assert.throws(() => selectedFactEvidence('two', second, 6, second.length), /重复/u)
    const selected = selectedFactEvidence('two', duplicate, second.length + 6, duplicate.length)
    await save({ fact: { action: 'reconfirm', id: candidate.id }, evidence: selected }, ['facts'])
    assert.equal(query('assistant.continuity', { chapterId: 'two' }).facts[0].offset, selected.offset)
    write('manuscript/two.md', '门依然紧闭。')
    const disappeared = query('assistant.continuity', { chapterId: 'two' })
    assert.equal(disappeared.recheck[0].state, 'removed')
    assert.doesNotMatch(JSON.stringify(disappeared), /推开门/u)
    write('manuscript/two.md', second)
    await save({ fact: { action: 'reconfirm', id: candidate.id }, evidence }, ['facts'])
    assert.equal(current().foreshadow.length, 1)
    {
      const earlier = readSettlementChapter('one')
      await save({ fact: { action: 'record-fact', subject: '城门', predicate: '状态', object: '已关' },
        evidence: selectedFactEvidence('one', earlier.text, 0, 5) }, ['facts'])
      const id = current().facts.at(-1).id
      await save({ fact: { action: 'record-knowledge', id,
        event: { kind: 'known', channel: 'inferred', objectId: 'lin', storyAt: 1 } }, evidence }, ['facts'])
      const queryImpact = () => query('assistant.continuity', { mode: 'impact', chapterId: 'one', review: true })
      const impact = queryImpact().dependencies
      assert.deepEqual(impact.map(row => [row.kind, row.chapterId]), [['fact', 'one'], ['knowledge', 'two']])
      assert.equal(impact[1].factId, id)
      assert.equal(impact[1].actorId, 'lin')
      assert.equal(impact[1].sourceRevision, evidence.sourceRevision)
      const learned = settlementReview(ledger.value, 'two').records.find(row => row.fact.id === id)
      assert.equal(learned.current, false)
      assert.equal(learned.events[0].quote, evidence.quote)
      assert.deepEqual(query('assistant.continuity', { mode: 'knowledge', actorId: 'lin', chapterId: 'one', storyAt: 3 }).knowledge, [])
      write('manuscript/two.md', '题记\n' + second)
      const newSource = settlementReview(ledger.value, 'two').records.find(row => row.fact.id === id).events[0]
      assert.equal(newSource.state, 'recheck')
      const reconfirm = { action: 'reconfirm-knowledge', id, eventId: newSource.id }
      await save({ fact: reconfirm, evidence: newSource.evidence }, ['facts'])
      assert.deepEqual(current().facts.at(-1).knowledge[0], { ...learned.fact.knowledge[0], ...newSource.evidence })
      assert.equal(current().facts.at(-1).sourceRevision, earlier.contentHash)
      write('manuscript/two.md', '门消失了。')
      assert.equal(queryImpact().recheck[0].factId, id)
      assert.equal(queryImpact().recheck[0].state, 'removed')
      write('manuscript/two.md', second)
      await save({ fact: reconfirm, evidence }, ['facts'])
    }
    const previous = openSettlementLedger(store.activeWorldbook)
    await open()
    assert.throws(() => previous.save({ remove: '钥匙' }, ['foreshadow']), { code: 'PROJECT_CHANGED' })
    assert.equal(read('manuscript/two.md'), second)
  }
  getBook().description = '码头的来信'
  assert.equal(page.saveBooks(), true)
  assert.equal(JSON.parse(read('.pinax/project.json')).description, '码头的来信')
  const permission = { mode: 'review', scope: 'book', worldbook: true, outline: true }
  let run = 0
  const propose = async changes => {
    agent.authorizeDesktop(permission, 'session')
    const prepared = agent.captureDesktopEdit(projectId, 'two', permission, 'session')
    const proposal = await agent.prepareDesktopProposal(changes, prepared, 'test' + ++run)
    return { ...proposal, desktopManuscript: true, desktopProjectId: projectId }
  }
  const change = (kind, targetId, before, after, extra = {}) => ({ kind, targetId, before, after,
    operation: 'replace', field: kind === 'outline' ? 'intent' : 'content', reason: '核对', ...extra })
  const apply = async (proposal, options = {}) => {
    const result = await agent.applyProposal(proposal, { approvedProposalId: proposal.id, ...options })
    assert.ok(result.ok, result.error)
  }
  assert.equal(getBook().chapters[0].wordCount, 10)
  const fromWorker = await propose(revised.edits)
  await apply(fromWorker)
  assert.equal(read('manuscript/two.md'), second.replace('推开门', '轻轻敲门'))
  await apply(readAssistantEditReceipt(fromWorker.id), { undo: true })
  assert.equal(read('manuscript/two.md'), second)
  {
    const pair = await propose([
      change('chapter', 'one', '城门', '南门'),
      change('chapter', 'two', '推开', '关上')
    ])
    const [firstChange, secondChange] = pair.changes.map(row => row.changeId)
    const select = id => ({ changeIds: [id] })
    await apply(pair, select(firstChange))
    assert.equal(read('manuscript/one.md'), first.replace('城门', '南门'))
    assert.equal(read('manuscript/two.md'), second)
    host.close()
    assert.ok(host.open(root).ok)
    await open()
    const resumed = readAssistantEditReceipt(pair.id)
    assert.equal(resumed.receipt.changes.length, 1)
    assert.equal(resumed.changes[1].status, 'pending')
    await assert.rejects(() => apply(resumed, select(secondChange)), /原会话重新授权/u)
    assert.equal(read('manuscript/two.md'), second)
    agent.authorizeDesktop(permission, 'session')
    await apply(resumed, select(secondChange))
    const completed = readAssistantEditReceipt(pair.id)
    assert.equal(completed.receipt.changes.length, 2)
    assert.equal(read('manuscript/two.md'), second.replace('推开', '关上'))
    await assert.rejects(() => apply(pair, select(secondChange)), /其他窗口/u)
    await apply(completed, { undo: true, ...select(secondChange) })
    assert.equal(read('manuscript/two.md'), second)
    assert.equal(read('manuscript/one.md'), first.replace('城门', '南门'))
    await apply(readAssistantEditReceipt(pair.id), { undo: true, ...select(firstChange) })
    assert.equal(read('manuscript/one.md'), first)
  }
  const media = await load('services/media/mediaAssetStore')
  const audio = new Blob(['demo'], { type: 'audio/ogg' })
  const sound = await media.saveMediaAsset({ kind: 'audio', projectId }, { binary: audio })
  assert.equal((await media.getMediaAsset(sound.id)).blob.size, audio.size)
  assert.equal(query('asset.list', { kind: 'media' }).items[0].id, sound.id)
  assert.equal((await media.listMediaBinaryIds()).length, 1)
  assert.deepEqual(await media.loadGeneratedImageLibrary('prose_image_library', { projectId }), [])
  assert.equal(query('asset.list', { kind: 'illustrations' }).contentHash, null)
  const memory = await load('services/memory/memoryCandidates')
  const history = await load('services/memory/memoryHistoryStore')
  const queued = memory.queueMemoryCandidate({ scope: 'project', scopeId: projectId, kind: 'fact',
    sourceRefs: ['chapter:one'], sourceRevision: 'rev1', content: '港口黄昏关门。' })
  assert.equal(queued.queued, true, JSON.stringify(queued))
  assert.equal(memory.confirmMemoryCandidate(queued.candidate.id).authority, 'accepted')
  const memoryPage = await history.readMemoryActivity({ scope: 'project', scopeId: projectId, limit: 1 })
  assert.ok(memoryPage.hasMore)
  assert.equal((await history.readMemoryActivity({ scope: 'project', scopeId: projectId, cursor: memoryPage.nextCursor })).rows[0].operation, 'created')
  assert.equal((await history.collectMemoryHistory()).length, 2)
  const crossed = memory.queueMemoryCandidate({ scope: 'project', scopeId: 'another', content: '跨书内容' })
  assert.equal(crossed.success, false)
  assert.equal(crossed.reason, 'PROJECT_CHANGED')
  assert.equal(crossed.details.field, 'scopeId')
  assert.equal(memory.listMemoryCandidates().length, 1)
  {
    const { selectedRuntime } = await load('composables/useDesktopAssistantRuntime')
    const { createAuthoringKnowledgeAssistant } = await load('composables/useAuthoringKnowledgeAssistant')
    selectedRuntime.value = { name: 'agy', id: '["","agy"]' }
    const create = scope => scope.run(() => createAuthoringKnowledgeAssistant({
      projectId: ref(projectId), agentEngine: agent,
      desktopContext: () => ({ bookId: projectId, chapterId: 'two' })
    }))
    const scope = effectScope()
    const editorAssistant = create(scope)
    await editorAssistant.setAgentPermission({ mode: 'auto' })
    const last = () => editorAssistant.messages.value.at(-1)
    await editorAssistant.ask('改写示例，只给我两个版本。桌面改稿')
    assert.equal(read('manuscript/two.md'), second)
    assert.equal(last().proposal.status, 'pending')
    assert.ok(last().proposal.actionConfirmation)
    assert.equal(last().references[0].locator.chapterId, 'one')
    await editorAssistant.decideAction(last(), false)
    await editorAssistant.newConversation()
    await editorAssistant.setAgentPermission({ mode: 'auto' })
    assert.equal(await editorAssistant.ask('把推开门改成敲门，提交后断开'), false)
    assert.equal(last().outcome, 'proposal_recovered', editorAssistant.error.value)
    assert.equal(last().proposal.status, 'pending')
    assert.equal(last().status, 'interrupted')
    assert.equal(read('manuscript/two.md'), second)
    const recovered = last().id
    const recoveredId = editorAssistant.sessions.value.find(row => row.active).sessionId
    await editorAssistant.newConversation()
    await editorAssistant.setAgentPermission({ mode: 'review' })
    const { parseAssistantFiles } = await load('services/agents/authoring/assistantReferences')
    const [file] = await parseAssistantFiles([new File(['水手手札' + '甲'.repeat(1900) + '卷尾小字'], '笔记.txt')])
    assert.equal(file.title, '笔记.txt')
    const { chapterEntries, worldEntries, sourceEntries } = editorAssistant.agentContext()
    const pins = [chapterEntries.find(row => row.id === 'one'), worldEntries.find(row => row.id === 'lin'), sourceEntries[0], file]
    assert.equal(pins[2].contentHash, doc.contentHash)
    const { resolveTurnReferences } = await load('services/agents/authoring/assistantReferences')
    const pinnedRefs = await resolveTurnReferences(pins, projectId, agent, new AbortController().signal)
    const prepared = agent.prepare({ bookId: projectId, text: '按附件查前几章', pinnedRefs })
    const { buildResourceSnapshot } = await load('services/agents/storyagent/piNarrativeAgentBridge')
    const input = buildResourceSnapshot(prepared.index)
    assert.equal(input.domains.outline, undefined)
    const plan = agent.prepare({ bookId: projectId, text: '查一下大纲' })
    assert.match(buildResourceSnapshot(plan.index).domains.outline[0].text, /计划明日登船/u)
    assert.match(input.domains.manuscript.find(row => row.id === 'one').text, /城门关了/u)
    assert.match(input.domains.world_lookup.find(row => row.id === file.id).text, /卷尾小字/u)
    assert.match(input.domains.world_lookup.find(row => row.id === doc.id).text, /旧渡口有钟/u)
    assert.doesNotMatch(JSON.stringify(input), /幕后真相|船去哪了|邻居误读|寻找暗仓/u)
    assert.ok(editorAssistant.setAgentReferences(pins))
    assert.ok(editorAssistant.quoteSelectionAsReference({ text: '推开门', label: '晨雾', documentId: 'two', locator: '7-10' }).ok)
    assert.equal(await editorAssistant.ask('只给我把原稿的推开门改成敲门，仅口头报喜'), false)
    assert.equal(last().outcome, 'edit_missing', editorAssistant.error.value)
    assert.equal(last().status, 'failed')
    assert.match(editorAssistant.error.value, /原稿未变/u)
    assert.ok(editorAssistant.lastRequest.value)
    const noChange = getAgentRequestTraces().find(trace => trace.requestId === last().id)
    assert.equal(noChange.toolReceipt.status, 'failed')
    assert.equal(read('manuscript/two.md'), second)
    scope.stop()
    const afterRestart = effectScope()
    const restored = create(afterRestart)
    assert.equal(restored.messages.value.at(-1).status, 'failed')
    const replay = restored.lastRequest.value
    assert.equal(replay.refs.length, 5)
    assert.equal(replay.refs[3].text, file.text)
    assert.equal(replay.refs[4].sourceDocumentId, 'two')
    assert.equal(replay.refs[4].sourceLocator, '7-10')
    assert.equal(restored.messages.value.at(-2).request.refs[3].text, file.text)
    assert.ok(await restored.setAgentPermission({ mode: 'read' }))
    assert.equal(await restored.retry(), true, restored.error.value)
    assert.equal(restored.messages.value.at(-1).readOnlyEditRequest, true)
    const { modelMessage } = await load('services/agents/authoring/assistantHistory')
    assert.doesNotMatch(modelMessage(restored.messages.value.at(-1)).text, /已把推开门/u)
    const user = restored.messages.value.find(row => row.role === 'user')
    assert.equal(await restored.editQuestion(user.id, '检验本轮资料'), true, restored.error.value)
    const result = JSON.parse(restored.messages.value.at(-1).text)
    assert.deepEqual(result.refs.map(row => row.type), ['chapter', 'worldbook', 'document', 'attachment'])
    assert.equal(result.refs[0].chapterId, 'one')
    assert.deepEqual(result.pages.map(row => row.text.slice(0, 4)), [first.slice(0, 4), '在河边开', '档案记载', '水手手札'])
    assert.equal(result.pages.at(-1).length, 1800)
    assert.match(result.tail, /卷尾小字/u)
    assert.equal(result.match, 1)
    assert.match(result.invalid.error, /本轮没有/u)
    assert.match(result.prompt, /"chapterId":"one"/u)
    assert.doesNotMatch(result.prompt, /卷尾小字|旧渡口有钟|幕后真相|邻居误读/u)
    assert.equal(restored.messages.value.at(-2).question.match(/> 推开门/gu).length, 1)
    assert.equal(await restored.ask('检验本轮资料，没有额外附件'), true, restored.error.value)
    assert.deepEqual(JSON.parse(restored.messages.value.at(-1).text).refs, [])
    write(doc.id, '在外部修改过的材料。')
    assert.equal(readDoc(doc.id).error.code, 'CONFLICT')
    assert.ok(restored.setAgentReferences([pins[2]]))
    assert.equal(await restored.ask('检验本轮资料'), false)
    assert.ok(restored.error.value)
    assert.equal(restored.agentState.value.refs[0].id, doc.id)
    assert.ok(restored.selectSession(recoveredId))
    const preserved = restored.messages.value.find(message => message.id === recovered)
    assert.equal(preserved.proposal.changes.length, 1)
    assert.equal(preserved.references[0].locator.matchText, '城门')
    assert.equal(preserved.status, 'interrupted')
    afterRestart.stop()
    selectedRuntime.value = null
  }
  const conversation = createAuthoringAssistantConversationStore()
  const stale = createAuthoringAssistantConversationStore()
  assert.ok(conversation.load(projectId).ok && stale.load(projectId).ok)
  assert.ok(conversation.saveDraft(projectId, '回到第二章').ok)
  assert.ok(conversation.saveConversation(projectId, { messages: [], agentSessions: [] }).ok)
  assert.equal(stale.saveDraft(projectId, '不应覆盖').reason, 'CONFLICT')
  assert.equal(stale.load(projectId).draft, '回到第二章')
  const initial = readWorldbookSnapshot(projectId)
  assert.equal(initial.entries[0].type, 'character')
  assert.doesNotMatch(JSON.stringify(initial), /幕后真相|船去哪了|邻居误读|owns/u)
  const mixed = await propose([
    change('chapter', 'one', '城门', '北门'), change('chapter', 'two', '推开', '敲了敲'),
    change('worldbook', 'lin', '河边', '码头'), change('outline', 'beat', '相遇', '交谈')
  ])
  const staleReceipt = structuredClone(mixed)
  write('manuscript/two.md', '外部修改')
  await assert.rejects(() => apply(mixed), /原稿文件已变化/u)
  assert.equal(read('manuscript/one.md'), first)
  assert.equal(readAssistantEditReceipt(mixed.id), null)
  write('manuscript/two.md', second)
  await apply(mixed)
  assert.equal(read('manuscript/one.md'), first.replace('城门', '北门'))
  assert.equal(read('manuscript/two.md'), second.replace('推开', '敲了敲'))
  assert.equal(query('object.get', { id: 'lin' }).canonical_facts, '在码头开店。')
  assert.equal(query('narrative.read', { kind: 'outline' }).data.nodes[0].intent, '交谈')
  assert.equal(readAssistantEditReceipt(mixed.id).status, 'adopted')
  assert.equal(query('runtime.listSnapshots', { chapterId: 'one' })[0].text, first)
  await assert.rejects(() => apply(staleReceipt), /其他窗口/u)
  assert.ok(getAgentRequestTraces().some(trace => trace.proposalId === mixed.id))
  host.close()
  assert.ok(host.open(root).ok)
  await open()
  assert.equal(await (await media.getMediaAsset(sound.id)).blob.text(), 'demo')
  await media.deleteMediaAsset(sound.id)
  assert.deepEqual(await media.listMediaBinaryIds(), [])
  assert.equal(memory.listMemoryCandidates()[0].status, 'active')
  assert.equal((await history.readMemoryHistory({ candidateId: queued.candidate.id })).length, 2)
  await apply(readAssistantEditReceipt(mixed.id), { undo: true })
  assert.equal(read('manuscript/one.md'), first)
  assert.equal(read('manuscript/two.md'), second)
  const restored = query('object.get', { id: 'lin' })
  for (const key of ['aliases', 'profile', 'canonical_facts', 'relations', 'author_notes', 'in_universe_notes', 'open_questions']) assert.deepEqual(restored[key], character[key])
  assert.equal(query('narrative.read', { kind: 'outline' }).data.nodes[0].intent, '相遇')
  const rejected = await propose([change('chapter', 'two', '天亮', '下雨')])
  await apply(rejected, { discard: true })
  assert.equal(readAssistantEditReceipt(rejected.id).status, 'discarded')
  assert.equal(read('manuscript/two.md'), second)
  const additions = await propose([change('chapter', 'new', '', '当夜起雾。', { operation: 'create', title: '起雾', afterChapterId: 'two' }),
    change('worldbook', 'new-rule', '', '雾天停航。', { operation: 'create', title: '港章', entryType: 'rule' })])
  await apply(additions)
  await open()
  assert.equal(getBook().chapters.length, 3)
  await apply(readAssistantEditReceipt(additions.id), { undo: true })
  assert.equal(query('manuscript.list').data.chapters.length, 2)
  assert.equal(query('object.directory').length, 1)
  await open()
  const { createWritingDocument } = await load('services/writing/writingDocumentSchema')
  const unitDoc = createWritingDocument(second)
  unitDoc.content[0].attrs.unitId = 'unit-at-dawn'
  unitDoc.content[0].content[0].attrs.nodeId = 'paragraph-at-dawn'
  const beforeNotes = statSync(join(root, 'manuscript/two.md'), { bigint: true })
  const beforeSnapshots = query('runtime.listSnapshots', { chapterId: 'two' }).length
  Object.assign(getChapter(), { editorDocument: unitDoc, editorDocumentSchemaVersion: unitDoc.schemaVersion,
    annotations: [{ id: 'comment', body: '保密批注', chapterId: 'two', unitId: 'unit-at-dawn' }],
    outlineItems: [{ id: 'morning', content: '出门' }],
    sceneAnchors: [{ id: 'street', unitId: 'unit-at-dawn', presentCharacterIds: ['lin'] }] })
  assert.equal(page.saveBooks(), true)
  assert.equal(read('manuscript/two.md'), second)
  assert.equal(beforeNotes.mtimeNs, statSync(join(root, 'manuscript/two.md'), { bigint: true }).mtimeNs)
  assert.equal(query('runtime.listSnapshots', { chapterId: 'two' }).length, beforeSnapshots)
  assert.equal('notes' in query('manuscript.read', { chapterId: 'two' }), false)
  assert.equal(query('object.get', { id: 'lin' }).narrativeRefs.at(-1).sourceId, 'two:street')
  await open()
  assert.equal(getChapter().annotations[0].body, '保密批注')
  assert.equal(getChapter().editorDocument?.content[0].attrs.unitId, 'unit-at-dawn')
  assert.equal(getChapter().editorDocument.content[0].content[0].attrs.nodeId, 'paragraph-at-dawn')
  assert.equal(getChapter().sceneAnchors[0].unitId, 'unit-at-dawn')
  assert.equal(getChapter().outlineItems[0].content, '出门')
  const noteProposal = await propose([change('chapter', 'two', '推开', '敲响')])
  await apply(noteProposal)
  const rebound = query('manuscript.read', { chapterId: 'two', includeNotes: true })
  assert.equal(rebound.notes.manuscriptHash, rebound.contentHash)
  assert.equal(rebound.notes.annotations[0].body, '保密批注')
  const newChapter = { id: 'night', title: '天黑', content: '夜深了。', revision: 1 }
  getBook().chapters.push(newChapter)
  const chapterChange = { bookId: projectId, chapterId: 'night', method: 'create' }
  assert.ok(page.saveBooks({ chapterChange }))
  newChapter.content += '灯灭了。'
  assert.ok(page.saveBooks({ chapterChange: { ...chapterChange, method: 'update', expectedRevision: 1 } }))
  assert.equal(query('manuscript.read', { chapterId: 'night' }).text, newChapter.content)
  const { readAuthorPreferences, queueAuthorPreference, saveBookPersonalization } = await load('services/writing/assistantPersonalization')
  const focus = await saveBookPersonalization(projectId, { focus: '只查船票', words: ['仿佛'] })
  assert.ok(focus.ok, JSON.stringify(focus))
  assert.ok(repo.renameWritingBook(projectId, '清晨的雾港').ok)
  await open()
  assert.equal(getBook().title, '清晨的雾港')
  assert.equal(getBook().currentFocus, '只查船票')
  assert.deepEqual(getBook().styleProfile.forbiddenWords, ['仿佛'])
  const preferences = { format: 'editor' }
  const start = dispatch('command', 'author.savePreferences', { ...preferences, text: '对话尽量自然。\r\n', expectedHash: null })
  const feedback = queueAuthorPreference('少用比喻。', { projectId, sessionId: 'chat', messageIds: ['m1'], reason: '作者提出' })
  assert.equal(feedback.queued, true)
  assert.deepEqual(readAuthorPreferences().map(row => row.content), ['对话尽量自然。'])
  assert.ok(memory.confirmMemoryCandidate(feedback.candidate.id))
  assert.deepEqual(readAuthorPreferences().map(row => row.content), ['对话尽量自然。', '少用比喻。'])
  const otherRoot = join(temp, 'second')
  mkdirSync(join(otherRoot, '.pinax'), { recursive: true })
  writeFileSync(join(otherRoot, '.pinax/project.json'), JSON.stringify({ schemaVersion: 1, projectId: 'second', name: '夏天' }))
  mkdirSync(join(otherRoot, 'manuscript'))
  writeFileSync(join(otherRoot, 'manuscript/order.json'), JSON.stringify({ chapters: [], volumes: [] }))
  const other = createKernelProjectHost({ userRoot: join(temp, 'author') })
  try {
    assert.ok(other.open(otherRoot).ok)
    const get = (operation, input) => other.dispatch('query', { projectId: 'second', operation, input }).value
    const global = get('author.readPreferences', preferences)
    assert.equal(global.text, '对话尽量自然。\r\n- 少用比喻。\r\n')
    assert.equal(get('narrative.read', { kind: 'direction' }).data?.currentFocus, undefined)
    assert.equal(get('runtime.readMemory', {}).items.length, 0)
    assert.throws(() => kernel.kernelRequest('author.savePreferences', { text: '过期写入', expectedHash: start.contentHash }), { code: 'CONFLICT' })
    kernel.kernelRequest('author.savePreferences', { ...preferences, text: '对白自然。\n- 少用比喻。\n', expectedHash: global.contentHash })
    assert.ok(memory.archiveMemoryCandidate(feedback.candidate.id))
    assert.equal(get('author.readPreferences', preferences).text, '对白自然。\n')
    assert.equal(query('author.readPreferences').text, '对白自然。\n')
  } finally { other.close() }
  const jobs = await load('services/memory/extraction/extractionJobStore')
  const cache = await load('services/memory/extraction/extractionResultCache')
  const recovery = await load('services/writing/generatedDraftRecovery')
  const fragments = await load('services/writing/writingBlockHistory')
  const job = { projectId, text: '未确认的提取内容。', sourceRevision: 'rev1', fingerprint: 'unit' }
  const queuedJob = jobs.enqueueExtractionJob(job)
  assert.ok(queuedJob.ok)
  assert.equal(jobs.enqueueExtractionJob({ ...job, projectId: 'other' }).ok, false)
  cache.writeCachedExtraction('key', { test: '不进入偏好' })
  assert.equal(cache.readCachedExtraction('key').parsed.test, '不进入偏好')
  const target = { projectId, chapterId: 'two' }
  assert.ok(recovery.saveGeneratedDraft(target, '助手的未采用草稿'))
  const { useAuthoringBlockWorkflow } = await load('composables/useAuthoringBlockWorkflow')
  const activeDocument = ref('')
  const workflow = useAuthoringBlockWorkflow({
    defaultTarget: () => ({ unitId: 'only-a-caret' }),
    getDocumentTarget: () => ({ projectId, documentId: activeDocument.value })
  })
  assert.equal(workflow.recoverableDraft.value, null)
  activeDocument.value = 'two'
  assert.equal(workflow.recoverableDraft.value.text, '助手的未采用草稿')
  activeDocument.value = 'one'
  assert.equal(workflow.recoverableDraft.value, null)
  assert.equal(workflow.recoveryError.value, undefined)
  assert.throws(() => recovery.saveGeneratedDraft({ ...target, projectId: 'other' }, '其他作品'), { code: 'PROJECT_CHANGED' })
  const edit = createWritingBlockHistoryEntry({ chapterId: 'two', nodeId: 'p2', previousText: '推门', currentText: '敲门', source: 'manual-save' })
  assert.ok(fragments.appendWritingBlockHistory([edit]).ok)
  host.close()
  assert.ok(host.open(root).ok)
  await open()
  assert.equal(fragments.listWritingBlockHistory('two')[0].previousText, '推门')
  assert.ok(fragments.closeWritingBlockHistorySessions({ chapterId: 'two' }).ok)
  assert.ok(fragments.listWritingBlockHistory('two')[0].sessionClosedAt)
  assert.ok(jobs.enqueueExtractionJob(job).duplicate)
  assert.ok(jobs.updateExtractionJob(queuedJob.job.id, { status: 'completed' }).ok)
  assert.equal(jobs.listExtractionJobs()[0].status, 'completed')
  assert.equal(recovery.readGeneratedDraft(target).text, '助手的未采用草稿')
  recovery.clearGeneratedDraft(target)
  assert.equal(recovery.readGeneratedDraft(target), null)
  assert.ok(fragments.deleteWritingBlockHistoryForChapter('two').ok)
  assert.equal(fragments.listWritingBlockHistory('two').length, 0)
  assert.doesNotMatch(JSON.stringify([...storage]), /memory_extraction|writing_block_history|generated-draft|未确认的提取内容|不进入偏好|助手的未采用草稿/u)
  const ui = await load('composables/useStorage')
  const { workspaceLayoutStorage } = await load('services/workspace/workspaceLayoutStorage')
  const tabsKey = ui.STORAGE_KEYS.WORKSPACE_TABS
  const legacy = '{"version":1,"tabs":[],"activeTabId":""}'
  storage.set(tabsKey, legacy)
  const { bindDesktopWorkspace } = await load('services/storage/workspaceBinding')
  const keyCount = storage.size
  const selectProject = i => bindDesktopWorkspace({ ...host.getActive(), projectId: 'book' + i })
  // Crossing the 20-workspace limit evicts the oldest layout only.
  for (let i = 0; i <= 20; i++) {
    selectProject(i)
    ui.setItem(tabsKey, { version: 1, activeTabId: String(i), tabs: [] })
  }
  workspaceLayoutStorage().setItem('pinax-directory-view:v1:book20', JSON.stringify({ closed: ['ideas'] }))
  selectProject(0)
  assert.equal(ui.getItem(tabsKey), null)
  selectProject(1)
  assert.equal(ui.getItem(tabsKey).activeTabId, '1')
  assert.equal(storage.size, keyCount + 1)
  assert.equal(storage.get(tabsKey), legacy)
  assert.doesNotMatch(storage.get('pinax-layouts:v1'), /保密批注|林舟|少用比喻/u)
  storage.delete(tabsKey)
  kernel.openWritingWorkspace(host.getActive())
  assert.equal([...storage.keys()].filter(key => /assistant|worldbook|writing_books|agent_request|memory_candidates|media_assets|prose_image/u.test(key)).length, 0, JSON.stringify([...storage.keys()]))
  // Exercise renderer-facing error contracts against the real host and files.
  const legacySentinel = JSON.stringify([...storage])
  const old = repo.loadWritingBooks()
  const beforeRename = repo.currentWritingBooksRevision()
  assert.equal(repo.saveWritingBooksDurable(old).changed, false)
  assert.equal(repo.currentWritingBooksRevision(), beforeRename)
  const renamed = repo.renameWritingBook(projectId, '新雾港')
  assert.equal(renamed.ok, true, renamed.message)
  assert.equal(renamed.indexUpdated, true)
  const outdatedForm = await repo.updateWritingBookDetails(old[0], { description: '旧面板的简介' })
  assert.equal(outdatedForm.reason, 'CONFLICT')
  assert.equal(JSON.parse(read('.pinax/project.json')).description, '码头的来信')
  const directionOnly = await repo.updateWritingBookDetails(old[0], { currentFocus: '整理往来信件' })
  assert.ok(directionOnly.ok, JSON.stringify(directionOnly))
  assert.equal(repo.loadWritingBooks()[0].kernelManifestHash, renamed.book.kernelManifestHash)
  assert.equal(JSON.parse(read('narrative/direction.json')).currentFocus, '整理往来信件')
  const staleFocus = await repo.updateWritingBookDetails(old[0], { currentFocus: '另一个方向' })
  assert.equal(staleFocus.reason, 'CONFLICT')
  const reopened = await repo.loadWritingBookDetails(projectId)
  assert.equal(reopened.title, '新雾港')
  assert.equal(reopened.currentFocus, '整理往来信件')
  assert.ok((await repo.updateWritingBookDetails(reopened, { currentFocus: '按寄信时间排列' })).ok)
  assert.equal(JSON.parse(read('narrative/direction.json')).currentFocus, '按寄信时间排列')
  const revision = repo.currentWritingBooksRevision()
  old[0].title = '旧窗口'
  const conflict = repo.saveWritingBooksDurable(old)
  assert.equal(conflict.reason, 'CONFLICT', JSON.stringify(conflict))
  assert.ok(conflict.message)
  assert.equal(repo.loadWritingBooks()[0].title, '新雾港')
  assert.equal(JSON.parse(read('.pinax/project.json')).name, '新雾港')
  const invalid = repo.updateWritingBook(projectId, () => ({ manuscriptLanguage: 'unknown' }))
  assert.equal(invalid.reason, 'INVALID_INPUT')
  assert.equal(invalid.details.field, 'manuscriptLanguage')
  const unsupported = repo.updateWritingBook(projectId, () => ({ otherField: 'value' }))
  assert.equal(unsupported.reason, 'UNSUPPORTED_BOOK_CHANGE')
  assert.deepEqual(unsupported.details.fields, ['otherField'])
  const originalOutline = read('narrative/outline.json')
  write('narrative/outline.json', '{')
  const damaged = repo.updateWritingBook(projectId, () => ({ outlineNodes: [] }))
  assert.equal(damaged.reason, 'INVALID_JSON')
  assert.equal(read('narrative/outline.json'), '{')
  write('narrative/outline.json', originalOutline)
  assert.equal(repo.currentWritingBooksRevision(), revision)

  const { entryWriteOptions } = await load('stores/worldStore')
  assert.ok(await store.setActiveWorldbook(projectId))
  const snapshot = readWorldbookSnapshot(projectId)
  const original = snapshot.entries.find(entry => entry.id === 'lin')
  const version = entryWriteOptions(original, undefined, snapshot.updatedAt)
  assert.deepEqual(version, { expectedHash: original.kernelSourceHash })
  for (const data of [
    { type: 'concept', content: '' }, { name: '缺少分类', content: '' },
    { name: '无效类型', type: 'other', content: '' }, { name: '通用', type: 'general', content: '' },
    { name: '非字符串', type: ['entity'], content: '' }, { name: '缺少内容', type: 'event' },
    { name: '无效类别', type: 'location', kernelType: 'concept', content: '' }
  ]) {
    const failed = await store.addEntryDurable(projectId, data)
    assert.equal(failed.reason, 'INVALID_OBJECT_SCHEMA', JSON.stringify(failed))
  }
  assert.equal(query('object.directory').length, snapshot.entries.length)
  for (const type of ['entity', 'event', 'concept']) {
    const result = await store.addEntryDurable(projectId, { type, name: '测试' + type, content: '原文' })
    assert.ok(result.ok, result.message)
    const created = result.entry
    assert.equal(query('object.get', { id: created.id }).type, type)
    assert.ok((await store.deleteEntryDurable(projectId, created.id, entryWriteOptions(created))).ok)
  }
  const firstEdit = await store.updateEntryDurable(projectId, 'lin', { content: '新版本' }, version)
  assert.ok(firstEdit.ok, firstEdit.message)
  const staleEdit = await store.updateEntryDurable(projectId, 'lin', { content: '过期版本' }, version)
  assert.equal(staleEdit.reason, 'CONFLICT')
  const staleDelete = await store.deleteEntryDurable(projectId, 'lin', version)
  assert.equal(staleDelete.reason, 'CONFLICT')
  assert.equal(query('object.get', { id: 'lin' }).canonical_facts, '新版本')
  assert.equal(query('object.get', { id: 'lin' }).author_notes, '幕后真相')

  const { useAuthoringEntryEdits } = await load('composables/useAuthoringEntryEdits')
  const panel = { value: snapshot }
  const messages = []
  const controls = useAuthoringEntryEdits({ worldStore: store, boundWorldbook: panel, notify: text => messages.push(text) })
  let panelFailure
  const failedEdit = await controls.updateAuthoringCharacter('lin', { content: '前一个窗口' }, { onFailure: result => { panelFailure = result } })
  assert.equal(failedEdit.reason, 'CONFLICT')
  assert.equal(panelFailure.reason, 'CONFLICT')
  assert.equal(panel.value.entriesMap.lin.content, '新版本')
  const accepted = await controls.updateAuthoringCharacter('lin', { content: '重试后的内容' })
  assert.ok(accepted.ok, accepted.message)
  assert.equal(panel.value.entriesMap.lin.content, '重试后的内容')
  panel.value = snapshot
  const rejectedDeletion = await controls.removeAuthoringCharacter('lin')
  assert.equal(rejectedDeletion.reason, 'CONFLICT')
  assert.equal(query('object.get', { id: 'lin' }).canonical_facts, '重试后的内容')
  assert.ok(messages[0].length)
  assert.throws(() => ui.setItem(ui.STORAGE_KEYS.WRITING_BOOKS, []), { code: 'UNSUPPORTED_STORAGE_WRITE' })
  assert.throws(() => ui.setItem('worldbook_fiction', {}), { code: 'UNSUPPORTED_STORAGE_WRITE' })

  kernel.openWritingWorkspace(host.getActive())
  const retained = repo.loadWritingBooks()
  page.acceptPageBooks(repo.loadWritingBooks())
  const pending = createAuthoringAssistantConversationStore()
  assert.equal(pending.load(projectId).draft, '回到第二章')
  const originalDirectory = host.getActive()
  const queuedPanelSave = controls.updateAuthoringSetting('lin', { content: '结束后的修改' })
  kernel.closeWritingWorkspace()
  assert.equal((await queuedPanelSave).reason, 'PROJECT_CHANGED')
  assert.throws(() => ui.setItem(ui.STORAGE_KEYS.WRITING_BOOKS, []), { code: 'PROJECT_CLOSED' })
  assert.deepEqual(repo.loadWritingBooks(), [])
  assert.equal(repo.saveWritingBooksDurable(retained).reason, 'PROJECT_CLOSED')
  assert.equal(pending.saveDraft(projectId, '已关闭').reason, 'PROJECT_CHANGED')
  assert.throws(() => createAuthoringAssistantConversationStore(), { code: 'PROJECT_CLOSED' })
  assert.throws(() => readAssistantEditReceipt('unused'), { code: 'PROJECT_CLOSED' })
  assert.throws(() => kernel.openWritingWorkspace({ ...originalDirectory, storage: undefined }), { code: 'PROJECT_LAYOUT_UNSUPPORTED' })
  assert.throws(() => kernel.openWritingWorkspace({ ...originalDirectory, directory: join(temp, 'wrong') }), { code: 'PROJECT_CHANGED' })
  assert.equal(repo.saveWritingBooksDurable(retained).reason, 'PROJECT_CLOSED')
  host.close()
  const copied = join(temp, 'copied-book')
  cpSync(root, copied, { recursive: true })
  assert.ok(host.open(copied).ok)
  kernel.openWritingWorkspace(host.getActive())
  retained[0].title = '前一个目录留下的书名'
  // Match the current chapter projections. The stale title should still be
  // rejected even when the two manifests have identical content hashes.
  retained[0].chapters = repo.loadWritingBooks()[0].chapters
  const lateRename = repo.saveWritingBooksDurable(retained)
  assert.equal(lateRename.reason, 'PROJECT_CHANGED', JSON.stringify(lateRename.details))
  assert.throws(() => repo.updateWritingBookDetails(retained[0], { title: '另一个窗口' }), { code: 'PROJECT_CHANGED' })
  getBook().title = '上一本书未保存的标题'
  assert.equal(page.saveBooks(), false)
  assert.equal(page.refreshChapterForSelection(projectId, 'two'), null)
  assert.equal(pageMessages.length, 2, JSON.stringify(pageMessages))
  assert.ok(pageMessages.every(message => message.trim().length > 0))
  assert.equal(JSON.parse(readFileSync(join(copied, '.pinax/project.json'), 'utf8')).name, '新雾港')
  assert.equal(pending.saveDraft(projectId, '写错目录').reason, 'PROJECT_CHANGED')
  assert.equal(createAuthoringAssistantConversationStore().load(projectId).draft, '回到第二章')
  assert.ok(host.open(root).ok)
  assert.equal(repo.renameWritingBook(projectId, '跨目录修改').reason, 'PROJECT_CHANGED')
  kernel.openWritingWorkspace(host.getActive())
  assert.equal(createAuthoringAssistantConversationStore().load(projectId).draft, '回到第二章')
  assert.equal(JSON.stringify([...storage]), legacySentinel)

  // A bound TXT book has distinct book/project IDs. Exercise the same host
  // and the same MCP worker with its actual SQLite bindings, including CRLF.
  host.close()
  const directory = join(temp, 'bound-txt')
  mkdirSync(directory)
  const bound = await desktop.create({ directory, name: '旧渡口' })
  const bookId = 'txt-book'
  assert.notEqual(bound.projectId, bookId)
  const stamp = new Date().toISOString()
  const database = openProjectDatabase(join(directory, '.pinax/project.sqlite'))
  const manuscripts = ['第一章　城门\n　　七点四十分，林舟动身离开书屋。', '第二章　晨雾\n　　从书屋到渡口步行至少要三十五分钟。\n　　八点整，渡船开走。']
  try {
    const chapters = ['one', 'two'].map((id, index) => {
      const text = manuscripts[index]
      const relativePath = ['第一章.txt', '第二章.txt'][index]
      writeFileSync(join(directory, relativePath), text.replaceAll('\n', '\r\n'))
      database.insertItem({ id: stableMigrationId('chapter', 'txt', id), kind: 'chapter', relativePath, parentId: null, sortOrder: index,
        revision: 0, contentHash: hashText(text), byteLength: Buffer.byteLength(text), createdAt: stamp, updatedAt: stamp })
      return { id, title: id, sourceNestedId: id }
    })
    const jsonPayload = JSON.stringify([{ id: bookId, chapters }])
    database.insertLegacyRecord({ id: 'txt-metadata', recordType: 'writing-books-metadata', sourceRecordId: 'txt',
      jsonPayload, contentHash: hashText(jsonPayload), createdAt: stamp })
  } finally { closeProjectDatabase(database) }
  const boundRequest = { bookId, sessionId: 'bound-book', settings: [] }
  const result = await invoke('run', { ...boundRequest, question: '查前文城门', requestId: 'txt-first' })
  const checked = JSON.parse(result.text)
  assert.equal(checked.prior.text, manuscripts[0])
  assert.equal(result.passages[0].projectId, bookId)
  assert.equal(result.passages[0].locator.contentHash, hashText(manuscripts[0]))
  const timing = await invoke('run', { ...boundRequest, question: '核算渡船行程', requestId: 'txt-time', previousMessageId: 'txt-first' })
  assert.equal(JSON.parse(timing.text).actual.slackMinutes, -15)
  assert.equal(timing.passages.length, 3)
  assert.equal(timing.passages[0].locator.start, manuscripts[0].indexOf('七点'))
  assert.equal(readFileSync(join(directory, '第二章.txt'), 'utf8'), manuscripts[1].replaceAll('\n', '\r\n'))
} finally {
  sender.emit('destroyed')
  app.emit('before-quit')
  host.close()
  await desktop.close()
  await vite.close()
  rmSync(temp, { recursive: true, force: true })
}
process.stdout.write('Desktop assistant passed (Data Kernel and bound TXT).\n')
