import { diffChars } from 'diff'

export const REVISION_MODES = Object.freeze([
  { id: 'spot-fix', title: '定点修复', guidance: '只修引用选段内的指定问题。' },
  { id: 'polish', title: '表层润色', guidance: '保留情节和段落结构，仅改善措辞与流畅度。' },
  { id: 'rewrite', title: '段落重写', guidance: '只重写指定选段，保留事实与人物设定。' },
  { id: 'rework', title: '结构重排', guidance: '可调整节奏、视角及事件，改动交由作者审阅。' },
  { id: 'anti-detect', title: '去 AI 味', guidance: '局部替换套话、重复转折与机械表达。' }
].map(Object.freeze))

export function revisionMode(id) {
  const mode = REVISION_MODES.find(item => item.id === id)
  if (!mode) throw Object.assign(new RangeError('未知改稿模式。'), { code: 'invalid-revision-mode' })
  return mode
}

function withinSelection(change, selections) {
  return selections.some(ref => {
    const match = /^(\d+)-(\d+)$/u.exec(ref.sourceLocator)
    if (!match || change.targetId !== ref.sourceDocumentId) return false
    const start = Number(match[1]), end = Number(match[2])
    return change.baseline?.slice(start, end) === ref.text &&
      change.anchor?.from >= start && change.anchor?.to <= end
  })
}

function scopeReason(mode, change, selections) {
  if (mode === 'rework') return '结构调整需逐处审阅。'
  if (['spot-fix', 'rewrite'].includes(mode) && !withinSelection(change, selections)) return '改动未能定位到本轮指定的选段。'
  if (mode === 'rewrite') return ''
  const before = String(change.before || ''), after = String(change.after || '')
  if (change.operation !== 'replace' || before.split(/\r?\n/u).length !== after.split(/\r?\n/u).length) return '改动涉及段落增删。'
  const parts = diffChars(before, after, { timeout: 35 })
  if (!parts) return '改动范围较大。'
  const shared = parts.reduce((n, part) => n + (part.added || part.removed ? 0 : part.count), 0)
  const length = Math.max(Array.from(before).length, Array.from(after).length)
  if (length - shared > 8 && shared < length * (mode === 'polish' ? 0.4 : 0.65)) return '替换幅度超出当前改稿模式。'
  return ''
}

export function assessRevisionProposal(proposal, modeId, selections = []) {
  const mode = revisionMode(modeId)
  for (const change of proposal.changes || []) {
    if (change.kind !== 'chapter' || change.field !== 'content' || change.operation === 'create') continue
    const reason = scopeReason(mode.id, change, selections)
    if (reason) return { ...proposal, revisionMode: mode.id, scopeWarning: { code: 'scope-exceeded', reason } }
  }
  return { ...proposal, revisionMode: mode.id }
}
