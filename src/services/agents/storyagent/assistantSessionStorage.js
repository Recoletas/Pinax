import { createBrowserStorageRepository } from '../../storage/browserStorageRepository.js'
import { requireWorkspace } from '../../storage/workspaceBinding.js'

// A live HTTP capability belongs to the connection, never a book or backup.
const sessions = new WeakMap()
export function createAssistantSessionStorage() {
  const owner = requireWorkspace()
  if (owner.storage !== 'data-kernel') return createBrowserStorageRepository()
  return {
    getText: () => sessions.get(requireWorkspace(owner)) || '',
    setText: (_, token) => sessions.set(requireWorkspace(owner), token)
  }
}
