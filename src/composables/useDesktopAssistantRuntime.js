import { modelMessage } from '../services/agents/authoring/assistantHistory.js'
import { computed, ref } from 'vue'
import { getItem, setItem } from './useStorage.js'

const key = 'pinax_desktop_assistant_runtime'
const connectionsKey = key + '_connections'
const modelsKey = key + '_models'
const bridge = globalThis.pinaxDesktop?.chapterReview
const saved = bridge && getItem(key)
export const selectedRuntime = ref(saved?.id ? saved : null)
export const desktopAssistantAvailable = Boolean(bridge)
export const availableRuntimes = ref([])
export const scanningRuntimes = ref(false)
export const runtimeError = ref('')
export const externalAssistant = computed(() => Boolean(selectedRuntime.value))
export const connections = ref(getItem(connectionsKey) || (selectedRuntime.value ? [selectedRuntime.value] : []))
const preferences = ref(getItem(modelsKey) || {})
const catalogsKey = key + '_catalogs'
const catalogs = ref(getItem(catalogsKey) || {})
const pendingModels = new Map()
const catalogErrors = ref({})
const loading = ref({})
export const currentModel = computed(() => preferences.value[selectedRuntime.value?.id] || '')
export const modelChoices = computed(() => catalogs.value[selectedRuntime.value?.id] || [])
export const modelError = computed(() => catalogErrors.value[selectedRuntime.value?.id] || '')
export const loadingModels = computed(() => Boolean(loading.value[selectedRuntime.value?.id]))
let discovery

export function runtimeName(runtime) {
  return runtime.name === 'agy' ? 'Antigravity' : 'Codex'
}

export function scanRuntimes() {
  if (discovery) return discovery
  scanningRuntimes.value = true
  runtimeError.value = ''
  discovery = bridge('discover').then(items => {
    availableRuntimes.value = items
    return items
  }).catch(error => {
    runtimeError.value = error.message
    throw error
  }).finally(() => {
    scanningRuntimes.value = false
    discovery = null
  })
  return discovery
}

export function connectRuntime(agent) {
  const list = [...connections.value.filter(item => item.id !== agent.id), agent]
  if (!setItem(connectionsKey, list)) throw new Error('助手设置未能保存。')
  connections.value = list
}

export async function importRuntime() {
  if (discovery) await discovery
  const agent = await bridge('import')
  if (agent) {
    availableRuntimes.value = [...availableRuntimes.value.filter(item => item.id !== agent.id), agent]
    connectRuntime(agent)
  }
  return agent
}

export function chooseModel(id) {
  const agent = selectedRuntime.value
  if (!agent) return
  const next = { ...preferences.value, [agent.id]: id }
  if (!setItem(modelsKey, next)) { catalogErrors.value[agent.id] = '模型选择未保存，请重试。'; return }
  preferences.value = next
}

export function loadModels(agent = selectedRuntime.value, refresh = false) {
  if (!agent) return
  const id = agent.id
  if (pendingModels.has(id)) return pendingModels.get(id)
  if (!refresh && (Array.isArray(catalogs.value[id]) || catalogErrors.value[id])) return
  loading.value[id] = true
  delete catalogErrors.value[id]
  const request = (async () => {
    const models = await bridge('models', { runtime: id })
    const unique = new Map()
    for (const model of models) {
      if (typeof model?.id === 'string' && model.id) unique.set(model.id, { id: model.id, name: model.name || model.id })
    }
    if (!unique.size) throw new Error('助手没有返回可选模型。')
    const next = { ...catalogs.value, [id]: [...unique.values()] }
    catalogs.value = next
    if (!setItem(catalogsKey, next)) throw new Error('模型目录未能保存。')
  })().catch(error => { catalogErrors.value[id] = error.message }).finally(() => {
    loading.value[id] = false
    pendingModels.delete(id)
  })
  pendingModels.set(id, request)
  return request
}

export function selectRuntime(runtime) {
  if (!setItem(key, runtime)) { runtimeError.value = '助手设置未能保存。'; return }
  selectedRuntime.value = runtime
  runtimeError.value = ''
}

export function desktopEditAnswerText(text, streaming = false) {
  return String(text || '').split('\n').map(line => {
    const handoff = /[，,、；;。\s]*(?:并\s*)?(?:已\s*)?提交给\s*Pinax(?:\s*处理)?\s*(?:[（(]\s*待\s*(?:Pinax\s*)?(?:审核|审阅|采纳|应用)(?:\s*[/／、]\s*(?:应用|采纳|审核))?\s*[）)]?)?\s*[：:。.!！]?\s*\*{0,2}\s*$/iu
    const incomplete = /[，,、；;。\s]*(?:并\s*)?(?:已\s*)?提交给\s*Pinax[^。\n]*$/iu
    let content = line.replace(handoff, '')
    if (streaming && content === line) content = line.replace(incomplete, '')
    if (content === line) return line
    if (content.trimStart().startsWith('**') && !content.trimEnd().endsWith('**')) content += '**'
    return content.replace(/^(\s*(?:[-*]\s+)?(?:\*\*)?)已([^《「“，。]{1,12}?)了(?=[《「“])/u, '$1$2')
      .replace(/^(\s*(?:[-*]\s+)?(?:\*\*)?)已/u, '$1')
  }).join('\n').trim()
}

export function updateDesktopReply(message, progress) {
  if (progress.usage) message.usage = progress.usage
  if (typeof progress.text === 'string') message.text = progress.text
  if (typeof progress.delta === 'string') message.text += progress.delta
  const update = progress.tool
  if (!update?.callId) return
  let tool = message.tools.find(item => item.callId === update.callId)
  if (tool) Object.assign(tool, update)
  else {
    tool = { name: '工具调用', status: 'running', ...update }
    message.tools.push(tool)
  }
  if (progress.result !== undefined || tool.status === 'failed' || tool.status === 'completed') {
    let result = message.toolResults.find(item => item.callId === tool.callId)
    if (!result) {
      result = { callId: tool.callId }
      message.toolResults.push(result)
    }
    result.toolName = tool.name
    result.isError = tool.status === 'failed'
    if (progress.result !== undefined) result.result = progress.result
  }
}

export function desktopConversationDelta(messages, runtimeId) {
  const index = messages.findLastIndex(message => message.desktopRuntimeId === runtimeId && message.status === 'completed')
  if (index < 0 || index === messages.length - 1) return
  let author = ''
  let text = ''
  for (let i = index + 1; i < messages.length; i += 1) {
    const message = modelMessage(messages[i])
    if (message.role === 'user') author = message.question
    else if (author && message.role === 'assistant' && message.status === 'completed') {
      const answer = message.answer?.stale ? '' : message.answer?.answer || message.text
      if (answer) text = (text + '\n作者：' + author + '\n助手：' + answer).slice(-2400)
      author = ''
    }
  }
  return { after: messages[index].id, text: text.trim() }
}

export async function askDesktopAssistant(runtime, context, question, conversation, signal, requestId, onProgress) {
  if (!context?.chapterId) throw new Error('请先打开本地作品的一章，再向本地助手提问。')
  return runDesktopAssistant('run', runtime, { ...context, question, conversation }, signal, requestId, onProgress)
}

export async function runDesktopAssistant(action, runtime, input, signal, requestId, onProgress) {
  const model = preferences.value[runtime.id] || ''
  if (signal.aborted) throw new Error('已停止')
  const unsubscribe = onProgress && globalThis.pinaxDesktop.onChapterReviewProgress?.(requestId, onProgress)
  const stop = () => { void bridge('cancel', { requestId }).catch(() => {}) }
  signal.addEventListener('abort', stop, { once: true })
  try {
    return await bridge(action, { ...input, runtime: runtime.id, model, requestId })
  } finally { unsubscribe?.(); signal.removeEventListener('abort', stop) }
}
