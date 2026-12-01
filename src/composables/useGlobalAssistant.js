import { computed, inject, onScopeDispose, provide, ref, shallowRef, unref, watch } from "vue"
import { createAuthoringKnowledgeAssistant } from "./useAuthoringKnowledgeAssistant.js"
import { createAuthoringAssistantConversationStore } from "../services/agents/authoring/authoringAssistantConversationStore.js"
import { createAuthoringStoryAgent } from "../services/agents/storyagent/authoringIntegration.js"
import { createStoryAgentEngine } from "../services/agents/storyagent/agentEngine.js"
import { createPiNarrativeAgentBridge } from "../services/agents/storyagent/piNarrativeAgentBridge.js"
import { buildAssistantWorkspaceItems } from "../services/agents/storyagent/assistantWorkspaceContext.js"
import { createGlobalWorkspaceActions, GLOBAL_ASSISTANT_SCOPE, WORKSPACE_SURFACES, INDEPENDENT_WORKSPACE_SURFACES } from "../services/agents/storyagent/globalWorkspaceActions.js"
import { loadWritingBooks, publishWritingBooks, saveWritingBooksDurable, subscribeWritingBooks } from "../services/writing/writingBooksRepository.js"
import { getChapterMarkdown } from "../services/writing/writingDocumentSchema.js"
import { listOutlineNodes } from "../services/writing/projectOutlineRepository.js"
import { readWorldbookSnapshot, useWorldStore } from "../stores/worldStore.js"
import { normalizeAssistantPermission } from "../../shared/assistantPermission.js"
import { requestAssistantPolicy } from "../services/agents/storyagent/assistantPolicyClient.js"
import { getItem, setItem } from "./useStorage.js"
import { useSettingsPopup } from "./useSettingsPopup.js"

import { GLOBAL_ASSISTANT_CONTEXT as KEY } from "./globalAssistantContext.js"
export const useGlobalAssistant = () => inject(KEY, null)
const value = input => typeof input === 'function' ? input() : unref(input)

export function provideGlobalAssistant({ router }) {
  const books = shallowRef(loadWritingBooks())
  const savedTarget = getItem('pinax_global_assistant_target', {}) || {}
  const selectedBookId = ref(books.value.some(book => String(book.id) === savedTarget.bookId) ? savedTarget.bookId : '')
  const chapterId = ref(String(savedTarget.chapterId || ''))
  const lease = shallowRef(null)
  const engines = new Map()
  const settings = useSettingsPopup()
  const stopBooks = subscribeWritingBooks(({ books: next }) => { books.value = next || [] })
  onScopeDispose(stopBooks)
  watch([selectedBookId, chapterId], ([bookId, chapter]) => setItem('pinax_global_assistant_target', { bookId, chapterId: chapter }))
  const selectedBook = computed(() => books.value.find(book => String(book.id) === selectedBookId.value) || null)
  const executionProjectId = () => selectedBook.value?.id || GLOBAL_ASSISTANT_SCOPE
  function selectProject(id, chapter = '') {
    if (id && !books.value.some(book => String(book.id) === String(id))) return false
    selectedBookId.value = String(id || '')
    chapterId.value = String(chapter || '')
    return true
  }
  const workspaceActions = createGlobalWorkspaceActions({ selectProject, selectedBookId: () => selectedBookId.value })
  function wrap(engine) {
    return { ...engine,
      async healthz(options) {
        const health = await engine.healthz(options)
        if (health?.ok && !health.assistantWorkspaceActions) throw new Error('运行器需要更新以支持全局助手；输入仍已保留。')
        return health
      },
      prepare(input) {
        const prepared = engine.prepare(input)
        prepared.kernel.serialization.blocks.push({ kind: 'workspace-target', title: '工作区目标', text: JSON.stringify({ bookId: prepared.bookId === GLOBAL_ASSISTANT_SCOPE ? null : prepared.bookId, chapterId: prepared.currentChapterId || '' }) })
        prepared.kernel.serialization.blocks.push({ kind: 'workspace-actions', title: '工作区助手', text: '可以通过 workspace_actions 创建作品、列出作品、选择后续对话的目标，或提供工作台入口。尚未选择作品时正常讨论，不要求作者先手动建书。切换目标仅对后续消息生效；本轮目标和已生成候选保持原归属。' })
        return prepared
      },
      run(input) { return engine.run({ ...input, callbacks: { ...input.callbacks, onWorkspaceRequest: workspaceActions } }) },
      resume(input) { return engine.resume({ ...input, callbacks: { ...input.callbacks, onWorkspaceRequest: workspaceActions } }) }
    }
  }
  function headless(bookId, requestedChapter) {
    const key = JSON.stringify([bookId, requestedChapter])
    if (engines.has(key)) return engines.get(key)
    const getBook = () => loadWritingBooks().find(book => String(book.id) === bookId)
    const getChapter = () => requestedChapter ? getBook()?.chapters?.find(chapter => String(chapter.id) === requestedChapter) || null : getBook()?.chapters?.[0] || null
    const world = () => getBook()?.worldbookId ? readWorldbookSnapshot(getBook().worldbookId) : null
    const engine = createAuthoringStoryAgent({ projectId: bookId, getBook, getChapter, getWorldbook: world, readWorldbookSnapshot,
      getLiveText: () => getChapterMarkdown(getChapter()), getNotes: () => [], getOutline: () => listOutlineNodes(bookId),
      persistCurrent: () => Boolean(getBook()), readBooks: loadWritingBooks, saveBooks: saveWritingBooksDurable,
      publishRepository: publishWritingBooks, publishBooks: () => {},
      publishWorldbook: next => useWorldStore().publishPersistedWorldbook(next)
    })
    const wrapped = wrap(engine)
    engines.set(key, wrapped)
    return wrapped
  }
  let emptyPermission = null
  const emptyBase = createStoryAgentEngine({ bridge: createPiNarrativeAgentBridge(), projectId: GLOBAL_ASSISTANT_SCOPE, resolveContext: () => ({
    workspaceProjects: books.value.map(book => ({ id: book.id, title: book.title })),
    workspaceItems: buildAssistantWorkspaceItems(books.value, '', getChapterMarkdown, book => book.worldbookId ? readWorldbookSnapshot(book.worldbookId) : null)
  }) })
  const emptyEngine = wrap({ ...emptyBase,
    destination: () => ({ bookId: GLOBAL_ASSISTANT_SCOPE, chapterId: '' }),
    prepare(input) {
      const prepared = emptyBase.prepare(input)
      prepared.kernel.serialization.blocks = prepared.kernel.serialization.blocks.filter(block => !['workspace', 'manuscript-context', 'writing-context'].includes(block.kind))
      prepared.kernel.serialization.blocks.push({ kind: 'workspace', title: '应用工作区', text: '尚未选择作品。这里可以讨论创作、创建作品或查阅已有作品；没有当前正文，也不把工作区会话当作一本书。已有作品：' + JSON.stringify(books.value.map(({ id, title }) => ({ id, title }))) })
      return prepared
    },
    async authorize(permission, sessionId, prepared, signal) {
      const policy = await requestAssistantPolicy('', normalizeAssistantPermission(permission, { bookId: GLOBAL_ASSISTANT_SCOPE, chapterId: '', sessionId }), { signal })
      emptyPermission = policy
      prepared.permission = policy
      prepared.kernel.serialization.blocks.push({ kind: 'assistant-policy', title: '权限引用', text: JSON.stringify(policy) })
    },
    revokePermission() { if (emptyPermission) { void requestAssistantPolicy('revoke', emptyPermission).catch(() => {}); emptyPermission = null } },
    prepareProposal() { throw new Error('请先通过 workspace_actions 创建或选择作品，再在后续消息中编辑。') }
  })
  function currentEngine() {
    if (!selectedBook.value) return emptyEngine
    if (lease.value && String(value(lease.value.projectId)) === selectedBookId.value) return wrap(lease.value.agentEngine)
    return headless(selectedBookId.value, chapterId.value)
  }
  const engine = new Proxy({}, { get(_, key) {
    if (key === 'capture') return currentEngine
    if (key === 'applyProposal') return (proposal, options) => {
      if (proposal.bookId !== selectedBookId.value) return { ok: false, error: '请先选择这组修改所属的作品，再采纳；建议仍已保留。' }
      return currentEngine().applyProposal(proposal, options)
    }
    const current = currentEngine(), item = current[key]
    return typeof item === 'function' ? item.bind(current) : item
  } })
  const assistant = createAuthoringKnowledgeAssistant({ projectId: GLOBAL_ASSISTANT_SCOPE, executionProjectId, agentEngine: engine,
    conversationStore: createAuthoringAssistantConversationStore({ scope: 'workspace' }),
    onReviewProposal: proposal => lease.value?.onReviewProposal?.(proposal)
  })
  function attach(options) {
    lease.value = options
    watch(() => String(value(options.projectId) || ''), id => { if (id) selectProject(id) }, { immediate: true })
    onScopeDispose(() => { if (lease.value === options) lease.value = null })
    return assistant
  }
  async function openNavigation(navigation) {
    if (navigation?.surface === 'models') { settings.open('models'); return true }
    const name = WORKSPACE_SURFACES[navigation?.surface]
    if (!name || !navigation.bookId && !INDEPENDENT_WORKSPACE_SURFACES.has(navigation.surface)) return false
    if (navigation.bookId && !selectProject(navigation.bookId)) return false
    const result = await router.push({ name, query: { ...(navigation.bookId ? { bookId: navigation.bookId } : {}), ...(name === 'authoring' ? { assistant: 'global', ...(navigation.surface === 'illustration' ? { tool: 'illustrator' } : { view: 'assistant' }) } : {}) } })
    return !result
  }
  const navigationActions = computed(() => assistant.messages.value.flatMap(message => (message.toolResults || []).flatMap(result => {
    if (result.toolName !== 'workspace_actions' || result.isError) return []
    try { const payload = JSON.parse(result.result?.content?.[0]?.text || '{}'); return payload.navigation ? [{ id: result.callId, ...payload.navigation }] : [] } catch { return [] }
  })))
  const api = { openLegacy: () => selectedBookId.value && router.push({ name: 'authoring', query: { bookId: selectedBookId.value, view: 'assistant', assistant: 'project' } }), shouldAttach: () => router.currentRoute.value.query.assistant !== 'project', assistant, books, selectedBook, selectedBookId, chapterId, selectProject, attach, navigationActions, openNavigation,
    open: async (bookId = '') => { if (bookId) selectProject(bookId); return router.push({ name: 'assistant' }) },
    canLeave: () => !assistant.agentState.value.adoptionBusy && !(assistant.busy.value && lease.value)
  }
  provide(KEY, api)
  return api
}
