import { AUTHORING_ASSISTANT_CONVERSATION_PREFIX, createAuthoringAssistantConversationStore as createStore } from '@pinax/core/agent/authoringAssistantConversationStore'
import { createBrowserStorageRepository } from '../../storage/browserStorageRepository.js'
export { AUTHORING_ASSISTANT_CONVERSATION_PREFIX, AUTHORING_ASSISTANT_DRAFT_PREFIX, ASSISTANT_STOP_MESSAGES, retainAssistantSessions } from '@pinax/core/agent/authoringAssistantConversationStore'

// Core stores catalogue references by ID. A selected passage is a snapshot
// and has no catalogue entry to retrieve after the editor closes.
function restoreSelections(target, source) {
  const copy = (record, original) => {
    record.agentRefs = record.agentRefs.flatMap(ref => {
      if (ref.type !== 'selection') return [ref]
      const selection = original?.agentRefs?.find(item => item.type === ref.type && item.id === ref.id)
      if (!selection?.text && !selection?.summary) return []
      return [{ ...ref, text: selection.text || selection.summary, sourceLocator: selection.sourceLocator || '',
        sourceDocumentId: selection.sourceDocumentId || '', sourceRefs: selection.sourceRefs || [] }]
    })
  }
  copy(target, source)
  for (const session of target.agentSessions) copy(session, source.agentSessions?.find(item => item.sessionId === session.sessionId))
}

export function createAuthoringAssistantConversationStore({ storage = createBrowserStorageRepository() } = {}) {
  return {
    ...createStore({ storage }),
    saveConversation(projectId, record) {
      return createStore({ storage: { ...storage, setJson(key, saved) {
        restoreSelections(saved, record)
        return storage.setJson(key, saved)
      } } }).saveConversation(projectId, record)
    },
    load(projectId) {
      let raw
      const loaded = createStore({ storage: { ...storage, getText(key) {
        const text = storage.getText(key)
        if (key.startsWith(AUTHORING_ASSISTANT_CONVERSATION_PREFIX)) raw = text
        return text
      } } }).load(projectId)
      const saved = loaded.conversation
      if (saved && [saved, ...saved.agentSessions].some(session => session.agentRefs.some(ref => ref.type === 'selection'))) {
        restoreSelections(saved, JSON.parse(raw))
      }
      return loaded
    }
  }
}
