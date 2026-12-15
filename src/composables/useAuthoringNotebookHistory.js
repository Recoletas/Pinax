import { tr } from '../i18n/index.js'
import { ref, shallowRef, computed, nextTick } from 'vue'
import { canRedoWritingAdoptionDeltas, canUndoWritingAdoptionDeltas } from '../services/agents/authoring/writingAdoptionTransaction.js'
import { buildDocumentRevision } from '../services/agents/authoring/authoringTextTransaction'
import { normalizeWritingAnnotations } from '../services/writing/writingAnnotations.js'
import { getWritingDocumentMarkdown } from '../services/writing/writingDocumentSchema.js'
import { normalizeOutlineNodes } from '../services/writing/projectOutlineRepository.js'
import {
  normalizeSceneAnchors, reconcileSceneAnchorsForUnitTransition, fingerprintSceneAnchors
} from '../services/agents/authoring/authoringSceneAnchors.js'
import { normalizeAuthoringFailure } from '../services/agents/authoring/authoringExecutionResult.js'

export function useAuthoringNotebookHistory({
  project, manuscript, explorations, panes, history, scenes, sources, persistence,
  forwardEditorHistoryKey, sceneAnchors, lastSceneAnchorUndoReceipt, pendingGhostAdoption,
  cloneAuthoringRunValue, authoringTask, lastInterventionUmbrellaReceipt,
  historyInteractionLocked, activeWritingMutationLocked, undoInterventionUmbrella,
  notifyHistory
}) {
  const { gameStore, books, selectedBookId, selectedChapterId } = project
  const {
    writingDocument, notebookEditorRef, notebookSelection, copilotCursorPos,
    activeDocumentSourceRef, currentDocumentRevision, currentDocumentBodyRevision,
    documentStateRevision, documentBodyStateRevision
  } = manuscript
  const {
    wt3ActiveDoc, wt3Annotations, wt3OutlineNodes, wt3OutlineEdges, wt3PersistActiveDoc
  } = explorations
  const {
    dualPaneRef, activeWritingPane, refreshNotebookCommandAvailability
  } = panes
  const {
    fenceNotebookHistory, markRewriteCandidatesStale, activeEditorAnnotations,
    activeAnnotationScopeKey, reconcileActiveEditorAnnotations, chapterAnnotations,
    scheduleAnnotationLayout
  } = history
  const { authoringObserverWarning, commitDirectAuthoringObservation } = scenes
  const { knowledgeAssistant } = sources
  const { saveCurrentChapter } = persistence

  let previousNotebookDocument = null
  let previousNotebookAnnotations = null
  // ProseMirror 只保存正文 steps；Ghost 的现场/大纲 delta 与结构编辑的现场锚点
  // 必须共用同一条按时间排序的 sidecar ledger，两个独立栈无法可靠判断谁才是
  // 当前 history 顶层事务。
  const notebookAtomicUndoReceipts = shallowRef([])
  const notebookAtomicRedoReceipts = shallowRef([])
  const lastNotebookAtomicUndoReceipt = computed(() => notebookAtomicUndoReceipts.value.at(-1) || null)
  const lastNotebookAtomicRedoReceipt = computed(() => notebookAtomicRedoReceipts.value.at(-1) || null)
  const lastGhostAdoptionReceipt = computed(() => lastNotebookAtomicUndoReceipt.value?.kind === 'ghost-adoption'
    ? lastNotebookAtomicUndoReceipt.value : null)
  const lastGhostUndoReceipt = computed(() => lastNotebookAtomicRedoReceipt.value?.kind === 'ghost-adoption'
    ? lastNotebookAtomicRedoReceipt.value : null)
  const lastStructureUndoReceipt = computed(() => lastNotebookAtomicUndoReceipt.value?.kind === 'unit-transition'
    ? lastNotebookAtomicUndoReceipt.value : null)
  const lastStructureRedoReceipt = computed(() => lastNotebookAtomicRedoReceipt.value?.kind === 'unit-transition'
    ? lastNotebookAtomicRedoReceipt.value : null)
  const atomicHistoryBusy = ref(false)
  let applyingAtomicNotebookHistory = false
  function isApplyingAtomicNotebookHistory() {
    return applyingAtomicNotebookHistory
  }
  function rollbackEditorWrite() {
    applyingAtomicNotebookHistory = true
    try {
      notebookEditorRef.value?.undo?.()
    } finally {
      applyingAtomicNotebookHistory = false
    }
    fenceNotebookHistory()
  }
  function currentGhostTarget(overrides = {}) {
    const exploration = wt3ActiveDoc.value
    const selection = notebookSelection.value || {}
    return {
      projectId: selectedBookId.value || '',
      documentId: exploration?.id || selectedChapterId.value || '',
      role: exploration ? 'exploration' : 'manuscript',
      chapterId: exploration ? '' : selectedChapterId.value || '',
      unitId: overrides.unitId || selection.unitId || '',
      unitRevision: overrides.unitRevision ?? selection.unitRevision ?? '',
      nodeId: overrides.nodeId || selection.nodeId || '',
      nodeRevision: overrides.nodeRevision ?? selection.nodeRevision ?? '',
      caret: overrides.caret ?? copilotCursorPos.value,
      documentRevision: String(overrides.documentRevision ?? currentDocumentRevision())
    }
  }
  function ghostReceiptMatchesCurrentScope(receipt) {
    const target = currentGhostTarget()
    return Boolean(receipt
      && receipt.projectId === target.projectId
      && receipt.documentId === target.documentId
      && receipt.documentRole === target.role)
  }
  function currentDocumentContainsGhostUnit(receipt) {
    const ids = receipt?.insertedUnitIds?.length ? receipt.insertedUnitIds : [receipt?.insertedUnitId]
    const currentIds = new Set((writingDocument.value?.content || []).map((unit) => unit?.attrs?.unitId))
    return Boolean(ids.length && ids.every((unitId) => unitId && currentIds.has(unitId)))
  }
  function currentDocumentContainsNoGhostUnits(receipt) {
    const ids = receipt?.insertedUnitIds?.length ? receipt.insertedUnitIds : [receipt?.insertedUnitId]
    const currentIds = new Set((writingDocument.value?.content || []).map((unit) => unit?.attrs?.unitId))
    return Boolean(ids.length && ids.every((unitId) => unitId && !currentIds.has(unitId)))
  }
  function currentDocumentMatchesGhostUnitSnapshot(receipt, direction) {
    const snapshot = direction === 'redo' ? receipt?.afterUnitSnapshot : receipt?.beforeUnitSnapshot
    const current = (writingDocument.value?.content || [])
      .find((unit) => unit?.attrs?.unitId === receipt?.insertedUnitId)
    if (!snapshot || !current) return false
    return getWritingDocumentMarkdown({ content: [current], meta: {} })
      === getWritingDocumentMarkdown({ content: [snapshot], meta: {} })
  }
  const hasGhostAdoptionUndoBoundary = computed(() => ghostReceiptMatchesCurrentScope(lastGhostAdoptionReceipt.value)
    && (lastGhostAdoptionReceipt.value.operation === 'rewrite-unit'
      ? currentDocumentMatchesGhostUnitSnapshot(lastGhostAdoptionReceipt.value, 'redo')
      : lastGhostAdoptionReceipt.value.afterBodyRevision === currentDocumentBodyRevision())
    && currentDocumentContainsGhostUnit(lastGhostAdoptionReceipt.value))
  const hasGhostAdoptionRedoBoundary = computed(() => ghostReceiptMatchesCurrentScope(lastGhostUndoReceipt.value)
    && (lastGhostUndoReceipt.value.operation === 'rewrite-unit'
      ? currentDocumentMatchesGhostUnitSnapshot(lastGhostUndoReceipt.value, 'undo')
      : lastGhostUndoReceipt.value.beforeBodyRevision === currentDocumentBodyRevision())
    && (lastGhostUndoReceipt.value.operation === 'rewrite-unit'
      ? currentDocumentContainsGhostUnit(lastGhostUndoReceipt.value)
      : currentDocumentContainsNoGhostUnits(lastGhostUndoReceipt.value)))
  const canUndoGhostAdoption = computed(() => !atomicHistoryBusy.value
    && hasGhostAdoptionUndoBoundary.value
    && canUndoWritingAdoptionDeltas(lastGhostAdoptionReceipt.value, {
      sceneAnchors: sceneAnchors.value,
      outlineNodes: wt3OutlineNodes.value,
      outlineEdges: wt3OutlineEdges.value
    }))
  const canRedoGhostAdoption = computed(() => !atomicHistoryBusy.value
    && hasGhostAdoptionRedoBoundary.value
    && canRedoWritingAdoptionDeltas(lastGhostUndoReceipt.value, {
      sceneAnchors: sceneAnchors.value,
      outlineNodes: wt3OutlineNodes.value,
      outlineEdges: wt3OutlineEdges.value
    }))
  function structureReceiptMatchesCurrentScope(receipt) {
    const target = currentGhostTarget()
    return Boolean(receipt
      && receipt.projectId === target.projectId
      && receipt.documentId === target.documentId
      && receipt.documentRole === target.role)
  }
  const hasStructureUndoBoundary = computed(() => structureReceiptMatchesCurrentScope(lastStructureUndoReceipt.value)
    && lastStructureUndoReceipt.value.afterBodyRevision === currentDocumentBodyRevision())
  const hasStructureRedoBoundary = computed(() => structureReceiptMatchesCurrentScope(lastStructureRedoReceipt.value)
    && lastStructureRedoReceipt.value.beforeBodyRevision === currentDocumentBodyRevision())
  const canUndoStructureTransition = computed(() => !atomicHistoryBusy.value
    && hasStructureUndoBoundary.value
    && fingerprintSceneAnchors(sceneAnchors.value) === lastStructureUndoReceipt.value.afterAnchorFingerprint
    && fingerprintWritingAnnotationState(activeEditorAnnotations.value) === lastStructureUndoReceipt.value.afterAnnotationFingerprint)
  const canRedoStructureTransition = computed(() => !atomicHistoryBusy.value
    && hasStructureRedoBoundary.value
    && fingerprintSceneAnchors(sceneAnchors.value) === lastStructureRedoReceipt.value.beforeAnchorFingerprint
    && fingerprintWritingAnnotationState(activeEditorAnnotations.value) === lastStructureRedoReceipt.value.beforeAnnotationFingerprint)
  function invalidateNotebookAtomicHistory() {
    notebookAtomicUndoReceipts.value = []
    notebookAtomicRedoReceipts.value = []
  }
  function clearNotebookAtomicRedoHistory() {
    if (notebookAtomicRedoReceipts.value.length) notebookAtomicRedoReceipts.value = []
  }
  function pushNotebookAtomicUndoReceipt(receipt) {
    notebookAtomicUndoReceipts.value = [
      ...notebookAtomicUndoReceipts.value.slice(-79),
      Object.freeze(receipt)
    ]
    notebookAtomicRedoReceipts.value = []
  }
  function applyGhostAdoptionDeltaState(receipt, direction) {
    const redo = direction === 'redo'
    sceneAnchors.value = normalizeSceneAnchors(redo ? receipt.appliedAnchors : receipt.previousAnchors)
    wt3OutlineNodes.value = normalizeOutlineNodes(redo ? receipt.appliedOutlineNodes : receipt.previousOutlineNodes)
    const book = books.value.find((item) => String(item.id) === String(selectedBookId.value))
    if (book) book.outlineNodes = wt3OutlineNodes.value
  }
  function persistGhostAdoptionHistory(receipt) {
    return receipt.documentRole === 'exploration'
      ? wt3PersistActiveDoc()?.ok === true
      : saveCurrentChapter({ preservePageOutline: true })
  }
  function ghostDocumentMatchesReceipt(receipt, direction) {
    const redo = direction === 'redo'
    if (receipt.operation === 'rewrite-unit') {
      return currentDocumentContainsGhostUnit(receipt)
    }
    return currentDocumentBodyRevision() === (redo ? receipt.afterBodyRevision : receipt.beforeBodyRevision)
      && (redo ? currentDocumentContainsGhostUnit(receipt) : currentDocumentContainsNoGhostUnits(receipt))
  }
  async function undoGhostAdoption() {
    const receipt = lastGhostAdoptionReceipt.value
    if (!hasGhostAdoptionUndoBoundary.value) return false
    if (!canUndoGhostAdoption.value) {
      authoringTask.notify(tr('当前场或大纲已变化，无法只撤正文；请先处理这些变更'))
      return false
    }
    notifyHistory('historyUndo')
    atomicHistoryBusy.value = true
    applyingAtomicNotebookHistory = true
    try {
      const restored = receipt.operation === 'rewrite-unit'
        ? notebookEditorRef.value?.restoreWritingUnitSnapshot?.({
            unitId: receipt.insertedUnitId,
            snapshot: receipt.beforeUnitSnapshot
          })
        : notebookEditorRef.value?.undo?.()
      if (receipt.operation === 'rewrite-unit' ? !restored?.ok : !restored) {
        authoringTask.notify(receipt.operation === 'rewrite-unit'
          ? tr('无法恢复重写前文本块：{value0}', { value0: restored?.reason || 'editor-unavailable' })
          : tr('当前编辑历史不可用，未执行撤销'))
        return false
      }
      if (!ghostDocumentMatchesReceipt(receipt, 'undo')) {
        if (receipt.operation === 'rewrite-unit') {
          notebookEditorRef.value?.restoreWritingUnitSnapshot?.({ unitId: receipt.insertedUnitId, snapshot: receipt.afterUnitSnapshot })
        } else notebookEditorRef.value?.redo?.()
        fenceNotebookHistory()
        authoringTask.notify(tr('撤销历史与推演事务不一致，已恢复正文并隔离旧历史'))
        return false
      }
      applyGhostAdoptionDeltaState(receipt, 'undo')
      if (!persistGhostAdoptionHistory(receipt)) {
        if (receipt.operation === 'rewrite-unit') {
          notebookEditorRef.value?.restoreWritingUnitSnapshot?.({ unitId: receipt.insertedUnitId, snapshot: receipt.afterUnitSnapshot })
        } else notebookEditorRef.value?.redo?.()
        applyGhostAdoptionDeltaState(receipt, 'redo')
        authoringTask.notify(tr('撤销保存失败，正文与当前场已恢复到撤销前'))
        return false
      }
      if (receipt.documentRole !== 'exploration') {
        try {
          await gameStore.handleAuthoringProseUndo({
            sourceRefs: receipt.operation === 'rewrite-unit'
              ? [receipt.observationSourceRef]
              : (receipt.insertedUnitIds?.length ? receipt.insertedUnitIds : [receipt.insertedUnitId])
                  .map((unitId) => `unit:${unitId}`),
            revision: currentDocumentRevision(),
            reason: 'ghost-adoption-undo'
          })
        } catch {
          authoringObserverWarning.value = normalizeAuthoringFailure({
            phase: 'observer', code: 'AUTHORING_OBSERVER_REFRESH_FAILED',
            message: tr('正文已撤销，记忆状态将在稍后刷新'), retryable: true
          })
        }
      }
      const historyReceipt = receipt.operation === 'rewrite-unit'
        ? Object.freeze({
            ...receipt,
            beforeUnitSnapshot: cloneAuthoringRunValue((writingDocument.value?.content || [])
              .find((unit) => unit?.attrs?.unitId === receipt.insertedUnitId))
          })
        : receipt
      notebookAtomicUndoReceipts.value = notebookAtomicUndoReceipts.value.slice(0, -1)
      notebookAtomicRedoReceipts.value = [...notebookAtomicRedoReceipts.value, historyReceipt]
      if (receipt.operation === 'rewrite-unit') fenceNotebookHistory()
      authoringTask.notify(receipt.operation === 'rewrite-unit'
        ? tr('已恢复重写前的文本块')
        : tr('已同时撤销推演正文、当前场与大纲变更'))
      return true
    } finally {
      applyingAtomicNotebookHistory = false
      atomicHistoryBusy.value = false
    }
  }
  async function redoGhostAdoption() {
    const receipt = lastGhostUndoReceipt.value
    if (!hasGhostAdoptionRedoBoundary.value) return false
    if (!canRedoGhostAdoption.value) {
      authoringTask.notify(tr('当前场或大纲已变化，无法安全重做这次推演'))
      return false
    }
    notifyHistory('historyRedo')
    atomicHistoryBusy.value = true
    applyingAtomicNotebookHistory = true
    try {
      const restored = receipt.operation === 'rewrite-unit'
        ? notebookEditorRef.value?.restoreWritingUnitSnapshot?.({
            unitId: receipt.insertedUnitId,
            snapshot: receipt.afterUnitSnapshot
          })
        : notebookEditorRef.value?.redo?.()
      if (receipt.operation === 'rewrite-unit' ? !restored?.ok : !restored) {
        authoringTask.notify(receipt.operation === 'rewrite-unit'
          ? tr('无法重新应用文本块重写：{value0}', { value0: restored?.reason || 'editor-unavailable' })
          : tr('当前编辑历史不可用，未执行重做'))
        return false
      }
      if (!ghostDocumentMatchesReceipt(receipt, 'redo')) {
        if (receipt.operation === 'rewrite-unit') {
          notebookEditorRef.value?.restoreWritingUnitSnapshot?.({ unitId: receipt.insertedUnitId, snapshot: receipt.beforeUnitSnapshot })
        } else notebookEditorRef.value?.undo?.()
        fenceNotebookHistory()
        authoringTask.notify(tr('重做历史与推演事务不一致，已保持撤销状态并隔离旧历史'))
        return false
      }
      applyGhostAdoptionDeltaState(receipt, 'redo')
      if (!persistGhostAdoptionHistory(receipt)) {
        if (receipt.operation === 'rewrite-unit') {
          notebookEditorRef.value?.restoreWritingUnitSnapshot?.({ unitId: receipt.insertedUnitId, snapshot: receipt.beforeUnitSnapshot })
        } else notebookEditorRef.value?.undo?.()
        applyGhostAdoptionDeltaState(receipt, 'undo')
        authoringTask.notify(tr('重做保存失败，正文与当前场仍保持撤销状态'))
        return false
      }
      if (receipt.documentRole !== 'exploration') {
        const observerUnitId = receipt.insertedUnitIds?.at(-1) || receipt.insertedUnitId
        const insertedUnit = (writingDocument.value?.content || [])
          .find((unit) => unit?.attrs?.unitId === observerUnitId)
        const observerReceipt = await commitDirectAuthoringObservation({
          text: receipt.adoptedText || '',
          sourceRefs: [...new Set([
            ...(receipt.sourceRefs || []),
            ...(receipt.insertedUnitIds?.length ? receipt.insertedUnitIds : [receipt.insertedUnitId])
              .map((unitId) => `unit:${unitId}`)
          ])],
          memoryProjectId: selectedBookId.value,
          documentId: selectedChapterId.value,
          chapterId: selectedChapterId.value,
          unitId: observerUnitId,
          unitRevision: Number(insertedUnit?.attrs?.unitRevision || 0),
          sourceDocumentRevision: currentDocumentRevision()
        })
        if (!observerReceipt) {
          authoringObserverWarning.value = normalizeAuthoringFailure({
            phase: 'observer',
            code: 'AUTHORING_OBSERVER_REFRESH_FAILED',
            message: tr('正文已重做，现场状态将在稍后刷新'),
            retryable: true
          })
        }
      }
      const historyReceipt = receipt.operation === 'rewrite-unit'
        ? Object.freeze({
            ...receipt,
            afterUnitSnapshot: cloneAuthoringRunValue((writingDocument.value?.content || [])
              .find((unit) => unit?.attrs?.unitId === receipt.insertedUnitId))
          })
        : receipt
      notebookAtomicRedoReceipts.value = notebookAtomicRedoReceipts.value.slice(0, -1)
      notebookAtomicUndoReceipts.value = [...notebookAtomicUndoReceipts.value, historyReceipt]
      if (receipt.operation === 'rewrite-unit') fenceNotebookHistory()
      authoringTask.notify(receipt.operation === 'rewrite-unit'
        ? tr('已重新应用文本块重写')
        : tr('已同时重做推演正文、当前场与大纲变更'), { canUndo: true })
      return true
    } finally {
      applyingAtomicNotebookHistory = false
      atomicHistoryBusy.value = false
    }
  }
  function snapshotWritingAnnotationState(annotations = activeEditorAnnotations.value) {
    return normalizeWritingAnnotations(annotations, activeAnnotationScopeKey()).map((annotation) => ({
      ...annotation,
      target: annotation.target ? { ...annotation.target } : null,
      selector: annotation.selector ? { ...annotation.selector } : null
    }))
  }
  function fingerprintWritingAnnotationState(annotations = activeEditorAnnotations.value) {
    const stable = snapshotWritingAnnotationState(annotations)
      .sort((left, right) => String(left.id || '').localeCompare(String(right.id || '')))
    return buildDocumentRevision('annotations', JSON.stringify(stable))
  }
  function applyStructureSideState(receipt, direction) {
    const redo = direction === 'redo'
    sceneAnchors.value = normalizeSceneAnchors(redo ? receipt.afterSceneAnchors : receipt.beforeSceneAnchors)
    const annotations = snapshotWritingAnnotationState(redo ? receipt.afterAnnotations : receipt.beforeAnnotations)
    if (receipt.documentRole === 'exploration') wt3Annotations.value = annotations
    else chapterAnnotations.value = annotations
    lastSceneAnchorUndoReceipt.value = null
    scheduleAnnotationLayout()
  }
  function structureDocumentMatchesReceipt(receipt, direction) {
    const redo = direction === 'redo'
    return currentDocumentBodyRevision() === (redo ? receipt.afterBodyRevision : receipt.beforeBodyRevision)
  }
  async function undoStructureTransition() {
    const receipt = lastStructureUndoReceipt.value
    if (!hasStructureUndoBoundary.value) return false
    if (!canUndoStructureTransition.value) {
      authoringTask.notify(tr('当前场或批注已变化，无法安全撤销这次文本块调整'))
      return false
    }
    notifyHistory('historyUndo')
    atomicHistoryBusy.value = true
    applyingAtomicNotebookHistory = true
    try {
      if (!notebookEditorRef.value?.undo?.(receipt.beforeDocument)) return false
      if (!structureDocumentMatchesReceipt(receipt, 'undo')) {
        notebookEditorRef.value?.redo?.(receipt.afterDocument)
        invalidateNotebookAtomicHistory()
        fenceNotebookHistory()
        authoringTask.notify(tr('文本块历史与正文不一致，已恢复并隔离旧历史'))
        return false
      }
      applyStructureSideState(receipt, 'undo')
      if (!persistGhostAdoptionHistory(receipt)) {
        notebookEditorRef.value?.redo?.(receipt.afterDocument)
        applyStructureSideState(receipt, 'redo')
        authoringTask.notify(tr('文本块撤销保存失败，已恢复到撤销前'))
        return false
      }
      notebookAtomicUndoReceipts.value = notebookAtomicUndoReceipts.value.slice(0, -1)
      notebookAtomicRedoReceipts.value = [...notebookAtomicRedoReceipts.value, receipt]
      authoringTask.notify(tr('已撤销文本块调整及其当前场、批注迁移'))
      return true
    } finally {
      applyingAtomicNotebookHistory = false
      atomicHistoryBusy.value = false
    }
  }
  async function redoStructureTransition() {
    const receipt = lastStructureRedoReceipt.value
    if (!hasStructureRedoBoundary.value) return false
    if (!canRedoStructureTransition.value) {
      authoringTask.notify(tr('当前场或批注已变化，无法安全重做这次文本块调整'))
      return false
    }
    notifyHistory('historyRedo')
    atomicHistoryBusy.value = true
    applyingAtomicNotebookHistory = true
    try {
      if (!notebookEditorRef.value?.redo?.(receipt.afterDocument)) return false
      if (!structureDocumentMatchesReceipt(receipt, 'redo')) {
        notebookEditorRef.value?.undo?.(receipt.beforeDocument)
        invalidateNotebookAtomicHistory()
        fenceNotebookHistory()
        authoringTask.notify(tr('文本块重做历史与正文不一致，已保持撤销状态'))
        return false
      }
      applyStructureSideState(receipt, 'redo')
      if (!persistGhostAdoptionHistory(receipt)) {
        notebookEditorRef.value?.undo?.(receipt.beforeDocument)
        applyStructureSideState(receipt, 'undo')
        authoringTask.notify(tr('文本块重做保存失败，仍保持撤销状态'))
        return false
      }
      notebookAtomicRedoReceipts.value = notebookAtomicRedoReceipts.value.slice(0, -1)
      notebookAtomicUndoReceipts.value = [...notebookAtomicUndoReceipts.value, receipt]
      authoringTask.notify(tr('已重做文本块调整及其当前场、批注迁移'))
      return true
    } finally {
      applyingAtomicNotebookHistory = false
      atomicHistoryBusy.value = false
    }
  }
  function handleNotebookHistoryCommand(direction) {
    return direction === 'redo' ? redoNotebookEdit() : undoNotebookEdit()
  }
  function undoAuthoringTask() {
    if (lastInterventionUmbrellaReceipt.value) return undoInterventionUmbrella()
    if (hasStructureUndoBoundary.value) return undoStructureTransition()
    if (hasGhostAdoptionUndoBoundary.value) return undoGhostAdoption()
    const reverted = authoringTask.undoLastRequest()
    if (reverted) {
      // 撤销正文事务：使该事务来源派生的记忆 stale，不静默删除。
      gameStore.handleAuthoringProseUndo({
        sourceRefs: [activeDocumentSourceRef()],
        revision: currentDocumentRevision(),
        reason: 'prose-undo'
      })
    }
  }
  // U33：键盘 undo/redo 后 PM 事务副作用可能使编辑器丢失焦点（DOM 重渲染
  // 替换含 caret 的节点），导致后续 redo 键盘事件落在 BODY 上。当选区仍在
  // 编辑器内但焦点不在时，转发 undo/redo 到编辑器。
  function handleEditorHistoryKeyForward(event) {
    forwardEditorHistoryKey(event, { undo: undoNotebookEdit, redo: redoNotebookEdit })
  }
  function rejectLockedNotebookMutation() {
    if (!historyInteractionLocked.value) return false
    authoringTask.notify(pendingGhostAdoption.value
      ? tr('推演正文正在提交或等待重试，暂不能改动稿面')
      : tr('正在提交推演正文，请稍候'))
    return true
  }
  function rejectActiveWritingMutation() {
    if (!activeWritingMutationLocked.value) return false
    authoringTask.notify(pendingGhostAdoption.value
      ? tr('当前文档正在提交推演正文或等待重试，暂不能改动')
      : tr('当前文档正在提交推演正文，请稍候'))
    return true
  }
  function undoNotebookEdit() {
    if (rejectActiveWritingMutation()) return false
    if (activeWritingPane.value === 'dual') return Boolean(dualPaneRef.value?.runCommand?.('undo'))
    notifyHistory('history')
    let result = false
    if (hasStructureUndoBoundary.value) result = undoStructureTransition()
    else if (hasGhostAdoptionUndoBoundary.value) result = undoGhostAdoption()
    else if (knowledgeAssistant.canUndoProposal.value) result = knowledgeAssistant.undoChapterProposal()
    else result = Boolean(notebookEditorRef.value?.undo?.())
    // U33：undo 后编辑器可能因事务副作用失去焦点，导致 redo 键盘无法到达。
    if (result) nextTick(() => notebookEditorRef.value?.focus?.({ scrollIntoView: false }))
    return result
  }
  function redoNotebookEdit() {
    if (rejectActiveWritingMutation()) return false
    if (activeWritingPane.value === 'dual') return Boolean(dualPaneRef.value?.runCommand?.('redo'))
    notifyHistory('history')
    if (hasStructureRedoBoundary.value) return redoStructureTransition()
    if (hasGhostAdoptionRedoBoundary.value) return redoGhostAdoption()
    return Boolean(notebookEditorRef.value?.redo?.())
  }
  function onNotebookDocumentUpdate(document, transition = null) {
    const previousDocument = writingDocument.value
    previousNotebookDocument = previousDocument
    previousNotebookAnnotations = activeEditorAnnotations.value
    writingDocument.value = document
    // 结构变更只能从原始批注快照做一次 typed reconcile；不能先按普通
    // 文本编辑模糊重定位、再拿已改过的 offset 处理 split/merge。
    reconcileActiveEditorAnnotations(document, previousDocument, transition)
    markRewriteCandidatesStale()
    scheduleAnnotationLayout()
    nextTick(refreshNotebookCommandAvailability)
  }
  function onNotebookUnitTransition(transition) {
    const structural = ['split', 'merge', 'join-paragraphs', 'move', 'delete', 'delete-range', 'clear', 'replace-all'].includes(String(transition?.type || ''))
    const beforeDocument = previousNotebookDocument
    const beforeSceneAnchors = normalizeSceneAnchors(sceneAnchors.value)
    // 场景锚点随单元转换迁移（Task 4）：split/merge/delete/move 各有确定性规则。
    // 探索文档没有正文场景锚点，不能拿探索单元 ID 改写当前章节的锚点。
    if (!wt3ActiveDoc.value && transition?.type) {
      const result = reconcileSceneAnchorsForUnitTransition({
        anchors: sceneAnchors.value,
        transition
      })
      if (result.ok) {
        sceneAnchors.value = result.anchors
        // 结构编辑改变了手动锚点撤销所依赖的文档拓扑，旧回执不再安全。
        lastSceneAnchorUndoReceipt.value = null
      }
    }
    if (structural && beforeDocument) {
      const beforeAnnotations = snapshotWritingAnnotationState(previousNotebookAnnotations ?? activeEditorAnnotations.value)
      const afterAnnotations = snapshotWritingAnnotationState()
      const afterSceneAnchors = normalizeSceneAnchors(sceneAnchors.value)
      pushNotebookAtomicUndoReceipt({
        kind: 'unit-transition',
        transition: Object.freeze({ ...transition }),
        projectId: selectedBookId.value || '',
        documentId: wt3ActiveDoc.value?.id || selectedChapterId.value || '',
        documentRole: wt3ActiveDoc.value ? 'exploration' : 'manuscript',
        chapterId: wt3ActiveDoc.value ? '' : selectedChapterId.value || '',
        beforeDocumentRevision: documentStateRevision(beforeDocument),
        afterDocumentRevision: currentDocumentRevision(),
        beforeDocument,
        afterDocument: writingDocument.value,
        beforeBodyRevision: documentBodyStateRevision(beforeDocument),
        afterBodyRevision: currentDocumentBodyRevision(),
        beforeSceneAnchors,
        afterSceneAnchors,
        beforeAnchorFingerprint: fingerprintSceneAnchors(beforeSceneAnchors),
        afterAnchorFingerprint: fingerprintSceneAnchors(afterSceneAnchors),
        beforeAnnotations,
        afterAnnotations,
        beforeAnnotationFingerprint: fingerprintWritingAnnotationState(beforeAnnotations),
        afterAnnotationFingerprint: fingerprintWritingAnnotationState(afterAnnotations)
      })
      authoringTask.invalidateReceipt()
    }
    previousNotebookDocument = null
    previousNotebookAnnotations = null
    markRewriteCandidatesStale()
    scheduleAnnotationLayout()
  }
  return {
    atomicHistoryBusy, isApplyingAtomicNotebookHistory, currentGhostTarget,
    hasGhostAdoptionUndoBoundary, hasGhostAdoptionRedoBoundary, hasStructureUndoBoundary,
    hasStructureRedoBoundary, invalidateNotebookAtomicHistory, clearNotebookAtomicRedoHistory,
    pushNotebookAtomicUndoReceipt, handleNotebookHistoryCommand, undoAuthoringTask,
    handleEditorHistoryKeyForward, rejectLockedNotebookMutation, rejectActiveWritingMutation,
    undoNotebookEdit, redoNotebookEdit, onNotebookDocumentUpdate, onNotebookUnitTransition,
    rollbackEditorWrite
  }
}
