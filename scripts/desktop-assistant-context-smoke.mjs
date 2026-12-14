import { acpReadPermission } from '../electron/harness/runReview.mjs'
import { boundReviewProject, openKernelToolChannel } from '../electron/harness/kernelTools.mjs'
import { readTools, writeTools } from '../electron/harness/reviewToolCatalog.mjs'
import { codexToolProgress, acpToolProgress } from '../electron/harness/turnProgress.mjs'
import { modelEditDecisions, modelMessage } from '../src/services/agents/authoring/assistantHistory.js'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { WORLD_ENTRY_TYPES } from '@pinax/core/domain/worldObjectTypes'
import { passageNeighborhoods, passageConversation, prepareReviewContext } from '../electron/harness/reviewContext.mjs'
import { hashText, readProjectText } from '../electron/projects/projectFiles.mjs'
import { writingWorldbookSettings } from '../shared/projectWritingContext.mjs'

{
  const permission = (tool, sessionId = 'open') => acpReadPermission({ sessionId, toolCall: { name: 'mcp_pinax_' + tool.name },
    options: [{ kind: 'allow_once', optionId: 'allow' }] }, 'open').outcome.outcome
  for (const tool of readTools(true)) {
    assert.equal(permission(tool), 'selected')
    assert.equal(permission(tool, 'another'), 'cancelled')
  }
  for (const tool of writeTools) assert.equal(permission(tool), 'cancelled')
  const page = { chapterId: 'river', title: '河畔', textHash: 'a'.repeat(64), text: '船'.repeat(1800), nextOffset: 3600 }
  const progress = (text, status) => codexToolProgress('item/completed', {
    id: 'a', type: 'mcpToolCall', server: 'pinax-review', tool: 'read_chapter', arguments: { offset: 1800 },
    status, result: { content: [{ type: 'text', text: JSON.stringify({ ...page, text }) }] }
  }).result
  const compact = progress(page.text)
  const { offset, textHash } = JSON.parse(compact)
  assert.equal(offset, 1800)
  assert.equal(textHash, page.textHash)
  assert.ok(compact.length < 400)
  assert.ok(JSON.parse(progress('短句')).content)
  assert.ok(JSON.parse(progress(page.text, 'failed')).content)
  const acp = acpToolProgress({ sessionUpdate: 'tool_call_update', toolCallId: 'b', status: 'completed',
    title: 'Run mcp_pinax_read_reference', rawOutput: { ...page, referenceId: 'source' } })
  assert.equal(JSON.parse(acp.result).referenceId, 'source')
  const quote = { type: 'selection', title: '第八章', text: page.text, sourceDocumentId: 'river', sourceLocator: '1800-3600' }
  const history = modelMessage({ role: 'user', request: { refs: [quote], question: '顺一下' } })
  assert.ok(history.question.length < 150)
  assert.ok(history.question.includes('1800-3600'))
  assert.doesNotMatch(modelMessage({ outcome: 'edit_missing', text: '已改完' }).text, /已改完/u)
  const changes = Array.from({ length: 20 }, (_, i) => ({ kind: 'chapter', targetId: 'ch' + i, before: page.text,
    after: '桥'.repeat(1800), status: i % 2 ? 'adopted' : 'discarded' }))
  const projected = modelEditDecisions({ proposals: [{ proposalId: 'paper', changes }] })
  assert.ok(JSON.stringify(projected).length < 3400)
  assert.equal(projected.proposals[0].changes[1].status, 'adopted')
  assert.equal(changes[0].before, page.text)
}
const temp = await mkdtemp(join(tmpdir(), 'pinax-review-smoke-'))
const client = new Client({ name: 'review-context-smoke', version: '1' })
const channel = await openKernelToolChannel({ host: '' })
try {
  const worker = fileURLToPath(new URL('../electron/harness/reviewMcp.cjs', import.meta.url))
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [worker], env: { PINAX_REVIEW_STATE_DIR: temp, PINAX_REVIEW_EDIT_TOOL: '1' } }))
  const chapter = { itemId: 'chapter', relativePath: '第一章.txt', text: '她说：“银扣归周舟。”' }
  chapter.contentHash = hashText(chapter.text)
  const warm = { temp }
  const first = await prepareReviewContext(warm, chapter, [], [], '银扣归谁？')
  assert.ok(!first.prompt.includes(chapter.text))
  assert.equal(first.nonce, null)
  const direction = '【当前创作重点】让工会的压力通过动作显现。'
  const personalized = await prepareReviewContext(warm, chapter, [], [], '顺一下', { writingDirection: direction })
  assert.ok(personalized.prompt.includes(direction))
  warm.writingDirectionVersion = personalized.writingDirectionVersion
  const unchangedDirection = await prepareReviewContext(warm, chapter, [], [], '接着来', { writingDirection: direction })
  assert.ok(!unchangedDirection.prompt.includes(direction))
  const updatedDirection = await prepareReviewContext(warm, chapter, [], [], '继续', { writingDirection: '【作者长期偏好】短对白。' })
  assert.ok(updatedDirection.prompt.includes('短对白'))
  assert.notEqual(updatedDirection.writingDirectionVersion, personalized.writingDirectionVersion)
  const raw = async (name, args = {}) => {
    const result = await client.callTool({ name, arguments: args })
    assert.ok(!result.isError, result.content[0].text)
    return result.content[0].text
  }
  const call = async (name, args) => JSON.parse(await raw(name, args))
  const locate = args => call('read_chapter', args)
  const find = query => call('find_settings', { query })
  assert.equal(await raw('read_chapter'), chapter.text)
  await assert.rejects(readFile(join(temp, 'chapter-read')), { code: 'ENOENT' })

  warm.chapterVersion = first.chapterVersion
  warm.settingsVersion = first.settingsVersion
  const reference = { relativePath: '资料.txt', text: '晚钟在月塔。' }
  reference.contentHash = hashText(reference.text)
  await prepareReviewContext(warm, chapter, [], [reference], '晚钟在哪里？')
  assert.deepEqual(await find('晚钟'), [{ name: '资料.txt', excerpt: reference.text }])
  const settings = writingWorldbookSettings([
    ...Array.from({ length: 17 }, (_, i) => ({ name: '笔记' + i, content: '小舟停在岸边。' })),
    { id: 'lin', name: '林舟', keys: ['林舟', '小舟', '小舟'], aliases: ['林掌柜'], content: '船行掌柜。' },
    { name: '作者底牌', status: 'draft', keys: ['小舟'], content: '未公开的真相' },
    { name: '停用别名', enabled: false, keys: ['小舟'], content: '旧设定' }
  ])
  const named = await prepareReviewContext(warm, chapter, settings, [], '小舟是谁？')
  const aliasHits = await find('小舟')
  assert.equal(aliasHits.length, 16)
  assert.equal(aliasHits[0].id, 'lin')
  assert.equal(aliasHits[0].matchedAlias, '小舟')
  assert.deepEqual(await find('未公开的真相'), [])
  assert.deepEqual(await find('旧设定'), [])
  warm.settingsVersion = named.settingsVersion
  settings.at(-1).aliases = ['林掌柜', '阿舟']
  await prepareReviewContext(warm, chapter, settings, [], '阿舟是谁？')
  assert.equal((await find('阿舟'))[0].name, '林舟')
  assert.equal((await find('小舟')).some(row => row.id === 'lin'), false)

  chapter.text = '长'.repeat(12000) + '银扣在柜里。' + '后文。'.repeat(2000)
  chapter.contentHash = hashText(chapter.text)
  const question = '第一章·选段\n> 银扣在柜里。\n\n调整语气。'
  const transcript = passageConversation(question, '较早记录。'.repeat(900) + '刚才希望语气平淡。' + question)
  assert.ok(transcript.endsWith('刚才希望语气平淡。' + question))
  assert.ok(transcript.length < question.length + 2450)
  const compacted = passageConversation(question, '此前对话摘要：\n保留冷静的叙述语气。\n作者：' + '较近记录。'.repeat(900) + question)
  assert.ok(compacted.includes('保留冷静的叙述语气。') && compacted.endsWith(question))
  const repeated = { relativePath: '旧章.txt', text: '塔门开了。\n他停住了。\n钟声从地下传来。\n他停住了。\n门外传来敲击声。' }
  const quote = '他停住了。'
  const start = repeated.text.lastIndexOf(quote)
  const neighbors = (passages, original = question) => passageNeighborhoods({
    chapter, chapterId: 'current', passages, question: original,
    lookupTitle: title => title === '旧章' ? 'other' : undefined,
    readChapter: id => id === 'other' ? repeated : null
  })
  const refs = [{ chapterId: 'other', text: quote, locator: start + '-' + (start + quote.length) },
    { chapterId: 'current', text: '银扣在柜里。' }]
  const pair = await neighbors(refs)
  assert.deepEqual(pair.map(item => item.引用), [1, 2])
  assert.equal(pair[0].chapterId, 'other')
  assert.equal(pair[0].offset, start)
  assert.ok(pair[0].前.includes('钟声从地下传来。') && pair[0].后.trimStart().startsWith('门外传来敲击声。'))
  assert.ok(pair[1].后.startsWith('后文。') && pair[1].后.length <= 360)
  const prompt = await prepareReviewContext(warm, chapter, [], [], question, { hasSelection: true, neighborhoods: pair })
  assert.ok(prompt.prompt.includes('门外传来敲击声。') && !prompt.prompt.includes(chapter.text))
  assert.deepEqual(await neighbors([{ ...refs[0], locator: '0-5' }]), [])
  assert.deepEqual(await neighbors([{ chapterId: 'current', text: '修改前的旧引文' }]), [])
  const archived = await neighbors([], '旧章·选段\n> 钟声从地下传来。\n\n分析这句')
  assert.ok(archived[0].后.includes('门外传来敲击声。'))
  assert.deepEqual(await neighbors([], '同名未定位·选段\n> 银扣在柜里。\n\n分析这句'), [])
  const files = [{ id: 'early', title: '旧名', file: '第四章.txt' }, { id: 'near', title: '第五章', file: '第五章.txt' }]
  await writeFile(join(temp, files[0].file), '第四章 临时车夫\n马车停在二层小公馆。\n公馆的窗。')
  await writeFile(join(temp, files[1].file), '第五章\n' + '街道。'.repeat(700))
  const current = { id: 'here', title: '当前章', file: '当前章.txt' }
  const later = { id: 'later', title: '后续章', file: '后续章.txt' }
  await writeFile(join(temp, current.file), '此处没有答案。')
  await writeFile(join(temp, later.file), '第七章 自鸣钟\n' + '晚钟响。\n'.repeat(7) + '晚钟移交给季桑。')
  const startTurn = async turnId => {
    const chapters = [...files, current, later]
    const scope = { turnId, chapters, currentId: current.id }
    const view = boundReviewProject({
      ...scope, chapter: { ...chapter, relativePath: current.file }, bookId: 'book',
      async readChapter(id) {
        const relativePath = chapters.find(row => row.id === id).file
        return { ...await readProjectText(temp, relativePath), relativePath }
      }
    })
    await writeFile(join(temp, 'book.json'), JSON.stringify({ address: channel.address, ...scope }))
    channel.begin(view, { ...scope, signal: new AbortController().signal })
    return view
  }
  const view = await startTurn('read')
  const around = () => raw('read_chapter', { around: '银扣在柜里。' })
  const missing = await locate({ around: '不存在的引用' })
  assert.equal(missing.found, false)
  const several = await locate({ around: '后文。' })
  assert.equal(several.matchCount, 2000)
  assert.equal(several.matches.length, 5)
  const anotherPage = await locate({ around: '后文。', offset: several.nextOffset })
  assert.equal(anotherPage.matches[0].offset, several.nextOffset)
  assert.ok(anotherPage.matches[0].offset > several.matches.at(-1).offset)
  const selected = several.matches[3]
  const context = await locate({ offset: selected.readOffset })
  assert.equal(context.text.slice(selected.offset - selected.readOffset, selected.offset - selected.readOffset + 3), '后文。')
  const excerpt = await around()
  assert.ok(excerpt.length <= 490 && excerpt.includes('长银扣在柜里。后文。'))
  const formal = await prepareReviewContext({ temp }, chapter, [], [], '')
  await around()
  await assert.rejects(readFile(join(temp, 'chapter-read')), { code: 'ENOENT' })
  assert.equal(await raw('read_chapter'), chapter.text)
  assert.equal(await readFile(join(temp, 'chapter-read'), 'utf8'), formal.nonce)
  const prior = await prepareReviewContext({ temp }, chapter, [], [], '查前几章，用的是宅邸还是公馆？')
  assert.ok(!prior.nonce && !prior.prompt.includes(chapter.text))
  assert.equal(view.passages()[0].locator.chapterId, current.id)
  assert.equal(view.passages()[0].locator.matchText, '银扣在柜里。')
  const book = await call('search_chapters', { terms: ['晚钟'] })
  assert.equal(book.results[0].count, 8)
  const next = await call('search_chapters', { terms: ['晚钟'], offset: book.results[0].nextOffset })
  const hit = next.results[0].excerpts.at(-1)
  assert.equal(hit.chapterId, 'later')
  assert.equal((await locate({ chapterId: hit.chapterId, offset: hit.offset })).text, '晚钟移交给季桑。')
  assert.equal((await call('search_chapters', { scope: 'previous', terms: ['晚钟'] })).results[0].count, 0)
  const matches = await call('search_chapters', { terms: ['宅邸', '公馆'] })
  assert.deepEqual(matches.results.map(r => r.count), [0, 2])
  assert.equal(matches.results[1].excerpts[0].title, '第四章 临时车夫')
  assert.equal(matches.results[1].excerpts[0].line, 2)
  const source = view.passages().find(row => row.locator.chapterId === 'early')
  assert.equal(view.passages().length, 8)
  assert.ok(view.passages().slice(0, 3).includes(source))
  assert.equal(source.projectId, 'book')
  assert.equal(source.locator.matchText, '公馆')
  assert.equal(source.locator.contentHash, (await readProjectText(temp, files[0].file)).contentHash)
  assert.equal((await call('search_chapters', { previousCount: 1, terms: ['公馆'] })).results[0].count, 0)
  assert.equal((await call('search_chapters', {})).chapters[0].title, '第四章 临时车夫')
  const firstPage = await locate({ chapterId: 'near' })
  const boundCurrent = await locate({ chapterId: current.id })
  assert.equal(boundCurrent.text, chapter.text.slice(0, 1800))
  assert.equal((await locate({ offset: boundCurrent.nextOffset })).nextOffset, 3600)
  assert.equal(await readFile(join(temp, 'chapter-read'), 'utf8'), formal.nonce)
  await assert.rejects(locate({ chapterId: '../chapter.json' }), /未找到本书/)
  await writeFile(join(temp, files[0].file), '第四章 新名\n称为宅邸。')
  await rm(join(temp, files[1].file))
  const more = await locate({ chapterId: 'near', offset: firstPage.nextOffset })
  assert.equal(more.textHash, firstPage.textHash)
  assert.equal(firstPage.text + more.text, '第五章\n' + '街道。'.repeat(700))
  assert.deepEqual((await call('search_chapters', { terms: ['宅邸', '公馆'] })).results.map(r => r.count), [0, 2])
  await startTurn('active-turn')
  const updated = await call('search_chapters', { terms: ['宅邸', '公馆'] })
  assert.deepEqual(updated.results.map(r => r.count), [1, 0])
  assert.deepEqual(updated.unreadable, ['near'])
  const tool = 'submit_chapter_edits'
  const original = await readFile(join(temp, later.file), 'utf8')
  const change = { chapterId: later.id, before: '晚钟移交给季桑。', after: '晚钟移交给周舟。' }
  await assert.rejects(call(tool, { changes: [change] }), /没有正文修改权限/)
  const grant = join(temp, 'edit-grant.json')
  await writeFile(grant, JSON.stringify({ turnId: 'active-turn', chapterIds: [later.id] }))
  await assert.rejects(call(tool, { changes: [{ ...change, chapterId: current.id }] }), /超出本轮修改权限/)
  await assert.rejects(call(tool, { changes: [{ ...change, before: '晚钟响。' }] }), /多处相同文字/)
  await assert.rejects(call(tool, { changes: [change, change] }), /范围不能重叠/)
  assert.deepEqual(await call(tool, { changes: [change] }), { submitted: 1, saved: false })
  const staged = JSON.parse(await readFile(join(temp, 'edit-proposal.json'), 'utf8'))
  assert.equal(staged.turnId, 'active-turn')
  assert.equal(staged.changes[0].after, change.after)
  assert.equal(staged.changes[0].source.offset, original.indexOf(change.before))
  assert.equal(staged.changes[0].source.hash, hashText(original))
  const repeatedEdits = await locate({ chapterId: later.id, around: '晚钟响。' })
  const repeatedOffset = repeatedEdits.matches[1].offset
  await assert.rejects(call(tool, { changes: [{ ...change, before: '晚钟响。', offset: repeatedOffset + 1 }] }), /指定位置与原文不符/)
  assert.deepEqual(await call(tool, { changes: [{ ...change, before: '晚钟响。', offset: repeatedOffset }] }), { submitted: 1, saved: false })
  const repeatedStage = JSON.parse(await readFile(join(temp, 'edit-proposal.json'), 'utf8'))
  assert.equal(repeatedStage.changes[1].source.offset, repeatedOffset)
  assert.equal(repeatedStage.changes[1].source.unique, false)

  assert.equal(await readFile(join(temp, later.file), 'utf8'), original)
  await call('create_chapter', { title: '新章', content: '一。\n\n二。\n\n三。' })
  await call('rename_chapter', { chapterId: later.id, title: '新章名' })
  await call('submit_outline_edits', { changes: [{ operation: 'create', field: 'intent', title: '回港', after: '寻找证人' }] })
  const settingsTool = (await client.listTools()).tools.find(row => row.name === 'submit_worldbook_edits')
  assert.deepEqual(settingsTool.inputSchema.properties.changes.items.properties.entryType.enum, Object.keys(WORLD_ENTRY_TYPES))
  const createEntry = entryType => call(settingsTool.name, { changes: [{ operation: 'create', field: 'content', title: '周舟', entryType, after: '灯塔看守' }] })
  await assert.rejects(createEntry(), /entryType/)
  await assert.rejects(createEntry('general'), /entryType/)
  await createEntry('character')
  const mixed = JSON.parse(await readFile(join(temp, 'edit-proposal.json'), 'utf8'))
  assert.equal(mixed.changes.length, 6)
  assert.equal(mixed.changes.at(-1).kind, 'worldbook')
  await rm(grant)
  await assert.rejects(call('create_chapter', { title: '无授权', content: '拒绝' }), /没有正文修改权限/)
  await assert.rejects(call(tool, { changes: [change] }), /没有正文修改权限/)
} finally {
  await channel.close()
  await client.close()
  await rm(temp, { recursive: true, force: true })
}
process.stdout.write('Desktop assistant context passed.\n')
