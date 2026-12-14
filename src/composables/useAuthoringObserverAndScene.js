import { tr } from '../i18n/index.js'
import { ref, shallowRef, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue'
import { reconcileManifestDependencies } from '../services/agents/context/contextManifestLifecycle.js'
import { createAuthoringSceneRunIntent } from '../services/agents/authoring/authoringSceneRunIntents.js'
import { deriveAuthoringSceneClues } from '../services/agents/authoring/authoringSceneRecognition.js'
import { buildAuthoringSceneProjection, resolveAuthoringEmergenceDetailModel } from '../services/agents/authoring/authoringSceneProjection.js'
import { buildAuthoringLivingStoryProjection } from '../services/agents/authoring/authoringLivingStoryProjection.js'
import { buildAuthoringSceneLocationProjection } from '../services/agents/authoring/authoringSceneLocationProjection.js'
import { queueMemoryCandidate } from '../services/memory/memoryCandidates'
import { createChapterOutlineItem, normalizeChapterOutlineItems } from '../services/writing/chapterOutline'
import { getResolvedApiSettings } from '../services/api'
import { getWritingBlockText } from '../../shared/writingBlockHistoryContract.js'
import { buildChapterBoundaryPayload } from '../services/agents/authoring/authoringProjectWorldbook.js'
import { normalizeSceneAnchors, sceneTimeLabel } from '../services/agents/authoring/authoringSceneAnchors.js'
import { normalizeAuthoringFailure } from '../services/agents/authoring/authoringExecutionResult.js'
import {
  useAuthoringRehearsal, useAuthoringRehearsalWorkflow, useAuthoringRehearsalMemoryWorkflow,
  useAuthoringSceneLaboratoryWorkflow, useAuthoringObservers, useAuthoringSceneWorkflow,
  useAuthoringSceneRecognition
} from './useAuthoringWorkspaceOwners.js'

export function useAuthoringObserverAndScene({
  panes, explorations, router, writingDocument, gameStore, openProjectSettingsSurface,
  selectedBookId, chapters, selectedChapterId, boundWorldbook, sceneAnchors,
  lastSceneAnchorUndoReceipt, notebookEditorRef, writingMainRef, writingInspectorRef,
  notebookSelection, inspectorWorldbookEntryId, authoringPosition, activeWritingUnitId,
  sceneDetailNotice, captureAnnotationLaneScroll, restoreAnnotationLaneScroll,
  selectedBookWorldbookId, chapterOutlineItems, currentChapterDocumentText,
  currentDocumentRevision, bookWorldbookStatus, isEmptyChapter, chapterShelfRef,
  readLiveWritingSelectionSnapshot, saveCurrentChapter, openWorldbookMentionDetail,
  getIntervention, openMemoryReview, openWorkspaceRoute, cancelCopilot, readSelectionScrollTop,
  activeDocumentSaveScopeKey, syncChapterOutlineToCurrentChapter
}) {
  const {
    inspectorOutlineNodeId, clearInspectorReturnSurface, closeWritingInspector,
    inspectorDetailState, inspectorOpen, inspectorReturnFocusRef, inspectorTab,
    openInspectorTool, selectInspectorTool
  } = panes
  const {
    wt3OutlineNodes, wt3ActiveDocId, wt3ActiveDoc, wt3OutlineEdges
  } = explorations

  const authoringObservations = ref([])
  // Plan Task 1.3：共享现场投影 —— 左栏现场条与右侧详情（Task 1.4）读取同一份只读投影。
  // 只挑选必要字段，避免 getRuntimeSnapshot 的全量克隆进入每次重算。
  const sceneActiveActorId = ref('')
  const sceneDialogueTargetId = ref('')
  function resolveScenePerson(id) {
    if (!id) return null
    const fromCast = (gameStore.sceneThread?.cast || []).find((member) => member?.characterId === id)
    if (fromCast) return { id, name: fromCast.name || '' }
    const fromEncountered = (gameStore.encounteredCharacters || []).find((item) => item?.id === id)
    if (fromEncountered) return { id, name: fromEncountered.name || '' }
    return { id, name: '' }
  }
  // 文档单元顺序（投影锚点解析用）。
  function documentUnitOrder() {
    return (Array.isArray(writingDocument.value?.content) ? writingDocument.value.content : [])
      .map((unit) => unit?.attrs?.unitId)
      .filter(Boolean)
  }
  function resolveMainSceneProjection(activeUnitId) {
    return buildAuthoringSceneProjection({
      chapter: selectedChapterId.value ? { id: selectedChapterId.value } : null,
      documentRevision: writingDocument.value?.revision ?? null,
      projectId: selectedBookId.value || null,
      runtimeState: {
        encounteredCharacters: gameStore.encounteredCharacters,
        plotJournal: gameStore.plotJournal,
        worldMapState: gameStore.worldMapState,
        writingTime: gameStore.writingTime,
        // 复验修复 2：正常投影不携带 Experience sceneThread（会话只参与显式导入）。
        worldMapStateNote: undefined,
        emergenceCandidates: gameStore.emergenceCandidates,
        dialogueMode: gameStore.dialogueMode,
        dialogueCharacter: gameStore.dialogueCharacter,
        activeActor: resolveScenePerson(sceneActiveActorId.value),
        dialogueTarget: resolveScenePerson(sceneDialogueTargetId.value)
      },
      // v2 输入（Task 5）：提供锚点数据时现场以锚点 + 绑定世界书 + 真实观察器为唯一依据。
      document: writingDocument.value,
      activeUnitId,
      // 单元顺序是“沿用前文锚点”继承解析的输入；缺了它投影只能在当前单元
      // 找锚点，落笔处之后/之前的场景会整体退化为待设置。
      unitOrder: documentUnitOrder(),
      expectedWorldbookId: selectedBookWorldbookId.value,
      worldbook: boundWorldbook.value || null,
      sceneAnchors: sceneAnchors.value,
      acceptedObservations: authoringObservations.value,
      outlineItems: chapterOutlineItems.value
    })
  }
  const sceneProjection = computed(() => resolveMainSceneProjection(wt3ActiveDoc.value ? null : activeWritingUnitId.value))
  const authoringSceneClues = computed(() => wt3ActiveDoc.value ? null : deriveAuthoringSceneClues(authoringPosition.value, boundWorldbook.value, sceneProjection.value))
  const sceneOverviewPresentNames = computed(() => (
    (sceneProjection.value.presentCharacters || []).map((person) => person.name).filter(Boolean).join('、')
  ))
  const livingStoryProjection = computed(() => buildAuthoringLivingStoryProjection({
    projectId: selectedBookId.value,
    chapterId: selectedChapterId.value,
    document: writingDocument.value,
    positionIndex: getIntervention().buildInterventionPositionIndex(),
    sceneAnchors: sceneAnchors.value,
    worldbook: boundWorldbook.value,
    outlineNodes: wt3OutlineNodes.value,
    outlineEdges: wt3OutlineEdges.value
  }))
  function resolveDualSceneProjection({ kind = '', sourceId = '', document = null, activeUnitId = null, documentRevision = null } = {}) {
    if (!document || !Array.isArray(document.content)) return null
    const chapter = kind === 'chapter'
      ? chapters.value.find((item) => String(item?.id || '') === String(sourceId || '')) || null
      : null
    if (kind === 'chapter' && !chapter) return null
    if (kind !== 'chapter' && kind !== 'exploration') return null
    const chapterId = String(chapter?.id || '')
    const acceptedObservations = chapterId
      ? (gameStore.getAuthoringDerivedState?.() || [])
        .filter((observation) => (
          String(observation?.projectId || '') === String(selectedBookId.value || '')
          && String(observation?.chapterId || '') === chapterId
        ))
        .map((observation) => ({
          id: String(observation?.id || ''),
          kind: String(observation?.kind || ''),
          text: String(observation?.text || observation?.summary || ''),
          subjectId: String(observation?.subjectId || resolveObserverCharacterId(observation?.subject) || ''),
          objectId: String(observation?.objectId || resolveObserverCharacterId(observation?.object) || ''),
          relation: String(observation?.relation || ''),
          unitId: String(observation?.unitId || ''),
          unitRevision: Number(observation?.unitRevision || 0),
          documentRevision: String(observation?.documentRevision || ''),
          sourceRefs: Array.isArray(observation?.sourceRefs) ? observation.sourceRefs : [],
          status: String(observation?.status || 'applied')
        }))
      : []
    return buildAuthoringSceneProjection({
      chapter: chapter ? { id: chapterId } : null,
      documentRevision,
      projectId: selectedBookId.value || null,
      runtimeState: {
        encounteredCharacters: gameStore.encounteredCharacters,
        plotJournal: gameStore.plotJournal,
        worldMapState: gameStore.worldMapState,
        writingTime: gameStore.writingTime,
        worldMapStateNote: undefined,
        emergenceCandidates: gameStore.emergenceCandidates,
        dialogueMode: false,
        dialogueCharacter: null,
        activeActor: null,
        dialogueTarget: null
      },
      document,
      activeUnitId,
      expectedWorldbookId: selectedBookWorldbookId.value,
      worldbook: boundWorldbook.value || null,
      sceneAnchors: chapter ? normalizeSceneAnchors(chapter.sceneAnchors) : [],
      acceptedObservations,
      outlineItems: chapter ? normalizeChapterOutlineItems(chapter.outlineItems) : []
    })
  }
  watch([selectedChapterId, selectedBookId], () => {
    sceneActiveActorId.value = ''
    sceneDialogueTargetId.value = ''
  })
  // 选择对象失效时安静清空，不保留幽灵选择。
  watch(sceneProjection, (projection) => {
    const knownIds = new Set([
      projection.viewpointCharacter?.id,
      projection.activeActor?.id,
      projection.dialogueTarget?.id,
      ...(projection.presentCharacters || []).map((person) => person.id),
      ...(gameStore.encounteredCharacters || []).map((item) => item?.id)
    ].filter(Boolean))
    if (sceneActiveActorId.value && !knownIds.has(sceneActiveActorId.value)) sceneActiveActorId.value = ''
    if (sceneDialogueTargetId.value && !knownIds.has(sceneDialogueTargetId.value)) sceneDialogueTargetId.value = ''
  })
  function handleSceneAdvanceWith(eventId) {
    // F1-3：左栏“推演本场”和未决事件推进都先进入同一个场景实验室。
    // 它只冻结上下文并规划方向；F1-4 前不会生成或写入正文。
    const event = (sceneProjection.value.unresolvedEvents || []).find((item) => item.id === eventId)
    if (getIntervention().authoringTaskBusy.value) return
    const instruction = event
      ? tr('以此事件推进：{value0}', { value0: event.label })
      : tr('结合当前场的人物、地点、时间与正文进度，推演本场自然发生的下一步。')
    void openSceneLaboratory({ target: notebookSelection.value, instruction })
  }
  // —— 右侧临时详情（Task 1.4）：数据从同一 projection + worldbook 运行时读取。 ——
  const sceneDetailModel = computed(() => resolveSceneDetailModel(inspectorDetailState.value))
  const sceneLocationBridge = computed(() => buildAuthoringSceneLocationProjection({
    projectId: selectedBookId.value,
    chapterId: selectedChapterId.value,
    writingUnitId: activeWritingUnitId.value,
    worldbook: boundWorldbook.value,
    location: sceneProjection.value?.location
  }))
  function scenePersonRoles(personId) {
    const projection = sceneProjection.value
    const roles = []
    if (!personId) return roles
    if (projection.viewpointCharacter?.id === personId) roles.push('视角')
    if (projection.activeActor?.id === personId) roles.push('行动者')
    if (projection.dialogueTarget?.id === personId) roles.push('对象')
    if ((projection.presentCharacters || []).some((item) => item.id === personId)) roles.push('在场')
    return roles
  }
  function resolveSceneDetailModel(detail) {
    if (!detail?.kind || !detail.id) return null
    const projection = sceneProjection.value
    if (detail.kind === 'character') {
      const person = [
        projection.viewpointCharacter,
        projection.activeActor,
        projection.dialogueTarget,
        ...(projection.presentCharacters || [])
      ].find((item) => item?.id === detail.id)
      if (!person) return null
      // 复验修复 3：v2 投影的人物摘要来自绑定世界书（goal/mood/voiceBasis），
      // 只有当投影没有世界书证据时才回退到旧 encountered 记录。
      const fromWorldbook = (person.sourceRefs || []).some((ref) => String(ref).startsWith('worldbook-entry:'))
      const profile = (gameStore.encounteredCharacters || []).find((item) => item?.id === detail.id)
      // 复验修复 3：v2 关系是 subjectId/objectId；v1 兼容对象保留姓名匹配。
      const relations = (projection.activeRelations || [])
        .filter((rel) => (
          rel.subjectId === detail.id || rel.objectId === detail.id
          || rel.subject === person.name || rel.object === person.name
        ))
        .slice(0, 3)
        .map((rel) => rel.label)
      return {
        kind: 'character',
        id: detail.id,
        name: person.name,
        sections: [
          { label: '当前目标', value: (fromWorldbook ? person.goal : '') || (profile?.goal ? String(profile.goal).slice(0, 120) : '') },
          { label: '当前心境', value: (fromWorldbook && person.mood) ? tr('心境 {value0}', { value0: person.mood }) : (profile?.mood != null ? tr('心境 {value0}', { value0: profile.mood }) : '') },
          { label: '本场身份', value: scenePersonRoles(detail.id).join(' · ') },
          { label: '本场关系', value: relations.join('；') },
          { label: '最近行动', value: person.lastAction || '' },
          { label: '口吻依据', value: (fromWorldbook ? person.voiceBasis : '') || (profile?.description ? String(profile.description).slice(0, 80) : '') }
        ]
      }
    }
    if (detail.kind === 'location') {
      if (!projection.location || projection.location.id !== detail.id) return null
      const bridge = sceneLocationBridge.value
      return {
        kind: 'location',
        id: detail.id,
        name: projection.location.name,
        sections: [
          { label: '当前地点', value: projection.location.name },
          { label: '上级区域', value: projection.location.region },
          { label: '世界书来源', value: bridge.availability === 'ready' ? `${bridge.worldbookName || tr('当前世界书')} · ${bridge.name}` : tr('设定已删除或解绑') },
          { label: '本场环境事实', value: '' },
          { label: '当前控制势力', value: '' }
        ],
        locationBridge: bridge
      }
    }
    if (detail.kind === 'time') {
      if (!projection.time || projection.time.id !== detail.id) return null
      return {
        kind: 'time',
        id: detail.id,
        name: sceneTimeLabel(projection.time, tr('故事序号')),
        sections: [
          { label: '当前时间锚点', value: sceneTimeLabel(projection.time, tr('故事序号')) },
          { label: '与上一节拍的推进量', value: '' },
          { label: '时间来源', value: '写作时间设定' }
        ]
      }
    }
    if (detail.kind === 'event') {
      const event = (projection.unresolvedEvents || []).find((item) => item.id === detail.id)
      if (!event) return null
      const candidate = (projection.emergenceCandidates || []).find(
        (item) => item.summary === event.label || item.title === event.label
      )
      return {
        kind: 'event',
        id: detail.id,
        name: event.label,
        sections: [
          { label: '未决问题', value: event.label },
          { label: '已知起因与压力', value: candidate?.summary || candidate?.hook || '' },
          { label: '相关人物与地点', value: '' },
          { label: '最近兑现', value: '' }
        ]
      }
    }
    // spec §8.3：涌现候选审阅详情——内容/来源来自同一共享投影，动作由页面落点。
    if (detail.kind === 'emergence') {
      return resolveAuthoringEmergenceDetailModel(projection, detail.id)
    }
    return null
  }
  function livingStoryUsesSheet() {
    return typeof window !== 'undefined' && Boolean(window.matchMedia?.('(max-width: 720px)')?.matches)
  }
  function locateLivingStoryBeat(beat) {
    const target = beat?.target
    if (!target || String(target.projectId || '') !== String(selectedBookId.value || '')
      || String(target.chapterId || '') !== String(selectedChapterId.value || '')) return false
    const unit = (writingDocument.value?.content || []).find((item) => (
      String(item?.attrs?.unitId || '') === String(target.unitId || '')
    ))
    if (!unit || !(unit.content || []).some((node) => String(node?.attrs?.nodeId || '') === String(target.nodeId || ''))) {
      getIntervention().authoringTask.notify(tr('这个故事节点已不在当前正文中'))
      return false
    }
    clearInspectorReturnSurface()
    const focus = () => nextTick(() => {
      if (target.nodeId) notebookEditorRef.value?.focusNode?.(target.nodeId)
      else notebookEditorRef.value?.focusWritingUnit?.(target.unitId)
    })
    if (livingStoryUsesSheet()) {
      closeWritingInspector({ restoreSurface: false })
      nextTick(focus)
    } else focus()
    return true
  }
  function openLivingStorySource(source) {
    const sourceRef = String(source?.sourceRef || '')
    if (sourceRef.startsWith('worldbook-entry:')) {
      openWorldbookMentionDetail(sourceRef.slice('worldbook-entry:'.length))
      return true
    }
    if (sourceRef.startsWith('outline-node:')) {
      const nodeId = sourceRef.slice('outline-node:'.length)
      if (!wt3OutlineNodes.value.some((node) => String(node?.id || '') === nodeId)) {
        getIntervention().authoringTask.notify(tr('这条线索已从项目大纲移除'))
        return false
      }
      inspectorOutlineNodeId.value = ''
      selectInspectorTool('outline')
      nextTick(() => { inspectorOutlineNodeId.value = nodeId })
      return true
    }
    return false
  }
  function interveneFromLivingStory(beat) {
    if (!beat?.target) return false
    clearInspectorReturnSurface()
    if (livingStoryUsesSheet()) {
      closeWritingInspector({ restoreSurface: false })
      nextTick(() => getIntervention().openInterventionComposer(beat.target))
      return true
    }
    return getIntervention().openInterventionComposer(beat.target)
  }
  function openSceneDetail(payload) {
    if (!payload?.kind || !payload.id) return
    // 左栏是现场简报，人物/地点/事件点击后都先进入“现场”详情；
    // 完整人物档案或地点设定由详情页中的显式动作再跳转，避免把现场点击
    // 误路由成另一个工具的默认页。
    const enteringDetail = !inspectorDetailState.value
    if (!openInspectorTool('scene', { detailState: { kind: payload.kind, id: payload.id } })) return
    if (enteringDetail) {
      captureAnnotationLaneScroll()
    }
    sceneDetailNotice.value = ''
    inspectorReturnFocusRef.value = `${payload.kind}:${payload.id}`
  }
  async function closeSceneDetail() {
    const returnRef = inspectorReturnFocusRef.value
    const closingSceneEditor = inspectorDetailState.value?.kind === 'scene-edit'
    inspectorDetailState.value = null
    sceneDetailNotice.value = ''
    if (closingSceneEditor) {
      discardSceneCurationDraft()
    }
    await restoreAnnotationLaneScroll()
    // 恢复批注滚动位置，并把焦点还给左栏来源条目。
    if (returnRef && chapterShelfRef.value) {
      chapterShelfRef.value.querySelector(`[data-scene-rail-item="${CSS.escape(returnRef)}"]`)?.focus?.()
    }
  }
  // 详情对象失效（被删除/来源消失）时安全返回默认批注并提示一次。
  watch([inspectorDetailState, sceneProjection], () => {
    if (!inspectorDetailState.value) return
    // 现场调整是受控草稿路由：失效由草稿 watch 负责，不在这里清。
    if (inspectorDetailState.value.kind === 'scene-edit') return
    if (resolveSceneDetailModel(inspectorDetailState.value)) return
    void closeSceneDetail().then(() => {
      sceneDetailNotice.value = tr('详情对象已失效，已返回当前场。')
    })
  })
  // 现场调整
  // 草稿只存在于内存；保存走 commitSceneAnchorDraft 的原子事务（revision 守卫 +
  // 单次章节持久化）；取消零写入；撤销先做锚点指纹校验。
  const {
    prepareSceneCurationDraft,
    curationCharacterCandidates,
    curationLocationCandidates, curationCalendars,
    curationMissingCharacterIds,
    curationMissingLocationId,
    discardSceneCurationDraft,
    handleCurationCancel,
    handleCurationDraftUpdate,
    handleCurationRestoreInheritance,
    handleCurationSave,
    handleCurationSearch,
    handleCurationUndo,
    sceneCurationBaseline,
    sceneCurationBusy,
    sceneCurationCanRestoreInheritance,
    sceneCurationCanUndo,
    sceneCurationDraft,
    sceneCurationError,
    sceneCurationHasUnsavedChanges,
    sceneCurationPreviewOpen,
    sceneCurationTarget
  } = useAuthoringSceneWorkflow({
    activeWritingUnitId,
    boundWorldbook,
    getBookWorldbookStatus: () => bookWorldbookStatus.value,
    inspectorDetailState,
    lastSceneAnchorUndoReceipt,
    sceneAnchors,
    selectedBookId,
    selectedBookWorldbookId,
    selectedChapterId,
    getDocumentRevision: () => currentDocumentRevision(),
    persistChapter: () => saveCurrentChapter(),
    closeSceneDetail: () => closeSceneDetail(),
    reopenSceneCuration: () => handleSceneEditRequest(),
    getSceneAnchorStatus: () => sceneProjection.value?.anchorStatus,
    setSceneDetailNotice: (message) => { sceneDetailNotice.value = message },
    notify: (message) => getIntervention().authoringTask.notify(message),
    onScopeInvalidated: () => getIntervention().authoringTask.notify(tr('当前场作用域已变化，请在新的落笔处重新打开'))
  })
  const authoringSceneRunIntents = shallowRef([])
  const activeSceneLaboratoryIntent = computed(() => authoringSceneRunIntents.value[0] || null)
  const rehearsal = useAuthoringRehearsal({
    getSettings: () => getResolvedApiSettings('rehearsal'),
    validate: async (run) => {
      const live = await getIntervention().collectAuthoringDependencies(run.runSession)
      return reconcileManifestDependencies(run.runSession.manifest, live).length === 0
    }
  })
  const rehearsalMemoryWorkflow = useAuthoringRehearsalMemoryWorkflow({
    queue: queueMemoryCandidate,
    openReview: openMemoryReview
  })
  const sceneLaboratoryWorkflow = useAuthoringSceneLaboratoryWorkflow({
    boundWorldbook,
    rehearsal,
    notifyPendingDraft: () => { rehearsalNotice.value = tr('请先处理正文中已有的试稿，再开始新的试演。') },
    isBusy: () => {
      const { authoringTaskBusy, ifBusy } = getIntervention()
      return authoringTaskBusy.value || rehearsal.busy.value || ifBusy.value
    },
    hasPendingDrafts: () => {
      const { blockPreview, ifBranchDrafts } = getIntervention()
      return Boolean(blockPreview.value || Object.values(ifBranchDrafts.value).some(Boolean))
    },
    resolveTarget: (target) => getIntervention().resolveBlockComposerTarget(target),
    getDefaultTarget: () => notebookSelection.value,
    isEmptyDocument: () => isEmptyChapter.value,
    prepareSurface: () => {
      const run = getIntervention()
      if (run.characterIfActive.value) run.characterIfWorkflow.reset()
      ifEntryOpen.value = false
      if (!openInspectorTool('rehearsal')) return false
      if (run.interventionComposer.open) run.closeInterventionComposer({ restoreSelection: false })
      if (run.blockComposer.open) run.abandonBlockComposer({ restoreSelection: false })
      cancelCopilot()
    },
    restoreScroll: (scrollTop) => nextTick(() => requestAnimationFrame(() => requestAnimationFrame(() => {
      const dossier = document.querySelector('.wall__dossier-scroll')
      if (dossier && Number.isFinite(scrollTop)) dossier.scrollTop = scrollTop
    }))),
    getRunner: () => getIntervention().getAuthoringSceneLaboratoryRunner(),
    collectLiveDependencies: session => getIntervention().collectAuthoringDependencies(session),
    createDraft: ({ target, validation, instruction }) => {
      const run = getIntervention()
      const submittedVersion = run.beginBlockRequest()
      run.blockComposer.open = true
      run.blockComposer.target = target
      run.blockComposer.failure = null
      run.blockComposer.staleResult = null
      return run.runAuthoringTurn({
        operation: 'next-passage',
        kind: 'action',
        instruction: instruction || '',
        sourceRefs: [...new Set([...run.composerSourceRefs.value, ...validation.selection.evidenceRefs])],
        invocationTarget: target,
        selectedDirection: validation.selection,
        authoringRunSession: validation.runSession
      }, submittedVersion).then((outcome) => {
        if (!outcome?.preview) {
          run.blockComposer.open = false
          run.blockComposer.target = null
        }
        return outcome
      }).catch((error) => ({ ok: false, reason: error?.code || 'provider-failed' }))
    },
    onRunReady: () => {
      rehearsalOriginTitle.value = chapters.value.find(chapter => chapter.id === selectedChapterId.value)?.title || '当前段落'
      openInspectorTool('rehearsal')
    },
    resetCharacterIf: () => {
      ifEntryOpen.value = false
      ifEntryActor.value = ''
      getIntervention().characterIfWorkflow.reset()
    },
    clearSceneIntents: () => clearAuthoringSceneRunIntents(),
    restoreSelection: (bookmark) => nextTick(() => getIntervention().restoreBlockSelection(bookmark))
  })
  const {
    laboratory: sceneLaboratory,
    appendRequirement: sceneLaboratoryAppendRequirement,
    directions: sceneLaboratoryDirections,
    pressure: sceneLaboratoryPressure,
    open: openSceneLaboratory,
    close: closeSceneLaboratory,
    selectDirection: selectSceneLaboratoryDirection,
    confirmDirection: confirmSceneLaboratoryDirection,
    retryDirections: retrySceneLaboratoryDirections
  } = sceneLaboratoryWorkflow
  function scrollRehearsalBackToManuscript() {
    const scroller = writingMainRef.value
    if (scroller?.scrollTo) scroller.scrollTo({ top: 0 })
    else if (scroller) scroller.scrollTop = 0
    const dossier = document.querySelector('.wall__dossier')
    if (dossier) dossier.scrollIntoView({ block: 'start' })
  }
  function locateRehearsalOrigin() {
    const target = rehearsal.run.value?.target
    if (target) getIntervention().restoreBlockSelection(target.selectionBookmark || target)
    closeRehearsalOverlay()
  }
  function openRehearsalIf() {
    if (!rehearsal.run.value) return
    sceneLaboratory.run = rehearsal.run.value; sceneLaboratory.target = rehearsal.run.value.target
    sceneLaboratory.open = true; sceneLaboratory.phase = 'ready'; ifEntryOpen.value = true
  }
  function revealRehearsalDraft() {
    closeRehearsalOverlay()
    const candidate = getIntervention().blockPreview.value
    nextTick(() => requestAnimationFrame(() => requestAnimationFrame(() => {
      if (candidate && candidate === getIntervention().blockPreview.value) document.querySelector('[data-test="block-draft"]')?.scrollIntoView({ block: 'start' })
    })))
  }
  const {
    preparing: rehearsalPreparing,
    drafting: rehearsalDrafting,
    notice: rehearsalNotice,
    originTitle: rehearsalOriginTitle,
    draftSource: rehearsalDraftSource,
    draftState: rehearsalDraftState,
    reset: resetRehearsalWorkflow,
    cancel: cancelRehearsalWorkflow,
    selectTask: selectRehearsalTask,
    start: startRehearsal,
    writeDraft: writeRehearsalDraft
  } = useAuthoringRehearsalWorkflow({
    rehearsal,
    getDraftPreview: () => getIntervention().blockPreview.value,
    hasAlternativeDraft: () => Object.values(getIntervention().ifBranchDrafts.value).some(Boolean),
    isAuthoringTaskBusy: () => getIntervention().authoringTaskBusy.value,
    confirmRestart: () => window.confirm(tr('重新确定起点会清除本次试演。继续吗？')),
    prepareStart: (options) => prepareRehearsalSceneReview(options),
    cancelPreparation: () => {
      sceneLaboratoryWorkflow.stopPreparing()
      if (sceneRecognitionPending.value) cancelSceneRecognitionReview()
      else resetSceneRecognition()
    },
    cancelGeneration: () => {
      const { authoringTaskBusy, cancelAuthoringTask } = getIntervention()
      if (authoringTaskBusy.value) cancelAuthoringTask()
    },
    openProse: () => {
      sceneLaboratory.open = false
      ifEntryOpen.value = false
      const { blockComposer, openBlockComposer } = getIntervention()
      if (blockComposer.target) blockComposer.open = true
      else openBlockComposer()
    },
    openExploration: () => {
      getIntervention().blockComposer.open = false
      sceneLaboratory.open = Boolean(rehearsal.run.value)
    },
    readStartFailure: () => sceneLaboratory.notice,
    closeComparison: () => {
      if (getIntervention().characterIfActive.value) closeSceneLaboratory({ restoreSelection: false, clearIntents: false })
    },
    closeComparisonEntry: () => { ifEntryOpen.value = false },
    getDocumentScopeKey: activeDocumentSaveScopeKey,
    prepareDraftTarget: (target) => {
      const { blockComposer } = getIntervention()
      blockComposer.open = true
      blockComposer.target = target
    },
    generateDraft: ({ run, instruction }) => {
      const { beginBlockRequest, runAuthoringTurn } = getIntervention()
      return runAuthoringTurn({
        operation: 'next-passage',
        kind: 'action',
        instruction,
        invocationTarget: run.target,
        authoringRunSession: run.runSession
      }, beginBlockRequest())
    },
    readDraftFailure: () => getIntervention().blockComposer.failure?.message,
    dismissDraft: () => getIntervention().dismissBlockPreview(),
    revealDraft: () => revealRehearsalDraft()
  })
  const {
    sceneRecognitionSuggestions,
    sceneRecognitionPending,
    scanCurrentSceneMentions,
    prepareRehearsalSceneReview,
    acceptSceneRecognitionSuggestion,
    saveSceneRecognitionReview,
    cancelSceneRecognitionReview,
    skipSceneRecognition,
    resetSceneRecognition
  } = useAuthoringSceneRecognition({
    selectedBookId, selectedChapterId, activeWritingUnitId, selectedBookWorldbookId,
    boundWorldbook, notebookSelection, writingDocument, sceneProjection,
    sceneCurationPreviewOpen, sceneCurationDraft, sceneCurationHasUnsavedChanges,
    getDocumentRevision: () => currentDocumentRevision(),
    getDocumentScopeKey: activeDocumentSaveScopeKey,
    getBookWorldbookStatus: () => bookWorldbookStatus.value,
    readLiveSelection: readLiveWritingSelectionSnapshot,
    getLivePosition: () => authoringPosition.value,
    resolveSceneProjection: resolveMainSceneProjection,
    resolveTarget: (target) => getIntervention().resolveBlockComposerTarget(target),
    handleSceneEditRequest, handleCurationDraftUpdate, handleCurationSave, handleCurationCancel,
    openSceneLaboratory, startRehearsal
  })
  watch([selectedBookId, selectedChapterId, wt3ActiveDocId], () => {
    resetRehearsalWorkflow()
    rehearsalMemoryWorkflow.reset()
  })
  onBeforeUnmount(() => rehearsal.clear())
  const ifEntryOpen = ref(false)
  const ifEntryActor = ref('')
  async function openIfEntry(candidate = null) {
    const name = candidate?.name || sceneProjection.value.presentCharacters?.[0]?.name || ''
    await closeSceneDetail()
    await openSceneLaboratory()
    ifEntryOpen.value = true
    ifEntryActor.value = name
  }
  function closeRehearsalOverlay() {
    if (writingInspectorRef.value && getComputedStyle(writingInspectorRef.value).position === 'absolute') closeWritingInspector()
  }
  function openSceneLaboratoryEvidence(evidence = {}) {
    if (!['character', 'location'].includes(evidence.kind) || !evidence.entityId) return
    openSceneDetail({ kind: evidence.kind, id: evidence.entityId })
  }
  function openOrdinaryTurnFromSceneLaboratory() {
    const target = sceneLaboratory.target
    const preserveSceneIntents = authoringSceneRunIntents.value.length > 0
    closeSceneLaboratory({ restoreSelection: false, clearIntents: !preserveSceneIntents })
    getIntervention().blockComposer.initialInstruction = '结合当前场与正文进度，推演自然发生的下一步。'
    getIntervention().openBlockComposer(target, { preserveInstruction: true, preserveSceneIntents })
  }
  function supplementSceneFromSceneLaboratory() {
    closeSceneLaboratory({ restoreSelection: true })
    nextTick(() => handleSceneEditRequest())
  }
  function clearAuthoringSceneRunIntents() {
    authoringSceneRunIntents.value = []
  }
  function handleSceneEditRequest(options = {}) {
    const unitId = sceneProjection.value.activeUnitId
    if (!unitId) { getIntervention().authoringTask.notify(tr('先把光标放在要调整的正文里')); return false }
    if (!sceneLaboratory.open) {
      sceneLaboratory.returnScrollTop = readSelectionScrollTop()
    }
    if (!openInspectorTool('scene')) return false
    prepareSceneCurationDraft({ unitOrder: documentUnitOrder(), projection: sceneProjection.value || {} })
    if (options?.scan !== false) scanCurrentSceneMentions()
    if (!inspectorDetailState.value) {
      captureAnnotationLaneScroll()
    }
    inspectorReturnFocusRef.value = 'scene-edit'
    inspectorTab.value = 'detail'
    inspectorDetailState.value = { kind: 'scene-edit', id: unitId }
    const focusSelector = {
      time: '[data-test="curation-time-label"]',
      location: '[data-test="curation-location-query"]',
      people: '[data-test="curation-people-query"]'
    }[options?.axis]
    if (focusSelector) nextTick(() => document.querySelector(focusSelector)?.focus())
    return true
  }
  // 已准备的推演意图只随文档切换重置，运行时仍用提交时的目标。
  watch([selectedBookId, selectedChapterId, wt3ActiveDocId, selectedBookWorldbookId], () => {
    if (authoringSceneRunIntents.value.length) clearAuthoringSceneRunIntents()
    if (sceneLaboratory.open) closeSceneLaboratory({ restoreSelection: false })
    resetSceneRecognition()
  })
  function handleDetailSetActor(id) {
    sceneActiveActorId.value = id
    sceneDialogueTargetId.value = ''
    closeSceneDetail().then(() => {
      getIntervention().blockComposer.initialInstruction = '从这个人物此刻的目标、感受与关系出发，推演下一段。'
      if (!getIntervention().openBlockComposer(notebookSelection.value, { preserveInstruction: true })) return
      nextTick(() => document.querySelector('[data-test="block-composer"] textarea')?.focus())
    })
  }
  // C1-2：下一段安排 / 带入本次都先冻结为 run-only scene intent。
  // 这里不保存 scene anchor；下一段意图只有在 Ghost 采纳事务中才兑现。
  async function handleSceneRunIntent(payload = {}) {
    const draft = sceneCurationDraft.value
    if (!draft) return false
    if (sceneCurationHasUnsavedChanges.value) {
      sceneCurationError.value = {
        phase: 'unsaved-current-scene',
        message: tr('当前场还有未保存的纠正；请先保存当前场或取消改动，再选择临时推演意图。')
      }
      return false
    }
    const entityKind = payload.entityKind === 'location' ? 'location' : 'character'
    const entityId = String(payload.entityId || '')
    const entry = (boundWorldbook.value?.entries || []).find((candidate) => (
      String(candidate?.id || '') === entityId && String(candidate?.type || '') === entityKind
    ))
    const target = getIntervention().resolveBlockComposerTarget({
      unitId: draft.unitId,
      selectionBookmark: notebookEditorRef.value?.captureSelectionBookmark?.() || null
    })
    const intent = createAuthoringSceneRunIntent({
      mode: payload.mode,
      entityKind,
      entry,
      target,
      worldbookId: selectedBookWorldbookId.value,
      presentCharacterIds: (sceneProjection.value.presentCharacters || []).map((character) => character.id)
    })
    if (!intent) {
      sceneCurationError.value = { phase: 'invalid-run-intent', message: tr('这条设定已变化，请重新选择。') }
      return false
    }
    authoringSceneRunIntents.value = [intent]
    sceneActiveActorId.value = ''
    sceneDialogueTargetId.value = ''
    getIntervention().blockComposer.initialInstruction = intent.content
    await closeSceneDetail()
    // The laboratory owns this central interaction. Keeping the inspector open
    // would shrink the dossier at desktop widths and cover it on compact screens.
    inspectorOpen.value = false
    sceneLaboratory.returnScrollTop = readSelectionScrollTop()
    const opened = await openSceneLaboratory({ target, instruction: intent.content })
    if (!opened) {
      // A failed planner still owns the frozen intent and can retry in place.
      if (!sceneLaboratory.open) clearAuthoringSceneRunIntents()
      return false
    }
    return true
  }
  function handleDetailAdvanceWith(eventId) {
    handleSceneAdvanceWith(eventId)
  }
  function handleDetailAddToOutline(id) {
    // 详情动作按对象类型分派：涌现候选走候选纲要路径，未决事件走事件路径。
    if (inspectorDetailState.value?.kind === 'emergence') {
      handleDetailEmergenceOutline(id)
      return
    }
    const event = (sceneProjection.value.unresolvedEvents || []).find((item) => item.id === id)
    if (!event || !selectedChapterId.value) return
    chapterOutlineItems.value = [...chapterOutlineItems.value, createChapterOutlineItem({
      title: event.label.slice(0, 24),
      content: event.label,
      sourceRefs: event.sourceRefs,
      source: {
        type: 'unresolved-event',
        assetId: '',
        assetKind: '',
        projectId: selectedBookId.value || null,
        sourceType: 'scene-rail',
        sourceId: id,
        messageIds: []
      }
    })]
    syncChapterOutlineToCurrentChapter()
    sceneDetailNotice.value = tr('已加入章节纲要。')
  }
  // 涌现候选审阅闭环
  function currentEmergenceCandidate(id) {
    return (sceneProjection.value.emergenceCandidates || []).find((item) => item?.id === id) || null
  }
  // 确认：只走派生状态路径（runtime event + 移出待审），不自动成为 locked 事实。
  function handleDetailConfirmEmergence(id) {
    const candidate = currentEmergenceCandidate(id)
    if (!candidate) return
    const result = gameStore.acknowledgeEmergenceCandidate(id)
    if (!result?.ok) return
    void closeSceneDetail().then(() => {
      sceneDetailNotice.value = tr('已确认候选，可在纲要与正文中显式使用。')
    })
  }
  // 忽略：走既有 dismissal 路径（dismissedIds 防止重复涌现）。
  function handleDetailDismissEmergence(id) {
    if (!currentEmergenceCandidate(id)) return
    gameStore.dismissEmergenceCandidate(id)
    void closeSceneDetail().then(() => {
      sceneDetailNotice.value = tr('已忽略该候选。')
    })
  }
  // 加入纲要：复用章节纲要派生写入路径，不动正文。
  function handleDetailEmergenceOutline(id) {
    const candidate = currentEmergenceCandidate(id)
    if (!candidate || !selectedChapterId.value) return
    chapterOutlineItems.value = [...chapterOutlineItems.value, createChapterOutlineItem({
      title: String(candidate.title || '').slice(0, 24),
      content: candidate.summary || candidate.title || '',
      sourceRefs: [`emergence:${candidate.id}`],
      source: {
        type: 'emergence-candidate',
        assetId: '',
        assetKind: '',
        projectId: selectedBookId.value || null,
        sourceType: 'emergence-review',
        sourceId: candidate.id,
        messageIds: []
      }
    })]
    syncChapterOutlineToCurrentChapter()
    sceneDetailNotice.value = tr('已加入章节纲要。')
  }
  // 打开来源：按 typed 来源映射到对应设置页；不修改任何状态。
  function handleDetailOpenEmergenceSource(id) {
    const candidate = currentEmergenceCandidate(id)
    if (!candidate) return
    const firstRef = (Array.isArray(candidate.sourceRefs) ? candidate.sourceRefs : [])[0]
    const refType = typeof firstRef === 'object' ? firstRef?.type : String(firstRef || '').split(':')[0]
    const refId = typeof firstRef === 'object' ? String(firstRef?.id || '') : String(firstRef || '').split(':')[1] || ''
    if (openProjectSettingsSurface(refType === 'place' ? 'map' : 'settings', refType === 'place' ? { placeId: refId } : {})) return
    if (refType === 'place') router.push({ name: 'settings-world-map' })
    else router.push({ name: 'settings-worldbook' })
  }
  function handleDetailOpenFull(detail) {
    if (detail.kind === 'time') {
      handleSceneEditRequest({ axis: 'time' })
      return
    }
    inspectorWorldbookEntryId.value = String(detail?.id || '')
    openInspectorTool('worldbook', { detailState: null })
  }
  async function handleDetailOpenMap(detail) {
    if (detail?.kind !== 'location') return false
    const bridge = sceneLocationBridge.value
    if (!bridge?.canOpenMap || !bridge.mapRoute) return false
    return openWorkspaceRoute({
      surface: 'map',
      projectId: bridge.projectId,
      worldbookId: bridge.worldbookId,
      route: bridge.mapRoute,
      chapterId: bridge.chapterId,
      objectId: bridge.entryId
    })
  }
  const authoringObserverWarning = shallowRef(null)
  // 派生观察器 UI 状态：常规观察保持安静，只有 typed exception 需要用户裁决。
  const authoringExceptions = ref([])
  // 观察器刷新失败警告：出现在现场条/检查器状态里，绝不要求用户重新生成正文。
  function refreshAuthoringObserverState() {
    const derived = gameStore.getAuthoringDerivedState?.() || []
    // 保留观察的正文摘要、来源与 revision 证据（Task 5 Step 5）：
    // 调度事件只是诊断账本；现场必须读取真正完成的 derived-state，并只收
    // 当前书/章。关系提取器产出姓名时，在绑定世界书中解析为稳定角色 ID。
    authoringObservations.value = derived
      .filter((observation) => (
        String(observation?.projectId || '') === selectedBookId.value
        && String(observation?.chapterId || '') === String(selectedChapterId.value || '')
      ))
      .map((observation) => ({
        id: String(observation.id || ''),
        kind: String(observation.kind || ''),
        text: String(observation.text || observation.summary || ''),
        subjectId: String(observation.subjectId || resolveObserverCharacterId(observation.subject) || ''),
        objectId: String(observation.objectId || resolveObserverCharacterId(observation.object) || ''),
        relation: String(observation.relation || ''),
        unitId: String(observation.unitId || ''),
        unitRevision: Number(observation.unitRevision || 0),
        documentRevision: String(observation.documentRevision || ''),
        sourceRefs: Array.isArray(observation.sourceRefs) ? observation.sourceRefs : [],
        status: String(observation.status || 'applied')
      }))
    // typed exception（locked-conflict / identity-ambiguity / destructive-retcon）进入审阅队列。
    const knownIds = new Set(authoringExceptions.value.map((item) => item.id))
    const pending = (gameStore.getAuthoringObserverExceptions?.() || [])
      .filter((exception) => !knownIds.has(exception.id))
      .map((exception) => ({
        id: exception.id,
        reason: exception.reason,
        summary: exception.summary || exception.text || ''
      }))
    if (pending.length) authoringExceptions.value.push(...pending)
  }
  function resolveObserverCharacterId(value) {
    const label = String(value || '').trim()
    if (!label) return ''
    const entry = (boundWorldbook.value?.entries || []).find((candidate) => (
      candidate?.type === 'character'
      && [candidate.name, ...(Array.isArray(candidate.keys) ? candidate.keys : [])]
        .some((name) => String(name || '').trim() === label)
    ))
    return String(entry?.id || '')
  }
  function currentAuthoringObserverTarget(unitId = activeWritingUnitId.value) {
    const unit = (writingDocument.value?.content || [])
      .find((candidate) => String(candidate?.attrs?.unitId || '') === String(unitId || ''))
    return {
      memoryProjectId: selectedBookId.value,
      documentId: wt3ActiveDoc.value?.id || selectedChapterId.value,
      chapterId: selectedChapterId.value,
      unitId: String(unit?.attrs?.unitId || unitId || ''),
      unitRevision: Number(unit?.attrs?.unitRevision || 0),
      sourceDocumentRevision: currentDocumentRevision()
    }
  }
  let stopAuthoringObserverResultSubscription = null
  onMounted(() => {
    stopAuthoringObserverResultSubscription = gameStore.subscribeAuthoringObserverResults?.(() => {
      refreshAuthoringObserverState()
    }) || null
  })
  onBeforeUnmount(() => {
    stopAuthoringObserverResultSubscription?.()
    stopAuthoringObserverResultSubscription = null
  })
  const {
    visibleExceptions: authoringVisibleExceptions,
    resolveException: resolveAuthoringException
  } = useAuthoringObservers({
    observations: authoringObservations,
    exceptions: authoringExceptions,
    onResolve: (exceptionId) => {
      authoringExceptions.value = authoringExceptions.value.filter((item) => item.id !== exceptionId)
    }
  })
  // 自动保存只负责落盘。语义观察器在章节/页面边界消费这段时间真正改过的
  // 稳定文本节点；同一节点连续修改只保留最后版本，避免每秒重扫整章。
  const pendingObserverNodesByChapter = new Map()
  function observerScheduleAcknowledged(receipt) {
    const schedule = receipt?.observerSchedule
    return Boolean(schedule?.accepted
      || ['duplicate-pending', 'duplicate-executed'].includes(schedule?.reason))
  }
  // 直接观察与章节边界共享一份 changed-node backlog。这里只确认本次确实
  // 已进入观察器队列的 unit/revision；同章其他单元、以及等待期间又编辑出的
  // 同单元新 revision 必须继续留给 boundary，不能整章清空。
  function acknowledgePendingObserverUnit({ chapterId = '', unitId = '', unitRevision = 0 } = {}) {
    const chapterKey = String(chapterId || '')
    const unitKey = String(unitId || '')
    if (!chapterKey || !unitKey) return 0
    const pending = pendingObserverNodesByChapter.get(chapterKey)
    if (!pending) return 0
    let removed = 0
    for (const [nodeId, item] of pending) {
      if (
        String(item?.unitId || '') === unitKey
        && Number(item?.unitRevision || 0) <= Number(unitRevision || 0)
      ) {
        pending.delete(nodeId)
        removed += 1
      }
    }
    if (!pending.size) pendingObserverNodesByChapter.delete(chapterKey)
    return removed
  }
  async function commitDirectAuthoringObservation(payload = {}) {
    // 捕获调用时目标，避免 await provider/bridge 期间移动光标后确认错 unit。
    const target = Object.freeze({
      ...payload,
      sourceRefs: Object.freeze([...(Array.isArray(payload.sourceRefs) ? payload.sourceRefs : [])])
    })
    const receipt = await gameStore.commitAuthoringProseResult(target)
    if (
      observerScheduleAcknowledged(receipt)
      && String(target.documentId || '') === String(target.chapterId || '')
    ) {
      acknowledgePendingObserverUnit(target)
    }
    return receipt
  }
  function collectChangedWritingNodes(previousDocument, nextDocument) {
    const previousById = new Map()
    for (const unit of previousDocument?.content || []) {
      for (const node of unit?.content || []) {
        const nodeId = String(node?.attrs?.nodeId || '')
        if (!nodeId) continue
        previousById.set(nodeId, {
          text: getWritingBlockText(node).trim(),
          unitId: String(unit?.attrs?.unitId || '')
        })
      }
    }
    const changed = []
    for (const unit of nextDocument?.content || []) {
      for (const node of unit?.content || []) {
        const nodeId = String(node?.attrs?.nodeId || '')
        const text = getWritingBlockText(node).trim()
        const unitId = String(unit?.attrs?.unitId || '')
        const previous = previousById.get(nodeId)
        if (!nodeId || !text || (previous?.text === text && previous?.unitId === unitId)) continue
        changed.push({
          nodeId,
          text,
          // NC04：携带改前文本，供 pending delta 裁剪出真实变更切片。
          previousText: previous?.text || '',
          unitId,
          unitRevision: Number(unit?.attrs?.unitRevision || 0)
        })
      }
    }
    return changed
  }
  // 清空节点、删除节点/单元、或把节点迁到另一单元时都没有可供 observer
  // 重算的正文，但旧候选仍需按原 unit 失效。文本改写本身由调度器在重算前
  // 统一失效，避免这里与正常 derive 重复做两次。
  function collectInvalidatedWritingUnits(previousDocument, nextDocument) {
    const nextById = new Map()
    for (const unit of nextDocument?.content || []) {
      for (const node of unit?.content || []) {
        const nodeId = String(node?.attrs?.nodeId || '')
        if (!nodeId) continue
        nextById.set(nodeId, {
          text: getWritingBlockText(node).trim(),
          unitId: String(unit?.attrs?.unitId || '')
        })
      }
    }
    const invalidated = new Set()
    for (const unit of previousDocument?.content || []) {
      const previousUnitId = String(unit?.attrs?.unitId || '')
      if (!previousUnitId) continue
      for (const node of unit?.content || []) {
        const nodeId = String(node?.attrs?.nodeId || '')
        const previousText = getWritingBlockText(node).trim()
        if (!nodeId || !previousText) continue
        const next = nextById.get(nodeId)
        if (!next?.text || next.unitId !== previousUnitId) invalidated.add(previousUnitId)
      }
    }
    return [...invalidated]
  }
  // NC04：取前后文本的最长公共前后缀，中间切片即真实变更；
  // 全新内容（无改前文本）退化为整段 after。
  function trimToChangedSlice(before, after) {
    const beforeText = String(before || '')
    const afterText = String(after || '')
    if (!beforeText) return afterText.trim()
    if (beforeText === afterText) return ''
    let prefix = 0
    const maxPrefix = Math.min(beforeText.length, afterText.length)
    while (prefix < maxPrefix && beforeText[prefix] === afterText[prefix]) prefix += 1
    let suffix = 0
    const maxSuffix = Math.min(beforeText.length - prefix, afterText.length - prefix)
    while (suffix < maxSuffix && beforeText[beforeText.length - 1 - suffix] === afterText[afterText.length - 1 - suffix]) suffix += 1
    const slice = afterText.slice(prefix, afterText.length - suffix)
    return slice.trim()
  }
  function rememberPendingObserverNodes(chapterId, changedNodes) {
    const key = String(chapterId || '')
    if (!key || !changedNodes.length) return
    const pending = pendingObserverNodesByChapter.get(key) || new Map()
    for (const node of changedNodes) {
      // delete + set 让最新改动排到末尾；后续预算优先保留最近编辑的节点。
      pending.delete(node.nodeId)
      pending.set(node.nodeId, node)
    }
    while (pending.size > 24) pending.delete(pending.keys().next().value)
    pendingObserverNodesByChapter.set(key, pending)
  }
  function listPendingObserverDeltas(chapterId, maxCharsPerUnit = 5000) {
    const pending = pendingObserverNodesByChapter.get(String(chapterId || ''))
    if (!pending?.size) return []
    const grouped = new Map()
    for (const item of pending.values()) {
      const unitId = String(item?.unitId || '')
      if (!unitId || !String(item?.text || '').trim()) continue
      const items = grouped.get(unitId) || []
      items.push(item)
      grouped.set(unitId, items)
    }
    return [...grouped.entries()].map(([unitId, items]) => {
      // NC04：逐节点裁剪出真实变更切片。有改前文本的节点是真实编辑，
      // 优先派生；新节点（无改前文本，段落拆分等）的整段文本只在没有
      // 真实编辑切片时兜底，避免与本次改动无关的块开头被反复摘成“记忆”。
      const editedSlices = []
      const createdSlices = []
      let used = 0
      for (let index = items.length - 1; index >= 0; index -= 1) {
        const item = items[index]
        const afterText = String(item.text || '').trim()
        const beforeText = String(item.previousText || '').trim()
        const remaining = Math.max(0, maxCharsPerUnit - used)
        if (!remaining) break
        const slice = trimToChangedSlice(beforeText, afterText)
        if (!slice) continue
        const bounded = slice.length > remaining ? slice.slice(slice.length - remaining) : slice
        if (beforeText) editedSlices.unshift(bounded)
        else createdSlices.unshift(bounded)
        used += Math.min(slice.length, remaining) + 2
      }
      const chosen = editedSlices.length ? editedSlices : createdSlices
      return {
        changedText: chosen.join('\n\n').trim(),
        unitId,
        unitRevision: Math.max(0, ...items.map((item) => Number(item?.unitRevision || 0))),
        // 保存对象快照而不只保存 nodeId：等待异步 boundary 回执期间同一节点
        // 可能再次编辑，确认旧快照时绝不能误删新 revision。
        pendingNodes: Object.freeze([...items])
      }
    }).filter((delta) => delta.changedText)
  }
  function acknowledgePendingObserverNodes(chapterId, pendingNodes = []) {
    const chapterKey = String(chapterId || '')
    const pending = pendingObserverNodesByChapter.get(chapterKey)
    if (!pending?.size) return 0
    let removed = 0
    for (const expected of pendingNodes) {
      const nodeId = String(expected?.nodeId || '')
      if (!nodeId || pending.get(nodeId) !== expected) continue
      pending.delete(nodeId)
      removed += 1
    }
    if (!pending.size) pendingObserverNodesByChapter.delete(chapterKey)
    return removed
  }
  function dispatchChapterBoundary(payload) {
    if (!payload) return null
    const chapterId = String(payload.scopeKey || '').replace(/^chapter:/, '')
    const deltas = listPendingObserverDeltas(chapterId)
    if (!deltas.length) return null
    const dispatches = deltas.map((delta) => Promise.resolve(gameStore.noteAuthoringBoundary({
      ...payload,
      scopeKey: `${payload.scopeKey}:unit:${delta.unitId}`,
      changedText: delta.changedText,
      unitId: delta.unitId,
      unitRevision: delta.unitRevision,
      chapterId,
      sourceRefs: [...new Set([...(payload.sourceRefs || []), `unit:${delta.unitId}`])],
      sourceDocumentRevision: payload.revision
    })).then((result) => {
      if (result?.derived) acknowledgePendingObserverNodes(chapterId, delta.pendingNodes)
      return result
    }).catch(() => {
      authoringObserverWarning.value = normalizeAuthoringFailure({
        phase: 'observer',
        code: 'AUTHORING_OBSERVER_BOUNDARY_FAILED',
        message: tr('章节已保存，部分记忆观察将在下次离开章节时重试'),
        retryable: true
      })
      return null
    }))
    return Promise.allSettled(dispatches)
  }
  function buildCurrentChapterObserverBoundary() {
    return buildChapterBoundaryPayload({
      previousChapterId: selectedChapterId.value,
      previousProjectId: selectedBookId.value,
      text: currentChapterDocumentText(),
      revision: currentDocumentRevision()
    })
  }

  return {
    sceneActiveActorId, sceneDialogueTargetId, resolveMainSceneProjection, sceneProjection,
    authoringSceneClues, sceneOverviewPresentNames, livingStoryProjection,
    resolveDualSceneProjection, handleSceneAdvanceWith, sceneDetailModel, locateLivingStoryBeat,
    openLivingStorySource, interveneFromLivingStory, openSceneDetail, closeSceneDetail,
    curationCharacterCandidates, curationLocationCandidates, curationCalendars,
    curationMissingCharacterIds, curationMissingLocationId, discardSceneCurationDraft,
    handleCurationDraftUpdate, handleCurationRestoreInheritance, handleCurationSearch,
    handleCurationUndo, sceneCurationBaseline, sceneCurationBusy,
    sceneCurationCanRestoreInheritance, sceneCurationCanUndo, sceneCurationDraft,
    sceneCurationError, sceneCurationPreviewOpen, sceneCurationTarget, authoringSceneRunIntents,
    activeSceneLaboratoryIntent, rehearsal, rehearsalMemoryWorkflow, sceneLaboratoryWorkflow,
    sceneLaboratory, sceneLaboratoryAppendRequirement, sceneLaboratoryDirections,
    sceneLaboratoryPressure, closeSceneLaboratory, selectSceneLaboratoryDirection,
    confirmSceneLaboratoryDirection, retrySceneLaboratoryDirections,
    scrollRehearsalBackToManuscript, locateRehearsalOrigin, openRehearsalIf,
    revealRehearsalDraft, rehearsalPreparing, rehearsalDrafting, rehearsalNotice,
    rehearsalOriginTitle, rehearsalDraftSource, rehearsalDraftState, cancelRehearsalWorkflow,
    selectRehearsalTask, startRehearsal, writeRehearsalDraft, sceneRecognitionSuggestions,
    sceneRecognitionPending, scanCurrentSceneMentions, prepareRehearsalSceneReview,
    acceptSceneRecognitionSuggestion, saveSceneRecognitionReview, cancelSceneRecognitionReview,
    skipSceneRecognition, ifEntryOpen, ifEntryActor, openIfEntry, closeRehearsalOverlay,
    openSceneLaboratoryEvidence, openOrdinaryTurnFromSceneLaboratory,
    supplementSceneFromSceneLaboratory, clearAuthoringSceneRunIntents, handleSceneEditRequest,
    handleDetailSetActor, handleSceneRunIntent, handleDetailAdvanceWith,
    handleDetailAddToOutline, handleDetailConfirmEmergence, handleDetailDismissEmergence,
    handleDetailOpenEmergenceSource, handleDetailOpenFull, handleDetailOpenMap,
    authoringObserverWarning, refreshAuthoringObserverState, currentAuthoringObserverTarget,
    authoringVisibleExceptions, resolveAuthoringException, commitDirectAuthoringObservation,
    collectChangedWritingNodes, collectInvalidatedWritingUnits, rememberPendingObserverNodes,
    dispatchChapterBoundary, buildCurrentChapterObserverBoundary
  }
}
