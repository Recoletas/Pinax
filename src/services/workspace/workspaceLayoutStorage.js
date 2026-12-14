import { workspaceBinding } from '../storage/workspaceBinding.js'

const layoutKey = 'pinax-layouts:v1'

// Only the navigation stores use this adapter. Keep separate workspaces
// without creating a localStorage key for each book or side panel.
export function workspaceLayoutStorage() {
  const storage = globalThis.localStorage
  const { storage: kind, projectId } = workspaceBinding()
  if (kind === 'closed') return sessionStorage
  if (kind !== 'data-kernel') return storage
  function read() {
    const raw = storage.getItem(layoutKey)
    if (raw) {
      try {
        const rows = JSON.parse(raw)
        if (Array.isArray(rows)) return rows.filter(row => typeof row?.projectId === 'string' && Array.isArray(row.layout))
      } catch { /* A damaged layout can be regenerated from the current route. */ }
    }
    return []
  }
  function values(rows) {
    return new Map((rows.find(row => row.projectId === projectId)?.layout || []).filter(pair =>
      Array.isArray(pair) && pair.length === 2 && pair.every(value => typeof value === 'string')))
  }
  function write(key, value) {
    const rows = read()
    const current = values(rows)
    if (value === null) current.delete(key)
    else current.set(key, value)
    const recent = rows.filter(row => row.projectId !== projectId).slice(0, 19)
    storage.setItem(layoutKey, JSON.stringify([{ projectId, layout: [...current] }, ...recent]))
  }
  return {
    getItem: key => values(read()).get(key) ?? null,
    setItem: (key, value) => write(key, String(value)),
    removeItem: key => write(key, null)
  }
}
