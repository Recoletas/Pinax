import { workspaceExtensions } from './workspaceExtensions.js'
export const WORKSPACE_VIEW_LIMIT = 32

// Resource identity is independent of a view's position and display title.
export const WORKSPACE_VIEW_TYPES = workspaceExtensions.views

export const WORKSPACE_MODULE_ROUTES = Object.freeze({ 'comic-editor': 'comics', 'director-editor': 'prose-essay', 'materials-editor': 'materials', 'game-editor': 'experience', 'online-editor': 'online-experience', 'map-editor': 'settings-world-map', 'entries-editor': 'settings-worldbook-advanced' })
export const isWorkspaceModule = type => Object.hasOwn(WORKSPACE_MODULE_ROUTES, type)

const text = value => typeof value === 'string' ? value.trim() : ''
export function normalizeWorkspaceResource(value) {
  if (!value || !WORKSPACE_VIEW_TYPES[value.type]) return null
  const bookId = text(value.bookId)
  const worldbookId = text(value.worldbookId)
  const id = text(value.id)
  if (!bookId && !worldbookId && value.type !== 'extensions') return null
  if ((isWorkspaceModule(value.type) || value.type === 'home') && !bookId) return null
  if (value.type === 'game-editor' && !worldbookId) return null
  if (['chapter', 'exploration'].includes(value.type) && (!bookId || !id)) return null
  if (['asset', 'comic', 'video'].includes(value.type) && (!bookId || !id)) return null
  if (['source', 'entry'].includes(value.type) && !id) return null
  const resource = { type: value.type, bookId, worldbookId, id }
  // Only navigation metadata is persisted. No content, grant or provider keys.
  for (const key of ['contentHash', 'chunkId', 'versionId', 'pageId', 'panelId', 'assetId', 'roomSlug', 'entryId', 'placeId', 'historyNodeId', 'sessionId', 'messageId', 'settingsCategory', 'entryRequestId', 'nodeId', 'extensionId']) if (text(value[key])) resource[key] = text(value[key])
  if (typeof value.matchText === 'string' && value.matchText.length) resource.matchText = value.matchText
  if (typeof value.focusEntry === 'boolean') resource.focusEntry = value.focusEntry
  if (['files', 'sources', 'knowledge'].includes(value.sourcesView)) resource.sourcesView = value.sourcesView
  if (['detail', 'table', 'graph'].includes(value.settingsView)) resource.settingsView = value.settingsView
  if (['materials', 'illustration'].includes(value.workspace)) resource.workspace = value.workspace
  if (Number.isFinite(value.start) && value.start >= 0) resource.start = value.start
  if (Number.isFinite(value.end) && value.end >= (resource.start || 0)) resource.end = value.end
  return resource
}

export function workspaceResourceKey(resource) {
  const ref = normalizeWorkspaceResource(resource)
  return ref ? JSON.stringify([ref.type, ref.bookId, isWorkspaceModule(ref.type) || ['chapter', 'exploration', 'asset', 'comic', 'video'].includes(ref.type) ? '' : ref.worldbookId, ref.id, ref.type === 'video' ? ref.versionId || '' : '']) : ''
}

// The main tab strip has one manuscript and one settings tab per workspace.
export function mainTabKind(type) {
  if (type === 'chapter') return 'chapter'
  if (['entry', 'settings-editor', 'entries-editor'].includes(type)) return 'settings'
  return ''
}

export function normalizeWorkspaceLayout(value, scope) {
  if (value?.version !== 1 || !Array.isArray(value.views)) return null
  const seen = new Set()
  const seenInstances = new Set()
  const restored = value.views.slice(0, WORKSPACE_VIEW_LIMIT).flatMap(raw => {
    const resource = normalizeWorkspaceResource(raw?.resource)
    if (!resource || resource.type === 'home' || (scope.bookId ? resource.bookId !== scope.bookId : resource.bookId || resource.worldbookId !== scope.worldbookId)) return []
    const key = workspaceResourceKey(resource)
    const id = typeof raw.id === 'string' && raw.id.length <= 4096 && raw.id ? raw.id : key
    if (seen.has(key) || seenInstances.has(id)) return []
    seen.add(key)
    seenInstances.add(id)
    return [{ id, resource, ...(typeof raw.title === 'string' && raw.title ? { title: raw.title.slice(0, 240) } : {}), pinned: Boolean(raw.pinned), group: raw.group === 'main' || id === value.mainModuleId || (value.expanded && id === value.activeId) ? 'main' : 'side' }]
  })
  const retained = new Map()
  for (const view of restored) {
    const kind = view.group === 'main' && mainTabKind(view.resource.type)
    if (!kind) continue
    const previous = retained.get(kind)
    if (!previous || view.id === value.mainModuleId || (previous.id !== value.mainModuleId && previous.id !== value.activeId)) retained.set(kind, view)
  }
  const views = restored.filter(view => {
    const kind = view.group === 'main' && mainTabKind(view.resource.type)
    return !kind || retained.get(kind) === view
  })
  const mainModuleId = views.find(view => view.group === 'main' && view.id === (value.mainModuleId || (value.expanded ? value.activeId : '')))?.id || views.find(view => view.group === 'main')?.id || ''
  const sideActiveId = views.find(view => view.group === 'side' && view.id === (value.sideActiveId || value.activeId))?.id || views.find(view => view.group === 'side')?.id || ''
  return { views, mainModuleId, sideActiveId, activeId: views.some(view => view.id === value.activeId) ? value.activeId : views.at(-1)?.id || '',
    expanded: false, hidden: Boolean(value.hidden), width: Math.min(680, Math.max(320, Number(value.width) || 420)) }
}
