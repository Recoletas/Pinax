import { captureReference, REFERENCE_LIMIT } from './assistantReferences.js'
import { AUTHORING_ASSISTANT_CONVERSATION_PREFIX, createAuthoringAssistantConversationStore as createStore } from '@pinax/core/agent/authoringAssistantConversationStore'
import { createConversationStorage } from '../../storage/kernelAssistantStorage.js'
export { AUTHORING_ASSISTANT_CONVERSATION_PREFIX, AUTHORING_ASSISTANT_DRAFT_PREFIX, ASSISTANT_STOP_MESSAGES, retainAssistantSessions } from '@pinax/core/agent/authoringAssistantConversationStore'

// The core record owns the conversation shape. Keep a single copy of each
// user-picked attachment across retries, the active session and its history.
function conversationMetadata(target, source, saving) {
  const files = Object.create(null)
  function references(rows = []) {
    return rows.slice(0, REFERENCE_LIMIT).map(row => {
      const ref = captureReference(row)
      if (ref.type === 'attachment') {
        if (saving) {
          if (ref.text) files[ref.id] = ref.text
          delete ref.text
        } else {
          ref.text = source.attachments?.[ref.id]
          if (!ref.text) ref.unavailable = true
        }
      }
      return ref
    })
  }
  function request(item) {
    if (!item || item.projectId !== target.projectId) return null
    const { projectId, question, chapterId, intent, revisionMode, skills, reviewPassage, answerRequestsEdit, sampling } = item
    return { projectId, question, chapterId, intent, revisionMode, skills, reviewPassage, answerRequestsEdit, sampling,
      ...(Array.isArray(item.refs) ? { refs: references(item.refs) } : {}) }
  }
  function messages(rows, originals) {
    const prior = new Map((originals || []).map(row => [row.id, row]))
    for (const message of rows || []) {
      const original = prior.get(message.id)
      if (!original) continue
      if (message.role === 'user') {
        if (original.activatedMethods) message.activatedMethods = original.activatedMethods
        if (original.personalization) message.personalization = original.personalization
        if (original.request) message.request = request(original.request)
        message.answerVersions?.forEach((items, index) => messages(items, original.answerVersions?.[index]))
      } else if (message.kind === 'agent') {
        for (const field of ['desktopRuntimeId', 'sessionState', 'nativeSessionId', 'readOnlyEditRequest']) {
          if (original[field] !== undefined) message[field] = original[field]
        }
      }
    }
  }
  function copy(record, original) {
    if (!original) return
    if (record.contextCheckpoint && original.contextCheckpoint?.compactedAt) {
      record.contextCheckpoint.compactedAt = Number(original.contextCheckpoint.compactedAt)
      record.contextCheckpoint.projectDirectionRevision = String(original.contextCheckpoint.projectDirectionRevision || '')
    }
    messages(record.messages, original.messages)
    for (const item of record.pendingMessages || []) {
      const pending = original.pendingMessages?.find(row => row.id === item.id)
      if (pending?.request) item.request = request(pending.request)
    }
    record.lastRequest = request(original.lastRequest)
    record.revisionModeId = original.revisionModeId
    if (record !== target && original.error && record.lastRequest) record.error = original.error
    record.agentRefs = references(original.agentRefs || [])
  }
  copy(target, source)
  for (const session of target.agentSessions) copy(session, source.agentSessions?.find(item => item.sessionId === session.sessionId))
  if (saving && Object.keys(files).length) target.attachments = files
}

export function createAuthoringAssistantConversationStore({ storage = createConversationStorage() } = {}) {
  return {
    ...createStore({ storage }),
    saveConversation(projectId, record) {
      return createStore({ storage: { ...storage, setJson(key, saved) {
        conversationMetadata(saved, record, true)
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
      if (saved && raw) {
        conversationMetadata(saved, JSON.parse(raw), false)
      }
      return loaded
    }
  }
}
