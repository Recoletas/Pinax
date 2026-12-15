import { queueAuthorPreference } from '../services/writing/assistantPersonalization.js'
import { fatigueVocabulary } from '../../shared/fatigueReview.js'
import { assistantChangeGroup } from '../services/agents/authoring/assistantChangeDiff.js'
import { pendingAssistantEdit, resolveAssistantEditReview, assistantConversationWorkingSet, assistantEditActionGroups } from '../services/agents/authoring/assistantEditReviewState.js'
import { createAssistantPermissionPreference } from '../../shared/assistantPermission.js'
import { computed, ref } from 'vue'
import { readAssistantEditReceipt } from '../services/storage/kernelAssistantStorage.js'
import { cloneQueryInput } from './authoringAssistantSnapshots.js'

function proposalFingerprint(proposal) {
  return JSON.stringify([proposal.id, proposal.changes, proposal.actionConfirmation])
}

function reviewableProposal(message) {
  return Boolean(message?.proposal?.changes?.length && ['running', 'completed', 'cancelled', 'interrupted', 'failed', 'needs_input', 'blocked'].includes(message.status))
}

export function createAssistantProposals({
  activeEntry, reviewedMessageId, batchAdoptionBusy, manualAdoptionCount, agentEngine, editorAttached,
  onReviewProposal, selectSession, persistConversation, setAgentPermission, confirmTaskStopped
}) {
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
    if (!editorAttached()) { entry.state.error = '请返回作品编辑页面后采纳修改，建议已保留。'; return false }
    if (!undo && !discard && proposal?.actionConfirmation && !confirmAction) {
      entry.state.error = '请在对话中确认本次修改范围。'
      return false
    }
    if (automatic && proposal?.scopeWarning) return false
    if (!proposal) { entry.state.error = '请先打开要采纳的修改建议。'; return false }
    if (entry.state.agentAdoptionBusy) { entry.state.error = '正在保存修改，请稍候。'; return false }
    const confirmedChanges = confirmAction ? proposalFingerprint(proposal) : ''
    const messageId = reviewedMessageId.value
    const adoptionPermission = cloneQueryInput(permission || (automatic ? entry.state.runningPermission : entry.state.agentPermission))
    const sessionId = entry.state.activeSessionId
    function stillApplicable() {
      if (entry !== activeEntry.value || entry.state.activeSessionId !== sessionId ||
        reviewedMessageId.value !== messageId || !editorAttached() || entry.state.busy && !automatic && !discard) return false
      const current = proposalReview.value
      if (!current) return false
      if (!discard && !undo && (current.actionConfirmation || confirmAction) &&
        (!confirmAction || proposalFingerprint(current) !== confirmedChanges)) {
        entry.state.error = '修改范围已更新，请重新确认。'
        return false
      }
      return true
    }
    entry.state.agentAdoptionBusy = true
    try {
      if (entry.state.busy && !automatic && !discard) { entry.state.error = '助手仍在运行，请等待完成或明确停止后处理修改。'; return false }
      if (!discard && entry.runtime.agentTurn?.id === messageId) await entry.runtime.agentTurn.settled
      if (!stillApplicable()) return false
      proposal = proposalReview.value
      if (!discard && entry.state.agentStopPending && !await confirmTaskStopped(entry)) return false
      const owner = entry.state.messages.find(message => message.proposal?.id === proposal.id)
      if (!discard && owner?.taskId && owner.status !== 'completed' && agentEngine.waitForTaskIdle) {
        try { await agentEngine.waitForTaskIdle(owner.taskId, { bookId: entry.projectId }) }
        catch (error) { entry.state.agentStopPending = true; throw error }
      }
      if (!stillApplicable() || proposal !== proposalReview.value) return false
      if (!undo && !discard && (!acknowledge || acknowledge.action === 'resolve-conflict')) {
        if (proposal.desktopManuscript && agentEngine.authorizeDesktop) agentEngine.authorizeDesktop(adoptionPermission, sessionId)
        else if (agentEngine.ensureEditorAuthorization) await agentEngine.ensureEditorAuthorization(adoptionPermission, sessionId)
        else if (agentEngine.authorize) {
          const prepared = typeof agentEngine.permissionContext === 'function' ? agentEngine.permissionContext() : agentEngine.prepare({ text: '', bookId: entry.projectId })
          await agentEngine.authorize(adoptionPermission, sessionId, prepared)
        }
      }
      if (!stillApplicable() || proposal !== proposalReview.value) return false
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
  async function decideAction(message, accept) {
    const entry = activeEntry.value
    const confirmation = message.proposal?.actionConfirmation
    if (entry.state.busy || entry.state.agentAdoptionBusy || !entry.state.messages.includes(message) || !confirmation) return false
    reviewedMessageId.value = message.id
    if (accept === 'session') {
      const fingerprint = proposalFingerprint(message.proposal)
      if (!await setAgentPermission(confirmation.suggestedGrant)) return false
      if (entry !== activeEntry.value || message.proposal !== proposalReview.value ||
        fingerprint !== proposalFingerprint(message.proposal)) {
        entry.state.error = '修改范围已更新，请重新确认。'
        return false
      }
    }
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
  return {
    undoAgentProposal, undoChapterProposal, canUndoProposal, editProposals, pendingProposals,
    proposalReview, reviewProposal, adoptSettingsProposal, adoptAllPending, applyAllProposalEdits,
    applyProposalEditsByGroup, applyAgentProposal, actOnProposal, decideAction, adoptAgentAnswer
  }
}
