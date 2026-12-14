import { requireWorkspace, workspaceBinding } from '../storage/workspaceBinding.js'

export function createKernelClient(owner) {
  return async (operation, input, command = false) => {
    requireWorkspace(owner)
    const bridge = globalThis.pinaxDesktop.kernel
    const result = await bridge[command ? 'command' : 'query']({ projectId: owner.projectId, operation, input })
    requireWorkspace(owner)
    if (!result.ok) throw Object.assign(new Error(result.error.message), result.error)
    return result.value
  }
}

// Synchronous project port for the existing editor transactions. A native
// workspace must fail closed if its host is no longer available.
export function desktopManuscript(input) {
  const bridge = globalThis.pinaxDesktop?.project
  const owner = workspaceBinding()
  if (owner.storage === 'browser' && !bridge) return null
  if (!bridge?.manuscript) throw Object.assign(new Error('桌面项目桥接不可用。'), { code: 'DESKTOP_IO_FAILED' })
  if (owner.storage === 'closed' && input.action !== 'catalog') {
    throw Object.assign(new Error('请先打开作品。'), { code: 'PROJECT_CLOSED' })
  }
  const result = bridge.manuscript(owner.storage === 'data-kernel' ? { ...input, directory: owner.directory } : input)
  if (!result?.ok) throw Object.assign(new Error(result?.error?.message || '无法访问本地章节文件'), result?.error)
  return result.value
}
