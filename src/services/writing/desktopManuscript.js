import { createWritingDocument, getChapterMarkdown, getNodePlainText, getWritingDocumentMarkdown, getWritingDocumentNodes, mergeWritingDocumentFromMarkdown } from './writingDocumentSchema.js'

export { desktopManuscript } from './desktopProjectBridge.js'

export function manuscriptText(chapter) {
  const headingLine = chapter?.desktopSourceLayout?.headingLine || ''
  return headingLine + getChapterMarkdown(chapter).replace(/\r\n?/g, '\n')
}

// Original TXT files may carry a chapter heading on the first line. Only
// recognize an explicit numbered heading and leave ordinary prose untouched.
export function originalManuscriptHeading(file) {
  if (!file || !(file.originalNewline ? /\.txt$/iu : /^[^/]+\.txt$/iu).test(file.relativePath)) return ''
  const line = file.text.split('\n', 1)[0].replace(/^\uFEFF/u, '').trim()
  const heading = line.replace(/^#{1,3}\s+/u, '')
  return /^(?:第[零〇一二三四五六七八九十百千万两0-9０-９]+[章回节卷](?:[\s:：·、-]+\S.*)?|Chapter\s+(?:[0-9]+|[IVXLCDM]+)(?:[\s:：·、-]+\S.*)?)$/iu.test(heading) && heading.length <= 120 ? heading : ''
}

// A flat TXT manuscript can mark paragraphs with first-line indentation
// instead of blank lines. Keep its separators in the editor's raw Markdown.
export const ORIGINAL_MANUSCRIPT_LAYOUT_VERSION = 2

function keepUniqueLayoutIds(items, key, score) {
  const owners = new Map()
  for (const item of items) {
    const id = item.attrs[key]
    const owner = owners.get(id)
    if (!owner) { owners.set(id, item); continue }
    const keep = score(item, id) > score(owner, id) ? item : owner
    const duplicate = keep === item ? owner : item
    duplicate.attrs[key] = `${key}-${globalThis.crypto.randomUUID()}`
    owners.set(id, keep)
  }
}

function projectIndentedBody(body, knownLayout, previousDocument) {
  const paragraphs = []
  let leading = ''
  let indented = 0
  let previousIndented = false
  let adjacentIndented = false
  let singleBreakToIndented = false
  let previousHadContent = false
  for (const raw of body.match(/[^\n]*\n|[^\n]+$/gu) || []) {
    if (!raw.trim()) {
      leading += raw
      previousIndented = false
      previousHadContent = false
      continue
    }
    const indent = raw.match(/^\u3000+/u)?.[0] || ''
    if (indent) {
      indented += 1
      adjacentIndented ||= previousIndented
      singleBreakToIndented ||= previousHadContent
    }
    previousIndented = Boolean(indent)
    previousHadContent = true
    paragraphs.push({
      text: raw.slice(indent.length).replace(/\n$/u, ''),
      raw: raw.slice(indent.length),
      leading: leading + indent
    })
    leading = ''
  }
  if (!knownLayout &&
      (paragraphs.length < 2 || (!adjacentIndented && !singleBreakToIndented && indented / paragraphs.length < 0.9))) return null
  const projection = paragraphs.map(paragraph => paragraph.text).join('\n\n')
  // Reconcile the visible paragraphs, then restore the exact TXT separators.
  const previous = previousDocument && {
    ...previousDocument,
    content: (previousDocument.content || []).map(unit => ({
      ...unit,
      content: (unit.content || []).map(node => node.type === 'paragraph' && typeof node.attrs?.rawMarkdown === 'string'
        ? { ...node, attrs: { ...node.attrs, rawMarkdown: node.attrs.rawMarkdown.replace(/\n$/u, '') } }
        : node)
    }))
  }
  const document = previous ? mergeWritingDocumentFromMarkdown(projection, previous) : createWritingDocument(projection)
  const nodes = getWritingDocumentNodes(document)
  if (previous) {
    // The Markdown reconciler can reuse a positional ID that is also generated
    // for a new paragraph. Retain the existing owner when the two collide.
    const oldUnits = new Map(previous.content.map(unit => [unit.attrs.unitId, new Set(unit.content.map(node => node.attrs.nodeId))]))
    const oldNodes = new Map(getWritingDocumentNodes(previous).map(({ node, unit }) => [node.attrs.nodeId, unit.attrs.unitId]))
    keepUniqueLayoutIds(document.content, 'unitId', (unit, id) =>
      unit.content.filter(node => oldUnits.get(id)?.has(node.attrs.nodeId)).length)
    const unitByNode = new Map(nodes.map(({ node, unit }) => [node, unit.attrs.unitId]))
    keepUniqueLayoutIds(nodes.map(({ node }) => node), 'nodeId', (node, id) => Number(oldNodes.get(id) === unitByNode.get(node)))
  }
  if (nodes.length !== paragraphs.length) return null
  nodes.forEach(({ node }, index) => {
    const paragraph = paragraphs[index]
    node.attrs.leadingMarkdown = paragraph.leading
    node.attrs.rawMarkdown = paragraph.raw
    node.attrs.originalText = getNodePlainText(node)
  })
  document.meta.trailingMarkdown = leading
  document.meta.indentedTxt = true
  return getWritingDocumentMarkdown(document) === body ? document : null
}

export function originalManuscriptLayout(file, heading, previousLayout, previousDocument) {
  if (!file || typeof file.text !== 'string') return null
  const headingEnd = heading ? file.text.indexOf('\n') + 1 : 0
  if (heading && !headingEnd) return null
  const body = headingEnd ? file.text.slice(headingEnd) : file.text
  const document = projectIndentedBody(body, previousLayout?.projectId === file.projectId, previousDocument)
  return document ? { document, source: { projectId: file.projectId, headingLine: headingEnd ? file.text.slice(0, headingEnd) : '', version: ORIGINAL_MANUSCRIPT_LAYOUT_VERSION } } : null
}

export function mergeEditedManuscript(markdown, previousDocument) {
  const original = previousDocument?.meta?.indentedTxt && projectIndentedBody(markdown, true, previousDocument)
  return original || mergeWritingDocumentFromMarkdown(markdown, previousDocument)
}
