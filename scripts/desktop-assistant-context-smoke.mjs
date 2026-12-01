import assert from 'node:assert/strict'
import { mkdtemp, copyFile, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { passageNeighborhoods, passageConversation, prepareReviewContext } from '../electron/harness/reviewContext.mjs'
import { hashText } from '../electron/projects/projectFiles.mjs'

const temp = await mkdtemp(join(tmpdir(), 'pinax-review-smoke-'))
const client = new Client({ name: 'review-context-smoke', version: '1' })
try {
  const worker = join(temp, 'tools.cjs')
  await copyFile(new URL('../electron/harness/reviewMcp.cjs', import.meta.url), worker)
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [worker] }))
  const chapter = { itemId: 'chapter', relativePath: '第一章.txt', text: '她说：“银扣归周舟。”' }
  chapter.contentHash = hashText(chapter.text)
  const warm = { temp }
  const first = await prepareReviewContext(warm, chapter, [], [], '银扣归谁？')
  assert.ok(!first.prompt.includes(chapter.text))
  assert.equal(first.nonce, null)
  const writable = await prepareReviewContext(warm, chapter, [], [], '把银扣写清楚', { chapterEditsAllowed: true })
  assert.match(writable.prompt, /答复交代具体改了什么/)
  assert.match(writable.prompt, /是否待采纳或已保存由 Pinax 根据实际结果显示/)
  assert.ok(!first.prompt.includes('submit_chapter_edits'))

  const read = () => client.callTool({ name: 'read_chapter', arguments: {} })
  assert.equal((await read()).content[0].text, chapter.text)
  await assert.rejects(readFile(join(temp, 'chapter-read')), { code: 'ENOENT' })

  warm.chapterVersion = first.chapterVersion
  warm.settingsVersion = first.settingsVersion
  const reference = { relativePath: '资料.txt', text: '晚钟在月塔。' }
  reference.contentHash = hashText(reference.text)
  const revised = await prepareReviewContext(warm, chapter, [], [reference], '晚钟在哪里？')
  assert.ok(!revised.prompt.includes(chapter.text))
  assert.ok(revised.prompt.includes('设定资料已更新'))
  const found = await client.callTool({ name: 'find_settings', arguments: { query: '晚钟' } })
  assert.deepEqual(JSON.parse(found.content[0].text), [{ name: '资料.txt', excerpt: reference.text }])

  const report = await prepareReviewContext({ temp }, chapter, [], [], '')
  assert.ok(report.nonce && !report.prompt.includes(chapter.text))
  await read()
  assert.equal(await readFile(join(temp, 'chapter-read'), 'utf8'), report.nonce)
  chapter.text = '长'.repeat(12000)
  chapter.contentHash = hashText(chapter.text)
  const long = await prepareReviewContext(warm, chapter, [], [], '核对本章')
  assert.ok(!long.nonce && !long.prompt.includes(chapter.text))
  assert.notEqual(long.nonce, report.nonce)
  assert.equal(JSON.parse((await read()).content[0].text).nextOffset, 1800)
  const secondPage = await client.callTool({ name: 'read_chapter', arguments: { offset: 1800 } })
  assert.equal(JSON.parse(secondPage.content[0].text).nextOffset, 3600)
  assert.equal(await readFile(join(temp, 'chapter-read'), 'utf8'), report.nonce)
  chapter.text += '银扣在柜里。' + '后文。'.repeat(2000)
  chapter.contentHash = hashText(chapter.text)
  const question = '第一章·选段\n> 银扣在柜里。\n\n调整语气。'
  const transcript = passageConversation(question, '较早记录。'.repeat(900) + '刚才希望语气平淡。' + question)
  assert.ok(transcript.endsWith('刚才希望语气平淡。' + question))
  assert.ok(transcript.length < question.length + 2450)
  const compacted = passageConversation(question, '此前对话摘要：\n保留冷静的叙述语气。\n作者：' + '较近记录。'.repeat(900) + question)
  assert.ok(compacted.includes('保留冷静的叙述语气。') && compacted.endsWith(question))
  const passage = await prepareReviewContext(warm, chapter, [], [], transcript, { hasSelection: true })
  assert.ok(!passage.nonce && passage.prompt.includes(question) && !passage.prompt.includes(chapter.text))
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
  const around = () => client.callTool({ name: 'read_chapter', arguments: { around: '银扣在柜里。' } })
  const locate = async args => {
    const result = await client.callTool({ name: 'read_chapter', arguments: args })
    assert.ok(!result.isError)
    return JSON.parse(result.content[0].text)
  }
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
  const excerpt = (await around()).content[0].text
  assert.ok(excerpt.length <= 490 && excerpt.includes('长银扣在柜里。后文。'))
  const formal = await prepareReviewContext({ ...warm, chapterVersion: passage.chapterVersion }, chapter, [], [], '')
  await around()
  assert.notEqual(await readFile(join(temp, 'chapter-read'), 'utf8'), formal.nonce)
  await read()
  assert.equal(await readFile(join(temp, 'chapter-read'), 'utf8'), formal.nonce)
  const prior = await prepareReviewContext({ temp }, chapter, [], [], '查前几章，用的是宅邸还是公馆？')
  assert.ok(!prior.nonce && !prior.prompt.includes(chapter.text) && prior.prompt.includes('search_chapters'))
  const files = [{ id: 'early', title: '旧名', file: '第四章.txt' }, { id: 'near', title: '第五章', file: '第五章.txt' }]
  await writeFile(join(temp, files[0].file), '第四章 临时车夫\n马车停在二层小公馆。\n公馆的窗。')
  await writeFile(join(temp, files[1].file), '第五章\n' + '街道。'.repeat(700))
  const current = { id: 'here', title: '当前章', file: '当前章.txt' }
  const later = { id: 'later', title: '后续章', file: '后续章.txt' }
  await writeFile(join(temp, current.file), '此处没有答案。')
  await writeFile(join(temp, later.file), '第七章 自鸣钟\n' + '晚钟响。\n'.repeat(7) + '晚钟移交给季桑。')
  await writeFile(join(temp, 'book.json'), JSON.stringify({ root: temp, chapters: [...files, current, later], currentId: current.id }))
  const call = async (name, args) => JSON.parse((await client.callTool({ name, arguments: args })).content[0].text)
  const laterHits = await locate({ chapterId: later.id, around: '晚钟' })
  assert.equal(laterHits.matchCount, 8)
  assert.equal(laterHits.matches[0].line, 2)
  const lastHits = await locate({ chapterId: later.id, around: '晚钟', offset: laterHits.nextOffset })
  assert.equal(lastHits.nextOffset, null)
  assert.ok(lastHits.matches.at(-1).excerpt.includes('晚钟移交给季桑'))
  const book = await call('search_chapters', { terms: ['晚钟'] })
  assert.equal(book.results[0].count, 8)
  const next = await call('search_chapters', { terms: ['晚钟'], offset: book.results[0].nextOffset })
  const hit = next.results[0].excerpts.at(-1)
  assert.equal(hit.chapterId, 'later')
  assert.equal((await call('read_chapter', { chapterId: hit.chapterId, offset: hit.offset })).text, '晚钟移交给季桑。')
  assert.equal((await call('search_chapters', { scope: 'previous', terms: ['晚钟'] })).results[0].count, 0)
  const matches = await call('search_chapters', { terms: ['宅邸', '公馆'] })
  assert.deepEqual(matches.results.map(r => r.count), [0, 2])
  assert.equal(matches.results[1].excerpts[0].title, '第四章 临时车夫')
  assert.equal(matches.results[1].excerpts[0].line, 2)
  assert.equal((await call('search_chapters', { previousCount: 1, terms: ['公馆'] })).results[0].count, 0)
  assert.equal((await call('search_chapters', {})).chapters[0].title, '第四章 临时车夫')
  assert.equal((await call('read_chapter', { chapterId: 'near' })).nextOffset, 1800)
  await assert.rejects(call('read_chapter', { chapterId: '../chapter.json' }))
  await writeFile(join(temp, files[0].file), '第四章 新名\n称为宅邸。')
  await rm(join(temp, files[1].file))
  const updated = await call('search_chapters', { terms: ['宅邸', '公馆'] })
  assert.deepEqual(updated.results.map(r => r.count), [1, 0])
  assert.deepEqual(updated.unreadable, ['near'])
  const tool = 'submit_chapter_edits'
  const original = await readFile(join(temp, later.file), 'utf8')
  const change = { chapterId: later.id, before: '晚钟移交给季桑。', after: '晚钟移交给周舟。' }
  assert.equal((await client.listTools()).tools.some(entry => entry.name === tool), false)
  await assert.rejects(call(tool, { changes: [change] }), /没有正文修改权限/)
  const grant = join(temp, 'edit-grant.json')
  await writeFile(grant, JSON.stringify({ turnId: 'active-turn', chapterIds: [later.id] }))
  assert.equal((await client.listTools()).tools.some(entry => entry.name === tool), true)
  await assert.rejects(call(tool, { changes: [{ ...change, chapterId: current.id }] }), /超出本轮修改权限/)
  await assert.rejects(call(tool, { changes: [{ ...change, before: '晚钟响。' }] }), /多处相同文字/)
  await assert.rejects(call(tool, { changes: [change, change] }), /范围不能重叠/)
  assert.deepEqual(await call(tool, { changes: [change] }), { submitted: 1, saved: false })
  const staged = JSON.parse(await readFile(join(temp, 'edit-proposal.json'), 'utf8'))
  assert.equal(staged.turnId, 'active-turn')
  assert.equal(staged.changes[0].after, change.after)
  assert.equal(staged.changes[0].source.offset, original.indexOf(change.before))
  assert.equal(staged.changes[0].source.hash, hashText(original))
  const repeatedEdits = await call('read_chapter', { chapterId: later.id, around: '晚钟响。' })
  const repeatedOffset = repeatedEdits.matches[1].offset
  await assert.rejects(call(tool, { changes: [{ ...change, before: '晚钟响。', offset: repeatedOffset + 1 }] }), /指定位置与原文不符/)
  assert.deepEqual(await call(tool, { changes: [{ ...change, before: '晚钟响。', offset: repeatedOffset }] }), { submitted: 1, saved: false })
  const repeatedStage = JSON.parse(await readFile(join(temp, 'edit-proposal.json'), 'utf8'))
  assert.equal(repeatedStage.changes[0].source.offset, repeatedOffset)
  assert.equal(repeatedStage.changes[0].source.unique, false)

  assert.equal(await readFile(join(temp, later.file), 'utf8'), original)
  await rm(grant)
  await assert.rejects(call(tool, { changes: [change] }), /没有正文修改权限/)
  console.log('通过：正文修改提议、授权范围、原文唯一定位及只读拦截')
  console.log('通过：前文范围、原稿实时检索、称呼计数、章名与行号、分页与缺稿')
  console.log('通过：选段不附整章、历史有界、前后文检索和同版本全文核对')
  console.log('通过：全书自主检索、前文限定、命中分页、章内按需读与审阅全文凭据')
} finally {
  await client.close()
  await rm(temp, { recursive: true, force: true })
}
