import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { tr } from '../i18n/index.js'
import {
  confirmMemoryCandidate,
  listMemoryCandidates,
  mergeMemoryCandidateConflicts,
  rejectMemoryCandidate,
  replaceMemoryCandidateConflicts,
  updateMemoryCandidate
} from '../services/memory/memoryCandidates'
import { listExplorationDocuments } from '../services/writing/authoringDocumentRepository.js'

export function parseMemorySourceRef(value) {
  if (typeof value !== 'string') return { type: '', id: '' }
  const separator = value.indexOf(':')
  return separator > 0
    ? { type: value.slice(0, separator), id: value.slice(separator + 1) }
    : { type: '', id: '' }
}

export function canJumpToMemorySource(value) {
  return ['chapter', 'unit', 'exploration'].includes(parseMemorySourceRef(value).type)
}

export function useAuthoringMemoryReview({
  router,
  gameStore,
  books,
  selectedBookId,
  selectedChapterId,
  boundWorldbook,
  writingDocument,
  notebookEditorRef,
  notebookSelection,
  selectionActionsVisible,
  activeWritingPane,
  inspectorOpen,
  activeInspectorTool,
  inspectorOutlineNodeId,
  wt3OutlineNodes,
  directoryHost,
  authoringTask,
  knowledgeAssistant,
  activeDocumentSourceRef,
  currentDocumentRevision,
  findChapterAcrossBooks,
  openBook,
  openBookAtChapter,
  selectChapter,
  openExplorationDoc,
  openProjectSettingsSurface,
  openWorldbookMentionDetail,
  selectInspectorTool,
  clearInspectorReturnSurface,
  closeWritingInspector,
  clearAdoptionImpact,
  onBookChanged
}) {
  const authoringMemoryNotice = ref(null)
  const memoryReviewOpen = ref(false)
  const authoringMemoryCandidates = ref([])
  let memoryNoticeTimer = null

  function showMemoryNotice(text, count = 0, reviewable = false) {
    authoringMemoryNotice.value = { text, count, reviewable }
    if (memoryNoticeTimer) clearTimeout(memoryNoticeTimer)
    memoryNoticeTimer = setTimeout(() => {
      authoringMemoryNotice.value = null
      memoryNoticeTimer = null
    }, 4000)
  }

  function refreshAuthoringMemoryCandidates() {
    const currentProjectId = String(selectedBookId.value || '')
    const belongsToCurrentProject = (item) => (
      item.scope === 'project' && String(item.scopeId || '') === currentProjectId
    )
    const pending = (listMemoryCandidates({ status: 'pending' }) || []).filter(belongsToCurrentProject)
    const staleSources = listMemoryCandidates({ status: 'stale' }).filter((item) => (
      belongsToCurrentProject(item)
      && (
        item.metadata?.staleReason === 'source-revision-changed'
        && !item.metadata?.supersededBy
      )
    ))
    const exceptions = [...pending, ...staleSources]
    // 默认只显示异常：冲突、来源失效、身份歧义。
    authoringMemoryCandidates.value = exceptions.filter((item) => (
      item.status === 'stale'
      || (Array.isArray(item.conflictsWith) && item.conflictsWith.length)
      || item.metadata?.staleReason
      || item.metadata?.migrationWarning === 'identity-ambiguity'
    ))
  }

  async function rememberSelectionFromMenu() {
    selectionActionsVisible.value = false
    const selectionText = window.getSelection?.()?.toString?.() || ''
    if (!selectionText.trim()) return
    try {
      const documentSourceRef = activeDocumentSourceRef()
      const unitSourceRef = notebookSelection.value?.unitId
        ? `unit:${notebookSelection.value.unitId}`
        : ''
      const result = await gameStore.rememberAuthoringSelection({
        content: selectionText,
        // 与召回同口径：显式记住挂在当前书，而不是 active worldbook。
        projectId: selectedBookId.value || '',
        sourceRefs: [documentSourceRef, unitSourceRef].filter(Boolean),
        sourceRevision: currentDocumentRevision()
      })
      showMemoryNotice(result?.candidate ? tr('已加入待确认事实') : tr('没有可提取的事实'), 0)
      refreshAuthoringMemoryCandidates()
    } catch {
      showMemoryNotice(tr('记忆保存失败，请重试'))
    }
  }

  async function confirmAuthoringMemoryCandidate(candidateId) {
    // 确认 = 显式升级为 accepted 权威；缺来源 revision 的 derived 记录会被拒绝。
    const confirmed = confirmMemoryCandidate(candidateId)
    if (!confirmed) {
      showMemoryNotice(tr('该候选缺少来源引用或来源版本，无法确认为记忆'))
    }
    refreshAuthoringMemoryCandidates()
    if (!authoringMemoryCandidates.value.length) memoryReviewOpen.value = false
  }

  async function rejectAuthoringMemoryCandidate(candidateId) {
    rejectMemoryCandidate(candidateId)
    refreshAuthoringMemoryCandidates()
    if (!authoringMemoryCandidates.value.length) memoryReviewOpen.value = false
  }

  function pinAuthoringMemoryCandidate(candidateId) {
    updateMemoryCandidate(candidateId, { importanceOverride: 1 })
  }

  function demoteAuthoringMemoryCandidate(candidateId) {
    updateMemoryCandidate(candidateId, { importanceOverride: 0.25 })
  }

  // append-only 替换：新 revision 带 supersedes[]，旧条目统一 stale。
  function supersedeAuthoringMemoryCandidate(candidateId) {
    const result = replaceMemoryCandidateConflicts(candidateId)
    if (!result?.success) {
      showMemoryNotice(tr('没有可替换的冲突记忆'))
    }
    refreshAuthoringMemoryCandidates()
    if (!authoringMemoryCandidates.value.length) memoryReviewOpen.value = false
    return result
  }

  // append-only 合并：合并内容成为新 revision，旧条目统一 stale。
  function mergeAuthoringMemoryCandidate(candidateId) {
    const result = mergeMemoryCandidateConflicts(candidateId)
    if (!result?.success) {
      showMemoryNotice(result?.reason === 'no-conflicts' ? tr('没有可合并的冲突记忆') : tr('合并失败'))
    }
    refreshAuthoringMemoryCandidates()
    if (!authoringMemoryCandidates.value.length) memoryReviewOpen.value = false
    return result
  }

  function findMemoryUnitLocation(unitId) {
    const currentUnit = (writingDocument.value?.content || []).find((unit) => (
      String(unit?.attrs?.unitId || '') === String(unitId || '')
    ))
    if (currentUnit && selectedChapterId.value) {
      return { bookId: selectedBookId.value, chapterId: selectedChapterId.value, unitId }
    }
    for (const book of books.value) {
      for (const chapter of book.chapters || []) {
        if ((chapter.editorDocument?.content || []).some((unit) => (
          String(unit?.attrs?.unitId || '') === String(unitId || '')
        ))) return { bookId: book.id, chapterId: chapter.id, unitId }
      }
    }
    return null
  }

  function openMemoryChapterSource(chapterId) {
    const found = findChapterAcrossBooks(chapterId)
    if (!found) return false
    if (String(found.book.id) !== String(selectedBookId.value)) {
      return openBookAtChapter(found.book.id, chapterId)
    }
    if (String(selectedChapterId.value) !== String(chapterId)) return selectChapter(chapterId)
    nextTick(() => notebookEditorRef.value?.focus?.())
    return true
  }

  function jumpToMemorySource(item) {
    const refs = (item?.sourceRefs || []).map(parseMemorySourceRef)
    const source = ['unit', 'exploration', 'chapter']
      .map((type) => refs.find((ref) => ref.type === type && ref.id))
      .find(Boolean)
    if (!source) return false
    memoryReviewOpen.value = false
    if (source.type === 'chapter') return openMemoryChapterSource(source.id)
    if (source.type === 'exploration') {
      const owner = books.value.find((book) => listExplorationDocuments(book.id)
        .some((document) => String(document.id) === String(source.id)))
      if (!owner) return false
      if (String(owner.id) !== String(selectedBookId.value) && !openBook(owner.id)) return false
      return Boolean(openExplorationDoc(source.id))
    }
    const location = findMemoryUnitLocation(source.id)
    if (!location || !openMemoryChapterSource(location.chapterId)) return false
    nextTick(() => nextTick(() => notebookEditorRef.value?.focusWritingUnit?.(location.unitId)))
    return true
  }

  function navigateAuthoringKnowledgeEvidence(evidence) {
    const locator = evidence?.locator
    if (!locator) return false
    if (locator.kind === 'manuscript' && locator.contentHash && locator.matchText) {
      activeWritingPane.value = 'main'
      return directoryHost.openAt({
        type: 'chapter',
        bookId: evidence.projectId,
        id: locator.chapterId,
        contentHash: locator.contentHash,
        matchText: locator.matchText,
        start: locator.start,
        end: locator.end
      }, 'main')
    }
    if (locator.kind === 'manuscript' || locator.kind === 'scene') {
      activeWritingPane.value = 'main'
      const chapterId = String(locator.chapterId || '')
      if (!chapterId || (chapterId !== String(selectedChapterId.value || '') && !selectChapter(chapterId))) {
        authoringTask.notify(tr('原文章节已删除或暂时无法打开'))
        return false
      }
      nextTick(() => nextTick(() => {
        if (locator.nodeId && Number.isFinite(Number(locator.start))) {
          notebookEditorRef.value?.selectNodeRange?.(
            locator.nodeId,
            Number(locator.start) || 0,
            locator.nodeId,
            Number(locator.end) || Number(locator.start) || 0
          )
        } else if (locator.nodeId) notebookEditorRef.value?.focusNode?.(locator.nodeId)
        else if (locator.unitId) notebookEditorRef.value?.focusWritingUnit?.(locator.unitId)
      }))
      return true
    }
    if (locator.kind === 'source-document') {
      const source = boundWorldbook.value?.sourceDocuments?.find(document => String(document.id) === locator.documentId)
      if (!source || String(boundWorldbook.value?.id) !== locator.worldbookId || (locator.contentHash && locator.contentHash !== source.contentHash)) {
        authoringTask.notify(tr('资料已变化，请重新检索。'))
        return false
      }
      void openProjectSettingsSurface('sources', {
        extraQuery: {
          sourceId: locator.documentId,
          contentHash: locator.contentHash,
          chunkId: locator.chunkId,
          start: locator.start,
          end: locator.end
        }
      })
      return true
    }
    if (locator.kind === 'worldbook-entry') {
      if (String(locator.worldbookId || '') !== String(boundWorldbook.value?.id || '')) {
        authoringTask.notify(tr('设定已删除或与当前作品解绑'))
        return false
      }
      openWorldbookMentionDetail(locator.entryId)
      return true
    }
    if (locator.kind === 'outline-node') {
      const exists = wt3OutlineNodes.value.some((node) => String(node?.id || '') === String(locator.nodeId || ''))
      if (!exists) {
        authoringTask.notify(tr('大纲节点已删除'))
        return false
      }
      inspectorOutlineNodeId.value = ''
      selectInspectorTool('outline')
      nextTick(() => { inspectorOutlineNodeId.value = String(locator.nodeId) })
      return true
    }
    if (locator.kind === 'exploration') {
      if (!openExplorationDoc(locator.documentId)) {
        authoringTask.notify(tr('速记已删除或暂时无法打开'))
        return false
      }
      return true
    }
    if (locator.kind === 'memory-source') {
      const memory = listMemoryCandidates({ status: null }).find((item) => String(item?.id || '') === String(locator.memoryId || ''))
      if (!memory || !jumpToMemorySource(memory)) {
        authoringTask.notify(tr('记忆的原始来源已不可用'))
        return false
      }
      return true
    }
    if (locator.kind === 'history') {
      const historyNodeId = String(locator.historyNodeId || locator.historyId || '')
      if (openProjectSettingsSurface('map', { historyNodeId })) return true
      router.push({ name: 'settings-world-map', query: { historyNodeId } })
      return true
    }
    return false
  }

  function openAuthoringKnowledgeEvidence(evidence) {
    const locator = evidence?.locator
    if (!locator || String(evidence?.projectId || '') !== String(selectedBookId.value || '')) {
      authoringTask.notify(tr('这条依据不属于当前作品，未打开'))
      return false
    }
    clearInspectorReturnSurface()
    void knowledgeAssistant.refreshStaleness()
    const closeNarrowAssistant = (
      (locator.kind === 'manuscript' || locator.kind === 'scene')
      && inspectorOpen.value
      && activeInspectorTool.value === 'ai'
      && typeof window !== 'undefined'
      && window.matchMedia?.('(max-width: 720px)')?.matches
    )
    if (closeNarrowAssistant) {
      closeWritingInspector({ restoreSurface: false })
      nextTick(() => navigateAuthoringKnowledgeEvidence(evidence))
      return true
    }
    return navigateAuthoringKnowledgeEvidence(evidence)
  }

  function closeMemoryReview() {
    memoryReviewOpen.value = false
  }

  function handleMemoryCandidateCreated(event) {
    const detail = event?.detail || {}
    if (detail.scope !== 'project' || String(detail.scopeId || '') !== String(selectedBookId.value || '')) return
    refreshAuthoringMemoryCandidates()
    if (!detail.attention || !authoringMemoryCandidates.value.length) return
    const count = authoringMemoryCandidates.value.length
    showMemoryNotice(tr('有 {count} 条记忆冲突待确认', { count }), count, true)
  }

  onMounted(() => {
    window.addEventListener('memory-candidate-created', handleMemoryCandidateCreated)
    refreshAuthoringMemoryCandidates()
  })

  onBeforeUnmount(() => {
    window.removeEventListener('memory-candidate-created', handleMemoryCandidateCreated)
    if (memoryNoticeTimer) clearTimeout(memoryNoticeTimer)
    clearAdoptionImpact()
  })

  watch(selectedBookId, () => {
    onBookChanged?.()
    refreshAuthoringMemoryCandidates()
    memoryReviewOpen.value = false
    authoringMemoryNotice.value = null
    if (memoryNoticeTimer) {
      clearTimeout(memoryNoticeTimer)
      memoryNoticeTimer = null
    }
  })

  return {
    authoringMemoryNotice,
    memoryReviewOpen,
    authoringMemoryCandidates,
    showMemoryNotice,
    refreshAuthoringMemoryCandidates,
    rememberSelectionFromMenu,
    confirmAuthoringMemoryCandidate,
    rejectAuthoringMemoryCandidate,
    pinAuthoringMemoryCandidate,
    demoteAuthoringMemoryCandidate,
    supersedeAuthoringMemoryCandidate,
    mergeAuthoringMemoryCandidate,
    parseMemorySourceRef,
    canJumpToMemorySource,
    jumpToMemorySource,
    openAuthoringKnowledgeEvidence,
    navigateAuthoringKnowledgeEvidence,
    closeMemoryReview
  }
}
