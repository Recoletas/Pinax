import { getNodePlainText, getWritingDocumentMarkdown, getWritingDocumentNodes, getWritingMarkdownPosition } from './writingDocumentSchema.js'

export function boundOffset(length, predicate) {
  let low = 0, high = length
  while (low < high) {
    const middle = (low + high) >>> 1
    if (predicate(middle)) high = middle
    else low = middle + 1
  }
  return low
}

// Some TXT chapters display their first line in the title input instead of
// the prose editor. Only select the title if it is the actual source line.
export function titleSelection(chapter, source, liveHash, title) {
  const head = chapter?.desktopSourceLayout?.headingLine?.replace(/^\uFEFF/u, '')
  if (!head || !title || !source.contentHash || liveHash !== source.contentHash) return null
  const index = head.indexOf(title)
  if (index < 0 || source.start < index || source.end > index + title.length ||
    head.slice(source.start, source.end) !== source.matchText) return null
  return [source.start - index, source.end - index]
}

// The ledger records UTF-16 offsets in the full LF manuscript. The editor
// selects visible text within nodes, with the heading and markup removed.
export function manuscriptSelection(document, chapter, source, liveHash) {
  if (!document || !chapter || !source.contentHash || liveHash !== source.contentHash) return null
  const head = chapter.desktopSourceLayout?.headingLine || ''
  const markdown = getWritingDocumentMarkdown(document)
  const bodyStart = head.replace(/^\uFEFF/u, '').length - Number(!head && markdown.startsWith('\uFEFF'))
  const start = source.start - bodyStart, end = source.end - bodyStart
  if (start < 0 || !(end > start) || markdown.slice(start, end) !== source.matchText) return null
  const blocks = getWritingDocumentNodes(document).filter(({ node }) => getNodePlainText(node).length)
  function position(index, local) {
    return getWritingMarkdownPosition(document, blocks[index].node.attrs.nodeId, local)
  }
  const first = boundOffset(blocks.length, i => position(i, getNodePlainText(blocks[i].node).length) > start)
  const last = boundOffset(blocks.length, i => position(i, 0) >= end) - 1
  if (first > last) return null
  function point(index, offset) {
    const node = blocks[index].node
    return [node.attrs.nodeId, boundOffset(getNodePlainText(node).length, n => position(index, n) >= offset)]
  }
  const from = point(first, start), to = point(last, end)
  return first === last && from[1] >= to[1] ? null : [...from, ...to]
}
