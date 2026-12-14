import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { createDesktopProjectRepository } from '../services/storage/desktopProjectRepository.js'
import { enterDesktopWorkspace, leaveDesktopWorkspace } from '../services/writing/desktopWorkspace.js'

// Inactive projects are shortcuts on the shelf. They must never be passed to
// the writing repository, which only manages the currently open directory.
export function useDesktopBookshelf(router) {
  const repository = globalThis.pinaxDesktop?.project?.listRecent
    ? createDesktopProjectRepository(globalThis.pinaxDesktop) : null
  const registry = ref(null)
  const notice = ref('')
  const busy = ref(false)
  let sequence = 0
  const activeProject = computed(() => registry.value?.projects.find(row => row.active))
  const projects = computed(() => (registry.value?.projects || []).filter(row => !row.active).map(row => ({
    id: 'directory-' + row.key, title: row.name, projectKey: row.key, directory: row.directory,
    lastUsedAt: Date.parse(row.lastOpenedAt)
  })))
  const recentProjects = computed(() => projects.value.map(book => ({
    bookId: book.id, bookTitle: book.title, key: book.id, projectKey: book.projectKey,
    directory: book.directory, available: true, lastUsedAt: book.lastUsedAt
  })))

  async function refresh() {
    if (!repository || busy.value) return
    const current = ++sequence
    try {
      const result = await repository.listRecent()
      if (current !== sequence) return
      registry.value = result
      notice.value = result.notice || ''
    } catch (error) {
      if (current !== sequence) return
      registry.value = null
      notice.value = error.message
    }
  }
  async function openProject(key) {
    if (!repository || busy.value) return
    ++sequence
    busy.value = true
    notice.value = ''
    try {
      if (!await leaveDesktopWorkspace(router)) return
      enterDesktopWorkspace(await repository.reopen(key))
    } catch (error) {
      notice.value = error.code === 'DESKTOP_STALE_REVISION' ? error.message
        : '无法打开这个项目，请检查目录是否存在或已被其他窗口占用。'
    } finally { busy.value = false }
  }
  async function forgetProject(key) {
    if (!repository || !registry.value || busy.value) return
    ++sequence
    busy.value = true
    try {
      registry.value = await repository.forget(key, registry.value.contentHash)
      notice.value = ''
    } catch (error) {
      busy.value = false
      await refresh()
      notice.value = error.code === 'DESKTOP_STALE_REVISION' ? '书架已更新，请重新选择要移除的项目。' : error.message
    } finally { busy.value = false }
  }

  if (repository) {
    onMounted(() => { void refresh(); window.addEventListener('focus', refresh) })
    onBeforeUnmount(() => { ++sequence; window.removeEventListener('focus', refresh) })
  }
  return { activeProject, projects, recentProjects, notice, busy, openProject, forgetProject }
}
