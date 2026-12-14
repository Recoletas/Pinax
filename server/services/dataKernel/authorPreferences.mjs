import { fileHash } from './files.mjs'

// A human edit breaks the link to a candidate. Only a line with both its
// original wording and its exact ownership mark can be removed on withdrawal.
const marker = / <!-- pinax-pref:[0-9a-f]{64} -->(?=\r?$)/gmu
export const preferenceText = text => text?.replace(marker, '') ?? null

export function retainPreferenceMarks(previous, text) {
  const marks = new Map()
  for (const line of (previous || '').split(/\r?\n/u)) {
    const visible = preferenceText(line)
    if (visible !== line) marks.set(visible, line)
  }
  return text.split(/(\r?\n)/u).map(line => {
    const marked = marks.get(line)
    marks.delete(line)
    return marked || line
  }).join('')
}

const active = item => item?.scope === 'global-author' && item.kind === 'author-preference' &&
  item.status === 'active' && item.authority === 'accepted'
const wording = item => active(item) ? item.content.replace(/\s+/gu, ' ').trim() : ''

export function publishPreferenceChanges(projectId, previous, next, preferences) {
  const byId = new Map(next.map(row => [row.id, row]))
  const changes = previous.filter(row => wording(row) !== wording(byId.get(row.id)))
  if (!changes.length) return
  const current = preferences()
  let text = current.text || ''
  const newline = text.includes('\r\n') ? '\r\n' : '\n'
  for (const row of changes) {
    const mark = ' <!-- pinax-pref:' + fileHash(JSON.stringify([projectId, row.id])) + ' -->'
    const oldValue = wording(row)
    const value = wording(byId.get(row.id))
    const before = '- ' + oldValue + mark
    if (oldValue) {
      const lines = text.split(/(?<=\n)/u)
      const index = lines.findIndex(line => line.replace(/\r?\n$/u, '') === before)
      if (index < 0) continue
      lines.splice(index, 1)
      text = lines.join('')
    }
    if (!value || text.split(/\r?\n/u).includes('- ' + value + mark)) continue
    if (text && !text.endsWith('\n')) text += newline
    text += '- ' + value + mark + newline
  }
  if (text !== (current.text || '')) preferences({ text, expectedHash: current.contentHash }, true)
}
