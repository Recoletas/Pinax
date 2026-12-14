import { AUTHORING_ASSISTANT_CONVERSATION_PREFIX, AUTHORING_ASSISTANT_DRAFT_PREFIX } from '@pinax/core/agent/authoringAssistantConversationStore'
import { kernelRequest } from '../writing/kernelWritingBook.js'
import { getItem } from '../../composables/useStorage.js'
import { createBrowserStorageRepository } from './browserStorageRepository.js'
import { requireWorkspace, workspacePort } from './workspaceBinding.js'

const receipts = workspacePort({
  local: () => id => getItem('assistant_edit_receipt:' + id),
  kernel: () => id => kernelRequest('runtime.readEditReceipt', { id }).payload
})

export function readAssistantEditReceipt(id) {
  return receipts()(id)
}

function kernelConversations(owner) {
  const versions = new Map()
  function session(key) {
    const draft = key.startsWith(AUTHORING_ASSISTANT_DRAFT_PREFIX)
    const prefix = draft ? AUTHORING_ASSISTANT_DRAFT_PREFIX : AUTHORING_ASSISTANT_CONVERSATION_PREFIX
    if (!key.startsWith(prefix) || decodeURIComponent(key.slice(prefix.length)) !== owner.projectId) {
      throw Object.assign(new Error('对话与当前作品不符。'), { code: 'PROJECT_CHANGED' })
    }
    return draft ? 'assistant-draft' : 'assistant-conversations'
  }
  return {
    getText(key) {
      const id = session(key)
      const record = kernelRequest('runtime.readSession', { id, withVersion: true }, owner.projectId)
      versions.set(id, record.contentHash)
      return record.payload ? JSON.stringify(record.payload) : null
    },
    setJson(key, payload) {
      const id = session(key)
      const result = kernelRequest('runtime.saveSession', {
        id, payload, expectedHash: versions.get(id) ?? null
      }, owner.projectId)
      versions.set(id, result.contentHash)
      return true
    }
  }
}

// Each editor keeps its own version and binding, including when two directories
// contain copies of the same project.
export function createConversationStorage() {
  const owner = requireWorkspace()
  const store = owner.storage === 'data-kernel' ? kernelConversations(owner) : createBrowserStorageRepository()
  return {
    getText(key) {
      requireWorkspace(owner)
      return store.getText(key)
    },
    setJson(key, payload) {
      requireWorkspace(owner)
      return store.setJson(key, payload)
    }
  }
}
