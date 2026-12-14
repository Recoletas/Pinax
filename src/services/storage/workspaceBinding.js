// The host selects a storage owner when it opens the project. A missing
// catalog or bridge never authorizes a change of storage.
const closed = Object.freeze({ storage: 'closed' })
const browser = Object.freeze({ storage: 'browser' })
let current = globalThis.pinaxDesktop ? closed : browser

export const workspaceBinding = () => current

export function closeWorkspace() {
  current = closed
}

export function bindDesktopWorkspace({ storage, projectId, directory }) {
  if (!projectId || !directory || !['data-kernel', 'desktop'].includes(storage)) {
    closeWorkspace()
    throw Object.assign(new Error('无法确认项目目录和存储类型。'), { code: 'PROJECT_LAYOUT_UNSUPPORTED' })
  }
  current = Object.freeze({ storage, projectId, directory })
}

export function requireWorkspace(binding = current) {
  if (binding !== current) throw Object.assign(new Error('作品已切换，请重新打开原作品。'), { code: 'PROJECT_CHANGED' })
  if (binding === closed) throw Object.assign(new Error('请先打开作品。'), { code: 'PROJECT_CLOSED' })
  return binding
}

// Construct each repository once per binding. Pending work can retain its
// original binding and reject a late write, even for two copies of one book.
export function workspacePort({ local, kernel, unavailable = requireWorkspace }) {
  const factories = { browser: local, desktop: local, 'data-kernel': kernel, closed: unavailable }
  const ports = new WeakMap()
  return () => {
    if (!ports.has(current)) ports.set(current, factories[current.storage](current))
    return ports.get(current)
  }
}
