import { createWritingBookRecord, loadWritingBooks, publishWritingBooks } from "../../writing/writingBooksRepository.js"
import { persistAssistantEdits } from "../../storage/assistantEditJournal.js"
import { getItem, STORAGE_KEYS } from "../../../composables/useStorage.js"
import { sha256Hex } from "../../../../shared/collaboration/canonicalJson.js"

export const GLOBAL_ASSISTANT_SCOPE = 'pinax-workspace-assistant'
export const WORKSPACE_SURFACES = Object.freeze({ writing: 'authoring', illustration: 'authoring', map: 'settings-world-map', online: 'online-experience', settings: 'settings-structured', sources: 'settings-sources', comics: 'comics', video: 'prose-essay', roleplay: 'experience' })

export const INDEPENDENT_WORKSPACE_SURFACES = new Set(['settings', 'sources', 'comics', 'video', 'roleplay', 'map', 'online'])

export function createGlobalWorkspaceActions({ selectProject, selectedBookId } = {}) {
  return async (input, { taskId, callId, signal } = {}) => {
    if (signal?.aborted) throw signal.reason || new Error('任务已停止。')
    if (input?.action === 'list_projects') return { ok: true, projects: loadWritingBooks().map(({ id, title }) => ({ bookId: id, title })) }
    if (input?.action === 'create_project') {
      const title = String(input.title || '').trim()
      if (!title) return { ok: false, error: '请提供作品名称。' }
      if (!taskId || !callId) throw new Error('创建操作缺少任务标识。')
      const receiptKey = `assistant_workspace_receipt:${sha256Hex(JSON.stringify([taskId, callId]))}`
      const fingerprint = sha256Hex(JSON.stringify([title, String(input.description || '')]))
      const saved = getItem(receiptKey, null)
      if (saved) {
        if (saved.fingerprint !== fingerprint) return { ok: false, error: '这次操作编号已用于不同的创建请求，不会重复创建。' }
        if (!loadWritingBooks().some(book => book.id === saved.result.bookId)) return { ok: false, error: '这次操作创建的作品已被删除，不会自动重建。' }
        selectProject(saved.result.bookId)
        return saved.result
      }
      const book = createWritingBookRecord({ title, description: String(input.description || '') })
      const now = new Date().toISOString()
      book.chapters = [{ id: `chapter-${crypto.randomUUID()}`, title: '第一章', content: '', contentFormat: 'md', outlineItems: [], wordCount: 0, createdAt: now, updatedAt: now }]
      const books = [...loadWritingBooks(), book]
      const result = { ok: true, bookId: book.id, title: book.title, chapterId: book.chapters[0].id, appliesTo: 'next_turn', navigation: { surface: 'writing', bookId: book.id } }
      // The receipt and the real book commit together. A dropped HTTP reply must
      // not turn retrying this tool call into a second book.
      persistAssistantEdits([{ key: STORAGE_KEYS.WRITING_BOOKS, after: books }, { key: receiptKey, after: { fingerprint, result } }], `workspace-${taskId}-${callId}`)
      publishWritingBooks(books)
      selectProject(book.id)
      return result
    }
    const bookId = String(input?.bookId || selectedBookId() || '')
    if (input?.action === 'open_surface' && input.surface === 'models') return { ok: true, navigation: { surface: 'models' } }
    if (input?.action === 'open_surface' && !bookId && INDEPENDENT_WORKSPACE_SURFACES.has(input.surface)) return { ok: true, navigation: { surface: input.surface } }
    const book = loadWritingBooks().find(item => String(item.id) === bookId)
    if (!book) return { ok: false, error: '请先选择或创建作品。' }
    if (input.action === 'select_project') {
      selectProject(bookId)
      return { ok: true, bookId, title: book.title, appliesTo: 'next_turn' }
    }
    if (input.action === 'open_surface' && WORKSPACE_SURFACES[input.surface]) return { ok: true, navigation: { surface: input.surface, bookId } }
    return { ok: false, error: '未知工作区操作。' }
  }
}
