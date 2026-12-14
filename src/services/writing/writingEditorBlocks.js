// 正文偏移以 writingUnit 的直属块为准。引用内的段落属于同一个块，段间占两个换行符。
export function editorBlockPlainText(node) {
  if (node?.type?.name === 'blockquote') {
    const parts = []
    node.forEach((child) => parts.push(child.textContent || ''))
    return parts.join('\n\n')
  }
  return String(node?.textContent || '')
}

export function collectDirectWritingBlocks(doc) {
  const blocks = []
  doc?.forEach?.((unit, unitPos) => {
    if (unit.type.name !== 'writingUnit') return
    unit.forEach((node, blockOffset) => {
      blocks.push({
        node,
        pos: unitPos + 1 + blockOffset,
        text: editorBlockPlainText(node)
      })
    })
  })
  return blocks
}

export function editorBlockTextOffsetAtPosition(node, nodePos, documentPos) {
  const text = editorBlockPlainText(node)
  if (!node || node.type.name !== 'blockquote') {
    return Math.max(0, Math.min(text.length, documentPos - nodePos - 1))
  }
  let plainOffset = 0
  let childPos = nodePos + 1
  for (let index = 0; index < node.childCount; index += 1) {
    const child = node.child(index)
    const childTextLength = child.textContent.length
    const childTextStart = childPos + 1
    const childTextEnd = childTextStart + child.content.size
    if (documentPos <= childTextEnd) {
      return Math.max(0, Math.min(text.length, plainOffset + documentPos - childTextStart))
    }
    plainOffset += childTextLength
    childPos += child.nodeSize
    if (index < node.childCount - 1) plainOffset += 2
  }
  return text.length
}

export function editorDocumentPositionAtBlockOffset(location, requestedOffset = 0) {
  const node = location?.node
  const nodePos = Number(location?.pos)
  if (!node || !Number.isFinite(nodePos)) return null
  const text = location.text ?? editorBlockPlainText(node)
  let remaining = Math.max(0, Math.min(text.length, Number(requestedOffset) || 0))
  if (node.type.name !== 'blockquote') return nodePos + 1 + remaining
  let childPos = nodePos + 1
  for (let index = 0; index < node.childCount; index += 1) {
    const child = node.child(index)
    const childTextLength = child.textContent.length
    if (remaining <= childTextLength) return childPos + 1 + remaining
    remaining -= childTextLength
    childPos += child.nodeSize
    if (index < node.childCount - 1) remaining = Math.max(0, remaining - 2)
  }
  return Math.max(nodePos + 1, nodePos + node.nodeSize - 1)
}

export function resolveEditorBlockSelection(currentEditor, probePosition, cursorPosition = probePosition) {
  const resolved = currentEditor.state.doc.resolve(
    Math.max(0, Math.min(currentEditor.state.doc.content.size, probePosition))
  )
  let unitDepth = -1
  for (let depth = resolved.depth; depth > 0; depth -= 1) {
    if (resolved.node(depth).type.name === 'writingUnit') {
      unitDepth = depth
      break
    }
  }
  const blockDepth = unitDepth + 1
  if (unitDepth > 0 && blockDepth <= resolved.depth) {
    const unit = resolved.node(unitDepth)
    const node = resolved.node(blockDepth)
    const pos = resolved.before(blockDepth)
    return {
      node,
      unit,
      unitPos: resolved.before(unitDepth),
      pos,
      localOffset: editorBlockTextOffsetAtPosition(node, pos, cursorPosition)
    }
  }
  return null
}
