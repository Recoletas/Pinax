import { tr } from '../i18n/index.js'
import { countWritingText } from '../../shared/writingTextMetrics.js'
import { ref, shallowRef, computed, watch, nextTick } from 'vue'
import { markdownToHtml } from '../services/writing/writingHtmlConversion.js'
import { buildWritingSelectionRanges } from '../services/writing/writingSelectionRanges.js'
import { readBookWritingDirection, readChapterWritingDirection } from '../services/agents/context/writingContextReaders.js'
import { getChapterMarkdown } from '../services/writing/writingDocumentSchema.js'
import { useAuthoringInspectorState } from './useAuthoringWorkspaceOwners.js'

export function useAuthoringDualPane({
  chapters, selectedChapterId, sceneDetailNotice, discardSceneCurationDraft, writingDocument,
  selectedBookId, wt3ActiveDoc, currentDocumentRevision, notebookEditorRef,
  currentChapterTitle, boundWorldbook, notebookSelection, markdownContent, activeWritingUnitId,
  cloneAuthoringRunValue, currentBook, getWritingSelectionSnapshot, writingCompositionActive,
  selectChapter, notebookEditorActive, wt3ActiveDocId, saveChapters, writingUiScale,
  wt3ExplorationDocs, wt3OutlineNodes, router, openProjectSettingsSurface, deleteChapter,
  editorContent, recordAutomaticHistoryAfterPersist, chapterCore, getIllustratorBrief,
  getSceneProjection, refreshChapterForSelection, notify, saveExplorationContent
}) {
  const dualPaneRef = ref(null)
  const dualNotebookSelection = ref(null)
  const dualCompositionActive = ref(false)
  const dualTarget = shallowRef({ kind: '', id: '' })
  const inspectorOutlineNodeId = ref('')
  const knowledgeAssistantInvocation = shallowRef(null)
  const {
    activeInspectorLabel,
    activeInspectorTool,
    activeWritingPane,
    clearInspectorReturnSurface,
    closeWritingInspector,
    freezeWritingSurfaceBeforeToolSelect,
    inspectorDetailState,
    inspectorDualColumn,
    inspectorOpen,
    inspectorPinned,
    inspectorReturnFocusRef,
    inspectorReturnSurface,
    inspectorTab,
    openInspectorTool,
    selectInspectorTool
  } = useAuthoringInspectorState({
    selectedChapterId,
    chapters,
    dualPaneRef,
    dualTarget,
    clearDualQuickWordDocument: () => { dualQuickWordDocument.value = null },
    sceneDetailNotice,
    captureWritingSurface: captureCurrentWritingSurface,
    captureAssistantInvocation: captureKnowledgeAssistantInvocation,
    setAssistantInvocation: (invocation) => { knowledgeAssistantInvocation.value = invocation },
    discardSceneDraft: () => discardSceneCurationDraft(),
    restoreWritingSurface: restoreWritingSurfaceAfterInspector
  })

  function activeMainSurfaceIdentity() {
    const sourceKind = wt3ActiveDoc.value ? 'exploration' : 'chapter'
    const sourceId = String(wt3ActiveDoc.value?.id || selectedChapterId.value || '')
    return {
      pane: 'main',
      projectId: String(selectedBookId.value || ''),
      sourceKind,
      sourceId,
      scopeKey: `${selectedBookId.value || ''}|main|${sourceKind}|${sourceId}`,
      documentRevision: String(currentDocumentRevision()),
      documentSchemaRevision: String(writingDocument.value?.revision ?? '')
    }
  }

  function captureMainWritingSurface() {
    if (!notebookEditorRef.value || !selectedBookId.value) return null
    const identity = activeMainSurfaceIdentity()
    if (!identity.sourceId) return null
    return Object.freeze({
      ...identity,
      selectionBookmark: notebookEditorRef.value.captureSelectionBookmark?.() || null,
      scroll: captureWritingScrollState(),
      editorFocused: notebookEditorRef.value.hasEditorFocus?.() === true
    })
  }

  function captureCurrentWritingSurface() {
    if (activeWritingPane.value === 'dual') {
      const dualSurface = dualPaneRef.value?.captureSurfaceState?.()
      if (dualSurface) return dualSurface
    }
    return captureMainWritingSurface()
  }

  function captureMainDocumentSource() {
    if (!writingDocument.value || !selectedBookId.value) return null
    const exploration = wt3ActiveDoc.value
    const documentRole = exploration ? 'exploration' : 'manuscript'
    const documentId = String(exploration?.id || selectedChapterId.value || '')
    if (!documentId) return null
    const selection = notebookEditorRef.value?.getSelectionSnapshot?.() || notebookSelection.value
    return Object.freeze({
      pane: 'main',
      projectId: String(selectedBookId.value),
      sourceKind: exploration ? 'exploration' : 'chapter',
      role: documentRole,
      documentRole,
      documentId,
      chapterId: exploration ? '' : String(selectedChapterId.value || ''),
      unitId: String(notebookSelection.value?.unitId || activeWritingUnitId.value || ''),
      selectionRanges: buildWritingSelectionRanges(writingDocument.value, selection),
      title: String(exploration?.title || currentChapterTitle.value || ''),
      document: cloneAuthoringRunValue(writingDocument.value),
      markdown: String(markdownContent.value || ''),
      documentRevision: currentDocumentRevision(),
      documentSchemaRevision: String(writingDocument.value?.revision ?? ''),
      sceneProjection: cloneAuthoringRunValue(getSceneProjection()),
      worldbookEntries: cloneAuthoringRunValue(boundWorldbook.value?.entries || [])
    })
  }

  function captureActiveDocumentSource() {
    if (activeWritingPane.value === 'dual') {
      return dualPaneRef.value?.captureSearchSource?.() || null
    }
    return captureMainDocumentSource()
  }

  function captureActiveReviewSource(pane = activeWritingPane.value) {
    const source = pane === 'dual' ? dualPaneRef.value?.captureReviewSource?.() : captureMainDocumentSource()
    if (!source) return null
    const selected = source.chapterId === selectedChapterId.value ? getWritingSelectionSnapshot().end : 0
    const chapterIndex = chapters.value.findIndex(chapter => chapter.id === source.chapterId)
    const previousChapterTexts = chapters.value.slice(Math.max(0, chapterIndex - 3), Math.max(0, chapterIndex)).map(chapter => getChapterMarkdown(chapter))
    return { ...source, previousChapterTexts, forbiddenWords: readBookWritingDirection(currentBook.value)?.styleProfile?.forbiddenWords, projectWritingContext: readChapterWritingDirection(source.projectId, boundWorldbook.value, source.chapterId, source.markdown, selected) }
  }

  function captureMainKnowledgeAssistantInvocation() {
    const projectId = String(selectedBookId.value || '')
    const role = wt3ActiveDoc.value ? 'exploration' : 'manuscript'
    const documentId = String(wt3ActiveDoc.value?.id || selectedChapterId.value || '')
    const chapterId = role === 'manuscript' ? String(selectedChapterId.value || '') : ''
    if (!projectId || !documentId || (role === 'manuscript' && !chapterId)) return null
    const selection = notebookSelection.value || {}
    const unitId = String(selection.unitId || activeWritingUnitId.value || '')
    const unit = (writingDocument.value?.content || []).find((item) => String(item?.attrs?.unitId || '') === unitId)
    const selectedNodeId = String(selection.nodeId || '')
    const node = (unit?.content || []).find((item) => String(item?.attrs?.nodeId || '') === selectedNodeId)
    const target = role === 'manuscript'
      ? Object.freeze({
          projectId,
          documentId,
          chapterId,
          ...(unit ? { unitId: String(unit.attrs.unitId) } : {}),
          ...(node ? { nodeId: String(node.attrs.nodeId) } : {})
        })
      : null
    return Object.freeze({
      pane: 'main',
      projectId,
      role,
      documentId,
      chapterId,
      target,
      sceneProjection: cloneAuthoringRunValue(getSceneProjection()),
      liveSource: Object.freeze({
        projectId,
        role,
        documentRole: role,
        documentId,
        chapterId,
        title: String(wt3ActiveDoc.value?.title || currentChapterTitle.value || ''),
        documentRevision: currentDocumentRevision(),
        documentSchemaRevision: String(writingDocument.value?.revision ?? ''),
        document: cloneAuthoringRunValue(writingDocument.value)
      })
    })
  }

  function captureKnowledgeAssistantInvocation() {
    if (activeWritingPane.value !== 'dual') return captureMainKnowledgeAssistantInvocation()
    const source = dualPaneRef.value?.getActiveSource?.() || null
    const liveSource = dualPaneRef.value?.captureKnowledgeSource?.() || null
    if (!liveSource) {
      // 大纲/设定等只读副窗没有落笔 target；助手按项目范围查询，绝不借用
      // 被遮在后面的主栏章节作为“当前写作位置”。
      return Object.freeze({
        pane: 'dual-reference',
        projectId: String(selectedBookId.value || ''),
        role: '',
        documentId: String(source?.id || ''),
        chapterId: '',
        target: null,
        sceneProjection: null,
        liveSource: null
      })
    }
    const role = liveSource.documentRole === 'exploration' ? 'exploration' : 'manuscript'
    const target = role === 'manuscript'
      ? Object.freeze({
          projectId: String(liveSource.projectId || ''),
          documentId: String(liveSource.documentId || ''),
          chapterId: String(liveSource.chapterId || ''),
          ...(liveSource.unitId ? { unitId: String(liveSource.unitId) } : {}),
          ...(liveSource.nodeId ? { nodeId: String(liveSource.nodeId) } : {})
        })
      : null
    return Object.freeze({
      pane: 'dual',
      projectId: String(liveSource.projectId || ''),
      role,
      documentId: String(liveSource.documentId || ''),
      chapterId: String(liveSource.chapterId || ''),
      target,
      sceneProjection: cloneAuthoringRunValue(liveSource.sceneProjection),
      liveSource
    })
  }

  function writingUnitVisualText(unit) {
    return (unit?.content || []).map((node) => {
      if (node?.type === 'mediaReference') return String(node?.attrs?.alt || '')
      const readNode = (value) => {
        if (typeof value?.text === 'string') return value.text
        return (value?.content || []).map(readNode).join('')
      }
      return readNode(node)
    }).filter(Boolean).join('\n\n').trim()
  }

  function captureMainIllustratorSource() {
    if (!notebookEditorRef.value || writingCompositionActive.value) return null
    const projectId = String(selectedBookId.value || '')
    const role = wt3ActiveDoc.value ? 'exploration' : 'manuscript'
    const documentId = String(wt3ActiveDoc.value?.id || selectedChapterId.value || '')
    const chapterId = role === 'manuscript' ? String(selectedChapterId.value || '') : ''
    const selection = notebookEditorRef.value.getSelectionSnapshot?.() || notebookSelection.value
    const unitId = String(selection?.unitId || activeWritingUnitId.value || '')
    const unit = (writingDocument.value?.content || []).find((item) => String(item?.attrs?.unitId || '') === unitId)
    const nodeId = String(selection?.nodeId || unit?.content?.[0]?.attrs?.nodeId || '')
    const node = (unit?.content || []).find((item) => String(item?.attrs?.nodeId || '') === nodeId)
    if (!projectId || !documentId || !unit || !node || !selection) return null
    return Object.freeze({
      pane: 'main',
      projectId,
      role,
      documentRole: role,
      documentId,
      chapterId,
      title: String(wt3ActiveDoc.value?.title || currentChapterTitle.value || ''),
      documentRevision: currentDocumentRevision(),
      documentSchemaRevision: String(writingDocument.value?.revision ?? ''),
      unitId,
      unitRevision: String(unit?.attrs?.unitRevision ?? ''),
      nodeId,
      nodeRevision: String(node?.attrs?.nodeRevision ?? ''),
      selection: cloneAuthoringRunValue(selection),
      writingUnit: cloneAuthoringRunValue(unit),
      writingUnitText: writingUnitVisualText(unit),
      document: cloneAuthoringRunValue(writingDocument.value),
      sceneProjection: role === 'manuscript' ? cloneAuthoringRunValue(getSceneProjection()) : null,
      worldbook: cloneAuthoringRunValue(boundWorldbook.value)
    })
  }

  function captureCurrentIllustratorSource() {
    if (activeWritingPane.value !== 'dual') return captureMainIllustratorSource()
    const source = dualPaneRef.value?.captureVisualSource?.()
    if (!source) return null
    return Object.freeze({
      ...source,
      pane: 'dual',
      worldbook: cloneAuthoringRunValue(boundWorldbook.value)
    })
  }

  function captureLiveIllustratorSource() {
    const expectedPane = getIllustratorBrief()?.pane
    if (!expectedPane) return null
    if (String(activeWritingPane.value || '') !== String(expectedPane || '')) {
      return captureCurrentIllustratorSource()
    }
    return expectedPane === 'dual'
      ? (() => {
          const source = dualPaneRef.value?.captureVisualSource?.()
          return source ? { ...source, pane: 'dual', worldbook: cloneAuthoringRunValue(boundWorldbook.value) } : null
        })()
      : captureMainIllustratorSource()
  }

  function mainWritingSurfaceMatches(snapshot = {}) {
    const live = activeMainSurfaceIdentity()
    return Boolean(
      snapshot?.pane === 'main'
      && snapshot.scopeKey === live.scopeKey
      && snapshot.projectId === live.projectId
      && snapshot.sourceKind === live.sourceKind
      && snapshot.sourceId === live.sourceId
      && snapshot.documentRevision === live.documentRevision
      && String(snapshot.documentSchemaRevision ?? '') === live.documentSchemaRevision
    )
  }

  function restoreMainWritingSurface(snapshot) {
    if (!snapshot || !mainWritingSurfaceMatches(snapshot) || !notebookEditorRef.value) return false
    const restored = snapshot.selectionBookmark
      ? notebookEditorRef.value.restoreSelectionBookmark?.(snapshot.selectionBookmark, { scrollIntoView: false }) === true
      : true
    if (!restored) return false
    restoreWritingScrollState(snapshot.scroll)
    if (!snapshot.selectionBookmark) notebookEditorRef.value.focus?.({ scrollIntoView: false })
    return true
  }

  function waitForWritingPaint() {
    return new Promise((resolve) => {
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => resolve())
      else setTimeout(resolve, 0)
    })
  }

  async function restoreMainWritingSurfaceWhenReady(snapshot, { attempts = 6, previousEditor = null } = {}) {
    const retryCount = Math.max(1, Number(attempts) || 1)
    for (let attempt = 0; attempt < retryCount; attempt += 1) {
      await nextTick()
      if (previousEditor && notebookEditorRef.value === previousEditor) {
        await waitForWritingPaint()
        continue
      }
      const editorInstance = notebookEditorRef.value
      if (restoreMainWritingSurface(snapshot)) {
        // selectedChapterId 会先于 keyed Notebook remount 更新。至少跨两次 paint
        // 复验 ref 与焦点，避免把即将卸载的旧章实例误判为恢复成功。
        await waitForWritingPaint()
        await waitForWritingPaint()
        if (
          notebookEditorRef.value === editorInstance
          && mainWritingSurfaceMatches(snapshot)
          && notebookEditorRef.value?.hasEditorFocus?.() === true
        ) return true
      }
      await waitForWritingPaint()
    }
    return false
  }

  function dualSurfaceTargetMatches(snapshot = {}) {
    if (snapshot?.pane !== 'dual' || String(snapshot.projectId || '') !== String(selectedBookId.value || '')) return false
    return snapshot.sourceKind === dualTarget.value.kind && String(snapshot.sourceId) === dualTarget.value.id
  }

  function restoreWritingSurfaceAfterInspector(snapshot) {
    if (!snapshot) return false
    if (snapshot.pane === 'dual') {
      if (!dualSurfaceTargetMatches(snapshot)) {
        clearInspectorReturnSurface()
        return false
      }
      const previous = snapshot.previous || null
      activeInspectorTool.value = 'dual'
      inspectorOpen.value = true
      inspectorPinned.value = true
      activeWritingPane.value = 'dual'
      inspectorReturnSurface.value = previous
      nextTick(async () => {
        const restored = await dualPaneRef.value?.restoreSurfaceState?.(snapshot)
        if (restored) return
        // 来源或 revision 在工具打开期间变化：保持 fail-closed，不继续回退到
        // 更早的主窗 bookmark，也不留下一个看似恢复成功的空副窗。
        inspectorOpen.value = false
        activeWritingPane.value = 'main'
        dualQuickWordDocument.value = null
        clearInspectorReturnSurface()
      })
      return true
    }
    clearInspectorReturnSurface()
    nextTick(() => restoreMainWritingSurface(snapshot))
    return true
  }

  function activateMainPane() {
    activeWritingPane.value = 'main'
    nextTick(refreshNotebookCommandAvailability)
  }

  function activateDualPane() {
    activeWritingPane.value = 'dual'
  }

  function handleDualCommandAvailability(availability = {}) {
    dualNotebookCommandAvailability.value = {
      ...emptyNotebookCommandAvailability,
      ...availability
    }
  }

  function handleDualSourceChange({ kind, id }) {
    dualTarget.value = { kind, id: String(id || '') }
  }

  function swapDualChapter({ chapterId = '' } = {}) {
    const nextMainId = String(chapterId || '')
    const previousMainId = String(selectedChapterId.value || '')
    if (!nextMainId || !previousMainId || nextMainId === previousMainId) return false
    if (!selectChapter(nextMainId)) return false
    handleDualSourceChange({ kind: 'chapter', id: previousMainId })
    activeWritingPane.value = 'main'
    return true
  }
  watch(selectedBookId, (nextBookId, previousBookId) => {
    if (!previousBookId || String(nextBookId) === String(previousBookId)) return
    clearInspectorReturnSurface()
    if (activeInspectorTool.value === 'dual') inspectorOpen.value = false
    dualTarget.value = { kind: '', id: '' }
  })
  const emptyNotebookCommandAvailability = Object.freeze({
    undo: false,
    redo: false,
    cut: false,
    copy: false,
    paste: false,
    deleteSelection: false,
    selectAll: false,
    splitUnit: false,
    mergePreviousUnit: false,
    moveUnitUp: false,
    moveUnitDown: false,
    bold: false,
    italic: false
  })
  const notebookCommandAvailability = ref({ ...emptyNotebookCommandAvailability })
  const dualNotebookCommandAvailability = ref({ ...emptyNotebookCommandAvailability, editable: false })
  const activeNotebookCommandAvailability = computed(() => (
    activeWritingPane.value === 'dual'
      ? dualNotebookCommandAvailability.value
      : { ...notebookCommandAvailability.value, editable: notebookEditorActive.value }
  ))

  function dualSharesMainDocument() {
    const source = dualPaneRef.value?.getActiveSource?.()
    if (!source?.editable) return false
    if (source.kind === 'chapter') return String(source.id || '') === String(selectedChapterId.value || '') && !wt3ActiveDocId.value
    if (source.kind === 'exploration') return String(source.id || '') === String(wt3ActiveDocId.value || '')
    return false
  }
  const dragIndex = ref(-1)
  const dropTargetIndex = ref(-1)
  const chapterShelfQuery = ref('')
  const visibleChapterEntries = computed(() => {
    const query = chapterShelfQuery.value.trim().toLocaleLowerCase()
    return chapters.value
      .map((chapter, index) => ({ chapter, index }))
      .filter(({ chapter, index }) => !query || `${index + 1} ${chapter.title || ''}`.toLocaleLowerCase().includes(query))
      .map(entry => ({ ...entry, wordCount: countWritingText(getChapterMarkdown(entry.chapter), currentBook.value?.manuscriptLanguage) }))
  })

  function reorderChapter(fromIdx, toIdx) {
    if (fromIdx < 0 || toIdx < 0 || fromIdx >= chapters.value.length || toIdx >= chapters.value.length) return
    const previous = chapters.value
    const list = [...previous]
    const [moved] = list.splice(fromIdx, 1)
    list.splice(toIdx, 0, moved)
    chapters.value = list
    if (!saveChapters()) {
      chapters.value = previous
      notify(tr('章节排序保存失败，已恢复原顺序'))
    }
  }

  function onChapterDragStart(e, idx, bookId = null) {
    // 只有当前书的章节参与拖拽排序；展开的其他书章节为静态列表。
    if (bookId && bookId !== selectedBookId.value) return
    dragIndex.value = idx
    e.dataTransfer.effectAllowed = 'move'
  }

  function onChapterDragOver(e, idx, bookId = null) {
    if (bookId && bookId !== selectedBookId.value) return
    dropTargetIndex.value = idx
  }

  function onChapterDragLeave(_idx) {
    dropTargetIndex.value = -1
  }

  function onChapterDrop(e, idx, bookId = null) {
    dropTargetIndex.value = -1
    if (bookId && bookId !== selectedBookId.value) return
    if (dragIndex.value < 0 || dragIndex.value === idx) return
    reorderChapter(dragIndex.value, idx)
  }

  function onChapterDragEnd() {
    dragIndex.value = -1
    dropTargetIndex.value = -1
  }
  const dualQuickWordDocument = shallowRef(null)
  // 一律 prevent 默认并使用自研菜单；动作只接真实存在的能力。──
  const shelfContextMenu = ref({ show: false, x: 0, y: 0, kind: '', chapterId: '', index: -1, title: '' })

  function openShelfContextMenu(event, kind, entry = null) {
    closeShelfContextMenu()
    shelfContextMenu.value = {
      show: true,
      x: event.clientX,
      y: event.clientY,
      kind,
      chapterId: String(entry?.chapter?.id || ''),
      index: Number(entry?.index ?? -1),
      title: String(entry?.chapter?.title || '')
    }
    nextTick(clampShelfContextMenu)
  }

  function clampShelfContextMenu() {
    const el = document.querySelector('.shelf-context-menu')
    if (!el) return
    const scale = writingUiScale()
    const rect = el.getBoundingClientRect()
    const x = Math.max(8, Math.min(shelfContextMenu.value.x, window.innerWidth - rect.width / scale - 8))
    const y = Math.max(8, Math.min(shelfContextMenu.value.y, window.innerHeight - rect.height / scale - 8))
    shelfContextMenu.value.x = Math.round(x / scale)
    shelfContextMenu.value.y = Math.round(y / scale)
  }

  function closeShelfContextMenu() {
    shelfContextMenu.value.show = false
  }

  function shelfMenuAction(action) {
    const { chapterId } = shelfContextMenu.value
    closeShelfContextMenu()
    action(chapterId)
  }

  function openDualSource(kind, id, items) {
    const target = items.find(item => String(item.id) === String(id))
    if (!target || !openInspectorTool('dual', { pinned: true })) return false
    handleDualSourceChange({ kind, id: target.id })
    return true
  }
  const openChapterInDual = id => openDualSource('chapter', id, chapters.value)
  const openExplorationInDual = id => openDualSource('exploration', id, wt3ExplorationDocs.value)
  const openOutlineInDual = id => openDualSource('outline', id, wt3OutlineNodes.value)

  function openOutlineFromDual(nodeId) {
    inspectorOutlineNodeId.value = ''
    selectInspectorTool('outline')
    nextTick(() => { inspectorOutlineNodeId.value = String(nodeId || '') })
  }

  function openWorldbookFromDual(entryId) {
    // L4：项目上下文出程——同一书绑定的同一条目；无书时保留全局世界书访问。
    if (openProjectSettingsSurface('entries', { entryId: String(entryId || '') })) return
    router.push({ name: 'settings-worldbook-advanced', query: { entryId: String(entryId || '') } })
  }

  async function renameChapterFromShelf(chapterId) {
    if (selectedChapterId.value !== chapterId) selectChapter(chapterId)
    await nextTick()
    const input = document.querySelector('.wall__dossier-title')
    input?.focus()
    input?.select?.()
  }

  function deleteChapterFromShelf(chapterId) {
    const chapter = chapters.value.find((item) => String(item.id) === String(chapterId))
    const label = chapter?.title ? `「${chapter.title}」` : tr('这一章')
    if (typeof window !== 'undefined' && !window.confirm(tr('确定删除{value0}？其快照与历史会一并删除。', { value0: label }))) return
    deleteChapter(chapterId)
  }

  function readDualProjectChapter(chapterId) {
    if (String(chapterId) === String(selectedChapterId.value)) return chapters.value.find(chapter => String(chapter.id) === String(chapterId))
    return refreshChapterForSelection(selectedBookId.value, chapterId)
  }

  function saveDualChapter({ chapterId = '', title = '', markdown = '', document = null, wordCount: nextWordCount = 0, automaticHistory = true } = {}) {
    const chapter = chapters.value.find((item) => String(item?.id) === String(chapterId))
    if (!chapter || !document) return false
    const previous = {
      revision: chapter.revision,
      title: chapter.title,
      content: chapter.content,
      contentFormat: chapter.contentFormat,
      editorDocument: chapter.editorDocument,
      editorDocumentSchemaVersion: chapter.editorDocumentSchemaVersion,
      wordCount: chapter.wordCount,
      updatedAt: chapter.updatedAt
    }
    const expectedRevision = chapterCore.revisionOf(chapter)
    chapter.revision = expectedRevision
    const clonedDocument = JSON.parse(JSON.stringify(document))
    chapter.title = String(title || chapter.title || '')
    chapter.content = String(markdown || '')
    chapter.contentFormat = 'md'
    chapter.editorDocument = clonedDocument
    chapter.editorDocumentSchemaVersion = Number(clonedDocument.schemaVersion || 3)
    chapter.wordCount = Number(nextWordCount || 0)
    chapter.updatedAt = new Date().toISOString()
    if (!chapterCore.saveChapter({
      bookId: selectedBookId.value,
      chapter,
      expectedRevision
    })) {
      Object.assign(chapter, previous)
      return false
    }
    if (automaticHistory) recordAutomaticHistoryAfterPersist({
      chapterId: chapter.id,
      chapterTitle: chapter.title,
      previousDocument: previous.editorDocument,
      previousMarkdown: previous.content,
      persistedDocument: clonedDocument,
      persistedMarkdown: chapter.content,
      annotations: chapter.annotations || []
    })
    // 作家助手桌面双栏允许同一章在两个位置同时打开。Pinax 仍只保留
    // 一个 document handle：副栏编辑时把共享文档投影回主栏，而不是让
    // 两个编辑器各自持久化一份互相覆盖的正文。
    if (!wt3ActiveDoc.value && String(selectedChapterId.value) === String(chapterId)) {
      currentChapterTitle.value = chapter.title
      markdownContent.value = chapter.content
      writingDocument.value = clonedDocument
      editorContent.value = markdownToHtml(chapter.content)
    }
    return true
  }

  function captureWritingScrollState() {
    const scrollElement = notebookEditorRef.value?.getScrollElement?.()
    return {
      top: scrollElement?.scrollTop || 0,
      left: scrollElement?.scrollLeft || 0
    }
  }

  function restoreWritingScrollState(snapshot) {
    if (!snapshot) return
    nextTick(() => requestAnimationFrame(() => {
      const scrollElement = notebookEditorRef.value?.getScrollElement?.()
      if (scrollElement) {
        scrollElement.scrollTop = snapshot.top
        scrollElement.scrollLeft = snapshot.left
      }
    }))
  }

  function clipboardReadAvailable() {
    return Boolean(globalThis.pinaxDesktop?.pasteIntoEditor || navigator.clipboard?.readText)
  }

  function refreshNotebookCommandAvailability() {
    const resolved = notebookEditorRef.value?.getCommandAvailability?.() || {}
    notebookCommandAvailability.value = {
      ...emptyNotebookCommandAvailability,
      ...resolved,
      paste: resolved.paste !== false && clipboardReadAvailable()
    }
    return notebookCommandAvailability.value
  }

  function saveDualExploration({ documentId, title, markdown = '', document }) {
    if (!document || !saveExplorationContent(documentId, title, markdown)) return false
    if (String(wt3ActiveDocId.value) === String(documentId)) {
      markdownContent.value = markdown
      writingDocument.value = JSON.parse(JSON.stringify(document))
      editorContent.value = markdownToHtml(markdown)
    }
    return true
  }

  return {
    dualPaneRef, dualNotebookSelection, dualCompositionActive, inspectorOutlineNodeId,
    knowledgeAssistantInvocation, activeInspectorLabel, activeInspectorTool, activeWritingPane,
    clearInspectorReturnSurface, closeWritingInspector, freezeWritingSurfaceBeforeToolSelect,
    inspectorDetailState, inspectorDualColumn, inspectorOpen, inspectorPinned,
    inspectorReturnFocusRef, inspectorTab, openInspectorTool, selectInspectorTool,
    captureCurrentWritingSurface, captureMainDocumentSource, captureActiveDocumentSource,
    captureActiveReviewSource, captureMainKnowledgeAssistantInvocation,
    captureCurrentIllustratorSource, captureLiveIllustratorSource, restoreMainWritingSurface,
    waitForWritingPaint, restoreMainWritingSurfaceWhenReady, dualSurfaceTargetMatches,
    activateMainPane, activateDualPane, handleDualCommandAvailability, handleDualSourceChange,
    swapDualChapter, emptyNotebookCommandAvailability, activeNotebookCommandAvailability,
    dualSharesMainDocument, dragIndex, dropTargetIndex, chapterShelfQuery, visibleChapterEntries,
    onChapterDragStart, onChapterDragOver, onChapterDragLeave, onChapterDrop, onChapterDragEnd,
    dualQuickWordDocument, shelfContextMenu, openShelfContextMenu, closeShelfContextMenu,
    shelfMenuAction, openChapterInDual, openExplorationInDual, openOutlineInDual,
    openOutlineFromDual, openWorldbookFromDual, renameChapterFromShelf, deleteChapterFromShelf,
    readDualProjectChapter, saveDualChapter, captureWritingScrollState,
    restoreWritingScrollState, refreshNotebookCommandAvailability, dualTarget,
    saveDualExploration
  }
}
