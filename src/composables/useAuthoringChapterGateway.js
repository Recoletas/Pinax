import { tr } from '../i18n/index.js'
import { loadWritingBooks, publishWritingBooks, saveWritingBooksDurable } from '../services/writing/writingBooksRepository.js'
import { getWritingDocumentMarkdown } from '../services/writing/writingDocumentSchema.js'
import { normalizeChapterOutlineItems } from '../services/writing/chapterOutline.js'
import { normalizeSceneAnchors } from '../services/agents/authoring/authoringSceneAnchors.js'
import { normalizeWritingAnnotations, reconcileWritingAnnotations } from '../services/writing/writingAnnotations.js'
import { normalizeAuthoringFailure } from '../services/agents/authoring/authoringExecutionResult.js'
import { buildWritingBlockHistoryEntries } from '../../shared/writingBlockHistoryContract.js'
export { fingerprintOutline } from '../services/writing/projectOutlineRepository.js'

// 工作流持有各自的锁和发布时机。助手检查完整回执，搜索只消费成功标志。
export function createWorkflowStorageBridge() {
  return {
    assistant: {
      readBooks: loadWritingBooks,
      saveBooks: saveWritingBooksDurable,
      publishRepository: publishWritingBooks
    },
    search: {
      loadBooks: () => loadWritingBooks(),
      saveBooks: nextBooks => saveWritingBooksDurable(nextBooks).ok
    }
  }
}

export function createAuthoringChapterGateway({
  books, chapters, selectedBookId, selectedChapterId, wt3ActiveDoc, currentChapterTitle,
  markdownContent, writingDocument, chapterOutlineItems, chapterAnnotations, sceneAnchors, wordCount,
  chapterCore, persistChapterDocument, saveStatus, clearPendingDocumentSaveTimers,
  writeCurrentWritingRecoveryDraft, cancelRecoveryDraftSchedule, writingRecoveryDraft,
  authoringHistory, writingBlockHistory, recordAutomaticHistoryAfterPersist,
  rememberPendingObserverNodes, collectChangedWritingNodes, collectInvalidatedWritingUnits,
  currentDocumentRevision, authoringObserverWarning, gameStore
}) {
  function saveCurrentChapter({ preservePageOutline = false, automaticHistory = true } = {}) {
    clearPendingDocumentSaveTimers()
    // Phase 1 防御：探索文档激活期间正文保存管线必须离场；
    // 正常离开路径已由 wt3PersistBeforeLeaving 先清 handle 并恢复章内容。
    if (wt3ActiveDoc.value) return false
    if (!selectedChapterId.value) return false
    const chapter = chapters.value.find(c => c.id === selectedChapterId.value)
    if (!chapter) return false
    const chapterBeforeSave = {
      revision: chapter.revision,
      title: chapter.title,
      editorDocument: chapter.editorDocument,
      editorDocumentSchemaVersion: chapter.editorDocumentSchemaVersion,
      content: chapter.content,
      contentFormat: chapter.contentFormat,
      outlineItems: chapter.outlineItems,
      annotations: chapter.annotations,
      sceneAnchors: chapter.sceneAnchors,
      wordCount: chapter.wordCount,
      updatedAt: chapter.updatedAt
    }
    const expectedRevision = chapterCore.revisionOf(chapter)
    // 页面保存中会重建 editorDocument；先钉住 Core 的并发基准，避免冲突判断失效。
    chapter.revision = expectedRevision
    const book = books.value.find((item) => item.id === selectedBookId.value)
    const previousBookUpdatedAt = book?.updatedAt
    const previousDocument = chapter.editorDocument || null
    chapter.title = currentChapterTitle.value
    const nextDocument = persistChapterDocument(chapter, markdownContent.value)
    chapter.outlineItems = normalizeChapterOutlineItems(chapterOutlineItems.value)
    chapterAnnotations.value = reconcileWritingAnnotations(
      chapterAnnotations.value,
      writingDocument.value,
      chapter.id
    )
    chapter.annotations = normalizeWritingAnnotations(chapterAnnotations.value, chapter.id)
    // 锚点随章节数据一起持久化（Task 4）。
    chapter.sceneAnchors = normalizeSceneAnchors(sceneAnchors.value)
    chapter.wordCount = wordCount.value
    chapter.updatedAt = new Date().toISOString()
    const saved = chapterCore.saveChapter({
      bookId: selectedBookId.value,
      chapter,
      expectedRevision,
      preservePageOutline
    })
    if (!saved) {
      Object.assign(chapter, chapterBeforeSave)
      if (book) book.updatedAt = previousBookUpdatedAt
      saveStatus.value = 'error'
      writeCurrentWritingRecoveryDraft()
      return false
    }
    rememberPendingObserverNodes(
      chapter.id,
      collectChangedWritingNodes(previousDocument, nextDocument)
    )
    if (previousDocument) {
      const invalidatedUnitIds = collectInvalidatedWritingUnits(previousDocument, nextDocument)
      if (invalidatedUnitIds.length) {
        void gameStore.handleAuthoringProseUndo({
          sourceRefs: invalidatedUnitIds.map((unitId) => `unit:${unitId}`),
          revision: currentDocumentRevision(),
          reason: 'prose-source-removed'
        }).catch(() => {
          authoringObserverWarning.value = normalizeAuthoringFailure({
            phase: 'observer',
            code: 'AUTHORING_OBSERVER_INVALIDATION_FAILED',
            message: tr('正文已保存，旧记忆来源将在稍后刷新'),
            retryable: true
          })
        })
      }
    }
    if (automaticHistory && previousDocument) {
      recordAutomaticHistoryAfterPersist({
        chapterId: chapter.id,
        chapterTitle: chapter.title,
        previousDocument,
        previousMarkdown: chapterBeforeSave.content,
        persistedDocument: nextDocument,
        persistedMarkdown: chapter.content,
        annotations: chapter.annotations
      })
    }
    if (previousDocument) {
      const historyEntries = buildWritingBlockHistoryEntries({
        chapterId: chapter.id,
        chapterTitle: chapter.title,
        previousDocument,
        nextDocument,
        source: 'manual-save'
      })
      if (historyEntries.length) {
        authoringHistory.appendBlockEntries(historyEntries)
        writingBlockHistory.value = authoringHistory.refreshBlockHistory(chapter.id)
      }
    }
    cancelRecoveryDraftSchedule()
    authoringHistory.clearRecovery(chapter.id)
    writingRecoveryDraft.value = null
    saveStatus.value = 'saved'
    return true
  }

  function createSearchProtectionSnapshots(plan, book, index) {
    for (const chapterPlan of plan.chapters || []) {
      const chapter = (book.chapters || []).find((item) => String(item?.id || '') === String(chapterPlan.chapterId || ''))
      const source = index?.manuscripts?.find((item) => String(item?.chapterId || '') === String(chapterPlan.chapterId || ''))
      if (!chapter || !source?.document) return false
      const protection = authoringHistory.recordProtection({
        chapterId: chapter.id,
        chapterTitle: chapter.title,
        reason: 'before-rewrite',
        document: source.document,
        markdown: getWritingDocumentMarkdown(source.document),
        annotations: chapter.annotations || [],
        operation: plan.scope === 'manuscript' ? 'replace-all-book' : 'replace-all-chapter',
        transactionId: plan.id
      })
      if (!protection.ok) return false
    }
    return true
  }

  function recordSearchReplace({ applied, latestBook }) {
    for (const chapterReceipt of applied.receipt.chapters || []) {
      const beforeChapter = (latestBook.chapters || []).find((item) => String(item.id) === String(chapterReceipt.chapterId))
      const afterChapter = (applied.nextBook.chapters || []).find((item) => String(item.id) === String(chapterReceipt.chapterId))
      if (!beforeChapter?.editorDocument || !afterChapter?.editorDocument) continue
      const entries = buildWritingBlockHistoryEntries({
        chapterId: chapterReceipt.chapterId,
        chapterTitle: afterChapter.title,
        previousDocument: beforeChapter.editorDocument,
        nextDocument: afterChapter.editorDocument,
        source: 'search-replace'
      })
      if (entries.length) authoringHistory.appendBlockEntries(entries)
      rememberPendingObserverNodes(chapterReceipt.chapterId, (chapterReceipt.changedNodes || []).map((node) => ({
        nodeId: node.nodeId,
        text: node.afterText,
        unitId: node.unitId,
        unitRevision: Number(afterChapter.editorDocument.content.find((unit) => unit?.attrs?.unitId === node.unitId)?.attrs?.unitRevision || 0)
      })))
    }
  }

  return { saveCurrentChapter, createSearchProtectionSnapshots, recordSearchReplace }
}
