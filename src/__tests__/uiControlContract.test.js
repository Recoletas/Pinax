import { describe, it, expect, vi } from 'vitest'
import { createApp, defineComponent, effectScope, nextTick, reactive, ref } from 'vue'
import { flushPromises, mount, shallowMount } from '@vue/test-utils'
import { createMemoryHistory, createRouter, routerKey } from 'vue-router'
import { getProfileTemplate, profileFromEntry } from '../services/worldbook/entryProfileTemplates.js'
import { settingAliases, settingDeletionImpact } from '../services/worldbook/settingWorkspaceModel.js'
import { trapFocusWithin } from '../composables/useTransientLayer'
import { validateWritingLockedSegments, normalizeWritingCandidates } from '../../shared/writingCandidateContract.js'
import { normalizeWritingTypography } from '../stores/writingTypographyStore.js'
import { useAuthoringFirstRun } from '../composables/useAuthoringFirstRun.js'
import { normalizeWorkspaceLayout, normalizeWorkspaceResource, workspaceResourceKey } from '../services/workspace/workspaceViewContract.js'
import { writingChapterRowLabel } from '../services/writing/writingChapterLabels.js'
import { createDirectory, readDirectory, directoryRows, directoryResourceKey, moveDirectoryRow, DIRECTORY_PREFIX } from '../services/workspace/projectDirectory.js'
import { sourceChunkLocator } from '../services/workspace/sourceChunkLocator.js'
import { provideComposableWorkspace } from '../composables/useWorkspaceHost.js'
import { createAuthoringKnowledgeAssistant } from '../composables/useAuthoringKnowledgeAssistant.js'
import { ASSISTANT_STOP_MESSAGES, AUTHORING_ASSISTANT_CONVERSATION_PREFIX, createAuthoringAssistantConversationStore } from '../services/agents/authoring/authoringAssistantConversationStore.js'
import { createWorkspaceExtensionRegistry, workspaceExtensions } from '../services/workspace/workspaceExtensions.js'
import { generateWritingNames } from '../services/writing/writingNameGenerator.js'
import { selectRecentWorkspaceBooks } from '../services/workspace/workspaceRecentHistory.js'
import { groupWorkspaceProjectTabs, resolveRouteIntent } from '../services/workspace/workspaceTabContract.js'
import {
  createWritingDocument,
  editorContentToWritingDocument,
  getWritingDocumentMarkdown,
  validateWritingDocument,
  writingDocumentToEditorContent
} from '../services/writing/writingDocumentSchema.js'
import { getAuthoringIllustrationSourceRefs } from '../services/agents/authoring/authoringIllustrationActions.js'
import {
  buildAuthoringEntityEntry,
  createAuthoringEntityEntryCommand,
  createAuthoringEntitySelection,
  createAuthoringEntitySelectionReceipt,
  findAuthoringEntitySelectionConflicts
} from '../services/authoring/authoringEntitySelection.js'

async function checkInFlightPermissions(host, workspaceRoute) {
  let finishHealth
  const health = new Promise(resolve => { finishHealth = resolve })
  let writes = 0
  let authorizations = 0
  let revocations = 0
  const permissions = []
  let waitForRun = null
  let runStarted = null
  let preparedRequests = 0
  const requestEngine = {
    prepare: () => { preparedRequests++; return { bookId: 'guard-book', currentChapterId: 'chapter-a' } },
    permissionContext: () => ({ bookId: 'guard-book', currentChapterId: 'chapter-a' }),
    destination: () => ({ bookId: 'guard-book', chapterId: 'chapter-a' }),
    healthz: () => health,
    authorize: async permission => { authorizations++; permissions.push(JSON.parse(JSON.stringify(permission))) },
    revokePermission: () => { revocations++ },
    prepareProposal: async input => ({ id: 'background-proposal', bookId: 'guard-book', status: 'pending', changes: input.changes }),
    run: async ({ callbacks, signal }) => {
      callbacks.onTask({ taskId: 'background-task', bookId: 'guard-book' })
      runStarted?.(signal)
      if (waitForRun) await waitForRun
      return { ok: true, finalContent: '后台建议', finalToolResults: [
        { toolName: 'submit_edit_proposals', result: { content: [{ type: 'text', text: JSON.stringify({ ok: true, changes: [{ kind: 'chapter', targetId: 'chapter-a', field: 'content', operation: 'replace', before: '原段落', after: '新段落' }] }) }] } },
        { toolName: 'complete_assistant_task', result: { content: [{ type: 'text', text: JSON.stringify({ ok: true, intent: 'edit', outcome: 'proposal', message: '后台建议' }) }] } }
      ] }
    },
    resume: input => requestEngine.run(input),
    cancel: async () => true,
    applyProposal: async () => { writes++; return { ok: true } }
  }
  const editorScope = effectScope()
  const assistant = editorScope.run(() => host.attachAssistant({ projectId: ref('guard-book'), agentEngine: requestEngine }))
  expect(await assistant.setAgentPermission({ mode: 'auto' })).toBe(true)
  expect(preparedRequests).toBe(0)
  expect(authorizations).toBe(0)
  const pending = assistant.ask({ question: '修改原章' })
  expect(assistant.busy.value).toBe(true)
  expect(await assistant.setAgentPermission({ mode: 'review', scope: 'book' })).toBe(true)
  expect(authorizations).toBe(0)
  expect(revocations).toBe(0)
  expect(assistant.agentState.value.permissionPending).toBe(true)
  // Switching visible tools keeps the shell request owner and its task.
  expect(await host.openAt({ type: 'sources', bookId: 'guard-book' }, 'main')).toBe(true)
  expect(assistant.busy.value).toBe(true)
  expect(host.hide()).toBe(true)
  expect(assistant.busy.value).toBe(true)
  expect(await host.prepareLeave({ name: 'materials', query: { bookId: 'guard-book' } }, workspaceRoute)).toBe(true)
  expect(await host.prepareLeave({ name: 'welcome', query: {} }, workspaceRoute)).toBe(false)
  workspaceRoute.name = 'materials'
  editorScope.stop()
  expect(host.assistantSummary.value.label).toBe('助手运行中')
  finishHealth({ ok: true, assistantProtocolVersion: 2, assistantNarrativeExchange: true, assistantNativeSession: true })
  expect(await pending).toBe(true)
  expect(permissions[0]).toMatchObject({ mode: 'auto', scope: 'current' })
  expect(assistant.agentState.value.permission).toMatchObject({ mode: 'review', scope: 'book' })
  expect(assistant.agentState.value.permissionPending).toBe(false)
  expect(writes).toBe(0)
  expect(assistant.messages.value.at(-1).proposal.bookId).toBe('guard-book')
  expect(host.assistantSummary.value.label).toBe('助手有新结果')
  expect(await assistant.applyAgentProposal()).toBe(false)
  const renewedScope = effectScope()
  const renewed = renewedScope.run(() => host.attachAssistant({ projectId: ref('guard-book'), agentEngine: { ...requestEngine, healthz: async () => ({ ok: true, assistantProtocolVersion: 2, assistantNarrativeExchange: true, assistantNativeSession: true }) } }))
  expect(renewed.messages.value.at(-1).text).toBe('后台建议')
  expect(renewed.reviewProposal(renewed.messages.value.at(-1).id)).toBe(true)
  expect(await renewed.applyAgentProposal()).toBe(true)
  expect(writes).toBe(1)
  expect(authorizations).toBe(2)
  expect(permissions.at(-1)).toMatchObject({ mode: 'review', scope: 'book' })
  let finishRun
  waitForRun = new Promise(resolve => { finishRun = resolve })
  const started = new Promise(resolve => { runStarted = resolve })
  const secondRequest = renewed.ask({ question: '按新范围讨论' })
  const runSignal = await started
  const grantedCount = authorizations
  const revokedCount = revocations
  expect(permissions.at(-1)).toMatchObject({ mode: 'review', scope: 'book' })
  expect(await renewed.setAgentPermission({ mode: 'auto', scope: 'selected', chapterIds: ['chapter-b'] })).toBe(true)
  expect(renewed.agentState.value.permissionPending).toBe(true)
  expect(authorizations).toBe(grantedCount)
  expect(revocations).toBe(revokedCount)
  expect(runSignal.aborted).toBe(false)
  const liveReply = renewed.messages.value.at(-1)
  liveReply.proposal = { id: 'visible-while-running', bookId: 'guard-book', status: 'pending', changes: [{ kind: 'chapter', targetId: 'chapter-a', field: 'content', operation: 'append', before: '', after: '已完成候选。' }] }
  expect(liveReply.status).toBe('running')
  expect(renewed.reviewProposal(liveReply.id)).toBe(true)
  expect(renewed.proposalReview.value.id).toBe('visible-while-running')
  expect(await renewed.applyAgentProposal()).toBe(false)
  expect(runSignal.aborted).toBe(false)

  expect(renewed.agentState.value.taskId).toBe('background-task')
  finishRun()
  expect(await secondRequest).toBe(true)
  expect(writes).toBe(1) // Switching to auto cannot apply a review-mode turn.
  expect(renewed.messages.value.at(-1)).toMatchObject({ status: 'completed', taskId: 'background-task', proposal: { bookId: 'guard-book' } })
  expect(renewed.agentState.value.permissionPending).toBe(false)
  expect(await renewed.setAgentPermission({ scope: 'current' })).toBe(true)
  waitForRun = new Promise(resolve => { finishRun = resolve })
  const autoStarted = new Promise(resolve => { runStarted = resolve })
  const autoRequest = renewed.ask({ question: '按原授权自动修改' })
  await autoStarted
  expect(await renewed.setAgentPermission({ mode: 'read' })).toBe(true)
  finishRun()
  expect(await autoRequest).toBe(true)
  expect(writes).toBe(2) // In-flight auto adoption keeps its captured grant.
  expect(permissions.at(-1)).toMatchObject({ mode: 'auto', scope: 'current' })
  waitForRun = null
  expect(await renewed.ask({ question: '下一轮只读' })).toBe(true)
  expect(permissions.at(-1)).toMatchObject({ mode: 'read', scope: 'current' })
  expect(writes).toBe(2)
  renewedScope.stop()
}

async function checkPermissionMenu() {
  const { default: Permissions } = await import('../components/authoring/AuthoringAssistantPermissions.vue')
  const agentState = ref({ currentChapterId: 'two', permission: { mode: 'auto', scope: 'current', chapterIds: [], worldbook: true, outline: true } })
  const updates = []
  const assistant = {
    agentState,
    agentChapterOptions: () => [{ id: 'one', title: '第一章' }, { id: 'two', title: '第二章' }],
    agentContext: () => { throw new Error('Permission controls must not assemble full context') },
    setAgentPermission: patch => { updates.push(patch); agentState.value.permission = { ...agentState.value.permission, ...patch }; return true }
  }
  const panel = mount(Permissions, { props: { assistant } })
  const second = mount(Permissions, { props: { assistant } })
  const button = label => panel.findAll('button').find(item => item.text() === label)
  try {
    expect(panel.find('select').exists()).toBe(false)
    expect(panel.findAll('input[type="checkbox"]')).toHaveLength(0)
    await button('全部章节').trigger('click')
    expect(updates.at(-1)).toEqual({ scope: 'book', canCreateChapter: true })
    await button('自定义').trigger('click')
    expect(panel.findAll('.assistant-permissions__chapters input').every(item => item.element.checked)).toBe(true)
    expect(second.find('.assistant-permissions__custom').exists()).toBe(false)
    await panel.findAll('.assistant-permissions__chapters input')[1].setValue(false)
    expect(updates.at(-1)).toEqual({ scope: 'selected', chapterIds: ['one'] })
    agentState.value.permissionPending = true
    await nextTick()
    expect(panel.get('[role="status"]').text()).toBe('下次发送生效')
    await button('当前章节').trigger('click')
    expect(updates.at(-1)).toEqual({ scope: 'current', canCreateChapter: false })
    await button('自定义').trigger('click')
    expect(panel.findAll('.assistant-permissions__chapters input')[1].element.checked).toBe(true)
    await panel.findAll('.assistant-permissions__chapters input')[0].setValue(true)
    expect(updates.at(-1)).toEqual({ scope: 'selected', chapterIds: ['two', 'one'] })
    const count = updates.length
    await panel.setProps({ busy: true })
    await panel.findAll('.assistant-permissions__custom input')[0].trigger('change')
    expect(updates).toHaveLength(count)
    await panel.setProps({ busy: false })
    agentState.value.permission.mode = 'read'
    await nextTick()
    expect(panel.find('.assistant-permissions__range').exists()).toBe(false)
    expect(updates).toHaveLength(count)
    agentState.value.permission.mode = 'auto'
    const empty = mount(Permissions, { props: { assistant: { ...assistant, agentChapterOptions: () => [] } } })
    try { expect(empty.findAll('button').find(item => item.text() === '当前章节').element.disabled).toBe(true) }
    finally { empty.unmount() }
  } finally { panel.unmount(); second.unmount() }
}

async function checkInlineEdits() {
  const { prepareAssistantProposal, applyAssistantProposal } = await import('../services/agents/storyagent/assistantEditTransaction.js')
  const { default: Settings } = await import('../components/authoring/AuthoringWorldbookPanel.vue')
  const { default: Characters } = await import('../components/authoring/AuthoringCharacterPanel.vue')
  const { default: Outline } = await import('../components/authoring/AuthoringOutlinePanel.vue')
  const book = { id: 'inline-book', worldbookId: 'inline-world', chapters: [], outlineNodes: [{ id: 'plot', title: '开篇', intent: '前往学城。' }] }
  const worldbook = { id: 'inline-world', entries: [{ id: 'relations', name: '关系摘要', type: 'general', content: '旧关系。' }] }
  const proposal = prepareAssistantProposal({ changes: [
    { kind: 'worldbook', targetId: 'lia', title: '莉安娜', entryType: 'character', operation: 'create', field: 'content', before: '', after: '学城的学生。' },
    { kind: 'worldbook', targetId: 'relations', operation: 'replace', field: 'content', before: '旧关系。', after: '新关系。' },
    { kind: 'outline', targetId: 'plot', operation: 'replace', field: 'intent', before: '前往学城。', after: '进入档案室。' }
  ].map(change => ({ reason: '补充设定', ...change })) }, { book, worldbook, runId: 'inline-review' })
  worldbook.entries.push({ id: 'edgar', name: '艾德加', type: 'character', content: '学院学生。' })
  const { useAssistantObjectEdits } = await import('../composables/useAssistantObjectEdits.js')
  for (const after of ['新旧关系。', '旧关系。新', '关系。']) {
    const edit = prepareAssistantProposal({ changes: [{ kind: 'worldbook', targetId: 'relations', operation: 'replace', field: 'content', before: '旧关系。', after, reason: '调整' }] }, { book, worldbook, runId: 'diff-order' })
    const projection = useAssistantObjectEdits({ review: { proposal: edit, bookId: book.id }, items: worldbook.entries, selectedId: 'relations', worldbook, emit: () => {} })
    expect(projection.field(entry => entry.content).filter(part => part.type !== 'remove').map(part => part.text).join('')).toBe(after)
  }
  const review = { proposal, bookId: book.id }
  const settings = mount(Settings, {
    props: { worldbook, bookId: book.id, focusEntryId: 'relations', assistantReview: review },
    global: { provide: { [routerKey]: createRouter({ history: createMemoryHistory(), routes: [] }) } }
  })
  const characters = mount(Characters, { props: { worldbook, bookId: book.id, focusEntryId: 'lia', assistantReview: review } })
  const outline = mount(Outline, { props: { projectNodes: book.outlineNodes, bookId: book.id, focusProjectNodeId: 'plot', assistantReview: review } })
  try {
    await nextTick()
    expect(settings.get('.object-inline-diff del').text()).toBe('旧')
    expect(settings.get('.object-inline-diff ins').text()).toBe('新')
    expect(settings.text()).toContain('关系摘要')
    expect(settings.find('.assistant-edit-review').exists()).toBe(false)
    expect(characters.text()).toContain('莉安娜')
    expect(characters.get('.object-inline-diff ins').text()).toBe('莉安娜')
    expect(characters.findAll('.object-inline-diff ins').map(item => item.text()).join('')).toContain('学城的学生。')
    expect(outline.get('.object-inline-diff ins').text()).toBe('进入档案室')
    expect(worldbook.entries).toHaveLength(2)
    expect(characters.emitted('update')).toBeUndefined()
    await settings.get('[aria-label="采用修改"]').trigger('click')
    await nextTick()
    expect(settings.emitted('assistant-edit-action').at(-1)).toEqual([{ action: 'adopt', changeIds: ['change-2'] }])
    const applied = applyAssistantProposal(proposal, { book, worldbook, changeIds: ['change-2'] })
    const adopted = { ...proposal, changes: applied.proposalChanges, status: applied.status, receipt: { changes: applied.changes, worldbookId: worldbook.id } }
    await settings.setProps({ worldbook: applied.worldbook, assistantReview: { ...review, proposal: adopted } })
    expect(settings.get('.object-inline-diff ins').text()).toBe('新')
    await settings.get('[aria-label="撤销本轮修改"]').trigger('click')
    expect(settings.emitted('assistant-edit-action').at(-1)).toEqual([{ action: 'undo' }])
    await settings.get('[aria-label="完成"]').trigger('click')
    expect(settings.emitted('assistant-edit-action').at(-1)).toEqual([{ action: 'done', kind: 'worldbook', targetId: 'relations' }])
    await settings.setProps({ assistantReview: { ...review, proposal: { ...adopted, reviewedTargets: ['worldbook:relations'] } } })
    expect(settings.find('.object-inline-diff').exists()).toBe(false)
    expect(settings.get('textarea').element.value).toBe('新关系。')
    expect(applied.worldbook.entries[0].content).toBe('新关系。')
    const undone = applyAssistantProposal(adopted, { book: applied.book, worldbook: applied.worldbook, undo: true })
    await settings.setProps({ worldbook: undone.worldbook, assistantReview: { ...review, proposal: { ...adopted, status: undone.status, changes: undone.proposalChanges } } })
    expect(settings.find('.object-inline-diff').exists()).toBe(false)
    expect(settings.get('textarea').element.value).toBe('旧关系。')
    await settings.setProps({ assistantReview: { ...review, bookId: 'another-book' } })
    expect(settings.find('.object-inline-actions').exists()).toBe(false)
    const input = settings.get('textarea')
    await input.setValue('我还没保存的关系。')
    await input.trigger('blur')
    const [target, entry, callbacks] = settings.emitted('update').at(-1)
    expect(target).toBe('relations')
    expect(entry.content).toBe('我还没保存的关系。')
    callbacks.onFailure({ reason: 'CONFLICT', message: '已在外部更新' })
    await settings.setProps({ worldbook: { ...worldbook, entries: [{ ...worldbook.entries[0], content: '另一窗口的新内容。' }] } })
    expect(settings.get('textarea').element.value).toBe('我还没保存的关系。')
    expect(settings.get('.catalog-external-conflict').text()).toContain('载入最新')
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    try { await settings.get('.catalog-external-conflict button').trigger('click') } finally { confirm.mockRestore() }
    expect(settings.get('textarea').element.value).toBe('另一窗口的新内容。')
    expect(settings.emitted('update')).toHaveLength(1)
  } finally { settings.unmount(); characters.unmount(); outline.unmount() }
  expect(worldbook.entries).toHaveLength(2)
}

describe('writing workspace', () => {
  it('tracks the first draft and dismisses the guide per book', () => {
    localStorage.clear()
    const bookId = ref('book-a')
    const artifacts = ref({
      hasManuscript: false, hasCharacters: false, hasPresentCast: false,
      rehearsalStarted: false, hasResponse: false, hasDraft: false
    })
    const guide = useAuthoringFirstRun({ bookId, artifacts })
    expect(guide.activate('book-a')).toBe(true)
    expect(guide.phase.value).toBe('write')
    expect(guide.stageIndex.value).toBe(1)

    artifacts.value = { ...artifacts.value, hasManuscript: true }
    expect(guide.stageIndex.value).toBe(2)
    artifacts.value = { ...artifacts.value, hasCharacters: true }
    expect(guide.stageIndex.value).toBe(3)
    artifacts.value = { ...artifacts.value, hasPresentCast: true }
    expect(guide.stageIndex.value).toBe(4)

    // 创建 run 不再冒充完成:阶段进入 response,提示按真实产物说话。
    artifacts.value = { ...artifacts.value, rehearsalStarted: true }
    expect(guide.phase.value).toBe('response')
    expect(guide.stripVisible.value).toBe(false)
    expect(guide.panelHint.value).toContain('回应会出现在这里')
    artifacts.value = { ...artifacts.value, hasResponse: true }
    expect(guide.panelHint.value).toContain('写成试稿')
    artifacts.value = { ...artifacts.value, hasDraft: true }
    expect(guide.panelHint.value).toContain('仍可修改')
    expect(guide.panelHint.value).toContain('由你决定')

    // 指引绑定当前书:切到另一本书不带 A 的进度。
    bookId.value = 'book-b'
    expect(guide.phase.value).toBe('')
    expect(guide.panelHint.value).toBe('')

    // 关闭按书持久化,已关闭的书不再被 query 激活;作者可显式重开。
    bookId.value = 'book-a'
    guide.dismiss()
    expect(JSON.parse(localStorage.getItem('authoring_first_run_v1')).closedBookIds).toContain('book-a')
    expect(guide.activate('book-a')).toBe(false)
    expect(guide.reopen()).toBe('active')

    // 没有打开的书时重开要求回作品选择,不伪续接。
    bookId.value = ''
    expect(guide.reopen()).toBe('need-book')

    // 采纳后完成:完成的书同样不被 query 复活。
    bookId.value = 'book-c'
    guide.activate('book-c')
    guide.complete()
    expect(JSON.parse(localStorage.getItem('authoring_first_run_v1')).completedBookIds).toContain('book-c')
    expect(guide.activate('book-c')).toBe(false)
  })

  it('restores project navigation without leaking document contents or secrets', async () => {
    expect(normalizeWorkspaceResource({ type: 'materials-editor', worldbookId: 'world' })).toBeNull()
    expect(normalizeWorkspaceResource({ type: 'map-editor', bookId: 'a', entryId: 'place-a' })).toMatchObject({ type: 'map-editor', entryId: 'place-a' })
    expect(workspaceResourceKey({ type: 'entries-editor', bookId: 'a', entryId: 'one' })).toBe(workspaceResourceKey({ type: 'entries-editor', bookId: 'a', entryId: 'two' }))
    expect(workspaceResourceKey({ type: 'materials-editor', bookId: 'a', worldbookId: 'old' })).toBe(workspaceResourceKey({ type: 'materials-editor', bookId: 'a', worldbookId: 'new' }))
    const recentBooks = selectRecentWorkspaceBooks([
      { key: 'a-removed', bookId: 'a', bookTitle: '甲', available: false, lastUsedAt: 30 },
      { key: 'a-assistant', bookId: 'a', available: true, lastUsedAt: 20, route: { name: 'authoring', query: { bookId: 'a', view: 'assistant' } } },
      { key: 'b-sources', bookId: 'b', bookTitle: '乙', available: true, lastUsedAt: 25 },
      { key: 'c-removed', bookId: 'c', available: false, unavailableReason: 'object-removed', lastUsedAt: 10 },
      { key: 'deleted', bookId: 'deleted', available: false, reason: 'book-removed', lastUsedAt: 40 }
    ])
    expect(recentBooks.map(entry => entry.bookId)).toEqual(['a', 'b', 'c'])
    expect(recentBooks[0]).toMatchObject({ key: 'a-assistant', bookTitle: '甲', lastUsedAt: 30 })
    expect(recentBooks[2].unavailableReason).toBeUndefined()
    expect(recentBooks[2]).toMatchObject({ available: true, route: { name: 'authoring', query: { bookId: 'c' } }, object: null })
    const grouped = groupWorkspaceProjectTabs([{ id: 'write', projectId: 'one-book', scope: 'project', lastActiveAt: 1 }, { id: 'asset', projectId: 'one-book', scope: 'project', lastActiveAt: 2, dirty: true }, { id: 'global', scope: 'global' }], 'write')
    expect(grouped).toHaveLength(2)
    expect(grouped[0]).toMatchObject({ id: 'write', projectGrouped: true, dirty: true })
    expect(resolveRouteIntent({ name: 'experience', query: { bookId: 'one-book', worldbookId: 'one-world' } })).toMatchObject({ scope: 'project', surface: 'roleplay', projectId: 'one-book' })
    expect(resolveRouteIntent({ name: 'experience', query: { worldbookId: 'one-world' } })).toMatchObject({ scope: 'global' })
    expect(resolveRouteIntent({ name: 'settings-structured', query: { worldbookId: 'one-world' } })).toMatchObject({ scope: 'global', worldbookId: 'one-world', instanceId: 'one-world' })
    // New host metadata never carries document content or another project's scope.
    const reference = normalizeWorkspaceResource({ type: 'source', bookId: 'book-a', id: 'source-a', start: 3, end: 9, content: 'private', grant: 'secret' })
    expect(reference).toEqual({ type: 'source', bookId: 'book-a', worldbookId: '', id: 'source-a', start: 3, end: 9 })
    expect(normalizeWorkspaceResource({ type: 'chapter', worldbookId: 'world-a', id: 'chapter' })).toBeNull()
    expect(normalizeWorkspaceResource({ type: 'home', worldbookId: 'world-a' })).toBeNull()
    expect(normalizeWorkspaceResource({ type: 'home', bookId: 'book-a' })).toMatchObject({ type: 'home', bookId: 'book-a' })
    const restored = normalizeWorkspaceLayout({ version: 1, width: 900, views: [{ resource: reference }, { resource: reference }, { resource: { ...reference, bookId: 'other-book' } }], activeId: 'missing' }, { bookId: 'book-a' })
    expect(restored.views).toHaveLength(1)
    expect(restored.activeId).toBe(workspaceResourceKey(reference))
    expect(restored.width).toBe(680)
    expect(normalizeWorkspaceLayout({ version: 99, views: [] }, { bookId: 'book-a' })).toBeNull()

    expect(normalizeWorkspaceResource({ type: 'online-editor', bookId: 'a', roomSlug: 'room-a', inviteSecret: 'never-persist' })).toEqual({ type: 'online-editor', bookId: 'a', worldbookId: '', id: '', roomSlug: 'room-a' })

    expect(writingChapterRowLabel(0, '第一章 开篇')).toBe('第一章 开篇')
    expect(writingChapterRowLabel(1, '')).toBe('第二章')
    expect(writingChapterRowLabel(2, '旧标题')).toBe('第三章 旧标题')

    // A saved directory owns its folder names, nesting and ordering.
    expect(createDirectory().folders.map(folder => folder.name)).toEqual(['正文', '构思', '设定', '资料', '素材'])
    const chapterRef = { type: 'chapter', bookId: 'book-a', id: 'chapter-a' }
    const chapterKey = directoryResourceKey(chapterRef)
    const savedDirectory = { ...createDirectory(), revision: 4, folders: [
      { id: 'manuscript', name: '正文', parentId: '', order: 0 },
      { id: 'settings', name: '我的设定', parentId: '', order: 2 },
      { id: 'custom-folder', name: '第一部', parentId: 'settings', order: 6 }
    ], placements: [{ key: chapterKey, parentId: 'manuscript', order: 42 }], links: [] }
    const storedRaw = JSON.stringify(savedDirectory)
    localStorage.setItem(DIRECTORY_PREFIX + 'book-a', storedRaw)
    const directorySnapshot = readDirectory('book-a')
    expect(directorySnapshot).toEqual(savedDirectory)
    expect(directoryRows(directorySnapshot, [{ title: '开篇', folder: 'manuscript', resource: chapterRef }]).find(row => row.key === chapterKey)).toMatchObject({ parentId: 'manuscript', order: 42, resource: chapterRef })
    expect(localStorage.getItem(DIRECTORY_PREFIX + 'book-a')).toBe(storedRaw)
    const authoredRoot = moveDirectoryRow(directorySnapshot, { key: chapterKey }, '', 43)
    expect(directoryRows(authoredRoot, [{ title: '开篇', folder: 'manuscript', resource: chapterRef }]).find(row => row.key === chapterKey)).toMatchObject({ parentId: '', order: 43 })
    const removedDefault = { ...createDirectory(), folders: createDirectory().folders.filter(folder => folder.id !== 'assets') }
    localStorage.setItem(DIRECTORY_PREFIX + 'book-a', JSON.stringify(removedDefault))
    expect(readDirectory('book-a').folders.some(folder => folder.id === 'assets')).toBe(false)
    const shared = { sourceId: 'source-a', locator: { start: 0, end: 5 }, sourceRefs: [{ sourceId: 'source-a', locator: { start: 0, end: 5 } }, { sourceId: 'source-b', locator: { start: 37, end: 42 } }] }
    expect(sourceChunkLocator(shared, 'source-b')).toEqual({ start: 37, end: 42 })
    expect(sourceChunkLocator(shared, 'source-c')).toBeNull()
    const extensionView = { type: 'example-view', title: '示例', icon: 'document', load: async () => ({ default: {} }) }
    let rejectPreference = false
    const registry = createWorkspaceExtensionRegistry([{ id: 'example.core', title: '基础', required: true, views: [{ ...extensionView, type: 'example-core' }] }, { id: 'example.optional', title: '示例', views: [extensionView] }], () => { if (rejectPreference) throw new Error('full') })
    expect(registry.getView('example-view').extensionId).toBe('example.optional')
    const assembled = createWorkspaceExtensionRegistry([{ id: 'example.assembled', title: '装配视图', views: [{ type: 'assembled-view', title: '装配', icon: 'document', renderer: 'reader' }] }])
    expect(() => assembled.getView('assembled-view').load()).toThrow('尚未装配')
    assembled.bindRenderers({ reader: async () => 'reader-module' })
    expect(await assembled.getView('assembled-view').load()).toBe('reader-module')
    expect(() => registry.register({ id: 'example.other', title: '冲突', views: [{ ...extensionView, type: 'new-view' }, extensionView] })).toThrow()
    expect(registry.getView('new-view')).toBeUndefined()
    expect(registry.setEnabled('example.core', false).ok).toBe(false)
    expect(registry.setEnabled('example.optional', false).ok).toBe(true)
    expect(registry.enabled('example.optional')).toBe(false)
    rejectPreference = true
    expect(registry.setEnabled('example.optional', true).ok).toBe(false)
    expect(registry.enabled('example.optional')).toBe(false)
    registry.restore({ version: 1, disabled: ['example.core'] })
    expect(registry.enabled('example.core')).toBe(true)
    expect(normalizeWorkspaceResource({ type: 'extensions' })).toMatchObject({ type: 'extensions', bookId: '' })
  })

  it('restores the reading pane and keeps tab changes independent of running requests', async () => {
    const workspaceRoute = reactive({ name: 'authoring', query: { bookId: 'guard-book' } })
    let host
    const root = document.createElement('div')
    const app = createApp({ setup() {
      host = provideComposableWorkspace(workspaceRoute, {
        returnToPrimary: async ({ resource }) => {
          workspaceRoute.query = { bookId: 'guard-book', ...(resource ? { chapterId: resource.id } : { view: 'workspace' }) }
          if (resource) host.trackPrimaryChapter(resource, '测试章')
          else host.clearPrimaryChapter()
          return true
        }
      })
      return () => null
    } })
    app.mount(root)
    try {
      expect(host.directory.mode.value).toBe('files')
      expect(host.directory.expanded.value).toBe(true)
      host.directory.select('files')
      expect(host.directory.expanded.value).toBe(false)
      host.directory.select('chapters')
      expect(host.directory.mode.value).toBe('chapters')
      expect(host.directory.expanded.value).toBe(true)
      host.directory.setExpanded(false)
      host.directory.resize(999)
      expect(host.directory.width.value).toBe(360)
      host.directory.resize(50)
      expect(host.directory.width.value).toBe(200)
      host.directory.resize(248)
      host.state.narrow = true
      host.directory.toggle()
      expect(host.state.directoryOpen).toBe(true)
      host.state.directoryOpen = false
      host.state.narrow = false
      expect(host.directory.expanded.value).toBe(false)
      expect(JSON.parse(localStorage.getItem('pinax-directory-mode:v1:guard-book'))).toMatchObject({ mode: 'chapters', expanded: false })
      expect(host.openResource({ type: 'materials-editor', bookId: 'guard-book', assetId: 'asset-one', workspace: 'illustration' })).toBe(true)
      expect(workspaceExtensions.setEnabled('pinax.materials', false).ok).toBe(false)
      expect(host.openResource({ type: 'materials-editor', bookId: 'guard-book' })).toBe(true)
      expect(workspaceExtensions.enabled('pinax.materials')).toBe(true)
      expect(workspaceExtensions.setEnabled('pinax.materials', true).ok).toBe(true)
      expect(host.openResource({ type: 'materials-editor', bookId: 'guard-book' })).toBe(true)
      expect(host.activeView.value.resource.assetId).toBe('asset-one')
      expect(host.activeView.value.resource.workspace).toBe('illustration')
      host.move(true)
      const moduleId = host.state.mainModuleId
      expect(moduleId).toBe(host.state.activeId)
      host.openResource({ type: 'sources', bookId: 'guard-book' })
      host.move(false)
      expect(host.state.mainModuleId).toBe(moduleId)
      expect(normalizeWorkspaceLayout(JSON.parse(localStorage.getItem('pinax-workspace-views:v1:["guard-book",""]')), { bookId: 'guard-book' }).mainModuleId).toBe(moduleId)
      expect(await host.close(host.state.activeId)).toBe(true)
      expect(await host.close(moduleId)).toBe(true)
      expect(host.state.mainModuleId).toBe('')
      expect(host.openResource({ type: 'source', bookId: 'other-book', id: 'source' })).toBe(false)
      expect(host.openResource({ type: 'source', bookId: 'guard-book', id: 'source' })).toBe(true)
      const id = host.state.activeId
      host.state.primaryComposing = true
      expect(host.move(true)).toBe(false)
      host.state.primaryComposing = false
      host.state.composingViewId = id
      expect(await host.close(id)).toBe(false)
      host.state.composingViewId = ''
      let permit
      const release = host.registerGuard(id, () => new Promise(resolve => { permit = resolve }))
      const pendingClose = host.close(id)
      host.move(true)
      permit(true)
      expect(await pendingClose).toBe(false)
      expect(host.state.views).toHaveLength(1)
      release()
      const task = reactive({ active: true })
      const removeTask = host.registerTaskAdapter(id, { summary: () => task.active ? { id: 'frozen-task', label: 'running' } : null })
      expect(await host.close(id)).toBe(false)
      expect(host.taskSummaries.value).toHaveLength(1)
      removeTask()
      expect(host.taskSummaries.value).toHaveLength(0)
      expect(await host.close(id)).toBe(true)
      // Main and side groups select concrete resources independently.
      host.openResource({ type: 'source', bookId: 'guard-book', id: 'main-source' })
      host.move(true)
      const mainSource = host.state.mainModuleId
      host.openResource({ type: 'source', bookId: 'guard-book', id: 'side-source' })
      const sideSource = host.state.sideActiveId
      expect(host.state.mainModuleId).toBe(mainSource)
      host.activate(sideSource)
      expect(host.state.mainModuleId).toBe(mainSource)
      host.move(true)
      expect(host.state.views.filter(view => view.group === 'main')).toHaveLength(2)
      host.activate(mainSource)
      expect(host.state.mainModuleId).toBe(mainSource)
      expect(await host.reorderView(sideSource, mainSource, 'main')).toBe(true)
      const groupedLayout = normalizeWorkspaceLayout(JSON.parse(localStorage.getItem('pinax-workspace-views:v1:["guard-book",""]')), { bookId: 'guard-book' })
      expect(groupedLayout.views.map(view => view.id)).toEqual([sideSource, mainSource])
      expect(groupedLayout.mainModuleId).toBe(mainSource)
      expect(groupedLayout.sideActiveId).toBe('')
      host.move(false, sideSource)
      expect(host.state.mainModuleId).toBe(mainSource)
      expect(host.state.sideActiveId).toBe(sideSource)
      expect(await host.openAt({ type: 'source', bookId: 'guard-book', id: 'main-source' }, 'side')).toBe(true)
      expect(await host.openAt({ type: 'source', bookId: 'guard-book', id: 'side-source' }, 'main')).toBe(true)
      expect(await host.openAt({ type: 'source', bookId: 'guard-book', id: 'main-source' }, 'side')).toBe(true)
      expect(host.state.mainModuleId).toBe(sideSource)
      expect(host.state.sideActiveId).toBe(mainSource)
      await host.close(mainSource)
      await host.close(sideSource)
      host.openResource({ type: 'chapter', bookId: 'guard-book', id: 'chapter-test' })
      const chapterView = host.state.activeId
      const denyChapter = host.bindChapterNavigator(async () => false)
      expect(await host.move(true, chapterView)).toBe(false)
      expect(host.state.views[0].group).toBe('side')
      denyChapter()
      const allowChapter = host.bindChapterNavigator(async resource => { host.trackPrimaryChapter(resource, '测试章'); return true })
      expect(await host.move(true, chapterView)).toBe(true)
      expect(host.state.views[0].group).toBe('main')
      host.state.primaryComposing = true
      expect(await host.reorderView(chapterView, '', 'side')).toBe(false)
      host.state.primaryComposing = false
      const nextChapter = { type: 'chapter', bookId: 'guard-book', id: 'chapter-next' }
      host.trackPrimaryChapter(nextChapter, '下一章')
      const nextId = host.primaryChapter.value.id
      expect(host.state.views.filter(view => view.group === 'main' && view.resource.type === 'chapter').map(view => view.id)).toEqual([nextId])
      const refuse = host.bindChapterNavigator(async () => false)
      expect(await host.openAt({ ...nextChapter, id: 'refused-chapter' }, 'main')).toBe(false)
      expect(host.state.views.map(view => view.id)).toEqual([nextId])
      refuse()
      const stale = host.bindChapterNavigator(async () => ({ notice: '引用已变化' }))
      expect(await host.openAt({ ...nextChapter, matchText: '临时引文', start: 0, end: 4, contentHash: 'a'.repeat(64) }, 'main')).toBe(true)
      expect(host.state.notice).toBe('引用已变化')
      expect(host.activeView.value.resource).not.toHaveProperty('matchText')
      stale()
      const setting = { type: 'settings-editor', bookId: 'guard-book', worldbookId: 'world', entryId: 'person' }
      expect(await host.openAt(setting, 'main')).toBe(true)
      const settingsId = host.state.mainModuleId
      const refuseSetting = host.registerGuard(settingsId, () => false)
      expect(await host.openAt({ ...setting, entryId: 'place' }, 'main')).toBe(false)
      expect(host.activeView.value.resource.entryId).toBe('person')
      refuseSetting()
      expect(await host.openAt({ ...setting, entryId: 'place' }, 'main')).toBe(true)
      expect(host.state.mainModuleId).toBe(settingsId)
      expect(host.activeView.value.resource.entryId).toBe('place')
      expect(await host.openAt({ ...setting, type: 'entry', id: 'reference' }, 'main')).toBe(true)
      expect(host.state.views.map(view => view.resource.type)).toEqual(['chapter', 'entry'])
      const resume = host.bindChapterNavigator(async resource => { host.trackPrimaryChapter(resource, '测试章'); return true })
      expect(await host.close(host.state.mainModuleId)).toBe(true)
      expect(host.state.mainModuleId).toBe(nextId)
      resume()
      expect(await host.close(nextId)).toBe(true)
      expect(host.state.mainModuleId).toBe('')
      expect(workspaceRoute.query).toEqual({ bookId: 'guard-book', view: 'workspace' })
      const legacy = normalizeWorkspaceLayout({ version: 1, views: [
        { id: 'old-home', resource: { type: 'home', bookId: 'guard-book' }, group: 'main' },
        { id: 'older', resource: { ...nextChapter, id: 'older' }, group: 'main' },
        { id: nextId, resource: nextChapter, title: '下一章', group: 'main' }
      ], mainModuleId: 'old-home' }, { bookId: 'guard-book' })
      expect(legacy.views.map(view => view.title)).toEqual(['下一章'])
      expect(legacy.mainModuleId).toBe(nextId)
      allowChapter()
      expect(host.openResource({ type: 'game-editor', bookId: 'guard-book' })).toBe(false)
      expect(host.openResource({ type: 'game-editor', bookId: 'guard-book', worldbookId: 'guard-world' })).toBe(true)
      expect(host.openResource({ type: 'online-editor', bookId: 'guard-book' })).toBe(false)
      await host.close(host.state.activeId)
      await checkInFlightPermissions(host, workspaceRoute)
      workspaceRoute.query.bookId = 'another-book'
      await nextTick()
      expect(host.state.views).toHaveLength(0)
      expect(host.directory.mode.value).toBe('files')
      expect(host.directory.expanded.value).toBe(true)
      localStorage.setItem('pinax-directory-mode:v1:legacy-book', 'chapters')
      workspaceRoute.query.bookId = 'legacy-book'
      await nextTick()
      expect(host.directory.mode.value).toBe('chapters')
      expect(host.directory.expanded.value).toBe(true)
      workspaceRoute.query.bookId = 'guard-book'
      await nextTick()
      expect(host.directory.mode.value).toBe('chapters')
      expect(host.directory.expanded.value).toBe(true)
      workspaceRoute.name = 'welcome'; workspaceRoute.query = {}
      await nextTick()
      expect(await host.openAt({ type: 'extensions', extensionId: 'pinax.core' }, 'main')).toBe(true)
      expect(host.state.views.find(view => view.id === host.state.mainModuleId).resource.extensionId).toBe('pinax.core')
    } finally { app.unmount(); localStorage.removeItem('pinax-workspace-views:v1:["guard-book",""]') }

    // Restore the secondary document after closing a temporary tool.
    const { default: DualPane } = await import('../components/authoring/AuthoringDualPane.vue')
    const editorStub = defineComponent({
      template: '<div />',
      setup(_, { expose }) {
        expose({ captureSelectionBookmark: () => null, hasEditorFocus: () => true, focus: () => {} })
      }
    })
    const props = {
      bookId: 'a1-book', mainChapterId: 'a1-chapter',
      chapters: [{ id: 'a1-chapter', title: '雾港', editorDocument: createWritingDocument('莉娜停在门前。') }],
      saveChapter: () => true, saveExploration: () => true
    }
    const mountPane = () => shallowMount(DualPane, { props, global: { stubs: { WritingNotebookEditor: editorStub } } })
    const first = mountPane()
    let returned
    try {
      await nextTick()
      expect(first.find('[data-document-role="dual-worldbook-entry"]').exists()).toBe(false)
      expect(first.get('.authoring-dual-pane__title strong').text()).toBe('雾港')
      expect(first.find('.authoring-dual-pane__save').exists()).toBe(false)
      expect(first.find('[aria-label="交换主副章"]').exists()).toBe(false)
      const toggle = first.get('[aria-label="切换副窗内容"]')
      if (toggle.attributes('aria-expanded') !== 'false') await toggle.trigger('click')
      const snapshot = first.vm.captureSurfaceState()
      expect(snapshot).toMatchObject({ directoryOpen: false, sourceId: 'a1-chapter' })
      returned = mountPane()
      await nextTick()
      const returnedToggle = returned.get('[aria-label="切换副窗内容"]')
      if (returnedToggle.attributes('aria-expanded') === 'false') await returnedToggle.trigger('click')
      expect(await returned.vm.restoreSurfaceState({ ...snapshot, documentRevision: 'stale' })).toBe(false)
      expect(returnedToggle.attributes('aria-expanded')).toBe('true')
      expect(await returned.vm.restoreSurfaceState(snapshot)).toBe(true)
      await nextTick()
      expect(returnedToggle.attributes('aria-expanded')).toBe('false')
      expect(returned.find('[data-test="authoring-dual-directory"]').exists()).toBe(false)
    } finally { first.unmount(); returned?.unmount() }
  })

  it('preserves drafts and pending changes across interruption, cancellation and recovery', async () => {
    let shutdownHost
    let signalAtShutdown
    let cancelled = 0
    let runCount = 0
    const shutdownApp = createApp({ setup() { shutdownHost = provideComposableWorkspace(reactive({ name: 'authoring', query: { bookId: 'shutdown-book' } })); return () => null } })
    shutdownApp.mount(document.createElement('div'))
    const shutdownEditor = effectScope()
    const shutdownEngine = {
      prepare: input => ({ bookId: input.bookId }), destination: () => ({ chapterId: 'original-chapter' }),
      healthz: async () => ({ ok: true }), revokePermission: () => {},
      prepareNarrativeProposal: async (_, __, ___, signal) => {
        await new Promise((_, reject) => signal.addEventListener('abort', () => reject(Object.assign(new Error('transport aborted'), { generatedText: '取消时回传的草稿。' })), { once: true }))
      },
      run: async ({ signal, callbacks, prepared }) => {
        runCount++
        signalAtShutdown = signal
        callbacks.onTask({ taskId: 'shutdown-task', bookId: prepared.bookId })
        callbacks.onChunk({ content: '已生成的开头。' })
        callbacks.onStatus({ phase: 'tool', tool: 'generate_narrative_draft', callId: 'shutdown-draft' })
        await callbacks.onNarrativeRequest({ bookId: prepared.bookId, callId: 'shutdown-draft' })
      },
      cancel: async () => { cancelled++; return { ok: true, stopped: true } },
      waitForTaskIdle: async taskId => ({ taskId, bookId: 'shutdown-book', status: 'cancelled', executionActive: false })
    }
    shutdownEngine.resume = input => shutdownEngine.run(input)
    const shutdownAssistant = shutdownEditor.run(() => shutdownHost.attachAssistant({ projectId: 'shutdown-book', agentEngine: shutdownEngine }))
    const interrupted = shutdownAssistant.ask({ question: '等待后退出应用' })
    await nextTick()
    expect(await shutdownAssistant.queueMessage({ question: '队列中的下一问。' })).toBe(true)
    shutdownAssistant.updateDraft('下一问尚未发送。')
    shutdownEditor.stop()
    expect(signalAtShutdown.aborted).toBe(false)
    shutdownApp.unmount()
    expect(signalAtShutdown.aborted).toBe(true)
    expect(await interrupted).toBe(false)
    expect(cancelled).toBe(1)
    expect(runCount).toBe(1)
    expect(shutdownAssistant.status.value).toBe('interrupted')
    expect(shutdownAssistant.error.value).toBe(ASSISTANT_STOP_MESSAGES['owner-disposed'])
    expect(shutdownAssistant.messages.value.at(-1)).toMatchObject({ status: 'interrupted', stopReason: 'owner-disposed', failureReason: ASSISTANT_STOP_MESSAGES['owner-disposed'], tools: [{ status: 'interrupted' }] })
    expect(shutdownAssistant.messages.value.at(-1).text).toContain('取消时回传的草稿。')
    expect(shutdownAssistant.messages.value.at(-1).proposal).toBeUndefined()
    expect(shutdownAssistant.draft.value).toBe('下一问尚未发送。')
    expect(shutdownAssistant.pendingMessages.value).toMatchObject([{ question: '队列中的下一问。', status: 'waiting' }])
    const conversationStore = createAuthoringAssistantConversationStore()
    const savedInterruption = conversationStore.load('shutdown-book').conversation
    expect(savedInterruption.messages.at(-1)).toMatchObject({ status: 'interrupted', stopReason: 'owner-disposed', failureReason: ASSISTANT_STOP_MESSAGES['owner-disposed'] })
    const restoredScope = effectScope()
    const restoredAssistant = restoredScope.run(() => createAuthoringKnowledgeAssistant({ projectId: 'shutdown-book', agentEngine: shutdownEngine }))
    await nextTick()
    expect(runCount).toBe(1) // Restoring the conversation never resends its queue.
    expect(restoredAssistant.draft.value).toBe('下一问尚未发送。')
    expect(restoredAssistant.pendingMessages.value).toHaveLength(1)
    expect(restoredAssistant.messages.value.at(-1).stopReason).toBe('owner-disposed')
    const authorCancelled = restoredAssistant.ask({ question: '作者主动发起下一次' })
    await vi.waitFor(() => expect(runCount).toBe(2))
    restoredAssistant.cancel()
    expect(await authorCancelled).toBe(false)
    restoredScope.stop()
    expect(runCount).toBe(2)
    expect(cancelled).toBe(2)
    expect(conversationStore.load('shutdown-book').conversation.messages.at(-1)).toMatchObject({ status: 'cancelled', stopReason: 'user-cancelled', failureReason: ASSISTANT_STOP_MESSAGES['user-cancelled'] })

    // Repair only the old owner/abort race, leaving earlier author stops alone.
    const legacy = JSON.parse(JSON.stringify(savedInterruption))
    legacy.error = '上次查询因离开写作页停止；如需继续，请手动重试。'
    const legacyReply = legacy.messages.at(-1)
    Object.assign(legacyReply, { status: 'cancelled', stopReason: '', failureReason: '' })
    legacyReply.tools[0].status = 'cancelled'
    legacy.messages.unshift({ ...legacyReply, id: 'earlier-author-cancel', text: '旧回复。' })
    localStorage.setItem(`${AUTHORING_ASSISTANT_CONVERSATION_PREFIX}shutdown-book`, JSON.stringify(legacy))
    const migrated = conversationStore.load('shutdown-book').conversation
    expect(migrated.error).toBe(ASSISTANT_STOP_MESSAGES.unknown)
    expect(migrated.messages.at(-1)).toMatchObject({ status: 'interrupted', stopReason: 'unknown', failureReason: ASSISTANT_STOP_MESSAGES.unknown, tools: [{ status: 'interrupted' }] })
    expect(migrated.messages[0]).toMatchObject({ status: 'cancelled', stopReason: '', failureReason: '' })
    expect(migrated.agentSessions.find(session => session.sessionId === migrated.activeSessionId).messages.at(-1).stopReason).toBe('unknown')
    legacy.status = 'running'; legacy.error = ''; legacyReply.status = 'running'
    localStorage.setItem(`${AUTHORING_ASSISTANT_CONVERSATION_PREFIX}shutdown-book`, JSON.stringify(legacy))
    const reloadedScope = effectScope()
    const reloaded = reloadedScope.run(() => createAuthoringKnowledgeAssistant({ projectId: 'shutdown-book', agentEngine: shutdownEngine }))
    expect(reloaded.status.value).toBe('interrupted')
    expect(reloaded.error.value).toBe(ASSISTANT_STOP_MESSAGES.unknown)
    expect(reloaded.messages.value.at(-1)).toMatchObject({ status: 'interrupted', stopReason: 'unknown', failureReason: ASSISTANT_STOP_MESSAGES.unknown })
    reloadedScope.stop()
    expect(runCount).toBe(2)

    // The standalone fallback still stops on a real project owner change.
    const project = ref('project-change-book'), changingScope = effectScope()
    const changingAssistant = changingScope.run(() => createAuthoringKnowledgeAssistant({ projectId: project, agentEngine: shutdownEngine }))
    const changedProject = changingAssistant.ask({ question: '切换作品前的任务' })
    await nextTick()
    project.value = 'next-project'
    await nextTick()
    expect(await changedProject).toBe(false)
    changingScope.stop()
    expect(conversationStore.load('project-change-book').conversation.messages.at(-1)).toMatchObject({ status: 'interrupted', stopReason: 'project-changed', failureReason: ASSISTANT_STOP_MESSAGES['project-changed'] })
    expect(runCount).toBe(3)
    expect(cancelled).toBe(3)
    for (const completedTool of [false, true]) {
      const projectId = completedTool ? 'late-draft-completed-tools' : 'late-draft-no-tools'
      const lateScope = effectScope()
      const lateAssistant = lateScope.run(() => createAuthoringKnowledgeAssistant({ projectId, agentEngine: {
        ...shutdownEngine,
        run: async ({ signal, callbacks }) => {
          callbacks.onTask({ taskId: `task:${projectId}`, bookId: projectId })
          if (completedTool) {
            callbacks.onStatus({ phase: 'tool', tool: 'world_lookup', callId: 'lookup-done' })
            callbacks.onToolResult({ toolName: 'world_lookup', callId: 'lookup-done', result: { content: [{ type: 'text', text: '{"ok":true}' }] } })
          }
          await new Promise((_, reject) => signal.addEventListener('abort', () => reject(Object.assign(new Error('late transport abort'), { generatedText: '停止后回传的最后一段。' })), { once: true }))
        }
      } }))
      const lateRequest = lateAssistant.ask({ question: '最后一段需要持久保存' })
      await nextTick()
      lateScope.stop()
      expect(await lateRequest).toBe(false)
      const savedLate = conversationStore.load(projectId).conversation.messages.at(-1)
      expect(savedLate).toMatchObject({ text: '停止后回传的最后一段。', status: 'interrupted', stopReason: 'owner-disposed', failureReason: ASSISTANT_STOP_MESSAGES['owner-disposed'] })
      expect(savedLate.tools).toEqual(completedTool ? [expect.objectContaining({ status: 'completed' })] : [])
    }
    let preparedProposal, finishProposal
    const proposalStarted = new Promise(resolve => { preparedProposal = resolve })
    const proposalResult = new Promise(resolve => { finishProposal = resolve })
    const proposalScope = effectScope()
    const proposalAssistant = proposalScope.run(() => createAuthoringKnowledgeAssistant({ projectId: 'late-proposal-book', agentEngine: {
      ...shutdownEngine,
      run: async ({ callbacks }) => {
        callbacks.onTask({ taskId: 'late-proposal-task', bookId: 'late-proposal-book' })
        return { ok: true, finalContent: '已生成建议。', proposalChanges: [{ kind: 'chapter', targetId: 'original-chapter', field: 'content', after: '保留草稿。' }], finalToolResults: [] }
      },
      prepareProposal: async () => { preparedProposal(); return proposalResult }
    } }))
    const preparing = proposalAssistant.ask({ question: '准备建议时停止' })
    await proposalStarted
    proposalScope.stop()
    const retainedProposal = { bookId: 'late-proposal-book', changes: [{ kind: 'chapter', targetId: 'chapter', field: 'content', operation: 'append', before: '', after: '完整建议。' }] }
    finishProposal(retainedProposal)
    expect(await preparing).toBe(false)
    const savedProposalReply = conversationStore.load('late-proposal-book').conversation.messages.at(-1)
    expect(savedProposalReply).toMatchObject({ status: 'interrupted', stopReason: 'owner-disposed', text: '已生成建议。', proposal: retainedProposal })
  })

  it('applies assistant edits to the selected fields within the chapter grant', async () => {
    await checkPermissionMenu()
    await checkInlineEdits()
  })

  it('keeps assistant references, shortcuts and streamed answers usable', async () => {
    const { default: KnowledgeAssistant } = await import('../components/authoring/AuthoringKnowledgeAssistant.vue')
    const answer = { id: 'markdown-answer', kind: 'agent', role: 'assistant', text: '\n\n**人物**\n\n---\n\n1. 第一项\n2. 第二项\n\n<script>window.injected = true</script><a href="javascript:alert(1)">坏链接</a>', thinking: '核对资料。', tools: [{ name: 'world_lookup' }] }
    const panel = mount(KnowledgeAssistant, { props: { messages: [answer] }, global: { stubs: { AuthoringAgentTools: true } } })
    const pageFocus = vi.spyOn(document, 'hasFocus').mockReturnValue(true)
    try {
      // A press on label text first blurs to null, then focuses/activates its
      // input. Hiding details in between crashes Edge's native hit testing.
      // Test the parent popup lifecycle, not just radio/checkbox changes.
      async function checkPopupFocus(menu) {
        menu.element.open = true
        await menu.trigger('focusout', { relatedTarget: null })
        await nextTick()
        expect(menu.element.open).toBe(true)
        await menu.trigger('focusout', { relatedTarget: menu.get('summary').element })
        expect(menu.element.open).toBe(true)
        await menu.trigger('focusout', { relatedTarget: document.body })
        expect(menu.element.open).toBe(false)
        menu.element.open = true
        document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
        expect(menu.element.open).toBe(false)
        menu.element.open = true
        await menu.trigger('keydown', { key: 'Escape' })
        expect(menu.element.open).toBe(false)
      }
      expect(panel.get('textarea[aria-label="向助手提问"]').attributes('spellcheck')).toBe('false')
      await panel.setProps({ messages: [{ ...answer, usage: { totalTokens: 51843, inputTokens: 51095, cachedInputTokens: 42624, outputTokens: 748, reasoningTokens: 590 } }] })
      const usage = panel.get('.authoring-knowledge__answer-tokens')
      expect(usage.text()).toContain('51,843')
      expect(usage.attributes('title')).toContain('未缓存输入 8,471')
      expect(usage.attributes('title')).toContain('其中推理 590')
      const selection = { id: 's1', type: 'selection', title: '银扣·选段', text: '原稿中的一句话。', sourceLocator: '5-12' }
      const store = createAuthoringAssistantConversationStore()
      expect(store.saveConversation('quote-test', { agentRefs: [selection], agentSessions: [] }).ok).toBe(true)
      const refs = store.load('quote-test').conversation.agentRefs
      expect(refs[0]).toMatchObject(selection)
      const setAgentReferences = vi.fn()
      await panel.setProps({ agentState: { refs }, assistant: { setAgentReferences } })
      const attachment = panel.get('.authoring-knowledge__input-row .assistant-selection-quote')
      expect(attachment.text()).toContain(selection.text)
      await attachment.get('button').trigger('click')
      expect(setAgentReferences).toHaveBeenCalledWith([])
      const sessions = ref([])
      const chapter = { id: 'c1', type: 'chapter', title: '第一章　来信' }
      const referenceDraft = reactive({ enabled: true, refs: [] })
      const assistant = {
        sessions, agentContext: () => ({ chapterEntries: [chapter],
          worldEntries: [{ id: 'lin', type: 'worldbook', title: '林舟', aliases: ['小舟'] }] }),
        setAgentReferences(rows) {
          if (!sessions.value.length) sessions.value = [{ active: true, sessionId: 'first' }]
          referenceDraft.refs = rows
        }
      }
      await panel.setProps({ projectId: 'quote-test', agentState: referenceDraft, assistant })
      const picker = panel.get('.authoring-knowledge__tools')
      picker.element.open = true
      await picker.findAll('button').find(button => button.text() === '引用章节').trigger('click')
      await picker.get('[aria-pressed]').trigger('click')
      expect(referenceDraft.refs).toEqual([chapter])
      expect(picker.get('[aria-pressed]').attributes('aria-pressed')).toBe('true')
      await picker.get('[aria-pressed]').trigger('click')
      expect(referenceDraft.refs).toEqual([])
      const questionInput = panel.get('textarea[aria-label="向助手提问"]')
      picker.element.open = false
      await questionInput.setValue('@小舟')
      await picker.trigger('toggle')
      expect(panel.get('[role="option"]').text()).toBe('林舟')
      await questionInput.trigger('keydown', { key: 'Enter' })
      expect(referenceDraft.refs.map(row => row.id)).toEqual(['lin'])
      expect(panel.find('[role="option"]').exists()).toBe(false)
      picker.element.open = true
      await picker.findAll('button').find(button => button.text() === '引用章节').trigger('click')
      sessions.value = [{ active: true, sessionId: 'second' }]
      await nextTick()
      expect(picker.find('[aria-pressed]').exists()).toBe(false)
      await panel.setProps({ projectId: '', agentState: {}, assistant: null })
      await checkPopupFocus(panel.get('.authoring-knowledge__purpose'))
      await checkPopupFocus(panel.get('.authoring-knowledge__tools'))
      const { default: AgentTools } = await import('../components/authoring/AuthoringAgentTools.vue')
      const references = mount(AgentTools, { props: { assistant: { agentState: ref({}) } } })
      try { await checkPopupFocus(references.get('details')) }
      finally { references.unmount() }
      expect(panel.find('.authoring-knowledge__markdown strong').text()).toBe('人物')
      expect(panel.findAll('.authoring-knowledge__markdown ol li')).toHaveLength(2)
      expect(panel.find('.authoring-knowledge__markdown hr').exists()).toBe(true)
      expect(panel.find('.authoring-knowledge__markdown script').exists()).toBe(false)
      expect(panel.find('.authoring-knowledge__markdown a').attributes('href')).toBeUndefined()
      expect(panel.findAll('.authoring-knowledge__process > details')).toHaveLength(2)
      expect(panel.find('.authoring-knowledge__process details').element.open).toBe(false)
      await panel.setProps({ messages: [{ ...answer, text: '**流式' }] })
      await panel.setProps({ messages: [{ ...answer, text: '**流式完成**' }] })
      expect(panel.find('.authoring-knowledge__markdown strong').text()).toBe('流式完成')
      const draft = { status: 'generating', text: '雷米推开了门。' }
      await panel.setProps({ messages: [{ ...answer, text: '', status: 'running', generatedDrafts: [draft] }] })
      expect(panel.findAll('.authoring-knowledge__answer-text')).toHaveLength(1)
      expect(panel.get('.authoring-knowledge__answer-text').text()).toBe(draft.text)
      expect(panel.find('.authoring-knowledge__edit-actions').exists()).toBe(false)
      await panel.setProps({ messages: [{ ...answer, text: '', status: 'running', generatedDrafts: [{ ...draft, text: '' }] }] })
      expect(panel.get('.authoring-knowledge__answer-text').text()).toBe('')
      await panel.setProps({ messages: [{ ...answer, text: '已生成正文。', status: 'completed', generatedDrafts: [] }] })
      expect(panel.get('.authoring-knowledge__answer-text').text()).toBe('已生成正文。')
    } finally { pageFocus.mockRestore(); panel.unmount() }

    const { default: BlockComposer } = await import('../components/authoring/AuthoringBlockComposer.vue')
    const composer = mount(BlockComposer, { props: { target: {}, generating: true, staleResult: { text: '他拾起信封。', streaming: true, adoptable: false } } })
    try {
      expect(composer.get('[data-test="block-stale-preview"]').text()).toBe('他拾起信封。')
      expect(composer.text()).not.toContain('保存为构思')
      expect(composer.text()).not.toContain('已等待')
      expect(composer.text()).not.toContain('仍在等待模型返回')
      expect(composer.find('textarea').exists()).toBe(false)
      await composer.setProps({ generating: false, staleResult: { text: '他拾起信封。', streaming: false, adoptable: false } })
      expect(composer.text()).toContain('保存为构思')
    } finally { composer.unmount() }
  })

  it('keeps aliases, mentions and same-name entries attached to the selected entity', async () => {
    expect(settingAliases('阿岚，阿岚\n小岚')).toEqual(['阿岚', '小岚'])
    expect(getProfileTemplate('free').fields).toEqual([])
    expect(profileFromEntry({ content: '【气候】海风\n【旧字段】保留' }, 'free')).toMatchObject({ template: 'free', values: { 气候: '海风', 旧字段: '保留' } })
    expect(settingDeletionImpact([{ id: 'a', links: ['b'] }, { id: 'b' }], 'b').map(entry => entry.id)).toEqual(['a'])

    const { default: Notebook } = await import('../components/writing/WritingNotebookEditor.vue')
    const manuscript = createWritingDocument('她叫阿青。')
    const nodeId = manuscript.content[0].content[0].attrs.nodeId
    const entries = [{ id: 'a', name: '阿青', content: '管家。' }, { id: 'b', name: '青禾', content: '车夫。' }]
    const notebook = mount(Notebook, {
      attachTo: document.body,
      props: { document: manuscript, worldbookEntries: entries }
    })
    await flushPromises()
    await notebook.setProps({
      worldbookMentions: [{ nodeId, start: 2, end: 4, entryType: 'ambiguous', entryId: 'a', entryIds: ['a', 'b'] }]
    })
    const marker = notebook.get('.writing-worldbook-mention.is-ambiguous').element
    expect(marker.textContent).toBe('阿青')
    vi.useFakeTimers()
    try {
      marker.click()
      expect(notebook.emitted('worldbook-mention-click')).toBeUndefined()
      marker.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }))
      marker.dispatchEvent(new MouseEvent('pointerout', { bubbles: true }))
      await vi.advanceTimersByTimeAsync(400)
      expect(document.querySelector('.writing-mention-preview')).toBeNull()
      marker.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }))
      await vi.advanceTimersByTimeAsync(400)
      const buttons = document.querySelectorAll('.writing-mention-preview button')
      expect(buttons).toHaveLength(2)
      expect(buttons[1].textContent).toContain('车夫。')
      buttons[1].click()
      expect(notebook.emitted('worldbook-mention-click')).toEqual([['b']])
      await notebook.setProps({ worldbookMentions: [] })
      expect(notebook.find('.writing-worldbook-mention').exists()).toBe(false)
    } finally { notebook.unmount(); vi.useRealTimers() }

    const { default: StatementForm } = await import('../components/authoring/WorldStatementForm.vue')
    const entities = ['a', 'b'].map(id => ({ id, name: '青石', label: '青石 · ' + id, key: 'wbentry:world:' + id }))
    const form = mount(StatementForm, { props: { book: { id: 'book', title: '山上' }, entities } })
    try {
      await form.get('[name="subject"]').setValue('a')
      await form.get('[name="predicate"]').setValue('照看')
      await form.get('[name="objectMode"]').setValue('entity')
      await form.get('[name="target"]').setValue('b')
      await form.get('[name="storyAt"]').setValue('0')
      await form.trigger('submit')
      const fact = form.emitted('save')[0][0]
      expect(fact).toMatchObject({ subjectKey: entities[0].key, objectRef: entities[1].key, authority: 'fact', storyAt: 0 })
      await form.get('[name="authority"]').setValue('rumor')
      await form.trigger('submit')
      expect(form.emitted('save')[1][0]).toMatchObject({ subjectKey: entities[0].key, objectRef: entities[1].key, authority: 'rumor', storyAt: null })
    } finally { form.unmount() }

    const entityTypes = { person: 'character', place: 'location', organization: 'organization', ability: 'lore', item: 'item' }
    for (const [category, entryType] of Object.entries(entityTypes)) {
      const selection = createAuthoringEntitySelection({
        id: `selection-${category}`,
        text: `${category}-name`,
        category,
        projectId: 'book-1',
        rationale: '候选依据'
      })
      expect(buildAuthoringEntityEntry(selection)).toBe(null)
      const command = createAuthoringEntityEntryCommand(selection, { projectId: 'book-1', worldbookId: 'wb-real' })
      expect(buildAuthoringEntityEntry(command)).toMatchObject({
        type: entryType,
        metadata: { authoringEntityKind: category, authoringSelectionId: `selection-${category}` }
      })
      expect(createAuthoringEntitySelectionReceipt(command, { entry: { id: `entry-${category}` } })).toMatchObject({
        projectId: 'book-1',
        worldbookId: 'wb-real',
        sourceRef: `worldbook-entry:entry-${category}`
      })
    }
    expect(createAuthoringEntitySelection({ text: '无效分类', category: 'unknown' })).toBe(null)
    expect(createAuthoringEntityEntryCommand(
      createAuthoringEntitySelection({ text: '错书', category: 'person', projectId: 'book-1' }),
      { projectId: 'book-2', worldbookId: 'wb-2' }
    )).toBe(null)
    const conflictSelection = createAuthoringEntitySelection({ text: '阿昭', category: 'person', projectId: 'book-1' })
    expect(findAuthoringEntitySelectionConflicts(conflictSelection, {
      id: 'wb-real', entries: [{ id: 'char-lina', type: 'character', name: '林昭', keysSecondary: ['阿昭'] }]
    })).toMatchObject([{ entryId: 'char-lina', sourceRef: 'worldbook-entry:char-lina', sameType: true }])

    for (const category of Object.keys(entityTypes)) {
      const names = []
      for (let batch = 0; batch < 10; batch++) {
        names.push(...generateWritingNames({ category, count: 12, exclude: names, random: () => 0.5 }))
      }
      expect(new Set(names).size, category).toBe(120)
    }

    for (const language of ['western', 'japanese']) {
      expect(generateWritingNames({ language, length: 'multi', gender: 'female', count: 12 }).length).toBe(12)
    }
    expect(generateWritingNames({ language: 'chinese', length: 'multi', gender: 'male', surname: '顾', count: 8 }).every((name) => name.startsWith('顾') && name.length >= 4)).toBe(true)
  })

  it('preserves illustration references and locked text through editing', () => {
    const sourceDocument = createWritingDocument('前文。\n\n![雾港](pinax-media://media-1)\n')
    expect(validateWritingDocument(sourceDocument)).toMatchObject({ valid: true })
    const mediaNode = sourceDocument.content.flatMap((unit) => unit.content).find((node) => node.type === 'mediaReference')
    expect(mediaNode?.attrs).toMatchObject({
      kind: 'media-reference',
      mediaAssetId: 'media-1',
      alt: '雾港'
    })
    const roundTripped = editorContentToWritingDocument(
      writingDocumentToEditorContent(sourceDocument),
      sourceDocument
    )
    expect(validateWritingDocument(roundTripped)).toMatchObject({ valid: true })
    expect(getWritingDocumentMarkdown(roundTripped)).toContain('![雾港](pinax-media://media-1)')
    expect(getWritingDocumentMarkdown(roundTripped)).not.toContain('data:image')

    expect(getAuthoringIllustrationSourceRefs({
      projectId: 'book-1',
      prompt: '雾港夜景',
      sourceRefs: ['chapter:chapter-1', 'worldbook-entry:location-harbor', 'scene-projection:chapter-1:unit-1'],
      sourceRevisions: {
        'chapter:chapter-1': 'chapter-rev-4',
        'worldbook-entry:location-harbor': 'entry-rev-2',
        'scene-projection:chapter-1:unit-1': 'scene-rev-3'
      }
    }, {
      mediaAssetId: 'media-1',
      sourceRefs: [{ refType: 'chapter', refId: 'chapter-1', projectId: 'book-1' }]
    })).toEqual(expect.arrayContaining([
      expect.objectContaining({ refType: 'chapter', refId: 'chapter-1', version: 'chapter-rev-4' }),
      expect.objectContaining({ refType: 'worldbook-entry', refId: 'location-harbor', version: 'entry-rev-2' }),
      expect.objectContaining({ refType: 'scene-projection', refId: 'chapter-1:unit-1', version: 'scene-rev-3' }),
      expect.objectContaining({ refType: 'image', refId: 'media-1' })
    ]))

    expect(normalizeWritingTypography({ blockBoundaries: 'all' }).blockBoundaries).toBe('all')
    expect(normalizeWritingTypography({ blockBoundaries: 'broken' }).blockBoundaries).toBe('current')
    const lock = { text: '别动', start: 0, end: 2 }
    expect(validateWritingLockedSegments('别动，再说别动', '改掉，再说别动', [lock])).toBe(false)
    expect(validateWritingLockedSegments('别动，再说别动', '别动，再说一句', [lock])).toBe(true)
    expect(validateWritingLockedSegments('😀别动，结束', '😀别动，再说', [{ text: '别动', start: 2, end: 4 }])).toBe(true)
    expect(normalizeWritingCandidates([{ text: '改掉，再说别动', lockedSegments: [] }], { baseText: '别动，再说别动', lockedSegments: [lock] })).toHaveLength(0)
  })

  it('wraps keyboard focus from the first control to the last', () => {
    const dialog = document.createElement('div')
    dialog.innerHTML = '<button type="button">first</button><button type="button">last</button>'
    document.body.appendChild(dialog)
    try {
      const [first, last] = dialog.querySelectorAll('button')
      first.focus()
      const backwards = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, cancelable: true })
      expect(trapFocusWithin(backwards, dialog)).toBe(true)
      expect(document.activeElement).toBe(last)
    } finally {
      dialog.remove()
    }
  })
})
