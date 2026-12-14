import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import express from 'express'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { copyAssistantRuntimeFiles } from './extend-assistant-runtime.mjs'
import { createStoryAgentRouter } from '../server/routes/storyagent.js'
import { createStoryAgentEngine } from '../src/services/agents/storyagent/agentEngine.js'
import { createAuthoringStoryAgent } from '../src/services/agents/storyagent/authoringIntegration.js'
import { buildResourceSnapshot } from '../src/services/agents/storyagent/piNarrativeAgentBridge.js'
import { createAuthoringAssistantConversationStore } from '../src/services/agents/authoring/authoringAssistantConversationStore.js'
import { createBrowserStorageRepository } from '../src/services/storage/browserStorageRepository.js'
import { runExperienceAgentGeneration } from '../src/services/agents/storyagent/experienceAgentRoute.js'
import { KIT_TASK_PLANE_ENDPOINT } from '../shared/kitTaskPlane.js'

let checks = 0
const check = (condition, message) => { assert.ok(condition, message); checks++; console.log(`✓ ${message}`) }
const project = { __v_isRef: true, value: 'book-a' }
let sent
const engine = createStoryAgentEngine({ projectId: project, resolveContext: bookId => ({ bookTitle: bookId, worldEntries: [], chapterEntries: [] }), bridge: { run: async input => { sent = input; return { ok: true } } } })
const frozen = engine.prepare({ text: '原始请求' })
project.value = 'book-b'
await engine.run({ prepared: frozen, text: '原始请求' })
check(sent.bookId === 'book-a' && !sent.bookId.includes('Object'), 'Vue ref 归属被正确展开，冻结后切书不改变请求')

const fakeMap = new Map()
const repo = createBrowserStorageRepository({ getItem: key => fakeMap.get(key) ?? null, setItem: (key, value) => fakeMap.set(key, value) })
const store = createAuthoringAssistantConversationStore({ storage: repo })
const message = { id: 'a1', role: 'assistant', kind: 'agent', projectId: 'book-a', text: '完整结果', status: 'completed', taskId: 'task-a', thinking: '思'.repeat(6000), tools: [] }
check(store.saveConversation('book-a', { messages: [message], activeSessionId: 's1', agentTaskId: 'task-a', agentSessions: [{ sessionId: 's1', projectId: 'book-a', messages: [message] }] }).ok, 'Agent 对话使用既有存储真源')
const loaded = store.load('book-a').conversation
check(loaded.messages[0].text === '完整结果' && loaded.agentTaskId === 'task-a' && loaded.messages[0].thinking.length === 4000, '刷新保留输出与任务 ID，思考过程有界')
check(store.load('book-b').conversation === null, '另一作品看不到当前作品的输出')
check([...fakeMap.keys()].every(key => key.startsWith('authoring_assistant_conversation:')), '没有第二套 Agent 会话存储键')

const workspaceReads = []
const workspaceBook = { id: 'book-a', worldbookId: 'world-a', chapters: [] }
const worldFoundation = `低魔西幻，城镇以修道院钟声报时。${'背景细节。'.repeat(600)}基础末句。`
const workspaceWorld = { id: 'world-a', worldDescription: worldFoundation, writingStyle: '朴素而有行动感。', entries: [
  { id: 'local', name: '当前人物', content: '当前设定' },
  { id: 'style', name: '叙述语域', type: 'style', content: '用本书的时代与称谓叙述。', injection: { mode: 'constant' } },
  { id: 'triggered-rule', name: '仪式规则', type: 'rule', content: '仪式需要两位见证者。', keys: ['仪式'], injection: { mode: 'selective' } }
] }
const workspaceAgent = createAuthoringStoryAgent({
  projectId: workspaceBook.id, getBook: () => workspaceBook,
  getWorldbook: () => workspaceWorld,
  readBooks: () => [workspaceBook, { id: 'book-b', worldbookId: 'world-b', chapters: [] }],
  readWorldbookSnapshot: id => { workspaceReads.push(id); return { id, entries: [{ id: 'other', name: '其他人物', content: '其他设定' }] } }
})
const permissionTarget = workspaceAgent.permissionContext()
check(permissionTarget.bookId === 'book-a' && permissionTarget.kernel.serialization.blocks.length === 0 && workspaceAgent.chapterOptions().length === 0 && workspaceReads.length === 0, '权限目标及章节选项不读取其他作品或装配正文与设定上下文')
const workspacePrepared = workspaceAgent.prepare({ text: '查阅作品' })
check(workspaceReads.join(',') === 'world-b' && JSON.stringify(workspacePrepared).includes('其他设定') && JSON.stringify(workspacePrepared).includes('当前设定'), '当前世界书复用已绑定对象，跨作品查阅经注入的只读快照入口')
const orientation = workspacePrepared.kernel.serialization.blocks
check(orientation.find(block => block.kind === 'worldbook-foundation')?.text.includes(worldFoundation) && orientation.find(block => block.kind === 'writing-constraints')?.text.includes('用本书的时代与称谓叙述。'), '空章节的外层助手也收到完整世界基础与已启用文风')
check(!orientation.find(block => block.kind === 'writing-constraints')?.text.includes('两位见证者') && workspaceAgent.prepare({ text: '写仪式开场' }).kernel.serialization.blocks.find(block => block.kind === 'writing-constraints')?.text.includes('两位见证者'), '选择性规则沿用作者触发条件，并扫描本轮请求')
workspaceBook.worldbookId = 'world-missing'
const unboundOrientation = workspaceAgent.prepare({ text: '继续' }).kernel.serialization.blocks
check(!unboundOrientation.some(block => ['worldbook-foundation', 'writing-constraints'].includes(block.kind)), '绑定改变后不会把旧库背景和规则传给另一作品')
workspaceBook.worldbookId = 'world-a'

const clearedBook = { id: 'cleared-book', chapters: [{ id: 'cleared-chapter', content: '已删除的旧稿' }] }
const clearedAgent = createAuthoringStoryAgent({ projectId: clearedBook.id, getBook: () => clearedBook, getChapter: () => clearedBook.chapters[0], getLiveText: () => '' })
const clearedPrepared = clearedAgent.prepare({ text: '重新写开头' })
const cleared = buildResourceSnapshot(clearedPrepared.index).domains.manuscript[0]
check(cleared.text === '' && cleared.summary === '' && cleared.sourceLength === 0, '作者清空正文后，准备和工具快照均不回填旧稿')

workspaceWorld.entries.push({ id: 'long-details', name: '长属性人物', type: 'character', content: '人物正文', profile: { values: { history: '经历。'.repeat(1000) + '属性末句。' } } })
const detailSnapshot = buildResourceSnapshot(workspaceAgent.prepare({ text: '查阅长属性人物' }).index).domains.world_lookup.find(item => item.id === 'long-details')
check(detailSnapshot.text.startsWith('人物正文') && detailSnapshot.text.endsWith('属性末句。') && detailSnapshot.sourceLength === detailSnapshot.text.length, '人物正文与完整属性共同进入可读取的设定快照')

let books = [{ id: 'book-a', chapters: [{ id: 'chapter-a', content: '', editorDocument: null }] }]
let saves = 0
let published = false
let allowSave = false
const adopter = createAuthoringStoryAgent({ projectId: 'book-a', getBook: () => books[0], getChapter: () => books[0].chapters[0], persistCurrent: () => true,
  readBooks: () => books, saveBooks: () => { saves++; return { ok: allowSave } }, publishBooks: next => { books = next; published = true } })
const candidate = { ...message, chapterId: 'chapter-a' }
check(!(await adopter.adopt({ ...candidate, status: 'failed' })).ok && saves === 0, '失败输出不能进入正文')
check(!(await adopter.adopt({ ...candidate, projectId: 'book-b' })).ok && saves === 0, '另一作品的候选不能采纳')
check(!(await adopter.adopt(candidate)).ok && !published && books[0].chapters[0].content === '', '持久化失败不发布新正文')
allowSave = true
check((await adopter.adopt(candidate)).ok && published && books[0].chapters[0].content.includes('完整结果'), '保存成功后才发布采纳正文')
check(!(await adopter.adopt(candidate)).ok, '同一候选不能重复追加')

let native = 0
let adapter = 0
const nativeRun = async () => { native++; return { ok: true, finalText: '验收后的正文' } }
const route = { run: async () => { adapter++; return { ok: true, finalText: '候选正文' } } }
await runExperienceAgentGeneration({ taskContract: { kind: 'roleplay' } }, nativeRun, { enabled: true, route })
check(native === 1 && adapter === 0, '严格任务不会绕过原生发布前验收')
const visible = []
await runExperienceAgentGeneration({ callbacks: { onChunk: chunk => visible.push(chunk.content) } }, nativeRun, { enabled: true, route })
check(adapter === 1 && visible.join('') === '候选正文', '普通体验回合完成后发布 Adapter 正文')
await assert.rejects(runExperienceAgentGeneration({}, nativeRun, { enabled: true, route: { run: async () => ({ ok: false }) } }))
check(native === 1, '已经失败的 Adapter 任务不会自动重跑另一套引擎')

const upstreamCalls = []
const app = express()
app.use(express.json())
app.use('/api/storyagent', createStoryAgentRouter({ fetchImpl: async (url, options) => {
  upstreamCalls.push({ url: String(url), options })
  return new Response(JSON.stringify({ ok: true }), { headers: { 'content-type': 'application/json' } })
} }))
const server = createServer(app)
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const base = `http://127.0.0.1:${server.address().port}/api/storyagent`
try {
  const token = 'a'.repeat(64)
  const prefix = `pa_${createHash('sha256').update(token).digest('hex').slice(0, 24)}_`
  const owned = `${prefix}task`
  const headers = { 'x-pinax-agent-session': token, 'content-type': 'application/json' }
  check((await fetch(`${base}/v1/pinax/tasks/list`, { headers })).status === 404, '公网入口不提供全站任务列表')
  check((await fetch(`${base}/v1/pinax/tasks/not-owned`, { headers })).status === 404, '公网入口拒绝读取他人任务')
  check((await fetch(`${base}/v1/pinax/tasks/${owned}`, { headers })).ok, '当前浏览器可以读取自己的任务')
  check((await fetch(`${base}/v1/pinax/tasks/${owned}/cancel`, { method: 'POST', headers })).ok, '当前浏览器可以停止自己的任务')
  check((await fetch(`${base}/v1/pinax/tasks`, { method: 'POST', headers, body: JSON.stringify({ taskId: 'foreign' }) })).status === 403, '不能指定他人的任务 ID 创建任务')
  check(upstreamCalls.length === 2 && upstreamCalls.every(call => call.url.startsWith(`${KIT_TASK_PLANE_ENDPOINT}/`)), '被拒绝的请求不转发，运行地址只由服务器决定')
  check((await fetch(`${base}/v1/pinax/tasks/not-owned/steer`, { method: 'POST', headers, body: JSON.stringify({ id: 'q', text: '补充', bookId: 'book-a' }) })).status === 404, '不能向其他浏览器的运行任务发送补充')
  const liveInput = { id: 'queued-one', text: '保留人物姓名', bookId: 'book-a', assistantPolicy: { mode: 'auto' }, modelConfig: { model: 'override' } }
  const liveResponse = await fetch(`${base}/v1/pinax/tasks/${owned}/steer`, { method: 'POST', headers, body: JSON.stringify(liveInput) })
  check(liveResponse.ok && JSON.stringify(JSON.parse(upstreamCalls.at(-1).options.body)) === JSON.stringify({ id: liveInput.id, text: liveInput.text, bookId: liveInput.bookId }), '运行中补充只转发文字与归属，不接受替换模型或扩大权限')
  const previousPublic = process.env.PINAX_PUBLIC_ORIGINS
  process.env.PINAX_PUBLIC_ORIGINS = 'https://example.invalid'
  try {
    check((await fetch(`${base}/model`, { method: 'POST', headers, body: '{}' })).status === 403, '公网不能修改服务端模型')
    const model = await (await fetch(`${base}/model`)).json()
    check(model.ok === true && model.readOnly === true && !('apiKey' in model) && !('baseURL' in model), '公网模型状态可读且不泄露密钥或私有地址')
    await fetch(`${base}/v1/pinax/tasks`, { method: 'POST', headers, body: JSON.stringify({ taskId: `${prefix}budget`, budget: { maxModelSteps: 1000, maxCallsPerTurn: 1000, agentTimeoutMs: 1000000 } }) })
    const budget = JSON.parse(upstreamCalls.at(-1).options.body).budget
    check(budget.maxModelSteps === 8 && budget.maxCallsPerTurn === 6 && budget.agentTimeoutMs === 240000, '客户端不能提高服务端任务预算')
  } finally { if (previousPublic === undefined) delete process.env.PINAX_PUBLIC_ORIGINS; else process.env.PINAX_PUBLIC_ORIGINS = previousPublic }

} finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)) }
// Exercise the exact files copied into the packaged runtime without a supplier call.
const extensionDir = await mkdtemp(path.join(tmpdir(), 'pinax-question-extension-'))
try {
  await writeFile(path.join(extensionDir, 'package.json'), '{"type":"module"}')
  copyAssistantRuntimeFiles(extensionDir)
  const { reserveAssistantCreateIds, validateAssistantChanges } = await import(pathToFileURL(path.join(extensionDir, 'assistantEditProposal.js')).href)
  const create = { kind: 'worldbook', targetId: 'mooring', operation: 'create', field: 'content', title: '渡口', entryType: 'entity',
    before: '', after: '停在北岸', reason: '建立背景' }
  const validated = validateAssistantChanges({ changes: [create] })
  const [reserved] = reserveAssistantCreateIds(validated, { worldbook: [{ id: 'mooring' }] })
  check(reserved.targetId !== create.targetId && reserved.entryType === 'entity', '独立助手运行包沿用 Core 对象类型，新增时消解 ID 冲突')
  assert.throws(() => validateAssistantChanges({ changes: [{ ...create, entryType: 'general' }] }), /新条目类型无效/)
  const { createAssistantTask, assistantToolGuard } = await import(pathToFileURL(path.join(extensionDir, 'assistantTask.js')).href)
  const task = createAssistantTask({ bookId: 'book-a', kernel: { blocks: [] }, assistantPolicy: { mode: 'read', bookId: 'book-a' } }, { domains: {} })
  const questionTool = task.tools.find(tool => tool.name === 'request_user_input')
  check(questionTool?.executionMode === 'sequential' && !task.tools.some(tool => tool.name === 'submit_edit_proposals'), '只读也可询问；提问批次串行，不能并发绕过等待或获得写入权限')
  const invalid = await questionTool.execute('bad', { questions: [{ id: 'same', question: 'A' }, { id: 'same', question: 'B' }] })
  check(invalid.isError && task.state.delivery === null, '拒绝重复问题 ID，不产生虚假的等待状态')
  task.state.acceptedCalls = 6
  check(assistantToolGuard(task, 'request_user_input', { maxCallsPerTurn: 6 }) === undefined, '工具预算耗尽仍可向作者提问，不强迫猜测交付')
  const result = await questionTool.execute('question-call', { questions: [{ id: 'direction', question: '更新正文还是设定？', options: [] }] })
  const payload = JSON.parse(result.content[0].text)
  check(payload.waitingForAuthor && task.state.delivery.outcome === 'needs_input' && task.state.proposal === null && assistantToolGuard(task, 'submit_edit_proposals', { maxCallsPerTurn: 6 })?.block === true, '提问后暂停，不允许继续修改；保留问题供原任务续接')
} finally { await rm(extensionDir, { recursive: true, force: true }) }
console.log(`storyagent-integration-smoke: ${checks}/${checks} passed`)
