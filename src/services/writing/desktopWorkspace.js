import { createDesktopProjectRepository } from '../storage/desktopProjectRepository.js'
import { closeWritingWorkspace } from './kernelWritingBook.js'
import { workspaceBinding } from '../storage/workspaceBinding.js'

export function supportsDesktopProjects() {
  return workspaceBinding().storage !== 'browser'
}

// Opening from the embedded library must run the editor's save and busy
// guards while the native connection still belongs to the outgoing work.
export async function leaveDesktopWorkspace(router) {
  if (router.currentRoute.value.name === 'welcome') return true
  const failure = await router.push({ name: 'welcome' })
  return !failure && router.currentRoute.value.name === 'welcome'
}

export async function importDesktopBook(book, materials = []) {
  const project = createDesktopProjectRepository(globalThis.pinaxDesktop)
  const directory = await project.chooseDirectory()
  if (!directory) return null
  const documents = []
  for (const item of materials || []) {
    const file = await item.file()
    documents.push({ name: item.name, bytes: new Uint8Array(await file.arrayBuffer()) })
  }
  return project.create({ directory, name: book.title, initial: {
    chapters: book.chapters.map(row => ({ title: row.title, text: row.content })),
    manuscriptLanguage: book.manuscriptLanguage, documents
  } })
}

// The desktop router uses a hash. Re-enter through the gate in the same
// window so no in-memory tabs, drafts or assistant state cross projects.
export function enterDesktopWorkspace(active) {
  closeWritingWorkspace()
  const target = new URL(globalThis.location.href)
  target.hash = active.storage === 'data-kernel' ? '/authoring?bookId=' + encodeURIComponent(active.projectId) : '/'
  globalThis.history.replaceState(null, '', target.href)
  globalThis.location.reload()
}
