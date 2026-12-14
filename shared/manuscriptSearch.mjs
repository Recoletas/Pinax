// Offsets in assistant tools are UTF-16 positions in the displayed, LF-normalized manuscript.
export function planChapterSearch(args, { chapters, currentId }) {
  if (args.scope !== undefined && !['previous', 'following', 'book'].includes(args.scope)) throw new Error('未知章节范围')
  if (args.scope === 'following' && args.previousCount != null) throw new Error('查后文时不能限定前几章。')
  const earlier = args.scope === 'previous' || args.previousCount != null
  const currentIndex = chapters.findIndex(chapter => chapter.id === (args.anchorChapterId ?? currentId))
  if (currentIndex < 0) throw new Error('定位章节不在本书目录内')
  let scope = earlier ? chapters.slice(0, currentIndex) : args.scope === 'following' ? chapters.slice(currentIndex + 1) : chapters
  if (args.previousCount != null) scope = scope.slice(-positiveInt(args.previousCount))
  const values = args.terms ?? []
  if (!Array.isArray(values) || values.length > 6 || values.some(q => typeof q !== 'string' || !q.trim() || q.length > 80)) throw new Error('terms 需要一至六个有效原词，或留空列出章节')
  const terms = [...new Set(values.map(q => q.trim()))]
  const offset = pageOffset(args.offset)
  return {
    targets: terms.length ? scope : scope.slice(offset, offset + 30),
    execute: (read, titleOf) => executeSearch(scope, terms, offset, read, titleOf)
  }
}

function searchChapters(args, book, read, titleOf) {
  return planChapterSearch(args, book).execute(read, titleOf)
}

function executeSearch(scope, terms, offset, read, titleOf = chapter => chapter.title) {
  if (!terms.length) {
    const page = scope.slice(offset, offset + 30).map(chapter => {
      if (chapter.available !== undefined) {
        const { available, ...row } = chapter
        return available ? row : { ...row, unreadable: true }
      }
      try { return { ...chapter, title: titleOf(chapter, read(chapter)) } }
      catch { return { ...chapter, unreadable: true } }
    })
    return { chapterCount: scope.length, chapters: page, nextOffset: offset + 30 < scope.length ? offset + 30 : null }
  }
  const results = terms.map(term => ({ term, count: 0, matchedLines: 0, excerpts: [] }))
  const unreadable = []
  for (const chapter of scope) {
    let text
    try { text = read(chapter) }
    catch { unreadable.push(chapter.id); continue }
    const title = titleOf(chapter, text)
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
export function chapterTitle(chapter, text) {
  const line = text.split('\n', 1)[0].trim()
  return /^第[^\s]{1,12}[章节回]/u.test(line) && line.length <= 100 ? line : chapter.title
}

function positiveInt(value) {
  if (!Number.isSafeInteger(value) || value < 1) throw new Error('章节数须为正整数')
  return value
}
function pageOffset(value = 0) {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('offset 须为非负整数')
  return value
}

export { searchChapters, pageOffset }
