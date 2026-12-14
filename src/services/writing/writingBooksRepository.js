import { createWritingBookRepository } from '@pinax/core/usecases/writingBookRepository'
import { readCommittedItem, recoverAssistantEdits, writeCommittedItem } from '../storage/assistantEditJournal.js'
import { readBookSnapshot, readLayeredChapter, writeChapterChange } from '../storage/writingStorageCodec.js'
import { normalizeManuscriptLanguage } from '../../../shared/writingLanguage.js'
import { STORAGE_KEYS } from '../../composables/useStorage'
import { mutationFailure, mutationSuccess, storageWriteFailure } from '../storage/durableMutationResult'
import { requireWorkspace, workspacePort } from '../storage/workspaceBinding.js'
import { withWritingBooksLock } from '../storage/writingBooksLock.js'
import { kernelDetailChanges, readKernelBookDetails, saveKernelMetadata } from './kernelBookMetadata.js'
import { readKernelWritingBooks } from './kernelWritingBook.js'

const normalizeBooks = rows => Array.isArray(rows) ? rows.map(normalizeWritingBook).filter(Boolean) : []
const key = STORAGE_KEYS.WRITING_BOOKS
// A restored copy has the same IDs and hashes. Carry its opening context on
// the in-memory snapshot only. JSON exports and model inputs omit symbol keys.
const source = Symbol('writing workspace')

function localBooks(owner) {
  return {
    read: () => readCommittedItem(key),
    save: books => writeCommittedItem(key, books),
    readDetails: id => findWritingBook(loadWritingBooksSnapshot(), id),
    updateDetails: (opened, fields) => withWritingBooksLock(() => {
      requireWorkspace(owner)
      return updateWritingBook(opened.id, current => {
        for (const [field, value] of Object.entries(fields)) {
          const latest = JSON.stringify(current[field])
          if (latest !== JSON.stringify(opened[field]) && latest !== JSON.stringify(value)) return false
        }
        return fields
      })
    }),
    snapshot() {
      recoverAssistantEdits()
      return readCommittedItem(key, () => readBookSnapshot(localStorage, normalizeBooks), normalizeBooks)
    },
    chapter(bookId, chapterId, select) {
      recoverAssistantEdits()
      return readCommittedItem(key, () => {
        const chapter = readLayeredChapter(localStorage, bookId, chapterId)
        return chapter === undefined ? select(loadWritingBooks()) : chapter
      }, select)
    },
    change: change => writeChapterChange(localStorage, change, normalizeWritingBook)
  }
}

const booksPort = workspacePort({
  local: localBooks,
  kernel: owner => ({
    read: () => readKernelWritingBooks().map(book => ({ ...book, [source]: owner })),
    save: saveKernelMetadata,
    readDetails: async id => id === owner.projectId ? { ...await readKernelBookDetails(owner), [source]: owner } : null,
    updateDetails: (opened, fields) => updateWritingBook(opened.id, latest => ({
      ...kernelDetailChanges(opened, latest, fields), [source]: opened[source]
    })),
    snapshot: loadWritingBooks,
    chapter: (_bookId, _chapterId, select) => select(loadWritingBooks()),
    change() { throw Object.assign(new Error('请通过原稿文件保存章节。'), { code: 'UNSUPPORTED_BOOK_CHANGE' }) }
  }),
  unavailable: () => ({
    read: () => [], snapshot: () => [], chapter: () => null,
    change: () => requireWorkspace()
  })
})

export async function loadWritingBookDetails(bookId) {
  requireWorkspace()
  return booksPort().readDetails(bookId)
}

export function updateWritingBookDetails(opened, fields) {
  requireWorkspace(opened[source])
  return booksPort().updateDetails(opened, fields)
}

function saveBooks(_key, books) {
  try {
    const owner = requireWorkspace()
    if (books.some(book => book?.storage === 'data-kernel' && book[source] !== owner)) {
      return mutationFailure('PROJECT_CHANGED', { message: '这份资料来自另一个工作区，请重新打开原作品。' })
    }
    return booksPort().save(books)
  } catch (error) {
    return mutationFailure(error.code || 'storage-write-failed', {
      resource: 'writing-books', message: error.message, details: error.details
    })
  }
}

export const {
  normalizeWritingBook, loadWritingBooks, saveWritingBooksDurable, publishWritingBooks, saveWritingBooks,
  findWritingBook, createWritingBookRecord, updateWritingBook, renameWritingBook, deleteWritingBook,
  subscribeWritingBooks, currentWritingBooksRevision
} = createWritingBookRepository({
  getItem: () => booksPort().read(), setItem: saveBooks, writingBooksKey: key,
  normalizeManuscriptLanguage, mutationFailure, mutationSuccess, storageWriteFailure, recoverAssistantEdits
})

export function loadWritingBooksSnapshot() {
  return booksPort().snapshot()
}

export function loadWritingChapter(bookId, chapterId) {
  return booksPort().chapter(bookId, chapterId, books =>
    findWritingBook(books, bookId)?.chapters?.find(row => String(row.id) === String(chapterId)) || null)
}

export function persistWritingChapterChange(change) {
  return booksPort().change(change)
}
