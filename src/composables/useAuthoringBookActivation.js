import { loadWritingBooks, loadWritingChapter, persistWritingChapterChange, publishWritingBooks, saveWritingBooksDurable } from '../services/writing/writingBooksRepository'
import { ORIGINAL_MANUSCRIPT_LAYOUT_VERSION, desktopManuscript, manuscriptText, mergeEditedManuscript, originalManuscriptHeading, originalManuscriptLayout } from '../services/writing/desktopManuscript.js'
import { tr } from '../i18n/index.js'
import { chapterRevision } from '@pinax/core'
import { mergeWritingBookChanges } from '../services/writing/mergeWritingBookChanges.js'
import { publishAcceptedAuthoringBookId } from '../services/writing/acceptedAuthoringBook.js'
import { getExplorationDocument } from '../services/writing/authoringDocumentRepository.js'
import { commitKernelAssistantEdit } from '../services/writing/kernelAssistantEdits.js'
import { updateKernelChapter } from '../services/writing/kernelWritingBook.js'
import { chapterNotesEdit, hydrateChapterNotes, singleChangedChapter } from '../services/writing/kernelChapterNotes.js'
import { countWritingText } from '../../shared/writingTextMetrics.js'
import { requireWorkspace, workspaceBinding } from '../services/storage/workspaceBinding.js'

// Owns the book-level activation transaction. Chapter hydration and editor DOM
// work remain adapters supplied by Authoring because they belong to the editor.
export function useAuthoringBookActivation({
  route,
  canSwitchProject = () => true,
  books,
  chapters,
  selectedBookId,
  selectedChapterId,
  pendingBackJump,
  pendingInsertBack,
  pendingGhostAdoption,
  blockPreview,
  activeExplorationDocument,
  persistExplorationBeforeLeaving,
  persistDualBeforeBookChange,
  buildOutgoingBoundary,
  saveCurrentChapter,
  dispatchChapterBoundary,
  setAuthoringProjectId,
  synchronizeWorldbook,
  shouldRefreshAssetInbox,
  refreshAssetInbox,
  selectChapter,
  clearEditorDocument,
  cancelWritingAgent,
  dismissAuxiliary,
  clearPendingPersist,
  closeBlockComposer,
  closeChapterDrawer,
  markSaved,
  notify
}) {
  let pendingActivationBoundary = false

  let pageBaseline = []
  let pageWorkspace = workspaceBinding()
  const manuscriptFiles = new Map()
  const fileKey = (bookId, chapterId) => JSON.stringify([bookId, chapterId])
  function acceptPageBooks(nextBooks) {
    if (pageWorkspace !== workspaceBinding()) {
      pageWorkspace = workspaceBinding()
      manuscriptFiles.clear()
    }
    books.value = nextBooks
    pageBaseline = JSON.parse(JSON.stringify(nextBooks))
  }

  // A merge with freshly loaded rows must not rebase old edits onto a copy.
  function pageIsCurrent() {
    if (pageWorkspace === workspaceBinding()) return true
    notify?.(tr('作品已切换，请重新打开原作品。'))
    return false
  }

  function rejectConcurrentChange() {
    notify?.(tr('其他页面已修改这份稿件，当前输入保留在稿面。请导出或保留恢复稿后重新打开。'))
    return false
  }

  // Accept only the chapter about to be opened. Other rows still belong to
  // the page's current view (a second editor can be working on one of them).
  function refreshChapterForSelection(bookId, chapterId) {
    if (!pageIsCurrent()) return null
    const findBook = list => list.find(book => String(book.id) === String(bookId))
    const matches = chapter => String(chapter.id) === String(chapterId)
    let stored = loadWritingChapter(bookId, chapterId)
    const original = findBook(pageBaseline)?.chapters
    const local = findBook(books.value)?.chapters
    const baseIndex = original?.findIndex(matches) ?? -1
    const localIndex = local?.findIndex(matches) ?? -1
    if (!stored || baseIndex < 0 || localIndex < 0) return null
    const before = JSON.stringify(original[baseIndex])
    const key = fileKey(bookId, chapterId)
    try {
      const file = desktopManuscript({ action: 'read', bookId, chapterId })
      if (!file && manuscriptFiles.has(key)) { notify?.(tr('请先重新打开此作品的项目文件夹。')); return null }
      if (file) {
        const textChanged = manuscriptText(stored).replace(/\n+$/, '') !== file.text.replace(/\n+$/, '')
        const heading = originalManuscriptHeading(file)
        const kernel = findBook(books.value)?.storage === 'data-kernel'
        const title = kernel ? file.title : heading
        const headingChanged = kernel ? stored.title !== title
          : title && (stored.desktopSourceHeading?.projectId !== file.projectId || stored.desktopSourceHeading?.title !== title)
        const sourceChanged = kernel && (stored.kernelSourceHash !== file.contentHash ||
          stored.kernelNotesHash !== file.notesHash || !manuscriptFiles.has(key))
        if (kernel && file.notesError) notify?.(tr('无法读取章内资料，请检查') + ' ' + file.notesError.relativePath)
        const layout = textChanged || stored.desktopSourceLayout?.projectId !== file.projectId ||
            stored.desktopSourceLayout?.version !== ORIGINAL_MANUSCRIPT_LAYOUT_VERSION
          ? originalManuscriptLayout(file, heading, stored.desktopSourceLayout, stored.editorDocument)
          : null
        if (textChanged || headingChanged || layout || sourceChanged) {
          const edited = JSON.stringify(local[localIndex])
          if (edited !== before && edited !== JSON.stringify(stored)) { rejectConcurrentChange(); return null }
          const changed = { ...stored, revision: chapterRevision(stored) + 1 }
          if (headingChanged) {
            changed.title = title
            if (!kernel) changed.desktopSourceHeading = { projectId: file.projectId, title }
          }
          if (layout) {
            changed.content = file.text.slice(layout.source.headingLine.length)
            changed.contentFormat = 'md'
            changed.editorDocument = layout.document
            changed.editorDocumentSchemaVersion = layout.document.schemaVersion
            changed.desktopSourceLayout = layout.source
          } else if (textChanged) {
            changed.content = file.text
            changed.contentFormat = 'md'
            delete changed.editorDocument
            delete changed.editorDocumentSchemaVersion
            delete changed.desktopSourceLayout
          }
          if (kernel) {
            changed.kernelSourceHash = file.contentHash
            hydrateChapterNotes(changed, file)
            changed.wordCount = countWritingText(changed.content)
            if (!updateKernelChapter(findBook(books.value), chapterId, changed)) return null
          } else if (!persistWritingChapterChange({ bookId, original: stored, chapter: changed, updatedAt: findBook(books.value)?.updatedAt })) {
            const fresh = loadWritingBooks()
            const target = findBook(fresh)
            const index = target?.chapters.findIndex(matches) ?? -1
            if (index < 0 || JSON.stringify(target.chapters[index]) !== JSON.stringify(stored)) { rejectConcurrentChange(); return null }
            target.chapters[index] = changed
            if (!saveWritingBooksDurable(fresh).ok) { notify?.(tr('无法更新本机章节索引。')); return null }
          }
          stored = changed
        }
        manuscriptFiles.set(key, file)
      }
    } catch (error) {
      notify?.(error.message)
      return null
    }
    const latest = JSON.stringify(stored)
    if (before !== latest) {
      const edited = JSON.stringify(local[localIndex])
      if (edited !== before && edited !== latest) { rejectConcurrentChange(); return null }
      local[localIndex] = stored
      original[baseIndex] = JSON.parse(latest)
    }
    chapters.value = local
    return local[localIndex]
  }

  function persistDesktopAssistantEdit(before, after, changes, commit, options = {}) {
    requireWorkspace(pageWorkspace)
    const { projectId, proposalId } = options
    if (before.storage === 'data-kernel') return commitKernelAssistantEdit(before, after, changes, options, (id, file) => {
      const key = fileKey(before.id, id)
      if (file) manuscriptFiles.set(key, file)
      else manuscriptFiles.delete(key)
    })
    const bookId = String(before.id)
    const binding = { bookId, projectId, proposalId }
    if (projectId && !desktopManuscript({ ...binding, action: 'verify-write' })) throw new Error('本地项目无法写入。')
    const pending = [...new Set(changes.filter(change => change.kind === 'chapter').map(change => change.targetId))]
      .map(chapterId => {
        const original = before.chapters.find(chapter => String(chapter.id) === chapterId)
        const updated = after.chapters.find(chapter => String(chapter.id) === chapterId)
        const file = desktopManuscript({ action: 'read', bookId, chapterId })
        const change = changes.find(row => row.targetId === chapterId && row.kind === 'chapter')
        if (!original && updated && !file && change.operation === 'create') {
          const known = before.chapters.filter(row => row.editorDocument)
          if (known.filter(row => row.editorDocument.meta?.indentedTxt).length > known.length / 2) {
            const body = manuscriptText(updated).split(/\n+/u).filter(line => line.trim()).map(line => '　　' + line.trimStart()).join('\n')
            const headingLine = updated.title + '\n'
            const layout = originalManuscriptLayout({ projectId, text: headingLine + body }, updated.title, { projectId })
            if (layout) {
              updated.desktopSourceLayout = layout.source
              updated.desktopSourceHeading = { projectId, title: updated.title }
              updated.editorDocument = layout.document
              updated.content = body
            }
          }
          return { chapterId, create: true, title: updated.title, text: manuscriptText(updated), afterChapterId: change.afterChapterId }
        }
        if (!original || !file || (projectId && file.projectId !== projectId) || manuscriptText(original).replace(/\n+$/u, '') !== file.text.replace(/\n+$/u, '')) {
          throw new Error('原稿文件已变化，请重新打开相关章节后再采用。')
        }
        if (!updated && manuscriptText(original) !== file.text) throw new Error('新建章节已在外部修改，无法撤销。')
        if (!updated && change.created) return { chapterId, remove: true, file, title: original.title, text: file.text, afterChapterId: change.afterChapterId }
        if (!updated) throw new Error('章节已移除。')
        if (original.title !== updated.title) {
          if (original.desktopSourceLayout?.headingLine) {
            updated.desktopSourceLayout = { ...original.desktopSourceLayout, headingLine: original.desktopSourceLayout.headingLine.replace(original.title, () => updated.title) }
            updated.desktopSourceHeading = { projectId: file.projectId, title: updated.title }
          } else if (file.text.split('\n', 1)[0].trim() === original.title) {
            const text = manuscriptText(updated).replace(original.title, () => updated.title)
            updated.content = text
            updated.editorDocument = mergeEditedManuscript(text, updated.editorDocument)
          }
        }
        return { chapterId, file, text: manuscriptText(updated) }
      })
    function write(chapterId, file, text) {
      const result = desktopManuscript({ action: 'write', bookId, chapterId, projectId: file.projectId,
        revision: file.revision, contentHash: file.contentHash, text })
      if (!result) throw new Error('原稿未能保存。')
      const current = { ...file, ...result }
      manuscriptFiles.set(fileKey(bookId, chapterId), current)
      return current
    }
    function create(edit) {
      const saved = desktopManuscript({ ...binding, action: 'create', chapterId: edit.chapterId, title: edit.title,
        text: edit.text, afterChapterId: edit.afterChapterId })
      if (!saved) throw new Error('新章节未写入本地项目。')
      manuscriptFiles.set(fileKey(bookId, edit.chapterId), saved)
      return saved
    }
    function remove(edit, file) {
      if (!desktopManuscript({ ...binding, chapterId: edit.chapterId, action: 'remove-created', revision: file.revision,
        contentHash: file.contentHash })) throw new Error('新章节未能撤销。')
      manuscriptFiles.delete(fileKey(bookId, edit.chapterId))
    }
    const written = []
    try {
      for (const edit of pending) {
        if (edit.create) written.push({ ...edit, saved: create(edit) })
        else if (edit.remove) { remove(edit, edit.file); written.push(edit) }
        else if (edit.text !== edit.file.text) written.push({ ...edit, saved: write(edit.chapterId, edit.file, edit.text) })
      }
      return commit()
    } catch (error) {
      const failures = []
      for (const edit of written.reverse()) {
        try {
          if (edit.create) remove(edit, edit.saved)
          else if (edit.remove) create(edit)
          else write(edit.chapterId, edit.saved, edit.file.text)
        } catch { failures.push(edit.file?.relativePath || edit.title) }
      }
      if (failures.length) throw new Error('原稿回滚失败，请核对文件：' + failures.join('、'), { cause: error })
      throw error
    }
  }

  function saveChapterChange(fresh, { bookId, chapterId, method, expectedRevision }) {
    const findBook = list => list.find(book => String(book.id) === String(bookId))
    const indexOfChapter = book => book.chapters.findIndex(chapter => String(chapter.id) === String(chapterId))
    const storedBook = findBook(fresh)
    const baseBook = findBook(pageBaseline)
    const pageBook = findBook(books.value)
    if (!storedBook || !baseBook || !pageBook) return rejectConcurrentChange()
    const storedIndex = indexOfChapter(storedBook)
    const baseIndex = indexOfChapter(baseBook)
    const stored = storedBook.chapters[storedIndex]
    const original = baseBook.chapters[baseIndex]
    if (method === 'create') {
      if (stored || original) return rejectConcurrentChange()
    } else if (!stored || !original || chapterRevision(stored) !== expectedRevision || JSON.stringify(stored) !== JSON.stringify(original)) {
      return rejectConcurrentChange()
    }
    const edited = pageBook.chapters[indexOfChapter(pageBook)]
    if (method !== 'remove' && !edited) return false
    const apply = (list, index, value) => {
      if (method === 'create') list.push(value)
      else if (method === 'remove') list.splice(index, 1)
      else list[index] = value
    }
    if (storedBook.storage === 'data-kernel') {
      if (!saveKernelChapter({ book: pageBook, chapterId, method, original, edited })) return false
      if (!updateKernelChapter(pageBook, chapterId, method === 'remove' ? null : edited)) return false
      apply(storedBook.chapters, storedIndex, edited)
      storedBook.kernelOrderHash = baseBook.kernelOrderHash = pageBook.kernelOrderHash
      publishWritingBooks(fresh)
      apply(baseBook.chapters, baseIndex, edited && JSON.parse(JSON.stringify(edited)))
      baseBook.updatedAt = pageBook.updatedAt
      return true
    }
    if (method === 'create' || (method === 'update' && manuscriptText(original) !== manuscriptText(edited))) {
      const key = fileKey(bookId, chapterId)
      try {
        const file = manuscriptFiles.get(key)
        if (method === 'create') {
          const result = desktopManuscript({ action: 'create', bookId, chapterId, title: edited.title || '', text: manuscriptText(edited) })
          if (result) manuscriptFiles.set(key, result)
        } else if (file) {
          const result = desktopManuscript({
            action: 'write', bookId, chapterId, projectId: file.projectId,
            revision: file.revision, contentHash: file.contentHash, text: manuscriptText(edited)
          })
          manuscriptFiles.set(key, { ...file, ...result })
        } else if (desktopManuscript({ action: 'read', bookId, chapterId })) {
          notify?.(tr('请先从项目文件重新打开这章，再保存修改。'))
          return false
        }
      } catch (error) {
        notify?.(error.code === 'DESKTOP_STALE_REVISION'
          ? tr('章节文件已在外部修改。当前输入保留，请对照文件后再保存。')
          : error.message)
        return false
      }
    }
    apply(storedBook.chapters, storedIndex, edited)
    storedBook.updatedAt = pageBook.updatedAt
    const incremental = method === 'update' && persistWritingChapterChange({ bookId, original, chapter: edited, updatedAt: pageBook.updatedAt })
    if (incremental) publishWritingBooks(fresh)
    else if (!saveWritingBooksDurable(fresh).ok) return false
    apply(baseBook.chapters, baseIndex, edited && JSON.parse(JSON.stringify(edited)))
    baseBook.updatedAt = pageBook.updatedAt
    return true
  }

  function saveKernelChapter({ book, chapterId, method, original, edited }) {
    const key = fileKey(book.id, chapterId)
    const target = { bookId: book.id, projectId: book.id, chapterId }
    try {
      if (method === 'create') {
        edited.title ||= tr('未命名章节')
        const saved = desktopManuscript({ ...target, action: 'create', title: edited.title, text: manuscriptText(edited),
          ...chapterNotesEdit(null, edited, true) })
        edited.kernelSourceHash = saved.contentHash
        edited.kernelNotesHash = saved.notesHash
        edited.wordCount = countWritingText(manuscriptText(edited))
        book.kernelOrderHash = saved.orderHash
        manuscriptFiles.set(key, { ...saved, text: manuscriptText(edited), originalNewline: saved.layout.newline })
        return true
      }
      if (method === 'remove') {
        const saved = desktopManuscript({ ...target, action: 'delete', expectedTitle: original.title,
          expectedNotesHash: original.kernelNotesHash, contentHash: original.kernelSourceHash })
        book.kernelOrderHash = saved.orderHash
        manuscriptFiles.delete(key)
        return true
      }
      const file = manuscriptFiles.get(key) || desktopManuscript({ ...target, action: 'read' })
      if (!file || file.contentHash !== original.kernelSourceHash) {
        notify?.(tr('请先从项目文件重新打开这章，再保存修改。'))
        return false
      }
      const rename = original.title !== edited.title
      const text = manuscriptText(edited)
      const textChanged = text !== manuscriptText(original)
      const notesEdit = chapterNotesEdit(original, edited, textChanged)
      if (!rename && !textChanged && notesEdit.notes === undefined) return true
      const saved = desktopManuscript({ ...target, action: 'write', contentHash: file.contentHash,
        ...notesEdit, keepText: !textChanged, expectedPath: file.relativePath,
        ...(rename ? { title: edited.title, expectedTitle: original.title } : {}),
        text: file.originalNewline === '\r\n' ? text.replace(/\n/gu, '\r\n') : text })
      edited.kernelSourceHash = saved.contentHash
      if ('notesHash' in saved) edited.kernelNotesHash = saved.notesHash
      if (textChanged) edited.wordCount = countWritingText(text)
      if (saved.orderHash) book.kernelOrderHash = saved.orderHash
      manuscriptFiles.set(key, { ...file, ...saved, ...(textChanged ? { text } : {}) })
      return true
    } catch (error) {
      notify?.(error.code === 'CONFLICT' || error.code === 'NOT_FOUND'
        ? tr('章节文件已在外部修改。当前输入保留，请对照文件后再保存。') : error.message)
      return false
    }
  }

  function saveBooks({ preserveOutlineBookId = '', chapterChange } = {}) {
    if (!pageIsCurrent()) return false
    const fresh = loadWritingBooks()
    if (chapterChange) return saveChapterChange(fresh, chapterChange)
    const changed = singleChangedChapter(pageBaseline[0], books.value[0])
    if (changed) return saveChapterChange(fresh, { bookId: pageBaseline[0].id, chapterId: changed.id,
      method: 'update', expectedRevision: chapterRevision(changed) })
    const merged = mergeWritingBookChanges(pageBaseline, books.value, fresh, preserveOutlineBookId)
    if (!merged) return rejectConcurrentChange()
    const saved = saveWritingBooksDurable(merged)
    if (!saved.ok) {
      notify?.(saved.message || tr('项目资料未能保存。'))
      return false
    }
    // An open editor still reflects its own page view. Do not advance its
    // baseline to remote content it has not loaded.
    pageBaseline = JSON.parse(JSON.stringify(books.value))
    return true
  }

  function loadBooks() {
    acceptPageBooks(loadWritingBooks())
    ensureInitialBookSelection()
  }

  function ensureInitialBookSelection() {
    if (selectedBookId.value) return
    const queryBookId = typeof route.query.bookId === 'string' ? route.query.bookId.trim() : ''
    const queryChapterId = typeof route.query.chapterId === 'string' ? route.query.chapterId.trim() : ''
    const queryExplorationId = typeof route.query.explorationId === 'string' ? route.query.explorationId.trim() : ''
    const returning = pendingBackJump.value || pendingInsertBack.value
    const requested = books.value.find((book) => String(book.id) === queryBookId)
    if (queryBookId && !requested && !returning) {
      clearEditorDocument()
      notify('指定作品已不存在，请从作品列表重新选择。')
      return
    }
    const legacyChapterBook = !queryBookId && queryChapterId && !returning
      ? books.value.find(book => book.chapters?.some(chapter => String(chapter.id) === queryChapterId))
      : null
    const preferred = requested || legacyChapterBook || books.value[0]
    if (!preferred) return
    if (returning) { openBook(preferred.id, { fromInitialLoad: true }); return }
    const validChapter = preferred.chapters?.some(chapter => String(chapter.id) === queryChapterId)
    const validExploration = queryExplorationId && getExplorationDocument(preferred.id, queryExplorationId)
    if ((queryExplorationId && !validExploration) || (!queryExplorationId && queryChapterId && !validChapter)) {
      openBook(preferred.id, { fromInitialLoad: true, empty: true })
      notify(queryExplorationId ? '指定速记已不存在或不属于这本书，请从目录重新选择。' : '指定章节已不存在或不属于这本书，请从目录重新选择。')
      return
    }
    openBook(preferred.id, {
      fromInitialLoad: true,
      chapterId: validChapter ? queryChapterId : '',
      empty: route.query.view === 'workspace' && !queryChapterId && !queryExplorationId
    })
  }

  function activateBook(bookId, { savePrevious = true } = {}) {
    if (!canSwitchProject(bookId)) { notify('请先完成或停止当前任务再切换作品'); return null }
    if (pendingGhostAdoption.value) {
      notify('推演正文尚未保存，请先重试保存或留在当前章节')
      return null
    }
    if (blockPreview.value) {
      notify('推演草稿尚未处理，请先采用或丢弃')
      return null
    }
    const nextBook = books.value.find((item) => item.id === bookId) || null
    if (bookId != null && !nextBook) return null
    if (selectedBookId.value && selectedBookId.value !== bookId && persistDualBeforeBookChange?.() === false) return null
    if (activeExplorationDocument.value && !persistExplorationBeforeLeaving()?.ok) return null

    const outgoingBoundary = savePrevious ? buildOutgoingBoundary() : null
    if (savePrevious) {
      if (selectedChapterId.value && !saveCurrentChapter()) {
        notify('当前章节保存失败，未切换书籍')
        return null
      }
      if (outgoingBoundary) dispatchChapterBoundary(outgoingBoundary)
      pendingActivationBoundary = Boolean(selectedChapterId.value)
    }

    selectedBookId.value = bookId
    publishAcceptedAuthoringBookId(bookId)
    dismissAuxiliary()
    clearPendingPersist()
    setAuthoringProjectId(bookId || '')
    void synchronizeWorldbook(nextBook, bookId)
    if (shouldRefreshAssetInbox()) refreshAssetInbox()
    return nextBook
  }

  function openBook(bookId, { fromInitialLoad = false, chapterId = '', empty = false } = {}) {
    const book = activateBook(bookId)
    if (!book) {
      if (fromInitialLoad) clearEditorDocument()
      return false
    }
    chapters.value = book.chapters || []
    const requestedChapter = chapterId ? chapters.value.find(chapter => String(chapter.id) === String(chapterId)) : null
    if (!empty && (requestedChapter || (!chapterId && chapters.value.length > 0))) {
      if (!selectChapter(requestedChapter?.id || chapters.value[0].id)) return false
    } else {
      pendingActivationBoundary = false
      clearEditorDocument()
      if (chapterId && !requestedChapter && !empty) notify('指定章节已不存在或不属于这本书，请从目录重新选择。')
    }
    markSaved()
    return true
  }

  function selectBook(bookId, options = {}) {
    if (!canSwitchProject(bookId)) { notify('请先完成或停止当前任务再切换作品'); return false }
    if (pendingGhostAdoption.value) {
      notify('推演正文尚未保存，请先重试保存或留在当前章节')
      return false
    }
    if (blockPreview.value) {
      notify('推演草稿尚未处理，请先采用或丢弃')
      return false
    }
    cancelWritingAgent()
    dismissAuxiliary()
    closeBlockComposer()
    if (!openBook(bookId, options)) return false
    closeChapterDrawer()
    return true
  }

  function consumeActivationBoundary() {
    if (!pendingActivationBoundary) return false
    pendingActivationBoundary = false
    return true
  }

  return {
    loadBooks,
    acceptPageBooks,
    refreshChapterForSelection,
    persistDesktopAssistantEdit,
    saveBooks,
    ensureInitialBookSelection,
    activateBook,
    openBook,
    selectBook,
    consumeActivationBoundary
  }
}
