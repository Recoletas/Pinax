/* global require, __dirname, process */
// This standalone stdio server is staged beside the active session's context.
// Book chapter IDs come from the active book’s desktop bindings.
const fs = require('node:fs')
const { createHash } = require('node:crypto')
const path = require('node:path')
const readline = require('node:readline')
const annotations = { readOnlyHint: true, destructiveHint: false, openWorldHint: false }
const tools = [
  { annotations, name: 'search_chapters', description: '检索本书已绑定的原稿。terms 可同时比较多个原词，返回出现次数、章名、行号和引文；省略 terms 则返回章节目录及 ID。默认全书，scope=previous 仅查前文，previousCount 限定前几章。',
    inputSchema: { type: 'object', properties: { terms: { type: 'array', maxItems: 6, items: { type: 'string', minLength: 1, maxLength: 80 } },
      scope: { type: 'string', enum: ['book', 'previous'] }, previousCount: { type: 'integer', minimum: 1 }, offset: { type: 'integer', minimum: 0, description: '目录或每个检索词的命中行分页，从 0 开始，用 nextOffset 继续' } } } },
  { annotations, name: 'read_chapter', description: '默认读当前章。around 可填短词或原句；多处命中返回带行号的片段。保留 around 并传 nextOffset 可翻候选；选中片段后去掉 around，用 readOffset 读附近正文。跨章传 chapterId。',
    inputSchema: { type: 'object', properties: { around: { type: 'string' }, chapterId: { type: 'string' }, offset: { type: 'integer', minimum: 0 } } } },
  { annotations, name: 'find_settings', description: '按关键词查找本书设定并返回来源和匹配片段', inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } }
]
const editTool = {
  name: 'submit_chapter_edits',
  description: '提交本轮章节正文修改。先读原文。before 必须逐字匹配原文；有多处相同时传 read_chapter 返回的命中 offset，after 为空表示删除。将同一轮修改合并提交。成功仅表示已交给 Pinax 处理。',
  annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  inputSchema: { type: 'object', additionalProperties: false, required: ['changes'], properties: {
    changes: { type: 'array', minItems: 1, maxItems: 20, items: {
      type: 'object', additionalProperties: false, required: ['chapterId', 'before', 'after'], properties: {
        chapterId: { type: 'string' }, offset: { type: 'integer', minimum: 0 }, before: { type: 'string', minLength: 1, maxLength: 8000 },
        after: { type: 'string', maxLength: 12000 }
      }
    } }
  } }
}
function submitChapterEdits({ changes } = {}) {
  let grant
  try { grant = JSON.parse(fs.readFileSync(path.join(__dirname, 'edit-grant.json'), 'utf8')) }
  catch { throw new Error('本轮没有正文修改权限') }
  if (!Array.isArray(changes) || changes.length < 1 || changes.length > 20) throw new Error('请提交一至二十处正文修改')
  const { root, chapters } = bookIndex()
  const chapterSources = new Map()
  const edits = changes.map(({ chapterId, before, after, offset: requestedOffset } = {}) => {
    if (!grant.chapterIds.includes(chapterId)) throw new Error('目标章节超出本轮修改权限')
    if (typeof before !== 'string' || !before.trim() || before.length > 8000 ||
        typeof after !== 'string' || after.length > 12000 || after === before) throw new Error('请提供有效的原文和替换文字')
    if (!chapterSources.has(chapterId)) {
      const text = chapterFile(root, chapters.find(item => item.id === chapterId))
      chapterSources.set(chapterId, { text, hash: createHash('sha256').update(text).digest('hex') })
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
    return { offset, change: { kind: 'chapter', targetId: chapterId, field: 'content', operation: after ? 'replace' : 'delete', before, after,
      source: { hash, offset, unique, prefix: text.slice(Math.max(0, offset - 96), offset), suffix: text.slice(offset + before.length, offset + before.length + 96) },
      reason: '作者通过 Antigravity 请求修改正文' } }
  })
  const ordered = edits.slice().sort((a, b) => a.change.targetId.localeCompare(b.change.targetId) || a.offset - b.offset)
  if (ordered.some((edit, index) => {
    const previous = ordered[index - 1]
    return previous?.change.targetId === edit.change.targetId && previous.offset + previous.change.before.length > edit.offset
  })) throw new Error('同一章节的修改范围不能重叠')
  fs.writeFileSync(path.join(__dirname, 'edit-proposal.json'), JSON.stringify({ turnId: grant.turnId, changes: edits.map(edit => edit.change) }), { mode: 0o600 })
  return { submitted: edits.length, saved: false }
}
function search(settings, query) {
  if (typeof query !== 'string' || !query.trim()) throw new Error('需要查询关键词')
  const hits = []
  for (const entry of settings) {
    const index = entry.content.indexOf(query)
    if (index < 0 && !entry.name.includes(query)) continue
    const start = Math.max(0, index - 180)
    hits.push({ name: entry.name, excerpt: entry.content.slice(start, start + 1500) })
    if (hits.length === 16) break
  }
  return hits
}
function bookIndex() {
  return JSON.parse(fs.readFileSync(path.join(__dirname, 'book.json'), 'utf8'))
}
function chapterFile(root, chapter) {
  if (!chapter?.file) throw new Error('章节没有绑定原稿文件')
  const base = fs.realpathSync(root)
  const file = path.resolve(base, chapter.file)
  const rel = path.relative(base, file)
  if (!rel || rel.startsWith('..' + path.sep) || rel === '..' || path.isAbsolute(rel) ||
      path.relative(file, fs.realpathSync(file)) !== '') throw new Error('原稿绑定路径已变化')
  return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/u, '').replace(/\r\n?/g, '\n')
}
function chapterTitle(chapter, text) {
  const line = text.split('\n', 1)[0].trim()
  return /^第[^\s]{1,12}[章节回]/u.test(line) && line.length <= 100 ? line : chapter.title
}
function searchChapters(args) {
  const { root, chapters, currentId } = bookIndex()
  const earlier = args.scope === 'previous' || args.previousCount != null
  const currentIndex = chapters.findIndex(chapter => chapter.id === currentId)
  if (currentIndex < 0) throw new Error('当前章节不在本书目录内')
  let scope = earlier ? chapters.slice(0, currentIndex) : chapters
  if (args.previousCount != null) scope = scope.slice(-positiveInt(args.previousCount))
  const values = args.terms ?? []
  if (!Array.isArray(values) || values.length > 6 || values.some(q => typeof q !== 'string' || !q.trim() || q.length > 80)) throw new Error('terms 需要一至六个有效原词，或留空列出章节')
  const terms = [...new Set(values.map(q => q.trim()))]
  const offset = pageOffset(args.offset)
  if (!terms.length) {
    const page = scope.slice(offset, offset + 30).map(chapter => {
      try { return { ...chapter, title: chapterTitle(chapter, chapterFile(root, chapter)) } }
      catch { return { ...chapter, unreadable: true } }
    })
    return { chapterCount: scope.length, chapters: page, nextOffset: offset + 30 < scope.length ? offset + 30 : null }
  }
  const results = terms.map(term => ({ term, count: 0, matchedLines: 0, excerpts: [] }))
  const unreadable = []
  for (const chapter of scope) {
    let text
    try { text = chapterFile(root, chapter) }
    catch { unreadable.push(chapter.id); continue }
    const title = chapterTitle(chapter, text)
    const lines = text.split('\n')
    let lineStart = 0
    for (const [i, line] of lines.entries()) {
      for (const result of results) {
        let found = line.indexOf(result.term)
        if (found < 0) continue
        if (result.matchedLines++ >= offset && result.excerpts.length < 5) result.excerpts.push({ chapterId: chapter.id, title, file: chapter.file, line: i + 1, offset: lineStart + found,
          text: line.slice(Math.max(0, found - 65), found + result.term.length + 75).trim() })
        while (found >= 0) {
          result.count++
          found = line.indexOf(result.term, found + result.term.length)
        }
      }
      lineStart += line.length + 1
    }
  }
  for (const result of results) result.nextOffset = offset + 5 < result.matchedLines ? offset + 5 : null
  return { chapterCount: scope.length, searched: scope.length - unreadable.length, unreadable, results }
}
function positiveInt(value) {
  if (!Number.isSafeInteger(value) || value < 1) throw new Error('章节数须为正整数')
  return value
}
function pageOffset(value = 0) {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('offset 须为非负整数')
  return value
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
function readBookChapter(args) {
  const { root, chapters } = bookIndex()
  const chapter = chapters.find(item => item.id === args.chapterId)
  if (!chapter) throw new Error('未找到本书的章节 ID')
  const text = chapterFile(root, chapter)
  const source = { chapterId: chapter.id, title: chapterTitle(chapter, text), file: chapter.file }
  if (args.around?.trim()) {
    return { ...source, ...locatePassage(text, args.around, pageOffset(args.offset), editGrantPresent()) }
  }
  return { ...source, ...chapterPage(text, pageOffset(args.offset)) }
}
const editGrantPresent = () => fs.existsSync(path.join(__dirname, 'edit-grant.json'))
function handle(method, params) {
  if (method === 'initialize') return { protocolVersion: params.protocolVersion, serverInfo: { name: 'pinax-review', version: '1' }, capabilities: { tools: {} } }
  if (method === 'ping') return {}
  if (method === 'tools/list') return { tools: editGrantPresent() ? [...tools, editTool] : tools }
  if (method === 'tools/call') {
    let text
    if (params.name === editTool.name) text = JSON.stringify(submitChapterEdits(params.arguments))
    else if (params.name === 'search_chapters') text = JSON.stringify(searchChapters(params.arguments || {}))
    else if (params.name === 'read_chapter' && params.arguments?.chapterId) text = JSON.stringify(readBookChapter(params.arguments))
    else if (params.name === 'read_chapter') {
      const input = JSON.parse(fs.readFileSync(path.join(__dirname, 'chapter.json'), 'utf8'))
      const editable = editGrantPresent()
      text = editable ? input.text.replace(/^\uFEFF/u, '') : input.text
      const around = params.arguments?.around
      if (typeof around === 'string' && around.trim()) {
        const result = locatePassage(text, around, pageOffset(params.arguments?.offset), editable)
        text = editable ? JSON.stringify(result) : result.text ?? JSON.stringify(result)
      } else if (params.arguments?.offset != null || !input.nonce && text.length > 1800) {
        text = JSON.stringify(chapterPage(text, pageOffset(params.arguments?.offset)))
      } else if (input.nonce) fs.writeFileSync(path.join(__dirname, 'chapter-read'), input.nonce)
    }
    else if (params.name === 'find_settings') {
      const settings = JSON.parse(fs.readFileSync(path.join(__dirname, 'settings.json'), 'utf8'))
      text = JSON.stringify(search(settings, params.arguments?.query))
    }
    else throw new Error('未知工具')
    return { content: [{ type: 'text', text }] }
  }
  throw new Error('Unsupported method')
}
readline.createInterface({ input: process.stdin }).on('line', line => {
  let request
  try { request = JSON.parse(line) } catch { return }
  if (request.id == null) return
  let reply
  try { reply = { result: handle(request.method, request.params || {}) } }
  catch (error) { reply = { error: { code: -32602, message: error.message } } }
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: request.id, ...reply }) + '\n')
})
