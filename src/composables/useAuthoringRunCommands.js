import { tr } from '../i18n/index.js'
import { countWritingText } from '../../shared/writingTextMetrics.js'
import { ref, shallowRef, computed, onBeforeUnmount } from 'vue'
import { extractWritingSuggestionWindow } from '../services/agents/authoring/writingSuggestion'
import { readProjectWritingContext, readChapterWritingDirection } from '../services/agents/context/writingContextReaders.js'
import { collectWritingContextDependencyRevisions } from '../services/agents/context/crossChapterContext.js'
import { createAuthoringKnowledgeReaderHost } from '../services/agents/authoring/authoringKnowledgeReaderHost.js'
import { claimWritingGhostCandidate, createWritingGhostCandidate } from '../services/agents/authoring/writingGhostCandidate.js'
import { collectAuthoringSceneRunIntentEffects, readAuthoringSceneRunIntentsForTarget } from '../services/agents/authoring/authoringSceneRunIntents.js'
import { listNarrativeAssets, sourceRefsToEvidenceRefs } from '../services/media/narrativeAssets'
import { buildChapterOutlineContext } from '../services/writing/chapterOutline'
import { requestAdvisorTask } from '../services/advisorTaskService'
import { getResolvedApiSettings } from '../services/api'
import { createAuthoringTextWorkflow } from '../services/agents/authoring/authoringTextWorkflow'
import { createNarrativeSceneWorkflow } from '../services/agents/authoring/narrativeSceneWorkflow'
import { createNarrativeKernelExecutor } from '../services/agents/authoring/narrativeKernelExecutor'
import { createAuthoringNarrativeRun } from '../services/agents/authoring/authoringNarrativeRun.js'
import { createAuthoringRunRepositoryAdapters } from '../services/agents/authoring/authoringRunRepositories.js'
import { createAuthoringRunSessionAdapter } from '../services/agents/authoring/authoringRunSessionAdapter.js'
import { createAuthoringSceneLaboratoryRun } from '../services/agents/authoring/authoringSceneLaboratoryRun.js'
import { planAuthoringSceneDirections } from '../services/agents/authoring/authoringSceneDirectionPlanner.js'
import {
  addAuthoringRunReferenceSelection,
  buildAuthoringRunReferenceCatalog,
  reconcileAuthoringRunReferenceSelections,
  refreshAuthoringRunReferenceSelection,
  removeAuthoringRunReferenceSelection,
  toAuthoringRunReferences
} from '../services/agents/authoring/authoringRunReferenceSelection.js'
import { attachDependencyIssuesToReceipt } from '../services/agents/context/contextReceipt.js'
import { createAuthoringAuxiliaryWorkflow } from '../services/agents/authoring/authoringAuxiliaryWorkflow'
import { createAuthoringCommandRuntime } from '../services/agents/authoring/authoringRuntime'
import { buildAuthoringTurnOriginRef } from '../services/writing/writingAuthoringTurnImport'
import { listOutlineNodes as listProjectOutlineNodes, fingerprintOutline } from '../services/writing/projectOutlineRepository.js'
import { useAuthoringTask } from './useAuthoringWorkspaceOwners.js'

export function useAuthoringRunCommands({
  project, manuscript, explorations, panes, scenes, sources, persistence, pendingWritingGhost,
  currentGhostTarget, clearNotebookAtomicRedoHistory, cloneAuthoringRunValue, blockComposer,
  resolveBlockComposerTarget, blockPreview, blockDraftText, blockDraftOriginalText,
  previousBlockDraftText, ifBaselineRun, ifSettings, cancelCopilot
}) {
  const {
    gameStore, books, currentBook, selectedBookId, selectedChapterId, currentChapterTitle,
    boundWorldbook, chapterOutlineItems
  } = project
  const {
    writingDocument, markdownContent, editorMode, editorContent, notebookEditorActive,
    notebookEditorRef, notebookSelection, selectedText, currentChapterDocumentText,
    currentDocumentRevision, readLiveWritingSelectionSnapshot, getWritingSelectionSnapshot,
    getWritingParagraphSnapshot, syncMarkdownToEditor
  } = manuscript
  const {
    wt3ActiveDoc, wt3ActiveDocId, wt3ExplorationDocs, wt3OutlineNodes, wt3OutlineEdges,
    wt3PersistActiveDoc
  } = explorations
  const { dualPaneRef } = panes
  const {
    sceneProjection, resolveMainSceneProjection, authoringSceneRunIntents,
    sceneLaboratoryWorkflow
  } = scenes
  const {
    readCurrentCopilotReference, buildCopilotAssetContext, selectedCopilotReferenceAssets
  } = sources
  const { saveCurrentChapter } = persistence

  // 创作命令运行时：一个意图 = 一次 AI 请求 + 一个可撤销的正文事务。
  // 全部命令走统一链：canonical TaskRequest → resolveAgentContext（真实 facade + profile ledger）
  // → dispatcher workflow（叙事经 NarrativeKernel 适配器；文本走写作工作流；辅助只出候选）
  // → applyAgentResultTransaction（stale 门禁）→ 应用。
  const AUTHORING_COMMAND_QUESTIONS = {
    'authoring.continue': '从当前光标位置自然续写一段正文，保持既有的叙事声音与节奏。',
    'authoring.advance': '把当前场景向前推进一步，给出事件或局势的下一步变化。',
    'authoring.simulate.character': '模拟当前视角人物的即时反应与内心活动。',
    'authoring.simulate.scene': '推演当前场景接下来可能发生的一段情节。',
    'authoring.insert': '围绕当前上下文生成一段可插入的正文。',
    'authoring.rewrite': '在保持原意的前提下改写选中的文字。',
    'authoring.next-actions': '基于当前正文给出 2-4 个可能的下一步行动方向。',
    'authoring.dialogue-options': '给出当前情境下人物可以说的几条对话选项。',
    'authoring.emergence': '从当前正文中提炼可能浮现的新设定、关系或伏笔。'
  }
  const authoringKnowledgeReaderHost = createAuthoringKnowledgeReaderHost({
    readLiveDocument: () => ({
      projectId: selectedBookId.value || '',
      chapterId: selectedChapterId.value || '',
      documentRole: wt3ActiveDoc.value ? 'exploration' : 'manuscript',
      documentId: wt3ActiveDoc.value?.id || selectedChapterId.value || '',
      text: currentChapterDocumentText(),
      revision: currentDocumentRevision()
    }),
    readSelection: () => readLiveWritingSelectionSnapshot(),
    findChapter: (projectId, chapterId) => books.value
      .find((book) => String(book.id || '') === String(projectId || ''))
      ?.chapters?.find((chapter) => String(chapter.id || '') === String(chapterId || '')) || null,
    outline: () => chapterOutlineItems.value,
    worldbook: () => boundWorldbook.value,
    characters: () => gameStore.writingCharacters || [],
    location: () => gameStore.worldMapState?.currentScene || '',
    history: () => gameStore.activities || [],
    sessionId: () => gameStore.currentSessionId || '',
    reference: () => readCurrentCopilotReference()
  })
  const getAuthoringFacade = () => authoringKnowledgeReaderHost.getFacade()
  // 模型步骤：文本/辅助任务经既有 advisor 端点作为 provider 传输层，
  // 但命令链本身已全部走 dispatcher/workflow/事务。
  async function runAuthoringModelStep({ taskId, envelope, question, signal }) {
    const result = await requestAdvisorTask({
      envelope,
      question,
      taskType: taskId,
      scope: 'writing',
      mode: 'direct',
      signal
    })
    const payload = result.result || {}
    const text = String(payload.replacement || payload.text || '').trim()
      || (payload.summary && payload.summary !== '未获取到有效建议' ? String(payload.summary).trim() : '')
      || String(result.advice || '').trim()
    return { text, payload, advice: String(result.advice || '') }
  }
  function parseOptionsFromAdvice(rawAdvice) {
    const raw = String(rawAdvice || '').trim()
    try {
      const parsed = JSON.parse(raw.replace(/^```(?:json)?\s*/i, '').replace(/```$/, '').trim())
      if (Array.isArray(parsed.options)) {
        return parsed.options
          .map((option) => String(typeof option === 'string' ? option : option?.label ?? option?.text ?? '').trim())
          .filter(Boolean)
      }
    } catch { /* 非 JSON 输出退回逐行解析 */ }
    return raw
      .split(/\n+/)
      .map((line) => line.replace(/^[-*\d.\s、)]+/, '').trim())
      .filter((line) => line.length >= 2)
      .slice(0, 4)
  }
  function questionFromIntent(request, fallbackKey) {
    return String(request?.intent?.instruction || '').trim() || AUTHORING_COMMAND_QUESTIONS[fallbackKey]
  }
  // 真实 NarrativeKernel 执行器（spec §9）：模块级能力，页面只注入运行时快照。
  let narrativeKernelExecutor = null
  function getNarrativeKernelExecutor() {
    if (!narrativeKernelExecutor) narrativeKernelExecutor = createNarrativeKernelExecutor()
    return narrativeKernelExecutor
  }
  let authoringNarrativeRun = null
  let authoringNarrativeRunProjectId = ''
  let authoringSceneLaboratoryRunner = null
  let authoringSceneLaboratoryProjectId = ''
  // 页面只实现“当前编辑器内存稿”的严格读取边界。adapter 会再次核对全部
  // scope ID；不匹配时返回 null，绝不把切章后的新页面状态冒充旧目标。
  function readLiveAuthoringRunTarget(expected = {}) {
    // 双栏是与主栏平级的可编辑落笔面。先让它按 expected scope 自证；不匹配
    // 才读取主栏，禁止副栏任务在切章后借到主栏当前文档。
    const dualTarget = dualPaneRef.value?.readLiveRunTarget?.(expected)
    if (dualTarget) return dualTarget
    const role = wt3ActiveDoc.value ? 'exploration' : 'manuscript'
    const projectId = String(selectedBookId.value || '')
    const documentId = String(wt3ActiveDoc.value?.id || selectedChapterId.value || '')
    const chapterId = role === 'manuscript' ? String(selectedChapterId.value || '') : ''
    if (String(expected.projectId || '') !== projectId
      || String(expected.role || expected.documentRole || '') !== role
      || String(expected.documentId || '') !== documentId
      || String(expected.chapterId || '') !== chapterId) return null
    const unit = (writingDocument.value?.content || []).find((item) => (
      String(item?.attrs?.unitId || '') === String(expected.unitId || '')
    ))
    const node = (unit?.content || []).find((item) => (
      String(item?.attrs?.nodeId || '') === String(expected.nodeId || '')
    ))
    if (!unit || !node) return null
    return {
      projectId,
      role,
      documentRole: role,
      documentId,
      chapterId,
      unitId: String(unit.attrs.unitId),
      nodeId: String(node.attrs.nodeId),
      document: cloneAuthoringRunValue(writingDocument.value),
      documentRevision: currentDocumentRevision(),
      documentSchemaRevision: String(writingDocument.value?.revision ?? ''),
      unitRevision: String(unit.attrs.unitRevision ?? ''),
      nodeRevision: String(node.attrs.nodeRevision ?? ''),
      // Bind the scene to the frozen target, not the editor focus left by an earlier edit.
      sceneProjection: cloneAuthoringRunValue(resolveMainSceneProjection(String(unit.attrs.unitId)))
    }
  }
  function selectedAuthoringRunReferences() {
    return toAuthoringRunReferences(authoringRunReferenceSelections.value)
  }
  // 主栏和副栏可以同时推演。准备和复核都按任务自己的章节截取见闻。
  function runSessionAdapter(target) {
    const repositoryAdapters = createAuthoringRunRepositoryAdapters({
      projectId: String(selectedBookId.value || ''),
      chapterId: target?.chapterId,
      readLiveTarget: readLiveAuthoringRunTarget
    })
    return createAuthoringRunSessionAdapter({
      repositoryAdapters,
      readProjectContext: repositoryAdapters.readProjectContext,
      readOutlineNodes: (target) => listProjectOutlineNodes(target.projectId),
      readSceneIntents: (target) => readAuthoringSceneRunIntentsForTarget(
        authoringSceneRunIntents.value,
        target
      ),
      readReferenceSelections: () => selectedAuthoringRunReferences(),
      readPinnedCandidateIds: () => contextRunPinnedIds.value,
      readExcludedCandidateIds: () => contextRunExcludedIds.value,
      sessionId: () => gameStore.currentSessionId || ''
    })
  }
  function prepareAuthoringSession(input) {
    return runSessionAdapter(input.request?.intent?.invocationTarget).prepareSession(input)
  }
  function collectAuthoringDependencies(session) {
    return runSessionAdapter(session.target).collectLiveDependencies(session)
  }
  function getAuthoringNarrativeRun() {
    const projectId = String(selectedBookId.value || '')
    if (!authoringNarrativeRun || authoringNarrativeRunProjectId !== projectId) {
      authoringNarrativeRunProjectId = projectId
      authoringNarrativeRun = createAuthoringNarrativeRun({
        prepareSession: prepareAuthoringSession,
        executeSession: async ({ session, ...execution }) => {
          const settings = execution.assistantModelSettings || (session === ifBaselineRun.value?.runSession && ifSettings.value
            ? ifSettings.value : await getResolvedApiSettings('inline'))
          return getNarrativeKernelExecutor().executeTurn({
            ...execution,
            authoringRunSession: session,
            settings,
            resolveLiveContextDependencies: () => (
              collectAuthoringDependencies(session)
            )
          })
        }
      })
    }
    return authoringNarrativeRun
  }
  function getAuthoringSceneLaboratoryRunner() {
    const projectId = String(selectedBookId.value || '')
    if (!authoringSceneLaboratoryRunner || authoringSceneLaboratoryProjectId !== projectId) {
      authoringSceneLaboratoryProjectId = projectId
      authoringSceneLaboratoryRunner = createAuthoringSceneLaboratoryRun({
        prepareSession: prepareAuthoringSession,
        planDirections: planAuthoringSceneDirections
      })
    }
    return authoringSceneLaboratoryRunner
  }
  const authoringWorkflows = {
    text: createAuthoringTextWorkflow({
      insert: ({ request, envelope, signal }) => runAuthoringModelStep({ taskId: 'authoring.insert', envelope, question: questionFromIntent(request, 'authoring.insert'), signal }),
      rewrite: ({ request, envelope, signal }) => runAuthoringModelStep({ taskId: 'authoring.rewrite', envelope, question: questionFromIntent(request, 'authoring.rewrite'), signal }),
      expand: ({ request, envelope, signal }) => runAuthoringModelStep({ taskId: 'authoring.expand', envelope, question: questionFromIntent(request, 'authoring.rewrite'), signal }),
      shorten: ({ request, envelope, signal }) => runAuthoringModelStep({ taskId: 'authoring.shorten', envelope, question: questionFromIntent(request, 'authoring.rewrite'), signal }),
      completeInline: ({ request, envelope, signal }) => runAuthoringModelStep({ taskId: 'authoring.complete.inline', envelope, question: questionFromIntent(request, 'authoring.continue'), signal }),
      reviewSelection: ({ request, envelope, signal }) => runAuthoringModelStep({ taskId: 'authoring.review.selection', envelope, question: questionFromIntent(request, 'authoring.emergence'), signal }),
      reviewChapter: ({ request, envelope, signal }) => runAuthoringModelStep({ taskId: 'authoring.review.chapter', envelope, question: questionFromIntent(request, 'authoring.advance'), signal })
    }),
    // 叙事意图（spec §9）：真实 NarrativeKernel 执行链——
    // buildNarrativeKernel（消费与左栏/composer 同一份共享现场投影）
    // → 资料索引 + 工具注册表 → orchestrator（BeatPlan 规划隔离、只读资料工具、正文 transcript）。
    // provider 缺失时优雅降级为 typed 错误。
    narrative: createNarrativeSceneWorkflow({
      runTurn: (input) => getAuthoringNarrativeRun().runTurn(input)
    }),
    auxiliary: createAuthoringAuxiliaryWorkflow({
      nextActions: async ({ request, envelope, signal }) => {
        const step = await runAuthoringModelStep({ taskId: 'authoring.next-actions', envelope, question: questionFromIntent(request, 'authoring.next-actions'), signal })
        return { options: parseOptionsFromAdvice(step.advice).map((label) => ({ label })) }
      },
      dialogueOptions: async ({ request, envelope, signal }) => {
        const step = await runAuthoringModelStep({ taskId: 'authoring.dialogue-options', envelope, question: questionFromIntent(request, 'authoring.dialogue-options'), signal })
        return { options: parseOptionsFromAdvice(step.advice).map((label) => ({ label })) }
      },
      emergence: async ({ request, envelope, signal }) => {
        const step = await runAuthoringModelStep({ taskId: 'authoring.emergence', envelope, question: questionFromIntent(request, 'authoring.emergence'), signal })
        let candidate = null
        try {
          candidate = JSON.parse(String(step.advice || '').replace(/^```(?:json)?\s*/i, '').replace(/```$/, '').trim())
        } catch { /* 降级为纯文本候选 */ }
        return {
          candidates: [candidate && typeof candidate === 'object'
            ? candidate
            : { title: String(step.advice || '').slice(0, 24), content: String(step.advice || '') }]
        }
      },
      compactContext: async ({ request: _request, envelope, signal }) => {
        const step = await runAuthoringModelStep({ taskId: 'authoring.context.compact', envelope, question: '压缩当前场景记忆为简短摘要。', signal })
        return { summary: step.text, newHistory: [] }
      },
      summarizeAsset: async ({ request: _request, envelope, signal }) => {
        const step = await runAuthoringModelStep({ taskId: 'authoring.asset.summarize', envelope, question: '总结选中素材。', signal })
        return { assets: [{ kind: 'inspiration', title: '素材摘要', content: step.text }] }
      }
    })
  }
  let authoringRuntime = null
  let authoringRuntimeProjectId = ''
  function getAuthoringRuntime() {
    const projectId = selectedBookId.value || ''
    if (!authoringRuntime || authoringRuntimeProjectId !== projectId) {
      authoringRuntimeProjectId = projectId
      authoringRuntime = createAuthoringCommandRuntime({
        projectId,
        projectRevision: `project:${projectId}`,
        facade: getAuthoringFacade(),
        workflows: authoringWorkflows,
        resolveContext: (input) => getAuthoringNarrativeRun().resolveContext(input),
        resolveTarget: () => ({
          type: wt3ActiveDoc.value ? 'exploration' : 'chapter',
          id: wt3ActiveDoc.value?.id || selectedChapterId.value || '',
          revision: currentDocumentRevision()
        }),
        liveRevision: () => currentDocumentRevision(),
        applyActions: async ({ actions }) => ({ applied: actions.length })
      })
    }
    return authoringRuntime
  }
  const lastCompiledContextManifest = shallowRef(null)
  const lastContextReceipt = shallowRef(null)
  const contextRunPinnedIds = ref([])
  const contextRunExcludedIds = ref([])
  const authoringRunReferenceSelections = ref([])
  const authoringRunReferenceTargetKey = ref('')
  const authoringRunReferenceQuery = ref('')
  const authoringRunReferenceNotice = ref('')
  const authoringRunReferenceCatalogEpoch = ref(0)
  const authoringRunReferenceCatalog = computed(() => {
    // epoch 由素材写入/手动刷新推进；computed 仍以当前项目和探索文档为作用域。
    void authoringRunReferenceCatalogEpoch.value
    return buildAuthoringRunReferenceCatalog({
      projectId: selectedBookId.value,
      explorations: wt3ExplorationDocs.value,
      assets: listNarrativeAssets({ status: null, projectId: selectedBookId.value || '__no_current_book__' })
    })
  })
  const reconciledAuthoringRunReferences = computed(() => reconcileAuthoringRunReferenceSelections(
    authoringRunReferenceSelections.value,
    authoringRunReferenceCatalog.value,
    selectedBookId.value
  ))
  function addAuthoringRunReference(item) {
    const referenceTarget = blockComposer.target || resolveBlockComposerTarget(notebookSelection.value || {})
    const targetKey = authoringRunReferenceScopeKey(referenceTarget)
    if (authoringRunReferenceTargetKey.value && authoringRunReferenceTargetKey.value !== targetKey) {
      clearAuthoringRunReferences()
    }
    const result = addAuthoringRunReferenceSelection(authoringRunReferenceSelections.value, item)
    if (!result.ok) {
      authoringRunReferenceNotice.value = result.reason === 'limit'
        ? tr('本次最多选择三条参考')
        : result.reason === 'duplicate' ? tr('这条参考已经选过') : tr('这条参考当前不可用')
      return false
    }
    authoringRunReferenceSelections.value = result.selections
    authoringRunReferenceTargetKey.value = targetKey
    authoringRunReferenceNotice.value = ''
    return true
  }
  function removeAuthoringRunReference(id) {
    authoringRunReferenceSelections.value = removeAuthoringRunReferenceSelection(authoringRunReferenceSelections.value, id)
    authoringRunReferenceNotice.value = ''
  }
  function refreshAuthoringRunReference(id) {
    authoringRunReferenceCatalogEpoch.value += 1
    authoringRunReferenceSelections.value = refreshAuthoringRunReferenceSelection(
      authoringRunReferenceSelections.value,
      id,
      authoringRunReferenceCatalog.value
    )
    authoringRunReferenceNotice.value = tr('已确认使用来源的最新版本')
  }
  function clearAuthoringRunReferences() {
    authoringRunReferenceSelections.value = []
    authoringRunReferenceTargetKey.value = ''
    authoringRunReferenceQuery.value = ''
    authoringRunReferenceNotice.value = ''

  }
  const authoringTask = useAuthoringTask({
    replaceSelectionTaskIds: ['authoring.rewrite'],
    resolveTarget: (commandId, invocationTarget = null) => {
      if (!selectedBookId.value || (!selectedChapterId.value && !wt3ActiveDoc.value)) return null
      const selection = invocationTarget
        ? {
            start: Number(invocationTarget.markdownFrom ?? invocationTarget.caret ?? 0),
            end: Number(invocationTarget.markdownTo ?? invocationTarget.caret ?? 0),
            text: '',
            hasSelection: false,
            unitId: invocationTarget.unitId || null,
            unitRevision: Number(invocationTarget.unitRevision || 0),
            nodeId: invocationTarget.nodeId || null,
            nodeRevision: Number(invocationTarget.nodeRevision || 0)
          }
        : readLiveWritingSelectionSnapshot()
      const text = currentChapterDocumentText()
      // 冻结目标单元（worldbook scene closure Task 3）：请求发起时锁定插入位置。
      // 选区带有效单元 ID 时用之；否则显式回退文档最后一个单元（targetSource 记录来源）。
      const documentUnits = Array.isArray(writingDocument.value?.content) ? writingDocument.value.content : []
      const tailUnit = documentUnits.at(-1)
      const targetUnitId = invocationTarget?.unitId || selection.unitId || tailUnit?.attrs?.unitId || null
      const targetUnitRevision = selection.unitId
        ? Number(selection.unitRevision || 0)
        : Number(tailUnit?.attrs?.unitRevision || 0)
      return {
        document: {
          text: invocationTarget?.documentText ?? text,
          revision: invocationTarget?.documentRevision || currentDocumentRevision()
        },
        caret: Number.isFinite(invocationTarget?.caret)
          ? Number(invocationTarget.caret)
          : Number.isFinite(selection.end) ? selection.end : text.length,
        selection,
        targetUnitId,
        targetUnitRevision,
        targetNodeId: selection.nodeId || null,
        targetNodeRevision: Number(selection.nodeRevision || 0),
        targetSource: selection.unitId ? 'selection' : (tailUnit ? 'document-tail-fallback' : 'empty-document'),
        request: {
          context: buildWritingTaskContext({}, selection),
          invocationTarget,
          documentRole: wt3ActiveDoc.value ? 'exploration' : 'manuscript',
          question: AUTHORING_COMMAND_QUESTIONS[commandId] || AUTHORING_COMMAND_QUESTIONS['authoring.insert'],
          hasSelection: selection.hasSelection,
          selectedText: selection.text || ''
        }
      }
    },
    execute: async ({ taskId, request, signal, onDraftUpdate }) => {
      const runtime = getAuthoringRuntime()
      if (!getAuthoringFacade()) throw Object.assign(new Error(tr('请先选择章节')), { code: 'AGENT_NO_TARGET' })
      const intent = {
        instruction: request.question,
        hasSelection: Boolean(request.hasSelection),
        selectedText: String(request.selectedText || '').slice(0, 400),
        caret: request.caret ?? null,
        invocationTarget: request.invocationTarget || null
      }
      if (request.turn) {
        intent.turn = request.turn
      }
      if (request.authoringRunSession) {
        // F1-5 scene laboratory reuses the exact frozen C1 session that produced
        // the chosen direction; normal composer turns continue to prepare once.
        intent.authoringRunSession = request.authoringRunSession
      }
      const outcome = await runtime.execute({
        taskId,
        intent,
        signal,
        onDraftUpdate
      })
      if (outcome.status === 'stale') {
        const generatedAction = (outcome.result?.actions || [])
          .find((action) => action?.type === 'text-insert' || action?.type === 'text-patch')
        const dependencyIssues = outcome.result?.dependencyIssues?.length
          ? outcome.result.dependencyIssues
          : [{
              dependency: `document:${String(outcome.request?.target?.id || 'current')}`,
              reason: outcome.staleReason || 'revision-changed',
              expected: String(outcome.request?.target?.revision || ''),
              actual: currentDocumentRevision()
            }]
        const contextReceipt = attachDependencyIssuesToReceipt(
          outcome.result?.contextReceipt || null,
          dependencyIssues
        )
        throw Object.assign(new Error(tr('文档已更新，本次结果未写入；可重新执行该命令')), {
          code: 'AGENT_RESULT_STALE',
          adoptable: false,
          generatedText: String(generatedAction?.content || ''),
          contextManifest: outcome.result?.contextManifest || null,
          contextReceipt,
          contextCallReceipts: Array.isArray(outcome.result?.contextCallReceipts)
            ? outcome.result.contextCallReceipts
            : [],
          contextOutcome: {
            ...(outcome.result?.contextOutcome || {}),
            status: 'stale',
            dependencyIssues
          },
          dependencyIssues
        })
      }
      const actions = outcome.result?.actions || []
      const textAction = actions.find((action) => action.type === 'text-insert' || action.type === 'text-patch')
      if (textAction) {
        const payload = { text: String(textAction.content || '') }
        if (request.turn) {
          // 回合结果带请求来源：一次生成 = 一个带完整来源的 writingUnit。
          payload.originRefs = [buildAuthoringTurnOriginRef({
            requestId: `turn:${Date.now().toString(36)}:${Math.random().toString(36).slice(2, 8)}`,
            turnKind: request.turn.kind,
            taskId,
            documentRevision: String(request.target?.revision || '')
          })]
        }
        payload.contextManifest = outcome.result?.contextManifest || null
        payload.contextOutcome = outcome.result?.contextOutcome || null
        payload.contextReceipt = outcome.result?.contextReceipt || null
        payload.contextCallReceipts = Array.isArray(outcome.result?.contextCallReceipts)
          ? outcome.result.contextCallReceipts
          : []
        payload.authoringRunSession = outcome.result?.authoringRunSession || null
        payload.executionLedger = outcome.ledger || null
        payload.sceneDelta = outcome.result?.sceneDelta || null
        payload.outlineDelta = outcome.result?.outlineDelta || null
        payload.boundaryHints = Array.isArray(outcome.result?.boundaryHints) ? outcome.result.boundaryHints : []
        payload.boundaryHintSource = outcome.result?.boundaryHintSource || ''
        payload.selectedDirectionReceipt = outcome.result?.selectedDirectionReceipt || null
        return payload
      }
      if (outcome.result?.suggestions?.length) return {
        suggestions: outcome.result.suggestions,
        executionLedger: outcome.ledger || null,
        contextReceipt: outcome.result?.contextReceipt || null
      }
      if (outcome.result?.candidates?.length) return {
        candidates: outcome.result.candidates,
        executionLedger: outcome.ledger || null,
        contextReceipt: outcome.result?.contextReceipt || null
      }
      return { text: '', executionLedger: outcome.ledger || null, contextReceipt: outcome.result?.contextReceipt || null }
    },
    applyWritingUnit: ({ text, originRefs, afterUnitId, afterNodeId, expectedUnitRevision }) => {
      const editor = notebookEditorRef.value
      if (!editor || !notebookEditorActive.value) return { ok: false, reason: 'editor-inactive' }
      if (typeof editor.insertAsNewWritingUnit !== 'function') return { ok: false, reason: 'editor-unsupported' }
      const outcome = editor.insertAsNewWritingUnit({ text, originRefs, afterUnitId, afterNodeId, expectedUnitRevision })
      if (outcome?.ok) clearNotebookAtomicRedoHistory()
      return outcome
    },
    stageWritingUnit: ({
      text,
      originRefs,
      afterUnitId,
      afterNodeId,
      expectedUnitRevision,
      expectedNodeRevision,
      contextManifest,
      contextOutcome,
      contextReceipt,
      contextCallReceipts,
      authoringRunSession,
      sceneDelta,
      outlineDelta,
      boundaryHints = [],
      boundaryHintSource = '',
      selectedDirectionReceipt = null,
      operation = 'next-passage'
    }) => {
      cancelCopilot()
      const next = createWritingGhostCandidate({
        kind: operation === 'rewrite-unit' ? 'rewrite' : 'narrative',
        text,
        target: currentGhostTarget({
          unitId: afterUnitId,
          nodeId: afterNodeId,
          unitRevision: expectedUnitRevision,
          nodeRevision: expectedNodeRevision
        }),
        manifest: contextManifest || lastCompiledContextManifest.value,
        runOutcome: contextOutcome || { status: 'completed' },
        runSession: authoringRunSession,
        contextCallReceipts,
        originRefs,
        sceneDelta,
        outlineDelta
      })
      pendingWritingGhost.value = claimWritingGhostCandidate(pendingWritingGhost.value, next).pending
      if (!pendingWritingGhost.value) return false
      if (blockDraftText.value?.trim()) previousBlockDraftText.value = blockDraftText.value
      blockDraftOriginalText.value = String(text || '').trim()
      blockDraftText.value = blockDraftOriginalText.value
      blockComposer.failure = null
      blockComposer.staleResult = null
      blockPreview.value = Object.freeze({
        text, originRefs, afterUnitId, afterNodeId, expectedUnitRevision, expectedNodeRevision,
        operation: operation === 'rewrite-unit' ? 'rewrite-unit' : 'next-passage',
        candidateId: pendingWritingGhost.value.id,
        candidate: pendingWritingGhost.value,
        hasDerivedEffects: Boolean(
          pendingWritingGhost.value.sceneDelta
          || pendingWritingGhost.value.outlineDelta
          || collectAuthoringSceneRunIntentEffects(pendingWritingGhost.value.runSession, {
            receipts: [contextReceipt, ...pendingWritingGhost.value.contextCallReceipts].filter(Boolean)
          }).intentIds.length
        ),
        contextReceipt,
        contextCallReceipts: pendingWritingGhost.value.contextCallReceipts,
        boundaryHints: Object.freeze(boundaryHints.map((hint) => Object.freeze({ ...hint }))),
        boundaryHintSource,
        selectedDirectionReceipt
      })
      return true
    },
    applyPatchToEditor: (patch) => {
      const editor = notebookEditorRef.value
      if (!editor || !notebookEditorActive.value) return false
      clearNotebookAtomicRedoHistory()
      if (patch.from !== patch.to && typeof editor.replaceTextRange === 'function') {
        return Boolean(editor.replaceTextRange(patch.from, patch.to, patch.text, { origin: 'writing-agent' }))
      }
      if (typeof editor.insertPlainText === 'function') return Boolean(editor.insertPlainText(patch.text, { origin: 'writing-agent' }))
      return false
    },
    restoreFullText: (text) => {
      markdownContent.value = String(text ?? '')
      syncMarkdownToEditor()
    },
    persist: () => {
      return wt3ActiveDoc.value ? wt3PersistActiveDoc()?.ok === true : saveCurrentChapter()
    },
    getLiveRevision: () => currentDocumentRevision(),
    onResultAccepted: (result) => {
      lastCompiledContextManifest.value = result?.contextManifest || null
      lastContextReceipt.value = result?.contextReceipt || null
    },
    // 作用域真源：迟到结果与撤销回执只对发起时的书/章/构思文档有效。
    getScopeKey: () => `${selectedBookId.value}|${wt3ActiveDocId.value || ''}|${selectedChapterId.value || ''}`
  })
  const authoringTaskBusy = authoringTask.busy
  const authoringTaskNotice = authoringTask.notice
  onBeforeUnmount(() => {
    authoringTask.cancel()
    sceneLaboratoryWorkflow.cancelRequest()
  })
  function authoringRunReferenceScopeKey(target = {}) {
    return [target.projectId, target.documentRole, target.documentId, target.unitId, target.nodeId]
      .map((value) => String(value || ''))
      .join(':')
  }
  function collectWritingContext() {
    const selectedBook = books.value.find(b => b.id === selectedBookId.value)
    const currentChapter = selectedBook?.chapters?.find(c => c.id === selectedChapterId.value)
    const selection = getWritingSelectionSnapshot()
    const paragraph = getWritingParagraphSnapshot(selection.start)
    const contextWindow = extractWritingSuggestionWindow(markdownContent.value || '', selection.start, {
      upstream: 520,
      downstream: 240
    })
    return {
      bookId: selectedBookId.value,
      bookTitle: selectedBook?.title || '',
      chapterId: selectedChapterId.value,
      chapterTitle: currentChapterTitle.value || currentChapter?.title || '',
      wordCount: countWritingText(editorContent.value, currentBook.value?.manuscriptLanguage),
      selectedText: selection.text || selectedText.value || '',
      selectionStart: selection.start,
      selectionEnd: selection.end,
      selectionHasText: selection.hasSelection,
      paragraphRange: { start: paragraph.start, end: paragraph.end },
      paragraphText: paragraph.text,
      contextWindow,
      sourceRefs: sourceRefsToEvidenceRefs(currentChapter?.sourceRefs || []),
      editorMode: editorMode.value,
      totalBooks: books.value.length,
      totalChapters: selectedBook?.chapters?.length || 0
    }
  }
  function buildWritingTaskContext(task = {}, selectionOverride = null) {
    const selection = selectionOverride || getWritingSelectionSnapshot()
    const paragraph = getWritingParagraphSnapshot(selection.start)
    const contextWindow = extractWritingSuggestionWindow(markdownContent.value || '', selection.start, {
      upstream: 520,
      downstream: 240
    })
    return {
      ...collectWritingContext(),
      writingTask: {
        scope: task.scope || 'chapter',
        label: task.label || task.question || '',
        question: task.question || '',
        taskType: task.taskType || ''
      },
      selection,
      paragraph,
      projectWritingContext: readChapterWritingDirection(selectedBookId.value, boundWorldbook.value, wt3ActiveDoc.value ? '' : selectedChapterId.value, markdownContent.value, selection.end),
      contextWindow,
      chapterOutline: buildChapterOutlineContext(chapterOutlineItems.value),
      referenceAsset: buildCopilotAssetContext(readCurrentCopilotReference())
    }
  }
  function buildLiveContextDependencyRevisions() {
    const selectedBook = books.value.find((book) => book.id === selectedBookId.value)
    return {
      ...readProjectWritingContext(selectedBookId.value, boundWorldbook.value).dependencyRevisions,
      ...collectWritingContextDependencyRevisions({
        book: selectedBook,
        document: { ...writingDocument.value, chapterId: selectedChapterId.value || '' },
        sceneProjection: sceneProjection.value,
        outlineNodes: wt3OutlineNodes.value,
        outlineEdges: wt3OutlineEdges.value,
        worldbook: boundWorldbook.value,
        explorationDocuments: wt3ExplorationDocs.value,
        referenceAssets: selectedCopilotReferenceAssets()
      }),
      outline: fingerprintOutline(wt3OutlineNodes.value, wt3OutlineEdges.value)
    }
  }

  return {
    collectAuthoringDependencies, getAuthoringNarrativeRun, getAuthoringSceneLaboratoryRunner,
    lastCompiledContextManifest, lastContextReceipt, contextRunPinnedIds, contextRunExcludedIds,
    authoringRunReferenceTargetKey, authoringRunReferenceQuery, authoringRunReferenceNotice,
    authoringRunReferenceCatalog, reconciledAuthoringRunReferences, addAuthoringRunReference,
    removeAuthoringRunReference, refreshAuthoringRunReference, clearAuthoringRunReferences,
    authoringTask, authoringTaskBusy, authoringTaskNotice, authoringRunReferenceScopeKey,
    buildWritingTaskContext, buildLiveContextDependencyRevisions
  }
}
