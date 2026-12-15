export function buildProjectDirectoryIndex(rows) {
  const children = new Map()
  const folders = new Map()
  const byKey = new Map()
  const byLink = new Map()
  for (const row of rows) {
    if (!children.has(row.parentId)) children.set(row.parentId, [])
    children.get(row.parentId).push(row)
    if (row.folder) folders.set(row.id, row)
    byKey.set(row.key, row)
    // 链接与激活项沿用原 find 的首次命中顺序，选择项只接受真实 key。
    for (const key of [row.key, ...(row.aliases || [])]) {
      if (!byLink.has(key)) byLink.set(key, row)
    }
  }
  for (const group of children.values()) {
    group.sort((a, b) => a.order - b.order || Number(b.folder || false) - Number(a.folder || false))
  }
  return { children, folders, byKey, byLink }
}

export function collectVisibleDirectoryRows({ children }, closed) {
  const result = []
  function walk(parent, depth) {
    for (const row of children.get(parent) || []) {
      result.push({ ...row, depth })
      if (row.folder && !closed.has(row.id)) walk(row.id, depth + 1)
    }
  }
  walk('', 0)
  return result
}

export function collectValidMoveDestinations({ children, byKey, folders }, selectedKey) {
  // 从选中目录向下标记一次，避免每个候选目录都重复回溯祖先。
  const selected = byKey.get(selectedKey)
  const blocked = new Set()
  const pending = selected?.folder ? [selected] : []
  while (pending.length) {
    const row = pending.pop()
    if (blocked.has(row.id)) continue
    blocked.add(row.id)
    for (const child of children.get(row.id) || []) {
      if (child.folder) pending.push(child)
    }
  }
  return [...folders.values()].filter(row => !row.virtual && !blocked.has(row.id))
}
