import { latestEditState } from '../services/agents/authoring/assistantHistory.js'
import { queueAuthorPreference, readPersonalizationRequest, saveBookPersonalization } from '../services/writing/assistantPersonalization.js'
import { fatigueVocabulary } from '../../shared/fatigueReview.js'
import { sha256HexOfText } from '../services/storage/backupHash.js'
import { evaluateAssistantProposal } from '../../shared/assistantPermission.js'
import { assistantActionRisk } from '../../shared/assistantActionRisk.js'
import { mentionedWritingMethods } from '../../shared/writingSkillMethodContract.js'
import { getWritingSkillMethodText } from '../services/agents/authoring/writingSkillMethods/writingSkillMethods.js'
import { desktopManuscript } from '../services/writing/desktopManuscript.js'
import { verifyReviewSource } from '../../shared/reviewEvidenceValidator.mjs'
import { assessRevisionProposal, revisionMode } from '../../shared/revisionModeContract.js'
import { desktopToolReceipt, missingEdit, requestsArtifactChange } from '../services/agents/authoring/assistantDelivery.js'
import { captureReference, resolveTurnReferences, REFERENCE_LIMIT } from '../services/agents/authoring/assistantReferences.js'
import { writingMethodText } from '@pinax/core/agent/assistantWritingMethods'
import { questionWithSelections } from '../services/agents/authoring/assistantSelectionQuotes.js'
import { askDesktopAssistant, desktopConversationDelta, desktopEditAnswerText, runDesktopAssistant, selectedRuntime, updateDesktopReply } from './useDesktopAssistantRuntime.js'
import { assistantErrorText } from '../../shared/assistantErrors.js'
import { assistantChangeGroup } from '../services/agents/authoring/assistantChangeDiff.js'
import { pendingAssistantEdit, resolveAssistantEditReview, assistantConversationWorkingSet, assistantEditActionGroups } from '../services/agents/authoring/assistantEditReviewState.js'
import { assistantInputCandidate } from '../services/agents/authoring/assistantSuggestions.js'
import { createAssistantPermissionPreference } from '../../shared/assistantPermission.js'
import { createAssistantInputQueue } from './useAssistantInputQueue.js'
import { assistantContextMessages, assistantEditDecisions, assistantQuestionWithContext, createAssistantContextSummarizer, summarizeAssistantContext } from '../services/agents/authoring/assistantConversationContext.js'
import { toResolvedTextApiSettings } from '../services/textProviderConfigStore.js'
import { resolveSelectedTextProviderConfig } from '../services/textProviderConfigStore.js'
import { formatAssistantAnswers } from '../../shared/assistantUserInput.js'
import { runAuthoringAgentTurn } from '../services/agents/storyagent/authoringAgentTurn.js'
import { normalizeAssistantSampling } from '../services/agents/authoring/assistantRegenerateOptions.js'
import { computed, onScopeDispose, reactive, ref, unref, watch } from 'vue'
import { useComposableWorkspace } from './useComposableWorkspace.js'
import { recordAgentRequestTrace } from '../services/agents/agentRequestTrace.js'
import { requestAdvisorTask } from '../services/advisorTaskService.js'
import {
  createAuthoringKnowledgeAnswer,
  reconcileAuthoringKnowledgeAnswer
} from '../services/agents/authoring/authoringKnowledgeAnswerContract.js'
import { createAuthoringKnowledgeQuerySession } from '../services/agents/authoring/lazyAuthoringKnowledgeQuerySession.js'
import { readAssistantEditReceipt } from '../services/storage/kernelAssistantStorage.js'
import { createBrowserStorageRepository } from '../services/storage/browserStorageRepository.js'
import { ASSISTANT_STOP_MESSAGES, createAuthoringAssistantConversationStore, retainAssistantSessions } from '../services/agents/authoring/authoringAssistantConversationStore.js'

function valueOf(value) {
  return typeof value === 'function' ? value() : unref(value)
}

function normalizedText(value) {
  return String(value ?? '').trim()
}

function messageId(prefix = 'knowledge') {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

function errorMessage(error) {
  if (error?.code === 'AGENT_REQUEST_ABORTED' || error?.code === 'knowledge-read-model-aborted') return ''
  return assistantErrorText(error?.message || '助手暂时没有完成查询，请稍后重试。')
}

function reviewableProposal(message) {
  return Boolean(message?.proposal?.changes?.length && ['running', 'completed', 'cancelled', 'interrupted', 'failed', 'needs_input', 'blocked'].includes(message.status))
}

// 受限 I0 开关（round-3 K34，O0 冻结）：存储键缺省关闭；无设置页，测试经
// addInitScript 开启。逐次 ask 读取，无响应式开销。经仓库正式存储层读取，
// 不在 composable 内直接触碰浏览器存储 API。
const KNOWLEDGE_READ_MODEL_FLAG_KEY = 'pinax_knowledge_read_model_enabled'

function knowledgeReadModelFlagEnabled() {
  try {
    const storage = createBrowserStorageRepository()
    return storage.getText(KNOWLEDGE_READ_MODEL_FLAG_KEY) === '1'
  } catch {
    return false
  }
}

// 作者点过某条证据（组件在既有"回到原文"点击处登记）→ 下一次提问以该
// 来源为受信点名范围走 K 精确查询。来源来自 F2 会话的证据信封（可信链），
// 不是模型自报；接缝仍会在最新授权目录里复核，越权 typed 失败。
const knowledgeSeamTrace = (typeof window !== 'undefined')
  ? (window.__pinaxKnowledgeSeamTrace = window.__pinaxKnowledgeSeamTrace
    || { seamPrepares: 0, lastSeamRefs: [], lastFocusRef: '' })
  : { seamPrepares: 0, lastSeamRefs: [], lastFocusRef: '' }
const focusedEvidenceSources = new Map()

export function recordKnowledgeSeamFocus(sourceRef, projectId = '') {
  const ref = String(sourceRef ?? '').trim()
  const project = normalizedText(projectId)
  if (!project) return
  focusedEvidenceSources.set(project, ref)
  knowledgeSeamTrace.lastFocusRef = ref
}

function lastAnswerEvidenceRefs(messages) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message.role === 'assistant' && message.answer) {
      return (message.answer.evidence || []).map((item) => item.sourceRef)
    }
  }
  return []
}

/**
 * 焦点来源按作品隔离且单次消费：只有 ref 出现在本作品最近一次回答的
 * 证据里才生效。切书时清除焦点，避免共享世界书导致引用串入另一作品。
 */
function knowledgeSeamRequestFor(projectId, lastAnswerRefs) {
  const sourceRef = focusedEvidenceSources.get(projectId)
  if (!sourceRef) return null
  focusedEvidenceSources.delete(projectId)
  if (!knowledgeReadModelFlagEnabled()) return null
  if (!lastAnswerRefs.includes(sourceRef)) {
    knowledgeSeamTrace.staleFocusIgnored = (knowledgeSeamTrace.staleFocusIgnored ?? 0) + 1
    return null
  }
  return { enabled: true, sourceRefs: [sourceRef] }
}

const KNOWLEDGE_SEAM_STOP_MESSAGES = Object.freeze({
  'knowledge-read-model-source-unauthorized': '聚焦的资料当前不可用，本次查询已停止；请重新选择来源后再试。',
  'knowledge-read-model-required-source-does-not-fit': '聚焦的资料无法容纳在本次查询范围内，本次查询已停止。',
  'knowledge-read-model-required-source-not-requested': '聚焦的资料与本次必需来源不一致，本次查询已停止。',
  'knowledge-read-model-no-mappable-source': '聚焦的来源不是可精确查询的设定/历史/记忆资料，本次查询已停止。',
  // 作者主动停止与旧路径取消保持一致：静默结束，不当作错误提示。
  'knowledge-read-model-aborted': ''
})

function knowledgeSeamStopMessage(reason) {
  return KNOWLEDGE_SEAM_STOP_MESSAGES[reason]
    ?? '聚焦的资料当前无法查询，本次查询已停止；请重新选择来源后再试。'
}

function cloneQueryInput(value) {
  function freeze(input) {
    if (input && typeof input === 'object') {
      Object.values(input).forEach(freeze)
      Object.freeze(input)
    }
    return input
  }
  return value == null ? null : freeze(JSON.parse(JSON.stringify(value)))
}


export function useAuthoringKnowledgeAssistant(options = {}) {
  const workspace = useComposableWorkspace()
  return workspace?.attachAssistant ? workspace.attachAssistant(options) : createAuthoringKnowledgeAssistant(options)
}

export function createAuthoringKnowledgeAssistant({
  projectId,
  agentEngine = null,
  desktopContext = null,
  onReviewProposal = null,
  target = null,
  resolveLiveSource = null,
  sceneProjection = null,
  revisionSignal = null,
  editorAttached = () => true,
  attachmentRevision = () => 0,
  querySession = createAuthoringKnowledgeQuerySession(),
  executeQuery = requestAdvisorTask,
  conversationStore = createAuthoringAssistantConversationStore()
} = {}) {
  const reviewedMessageId = ref('')
  const batchAdoptionBusy = ref(false)
  const manualAdoptionCount = ref(0)
  const entries = new Map()
  let disposed = false
  const activeProjectId = computed(() => normalizedText(valueOf(projectId)))

  function getEntry(project) {
    if (entries.has(project)) return entries.get(project)
    const loaded = project ? conversationStore.load(project) : { ok: true, conversation: null, draft: '' }
    const saved = loaded.conversation || {}
    const interrupted = saved.status === 'running'
    const conversationReadError = loaded.conversationReadError || (!loaded.ok && !loaded.draftReadError ? loaded.error : '')
    const draftReadError = loaded.draftReadError || ''
    const entry = {
      projectId: project,
      state: reactive({
        messages: saved.messages || [], contextCheckpoint: saved.contextCheckpoint || null, contextCompactedAt: Number(saved.contextCompactedAt) || 0, compacting: false,
        draft: loaded.draft || '',
        selectedIntent: saved.selectedIntent || 'free',
        busy: false,
        error: interrupted ? ASSISTANT_STOP_MESSAGES.unknown : saved.error || '',
        lastRequest: saved.lastRequest || null,
        status: interrupted ? 'interrupted' : saved.status || 'idle',
        hasUnread: Boolean(saved.hasUnread),
        persistenceError: loaded.ok ? '' : loaded.error,
        revisionModeId: saved.revisionModeId || 'polish', agentTaskId: saved.agentTaskId || '', agentRefs: saved.agentRefs || [], agentSkills: saved.agentSkills || [],
        agentPermission: createAssistantPermissionPreference(saved.agentPermission),
        agentAdoptionBusy: false, agentStopPending: false, runningPermission: null, activeSessionId: saved.activeSessionId || (saved.messages?.length ? messageId('session') : ''),
        agentSessions: saved.agentSessions || [], pendingMessages: saved.pendingMessages || [], queuePaused: true
      }),
      runtime: {
        token: 0, controller: null, staleToken: 0,
        staleTimer: null, draftTimer: null,
        draftRevision: 0, requestDraftRevision: null,
        conversationError: conversationReadError, draftError: draftReadError,
        canSaveConversation: !conversationReadError, canSaveDraft: !draftReadError
      }
    }
    entries.set(project, entry)
    return entry
  }

  const activeEntry = computed(() => getEntry(activeProjectId.value))
  const inputQueue = createAssistantInputQueue({ activeEntry, send: payload => ask(payload, { attachSelections: false }), persist: entry => { const result = persistConversation(entry); persistDraft(entry); return result }, destination: () => agentEngine?.destination?.(), attached: () => !disposed && editorAttached() })
  const messages = computed(() => activeEntry.value.state.messages)
  const draft = computed({
    get: () => activeEntry.value.state.draft,
    set: (value) => {
      const entry = activeEntry.value
      entry.state.draft = String(value || '')
      entry.runtime.draftRevision += 1
      entry.runtime.canSaveDraft = true
      scheduleDraftSave(entry)
    }
  })
  const selectedIntent = computed(() => activeEntry.value.state.selectedIntent)
  const busy = computed(() => activeEntry.value.state.busy)
  const error = computed(() => activeEntry.value.state.error)
  const lastRequest = computed(() => activeEntry.value.state.lastRequest)
  const persistenceError = computed(() => activeEntry.value.state.persistenceError)
  const hasUnread = computed(() => activeEntry.value.state.hasUnread)
  const status = computed(() => activeEntry.value.state.status)
  const canSubmit = computed(() => Boolean(editorAttached() && activeProjectId.value && draft.value.trim() && !busy.value && !batchAdoptionBusy.value))

  const inputCandidate = computed(() => {
    const state = activeEntry.value.state
    if (!editorAttached() || state.busy || state.agentAdoptionBusy || state.error || state.messages.some(message => ['pending', 'partial'].includes(message.proposal?.status))) return ''
    const project = agentEngine?.projectState?.()
    return project?.bookId === activeEntry.value.projectId ? assistantInputCandidate(project, state.messages.at(-1)) : ''
  })

  function updateDraft(value) {
    draft.value = value
  }

  function syncPersistenceError(entry) {
    entry.state.persistenceError = entry.runtime.conversationError || entry.runtime.draftError || entry.runtime.traceError || ''
  }

  function syncSession(entry) {
    const state = entry.state
    if (!state.activeSessionId) return
    const previous = state.agentSessions.find(session => session.sessionId === state.activeSessionId)
    const record = { sessionId: state.activeSessionId, projectId: entry.projectId, title: (previous?.title !== '新对话' ? previous?.title : '') || state.messages.find(message => message.question)?.question?.slice(0, 40) || '新对话',
      archived: Boolean(previous?.archived), lastRequest: state.lastRequest, error: state.error, revisionModeId: state.revisionModeId, agentPermission: state.agentPermission, updatedAt: Date.now(), messages: state.messages, pendingMessages: state.pendingMessages, draft: state.draft, selectedIntent: state.selectedIntent, agentTaskId: state.agentTaskId, contextCheckpoint: state.contextCheckpoint, contextCompactedAt: state.contextCompactedAt, agentRefs: state.agentRefs, agentSkills: state.agentSkills }
    state.agentSessions = retainAssistantSessions([record, ...state.agentSessions.filter(session => session.sessionId !== state.activeSessionId)])
  }
  function selectSession(sessionId) {
    const entry = activeEntry.value
    if (entry.state.busy || entry.state.agentStopPending || entry.state.agentAdoptionBusy || entry.state.activeSessionId === sessionId) return false
    persistConversation(entry)
    const saved = sessionId ? entry.state.agentSessions.find(session => session.sessionId === sessionId) : {}
    if (!saved) return false
    entry.runtime.token += 1
    entry.runtime.staleToken += 1
    agentEngine?.revokePermission?.()
    entry.state.agentPermission = createAssistantPermissionPreference(saved.agentPermission)
    reviewedMessageId.value = ''
    entry.state.activeSessionId = sessionId
    entry.state.revisionModeId = saved.revisionModeId || 'polish'
    entry.state.messages = JSON.parse(JSON.stringify(saved.messages || []))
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
    persistConversation(entry); persistDraft(entry); scheduleStalenessRefresh()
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
    if (state.busy || state.agentStopPending || state.agentAdoptionBusy || disposed || !entry.runtime.canSaveConversation) return false
    const index = state.messages.findIndex(message => message.id === id)
    if (index < 0 || persistConversation(entry)?.ok !== true) return false
    const previous = JSON.parse(JSON.stringify(state))
    const history = state.messages.slice(0, index + (before ? 0 : 1)).map(message => {
      const copy = JSON.parse(JSON.stringify(message))
      copy.id = messageId(copy.role === 'user' ? 'question' : 'answer')
      // A branch is conversation history, not another editable copy of old proposals.
      for (const key of ['proposal', 'adoptionReceipt', 'toolResults', 'taskId', 'beatPlan', 'answerVersions', 'answerVersionIndex', 'answerVersionQuestions']) delete copy[key]
      return copy
    })
    const sessionId = messageId('session')
    const source = state.agentSessions.find(session => session.sessionId === state.activeSessionId)
    state.agentSessions.unshift({ sessionId, projectId: entry.projectId, title: `${source?.title || '对话'} · 分支`.slice(0, 80), messages: history, updatedAt: Date.now(), agentTaskId: '', agentRefs: [], agentSkills: state.agentSkills })
    if (!selectSession(sessionId) || persistConversation(entry)?.ok !== true) {
      Object.assign(state, previous)
      persistConversation(entry)
      return false
    }
    return true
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
  function selectAnswerVersion(id, index) {
    const entry = activeEntry.value, state = entry.state
    const info = answerVersionInfo(id), question = info.question
    if (!question || state.busy || state.agentAdoptionBusy || disposed || !Number.isInteger(index)
      || index < 0 || index >= info.count || index === info.index || persistConversation(entry)?.ok !== true) return false
    const questionIndex = state.messages.indexOf(question)
    const previous = JSON.parse(JSON.stringify(state.messages))
    question.answerVersions[info.index] = JSON.parse(JSON.stringify(state.messages.slice(questionIndex + 1)))
    const selected = question.answerVersions[index]
    if (!Array.isArray(selected)) return false
    question.answerVersionIndex = index
    setVersionQuestion(question, question.answerVersionQuestions?.[index] ?? question.request?.question ?? question.question)
    state.contextCheckpoint = null
    state.contextCompactedAt = 0
    state.messages = [...state.messages.slice(0, questionIndex + 1), ...JSON.parse(JSON.stringify(selected))]
    state.error = ''; state.lastRequest = null
    state.status = state.messages.at(-1)?.status || 'idle'
    reviewedMessageId.value = ''
    state.agentTaskId = ''
    agentEngine?.revokePermission?.()
    if (persistConversation(entry)?.ok !== true) { state.messages = previous; return false }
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
      || disposed || !editorAttached() || !entry.runtime.canSaveConversation) return false
    if (entry.runtime.cancellation || state.agentStopPending) {
      if (!await confirmTaskStopped(entry) || entry !== activeEntry.value || state.busy || disposed || !state.messages.includes(question)) return false
    }
    if (entry.runtime.agentTurn) {
      await entry.runtime.agentTurn.settled
      if (entry !== activeEntry.value || state.busy || disposed || !state.messages.includes(question)) return false
    }
    if (question.request?.chapterId && question.request.chapterId !== String(agentEngine?.destination?.()?.chapterId || '')) {
      state.error = '这条请求属于另一章，请切回原章重试。'
      return false
    }
    if (persistConversation(entry)?.ok !== true) return false
    const previous = JSON.parse(JSON.stringify(state.messages))
    const questionIndex = state.messages.indexOf(question)
    const versions = question.answerVersions || []
    const currentIndex = question.answerVersionIndex || 0
    versions[currentIndex] = JSON.parse(JSON.stringify(state.messages.slice(questionIndex + 1)))
    // Versions belong to this question, never to a new conversation/session.
    const currentText = question.request?.question ?? question.question
    const questions = versions.map((_, index) => question.answerVersionQuestions?.[index] ?? currentText)
    question.answerVersions = [...versions.slice(-7), null]
    question.answerVersionQuestions = [...questions.slice(-7), editedText ?? currentText]
    setVersionQuestion(question, editedText ?? currentText)
    question.answerVersionIndex = question.answerVersions.length - 1
    state.contextCheckpoint = null
    state.contextCompactedAt = 0
    state.messages = state.messages.slice(0, questionIndex + 1)
    agentEngine?.revokePermission?.()
    state.agentTaskId = ''
    reviewedMessageId.value = ''
    if (persistConversation(entry)?.ok !== true) { state.messages = previous; return false }
    const original = question.request
    const questionText = editedText ?? original?.question ?? question.question
    const pending = ask({ ...original, question: questionText, intent: sampling?.intent || question.intent || 'free', ...(sampling ? { sampling } : {}) }, { appendUser: false, historyBranch: true })
    const succeeded = await pending
    if (state.messages.length === questionIndex + 1) { state.messages = previous; persistConversation(entry) }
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
    return session ? JSON.parse(JSON.stringify({ ...session, storageKey: `authoring_assistant_conversation:${encodeURIComponent(entry.projectId)}` })) : null
  }
  function deleteConversation(sessionId) {
    const entry = activeEntry.value
    const state = entry.state
    if (state.busy || state.agentStopPending || state.agentAdoptionBusy || !entry.runtime.canSaveConversation) return false
    if (persistConversation(entry)?.ok === false) return false
    if (!state.agentSessions.some(session => session.sessionId === sessionId)) return false
    const previous = JSON.parse(JSON.stringify(state))
    state.agentSessions = state.agentSessions.filter(session => session.sessionId !== sessionId)
    if (state.activeSessionId === sessionId) {
      agentEngine?.revokePermission?.(); state.agentPermission = createAssistantPermissionPreference()
      reviewedMessageId.value = ''
      const next = state.agentSessions[0]
      state.activeSessionId = next?.sessionId || ''
      state.messages = JSON.parse(JSON.stringify(next?.messages || []))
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
      entry.runtime.token += 1; entry.runtime.staleToken += 1
    }
    const saved = persistConversation(entry, { historyOnly: true })
    if (!saved?.ok) { Object.assign(state, previous); syncPersistenceError(entry); return false }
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
    syncSession(entry)
    const result = conversationStore.saveConversation(entry.projectId, entry.state)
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

  function cancelEntry(entry, { reason = 'user-cancelled', restoreDraft = false } = {}) {
    const wasBusy = entry.state.busy
    const wasCompacting = entry.state.compacting
    const interrupted = reason !== 'user-cancelled'
    entry.state.queuePaused = true
    for (const item of entry.state.pendingMessages) item.status = 'waiting'
    entry.runtime.token += 1
    const taskId = entry.runtime.desktopTurn ? null : entry.state.agentTaskId
    if ((wasBusy || entry.state.agentStopPending) && !wasCompacting && taskId && agentEngine) {
      const executionEngine = entry.runtime.requestEngine || agentEngine
      entry.state.agentStopPending = true
      const cancellation = Promise.resolve().then(() => executionEngine.cancel(taskId)).then(result => {
        if (!result?.ok || result.stopped === false) throw new Error('远端停止尚未确认，请重试停止。')
        if (entry.runtime.cancellation === cancellation) { entry.state.agentStopPending = false; entry.runtime.cancellation = null }
        return true
      }).catch(() => {
        if (entry.runtime.cancellation === cancellation) { entry.state.error = '远端停止尚未确认，请重试停止。'; persistConversation(entry) }
        return false
      })
      entry.runtime.cancellation = cancellation
    }
    for (const message of entry.state.messages) if (message.kind === 'agent' && (message.status === 'running'
      || wasBusy && !wasCompacting && message.id === entry.runtime.agentMessageId)) {
      message.status = interrupted ? 'interrupted' : 'cancelled'
      message.stopReason = reason
      message.failureReason = ASSISTANT_STOP_MESSAGES[reason]
      for (const draft of message.generatedDrafts || []) if (draft.status === 'generating') draft.status = 'interrupted'
      const draft = message.generatedDrafts?.findLast(draft => draft.status === 'interrupted' || !message.proposal)?.text
      if (draft && !String(message.text || '').includes(draft)) message.text = [message.text, draft].filter(Boolean).join('\n\n')
    }
    entry.runtime.controller?.abort()
    entry.runtime.controller = null
    entry.state.busy = false
    entry.state.compacting = false
    entry.state.runningPermission = null
    if (wasBusy && !wasCompacting) {
      entry.state.status = interrupted ? 'interrupted' : 'cancelled'
      entry.state.error = interrupted ? ASSISTANT_STOP_MESSAGES[reason] : ''
      if (restoreDraft && !entry.state.draft && entry.state.lastRequest
        && entry.runtime.draftRevision === entry.runtime.requestDraftRevision) {
        entry.state.draft = entry.state.lastRequest.question
        if (!entry.state.agentRefs.length) entry.state.agentRefs = entry.state.lastRequest.refs || []
        persistDraft(entry)
      }
      persistConversation(entry)
    }
  }

  function cancel() {
    cancelEntry(activeEntry.value)
  }

  async function confirmTaskStopped(entry) {
    const pending = entry.runtime.cancellation
    if (pending && await pending !== false) return true
    if (!entry.state.agentStopPending && !pending) return true
    try {
      if (!agentEngine?.waitForTaskIdle || !entry.state.agentTaskId) return false
      await agentEngine.waitForTaskIdle(entry.state.agentTaskId, { bookId: entry.projectId })
      entry.state.agentStopPending = false
      if (entry.runtime.cancellation === pending) entry.runtime.cancellation = null
      return true
    } catch (error) {
      entry.state.agentStopPending = true
      entry.state.error = error.message || '远端停止尚未确认，请重试停止。'
      return false
    }
  }

  function clear() {
    const entry = activeEntry.value
    if (entry.state.agentStopPending) return false
    entry.runtime.canSaveConversation = true
    entry.runtime.canSaveDraft = true
    cancelEntry(entry, { restoreDraft: false })
    if (entry.state.agentStopPending) return false
    entry.runtime.staleToken += 1
    if (entry.runtime.staleTimer) clearTimeout(entry.runtime.staleTimer)
    entry.runtime.staleTimer = null
    entry.state.agentTaskId = ''
    entry.state.agentRefs = []
    entry.state.messages = []
    entry.state.contextCheckpoint = null
    entry.state.contextCompactedAt = 0
    entry.state.pendingMessages = []; entry.state.queuePaused = true
    entry.state.draft = ''
    entry.state.error = ''
    entry.state.lastRequest = null
    entry.state.status = 'idle'
    entry.state.hasUnread = false
    focusedEvidenceSources.delete(entry.projectId)
    persistConversation(entry)
    persistDraft(entry)
  }

  const compacting = computed(() => activeEntry.value.state.compacting)
  const contextCompacted = computed(() => Boolean(activeEntry.value.state.contextCheckpoint || activeEntry.value.state.contextCompactedAt))
  const canCompactContext = computed(() => {
    const state = activeEntry.value.state
    return !state.busy && !state.agentAdoptionBusy && state.messages.at(-1)?.status !== 'needs_input'
      && (agentEngine && !selectedRuntime.value ? Boolean(state.agentTaskId) : assistantContextMessages(state.messages, state.contextCheckpoint).filter(message => message.role === 'user').length > 2)
  })
  async function compactContext() {
    const entry = activeEntry.value, state = entry.state, runtime = entry.runtime
    if (!canCompactContext.value || disposed || !runtime.canSaveConversation) return false
    const previous = { contextCheckpoint: state.contextCheckpoint, contextCompactedAt: state.contextCompactedAt, status: state.status }
    const sessionId = state.activeSessionId, source = JSON.stringify(state.messages)
    const token = ++runtime.token, controller = new AbortController()
    runtime.controller = controller; runtime.requestEngine = null
    state.busy = true; state.compacting = true; state.error = ''
    let succeeded = false
    try {
      let checkpoint
      const desktop = selectedRuntime.value
      if (desktop) {
        const summarize = createAssistantContextSummarizer({
          async runGenerationTask({ baseMessages, signal }) {
            const result = await runDesktopAssistant('compact', desktop, { messages: baseMessages }, signal, messageId('compact'))
            return { content: result.text }
          }
        })
        checkpoint = await summarize(state.messages, state.contextCheckpoint, { signal: controller.signal })
      } else if (agentEngine) {
        if (!agentEngine.compact) throw new Error('运行器尚未支持会话压缩，请更新运行器；原对话已保留。')
        const result = await agentEngine.compact(state.agentTaskId, { bookId: entry.projectId, modelConfig: resolveSelectedTextProviderConfig({ task: 'assistant' }), signal: controller.signal })
        if (result?.ok !== true) throw new Error(result?.error?.message || result?.message || '上下文压缩未完成，原对话已保留。')
      } else {
        checkpoint = await summarizeAssistantContext(state.messages, state.contextCheckpoint, {
          settings: toResolvedTextApiSettings(resolveSelectedTextProviderConfig({ task: 'assistant' })), signal: controller.signal
        })
      }
      if (disposed || token !== runtime.token || controller.signal.aborted || activeEntry.value !== entry
        || state.activeSessionId !== sessionId || JSON.stringify(state.messages) !== source) return false
      state.contextCompactedAt = Date.now()
      if (!checkpoint && agentEngine && !desktop) {
        checkpoint = { throughId: state.messages.at(-1).id, summary: '旧讨论已在运行器会话中压缩。涉及作品事实时重新读取对应章节。' }
      }
      if (checkpoint) state.contextCheckpoint = { ...checkpoint, compactedAt: state.contextCompactedAt, projectDirectionRevision: agentEngine?.context?.()?.projectDirectionRevision || '' }
      if (persistConversation(entry)?.ok !== true) {
        Object.assign(state, previous); syncSession(entry)
        throw new Error(agentEngine && !desktop ? '上下文已压缩，但本地状态未能保存；原消息仍保留。' : '摘要未能保存，原上下文保持不变。')
      }
      succeeded = true
      return true
    } catch (error) {
      if (!controller.signal.aborted && token === runtime.token) state.error = errorMessage(error)
      return false
    } finally {
      if (runtime.controller === controller) { runtime.controller = null; state.busy = false }
      if (token === runtime.token) state.compacting = false
      // A summary is not a generated assistant answer and does not consume queued messages.
      if (token === runtime.token && !disposed) { state.status = previous.status; persistConversation(entry); inputQueue.afterTurn(entry, succeeded) }
    }
  }

  function selectIntent(intent) {
    const entry = activeEntry.value
    entry.state.selectedIntent = String(intent || 'free')
    persistConversation(entry)
  }

  function markRead() {
    const entry = activeEntry.value
    if (!entry.state.hasUnread) return
    entry.state.hasUnread = false
    persistConversation(entry)
  }

  function currentReconcileInput(entry, session) {
    if (entry.projectId !== activeProjectId.value || disposed) {
      return { sceneProjection: null, liveSource: null }
    }
    return {
      sceneProjection: cloneQueryInput(valueOf(sceneProjection)),
      liveSource: cloneQueryInput(typeof resolveLiveSource === 'function'
        ? resolveLiveSource({ phase: 'reconcile', session })
        : valueOf(resolveLiveSource))
    }
  }

  async function refreshEntryStaleness(entry) {
    const sourceMessages = entry.state.messages
    const sourceLength = sourceMessages.length
    if (!sourceMessages.some((message) => message.role === 'assistant' && message.answer && message.session)) return false
    const token = ++entry.runtime.staleToken
    try {
      let changed = false
      const next = await Promise.all(sourceMessages.map(async (message) => {
        if (message.role !== 'assistant' || !message.answer || !message.session) return message
        const revisions = await querySession.collectCurrentRevisions(message.session, currentReconcileInput(entry, message.session))
        if (token !== entry.runtime.staleToken || disposed) return message
        const answer = reconcileAuthoringKnowledgeAnswer(message.answer, revisions)
        if (JSON.stringify(answer) === JSON.stringify(message.answer)) return message
        changed = true
        return { ...message, answer }
      }))
      if (token === entry.runtime.staleToken && !disposed
        && entry.state.messages === sourceMessages && entry.state.messages.length === sourceLength) {
        if (changed) {
          entry.state.messages = next
          persistConversation(entry)
        }
        return true
      }
    } catch {
      // 对账无法读取时保留原证据状态，不能误报资料仍然有效。
    }
    return false
  }

  function refreshStaleness() {
    return refreshEntryStaleness(activeEntry.value)
  }

  function scheduleStalenessRefresh() {
    const entry = activeEntry.value
    if (!entry.state.messages.some((message) => message.role === 'assistant' && message.answer && message.session)) return
    if (entry.runtime.staleTimer) clearTimeout(entry.runtime.staleTimer)
    entry.runtime.staleTimer = setTimeout(() => {
      entry.runtime.staleTimer = null
      void refreshEntryStaleness(entry)
    }, 320)
  }

  async function ask(payload = {}, { appendUser = true, attachSelections = appendUser, historyBranch = false } = {}) {
    const entry = activeEntry.value
    const state = entry.state
    const runtime = entry.runtime
    const draftQuestion = normalizedText(typeof payload === 'string' ? payload : payload.question ?? state.draft)
    const intent = String(typeof payload === 'object' ? payload.intent || state.selectedIntent : state.selectedIntent)
    const project = entry.projectId
    const sampling = payload?.sampling ? normalizeAssistantSampling(payload.sampling) : null
    if (payload?.sampling && (!sampling || !agentEngine)) { state.error = '重答参数无效或当前助手不支持参数重答。'; return false }
    if (!editorAttached() || !project || !draftQuestion || state.busy || state.agentAdoptionBusy || batchAdoptionBusy.value || disposed) return false
    const initialSessionId = state.activeSessionId
    if (runtime.cancellation || state.agentStopPending) {
      if (!await confirmTaskStopped(entry) || entry !== activeEntry.value || state.activeSessionId !== initialSessionId || disposed || state.busy) return false
    }
    if (runtime.agentTurn) {
      await runtime.agentTurn.settled
      if (entry !== activeEntry.value || state.activeSessionId !== initialSessionId || disposed || state.busy) return false
    }
    if (payload?.projectId && normalizedText(payload.projectId) !== project) return false
    let methods, mode
    try {
      methods = mentionedWritingMethods(draftQuestion)
      mode = revisionMode(payload?.revisionMode ?? state.revisionModeId)
      if (payload?.reviewPassage) {
        const live = agentEngine?.reviewManuscript?.()
        if (live?.chapterId !== payload.reviewPassage.sourceDocumentId || typeof live.body !== 'string' ||
          sha256HexOfText(live.body) !== payload.reviewPassage.contentHash) throw new Error('原文已变，请重新核对')
      }
    } catch (cause) { state.error = cause.message; return false }
    const methodInstruction = methods.map(method => method.title + '（仅本轮）：' + getWritingSkillMethodText(method.methodTextId).methodText).join('\n')
    const desktopRuntime = selectedRuntime.value
    const chapterId = String(agentEngine?.destination?.()?.chapterId || '')
    if (payload?.chapterId && payload.chapterId !== chapterId) {
      state.error = '这条请求属于另一章，请切回原章重试。'
      return false
    }
    const supplied = Array.isArray(payload?.refs)
    const refs = (supplied ? payload.refs : attachSelections && !payload?.reviewPassage ? state.agentRefs : []).map(captureReference)
    const passages = payload?.reviewPassage ? [payload.reviewPassage] : refs.filter(ref => ref.type === 'selection' && ref.text)
    const pins = refs.filter(row => row.type !== 'selection')
    const skills = cloneQueryInput(payload?.skills ?? state.agentSkills)
    const question = questionWithSelections(draftQuestion, passages)
    const resendingDraft = payload === state.lastRequest && state.draft.trim() === draftQuestion &&
      state.agentRefs.length === refs.length && refs.every((ref, i) => ref.type === state.agentRefs[i].type && ref.id === state.agentRefs[i].id)
    const requestPermission = cloneQueryInput(payload?.reviewPassage && state.agentPermission.mode === 'auto'
      ? { ...state.agentPermission, mode: 'review' } : state.agentPermission)
    const expectsEdit = requestsArtifactChange(draftQuestion, payload)
    const assess = proposal => {
      const intent = { requestedEdit: expectsEdit }
      const result = assessRevisionProposal(proposal, mode.id, passages)
      const evaluation = proposal.permission && evaluateAssistantProposal(proposal.permission, proposal.changes, proposal.bookId)
      const needsGrant = evaluation?.decision === 'ask'
      const rows = needsGrant ? evaluation.needsApproval : proposal.changes
      const risk = assistantActionRisk(rows, intent)
      if (!needsGrant && !risk.confirm) return result
      const confirmation = { ...risk, affectedLines: rows.reduce((total, row) => total + Math.max(
        row.before ? row.before.split('\n').length : 0, row.after ? row.after.split('\n').length : 0), 0) }
      if (needsGrant) {
        confirmation.reason = evaluation.reasons.includes('high-impact-write') ? '大幅修改正文，需确认' : '超出本轮授权范围，需确认'
        confirmation.changeIds = rows.map(row => row.changeId)
        confirmation.suggestedGrant = evaluation.suggestedGrant
        if (proposal.permission.mode === 'auto' && !result.scopeWarning && !assistantActionRisk(evaluation.allowed, intent).confirm) {
          confirmation.autoChangeIds = evaluation.allowed.map(row => row.changeId)
        }
      }
      return { ...result, actionConfirmation: confirmation }
    }
    const personalization = appendUser ? readPersonalizationRequest(draftQuestion) : null
    const guidance = [personalization && '涉及记忆或最近重点时，保存由作者点击确认完成。请直接回应要求，避免声称已写入设置。', requestPermission.mode !== 'read' && ('正文改稿方式（如涉及改稿）：' + mode.title + '。' + mode.guidance), methodInstruction, desktopRuntime && writingMethodText(skills)].filter(Boolean).join('\n')
    const modelQuestion = guidance ? question + '\n\n' + guidance : question
    const requestModel = cloneQueryInput(resolveSelectedTextProviderConfig({ task: 'assistant' }))
    if (!state.activeSessionId) state.activeSessionId = messageId('session')
    const requestSessionId = state.activeSessionId
    const previousReply = state.messages.at(-1)
    const previousMessageId = appendUser && previousReply?.role === 'assistant' && previousReply.status === 'completed' ? previousReply.id : null
    const deltaConversation = desktopRuntime && !historyBranch ? desktopConversationDelta(state.messages, desktopRuntime.id) : undefined
    // A replay already includes the original question and possibly the failed answer.
    const replayAt = appendUser ? -1 : state.messages.findLastIndex(row => row.role === 'user')
    const history = replayAt < 0 ? state.messages : state.messages.slice(0, replayAt)
    const providerQuestion = assistantQuestionWithContext(desktopRuntime ? modelQuestion : question, history, state.contextCheckpoint)
    const editDecisions = assistantEditDecisions(state.messages, project, readAssistantEditReceipt)
    const token = ++runtime.token
    let turnSucceeded = false
    const requestAttachment = attachmentRevision()
    const requestEngine = desktopRuntime ? null : agentEngine?.capture?.() || agentEngine
    runtime.requestEngine = requestEngine
    runtime.staleToken += 1
    const controller = new AbortController()
    runtime.controller = controller
    runtime.requestDraftRevision = runtime.draftRevision
    runtime.canSaveConversation = true
    runtime.canSaveDraft = true
    state.runningPermission = requestPermission
    state.busy = true
    state.status = 'running'
    state.error = ''
    state.selectedIntent = intent
    state.lastRequest = { question: draftQuestion, intent, projectId: project, chapterId, revisionMode: mode.id, refs, skills, ...(payload?.answerRequestsEdit ? { answerRequestsEdit: true } : {}), ...(payload?.reviewPassage ? { reviewPassage: payload.reviewPassage } : {}), ...(sampling ? { sampling } : {}) }
    if (appendUser) {
      const pending = state.messages.at(-1)
      if (pending?.status === 'needs_input' && pending.questions?.length) pending.questionResponse = question
      const message = { id: messageId('question'), role: 'user', question, intent, request: state.lastRequest, ...(methods.length ? { activatedMethods: methods.map(row => row.id + '@' + row.version) } : {}), createdAt: Date.now() }
      if (personalization?.kind === 'preference') {
        const queued = queueAuthorPreference(personalization.content, {
          projectId: project, sessionId: requestSessionId, messageIds: [message.id], reason: 'explicit-correction'
        })
        if (queued.queued) message.personalization = { ...personalization, question: draftQuestion, candidateId: queued.candidate.id }
      } else if (personalization) message.personalization = { ...personalization, question: draftQuestion }
      state.messages.push(message)
    }
    // 只清掉实际发送的草稿；等待期间作者可以继续输入下一问。
    if (((!supplied && attachSelections) || resendingDraft) && !payload?.reviewPassage) state.agentRefs = desktopRuntime ? [] : pins
    if ((!supplied || resendingDraft) && state.draft.trim() === draftQuestion) state.draft = ''
    const checkpoint = persistConversation(entry)
    persistDraft(entry)

    try {
      if (checkpoint?.ok === false && refs.some(ref => ref.type === 'attachment')) throw new Error(checkpoint.error || '附件未能保存，请减小文件后重试。')
      const references = pins.length ? await resolveTurnReferences(pins, project, agentEngine, controller.signal) : []
      if (token !== runtime.token || disposed || controller.signal.aborted) return false
      if (pins.length && (!editorAttached() || requestAttachment !== attachmentRevision() || chapterId !== String(agentEngine?.destination?.()?.chapterId || ''))) {
        throw new Error('文稿已切换，请回到原稿后重新发送。')
      }
      if (desktopRuntime) {
        const id = messageId('agent')
        runtime.desktopTurn = id
        runtime.agentMessageId = id
        const message = reactive({ id, role: 'assistant', kind: 'agent', status: 'running', projectId: project,
          chapterId, text: '', tools: [], toolResults: [], createdAt: Date.now() })
        state.messages.push(message)
        persistConversation(entry)
        try {
          const context = desktopContext?.(draftQuestion)
          const canRequestDesktopEdit = context?.chapterId && requestPermission.mode !== 'read'
          const preparedEdit = canRequestDesktopEdit
            ? agentEngine?.captureDesktopEdit?.(project, context.chapterId, requestPermission, requestSessionId)
            : null
          message.chapterId = context?.chapterId || chapterId
          const passageRefs = passages.map(ref => ({ chapterId: ref.sourceDocumentId, locator: ref.sourceLocator, text: ref.text }))
          let rawDesktopText = ''
          const reply = await askDesktopAssistant(desktopRuntime, { ...context, references, previousEdit: latestEditState(editDecisions), authorQuestion: draftQuestion, chapterTitles: preparedEdit?.editBaseline.book.chapters.map(row => [String(row.id), row.title]), permission: preparedEdit?.permission, sessionId: requestSessionId, previousMessageId, historyBranch, deltaConversation, contextCompactedAt: state.contextCompactedAt, hasSelection: question !== draftQuestion, passages: passageRefs }, modelQuestion, providerQuestion, controller.signal, id, progress => {
            if (token !== runtime.token || disposed || controller.signal.aborted) return
            if (progress.retrieval && progress.tool?.callId) {
              recordAgentRequestTrace({
                kind: 'advisor', taskType: 'authoring.knowledge.query', requestId: `${id}:${progress.tool.callId}`,
                projectId: project, status: 'completed', startedAt: message.createdAt,
                completedAt: Date.now(), retrieval: progress.retrieval
              })
            }
            if (preparedEdit && (typeof progress.text === 'string' || typeof progress.delta === 'string')) {
              rawDesktopText = typeof progress.text === 'string' ? progress.text : rawDesktopText + progress.delta
              updateDesktopReply(message, { ...progress, text: desktopEditAnswerText(rawDesktopText, true), delta: undefined })
            } else updateDesktopReply(message, progress)
          })
          if (token !== runtime.token || disposed) return false
          message.readOnlyEditRequest = requestPermission.mode === 'read' && expectsEdit
          message.desktopRuntimeId = desktopRuntime.id
          message.references = reply.passages || []
          message.sessionState = reply.sessionState
          message.nativeSessionId = reply.nativeSessionId
          message.text = preparedEdit ? desktopEditAnswerText(reply.text) : reply.text
          if (expectsEdit && requestPermission.mode !== 'read' && !reply.edits?.length) return missingEdit(message, state)
          if (reply.edits?.length && !preparedEdit) return missingEdit(message, state, '本轮没有改稿权限，原稿未变。')
          if (preparedEdit && reply.edits?.length) {
            try {
              const proposal = assess(await agentEngine.prepareDesktopProposal(reply.edits, preparedEdit, id))
              if (token !== runtime.token || disposed || controller.signal.aborted) return false
              const auto = !reply.interrupted && !proposal.actionConfirmation && !proposal.scopeWarning && preparedEdit.permission.mode === 'auto' && entry === activeEntry.value &&
                editorAttached() && attachmentRevision() === requestAttachment && agentEngine.destination().chapterId === context.chapterId
              // Automatic changes go straight to the save path. Until it finishes,
              // there is no pending review to show or focus in the editor.
              message.applyingDesktopEdit = auto
              message.proposal = { ...proposal, desktopManuscript: true, desktopProjectId: reply.desktopProjectId }
              if (auto) {
                reviewedMessageId.value = id
                try {
                  const applied = await applyAgentProposal({ automatic: true, permission: requestPermission })
                  if (!applied) {
                    message.outcome = 'edit_pending'
                    state.error ||= '自动保存未完成，修改已保留供审阅。'
                  }
                } finally { message.applyingDesktopEdit = false }
              }
            } catch (error) {
              return missingEdit(message, state, '无法核对改稿，原稿未变。' + errorMessage(error))
            }
          }
          if (message.proposal && entry === activeEntry.value) reviewedMessageId.value = id
          if (reply.interrupted) {
            message.status = 'interrupted'
            message.outcome = 'proposal_recovered'
            message.failureReason = '回答中断，已保留可审阅的改动。'
            message.deliveryMessage = reply.interruption
            state.status = 'interrupted'
            state.lastRequest = null
            state.hasUnread = true
            return false
          }
          message.outcome ||= message.proposal ? 'proposal' : 'answer'
          message.status = message.outcome === 'edit_pending' ? 'failed' : 'completed'
          if (message.status === 'failed') message.failureReason = state.error
          state.status = message.status
          state.hasUnread = true
          state.lastRequest = null
          if (message.outcome === 'edit_pending') return false
          turnSucceeded = true
          return true
        } catch (error) {
          if (token === runtime.token && !disposed) {
            message.status = 'failed'
            message.failureReason = errorMessage(error)
          }
          throw error
        } finally {
          if (runtime.desktopTurn === id) runtime.desktopTurn = null
          if (runtime.agentMessageId === id) runtime.agentMessageId = ''
          if (token === runtime.token && !disposed) {
            const trace = recordAgentRequestTrace({ kind: 'advisor', taskType: 'authoring.desktop.assistant', requestId: id,
              projectId: project, startedAt: message.createdAt, completedAt: Date.now(), status: message.status,
              outcome: message.outcome, toolReceipt: desktopToolReceipt(message, readAssistantEditReceipt),
              sessionState: message.sessionState, nativeSessionId: message.nativeSessionId, usage: message.usage })
            runtime.traceError = trace.ok ? '' : trace.message
            syncPersistenceError(entry)
          }
        }
      }
      if (agentEngine) {
        // runAuthoringAgentTurn captures the context before its first await.
        const requestId = messageId('agent')
        const pending = runAuthoringAgentTurn({ engine: requestEngine, entry, question, authorQuestion: draftQuestion, providerQuestion, references, skills, revision: guidance ? { ...mode, guidance, assess, selections: mode.id === 'spot-fix' ? passages : [] } : null, token, signal: controller.signal,
          sampling, modelSelection: requestModel, permission: requestPermission, sessionId: requestSessionId, editDecisions, onInputConsumed: id => inputQueue.consume(entry, id), persist: () => persistConversation(entry), isCurrent: t => t === runtime.token && !disposed, id: requestId })
        const turn = { id: requestId, settled: pending.then(() => {}, () => {}) }
        runtime.agentTurn = turn
        void turn.settled.then(() => { if (runtime.agentTurn === turn) runtime.agentTurn = null })
        const succeeded = await pending
        if (!succeeded || token !== runtime.token || disposed) return false
        state.status = state.messages.at(-1)?.status || 'completed'
        state.hasUnread = true
        const message = state.messages.find(item => item.id === requestId)
        if (message) message.readOnlyEditRequest = requestPermission.mode === 'read' && expectsEdit
        if (message?.status === 'completed' && expectsEdit && requestPermission.mode !== 'read' && typeof requestEngine.prepareProposal === 'function' &&
          !message.proposal?.changes?.length && !message.generatedDrafts?.length) return missingEdit(message, state)
        state.lastRequest = null
        if (message?.proposal && message.status === 'completed' && entry === activeEntry.value) {
          reviewedMessageId.value = message.id
          if (!message.proposal.actionConfirmation && !message.proposal.scopeWarning && requestPermission.mode === 'auto' && editorAttached() && attachmentRevision() === requestAttachment) {
            const result = await applyAgentProposal({ automatic: true, permission: requestPermission })
            if (!result) {
              state.error ||= '自动修改未应用，建议已保留供审阅。'
              message.outcome = 'edit_pending'
              message.failureReason = state.error
              state.status = message.status = 'failed'
              return false
            }
          } else if (requestPermission.mode === 'auto') {
            state.error = '修改建议已保留，请返回正文审阅后采用。'
          }
        }
        turnSucceeded = true
        return true
      }
      // 所有准备输入在第一次 await 前冻结。后台返回只更新启动时的作品。
      const capturedTarget = cloneQueryInput(valueOf(target))
      const capturedSource = cloneQueryInput(typeof resolveLiveSource === 'function'
        ? resolveLiveSource({ phase: 'prepare', target: capturedTarget })
        : valueOf(resolveLiveSource))
      const capturedScene = cloneQueryInput(valueOf(sceneProjection))
      const knowledgeReadModel = knowledgeSeamRequestFor(project, lastAnswerEvidenceRefs(state.messages))
      if (knowledgeReadModel) knowledgeReadModel.signal = controller.signal
      const prepared = await querySession.prepare({
        projectId: project, queryIntent: intent, question, authorQuestion: draftQuestion,
        target: capturedTarget, liveSource: capturedSource,
        sceneProjection: capturedScene, knowledgeReadModel
      })
      if (prepared?.ok === false && String(prepared.reason ?? '').startsWith('knowledge-read-model-')) {
        knowledgeSeamTrace.seamRejections = (knowledgeSeamTrace.seamRejections ?? 0) + 1
        knowledgeSeamTrace.lastSeamRefs = []
        throw Object.assign(new Error(knowledgeSeamStopMessage(prepared.reason)), { code: prepared.reason })
      }
      if (!prepared?.ok) throw Object.assign(new Error('当前作品资料尚未准备好。'), { code: prepared?.reason })
      if (prepared.session?.knowledgeReadModel?.enabled === true) {
        knowledgeSeamTrace.seamPrepares += 1
        knowledgeSeamTrace.lastSeamRefs = prepared.session.evidenceEnvelope.evidence.map((item) => item.sourceRef)
      }
      if (token !== runtime.token || disposed) return false
      const session = prepared.session
      let modelOutput
      if (intent !== 'free' && session.evidenceEnvelope.evidence.length === 0) {
        recordAgentRequestTrace({
          kind: 'advisor', taskType: session.taskId, requestId: messageId('retrieval'),
          projectId: session.projectId, status: 'completed', startedAt: session.createdAt,
          retrieval: session.retrieval
        })
        modelOutput = {
          answer: '当前资料中没有找到足够依据。', claims: [],
          missingInformation: session.evidenceEnvelope.missingInformation, calculations: []
        }
      } else {
        const result = await executeQuery({
          envelope: session.contextEnvelope, question: providerQuestion,
          taskType: session.taskId, scope: 'writing', mode: 'review',
          options: { knowledgeIntent: intent }, retrieval: session.retrieval, signal: controller.signal
        })
        modelOutput = result?.result?.knowledgeAnswer
          || result?.rawAdvice || result?.advice || result?.result?.summary
      }
      if (token !== runtime.token || disposed) return false
      let answer = createAuthoringKnowledgeAnswer({ evidenceEnvelope: session.evidenceEnvelope, modelOutput })
      if (!answer) throw Object.assign(new Error('助手返回了无法核查的回答。'), { code: 'knowledge-answer-invalid' })
      const revisions = await querySession.collectCurrentRevisions(session, currentReconcileInput(entry, session))
      if (token !== runtime.token || disposed) return false
      answer = reconcileAuthoringKnowledgeAnswer(answer, revisions)
      state.messages.push({ id: messageId('answer'), role: 'assistant', answer, session, createdAt: Date.now() })
      state.status = 'completed'
      state.hasUnread = true
      state.lastRequest = null
      return true
    } catch (caught) {
      if (token !== runtime.token || disposed) return false
      if (['AGENT_TASK_STOP_UNCONFIRMED', 'AGENT_TASK_STATUS_UNCONFIRMED', 'task-already-running'].includes(caught?.code)) state.agentStopPending = true
      const message = errorMessage(caught)
      state.status = message ? 'failed' : 'cancelled'
      if (message) {
        state.error = message
        state.hasUnread = true
        if (!state.draft && runtime.draftRevision === runtime.requestDraftRevision) {
          state.draft = draftQuestion
          if (!state.agentRefs.length) state.agentRefs = refs
          persistDraft(entry)
        }
      }
      return false
    } finally {
      if (token === runtime.token) {
        state.busy = false
        state.runningPermission = null
        runtime.controller = null
        persistConversation(entry)
      }
      if (requestEngine && (!editorAttached() || attachmentRevision() !== requestAttachment)) requestEngine.revokePermission?.()
      if (runtime.requestEngine === requestEngine) runtime.requestEngine = null
      if (token === runtime.token) inputQueue.afterTurn(entry, turnSucceeded)
    }
  }

  function answerQuestions(messageId, answers) {
    const state = activeEntry.value.state
    const message = state.messages.at(-1)
    if (state.busy || state.agentAdoptionBusy || message?.id !== messageId || message.status !== 'needs_input' || message.questionResponse) return false
    try { return ask({ question: formatAssistantAnswers(message.questions, answers), answerRequestsEdit: Object.values(answers || {}).some(answer => requestsArtifactChange(answer)), projectId: activeEntry.value.projectId }) }
    catch (error) { state.error = error.message; return false }
  }

  async function retry() {
    const request = activeEntry.value.state.lastRequest
    if (!request || busy.value) return false
    return ask(request, { appendUser: false })
  }

  watch(activeProjectId, (next, previous) => {
    if (previous && next !== previous) {
      const entry = entries.get(previous)
      if (entry) { agentEngine?.revokePermission?.(); entry.state.agentPermission = createAssistantPermissionPreference(); cancelEntry(entry, { reason: 'project-changed' }); persistDraft(entry) }
      reviewedMessageId.value = ''
      focusedEvidenceSources.delete(previous)
    }
    getEntry(next)
    scheduleStalenessRefresh()
  }, { immediate: true })
  if (revisionSignal != null) {
    watch(() => valueOf(revisionSignal), scheduleStalenessRefresh, { deep: true })
  }
  function flushDrafts() {
    for (const entry of entries.values()) persistDraft(entry)
  }
  // 浏览器刷新不会经过 Vue 卸载；在离开文档时冲刷尚未 debounce 落盘的输入。
  if (typeof window !== 'undefined') window.addEventListener('pagehide', flushDrafts)
  onScopeDispose(() => {
    disposed = true
    agentEngine?.revokePermission?.()
    if (typeof window !== 'undefined') window.removeEventListener('pagehide', flushDrafts)
    for (const entry of entries.values()) {
      if (entry.runtime.staleTimer) clearTimeout(entry.runtime.staleTimer)
      entry.runtime.staleTimer = null
      entry.runtime.staleToken += 1
      cancelEntry(entry, { reason: 'owner-disposed' })
      persistDraft(entry)
      focusedEvidenceSources.delete(entry.projectId)
    }
  })

  const allProposalMessages = computed(() => {
    const state = activeEntry.value.state
    // A working set belongs to the selected conversation. Old conversations
    // retain their edits, but never join a new "accept all" implicitly.
    return state.messages.filter(message => message.proposal)
  })
  const editReceiptRevision = ref(0)
  const editProposals = computed(() => {
    void editReceiptRevision.value
    return assistantConversationWorkingSet(allProposalMessages.value.filter(reviewableProposal), readAssistantEditReceipt)
  })
  const pendingProposals = computed(() => {
    const writing = new Set(allProposalMessages.value.filter(message => message.applyingDesktopEdit).map(message => message.id))
    return editProposals.value.filter(proposal => !writing.has(proposal.messageId) && proposal.changes.some(change => pendingAssistantEdit(proposal, change)))
  })
  const proposalReview = computed(() => activeEntry.value.state.messages.find(message => message.id === reviewedMessageId.value && reviewableProposal(message))?.proposal || null)
  const chapterUndo = computed(() => {
    void editReceiptRevision.value
    let latest = null
    for (const message of [...allProposalMessages.value].reverse()) {
      const proposal = resolveAssistantEditReview(message.proposal, readAssistantEditReceipt)
      const undo = agentEngine?.chapterUndoTarget?.(proposal)
      if (undo && (!latest || undo.adoptedAt > latest.adoptedAt)) latest = { ...undo, messageId: message.id }
    }
    return latest
  })
  const canUndoProposal = computed(() => Boolean(chapterUndo.value))
  function undoChapterProposal() {
    const target = chapterUndo.value
    if (!target || !reviewProposal(target.messageId, { locate: false })) return false
    return applyAgentProposal({ undo: true, changeIds: target.changeIds })
  }
  function reviewProposal(id, { locate = true, changeId } = {}) {
    const state = activeEntry.value.state
    if (state.agentAdoptionBusy) { state.error = '正在保存修改，请稍候。'; return false }
    let message = state.messages.find(item => item.id === id)
    if (!message) {
      const session = state.agentSessions.find(session => session.messages?.some(item => item.id === id))
      if (!session) { state.error = '找不到建议所属的会话，修改未应用。'; return false }
      if (!selectSession(session.sessionId)) { state.error = '请先等待当前任务结束或确认停止，再打开其他会话的建议。'; return false }
      message = state.messages.find(item => item.id === id)
    }
    if (!reviewableProposal(message)) { state.error = '这条消息没有可审阅的修改建议。'; return false }
    const stored = resolveAssistantEditReview(message.proposal, readAssistantEditReceipt)
    if (stored) message.proposal = stored
    reviewedMessageId.value = id
    if (locate) onReviewProposal?.(
      message.proposal.changes.find(change => change.changeId === changeId) ||
      message.proposal.changes.find(change => !change.status || change.status === 'pending') ||
      message.proposal.changes[0], message.proposal.id
    )
    return true
  }
  async function adoptSettingsProposal(id) {
    if (!reviewProposal(id, { locate: false })) return false
    const proposal = proposalReview.value
    if (!proposal || !['pending', 'partial'].includes(proposal.status) || !proposal.changes?.length) return false
    return applyAgentProposal()
  }
  async function undoAgentProposal(id) {
    const message = activeEntry.value.state.messages.find(item => item.id === id)
    if (!message?.proposal?.receipt?.changes?.length) return false
    reviewedMessageId.value = id
    return applyAgentProposal({ undo: true })
  }
  async function applyAgentProposal({ confirmAction = false, undo = false, discard = false, changeIds = null, automatic = false, permission = null, acknowledge = null } = {}) {
    const entry = activeEntry.value
    let proposal = proposalReview.value
    const confirmedChanges = confirmAction ? JSON.stringify(proposal?.changes) : ''
    if (!editorAttached()) { entry.state.error = '请返回作品编辑页面后采纳修改，建议已保留。'; return false }
    if (!undo && !discard && proposal?.actionConfirmation && !confirmAction) {
      entry.state.error = '请在对话中确认本次修改范围。'
      return false
    }
    if (automatic && proposal?.scopeWarning) return false
    if (!proposal) { entry.state.error = '请先打开要采纳的修改建议。'; return false }
    if (entry.state.agentAdoptionBusy) { entry.state.error = '正在保存修改，请稍候。'; return false }
    const messageId = reviewedMessageId.value
    const adoptionPermission = cloneQueryInput(permission || (automatic ? entry.state.runningPermission : entry.state.agentPermission))
    const sessionId = entry.state.activeSessionId
    entry.state.agentAdoptionBusy = true
    try {
      if (entry.state.busy && !automatic && !discard) { entry.state.error = '助手仍在运行，请等待完成或明确停止后处理修改。'; return false }
      if (!discard && entry.runtime.agentTurn?.id === messageId) await entry.runtime.agentTurn.settled
      if (entry !== activeEntry.value || entry.state.activeSessionId !== sessionId || reviewedMessageId.value !== messageId || !editorAttached() || entry.state.busy && !automatic && !discard) return false
      proposal = proposalReview.value
      if (!proposal) return false
      if (!discard && !undo && proposal.actionConfirmation && (!confirmAction || JSON.stringify(proposal.changes) !== confirmedChanges)) {
        entry.state.error = '修改范围已更新，请重新确认。'
        return false
      }
      if (!discard && entry.state.agentStopPending && !await confirmTaskStopped(entry)) return false
      const owner = entry.state.messages.find(message => message.proposal?.id === proposal.id)
      if (!discard && owner?.taskId && owner.status !== 'completed' && agentEngine.waitForTaskIdle) {
        try { await agentEngine.waitForTaskIdle(owner.taskId, { bookId: entry.projectId }) }
        catch (error) { entry.state.agentStopPending = true; throw error }
      }
      if (entry !== activeEntry.value || entry.state.activeSessionId !== sessionId || !editorAttached() || entry.state.busy && !automatic && !discard) return false
      if (!undo && !discard && (!acknowledge || acknowledge.action === 'resolve-conflict')) {
        if (proposal.desktopManuscript && agentEngine.authorizeDesktop) agentEngine.authorizeDesktop(adoptionPermission, sessionId)
        else if (agentEngine.ensureEditorAuthorization) await agentEngine.ensureEditorAuthorization(adoptionPermission, sessionId)
        else if (agentEngine.authorize) {
          const prepared = typeof agentEngine.permissionContext === 'function' ? agentEngine.permissionContext() : agentEngine.prepare({ text: '', bookId: entry.projectId })
          await agentEngine.authorize(adoptionPermission, sessionId, prepared)
        }
      }
      let selectedIds = changeIds
      if (!undo && !discard && (!acknowledge || acknowledge.action === 'resolve-conflict')) {
        const working = editProposals.value.find(item => item.id === proposal.id)
        const allowed = new Set((working?.changes || []).filter(change => pendingAssistantEdit(working, change) || acknowledge?.action === 'resolve-conflict' && acknowledge.reconsiderDiscarded && change.status === 'discarded' && !change.reviewSuppressed).map(change => change.changeId))
        if (selectedIds?.some(id => !allowed.has(id))) { entry.state.error = '所选修改已被处理或拒绝，未写入作品。'; return false }
        selectedIds ||= [...allowed]
        if (!selectedIds.length) { entry.state.error = '这组修改已处理或已拒绝，不会重新采纳。'; return false }
      }
      const result = await agentEngine.applyProposal(proposal, { undo, discard, changeIds: selectedIds, acknowledge, approvedProposalId: confirmAction ? proposal.id : undefined })
      if (!result.ok) entry.state.error = result.error
      else {
        editReceiptRevision.value++
        if (discard && entry === activeEntry.value && entry.state.activeSessionId === sessionId) rememberRejectedWording(entry)
        entry.state.error = ''
        if (!automatic && !undo && !discard && !acknowledge) manualAdoptionCount.value++
      }
      return result.ok
    } catch (error) { entry.state.error = error.message || '修改未保存，建议已保留。'; return false }
    finally { entry.state.agentAdoptionBusy = false; persistConversation(entry) }
  }
  function actOnProposal({ action, changeIds, kind, targetId } = {}) {
    if (!['adopt', 'discard', 'undo', 'done'].includes(action)) return false
    return applyAgentProposal({ undo: action === 'undo', discard: action === 'discard', changeIds, acknowledge: action === 'done' ? { kind, targetId } : null })
  }
  async function applyProposalEditsByGroup({ enableAuto = false, undo = false, group = '全部', proposalId = null, changeIds = null, selections = null } = {}) {
    const entry = activeEntry.value
    if (entry.state.busy) { entry.state.error = '助手仍在运行，请等待完成后采纳。'; return false }
    if (entry.state.agentAdoptionBusy || batchAdoptionBusy.value) { entry.state.error = '正在保存修改，请稍候。'; return false }
    if (!editorAttached()) { entry.state.error = '请返回作品编辑页面后采纳修改，建议已保留。'; return false }
    entry.state.error = ''
    if (enableAuto && !await setAgentPermission({ mode: 'auto', scope: 'book' })) return false
    const preference = cloneQueryInput(entry.state.agentPermission)
    const sessionId = entry.state.activeSessionId
    const proposals = (undo ? [...editProposals.value].sort((a, b) => (b.receipt?.adoptedAt || 0) - (a.receipt?.adoptedAt || 0)) : pendingProposals.value).filter(proposal => !proposalId || proposal.id === proposalId)
    const targets = proposals.flatMap(proposal => {
      const matches = change => (group === '全部' || assistantChangeGroup(change) === group) && (!changeIds || changeIds.includes(change.changeId)) && (!selections || selections.some(item => item.proposalId === proposal.id && item.changeIds.includes(change.changeId)))
      const pendingIds = proposal.changes.filter(change => pendingAssistantEdit(proposal, change) && matches(change)).map(change => change.changeId)
      const adoptedIds = (proposal.receipt?.changes || []).filter(matches).map(change => change.changeId)
      return [
        ...(undo && adoptedIds.length ? [{ id: proposal.messageId, undo: true, changeIds: adoptedIds }] : []),
        ...assistantEditActionGroups(proposal, pendingIds).map(changeIds => ({ id: proposal.messageId, discard: undo, changeIds }))
      ]
    })
    batchAdoptionBusy.value = true
    let completed = 0
    const failures = []
    try {
      for (const target of targets) {
        if (entry !== activeEntry.value || !editorAttached()) return false
        if (!reviewProposal(target.id, { locate: false })) { entry.state.error = '无法打开其中一组建议，剩余建议已保留。'; return false }
        // A batch is an explicit user action, not an inferred permission upgrade.
        if (!await applyAgentProposal({ permission: preference, undo: Boolean(target.undo), discard: Boolean(target.discard), changeIds: target.changeIds })) { failures.push(entry.state.error); continue }
        completed++
      }
      return failures.length === 0
    } finally {
      batchAdoptionBusy.value = false
      const failure = failures.length ? `已处理 ${completed} 组，${failures.length} 组未处理，建议已保留。${[...new Set(failures)].join('；')}` : completed < targets.length ? entry.state.error || '操作中断，剩余建议已保留。' : ''
      if (entry === activeEntry.value && entry.state.activeSessionId !== sessionId) selectSession(sessionId)
      if (entry === activeEntry.value) { entry.state.agentPermission = createAssistantPermissionPreference(preference); persistConversation(entry); if (failure) entry.state.error = failure }
    }
  }
  const applyAllProposalEdits = options => applyProposalEditsByGroup(options)
  const adoptAllPending = options => applyAllProposalEdits(options)
  const agentState = computed(() => {
    const state = activeEntry.value.state
    const preferenceKey = permission => JSON.stringify([permission.mode, permission.scope, [...(permission.chapterIds || [])].sort(), Boolean(permission.worldbook), Boolean(permission.outline)])
    return { revisionMode: state.revisionModeId, permission: state.agentPermission, currentChapterId: agentEngine?.destination?.()?.chapterId || '', permissionPending: Boolean(state.busy && state.runningPermission && preferenceKey(state.agentPermission) !== preferenceKey(state.runningPermission)), enabled: Boolean(agentEngine), taskId: state.agentTaskId, refs: state.agentRefs, skills: state.agentSkills, adoptionBusy: state.agentAdoptionBusy || batchAdoptionBusy.value, manualAdoptionCount: manualAdoptionCount.value, stopPending: state.agentStopPending }
  })
  async function setAgentPermission(patch) {
    const entry = activeEntry.value
    if (!editorAttached() || entry.state.agentAdoptionBusy) return false
    entry.state.agentPermission = createAssistantPermissionPreference({ ...entry.state.agentPermission, ...patch })
    persistConversation(entry)
    // Settings are preferences for the next send. Revoking/replacing a policy
    // here aborts the current server stream; grant only at send or adoption.
    return true
  }
  async function requestSpotFix(target) {
    const entry = activeEntry.value
    const manuscript = agentEngine?.reviewManuscript?.()
    const chapterId = target.chapterId
    const body = manuscript?.body
    try {
      if (entry.state.busy) return false
      if (entry.state.agentPermission.mode === 'read') throw new Error('请先在助手权限中选择审阅修改。')
      let offset = target.offset
      if (!chapterId || manuscript?.chapterId !== chapterId || typeof body !== 'string') throw new Error('原文已变，请重新核对')
      if (target.fileHash) {
        const file = desktopManuscript({ action: 'read', bookId: entry.projectId, chapterId })
        if (file?.contentHash !== target.fileHash || file.text !== manuscript.heading + body) throw new Error('原文已变，请重新核对')
        offset -= manuscript.heading.length
      } else if (body !== target.body) throw new Error('原文已变，请重新核对')
      if (!verifyReviewSource(body, { offset, quote: target.quote })) throw new Error('原文已变，请重新核对')
      const reviewPassage = { type: 'selection', title: '审稿选段', contentHash: sha256HexOfText(body), sourceDocumentId: chapterId, sourceLocator: offset + '-' + (offset + target.quote.length), text: target.quote }
      return await ask({ projectId: entry.projectId, question: target.reason, revisionMode: 'spot-fix', reviewPassage })
    } catch (error) { entry.state.error = errorMessage(error); return false }
  }
  async function decideAction(message, accept) {
    const entry = activeEntry.value
    const confirmation = message.proposal?.actionConfirmation
    if (entry.state.busy || entry.state.agentAdoptionBusy || !entry.state.messages.includes(message) || !confirmation) return false
    reviewedMessageId.value = message.id
    if (accept === 'session' && !await setAgentPermission(confirmation.suggestedGrant)) return false
    const ok = await applyAgentProposal({ confirmAction: Boolean(accept), discard: !accept, changeIds: confirmation.changeIds })
    if (ok) {
      delete message.proposal.actionConfirmation
      if (entry === activeEntry.value && entry.state.agentPermission.mode === 'auto' && confirmation.autoChangeIds?.length) {
        const working = editProposals.value.find(proposal => proposal.id === message.proposal.id)
        const remaining = working?.changes.filter(row => confirmation.autoChangeIds.includes(row.changeId) && pendingAssistantEdit(working, row)) || []
        if (remaining.length) await applyAgentProposal({ automatic: true, permission: entry.state.agentPermission, changeIds: remaining.map(row => row.changeId) })
      }
      persistConversation(entry)
    }
    return ok
  }
  async function decideFocus(messageId, accept) {
    const entry = activeEntry.value
    const message = entry.state.messages.find(row => row.id === messageId)
    const proposal = message?.personalization
    if (proposal?.kind !== 'focus' || proposal.decided || entry.state.busy || entry.state.agentAdoptionBusy) return false
    entry.state.agentAdoptionBusy = true
    try {
      if (accept && !(await saveBookPersonalization(entry.projectId, { focus: proposal.content })).ok) {
        entry.state.error = '最近重点未保存，请重试。'
        return false
      }
      proposal.decided = true
      persistConversation(entry)
      return true
    } finally { entry.state.agentAdoptionBusy = false }
  }

  function rememberRejectedWording(entry) {
    const rejected = new Map()
    for (const message of entry.state.messages.filter(reviewableProposal)) {
      const proposal = resolveAssistantEditReview(message.proposal, readAssistantEditReceipt)
      for (const change of proposal.changes) {
        if (change.status !== 'discarded' || change.reviewSuppressed || change.kind !== 'chapter' || change.field !== 'content') continue
        for (const { word } of fatigueVocabulary()) {
          if (!change.after?.includes(word) || change.before?.includes(word)) continue
          if (!rejected.has(word)) rejected.set(word, new Set())
          rejected.get(word).add(message.id)
        }
      }
    }
    for (const [word, ids] of rejected) {
      if (ids.size < 2) continue
      queueAuthorPreference('少用「' + word + '」', { projectId: entry.projectId, sessionId: entry.state.activeSessionId,
        messageIds: [...ids], reason: 'repeated-rejection' })
    }
  }

  function agentContext(options) {
    return agentEngine?.referenceCatalogue ? agentEngine.referenceCatalogue(options) : agentEngine?.context?.() || {}
  }
  function agentChapterOptions() {
    try { return typeof agentEngine?.chapterOptions === 'function' ? agentEngine.chapterOptions() : (agentContext().chapterEntries || []).map(({ id, title }) => ({ id, title })) }
    catch { return [] }
  }
  function setAgentReferences(refs) {
    const entry = activeEntry.value
    if (refs.length > REFERENCE_LIMIT) { entry.state.error = '每次最多引用 8 项。'; return false }
    entry.state.agentRefs = refs.map(captureReference)
    if (refs.length && !entry.state.activeSessionId) entry.state.activeSessionId = messageId('session')
    return persistConversation(entry)?.ok !== false
  }
  /**
   * 把一段选中的文字钉成助手引用（引擎侧记作「作者选定内容」）。
   * 只钉引用，不代替作者提问，也不发请求；出处与字符区间一并带上，模型知道引用的是哪一段。
   */
  function quoteSelectionAsReference({ text = '', sourceRef = '', documentId = '', label = '', locator = '' } = {}) {
    const body = String(text || '')
    if (!body.trim()) return { ok: false, reason: 'empty-selection' }
    const refs = activeEntry.value.state.agentRefs || []
    const reference = {
      id: messageId('selection'),
      type: 'selection',
      title: `${label || '正文'}·选段`,
      text: body,
      sourceRefs: sourceRef ? [sourceRef] : [],
      sourceDocumentId: String(documentId || ''),
      sourceLocator: locator
    }
    const existing = refs.find(ref => ref.type === 'selection' && ref.sourceDocumentId === reference.sourceDocumentId &&
      ref.sourceLocator === locator && ref.text === body)
    if (existing) return { ok: true, reference: existing }
    if (refs.length >= REFERENCE_LIMIT) return { ok: false, reason: 'too-many-refs' }
    setAgentReferences([...refs, reference])
    return { ok: true, reference }
  }
  function setAgentSkills(skills) { activeEntry.value.state.agentSkills = skills; persistConversation(activeEntry.value) }
  function newAgentTask() { return newConversation() }
  async function adoptAgentAnswer(id) {
    const entry = activeEntry.value
    const message = entry.state.messages.find(item => item.id === id && item.kind === 'agent')
    if (!editorAttached() || !message || message.adopted || entry.state.busy || entry.state.agentAdoptionBusy) return false
    entry.state.agentAdoptionBusy = true
    entry.state.error = ''
    try {
      const receipt = await agentEngine.adopt(message)
      if (!receipt.ok) { entry.state.error = receipt.error; return false }
      message.adopted = true; message.adoptionReceipt = receipt; entry.state.error = receipt.warning || ''
      return true
    } catch { entry.state.error = '采纳失败，回答仍在对话中。'; return false }
    finally { entry.state.agentAdoptionBusy = false; persistConversation(entry) }
  }
  return Object.freeze({
    inputCandidate,
    undoAgentProposal, undoChapterProposal, canUndoProposal, editProposals, pendingProposals, proposalReview, reviewProposal, adoptSettingsProposal, adoptAllPending, applyAllProposalEdits, applyProposalEditsByGroup, applyWorkingSetEdits: applyProposalEditsByGroup, closeProposal: () => { reviewedMessageId.value = '' }, applyAgentProposal, actOnProposal,
    setAgentPermission, quoteSelectionAsReference, sessions, selectSession, newConversation, editQuestion, continueFromMessage, regenerateAnswer, answerVersionInfo, selectAnswerVersion, renameConversation, archiveConversation, rateMessage, conversationDetails, deleteConversation, agentState, agentContext, agentChapterOptions, setAgentReferences, setAgentSkills, newAgentTask, adoptAgentAnswer,
    decideAction, decideFocus, requestSpotFix, setRevisionMode: id => { activeEntry.value.state.revisionModeId = revisionMode(id).id },
    messages, draft, selectedIntent, busy, error, lastRequest, canSubmit, compacting, contextCompacted, canCompactContext, compactContext,
    persistenceError, hasUnread, status,
    pendingMessages: inputQueue.pending, queueMessage: inputQueue.enqueue, removeQueuedMessage: inputQueue.remove, editQueuedMessage: inputQueue.edit, resumeQueuedMessages: inputQueue.resume,
    ask, answerQuestions, retry, cancel, clear, selectIntent, refreshStaleness, markRead, updateDraft
  })
}
