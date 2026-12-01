import { diffArrays, diffChars } from 'diff'

const lines = text => {
  const value = String(text || '').replace(/\r\n/g, '\n')
  return value ? value.replace(/\n$/, '').split('\n') : []
}
export const assistantChangeGroup = change => change.kind === 'chapter' ? '正文' : change.kind === 'outline' ? '大纲' : change.entryType === 'character' ? '角色' : '设定'
export function assistantChangeDiff(change) {
  const before = lines(change.operation === 'insert' ? '' : change.before)
  const after = lines(change.after)
  const output = diffArrays(before, after).flatMap(part => {
    const type = part.added ? 'add' : part.removed ? 'remove' : 'context'
    return part.value.map(text => ({ type, text }))
  })
  if (change.details) {
    const metadata = assistantChangeDiff({ before: change.detailsBaseline || '', after: JSON.stringify(change.details, null, 2) })
    output.push({ type: 'context', text: '结构属性' }, ...metadata.lines)
  }
  let oldLine = 0, newLine = 0
  return {
    added: output.filter(line => line.type === 'add').length,
    removed: output.filter(line => line.type === 'remove').length,
    lines: output.map(line => ({ ...line, oldLine: line.type === 'add' ? '' : ++oldLine, newLine: line.type === 'remove' ? '' : ++newLine }))
  }
}


// jsdiff walks code points. Accumulate UTF-16 lengths to match manuscript
// offsets and ProseMirror text positions without splitting surrogate pairs.
export function assistantInlineChangeRanges(change) {
  const before = ['append', 'insert'].includes(change.operation) ? '' : String(change.before || '')
  const after = String(change.after || '')
  const removed = [], added = []
  let offset = 0, first = null
  const parts = diffChars(before, after, { timeout: 40 })
  if (!parts) return { first: 0, removed: before ? [{ from: 0, to: before.length }] : [], added: after ? [after] : [] }
  for (const part of parts) {
    if (part.added || part.removed) first ??= offset
    if (part.added) {
      added.push(part.value)
      continue
    }
    const end = offset + part.value.length
    if (part.removed) removed.push({ from: offset, to: end })
    offset = end
  }
  return { first: first ?? 0, removed, added }
}

export function locateAssistantChapterEdit(markdown, change) {
  if (change.operation === 'append') {
    return markdown === change.baseline || change.anchor?.prefix && markdown.endsWith(change.anchor.prefix) ? markdown.length : -1
  }
  const before = change.operation === 'insert' ? '' : change.before
  const { prefix = '', suffix = '' } = change.anchor || {}
  const contextual = prefix + before + suffix
  const match = contextual ? markdown.indexOf(contextual) : -1
  if (match >= 0 && match === markdown.lastIndexOf(contextual)) return match + prefix.length
  const exact = before ? markdown.indexOf(before) : -1
  return exact >= 0 && exact === markdown.lastIndexOf(before) ? exact : -1
}
