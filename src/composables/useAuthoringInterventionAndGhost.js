import { tr } from '../i18n/index.js'
import { ref, shallowRef, computed, watch, onBeforeUnmount, nextTick } from 'vue'
import { buildAuthoringPositionIndex as buildWritingAuthoringPositionIndex } from '../services/writing/authoringPositionIndex.js'
import { createAuthoringKnowledgeQuerySession } from '../services/agents/authoring/lazyAuthoringKnowledgeQuerySession.js'
import { sourceRefForAuthoringEvidenceLocator } from '../services/agents/authoring/authoringKnowledgeAnswerContract.js'
import { createAuthoringInterventionSession } from '../services/agents/authoring/authoringInterventionSession.js'
import { readAuthoringOutlineCausalLinks } from '../services/agents/authoring/authoringCausalLinkReader.js'
import {
  createAuthoringInterventionRehearsalRun,
  discardAuthoringInterventionGhost
} from '../services/agents/authoring/authoringInterventionRehearsalRun.js'
import { generateAuthoringInterventionRehearsalDrafts } from '../services/agents/authoring/authoringInterventionRehearsalProvider.js'
import {
  createAuthoringInterventionSingleReceipt,
  markAuthoringInterventionAdoptionPersisted,
  prepareAuthoringInterventionAdoption,
  prepareAuthoringInterventionUmbrella,
  prepareAuthoringInterventionUmbrellaUndo
} from '../services/agents/authoring/authoringInterventionAdoption.js'
import { readAuthoringSceneRunIntentsForTarget } from '../services/agents/authoring/authoringSceneRunIntents.js'
import { loadWritingBooks, saveWritingBooksDurable } from '../services/writing/writingBooksRepository.js'
import { getResolvedApiSettings } from '../services/api'
import { getChapterMarkdown, getWritingDocumentMarkdown } from '../services/writing/writingDocumentSchema.js'
import { buildWritingBlockHistoryEntries } from '../../shared/writingBlockHistoryContract.js'
import { normalizeAuthoringFailure } from '../services/agents/authoring/authoringExecutionResult.js'
import {
  useAuthoringCollaborationWorkflow, useAuthoringInterventionState,
  useAuthoringInterventionWorkflow, useAuthoringCharacterIfWorkflow, useAuthoringBlockWorkflow,
  useAuthoringGhostAdoptionWorkflow
} from './useAuthoringWorkspaceOwners.js'
import { useAuthoringRunCommands } from './useAuthoringRunCommands.js'
import { useAuthoringNotebookHistory } from './useAuthoringNotebookHistory.js'

export function useAuthoringInterventionAndGhost({
  project, manuscript, explorations, panes, history, scenes, sources, persistence, firstRun,
  forwardEditorHistoryKey, sceneAnchors, lastSceneAnchorUndoReceipt, blockComposerRef,
  writingInspectorRef, inspectorWorldbookEntryId, cloneAuthoringRunValue, cancelCopilot, notifyHistory
}) {
  const {
    gameStore, books, selectedBookId, chapters, selectedChapterId, currentChapterTitle,
    boundWorldbookSyncReady, bookWorldbookStatus, selectedBookWorldbookId
  } = project
  const {
    writingDocument, markdownContent, notebookEditorRef, notebookSelection,
    currentChapterDocumentText, activeDocumentSourceRef, currentDocumentRevision,
    currentDocumentBodyRevision, getWritingNodeText, getWritingNodeById,
    readLiveWritingSelectionSnapshot, isEmptyChapter
  } = manuscript
  const {
    wt3ActiveDoc, wt3ActiveDocId, wt3OutlineNodes, wt3OutlineEdges, wt3PersistActiveDoc,
    wt3RefreshDocs
  } = explorations
  const {
    dualPaneRef, openInspectorTool, activeInspectorTool, inspectorOpen, activeWritingPane,
    dualSharesMainDocument, captureMainDocumentSource, closeWritingInspector,
    openChapterInDual
  } = panes
  const {
    fenceNotebookHistory, authoringHistory, writingSnapshots, writingBlockHistory,
    chapterAnnotations
  } = history
  const {
    sceneActiveActorId, sceneDialogueTargetId, sceneProjection, authoringSceneRunIntents,
    rehearsal, rehearsalMemoryWorkflow, closeSceneLaboratory, sceneLaboratory,
    rehearsalDraftSource, ifEntryOpen, closeRehearsalOverlay, clearAuthoringSceneRunIntents,
    authoringObserverWarning, refreshAuthoringObserverState, currentAuthoringObserverTarget,
    commitDirectAuthoringObservation
  } = scenes
  const {
    buildCurrentAuthoringSearchIndex, knowledgeAssistantRevisionSignal
  } = sources
  const {
    cancelContentSave, cancelTitleSave, saveCurrentChapter, acceptPageBooks,
    reloadMainChapterAfterSearchReplace
  } = persistence
  const { firstRunStripVisible, firstRunPanelHint, completeFirstRun } = firstRun

  const pendingWritingGhost = shallowRef(null)
  const pendingGhostAdoption = shallowRef(null)
  const blockDraftRef = ref(null)
  const adoptionImpact = shallowRef(null)
  let adoptionImpactTimer = null
  function clearAdoptionImpact() {
    adoptionImpact.value = null
    if (adoptionImpactTimer) clearTimeout(adoptionImpactTimer)
    adoptionImpactTimer = null
  }
  function showAdoptionImpact(projection, target) {
    clearAdoptionImpact()
    if (!projection?.headline || !target?.unitId) return
    adoptionImpact.value = Object.freeze({ projection, target: Object.freeze({ ...target }) })
    adoptionImpactTimer = setTimeout(clearAdoptionImpact, 4200)
  }
  function activeDraftTarget() {
    return {
      projectId: selectedBookId.value || '',
      documentId: wt3ActiveDoc.value?.id || selectedChapterId.value || '',
      documentRole: wt3ActiveDoc.value ? 'exploration' : 'manuscript',
      chapterId: wt3ActiveDoc.value ? '' : selectedChapterId.value || ''
    }
  }
  const blockWorkflow = useAuthoringBlockWorkflow({
    getDocumentTarget: activeDraftTarget,
    selectedBookId,
    selectedChapterId,
    sceneProjection,
    activeDocumentSourceRef: () => activeDocumentSourceRef(),
    isEmptyDocument: () => isEmptyChapter.value,
    getTargetContext: () => ({
      ...activeDraftTarget(),
      document: writingDocument.value,
      documentTextLength: currentChapterDocumentText().length,
      documentRevision: currentDocumentRevision(),
      selection: readLiveWritingSelectionSnapshot(),
      selectionBookmark: notebookEditorRef.value?.captureSelectionBookmark?.() || null
    }),
    defaultTarget: () => notebookSelection.value,
    targetScopeKey: (target) => authoringRunReferenceScopeKey(target),
    referenceTargetKey: () => authoringRunReferenceTargetKey.value,
    setReferenceTargetKey: (key) => { authoringRunReferenceTargetKey.value = key },
    preserveSceneIntents: (target) => {
      authoringSceneRunIntents.value = readAuthoringSceneRunIntentsForTarget(authoringSceneRunIntents.value, target)
    },
    clearRunReferences: () => clearAuthoringRunReferences(),
    clearSceneIntents: () => clearAuthoringSceneRunIntents(),
    clearPendingDraft: () => {
      pendingWritingGhost.value = null
      rehearsalDraftSource.value = null
    },
    cancelCopilot,
    closeIntervention: () => {
      if (interventionComposer.open) closeInterventionComposer({ restoreSelection: false })
    },
    closeCharacterIf: () => {
      if (characterIfActive.value) closeSceneLaboratory({ restoreSelection: false })
    },
    cancelTask: () => authoringTask.cancel(),
    getTurnContext: () => ({
      worldbookStatus: bookWorldbookStatus.value.status,
      worldbookReady: boundWorldbookSyncReady(),
      actorId: sceneActiveActorId.value,
      targetId: sceneDialogueTargetId.value,
      viewpointCharacterId: sceneProjection.value.viewpointCharacter?.id || '',
      sourceRefs: composerSourceRefs.value
    }),
    runTask: (taskId, request) => authoringTask.run(taskId, request),
    dispatchObservers: async ({ outcome, turn }) => {
      const observerTarget = currentAuthoringObserverTarget(outcome.insertedUnitId)
      const observerReceipt = await commitDirectAuthoringObservation({
        text: outcome.text,
        sourceRefs: [...new Set([
          ...turn.sourceRefs,
          ...(observerTarget.unitId ? [`unit:${observerTarget.unitId}`] : [])
        ])],
        ...observerTarget
      })
      if (!observerReceipt) throw new Error('observer-schedule-failed')
    },
    onObserverFailure: () => {
      authoringObserverWarning.value = normalizeAuthoringFailure({
        phase: 'observer',
        code: 'AUTHORING_OBSERVER_REFRESH_FAILED',
        message: tr('正文已保存，现场状态将在稍后刷新'),
        retryable: true
      })
      refreshAuthoringObserverState()
    },
    restoreSelection: (bookmark) => restoreBlockSelection(bookmark),
    blurEditor: () => notebookEditorRef.value?.blur?.(),
    focusInstruction: () => nextTick(() => blockComposerRef.value?.focusInstruction?.()),
    hasPendingAdoption: () => Boolean(pendingGhostAdoption.value),
    performAdoption: () => performBlockPreviewAdoption(),
    retryTaskPersist: () => authoringTask.retryPersist(),
    afterRetryPersist: async (outcome) => {
      if (outcome.text) {
        const observerTarget = currentAuthoringObserverTarget(outcome.insertedUnitId)
        const observerReceipt = await commitDirectAuthoringObservation({
          text: outcome.text,
          sourceRefs: [...new Set([
            activeDocumentSourceRef(),
            ...(observerTarget.unitId ? [`unit:${observerTarget.unitId}`] : [])
          ])],
          ...observerTarget
        })
        if (!observerReceipt) throw new Error('observer-schedule-failed')
      }
      refreshAuthoringObserverState()
    },
    shouldCompleteFirstRun: () => firstRunStripVisible.value || Boolean(firstRunPanelHint.value),
    completeFirstRun: () => completeFirstRun(),
    getExplorationContext: () => {
      const experiment = characterIfExperiment.active.value
      const manifest = blockPreview.value?.candidate?.runSession?.manifest
      return {
        ifExperiment: experiment,
        note: [
          experiment ? tr('人物 IF · {value0} 条件：{value1}（作者假设）', { value0: characterIfActiveBranch.value, value1: experiment.branches[characterIfActiveBranch.value].belief }) : '',
          manifest ? tr('来源版本：{value0}', { value0: JSON.stringify(manifest.dependencies || {}) }) : ''
        ].filter(Boolean).join('\n')
      }
    },
    refreshExplorations: (projectId) => wt3RefreshDocs(projectId),
    onIfExplorationSaved: (experiment) => {
      if (characterIfExperiment.active.value !== experiment) return
      ifBranchDrafts.value = { ...ifBranchDrafts.value, [characterIfActiveBranch.value]: null }
      pendingWritingGhost.value = null
      switchIfDraft(characterIfActiveBranch.value === 'A' ? 'B' : 'A')
    },
    notify: (message) => authoringTask.notify(message)
  })
  const {
    preview: blockPreview,
    draftText: blockDraftText,
    originalText: blockDraftOriginalText,
    previousText: previousBlockDraftText,
    composer: blockComposer,
    failure: composerFailure,
    adoptionBusy: blockAdoptionBusy,
    people: composerPeople,
    sourceRefs: composerSourceRefs,
    resolveTarget: resolveBlockComposerTarget,
    beginRequest: beginBlockRequest,
    invalidateRequest: invalidateBlockRequest,
    resetScope: resetBlockWorkflowScope,
    open: openBlockComposer,
    abandon: abandonBlockComposerWorkflow,
    close: closeBlockComposer,
    dismiss: dismissBlockPreview,
    restoreDraft: restoreBlockDraft,
    run: runAuthoringTurn,
    submit: submitBlockTurn,
    accept: acceptBlockPreview,
    retryPersist: handleRetryAuthoringPersist,
    saveAsExploration: saveBlockDraftAsExploration
  } = blockWorkflow
  watch([selectedBookId, selectedChapterId, wt3ActiveDocId], () => {
    clearAuthoringRunReferences()
    contextRunPinnedIds.value = []
    contextRunExcludedIds.value = []
    lastCompiledContextManifest.value = null
    lastContextReceipt.value = null
    // 世界书面板的高亮条目同样绑定旧作用域。
    inspectorWorldbookEntryId.value = ''
    pendingWritingGhost.value = null
    resetBlockWorkflowScope()
    characterIfWorkflow.reset()
    invalidateNotebookAtomicHistory()
  })
  // —— 块间输入区：composer 发标准 turn request，页面负责契约校验与执行链。 ——
  const characterIfWorkflow = useAuthoringCharacterIfWorkflow({
    projectId: selectedBookId,
    sceneLaboratory,
    draft: {
      preview: blockPreview,
      pendingGhost: pendingWritingGhost,
      text: blockDraftText,
      originalText: blockDraftOriginalText,
      previousText: previousBlockDraftText,
      composer: blockComposer,
      openEntry: () => {
        ifEntryOpen.value = true
        openInspectorTool('rehearsal')
      }
    },
    isAuthoringTaskBusy: () => authoringTaskBusy.value,
    isAdoptionBusy: () => Boolean(pendingGhostAdoption.value || blockAdoptionBusy.value),
    getSettings: () => getResolvedApiSettings('rehearsal'),
    collectLiveDependencies: session => collectAuthoringDependencies(session),
    getComposerSourceRefs: () => composerSourceRefs.value,
    generateDraft: (payload) => runAuthoringTurn(payload, beginBlockRequest()),
    closeOverlay: () => closeRehearsalOverlay()
  })
  const {
    experiment: characterIfExperiment,
    active: characterIfActive,
    branches: characterIfBranches,
    activeBranch: characterIfActiveBranch,
    branchDrafts: ifBranchDrafts,
    busy: ifBusy,
    baselineRun: ifBaselineRun,
    settings: ifSettings,
    plans: ifPlans,
    planBranch: planIfBranch,
    selectDirection: selectIfDirection,
    switchDraft: switchIfDraft,
    retryDraft: retryIfDraft,
    writeBranchDraft: writeIfBranchDraft,
    start: startCharacterIfExperiment
  } = characterIfWorkflow

  const {
    collectAuthoringDependencies, getAuthoringNarrativeRun, getAuthoringSceneLaboratoryRunner,
    lastCompiledContextManifest, lastContextReceipt, contextRunPinnedIds, contextRunExcludedIds,
    authoringRunReferenceTargetKey, authoringRunReferenceQuery, authoringRunReferenceNotice,
    authoringRunReferenceCatalog, reconciledAuthoringRunReferences, addAuthoringRunReference,
    removeAuthoringRunReference, refreshAuthoringRunReference, clearAuthoringRunReferences,
    authoringTask, authoringTaskBusy, authoringTaskNotice, authoringRunReferenceScopeKey,
    buildWritingTaskContext, buildLiveContextDependencyRevisions
  } = useAuthoringRunCommands({
    project, manuscript, explorations, panes, scenes, sources, persistence, pendingWritingGhost,
    currentGhostTarget: target => currentGhostTarget(target),
    clearNotebookAtomicRedoHistory: () => clearNotebookAtomicRedoHistory(),
    cloneAuthoringRunValue, blockComposer, resolveBlockComposerTarget, blockPreview,
    blockDraftText, blockDraftOriginalText, previousBlockDraftText, ifBaselineRun, ifSettings,
    cancelCopilot
  })

  const {
    composer: interventionComposer,
    ghostTeleportReady: interventionGhostTeleportReady,
    lastUmbrellaReceipt: lastInterventionUmbrellaReceipt,
    impactGroups: interventionImpactGroups,
    candidateGroups: interventionCandidateGroups,
    candidateReviewPendingCount: interventionCandidateReviewPendingCount,
    rehearsalScopeResult: interventionRehearsalScopeResult,
    rehearsalDirections: interventionRehearsalDirections,
    ghosts: interventionGhosts,
    batchGhosts: interventionBatchGhosts,
    ghostInDual: interventionGhostInDual,
    displayTarget: interventionDisplayTarget,
    clearRehearsalResult: clearInterventionRehearsalResult
  } = useAuthoringInterventionState({ selectedChapterId })
  // Keep the original composers and their drafts alive; only their display host
  // moves. The manuscript keeps its anchor and the existing adoption owner.
  async function revealRehearsalComposer() {
    openInspectorTool('rehearsal')
    await nextTick()
    if (window.matchMedia('(max-width: 1180px)').matches) writingInspectorRef.value?.scrollIntoView({ block: 'start', behavior: 'instant' })
  }
  watch([() => blockComposer.open, () => interventionComposer.open], ([blockOpen, interventionOpen], previous = []) => {
    if ((blockOpen && !previous[0]) || (interventionOpen && !previous[1])) void revealRehearsalComposer()
  })
  watch([inspectorOpen, activeInspectorTool], ([open, tool], previous = []) => {
    if (open && tool === 'rehearsal' && selectedBookId.value && !blockComposer.target && !rehearsal.run.value && !sceneLaboratory.open && !interventionComposer.open) openBlockComposer()
    const [wasOpen, previousTool] = previous
    if (!wasOpen || previousTool !== 'rehearsal' || (open && tool === 'rehearsal')) return
    // 收起面板保留当前输入和请求；放弃草稿、切换作品才结束任务。
    if (interventionComposer.open && interventionComposer.phase !== 'ghosts') {
      closeInterventionComposer({ restoreSelection: false })
    }
  })
  let authoringInterventionRunner = null
  let authoringInterventionRehearsalRunner = null
  const historyInteractionLocked = computed(() => blockAdoptionBusy.value || Boolean(pendingGhostAdoption.value) || atomicHistoryBusy.value)
  const activeWritingMutationLocked = computed(() => (
    historyInteractionLocked.value && (activeWritingPane.value === 'main' || dualSharesMainDocument())
  ))

  const {
    atomicHistoryBusy, isApplyingAtomicNotebookHistory, currentGhostTarget,
    hasGhostAdoptionUndoBoundary, hasGhostAdoptionRedoBoundary, hasStructureUndoBoundary,
    hasStructureRedoBoundary, invalidateNotebookAtomicHistory, clearNotebookAtomicRedoHistory,
    pushNotebookAtomicUndoReceipt, handleNotebookHistoryCommand, undoAuthoringTask,
    handleEditorHistoryKeyForward, rejectLockedNotebookMutation, rejectActiveWritingMutation,
    undoNotebookEdit, redoNotebookEdit, onNotebookDocumentUpdate, onNotebookUnitTransition,
    rollbackEditorWrite
  } = useAuthoringNotebookHistory({
    project, manuscript, explorations, panes, history, scenes, sources, persistence,
    forwardEditorHistoryKey, sceneAnchors, lastSceneAnchorUndoReceipt, pendingGhostAdoption,
    cloneAuthoringRunValue, authoringTask, lastInterventionUmbrellaReceipt,
    historyInteractionLocked, activeWritingMutationLocked, undoInterventionUmbrella,
    notifyHistory
  })

  watch(blockDraftText, () => {
    if (!blockPreview.value || pendingGhostAdoption.value) return
    blockComposer.failure = null
    blockComposer.staleResult = null
  })
  function buildInterventionPositionIndex() {
    const index = buildCurrentAuthoringSearchIndex()
    if (!index?.ok) return null
    return buildWritingAuthoringPositionIndex({
      projectId: selectedBookId.value,
      chapterOrderRevision: index.chapterOrderRevision,
      documents: index.documents.map((source, order) => ({
        projectId: selectedBookId.value,
        documentId: source.documentId || source.sourceId,
        documentRole: source.sourceKind === 'exploration' ? 'exploration' : 'manuscript',
        chapterId: source.chapterId || '',
        title: source.title,
        order,
        documentRevision: source.sourceRevision,
        documentSchemaRevision: source.document?.revision,
        document: source.document
      }))
    })
  }
  function getAuthoringInterventionRunner() {
    if (authoringInterventionRunner) return authoringInterventionRunner
    const evidenceReader = createAuthoringKnowledgeQuerySession()
    authoringInterventionRunner = createAuthoringInterventionSession({
      prepareEvidence: (input) => evidenceReader.prepare({
        ...input,
        liveSource: captureMainDocumentSource(),
        sceneProjection: sceneProjection.value
      }),
      collectEvidenceRevisions: (session) => evidenceReader.collectCurrentRevisions(session, {
        liveSource: captureMainDocumentSource(),
        sceneProjection: sceneProjection.value
      }),
      readPositionIndex: () => buildInterventionPositionIndex(),
      readTypedLinks: ({ projectId, target, positionIndex }) => readAuthoringOutlineCausalLinks({
        projectId,
        target,
        positionIndex,
        outlineNodes: wt3OutlineNodes.value,
        outlineEdges: wt3OutlineEdges.value
      })
    })
    return authoringInterventionRunner
  }
  function getAuthoringInterventionRehearsalRunner() {
    if (authoringInterventionRehearsalRunner) return authoringInterventionRehearsalRunner
    authoringInterventionRehearsalRunner = createAuthoringInterventionRehearsalRun({
      reconcileSession: (session, options) => getAuthoringInterventionRunner().reconcile(session, options),
      generateDrafts: generateAuthoringInterventionRehearsalDrafts
    })
    return authoringInterventionRehearsalRunner
  }
  function readCurrentRehearsalTarget(locator = {}) {
    const position = buildInterventionPositionIndex()?.entries?.find((entry) => (
      String(entry.documentId || '') === String(locator.documentId || '')
      && String(entry.unitId || '') === String(locator.unitId || '')
      && String(entry.nodeId || '') === String(locator.nodeId || '')
    ))
    if (!position) return null
    return {
      ...locator,
      documentRevision: position.documentRevision,
      unitRevision: position.unitRevision,
      nodeRevision: position.nodeRevision
    }
  }
  const collaborationWorkflow = useAuthoringCollaborationWorkflow({
    enabled: import.meta.env.VITE_COLLABORATION_V2_ENABLED === 'true',
    canStart: () => interventionComposer.phase === 'ready' && Boolean(interventionComposer.session) && Boolean(interventionRehearsalScopeResult.value?.ok),
    session: () => interventionComposer.session,
    scope: () => interventionRehearsalScopeResult.value,
    runRehearsal: () => getAuthoringInterventionRehearsalRunner(),
    readTarget: readCurrentRehearsalTarget,
    sourceRef: sourceRefForAuthoringEvidenceLocator,
    reconcileEvidence: (session) => getAuthoringInterventionRunner().reconcile(session),
    openInspector: () => openInspectorTool('collaboration', { pinned: true }),
    isInspectorActive: () => activeInspectorTool.value === 'collaboration',
    closeInspector: () => closeWritingInspector(),
    leaveInspector: () => {
      closeWritingInspector({ restoreSurface: false })
      activeInspectorTool.value = 'annotations'
    },
    notify: (message) => authoringTask.notify(message),
    applyPromotion: async (prepared) => {
      interventionComposer.open = true
      interventionComposer.target = prepared.session.target
      interventionComposer.originalText = prepared.session.intervention?.before || ''
      interventionComposer.session = prepared.session
      interventionComposer.rehearsalSelection = prepared.selection
      interventionComposer.rehearsalResult = prepared.result
      interventionComposer.phase = 'ghosts'
      interventionComposer.activeGhostId = prepared.ghostIds?.[0] || ''
      if (interventionComposer.activeGhostId) await selectInterventionGhost(interventionComposer.activeGhostId)
    }
  })
  const {
    enabled: authoringCollaborationEnabled,
    ReviewSurface: RehearsalReviewSurface,
    state: authoringRehearsalState,
    busy: authoringRehearsalBusy,
    error: authoringRehearsalError,
    active: authoringRehearsalActive,
    open: openAuthoringRehearsalInspector,
    closeInspector: closeAuthoringCollaborationInspector,
    start: startAuthoringRehearsalRoom,
    propose: proposeAuthoringRehearsalDirection,
    vote: voteAuthoringRehearsalProposal,
    generate: generateAuthoringRehearsalProposal,
    promote: promoteAuthoringRehearsalBranch,
    queueAdoptionReceipt: queueAuthoringRehearsalAdoptionReceipt,
    copyInvite: copyAuthoringRehearsalInvite,
    leave: leaveAuthoringRehearsalRoom,
    dispose: disposeAuthoringRehearsalController
  } = collaborationWorkflow
  const interventionWorkflow = useAuthoringInterventionWorkflow({
    state: interventionComposer,
    scopeResult: interventionRehearsalScopeResult,
    ghosts: interventionGhosts,
    clearResult: clearInterventionRehearsalResult,
    isAuthoringTaskBusy: () => authoringTaskBusy.value,
    getSessionRunner: () => getAuthoringInterventionRunner(),
    getRehearsalRunner: () => getAuthoringInterventionRehearsalRunner(),
    selectGhost: (ghostId) => selectInterventionGhost(ghostId),
    close: (options) => closeInterventionComposer(options)
  })
  const {
    prepare: prepareAuthoringIntervention,
    reviewCandidate: reviewInterventionCandidate,
    selectDirection: selectInterventionRehearsal,
    rehearse: runInterventionRehearsal,
    updateGhost: updateInterventionGhost,
    retryGhost: retryInterventionGhost,
    discardGhost: discardInterventionGhost
  } = interventionWorkflow
  function openInterventionComposer(target = notebookSelection.value) {
    if (authoringTaskBusy.value || wt3ActiveDoc.value) return false
    const frozenTarget = resolveBlockComposerTarget(target || {})
    const node = getWritingNodeById(frozenTarget.nodeId)
    const originalText = getWritingNodeText(node).trim()
    if (!frozenTarget.unitId || !frozenTarget.nodeId || !originalText) return false
    if (sceneLaboratory.open) closeSceneLaboratory({ restoreSelection: false })
    if (blockComposer.open) abandonBlockComposer({ restoreSelection: false })
    cancelCopilot()
    interventionWorkflow.cancel()
    interventionComposer.open = true
    interventionComposer.phase = 'draft'
    interventionComposer.target = frozenTarget
    interventionComposer.originalText = originalText
    interventionComposer.session = null
    interventionComposer.notice = ''
    interventionComposer.evidenceCount = 0
    interventionComposer.candidateReviews = {}
    interventionComposer.rehearsalSelection = null
    clearInterventionRehearsalResult()
    notebookEditorRef.value?.blur?.()
    return true
  }
  function closeInterventionComposer({ restoreSelection = true } = {}) {
    if (!interventionComposer.open) return false
    if (interventionComposer.pendingAdoption) {
      interventionComposer.persistError = interventionComposer.persistError || tr('正文修改尚未保存，请先重试保存。')
      return false
    }
    const bookmark = interventionComposer.target?.selectionBookmark
    interventionWorkflow.cancel()
    interventionComposer.open = false
    interventionComposer.phase = 'draft'
    interventionComposer.target = null
    interventionComposer.originalText = ''
    interventionComposer.session = null
    interventionComposer.notice = ''
    interventionComposer.evidenceCount = 0
    interventionComposer.candidateReviews = {}
    interventionComposer.rehearsalSelection = null
    clearInterventionRehearsalResult()
    if (restoreSelection) nextTick(() => restoreBlockSelection(bookmark))
    return true
  }
  async function selectInterventionGhost(ghostId = '') {
    if (interventionComposer.pendingAdoption && interventionComposer.pendingAdoption.ghostId !== ghostId) return false
    const ghost = interventionGhosts.value.find((item) => item.id === ghostId)
    if (!ghost) return false
    const documentId = String(ghost.target?.documentId || '')
    interventionGhostTeleportReady.value = false
    interventionComposer.activeGhostId = ghost.id
    if (documentId && documentId !== String(selectedChapterId.value || '')) {
      if (!openChapterInDual(documentId)) return false
      for (let attempt = 0; attempt < 4; attempt += 1) {
        await nextTick()
        if (typeof document !== 'undefined' && document.getElementById('authoring-dual-block-gap')) break
        await new Promise((resolve) => requestAnimationFrame(resolve))
      }
      interventionGhostTeleportReady.value = Boolean(
        typeof document !== 'undefined' && document.getElementById('authoring-dual-block-gap')
      )
      await nextTick()
      dualPaneRef.value?.focusWritingUnit?.(ghost.target?.unitId)
      document.getElementById('authoring-dual-block-gap')?.scrollIntoView?.({ block: 'center' })
    }
    await nextTick()
    if (!interventionGhostInDual.value) {
      notebookEditorRef.value?.focusWritingUnit?.(ghost.target?.unitId)
      document.getElementById('authoring-block-gap')?.scrollIntoView?.({ block: 'center' })
    }
    return true
  }
  function readMainInterventionTarget(expected = {}) {
    if (String(expected.documentId || '') !== String(selectedChapterId.value || '')) return null
    const unit = (writingDocument.value?.content || []).find((item) => (
      String(item?.attrs?.unitId || '') === String(expected.unitId || '')
    ))
    const node = (unit?.content || []).find((item) => (
      String(item?.attrs?.nodeId || '') === String(expected.nodeId || '')
    ))
    if (!unit || !node) return null
    return {
      projectId: String(selectedBookId.value || ''),
      documentId: String(selectedChapterId.value || ''),
      documentRole: 'manuscript',
      chapterId: String(selectedChapterId.value || ''),
      unitId: String(unit.attrs.unitId || ''),
      nodeId: String(node.attrs.nodeId || ''),
      documentRevision: currentDocumentRevision(),
      unitRevision: String(unit.attrs.unitRevision ?? ''),
      nodeRevision: String(node.attrs.nodeRevision ?? ''),
      nodeText: getWritingNodeText(node),
      document: cloneAuthoringRunValue(writingDocument.value),
      markdown: String(markdownContent.value || ''),
      title: String(currentChapterTitle.value || '')
    }
  }
  function readLiveInterventionAdoptionTarget(ghost) {
    const expected = ghost?.target || {}
    const surface = String(expected.documentId || '') === String(selectedChapterId.value || '')
      ? readMainInterventionTarget(expected)
      : dualPaneRef.value?.readLiveInterventionTarget?.(expected) || null
    if (!surface) return null
    // F3 session 的 documentRevision 来自全书 position index；主/副编辑器各自
    // 的 surface revision 只用于窗口恢复。采用核对必须回到同一 canonical 口径。
    const position = buildInterventionPositionIndex()?.entries?.find((entry) => (
      String(entry.documentId || '') === String(expected.documentId || '')
      && String(entry.unitId || '') === String(expected.unitId || '')
      && String(entry.nodeId || '') === String(expected.nodeId || '')
    ))
    if (!position) return null
    return {
      ...surface,
      documentRevision: position.documentRevision,
      unitRevision: position.unitRevision,
      nodeRevision: position.nodeRevision,
      nodeText: position.text
    }
  }
  async function persistPendingInterventionAdoption() {
    const pending = interventionComposer.pendingAdoption
    if (!pending || interventionComposer.adoptingGhostId) return false
    interventionComposer.adoptingGhostId = pending.ghostId
    interventionComposer.persistError = ''
    const inMain = String(pending.adoption.target.documentId) === String(selectedChapterId.value || '')
    let persisted = false
    try {
      persisted = inMain
        ? saveCurrentChapter({ automaticHistory: false })
        : dualPaneRef.value?.persistInterventionAdoption?.() === true
    } catch {
      persisted = false
    }
    if (!persisted) {
      interventionComposer.adoptingGhostId = ''
      interventionComposer.persistError = tr('保存失败，草稿与正文修改仍保留；不会再次生成。')
      return false
    }
    await nextTick()
    const live = readLiveInterventionAdoptionTarget(pending.ghost)
    const finalized = markAuthoringInterventionAdoptionPersisted(pending.adoption, live)
    if (!finalized.ok) {
      interventionComposer.adoptingGhostId = ''
      interventionComposer.persistError = tr('保存后无法核对目标修订，请保留当前页面并重试核对。')
      return false
    }
    lastInterventionUmbrellaReceipt.value = createAuthoringInterventionSingleReceipt(finalized.receipt)
    try {
      const observerReceipt = await commitDirectAuthoringObservation({
        text: pending.adoption.afterText,
        sourceRefs: pending.adoption.sourceRefs,
        memoryProjectId: selectedBookId.value,
        documentId: pending.adoption.target.documentId,
        chapterId: pending.adoption.target.chapterId,
        unitId: pending.adoption.target.unitId,
        unitRevision: Number(live?.unitRevision || 0),
        sourceDocumentRevision: live?.documentRevision || ''
      })
      if (!observerReceipt) throw new Error('observer-schedule-failed')
    } catch {
      authoringObserverWarning.value = normalizeAuthoringFailure({
        phase: 'observer',
        code: 'AUTHORING_INTERVENTION_OBSERVER_FAILED',
        message: tr('正文已保存，相关记忆将在稍后刷新'),
        retryable: true
      })
    }
    queueAuthoringRehearsalAdoptionReceipt(1)
    const discarded = discardAuthoringInterventionGhost(interventionComposer.rehearsalResult, pending.ghostId)
    interventionComposer.pendingAdoption = null
    interventionComposer.adoptingGhostId = ''
    interventionComposer.persistError = ''
    if (!discarded.ok || !discarded.result.drafts.length) {
      closeInterventionComposer({ restoreSelection: false })
    } else {
      interventionComposer.rehearsalResult = discarded.result
      await selectInterventionGhost(discarded.result.drafts[0].id)
    }
    authoringTask.notify(tr('这一处已采用并保存；其他排演草稿未改变'), { canUndo: true })
    return true
  }
  async function adoptInterventionGhost(ghostId = '') {
    if (interventionComposer.phase !== 'ghosts' || interventionComposer.pendingAdoption || interventionComposer.adoptingGhostId) return false
    const ghost = interventionGhosts.value.find((item) => item.id === ghostId)
    if (!ghost || ghost.status !== 'fresh') return false
    interventionComposer.adoptingGhostId = ghost.id
    interventionComposer.persistError = ''
    const reconciled = await getAuthoringInterventionRunner().reconcile(interventionComposer.session)
    if (!reconciled?.ok || reconciled.stale) {
      interventionComposer.adoptingGhostId = ''
      interventionComposer.notice = tr('原文或依据已经变化；已有草稿可查看，但不能采用。')
      interventionComposer.rehearsalResult = Object.freeze({
        ...interventionComposer.rehearsalResult,
        status: 'stale',
        adoptable: false,
        drafts: Object.freeze(interventionGhosts.value.map((draft) => Object.freeze({ ...draft, status: 'stale' })))
      })
      return false
    }
    const live = readLiveInterventionAdoptionTarget(ghost)
    const prepared = prepareAuthoringInterventionAdoption({
      session: interventionComposer.session,
      result: interventionComposer.rehearsalResult,
      ghost,
      liveTarget: live
    })
    if (!prepared.ok) {
      interventionComposer.adoptingGhostId = ''
      interventionComposer.notice = tr('目标正文已经变化，请重新核对后再排演。')
      interventionComposer.persistError = tr('目标正文已经变化，请重新核对后再排演。')
      return false
    }
    const protection = authoringHistory.recordProtection({
      chapterId: prepared.adoption.target.chapterId,
      chapterTitle: live.title,
      reason: 'before-adoption',
      document: live.document,
      markdown: live.markdown,
      annotations: prepared.adoption.target.documentId === String(selectedChapterId.value || '') ? chapterAnnotations.value : [],
      operation: 'intervention-single-group',
      transactionId: prepared.adoption.id
    })
    if (!protection.ok) {
      interventionComposer.adoptingGhostId = ''
      interventionComposer.persistError = tr('无法保存采用前版本，正文没有变化。')
      return false
    }
    if (prepared.adoption.target.documentId === String(selectedChapterId.value || '')) {
      writingSnapshots.value = authoringHistory.refreshSnapshots(prepared.adoption.target.chapterId)
    }
    const changed = prepared.adoption.target.documentId === String(selectedChapterId.value || '')
      ? notebookEditorRef.value?.replaceNodeRanges?.([prepared.adoption.patch], { origin: 'writing-agent' }) === true
      : dualPaneRef.value?.applyInterventionAdoption?.(prepared.adoption.patch) === true
    if (!changed) {
      interventionComposer.adoptingGhostId = ''
      interventionComposer.persistError = tr('编辑器没有接受这次修改，正文未变化。')
      return false
    }
    cancelContentSave()
    interventionComposer.pendingAdoption = Object.freeze({ ghostId: ghost.id, ghost, adoption: prepared.adoption })
    interventionComposer.adoptingGhostId = ''
    return persistPendingInterventionAdoption()
  }
  function protectInterventionUmbrella(receipt, book) {
    const chapterIds = [...new Set((receipt?.groups || []).map((group) => group.target?.chapterId).filter(Boolean))]
    for (const chapterId of chapterIds) {
      const chapter = (book?.chapters || []).find((item) => String(item?.id || '') === String(chapterId))
      if (!chapter?.editorDocument) return false
      const protection = authoringHistory.recordProtection({
        chapterId: chapter.id,
        chapterTitle: chapter.title,
        reason: 'before-adoption',
        document: chapter.editorDocument,
        markdown: chapter.content || getWritingDocumentMarkdown(chapter.editorDocument),
        annotations: chapter.annotations || [],
        operation: 'intervention-umbrella',
        transactionId: receipt.id
      })
      if (!protection.ok) return false
    }
    return true
  }
  function reloadInterventionBookSurfaces(nextBooks) {
    acceptPageBooks(nextBooks)
    const nextBook = books.value.find((book) => String(book.id) === String(selectedBookId.value))
    chapters.value = nextBook?.chapters || []
    if (!wt3ActiveDoc.value) {
      reloadMainChapterAfterSearchReplace(chapters.value.find((chapter) => (
        String(chapter.id) === String(selectedChapterId.value)
      )))
    }
    const dualSource = dualPaneRef.value?.getActiveSource?.()
    if (dualSource?.kind === 'chapter') {
      const dualChapter = chapters.value.find((chapter) => String(chapter.id) === String(dualSource.id))
      if (dualChapter?.editorDocument) {
        dualPaneRef.value?.reloadSearchSource?.({
          sourceKind: 'chapter',
          sourceId: dualChapter.id,
          title: dualChapter.title,
          document: dualChapter.editorDocument,
          markdown: dualChapter.content
        })
      }
    }
    writingBlockHistory.value = selectedChapterId.value ? authoringHistory.refreshBlockHistory(selectedChapterId.value) : []
    writingSnapshots.value = selectedChapterId.value ? authoringHistory.refreshSnapshots(selectedChapterId.value) : []
  }
  function recordInterventionBlockHistory(beforeBook, afterBook, receipt, source) {
    for (const chapterId of [...new Set((receipt?.groups || []).map((group) => group.target?.chapterId).filter(Boolean))]) {
      const before = (beforeBook?.chapters || []).find((chapter) => String(chapter.id) === String(chapterId))
      const after = (afterBook?.chapters || []).find((chapter) => String(chapter.id) === String(chapterId))
      if (!before?.editorDocument || !after?.editorDocument) continue
      const entries = buildWritingBlockHistoryEntries({
        chapterId,
        chapterTitle: after.title,
        previousDocument: before.editorDocument,
        nextDocument: after.editorDocument,
        source
      })
      if (entries.length) authoringHistory.appendBlockEntries(entries)
    }
  }
  async function adoptAllInterventionGhosts() {
    const ghosts = interventionBatchGhosts.value
    if (interventionComposer.phase !== 'ghosts' || ghosts.length < 2
      || interventionComposer.pendingAdoption || interventionComposer.adoptingGhostId) return false
    interventionComposer.adoptingGhostId = 'all'
    interventionComposer.persistError = ''
    if (!saveCurrentChapter({ automaticHistory: false }) || dualPaneRef.value?.prepareClose?.() === false) {
      interventionComposer.adoptingGhostId = ''
      interventionComposer.persistError = tr('当前正文无法保存，批量采用尚未执行。')
      return false
    }
    const reconciled = await getAuthoringInterventionRunner().reconcile(interventionComposer.session)
    if (!reconciled?.ok || reconciled.stale) {
      interventionComposer.adoptingGhostId = ''
      interventionComposer.notice = tr('原文或依据已经变化；已有草稿可查看，但不能批量采用。')
      interventionComposer.rehearsalResult = Object.freeze({
        ...interventionComposer.rehearsalResult,
        status: 'stale',
        adoptable: false,
        drafts: Object.freeze(interventionGhosts.value.map((draft) => Object.freeze({ ...draft, status: 'stale' })))
      })
      return false
    }
    const latestBooks = loadWritingBooks()
    const latestBook = latestBooks.find((book) => String(book.id) === String(selectedBookId.value))
    const prepared = prepareAuthoringInterventionUmbrella({
      session: interventionComposer.session,
      result: interventionComposer.rehearsalResult,
      ghosts,
      positionIndex: buildInterventionPositionIndex(),
      book: latestBook
    })
    if (!prepared.ok) {
      interventionComposer.adoptingGhostId = ''
      interventionComposer.persistError = prepared.reason === 'intervention-umbrella-target-conflict'
        ? tr('多个草稿指向同一位置，请逐一选择后采用。')
        : tr('部分目标已经变化，批量采用没有写入正文。')
      return false
    }
    if (!protectInterventionUmbrella(prepared.receipt, latestBook)) {
      interventionComposer.adoptingGhostId = ''
      interventionComposer.persistError = tr('无法保存采用前版本，批量采用没有写入正文。')
      return false
    }
    const nextBooks = latestBooks.map((book) => (
      String(book.id) === String(prepared.receipt.projectId) ? prepared.nextBook : book
    ))
    if (!saveWritingBooksDurable(nextBooks).ok) {
      interventionComposer.adoptingGhostId = ''
      interventionComposer.persistError = tr('保存失败，批量采用没有写入正文；草稿仍已保留。')
      return false
    }
    recordInterventionBlockHistory(latestBook, prepared.nextBook, prepared.receipt, 'intervention-umbrella')
    reloadInterventionBookSurfaces(nextBooks)
    invalidateNotebookAtomicHistory()
    authoringTask.invalidateReceipt()
    try {
      const first = prepared.receipt.groups[0]
      const observerReceipt = await commitDirectAuthoringObservation({
        text: prepared.receipt.groups.map((group) => group.afterText).join('\n\n'),
        sourceRefs: [...new Set(prepared.receipt.groups.flatMap((group) => group.sourceRefs || []))],
        memoryProjectId: selectedBookId.value,
        documentId: first.target.documentId,
        chapterId: first.target.chapterId,
        unitId: first.target.unitId,
        unitRevision: Number(first.afterUnitRevision || 0),
        sourceDocumentRevision: String(first.afterDocumentRevision || '')
      })
      if (!observerReceipt) throw new Error('observer-schedule-failed')
    } catch {
      authoringObserverWarning.value = normalizeAuthoringFailure({
        phase: 'observer', code: 'AUTHORING_INTERVENTION_OBSERVER_FAILED',
        message: tr('正文已保存，相关记忆将在稍后刷新'), retryable: true
      })
    }
    queueAuthoringRehearsalAdoptionReceipt(prepared.receipt.groupCount)
    lastInterventionUmbrellaReceipt.value = prepared.receipt
    const changedCount = prepared.receipt.groupCount
    const chapterCount = prepared.receipt.chapterCount
    closeInterventionComposer({ restoreSelection: false })
    authoringTask.notify(tr('已采用 {value0} 处 · {value1} 章；未修改现场、大纲或世界事实', { value0: changedCount, value1: chapterCount }), { canUndo: true })
    return true
  }
  async function undoInterventionUmbrella() {
    const receipt = lastInterventionUmbrellaReceipt.value
    if (!receipt || String(receipt.projectId) !== String(selectedBookId.value)) return false
    if (!saveCurrentChapter({ automaticHistory: false }) || dualPaneRef.value?.prepareClose?.() === false) {
      authoringTask.notify(tr('当前正文保存失败，尚未撤销这次介入'))
      return false
    }
    const latestBooks = loadWritingBooks()
    const latestBook = latestBooks.find((book) => String(book.id) === String(receipt.projectId))
    const undo = prepareAuthoringInterventionUmbrellaUndo({ receipt, book: latestBook })
    if (!undo.ok) {
      lastInterventionUmbrellaReceipt.value = null
      authoringTask.notify(tr('采用后的目标又被修改，不能越过新修改撤销'))
      return false
    }
    const nextBooks = latestBooks.map((book) => (
      String(book.id) === String(receipt.projectId) ? undo.nextBook : book
    ))
    if (!saveWritingBooksDurable(nextBooks).ok) {
      authoringTask.notify(tr('撤销保存失败，正文仍保持采用后的状态'))
      return false
    }
    const undoneReceipt = { ...receipt, groups: undo.undoneGroups }
    recordInterventionBlockHistory(latestBook, undo.nextBook, undoneReceipt, 'intervention-umbrella-undo')
    reloadInterventionBookSurfaces(nextBooks)
    lastInterventionUmbrellaReceipt.value = null
    try {
      await gameStore.handleAuthoringProseUndo({
        sourceRefs: [...new Set(undo.undoneGroups.flatMap((group) => group.sourceRefs || []))],
        revision: currentDocumentRevision(),
        reason: 'intervention-umbrella-undo'
      })
    } catch {
      authoringObserverWarning.value = normalizeAuthoringFailure({
        phase: 'observer', code: 'AUTHORING_INTERVENTION_UNDO_OBSERVER_FAILED',
        message: tr('正文已撤销，记忆状态将在稍后刷新'), retryable: true
      })
    }
    authoringTask.notify(undo.unsafeGroups.length
      ? tr('已撤销 {value0} 处；{value1} 处有后续修改，未覆盖', { value0: undo.undoneGroups.length, value1: undo.unsafeGroups.length })
      : tr('已撤销本次介入的 {value0} 处正文修改', { value0: undo.undoneGroups.length }))
    return true
  }
  watch(() => currentDocumentRevision(), (revision) => {
    if (!interventionComposer.open || !interventionComposer.session) return
    if (interventionComposer.pendingAdoption || interventionComposer.adoptingGhostId) return
    if (String(interventionComposer.target?.documentRevision || '') === String(revision || '')) return
    interventionWorkflow.markDocumentStale()
  })
  watch(knowledgeAssistantRevisionSignal, () => interventionWorkflow.reconcileKnowledgeChange())
  onBeforeUnmount(() => {
    clearAdoptionImpact()
    interventionWorkflow.cancel()
    disposeAuthoringRehearsalController()
  })
  function restoreBlockSelection(bookmark) {
    notebookEditorRef.value?.restoreSelectionBookmark?.(bookmark)
  }
  function abandonBlockComposer({ restoreSelection = false } = {}) {
    return abandonBlockComposerWorkflow({ shouldRestoreSelection: restoreSelection, preserveRecovery: true })
  }
  const { perform: performBlockPreviewAdoption } = useAuthoringGhostAdoptionWorkflow({
    preview: blockPreview,
    draftText: blockDraftText,
    originalText: blockDraftOriginalText,
    pendingAdoption: pendingGhostAdoption,
    composer: blockComposer,
    rehearsalDraftSource,
    composerSourceRefs,
    rehearsalDraftSourceIsCurrent: (source) => rehearsal.draftSourceIsCurrent(source),
    collectLiveDependencies: collectAuthoringDependencies,
    buildLiveDependencyRevisions: () => buildLiveContextDependencyRevisions(),
    currentGhostTarget: (target) => currentGhostTarget(target),
    cancelPendingSaves: () => {
      cancelContentSave()
      cancelTitleSave()
    },
    cancelContentSave: () => cancelContentSave(),
    persistProtectionBase: () => saveCurrentChapter({ automaticHistory: false }),
    recordProtection: ({ reason, operation, transactionId }) => authoringHistory.recordProtection({
      chapterId: selectedChapterId.value,
      chapterTitle: currentChapterTitle.value,
      reason,
      document: writingDocument.value,
      markdown: markdownContent.value,
      annotations: chapterAnnotations.value,
      operation,
      transactionId
    }),
    refreshSnapshots: () => {
      writingSnapshots.value = authoringHistory.refreshSnapshots(selectedChapterId.value)
    },
    currentBodyRevision: () => currentDocumentBodyRevision(),
    currentDocumentRevision: () => currentDocumentRevision(),
    readSceneBeatDraft: () => blockDraftRef.value?.getSceneBeatDraft?.(),
    applyToEditor: ({ preview, candidate, adoptedText, beatDraft, proposedUnits }) => {
      const sceneId = String(candidate.runSession?.sceneProjection?.sceneId
        || `scene-beat-${String(beatDraft?.fingerprint || candidate.id).slice(0, 24)}`)
      return preview.operation === 'rewrite-unit'
        ? notebookEditorRef.value?.replaceWritingUnit?.({
            text: adoptedText,
            originRefs: preview.originRefs,
            unitId: preview.afterUnitId,
            expectedUnitRevision: preview.expectedUnitRevision
          })
        : notebookEditorRef.value?.insertWritingUnitBatch?.({
            units: proposedUnits,
            originRefs: preview.originRefs,
            sceneId,
            beatFingerprint: beatDraft?.fingerprint || candidate.id,
            afterUnitId: preview.afterUnitId,
            expectedUnitRevision: preview.expectedUnitRevision
          })
    },
    readProjectState: () => ({
      worldbookId: selectedBookWorldbookId.value,
      sceneAnchors: sceneAnchors.value,
      outlineNodes: wt3OutlineNodes.value,
      outlineEdges: wt3OutlineEdges.value
    }),
    rollbackEditorWrite,
    invalidatePreviousReceipts: () => {
      clearNotebookAtomicRedoHistory()
      authoringTask.invalidateReceipt()
    },
    applyProjectDeltas: (deltas) => {
      sceneAnchors.value = deltas.sceneAnchors
      wt3OutlineNodes.value = deltas.outlineNodes
      const book = books.value.find((item) => String(item.id) === String(selectedBookId.value))
      if (book) book.outlineNodes = deltas.outlineNodes
    },
    readInsertedUnit: (unitId) => cloneAuthoringRunValue(
      (writingDocument.value?.content || []).find((unit) => unit?.attrs?.unitId === unitId)
    ),
    persistAdoption: (exploration) => (
      exploration ? wt3PersistActiveDoc()?.ok === true : saveCurrentChapter({ preservePageOutline: true })
    ),
    verifyPersistedAdoption: (adoption) => {
      const book = loadWritingBooks().find(item => String(item.id) === String(selectedBookId.value))
      const stored = adoption.documentRole === 'exploration'
        ? book?.explorationDocuments?.find(item => String(item.id) === String(wt3ActiveDocId.value))
        : book?.chapters?.find(item => String(item.id) === String(selectedChapterId.value))
      if (!stored) return false
      const units = stored.editorDocument?.content || []
      if (adoption.documentRole !== 'exploration' && !adoption.insertedUnitIds.every(id => units.some(unit => unit.attrs?.unitId === id))) return false
      const normalize = text => String(text || '').replace(/\s+/g, '')
      const text = normalize(adoption.documentRole === 'exploration' ? stored.content : getChapterMarkdown(stored))
      return String(adoption.adoptedText).split(/\n\s*\n/).filter(part => part.trim()).every(part => text.includes(normalize(part)))
    },
    observeAdoption: async (adoption) => {
      const unitId = adoption.insertedUnitIds?.at(-1) || adoption.insertedUnitId
      const unit = (writingDocument.value?.content || []).find((item) => item?.attrs?.unitId === unitId)
      const receipt = await commitDirectAuthoringObservation({
        text: adoption.adoptedText,
        sourceRefs: adoption.sourceRefs,
        memoryProjectId: selectedBookId.value,
        documentId: selectedChapterId.value,
        chapterId: selectedChapterId.value,
        unitId,
        unitRevision: Number(unit?.attrs?.unitRevision || 0),
        sourceDocumentRevision: currentDocumentRevision()
      })
      if (!receipt) throw new Error('observer-schedule-failed')
    },
    reportObserverFailure: () => {
      authoringObserverWarning.value = normalizeAuthoringFailure({
        phase: 'observer', code: 'AUTHORING_OBSERVER_REFRESH_FAILED',
        message: tr('正文已保存，现场状态将在稍后刷新'), retryable: true
      })
    },
    consumeCharacterIfBranch: () => {
      const otherBranch = characterIfActive.value ? (characterIfActiveBranch.value === 'A' ? 'B' : 'A') : null
      if (!otherBranch) return null
      ifBranchDrafts.value = { ...ifBranchDrafts.value, [characterIfActiveBranch.value]: null }
      characterIfExperiment.stale('adopted-other-branch')
      sceneLaboratory.notice = tr('正文已变化。另一支仅保留供阅读或留作构思，重新对照需重新核对现场。')
      return otherBranch
    },
    clearAdoptedDraft: () => {
      blockPreview.value = null
      rehearsalDraftSource.value = null
      blockDraftText.value = ''
      blockDraftOriginalText.value = ''
      pendingWritingGhost.value = null
      pendingGhostAdoption.value = null
      clearAuthoringSceneRunIntents()
    },
    captureRehearsalAdoption: ({ committedReceipt, draftSource }) => {
      rehearsalMemoryWorkflow.capture({
        adoptionReceipt: committedReceipt,
        draftSource,
        formalLocator: {
          bookId: selectedBookId.value,
          chapterId: selectedChapterId.value,
          writingUnitId: committedReceipt.insertedUnitIds?.at(-1) || committedReceipt.insertedUnitId,
          revision: committedReceipt.afterDocumentRevision,
          text: committedReceipt.adoptedText
        }
      })
    },
    commitUndoReceipt: (receipt) => pushNotebookAtomicUndoReceipt({ kind: 'ghost-adoption', ...receipt }),
    fenceEditorHistory: () => fenceNotebookHistory(),
    finishComposer: () => {
      blockComposer.open = false
      blockComposer.target = null
      blockComposer.failure = null
      blockComposer.staleResult = null
      blockComposer.initialInstruction = ''
      clearAuthoringRunReferences()
    },
    showImpact: (impact, focus) => showAdoptionImpact(impact, focus),
    notifySuccess: ({ adoption, exploration }) => {
      authoringTask.notify(exploration
        ? (adoption.operation === 'rewrite-unit' ? tr('当前探索文本块已替换') : tr('推演已纳入探索稿'))
        : (adoption.operation === 'rewrite-unit' ? tr('当前文本块已替换') : tr('推演已纳入正文')), { canUndo: true })
    },
    restoreOtherIfBranch: (branch) => {
      if (!blockAdoptionBusy.value && ifBranchDrafts.value[branch]) switchIfDraft(branch)
    }
  })
  function cancelAuthoringTask() {
    invalidateBlockRequest()
    authoringTask.cancel()
  }

  return {
    pendingWritingGhost, pendingGhostAdoption, adoptionImpact, clearAdoptionImpact,
    atomicHistoryBusy, currentGhostTarget, hasGhostAdoptionUndoBoundary,
    hasGhostAdoptionRedoBoundary, hasStructureUndoBoundary, hasStructureRedoBoundary,
    invalidateNotebookAtomicHistory, clearNotebookAtomicRedoHistory,
    collectAuthoringDependencies, getAuthoringNarrativeRun, getAuthoringSceneLaboratoryRunner,
    lastCompiledContextManifest, contextRunPinnedIds, contextRunExcludedIds,
    authoringRunReferenceQuery, authoringRunReferenceNotice, authoringRunReferenceCatalog,
    reconciledAuthoringRunReferences, addAuthoringRunReference, removeAuthoringRunReference,
    refreshAuthoringRunReference, blockWorkflow, blockPreview, blockDraftText,
    blockDraftOriginalText, previousBlockDraftText, blockComposer, composerFailure,
    blockAdoptionBusy, composerPeople, composerSourceRefs, resolveBlockComposerTarget,
    beginBlockRequest, openBlockComposer, closeBlockComposer, dismissBlockPreview,
    restoreBlockDraft, runAuthoringTurn, submitBlockTurn, acceptBlockPreview,
    handleRetryAuthoringPersist, saveBlockDraftAsExploration, authoringTask, authoringTaskBusy,
    authoringTaskNotice, characterIfWorkflow, characterIfExperiment, characterIfActive,
    characterIfBranches, characterIfActiveBranch, ifBranchDrafts, ifBusy, ifPlans, planIfBranch,
    selectIfDirection, switchIfDraft, retryIfDraft, writeIfBranchDraft,
    startCharacterIfExperiment, interventionComposer, interventionGhostTeleportReady,
    lastInterventionUmbrellaReceipt, interventionImpactGroups, interventionCandidateGroups,
    interventionCandidateReviewPendingCount, interventionRehearsalScopeResult,
    interventionRehearsalDirections, interventionGhosts, interventionBatchGhosts,
    interventionGhostInDual, interventionDisplayTarget, historyInteractionLocked,
    activeWritingMutationLocked, buildInterventionPositionIndex, authoringCollaborationEnabled,
    RehearsalReviewSurface, authoringRehearsalState, authoringRehearsalBusy,
    authoringRehearsalError, authoringRehearsalActive, openAuthoringRehearsalInspector,
    closeAuthoringCollaborationInspector, startAuthoringRehearsalRoom,
    proposeAuthoringRehearsalDirection, voteAuthoringRehearsalProposal,
    generateAuthoringRehearsalProposal, promoteAuthoringRehearsalBranch,
    copyAuthoringRehearsalInvite, leaveAuthoringRehearsalRoom, prepareAuthoringIntervention,
    reviewInterventionCandidate, selectInterventionRehearsal, runInterventionRehearsal,
    updateInterventionGhost, retryInterventionGhost, discardInterventionGhost,
    openInterventionComposer, closeInterventionComposer, selectInterventionGhost,
    persistPendingInterventionAdoption, adoptInterventionGhost, adoptAllInterventionGhosts,
    restoreBlockSelection, abandonBlockComposer, cancelAuthoringTask,
    handleNotebookHistoryCommand, undoAuthoringTask, handleEditorHistoryKeyForward,
    buildWritingTaskContext, buildLiveContextDependencyRevisions, rejectLockedNotebookMutation,
    rejectActiveWritingMutation, undoNotebookEdit, redoNotebookEdit, onNotebookDocumentUpdate,
    onNotebookUnitTransition, blockDraftRef, isApplyingAtomicNotebookHistory
  }
}
