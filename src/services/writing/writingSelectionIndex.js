import { collectDirectWritingBlocks } from './writingEditorBlocks.js'
import { getWritingMarkdownPosition } from './writingDocumentSchema.js'

// ProseMirror 文档不可变，选区、批注和提及可复用同一组直属块。
const blocksByDoc = new WeakMap()
const targetsByDocument = new WeakMap()

export function writingBlockIndex(doc) {
  const cached = blocksByDoc.get(doc)
  if (cached) return cached
  const byPos = new Map()
  const byNodeId = new Map()
  const parts = []
  let offset = 0
  for (const block of collectDirectWritingBlocks(doc)) {
    block.offset = offset
    byPos.set(block.pos, block)
    if (block.node.attrs.nodeId) byNodeId.set(block.node.attrs.nodeId, block)
    parts.push(block.text)
    offset += block.text.length + 1
  }
  const index = { byPos, byNodeId, fullText: parts.join('\n') }
  blocksByDoc.set(doc, index)
  return index
}

export function selectionPlainText(doc, { from, to }, start, end, allSelected) {
  const { byPos, byNodeId, fullText } = writingBlockIndex(doc)
  if (allSelected) return { text: fullText, beforeText: '', afterText: '' }
  const locate = target => byPos.get(target?.pos) || byNodeId.get(target?.node?.attrs?.nodeId)
  const first = locate(start)
  const last = from === to ? first : locate(end)
  if (!first || !last || last.pos < first.pos) {
    return {
      text: doc.textBetween(from, to, '\n'),
      beforeText: doc.textBetween(0, from, '\n'),
      afterText: doc.textBetween(to, doc.content.size, '\n')
    }
  }
  const absolute = (block, local) => block.offset + Math.max(0, Math.min(block.text.length, local || 0))
  const left = absolute(first, start.localOffset)
  const right = from === to ? left : Math.max(left, absolute(last, end.localOffset))
  return { text: fullText.slice(left, right), beforeText: fullText.slice(0, left), afterText: fullText.slice(right) }
}

// 规范文档的节点版本会领先编辑器属性。版本与 Markdown 坐标从同一份规范快照读取。
function canonicalIndex(document) {
  const cached = targetsByDocument.get(document)
  if (cached && cached.revision === document.revision) return cached
  const units = new Map()
  for (const unit of document.content) {
    const nodes = new Map()
    for (const node of unit.content) nodes.set(String(node.attrs.nodeId), node)
    units.set(String(unit.attrs.unitId), { unit, nodes })
  }
  const index = { units, revision: document.revision, positions: new Map() }
  targetsByDocument.set(document, index)
  return index
}

export function selectionTarget(document, block) {
  const { units, positions } = canonicalIndex(document)
  const unitId = String(block?.unit?.attrs?.unitId || '') || null
  const nodeId = String(block?.node?.attrs?.nodeId || '') || null
  const target = units.get(unitId)
  const node = target?.nodes.get(nodeId)
  const offset = block?.localOffset || 0
  const key = nodeId + ':' + offset
  if (!positions.has(key)) {
    // 长时间浏览同一章时，限制缓存只保留近期光标位置。
    if (positions.size >= 512) positions.delete(positions.keys().next().value)
    positions.set(key, getWritingMarkdownPosition(document, nodeId, offset))
  }
  return {
    unitId,
    unitRevision: Number(target?.unit.attrs.unitRevision ?? block?.unit?.attrs?.unitRevision ?? 0),
    nodeId,
    nodeRevision: Number(node?.attrs.nodeRevision ?? block?.node?.attrs?.nodeRevision ?? 0),
    markdown: positions.get(key)
  }
}
