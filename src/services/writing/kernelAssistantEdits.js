import { desktopManuscript, manuscriptText } from './desktopManuscript.js'
import { kernelOutline } from './kernelBookMetadata.js'
import { chapterNotesEdit } from './kernelChapterNotes.js'
import { kernelRequest, replaceKernelBook } from './kernelWritingBook.js'
import { kernelObjectEdit } from '../worldbook/kernelWorldbook.js'
import { countWritingText } from '../../../shared/writingTextMetrics.js'

const find = (rows, id) => rows?.find(row => row.id === id)
const targetIds = (changes, kind) => new Set(changes.filter(row => row.kind === kind).map(row => row.targetId))

// Core compares the entire created entity, including host-only fields. After
// a reload Core sees a rehydrated editor document. Match the original bytes
// and chapter title first, then rebind only that exact creation.
export function hydrateCreationReceipts(proposal, { book, worldbook }) {
  const changes = proposal.receipt.changes.map(row => {
    if (!row.createdHash || !row.created) return row
    const chapter = row.kind === 'chapter'
    const entity = find(chapter ? book.chapters : worldbook?.entries, row.targetId)
    if (entity?.kernelSourceHash !== row.createdHash || (chapter && entity.title !== row.title)) return row
    return { ...row, afterEntity: JSON.stringify(entity) }
  })
  return { ...proposal, receipt: { ...proposal.receipt, changes } }
}

function prepareChapter(bookId, original, updated, change) {
  const chapterId = change.targetId
  if (!original && updated && change.operation === 'create') return {
    chapterId, action: 'create', expectedHash: null, title: updated.title,
    text: manuscriptText(updated), afterChapterId: change.afterChapterId || undefined
  }
  const file = desktopManuscript({ action: 'read', bookId, projectId: bookId, chapterId })
  if (!file || !original || file.contentHash !== original.kernelSourceHash || file.title !== original.title ||
    manuscriptText(original).replace(/\n+$/u, '') !== file.text.replace(/\n+$/u, '')) {
    throw new Error('原稿文件已变化，请重新打开相关章节后再采用。')
  }
  const version = { chapterId, expectedHash: file.contentHash, expectedTitle: file.title, expectedPath: file.relativePath }
  if (!updated && change.created) return { ...version, action: 'delete' }
  if (!updated) throw new Error('章节已移除。')
  const text = manuscriptText(updated)
  const normalized = manuscriptText(original) === text ? file.text : text
  return { ...version, action: 'save', title: updated.title,
    ...chapterNotesEdit(original, updated, normalized !== file.text), keepText: normalized === file.text,
    text: file.originalNewline === '\r\n' ? normalized.replace(/\n/gu, '\r\n') : normalized }
}

export function commitKernelAssistantEdit(before, after, changes, options, updateFile) {
  const { receipt, expectedHash, beforeWorldbook, worldbook, proposalId, projectId } = options
  if (projectId !== before.id || projectId !== after.id) throw new Error('作品已切换。')
  const chapters = [...targetIds(changes, 'chapter')].map(id => prepareChapter(projectId,
    find(before.chapters, id), find(after.chapters, id), changes.find(row => row.kind === 'chapter' && row.targetId === id)))
  const objects = [...targetIds(changes, 'worldbook')].map(id =>
    kernelObjectEdit(find(beforeWorldbook?.entries, id), find(worldbook?.entries, id))).filter(Boolean)
  const outline = changes.some(row => row.kind === 'outline') ? kernelOutline(after, before.kernelOutlineHash) : undefined
  const saved = kernelRequest('assistant.commit', { id: proposalId, payload: receipt, expectedHash, chapters, objects, outline }, projectId)
  if (saved.outlineHash) after.kernelOutlineHash = saved.outlineHash
  if (saved.orderHash) after.kernelOrderHash = saved.orderHash
  for (const row of receipt.receipt.changes) {
    if (!row.created || row.createdHash) continue
    if (row.kind === 'chapter') row.createdHash = saved.chapters.find(item => item.chapterId === row.targetId)?.contentHash
    if (row.kind === 'worldbook') row.createdHash = find(saved.objects, row.targetId)?.contentHash
  }
  for (const row of saved.chapters) {
    const chapter = find(after.chapters, row.chapterId)
    if (!chapter) { updateFile(row.chapterId, null); continue }
    chapter.kernelSourceHash = row.contentHash
    if ('notesHash' in row) chapter.kernelNotesHash = row.notesHash
    const edit = chapters.find(change => change.chapterId === row.chapterId)
    const text = edit.text.replace(/\r\n?/gu, '\n')
    chapter.wordCount = countWritingText(text)
    // Layout of a new TXT chapter is derived by the host. Hydrate it from
    // the committed manuscript when selected, like a newly opened chapter.
    if (edit.action === 'create' && row.layout?.indentedTxt) {
      chapter.content = ''
      delete chapter.editorDocument
      updateFile(row.chapterId, null)
    } else updateFile(row.chapterId, { ...row, projectId, text, originalNewline: row.layout?.newline || (edit.text.includes('\r\n') ? '\r\n' : '\n') })
  }
  replaceKernelBook(after)
  return saved
}
