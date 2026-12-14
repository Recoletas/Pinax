import { requireWorkspace } from '../storage/workspaceBinding.js'
import { createKernelClient } from '../writing/desktopProjectBridge.js'
import { kernelRequest, readKernelWritingBooks } from '../writing/kernelWritingBook.js'
import { getItem, STORAGE_KEYS } from '../../composables/useStorage.js'

const collections = new Map([
  [STORAGE_KEYS.MEDIA_ASSETS, 'media'],
  [STORAGE_KEYS.PROSE_IMAGE_LIBRARY, 'illustrations'],
  [STORAGE_KEYS.POETRY_IMAGE_LIBRARY_V1, 'poetry'],
  [STORAGE_KEYS.NARRATIVE_ASSETS, 'materials']
])

let current
export function kernelMediaStorage() {
  const owner = requireWorkspace()
  const { projectId } = owner
  if (current?.owner === owner) return current
  const versions = new Map()
  current = {
    owner,
    getItem(key) {
      requireWorkspace(owner)
      const kind = collections.get(key)
      if (!kind) {
        if (key === STORAGE_KEYS.WRITING_BOOKS) return JSON.stringify(readKernelWritingBooks())
        return JSON.stringify(getItem(key) || [])
      }
      versions.delete(kind)
      const { items, contentHash } = kernelRequest('asset.list', { kind }, projectId)
      const text = JSON.stringify(items)
      versions.set(kind, { text, contentHash })
      return text
    },
    setItem(key, text) {
      requireWorkspace(owner)
      const kind = collections.get(key)
      const baseline = versions.get(kind)
      if (!baseline) throw new Error('请先读取素材目录')
      if (baseline.text === text) return
      const saved = kernelRequest('asset.save', { kind, items: JSON.parse(text), expectedHash: baseline.contentHash }, projectId)
      versions.set(kind, { text, contentHash: saved.contentHash })
    }
  }
  return current
}

export function createKernelBinaryStore() {
  const call = createKernelClient(requireWorkspace())
  const versions = new Map()
  return {
    keys: () => call('asset.listBinary', {}),
    async get(id) {
      const row = await call('asset.readBinary', { id })
      versions.set(id, row?.contentHash ?? null)
      if (!row) return null
      const binary = atob(row.base64)
      const bytes = new Uint8Array(binary.length)
      for (let i = 0; i < bytes.length; ++i) bytes[i] = binary.charCodeAt(i)
      return new Blob([bytes], { type: row.mimeType })
    },
    async put(id, blob) {
      const bytes = new Uint8Array(await blob.arrayBuffer())
      const { contentHash } = await call('asset.putBinary', { id, expectedHash: versions.get(id) ?? null,
        mimeType: blob.type || 'application/octet-stream', bytes }, true)
      versions.set(id, contentHash)
    },
    async delete(id) {
      if (!versions.has(id)) await this.get(id)
      if (!versions.get(id)) return
      await call('asset.deleteBinary', { id, expectedHash: versions.get(id) }, true)
      versions.set(id, null)
    }
  }
}
