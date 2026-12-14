import { requireWorkspace } from './workspaceBinding.js'
import { kernelRequest } from '../writing/kernelWritingBook.js'

// One version per named session and per reader. A second window must not
// silently overwrite a queue or recovery record it has never read.
export function createKernelRuntimeRecord(owner) {
  const versions = new Map()
  function read(id, projectId = owner.projectId) {
    requireWorkspace(owner)
    const { contentHash, payload } = kernelRequest('runtime.readSession', { id, withVersion: true }, projectId)
    versions.set(projectId + ':' + id, contentHash)
    return payload?.value ?? null
  }
  function write(id, value, projectId = owner.projectId) {
    requireWorkspace(owner)
    const key = projectId + ':' + id
    const { contentHash } = kernelRequest('runtime.saveSession', {
      id, expectedHash: versions.get(key) ?? null, payload: { value }
    }, projectId)
    versions.set(key, contentHash)
    return true
  }
  return { read, write }
}
