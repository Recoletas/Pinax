import { bindDesktopWorkspace, closeWorkspace, requireWorkspace } from '../storage/workspaceBinding.js'
import { desktopManuscript } from './desktopProjectBridge.js'

let catalog
const copy = value => JSON.parse(JSON.stringify(value))

export function activeKernelWritingBookId() {
  const binding = requireWorkspace()
  if (binding.storage !== 'data-kernel') throw projectChanged()
  return binding.projectId
}

function projectChanged() {
  return Object.assign(new Error('当前作品已切换，请重新打开原作品。'), { code: 'PROJECT_CHANGED' })
}

export const kernelWritingDomains = () => catalog?.kernelDomains || []
export const kernelWritingBookTitle = () => catalog?.title || ''

export function closeWritingWorkspace() {
  closeWorkspace()
  catalog = undefined
}

// The router reads the book list as soon as it is installed.
export function openWritingWorkspace(active) {
  closeWritingWorkspace()
  if (active === null) return
  if (!active) throw Object.assign(new Error('项目桥未返回项目状态。'), { code: 'DESKTOP_IO_FAILED' })
  if (active.storage === 'data-kernel') {
    const books = desktopManuscript({ action: 'catalog', directory: active.directory })
    const book = books?.find(row => row.id === active.projectId && row.storage === active.storage)
    if (!book) throw Object.assign(new Error('无法读取作品章序。'), { code: 'INVALID_CHAPTER_ORDER' })
    catalog = copy(book)
  }
  bindDesktopWorkspace(active)
}

export function readKernelWritingBooks() {
  if (activeKernelWritingBookId() !== catalog?.id) throw projectChanged()
  return [copy(catalog)]
}

export function updateKernelChapter(book, chapterId, chapter) {
  if (activeKernelWritingBookId() !== book.id) throw projectChanged()
  const index = catalog.chapters.findIndex(row => row.id === chapterId)
  if (chapter && index < 0) catalog.chapters.push(copy(chapter))
  else if (chapter) catalog.chapters[index] = copy(chapter)
  else if (index >= 0) catalog.chapters.splice(index, 1)
  else return false
  catalog.updatedAt = book.updatedAt
  if (book.kernelOrderHash) catalog.kernelOrderHash = book.kernelOrderHash
  return true
}

export function kernelRequest(action, args, projectId = activeKernelWritingBookId()) {
  if (activeKernelWritingBookId() !== projectId) throw projectChanged()
  // Proposals and drafts can contain nested Vue proxies.
  return desktopManuscript({ action, projectId, bookId: projectId, args: copy(args) })
}

export function replaceKernelBook(book) {
  if (activeKernelWritingBookId() !== book?.id || book.storage !== 'data-kernel') throw projectChanged()
  catalog = copy(book)
}
