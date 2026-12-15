import { questionWithSelections } from '../services/agents/authoring/assistantSelectionQuotes.js'
import { createAssistantPermissionPreference } from '../../shared/assistantPermission.js'
import { normalizeAssistantSampling } from '../services/agents/authoring/assistantRegenerateOptions.js'
import { computed } from 'vue'
import { retainAssistantSessions } from '../services/agents/authoring/authoringAssistantConversationStore.js'
import { messageId, normalizedText, cloneSnapshot } from './authoringAssistantSnapshots.js'

export function createAssistantSessions({
  activeEntry, reviewedMessageId, conversationStore, agentEngine, editorAttached, isDisposed,
  ask, confirmTaskStopped, scheduleStalenessRefresh, syncPersistenceError
}) {
  function syncSession(entry) {
    const state = entry.state
    if (!state.activeSessionId) return
    const previous = state.agentSessions.find(session => session.sessionId === state.activeSessionId)
    const record = { sessionId: state.activeSessionId, projectId: entry.projectId, title: (previous?.title !== '新对话' ? previous?.title : '') || state.messages.find(message => message.question)?.question?.slice(0, 40) || '新对话',
      archived: Boolean(previous?.archived), lastRequest: state.lastRequest, error: state.error, revisionModeId: state.revisionModeId, agentPermission: state.agentPermission, updatedAt: Date.now(), messages: state.messages, pendingMessages: state.pendingMessages, draft: state.draft, selectedIntent: state.selectedIntent, agentTaskId: state.agentTaskId, contextCheckpoint: state.contextCheckpoint, contextCompactedAt: state.contextCompactedAt, agentRefs: state.agentRefs, agentSkills: state.agentSkills }
    state.agentSessions = retainAssistantSessions([record, ...state.agentSessions.filter(session => session.sessionId !== state.activeSessionId)])
  }
  function selectSession(sessionId) {
    return switchSession(sessionId)
  }

  function switchSession(sessionId, branch = null) {
    const entry = activeEntry.value
    if (entry.state.busy || entry.state.agentStopPending || entry.state.agentAdoptionBusy || entry.state.activeSessionId === sessionId) return false
    if (!branch && persistConversation(entry)?.ok !== true) return false
    // Replace fields without mutating the outgoing session so rollback keeps its references.
    const previous = { ...entry.state }
    const saved = branch || (sessionId ? entry.state.agentSessions.find(session => session.sessionId === sessionId) : {})
    if (!saved) return false
    if (branch) entry.state.agentSessions = [branch, ...entry.state.agentSessions]
    entry.state.agentPermission = createAssistantPermissionPreference(saved.agentPermission)
    entry.state.activeSessionId = sessionId
    entry.state.revisionModeId = saved.revisionModeId || 'polish'
    entry.state.messages = cloneSnapshot(saved.messages || [])
    entry.state.draft = saved.draft || ''
    entry.state.selectedIntent = saved.selectedIntent || 'free'
    entry.state.agentTaskId = saved.agentTaskId || ''
    entry.state.contextCheckpoint = saved.contextCheckpoint || null
    entry.state.contextCompactedAt = Number(saved.contextCompactedAt) || 0
    entry.state.pendingMessages = saved.pendingMessages || []; entry.state.queuePaused = true
    entry.state.agentSkills = saved.agentSkills || []
    entry.state.agentRefs = saved.agentRefs || []
    entry.state.lastRequest = saved.lastRequest || null
    entry.state.error = saved.error || ''
    entry.state.status = entry.state.messages.at(-1)?.status || 'idle'
    entry.state.hasUnread = false
    if (persistConversation(entry)?.ok !== true) {
      Object.assign(entry.state, previous)
      syncPersistenceError(entry)
      return false
    }
    entry.runtime.token += 1
    entry.runtime.staleToken += 1
    agentEngine?.revokePermission?.()
    reviewedMessageId.value = ''
    persistDraft(entry)
    scheduleStalenessRefresh()
    return true
  }
  function newConversation() {
    const entry = activeEntry.value
    if (entry.state.busy || entry.state.agentStopPending || entry.state.agentAdoptionBusy) return false
    if (!entry.state.activeSessionId) { entry.state.draft = ''; entry.state.agentRefs = []; entry.state.revisionModeId = 'polish'; return true }
    return selectSession('')
  }
  function branchConversation(id, { before = false } = {}) {
    const entry = activeEntry.value
    const state = entry.state
    if (state.busy || state.agentStopPending || state.agentAdoptionBusy || isDisposed() || !entry.runtime.canSaveConversation) return false
    const index = state.messages.findIndex(message => message.id === id)
    if (index < 0 || persistConversation(entry)?.ok !== true) return false
    const history = state.messages.slice(0, index + (before ? 0 : 1)).map(message => {
      const copy = cloneSnapshot(message)
      copy.id = messageId(copy.role === 'user' ? 'question' : 'answer')
      // A branch is conversation history, not another editable copy of old proposals.
      for (const key of ['proposal', 'adoptionReceipt', 'toolResults', 'taskId', 'beatPlan', 'answerVersions', 'answerVersionIndex', 'answerVersionQuestions']) delete copy[key]
      return copy
    })
    const sessionId = messageId('session')
    const source = state.agentSessions.find(session => session.sessionId === state.activeSessionId)
    return switchSession(sessionId, { sessionId, projectId: entry.projectId, title: `${source?.title || '对话'} · 分支`.slice(0, 80), messages: history, updatedAt: Date.now(), agentTaskId: '', agentRefs: [], agentSkills: state.agentSkills })
  }
  async function editQuestion(id, text) {
    const question = activeEntry.value.state.messages.find(item => item.id === id && item.role === 'user')
    const edited = normalizedText(text)
    if (!question || !edited) return false
    return regenerateQuestion(question, null, edited)
  }
  function answerVersionInfo(id) {
    const history = activeEntry.value.state.messages
    const index = history.findIndex(message => message.id === id && message.role === 'assistant')
    const question = index < 0 ? null : history.slice(0, index).findLast(message => message.role === 'user')
    return { question, index: question?.answerVersionIndex || 0, count: question?.answerVersions?.length || 1 }
  }
  function setVersionQuestion(message, text) {
    if (message.request) message.request = { ...message.request, question: text }
    message.question = questionWithSelections(text, message.request?.reviewPassage ? [message.request.reviewPassage] : message.request?.refs)
  }
  function commitVersion(entry, previous) {
    if (persistConversation(entry)?.ok !== true) {
      Object.assign(entry.state, previous)
      syncPersistenceError(entry)
      return false
    }
    reviewedMessageId.value = ''
    agentEngine?.revokePermission?.()
    return true
  }
  function selectAnswerVersion(id, index) {
    const entry = activeEntry.value, state = entry.state
    const info = answerVersionInfo(id)
    let question = info.question
    if (!question || state.busy || state.agentAdoptionBusy || isDisposed() || !Number.isInteger(index)
      || index < 0 || index >= info.count || index === info.index || persistConversation(entry)?.ok !== true) return false
    const selected = question.answerVersions?.[index]
    if (!Array.isArray(selected)) return false
    const questionIndex = state.messages.indexOf(question)
    const previous = { ...state }
    question = cloneSnapshot(question)
    question.answerVersions[info.index] = cloneSnapshot(state.messages.slice(questionIndex + 1))
    question.answerVersionIndex = index
    setVersionQuestion(question, question.answerVersionQuestions?.[index] ?? question.request?.question ?? question.question)
    state.contextCheckpoint = null
    state.contextCompactedAt = 0
    state.messages = [...state.messages.slice(0, questionIndex), question, ...cloneSnapshot(selected)]
    state.error = ''; state.lastRequest = null
    state.status = state.messages.at(-1)?.status || 'idle'
    state.agentTaskId = ''
    if (!commitVersion(entry, previous)) return false
    scheduleStalenessRefresh()
    return true
  }
  async function regenerateAnswer(id, params = null) {
    return regenerateQuestion(answerVersionInfo(id).question, params)
  }
  async function regenerateQuestion(question, params = null, editedText = null) {
    const entry = activeEntry.value, state = entry.state
    const sampling = params ? normalizeAssistantSampling(params) : null
    if (!question || params && (!sampling || !agentEngine) || state.busy || state.agentAdoptionBusy
      || isDisposed() || !editorAttached() || !entry.runtime.canSaveConversation) return false
    if (entry.runtime.cancellation || state.agentStopPending) {
      if (!await confirmTaskStopped(entry) || entry !== activeEntry.value || state.busy || isDisposed() || !state.messages.includes(question)) return false
    }
    if (entry.runtime.agentTurn) {
      await entry.runtime.agentTurn.settled
      if (entry !== activeEntry.value || state.busy || isDisposed() || !state.messages.includes(question)) return false
    }
    if (question.request?.chapterId && question.request.chapterId !== String(agentEngine?.destination?.()?.chapterId || '')) {
      state.error = '这条请求属于另一章，请切回原章重试。'
      return false
    }
    if (persistConversation(entry)?.ok !== true) return false
    const questionIndex = state.messages.indexOf(question)
    const previous = { ...state }
    question = cloneSnapshot(question)
    const versions = question.answerVersions || []
    const currentIndex = question.answerVersionIndex || 0
    versions[currentIndex] = cloneSnapshot(state.messages.slice(questionIndex + 1))
    // Versions belong to this question, never to a new conversation/session.
    const currentText = question.request?.question ?? question.question
    const questions = versions.map((_, index) => question.answerVersionQuestions?.[index] ?? currentText)
    question.answerVersions = [...versions.slice(-7), null]
    question.answerVersionQuestions = [...questions.slice(-7), editedText ?? currentText]
    setVersionQuestion(question, editedText ?? currentText)
    question.answerVersionIndex = question.answerVersions.length - 1
    state.contextCheckpoint = null
    state.contextCompactedAt = 0
    state.messages = [...state.messages.slice(0, questionIndex), question]
    state.agentTaskId = ''
    if (!commitVersion(entry, previous)) return false
    const original = question.request
    const questionText = editedText ?? original?.question ?? question.question
    const pending = ask({ ...original, question: questionText, intent: sampling?.intent || question.intent || 'free', ...(sampling ? { sampling } : {}) }, { appendUser: false, historyBranch: true })
    const succeeded = await pending
    if (state.activeSessionId === previous.activeSessionId && state.messages.length === questionIndex + 1) {
      state.messages = previous.messages
      state.contextCheckpoint = previous.contextCheckpoint
      state.contextCompactedAt = previous.contextCompactedAt
      state.agentTaskId = previous.agentTaskId
      persistConversation(entry)
    }
    return succeeded
  }
  function continueFromMessage(id) {
    const message = activeEntry.value.state.messages.find(item => item.id === id && item.role === 'assistant')
    if (!message || activeEntry.value.state.busy || activeEntry.value.state.agentAdoptionBusy) return false
    return branchConversation(id)
  }
  function renameConversation(sessionId, title) {
    const entry = activeEntry.value
    const saved = entry.state.agentSessions.find(session => session.sessionId === sessionId)
    if (!saved || !normalizedText(title) || entry.state.busy || entry.state.agentAdoptionBusy || !entry.runtime.canSaveConversation) return false
    const previous = saved.title
    saved.title = normalizedText(title).slice(0, 80)
    if (persistConversation(entry, { historyOnly: true })?.ok !== true) { entry.state.agentSessions.find(session => session.sessionId === sessionId).title = previous; return false }
    return true
  }
  function archiveConversation(sessionId, archived = true) {
    const entry = activeEntry.value, state = entry.state
    if (state.busy || state.agentStopPending || state.agentAdoptionBusy || !entry.runtime.canSaveConversation) return false
    if (persistConversation(entry)?.ok !== true) return false
    const saved = state.agentSessions.find(session => session.sessionId === sessionId)
    if (!saved) return false
    const previous = Boolean(saved.archived)
    saved.archived = Boolean(archived)
    if (persistConversation(entry)?.ok !== true) { state.agentSessions.find(session => session.sessionId === sessionId).archived = previous; return false }
    if (archived && state.activeSessionId === sessionId) {
      const next = state.agentSessions.find(session => !session.archived && session.sessionId !== sessionId)
      return next ? selectSession(next.sessionId) : newConversation()
    }
    return true
  }
  function rateMessage(id, reaction) {
    const entry = activeEntry.value
    const message = entry.state.messages.find(item => item.id === id && item.role === 'assistant')
    if (!message || !['up', 'down'].includes(reaction) || entry.state.busy || entry.state.agentAdoptionBusy || !entry.runtime.canSaveConversation) return false
    const previous = message.reaction || ''
    message.reaction = previous === reaction ? '' : reaction
    if (persistConversation(entry)?.ok !== true) { message.reaction = previous; return false }
    return true
  }
  function conversationDetails(id) {
    const entry = activeEntry.value
    if (persistConversation(entry)?.ok !== true) return null
    const session = entry.state.agentSessions.find(item => item.sessionId === id)
    return session ? cloneSnapshot({ ...session, storageKey: `authoring_assistant_conversation:${encodeURIComponent(entry.projectId)}` }) : null
  }
  function deleteConversation(sessionId) {
    const entry = activeEntry.value
    const state = entry.state
    if (state.busy || state.agentStopPending || state.agentAdoptionBusy || !entry.runtime.canSaveConversation) return false
    if (persistConversation(entry)?.ok === false) return false
    if (!state.agentSessions.some(session => session.sessionId === sessionId)) return false
    const previous = { ...state }
    state.agentSessions = state.agentSessions.filter(session => session.sessionId !== sessionId)
    if (state.activeSessionId === sessionId) {
      state.agentPermission = createAssistantPermissionPreference()
      const next = state.agentSessions[0]
      state.activeSessionId = next?.sessionId || ''
      state.messages = cloneSnapshot(next?.messages || [])
      state.draft = next?.draft || ''; state.selectedIntent = next?.selectedIntent || 'free'
      state.pendingMessages = next?.pendingMessages || []; state.queuePaused = true
      state.contextCheckpoint = next?.contextCheckpoint || null
      state.contextCompactedAt = Number(next?.contextCompactedAt) || 0
      state.agentTaskId = next?.agentTaskId || ''; state.agentRefs = next?.agentRefs || []; state.agentSkills = next?.agentSkills || []
      state.error = next?.error || ''
      state.lastRequest = next?.lastRequest || null
      state.revisionModeId = next?.revisionModeId || 'polish'
      state.status = state.messages.at(-1)?.status || 'idle'
      state.hasUnread = false
    }
    const saved = persistConversation(entry, { historyOnly: true })
    if (!saved?.ok) { Object.assign(state, previous); syncPersistenceError(entry); return false }
    if (previous.activeSessionId === sessionId) {
      entry.runtime.token += 1
      entry.runtime.staleToken += 1
      agentEngine?.revokePermission?.()
      reviewedMessageId.value = ''
    }
    persistDraft(entry)
    scheduleStalenessRefresh()
    return true
  }
  const sessions = computed(() => {
    const state = activeEntry.value.state
    const list = !state.activeSessionId || state.agentSessions.some(session => session.sessionId === state.activeSessionId)
      ? state.agentSessions : [{ sessionId: state.activeSessionId, title: '新对话', updatedAt: Date.now() }, ...state.agentSessions]
    return list.map(session => ({ sessionId: session.sessionId, title: session.title, updatedAt: session.updatedAt, archived: Boolean(session.archived), active: session.sessionId === state.activeSessionId }))
  })
  function persistConversation(entry, { historyOnly = false } = {}) {
    if (!entry.state.activeSessionId && !historyOnly) return { ok: true }
    if (!entry.projectId || !entry.runtime.canSaveConversation) return
    const sessionsBeforeSave = entry.state.agentSessions
    syncSession(entry)
    const result = conversationStore.saveConversation(entry.projectId, entry.state)
    if (!result.ok) entry.state.agentSessions = sessionsBeforeSave
    entry.runtime.conversationError = result.ok ? '' : result.error
    syncPersistenceError(entry)
    return result
  }

  function persistDraft(entry) {
    if (entry.runtime.draftTimer) clearTimeout(entry.runtime.draftTimer)
    entry.runtime.draftTimer = null
    if (!entry.projectId || !entry.runtime.canSaveDraft || !entry.state.activeSessionId) return
    const result = conversationStore.saveDraft(entry.projectId, entry.state.draft)
    entry.runtime.draftError = result.ok ? '' : result.error
    syncPersistenceError(entry)
  }

  function scheduleDraftSave(entry) {
    if (!entry.projectId) return
    if (entry.runtime.draftTimer) clearTimeout(entry.runtime.draftTimer)
    entry.runtime.draftTimer = setTimeout(() => persistDraft(entry), 450)
  }

  return {
    sessions, selectSession, newConversation, editQuestion, continueFromMessage, regenerateAnswer,
    answerVersionInfo, selectAnswerVersion, renameConversation, archiveConversation, rateMessage,
    conversationDetails, deleteConversation, syncSession, persistConversation, persistDraft, scheduleDraftSave
  }
}
