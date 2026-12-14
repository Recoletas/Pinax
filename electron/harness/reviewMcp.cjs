/* global require, process */
const stateDir = process.env.PINAX_REVIEW_STATE_DIR
if (!stateDir) throw new Error('缺少会话资料目录')
// Book chapter IDs come from the active book’s desktop bindings.
const fs = require('node:fs')
const { createHash, randomUUID } = require('node:crypto')
const path = require('node:path')
const readline = require('node:readline')
const textHash = text => createHash('sha256').update(text).digest('hex')
const prose = text => text.replace(/^\uFEFF/u, '').replace(/\r\n?/gu, '\n')
const currentChapter = () => JSON.parse(fs.readFileSync(path.join(stateDir, 'chapter.json'), 'utf8'))
let chapterTitle, pageOffset, requestTool
let catalog
function saveProposal(grant, changes) {
  const file = path.join(stateDir, 'edit-proposal.json')
  let prior = []
  if (fs.existsSync(file)) {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (saved.turnId === grant.turnId) prior = saved.changes
  }
  for (const change of changes) {
    const index = prior.findIndex(row => row.kind === change.kind && row.targetId === change.targetId &&
      row.field === change.field && row.before === change.before && row.source?.offset === change.source?.offset)
    if (index < 0) prior.push(change)
    else prior[index] = change
  }
  if (prior.length > 20) throw new Error('每轮最多二十处修改')
  fs.writeFileSync(file + '.next', JSON.stringify({ turnId: grant.turnId, changes: prior }), { mode: 0o600 })
  fs.renameSync(file + '.next', file)
  return { submitted: changes.length, saved: false }
}
function structuredEdits(name, args) {
  const grant = readGrant()
  const { chapters } = bookIndex()
  const titleValid = title => typeof title === 'string' && title.trim() && title.length <= 120 && !/[\r\n]/u.test(title)
  let changes
  if (name === 'create_chapter' || name === 'rename_chapter') {
    if (!titleValid(args.title)) throw new Error('请提供有效的章名')
    const create = name === 'create_chapter'
    const chapter = chapters.find(row => row.id === args.chapterId)
    if (create && args.afterChapterId && !chapters.some(row => row.id === args.afterChapterId)) throw new Error('本书没有该插入位置')
    if (!create && !chapter) throw new Error('本书没有该章')
    changes = [{ kind: 'chapter', targetId: create ? randomUUID() : chapter.id, operation: create ? 'create' : 'replace',
      field: create ? 'content' : 'title', before: create ? '' : chapter.title,
      after: create ? args.content : args.title, title: args.title, reason: args.reason || args.title,
      ...(create && args.afterChapterId ? { afterChapterId: args.afterChapterId } : {}) }]
  } else {
    const kind = name === 'submit_outline_edits' ? 'outline' : 'worldbook'
    if (!Array.isArray(args.changes) || !args.changes.length || args.changes.length > 20) throw new Error('需要一至二十处修改')
    changes = args.changes.map(row => {
      if (!['replace', 'create'].includes(row.operation) || (row.operation === 'create' && !titleValid(row.title))) throw new Error('修改操作或标题无效')
      if (kind === 'worldbook' && row.operation === 'create' && !catalog.entryTypes.includes(row.entryType)) {
        throw new Error('新建设定必须提供有效的 entryType。')
      }
      return { kind, operation: row.operation, targetId: row.operation === 'create' ? randomUUID() : row.targetId,
        field: row.field, before: row.before || '', after: row.after, reason: row.reason || '作者请求修改', title: row.title, entryType: row.entryType }
    })
  }
  if (changes.some(row => typeof row.after !== 'string' || !row.after.trim() || row.after.length > 100000)) throw new Error('请提供有效的修改内容')
  return saveProposal(grant, changes)
}
function readGrant() {
  try { return JSON.parse(fs.readFileSync(path.join(stateDir, 'edit-grant.json'), 'utf8')) }
  catch { throw new Error('本轮没有正文修改权限') }
}
async function submitChapterEdits({ changes } = {}) {
  const grant = readGrant()
  if (!Array.isArray(changes) || changes.length < 1 || changes.length > 20) throw new Error('请提交一至二十处正文修改')
  const book = bookIndex()
  const { chapters } = book
  const chapterSources = new Map()
  const edits = []
  for (const { chapterId, before, after, offset: requestedOffset } of changes) {
    if (!(grant.bookChapterIds || grant.chapterIds).includes(chapterId)) throw new Error('目标章节超出本轮修改权限')
    if (typeof before !== 'string' || !before.trim() || before.length > 8000 ||
        typeof after !== 'string' || after.length > 12000 || after === before) throw new Error('请提供有效的原文和替换文字')
    if (!chapterSources.has(chapterId)) {
      const text = await chapterFile(book, chapters.find(item => item.id === chapterId))
      chapterSources.set(chapterId, { text, hash: textHash(text) })
    }
    const { text, hash } = chapterSources.get(chapterId)
    const offset = requestedOffset == null ? text.indexOf(before) : pageOffset(requestedOffset)
    if (offset < 0 || text.slice(offset, offset + before.length) !== before) {
      throw new Error(`章节 ${chapterId} 的指定位置与原文不符，请用 read_chapter 重新读取`)
    }
    const unique = text.indexOf(before) === text.lastIndexOf(before)
    if (requestedOffset == null && !unique) {
      const matches = locatePassage(text, before, 0, true).matches
      throw new Error(`章节 ${chapterId} 有多处相同文字，请按上下文选一个 offset 重试：${JSON.stringify(matches)}`)
    }
    edits.push({ offset, change: { kind: 'chapter', targetId: chapterId, field: 'content', operation: after ? 'replace' : 'delete', before, after,
      source: { hash, offset, unique, prefix: text.slice(Math.max(0, offset - 96), offset), suffix: text.slice(offset + before.length, offset + before.length + 96) },
      reason: '作者请求修改正文' } })
  }
  const ordered = edits.slice().sort((a, b) => a.change.targetId.localeCompare(b.change.targetId) || a.offset - b.offset)
  if (ordered.some((edit, index) => {
    const previous = ordered[index - 1]
    return previous?.change.targetId === edit.change.targetId && previous.offset + previous.change.before.length > edit.offset
  })) throw new Error('同一章节的修改范围不能重叠')
  if (readGrant().turnId !== grant.turnId) throw new Error('修改权限已过期。')
  return saveProposal(grant, edits.map(edit => edit.change))
}
function search(settings, query) {
  if (typeof query !== 'string' || !query.trim()) throw new Error('需要查询关键词')
  const term = query.trim()
  const exact = [], names = [], mentions = []
  for (const entry of settings) {
    const alias = entry.aliases?.find(value => value === term) || entry.aliases?.find(value => value.includes(term))
    const index = entry.content.indexOf(term)
    if (index < 0 && !alias && !entry.name.includes(term)) continue
    const group = entry.name === term || alias === term ? exact : alias || entry.name.includes(term) ? names : mentions
    if (group.length >= 16) continue
    const start = Math.max(0, index - 180)
    group.push({ ...(entry.id ? { id: entry.id, kind: entry.kind } : {}), name: entry.name,
      ...(alias ? { matchedAlias: alias } : {}), excerpt: entry.content.slice(start, start + 1500) })
  }
  return [...exact, ...names, ...mentions].slice(0, 16)
}
// The stdio worker may run in WSL while its only project owner runs on Windows.
// The host resolves every manuscript ID against the active book. The worker
// receives no book root and holds no separate copy of previously read chapters.
function hostRequest(book, action, input) {
  if (!book.turnId || !book.address) throw new Error('本轮查阅已结束。')
  return requestTool(book.address, { turnId: book.turnId, action, input })
}
function bookIndex() {
  return JSON.parse(fs.readFileSync(path.join(stateDir, 'book.json'), 'utf8'))
}
function chapterFile(book, chapter, around) {
  if (!chapter?.file) throw new Error('章节没有绑定原稿文件')
  return hostRequest(book, 'chapter', { chapterId: chapter.id, around })
}
function chapterPage(text, offset) {
  return { text: text.slice(offset, offset + 1800), nextOffset: offset + 1800 < text.length ? offset + 1800 : null }
}
function locatePassage(text, around, offset, includeLocation = false) {
  const matches = []
  let matchCount = 0
  let nextOffset = null
  for (let start = text.indexOf(around); start >= 0; start = text.indexOf(around, start + 1)) {
    matchCount++
    if (start < offset) continue
    if (matches.length === 5) {
      nextOffset ??= start
      continue
    }
    matches.push({
      offset: start,
      readOffset: Math.max(0, start - 240),
      line: text.slice(0, start).split('\n').length,
      excerpt: text.slice(Math.max(0, start - 65), start + Math.min(around.length, 100) + 75)
    })
  }
  if (matchCount === 1 && matches.length) {
    const start = matches[0].offset
    return { found: true, ambiguous: false, text: text.slice(matches[0].readOffset, start + around.length + 240),
      ...(includeLocation ? { offset: start, matches } : {}) }
  }
  return { found: matchCount > 0, ambiguous: matchCount > 1, matchCount, matches, nextOffset,
    ...(matchCount === 0 ? { hint: '本章没有命中原词。用较短的连续原词重试，或用 search_chapters 查其他章节。' } : {}) }
}
async function readBookChapter(args, book = bookIndex()) {
  const { chapters } = book
  const chapter = chapters.find(item => item.id === args.chapterId)
  if (!chapter) throw new Error('未找到本书的章节 ID')
  const text = await chapterFile(book, chapter, args.around)
  const source = { chapterId: chapter.id, title: book.kernel ? chapter.title : chapterTitle(chapter, text), file: chapter.file, textHash: textHash(text) }
  if (args.around?.trim()) {
    return { ...source, ...locatePassage(text, args.around, pageOffset(args.offset), editGrantPresent()) }
  }
  return { ...source, ...chapterPage(text, pageOffset(args.offset)) }
}
async function readReference({ referenceId, offset, around }) {
  const book = bookIndex()
  const file = path.join(stateDir, 'references.json')
  const grant = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null
  const files = grant?.turnId && grant.turnId === book.turnId ? grant.files : []
  if (referenceId === undefined) return files.map(({ referenceId, title, type, length, chapterId }) => ({ referenceId, title, type, length, chapterId }))
  const row = files.find(item => item.referenceId === referenceId)
  if (!row) throw new Error('本轮没有引用这份资料。')
  if (row.type === 'chapter') return { referenceId, ...await readBookChapter({ chapterId: row.chapterId, offset, around }, book) }
  const start = pageOffset(offset)
  const page = around?.trim() ? locatePassage(row.text, around, start, true) : { offset: start, ...chapterPage(row.text, start) }
  return { referenceId, title: row.title, textHash: textHash(row.text), ...page }
}
const editGrantPresent = () => fs.existsSync(path.join(stateDir, 'edit-grant.json'))
async function handle(method, params) {
  if (method === 'initialize') return { protocolVersion: params.protocolVersion, serverInfo: { name: 'pinax-review', version: '1' }, capabilities: { tools: {} } }
  if (method === 'ping') return {}
  if (method === 'tools/list') {
    const enabled = catalog.readTools(process.env.PINAX_REVIEW_KERNEL === '1')
    return { tools: process.env.PINAX_REVIEW_EDIT_TOOL === '1' ? [...enabled, ...catalog.writeTools] : enabled }
  }
  if (method === 'tools/call') {
    let text
    if (catalog.writeTools.some(tool => tool.name === params.name)) {
      if (process.env.PINAX_REVIEW_EDIT_TOOL !== '1') throw new Error('本轮没有正文修改权限')
      text = JSON.stringify(params.name === 'submit_chapter_edits' ? await submitChapterEdits(params.arguments) : structuredEdits(params.name, params.arguments || {}))
    }
    else if (params.name === 'check_continuity') text = JSON.stringify(await hostRequest(bookIndex(), 'continuity', params.arguments || {}))
    else if (params.name === 'check_story_time') text = JSON.stringify(await hostRequest(bookIndex(), 'checkTime', params.arguments || {}))
    else if (params.name === 'read_reference') text = JSON.stringify(await readReference(params.arguments || {}))
    else if (params.name === 'search_chapters') text = JSON.stringify(await hostRequest(bookIndex(), 'search', params.arguments || {}))
    else if (params.name === 'read_chapter' && params.arguments?.chapterId) text = JSON.stringify(await readBookChapter(params.arguments))
    else if (params.name === 'read_chapter') {
      const input = currentChapter()
      const editable = editGrantPresent()
      text = input.nonce ? input.text : prose(input.text)
      const around = params.arguments?.around
      if (typeof around === 'string' && around.trim()) {
        if (!input.nonce) {
          const book = bookIndex()
          text = await hostRequest(book, 'chapter', { chapterId: book.currentId, around })
        }
        const result = locatePassage(text, around, pageOffset(params.arguments?.offset), editable)
        text = editable ? JSON.stringify(result) : result.text ?? JSON.stringify(result)
      } else if (params.arguments?.offset != null || !input.nonce && text.length > 1800) {
        text = JSON.stringify({ textHash: textHash(text), ...chapterPage(text, pageOffset(params.arguments?.offset)) })
      } else if (input.nonce) fs.writeFileSync(path.join(stateDir, 'chapter-read'), input.nonce)
    }
    else if (params.name === 'find_settings') {
      const book = fs.existsSync(path.join(stateDir, 'book.json')) && bookIndex()
      text = JSON.stringify(book?.kernel
        ? await hostRequest(book, 'settings', { query: params.arguments?.query })
        : search(JSON.parse(fs.readFileSync(path.join(stateDir, 'settings.json'), 'utf8')), params.arguments?.query))
    }
    else throw new Error('未知工具')
    return { content: [{ type: 'text', text }] }
  }
  throw new Error('Unsupported method')
}
async function main() {
  catalog = await import('./reviewToolCatalog.mjs')
  const searchModule = await import('../../shared/manuscriptSearch.mjs')
  requestTool = (await import('./toolSocket.mjs')).requestTool
  chapterTitle = searchModule.chapterTitle
  pageOffset = searchModule.pageOffset
  for await (const line of readline.createInterface({ input: process.stdin })) {
    let request
    try { request = JSON.parse(line) } catch (error) {
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: error.message } }) + '\n')
      continue
    }
    if (typeof request?.method !== 'string') {
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: request?.id ?? null, error: { code: -32600, message: 'Invalid request' } }) + '\n')
      continue
    }
    if (request.id == null) continue
    let reply
    try { reply = { result: await handle(request.method, request.params || {}) } }
    catch (error) { reply = { error: { code: -32602, message: error.message } } }
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: request.id, ...reply }) + '\n')
  }
}
void main()
