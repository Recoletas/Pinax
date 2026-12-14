import { writingChapterRowLabel } from '../services/writing/writingChapterLabels.js'
import { tr, uiLocale } from '../i18n/index.js'
import { ref, shallowRef, computed, watch, nextTick } from 'vue'
import { markdownToHtml, htmlToMarkdown } from '../services/writing/writingHtmlConversion.js'
import { loadWritingBooks } from '../services/writing/writingBooksRepository.js'
import { getWritingDocumentMarkdown } from '../services/writing/writingDocumentSchema.js'
import {
  listExplorationDocuments, getExplorationDocument, createExplorationDocument,
  saveExplorationDocument, deleteExplorationDocument, authoringDocumentKey
} from '../services/writing/authoringDocumentRepository.js'
import {
  listOutlineNodes as listProjectOutlineNodes, listOutlineEdges as listProjectOutlineEdges,
  upsertOutlineNode as upsertProjectOutlineNode
} from '../services/writing/projectOutlineRepository.js'
import { migrateWritingNotesToExplorations } from '../services/writing/authoringPeripheralBridge.js'
import { listWritingNotes } from '../services/agents/authoring/writingNotes.js'

export function explorationKey(bookId, documentId) {
  return authoringDocumentKey({ role: 'exploration', bookId, documentId })
}

export function useAuthoringExplorationDocs({
  books, chapters, selectedBookId, selectedChapterId, writingDocument, markdownContent,
  editorContent, loadChapterDocument, readChapterSource, syncMarkdownToEditor,
  resetAnnotationWorkspaceScope, notify, dismissAuxiliary, hasPendingAdoption, prepareSwitch,
  saveCurrentChapter, buildCurrentChapterObserverBoundary, dispatchChapterBoundary,
  readRecovery, beforeSave, afterSave, removeReference
}) {
  const wt3ExplorationDocs = ref([])
  const wt3OutlineNodes = ref([])
  const wt3LegacyNoteCount = computed(() => {
    const migrated = new Set(wt3ExplorationDocs.value.flatMap((doc) => doc.sourceRefs || []))
    return listWritingNotes().filter((note) => String(note?.content || '').trim() && !migrated.has(`writing-note:${note.id}`)).length
  })
  const wt3ActiveDocId = ref('')
  const wt3PreviousChapterId = ref(null)
  // 离开正文进入构思前的稿面滚动位置（返回正文时恢复，版心不跳）。
  let wt3PreviousChapterScrollTop = 0
  const wt3ActiveDoc = computed(() => wt3ExplorationDocs.value.find((doc) => doc.id === wt3ActiveDocId.value) || null)
  const wt3OutlineEdges = ref([])
  const wt3OutlineConflicts = ref([])
  const wt3OutlineFilter = ref('all')
  const wt3MigratedBookIds = new Set()
  const wt3MigrationTasks = new Map()
  const wt3OutlineConflictsByBook = new Map()
  // Phase 3：每本书只迁移一次；动态 import 与仓库写入始终绑定捕获的 bookId。
  // 切书期间完成的旧请求只更新对应书的缓存，不得把节点/冲突串到当前书。
  async function wt3EnsureOutlineMigrated() {
    const bookId = String(selectedBookId.value || '')
    if (!bookId || wt3MigratedBookIds.has(bookId)) return true
    if (wt3MigrationTasks.has(bookId)) return wt3MigrationTasks.get(bookId)
    const task = (async () => {
      try {
        const migration = await import('../services/writing/projectOutlineMigration.js')
        const book = loadWritingBooks().find((item) => String(item.id) === bookId)
        if (!book) return false
        const plan = migration.planChapterOutlineMigration(book)
        let conflicts = plan.conflicts
        if (plan.create.length || plan.skipped.length) {
          const working = JSON.parse(JSON.stringify(book))
          const result = migration.applyChapterOutlineMigration(working, plan)
          conflicts = result.conflicts
          for (const node of result.created) {
            const persisted = upsertProjectOutlineNode(bookId, node)
            if (!persisted?.ok) throw new Error('outline-migration-persist-failed')
          }
        }
        wt3MigratedBookIds.add(bookId)
        wt3OutlineConflictsByBook.set(bookId, conflicts)
        wt3RefreshDocs(bookId)
        return true
      } catch {
        if (String(selectedBookId.value || '') === bookId) {
          notify(tr('旧章纲迁移失败，原章节内容仍保留，可稍后重试'))
        }
        return false
      } finally {
        wt3MigrationTasks.delete(bookId)
      }
    })()
    wt3MigrationTasks.set(bookId, task)
    return task
  }
  const wt3Annotations = ref([])
  const wt3IdeaShelfDocs = computed(() => wt3ExplorationDocs.value.map((doc) => {
    const chapterIds = new Set()
    for (const node of wt3OutlineNodes.value) {
      if (!(node.explorationRefs || []).some((ref) => ref.documentId === doc.id)) continue
      for (const chapterId of node.chapterRefs || []) chapterIds.add(String(chapterId))
    }
    const associationLabels = [...chapterIds].map((chapterId) => {
      const index = chapters.value.findIndex((chapter) => String(chapter.id) === chapterId)
      if (index < 0) return ''
      return writingChapterRowLabel(index, chapters.value[index]?.title, uiLocale.value)
    }).filter(Boolean)
    return {
      ...doc,
      associatedChapterIds: [...chapterIds],
      associationLabel: associationLabels.length ? tr('关联 {value0}', { value0: associationLabels.join('、') }) : ''
    }
  }))
  watch([selectedBookId, books], () => {
    const bookId = String(selectedBookId.value || '')
    wt3RefreshDocs(bookId)
    void wt3EnsureOutlineMigrated()
  })

  function wt3RefreshDocs(bookId = selectedBookId.value) {
    const normalizedBookId = String(bookId || '')
    if (!normalizedBookId) {
      wt3ExplorationDocs.value = []
      wt3OutlineNodes.value = []
      wt3OutlineEdges.value = []
      wt3OutlineConflicts.value = []
      return
    }
    if (String(selectedBookId.value) === normalizedBookId) {
      wt3ExplorationDocs.value = listExplorationDocuments(normalizedBookId)
      wt3OutlineNodes.value = listProjectOutlineNodes(normalizedBookId)
      wt3OutlineEdges.value = listProjectOutlineEdges(normalizedBookId)
      wt3OutlineConflicts.value = wt3OutlineConflictsByBook.get(normalizedBookId) || []
    }
    // 页面 saveChapters 以 books.value 为真源写回：仓库新建的探索文档必须
    // 同步进页面书数组，否则下一次章节保存会把探索文档冲掉。
    const current = books.value.find(item => String(item.id) === normalizedBookId)
    if (!current) return
    const updated = loadWritingBooks().find(item => String(item.id) === normalizedBookId)
    if (updated) {
      current.explorationDocuments = updated.explorationDocuments
      current.outlineNodes = updated.outlineNodes
      current.outlineEdges = updated.outlineEdges
    }
  }
  // 离开探索文档前的持久化：内容 + 批注写回探索文档，清除恢复草稿与 dirty。
  function wt3PersistActiveDoc() {
    beforeSave()
    const doc = wt3ActiveDoc.value
    if (!doc) return { ok: true }
    // 块级编辑器的真源是 writingDocument；markdown 投影可能滞后于 IME/命令路径。
    const content = writingDocument.value
      ? getWritingDocumentMarkdown(writingDocument.value)
      : markdownContent.value
    const bookId = doc.bookId || selectedBookId.value
    const result = saveExplorationDocument(bookId, doc.id, {
      content,
      annotations: wt3Annotations.value
    })
    afterSave(explorationKey(bookId, doc.id), result.ok)
    return result
  }

  function wt3PersistBeforeLeaving() {
    if (hasPendingAdoption()) {
      notify(tr('推演正文尚未保存，请先重试保存或留在当前文档'))
      return { ok: false, reason: 'pending-adoption' }
    }
    if (!wt3ActiveDoc.value) return { ok: true }
    const result = wt3PersistActiveDoc()
    if (!result.ok) {
      notify(tr('构思文档保存失败，已留在当前文档'))
      return result
    }
    resetAnnotationWorkspaceScope()
    wt3ActiveDocId.value = ''
    // 关键：把稿面恢复为上一章已保存内容。随后的章节 boundary/保存以
    // markdownContent 为准，不恢复就会把探索文本写进正文（Gate 场景 2）。
    const prev = wt3PreviousChapterId.value
    const chapter = chapters.value.find((item) => item.id === prev)
    if (chapter) {
      const { raw, format } = readChapterSource(chapter)
      const fallbackMarkdown = format === 'md' ? raw : htmlToMarkdown(raw)
      markdownContent.value = loadChapterDocument(chapter, fallbackMarkdown)
      editorContent.value = markdownToHtml(markdownContent.value)
      syncMarkdownToEditor()
    }
    wt3PreviousChapterId.value = null
    return result
  }

  function openExplorationDoc(docId) {
    if (wt3ActiveDocId.value === docId) return
    if (hasPendingAdoption()) {
      notify(tr('推演正文尚未保存，请先重试保存或留在当前章节'))
      return false
    }
    if (!prepareSwitch(false)) return false
    const bookId = selectedBookId.value
    const doc = getExplorationDocument(bookId, docId)
    if (!doc) return
    const outgoingChapterBoundary = !wt3ActiveDoc.value
      ? buildCurrentChapterObserverBoundary()
      : null
    if (wt3ActiveDoc.value) {
      const result = wt3PersistActiveDoc()
      if (!result.ok) {
        notify(tr('当前构思保存失败，未切换文档'))
        return false
      }
    } else if (selectedChapterId.value && !saveCurrentChapter()) {
      notify(tr('当前章节保存失败，未打开构思'))
      return false
    }
    resetAnnotationWorkspaceScope()
    if (outgoingChapterBoundary) dispatchChapterBoundary(outgoingChapterBoundary)
    const previousChapterId = wt3PreviousChapterId.value || selectedChapterId.value
    wt3RefreshDocs(bookId)
    wt3ActiveDocId.value = docId
    wt3PreviousChapterId.value = previousChapterId
    dismissAuxiliary()
    const draft = readRecovery(explorationKey(bookId, doc.id))
    markdownContent.value = draft?.markdown ?? String(doc.content || '')
    wt3Annotations.value = Array.isArray(doc.annotations) ? doc.annotations : []
    if (!wt3PreviousChapterScrollTop) {
      wt3PreviousChapterScrollTop = document.querySelector('.wall__dossier-scroll')?.scrollTop || 0
    }
    syncMarkdownToEditor()
    return true
  }

  function closeExplorationDoc() {
    if (!prepareSwitch(true)) return false
    const anchorChapterId = wt3PreviousChapterId.value
    const ok = wt3PersistBeforeLeaving().ok === true
    if (ok && wt3PreviousChapterScrollTop && anchorChapterId === selectedChapterId.value) {
      const target = wt3PreviousChapterScrollTop
      wt3PreviousChapterScrollTop = 0
      nextTick(() => requestAnimationFrame(() => {
        const scroll = document.querySelector('.wall__dossier-scroll')
        if (scroll) scroll.scrollTop = target
      }))
    } else {
      wt3PreviousChapterScrollTop = 0
    }
    return ok
  }

  function wt3QuickCapture() {
    if (!selectedBookId.value) return
    const now = new Date()
    const stamp = `${now.getMonth() + 1}月${now.getDate()}日 ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
    const created = createExplorationDocument(selectedBookId.value, { title: `速记 ${stamp}`, content: '' })
    if (!created.ok) return notify(tr('速记创建失败'))
    wt3RefreshDocs()
    openExplorationDoc(created.document.id)
  }

  function wt3RenameDoc(docId, input) {
    const doc = wt3ExplorationDocs.value.find((item) => item.id === docId)
    if (!doc || !input) return false
    const title = String(input.value || '').trim()
    if (!title) {
      input.value = doc.title
      notify(tr('速记标题不能为空'))
      return false
    }
    if (title === doc.title) {
      input.value = doc.title
      return true
    }
    const result = saveExplorationDocument(selectedBookId.value, docId, { title })
    if (!result.ok) {
      input.value = doc.title
      notify(tr('速记标题保存失败'))
      return false
    }
    input.value = result.document.title
    wt3RefreshDocs()
    return true
  }

  function cancelExplorationTitleEdit(event) {
    event.target.value = wt3ActiveDoc.value?.title || ''
    event.target.blur()
  }

  function wt3MigrateLegacyNotes() {
    const result = migrateWritingNotesToExplorations(selectedBookId.value, listWritingNotes())
    if (!result.ok) {
      notify(tr('旧速记迁移失败，请检查存储空间'))
      return false
    }
    wt3RefreshDocs()
    notify(result.created.length ? tr('已迁移 {value0} 条旧速记到构思', { value0: result.created.length }) : tr('旧速记均已迁移'))
  }
  // 删除探索文档：绝不触碰正文；正在编辑时先回到上一章。
  function wt3DeleteDoc(docId) {
    if (wt3ActiveDocId.value === docId && !wt3PersistBeforeLeaving().ok) return false
    const result = deleteExplorationDocument(selectedBookId.value, docId)
    if (!result.ok) {
      notify(tr('删除构思失败，请检查存储空间'))
      return false
    }
    removeReference(docId)
    wt3RefreshDocs()
    return true
  }

  function wt3SetDocStatus(docId, status) {
    const doc = wt3ExplorationDocs.value.find((item) => item.id === docId)
    if (!doc || !['active', 'parked'].includes(status)) return false
    if (wt3ActiveDocId.value === docId && !wt3PersistBeforeLeaving().ok) {
      notify(tr('速记保存失败，未改变状态'))
      return false
    }
    const result = saveExplorationDocument(selectedBookId.value, docId, { status })
    if (!result.ok) {
      notify(status === 'parked' ? tr('速记搁置失败') : tr('速记移回失败'))
      return false
    }
    if (status === 'parked') removeReference(docId)
    wt3RefreshDocs()
    return true
  }

  function wt3LinkDocToCurrentChapter(docId) {
    const chapterId = String(selectedChapterId.value || '')
    const doc = wt3ExplorationDocs.value.find((item) => item.id === docId)
    if (!doc || !chapterId) return false
    const linkNodeId = `idea-link-${doc.id}`
    const existing = wt3OutlineNodes.value.find((node) => node.id === linkNodeId)
    const result = upsertProjectOutlineNode(selectedBookId.value, {
      ...(existing || {}),
      id: linkNodeId,
      title: doc.title,
      intent: existing?.intent || '章节速记',
      status: existing?.status || 'exploring',
      chapterRefs: [...new Set([...(existing?.chapterRefs || []), chapterId])],
      explorationRefs: [{ documentId: doc.id, role: 'alternative', state: 'proposed' }]
    })
    if (!result.ok) {
      notify(tr('速记关联章节失败'))
      return false
    }
    wt3RefreshDocs()
    return true
  }
  const notesExtractionSource = shallowRef(null)

  function openNotesExtraction(doc) {
    const id = typeof doc === 'string' ? doc : doc?.id
    if (id === wt3ActiveDocId.value && !wt3PersistActiveDoc().ok) return
    notesExtractionSource.value = getExplorationDocument(selectedBookId.value, id)
  }
  watch(selectedBookId, () => { notesExtractionSource.value = null })

  function saveExplorationContent(documentId, title, content) {
    const target = wt3ExplorationDocs.value.find(doc => String(doc.id) === String(documentId))
    if (!target) return false
    const result = saveExplorationDocument(selectedBookId.value, documentId, {
      title: title || target.title,
      content
    })
    if (result.ok) wt3RefreshDocs()
    return result.ok
  }

  return {
    wt3ExplorationDocs, wt3OutlineNodes, wt3LegacyNoteCount, wt3ActiveDocId, wt3ActiveDoc,
    wt3OutlineEdges, wt3OutlineConflicts, wt3OutlineFilter, wt3Annotations, wt3IdeaShelfDocs,
    wt3RefreshDocs, wt3PersistActiveDoc, wt3PersistBeforeLeaving, openExplorationDoc,
    closeExplorationDoc, wt3QuickCapture, wt3RenameDoc, cancelExplorationTitleEdit,
    wt3MigrateLegacyNotes, wt3DeleteDoc, wt3SetDocStatus, wt3LinkDocToCurrentChapter,
    notesExtractionSource, openNotesExtraction, saveExplorationContent
  }
}
