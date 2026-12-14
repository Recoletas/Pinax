import { writeModelPreference } from './modelConfigEvents.js'
/**
 * Shared text model catalog. The server default is read-only and never stores its
 * credentials in the browser. User profiles and their selected default remain in
 * the existing storage keys; selection does not POST a global runtime change.
 * Each generation captures its chosen profile and forwards a request-scoped
 * configuration through the kernel. Legacy apiSettings migration stays intact.
 */
import { STORAGE_KEYS } from '../composables/useStorage'

const TASK_ROUTES_KEY = 'text_model_task_routes_v1'
export const TEXT_MODEL_TASKS = Object.freeze({
  assistant: '助手', inline: '续写', rehearsal: '推演', review: '审稿', settlement: '章回结算', utility: '辅助工具'
})

export function readTextModelRoutes(options = {}) {
  const raw = resolveStorage(options.storage).getItem(TASK_ROUTES_KEY)
  try {
    const parsed = JSON.parse(raw || '{}')
    return Object.fromEntries(Object.entries(parsed || {}).filter(([task, id]) => Object.hasOwn(TEXT_MODEL_TASKS, task) && typeof id === 'string'))
  } catch { return {} }
}

export function saveTextModelRoute(task, id, options = {}) {
  const storage = resolveStorage(options.storage)
  if (!Object.hasOwn(TEXT_MODEL_TASKS, task)) throw new Error('未知文本模型任务')
  if (id && !listTextProviderConfigs({ storage }).some(config => config.id === id)) throw new Error('模型配置不存在')
  const routes = readTextModelRoutes({ storage })
  if (id) routes[task] = id
  else delete routes[task]
  writeModelPreference(storage, TASK_ROUTES_KEY, JSON.stringify(routes), 'text')
}

export const BUILTIN_TEXT_CONFIG_ID = 'text-server-model'

// 文本 provider 的唯一前端目录；设置 UI 与生成调用都消费这里，避免多处漂移。
export const TEXT_PROVIDER_TYPES = Object.freeze([
  { id: 'deepseek', name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', defaultModel: 'deepseek-v4-flash' },
  { id: 'openai', name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', defaultModel: '' },
  { id: 'siliconflow', name: 'SiliconFlow', baseUrl: 'https://api.siliconflow.cn/v1', defaultModel: '' },
  { id: 'openrouter', name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', defaultModel: '' },
  { id: 'ollama', name: 'Ollama (本地)', baseUrl: 'http://localhost:11434', defaultModel: '' },
  { id: 'groq', name: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', defaultModel: '' },
  { id: 'moonshot', name: 'Moonshot', baseUrl: 'https://api.moonshot.cn/v1', defaultModel: '' },
  // Anthropic 线：内核按 anthropic-messages 传输接入。baseUrl 不带 /v1（SDK 自行拼 /v1/messages）；
  // Anthropic 无 /models 列表端点，模型名需手填。
  { id: 'anthropic', name: 'Anthropic', baseUrl: 'https://api.anthropic.com', defaultModel: '' },
  { id: 'custom', name: '自定义', baseUrl: '', defaultModel: '' }
])

const LEGACY_API_SETTINGS_KEY = 'apiSettings'

// 服务器（pi-agent 内核）实时模型：仅内存态，绝不落盘/进浏览器缓存。
// 由设置面板从 /api/storyagent/model 读取后写入，用于让内置行显示真正的生效模型。
let serverTextModelOverride = null

export function setServerTextModel(model) {
  serverTextModelOverride = model && String(model.model || '').trim()
    ? {
        provider: String(model.provider || '').trim(),
        model: String(model.model || '').trim(),
        baseUrl: String(model.baseUrl || '').trim()
      }
    : null
  return serverTextModelOverride
}

export function getServerTextModel() {
  return serverTextModelOverride
}

/** 服务器模型行的合同占位：消费方的本地校验要求 provider 字段非空。
 *  直连退役后服务端不再读取这些字段（内容一律由 pi-agent 内核生成），填什么都不会被使用。 */
const SERVER_MODEL_PLACEHOLDER = Object.freeze({
  provider: 'kernel',
  baseUrl: 'https://kernel.invalid/v1',
  apiKey: 'kernel-managed',
  model: 'kernel'
})

export function createServerModelConfig() {
  const server = serverTextModelOverride
  return Object.freeze({
    id: BUILTIN_TEXT_CONFIG_ID,
    name: '服务器模型',
    providerId: server?.provider || '',
    baseUrl: server?.baseUrl || '',
    apiKey: '',
    model: server?.model || '',
    builtin: true,
    serverKey: true,
    description: '由 pi-agent 内核持有，所有链路共用'
  })
}

export function createTextProviderConfigDraft(providerId = 'custom') {
  const p = TEXT_PROVIDER_TYPES.find((item) => item.id === providerId)
  return {
    id: '',
    name: '',
    providerId: p ? p.id : 'custom',
    baseUrl: p ? p.baseUrl : '',
    apiKey: '',
    model: p ? p.defaultModel : ''
  }
}

/**
 * 列表 = [服务器模型, ...用户配置]。服务器模型行不落盘, 由 createServerModelConfig 计算。
 */
export function listTextProviderConfigs(options = {}) {
  const storage = resolveStorage(options.storage)
  migrateLegacyApiSettings({ storage })
  const userConfigs = readConfigs(storage).map(normalizeTextProviderConfig).filter(Boolean)
  return [createServerModelConfig(), ...userConfigs]
}

export function saveTextProviderConfig(input = {}, options = {}) {
  const storage = resolveStorage(options.storage)
  if (input?.builtin || input?.id === BUILTIN_TEXT_CONFIG_ID) {
    throw new Error('服务器模型行不可编辑')
  }
  const config = normalizeTextProviderConfig({
    ...input,
    id: String(input.id || createConfigId())
  })
  if (!config?.name) throw new Error('文本模型配置名称不能为空')

  const configs = listTextProviderConfigs({ storage }).filter(
    (item) => item.id !== BUILTIN_TEXT_CONFIG_ID
  )
  const index = configs.findIndex((item) => item.id === config.id)
  if (index >= 0) configs[index] = config
  else configs.push(config)
  writeConfigs(storage, configs)
  return config
}

export function deleteTextProviderConfig(configId, options = {}) {
  const storage = resolveStorage(options.storage)
  const id = String(configId || '').trim()
  if (id === BUILTIN_TEXT_CONFIG_ID) {
    throw new Error('服务器模型行不可删除')
  }
  const configs = readConfigs(storage).filter((item) => item.id !== id)
  const routes = readTextModelRoutes({ storage })
  for (const task of Object.keys(routes)) if (routes[task] === id) delete routes[task]
  writeModelPreference(storage, TASK_ROUTES_KEY, JSON.stringify(routes), 'text')
  if (getSelectedTextProviderConfigId({ storage }) === id) saveSelectedTextProviderConfigId(BUILTIN_TEXT_CONFIG_ID, { storage })
  writeConfigs(storage, configs)
  return configs
}

export function getSelectedTextProviderConfigId(options = {}) {
  const storage = resolveStorage(options.storage)
  return String(storage.getItem(STORAGE_KEYS.TEXT_MODEL_SELECTED) || '').trim()
}

export function saveSelectedTextProviderConfigId(configId, options = {}) {
  const storage = resolveStorage(options.storage)
  const id = String(configId || '').trim()
  writeModelPreference(storage, STORAGE_KEYS.TEXT_MODEL_SELECTED, id, 'text')
  return id
}

/**
 * 解析当前生效的文本配置: 有选中且存在 → 选中项; 否则回退服务器模型行。
 */
export function resolveSelectedTextProviderConfig(options = {}) {
  const storage = resolveStorage(options.storage)
  migrateLegacyApiSettings({ storage })
  const all = listTextProviderConfigs({ storage })
  const assigned = options.task && readTextModelRoutes({ storage })[options.task]
  const routed = assigned && all.find(config => config.id === assigned)
  if (routed) return routed
  const selectedId = getSelectedTextProviderConfigId({ storage })
  return all.find((c) => c.id === selectedId) || createServerModelConfig()
}

/**
 * 单一映射点: 配置对象 → { provider, baseUrl, apiKey, model, format } 设置对象。
 * 服务器模型行返回合同占位值（真实模型经 /api/storyagent/model 由内核持有）。
 */
export function toResolvedTextApiSettings(config) {
  if (!config) {
    return {
      provider: null,
      baseUrl: null,
      apiKey: null,
      model: null,
      format: null,
      builtin: false,
      serverKey: false,
      configId: null
    }
  }
  if (config.builtin === true) {
    const server = getServerTextModel()
    return {
      provider: server?.provider || SERVER_MODEL_PLACEHOLDER.provider,
      baseUrl: server?.baseUrl || SERVER_MODEL_PLACEHOLDER.baseUrl,
      apiKey: SERVER_MODEL_PLACEHOLDER.apiKey,
      model: server?.model || SERVER_MODEL_PLACEHOLDER.model,
      format: null,
      builtin: true,
      serverKey: true,
      configId: config.id || null
    }
  }
  const clientKey = String(config.apiKey || '').trim()
  return {
    provider: config.providerId || null,
    baseUrl: config.baseUrl || null,
    apiKey: clientKey || null,
    model: config.model || null,
    contextWindow: config.contextWindow,
    maxOutputTokens: config.maxOutputTokens,
    format: null,
    builtin: false,
    serverKey: false,
    configId: config.id || null
  }
}

export function normalizeTextProviderConfig(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null
  const providerId = TEXT_PROVIDER_TYPES.some((p) => p.id === input.providerId)
    ? input.providerId
    : 'custom'
  const defaults = createTextProviderConfigDraft(providerId)
  return {
    ...defaults,
    id: String(input.id || '').trim(),
    name: String(input.name || '').trim(),
    providerId,
    baseUrl: String(input.baseUrl || defaults.baseUrl).trim().replace(/\/+$/, ''),
    apiKey: String(input.apiKey || '').trim(),
    model: String(input.model || defaults.model).trim(),
    ...(Number.isSafeInteger(Number(input.contextWindow)) && Number(input.contextWindow) > 0 ? { contextWindow: Number(input.contextWindow) } : {}),
    ...(Number.isSafeInteger(Number(input.maxOutputTokens)) && Number(input.maxOutputTokens) > 0 ? { maxOutputTokens: Number(input.maxOutputTokens) } : {}),
    builtin: false,
    serverKey: false
  }
}

/**
 * 旧版单一对象迁移 (localStorage['apiSettings'] → 文本配置列表)。
 * - 列表已有用户配置 → 跳过 (幂等)。
 * - 旧配置是「MiniMax + 空 key」或「完全空配置」→ 直接用内置, 不留用户配置。
 * - 否则迁移为一条可编辑「我的模型」配置并选中。
 * 完成后移除旧 key。
 */
export function migrateLegacyApiSettings(options = {}) {
  const storage = resolveStorage(options.storage)
  let legacy = null
  try {
    legacy = JSON.parse(storage.getItem(LEGACY_API_SETTINGS_KEY) || 'null')
  } catch {
    legacy = null
  }
  if (!legacy || typeof legacy !== 'object' || Array.isArray(legacy)) return
  if (readConfigs(storage).length > 0) return

  const providerId = TEXT_PROVIDER_TYPES.some((p) => p.id === legacy.provider)
    ? legacy.provider
    : 'custom'
  const apiKey = String(legacy.apiKey || '').trim()
  const model = String(legacy.model || '').trim()

  const fallbackToBuiltin = () => {
    saveSelectedTextProviderConfigId(BUILTIN_TEXT_CONFIG_ID, { storage })
    try {
      storage.removeItem(LEGACY_API_SETTINGS_KEY)
    } catch {
      /* ignore */
    }
  }

  // 无自带 key 的旧配置（含旧 MiniMax 内置默认）→ 服务器模型行；直连退役后无 key 配置不再有独立通路。
  if (!apiKey) {
    fallbackToBuiltin()
    return
  }

  const draft = createTextProviderConfigDraft(providerId)
  const config = normalizeTextProviderConfig({
    id: 'migrated-user-config',
    name: '我的模型',
    providerId,
    baseUrl: String(legacy.baseUrl || '').trim() || draft.baseUrl,
    apiKey,
    model: model || draft.model
  })
  if (!config) return
  writeConfigs(storage, [config])
  saveSelectedTextProviderConfigId(config.id, { storage })
  try {
    storage.removeItem(LEGACY_API_SETTINGS_KEY)
  } catch {
    /* ignore */
  }
}

function readConfigs(storage) {
  try {
    const parsed = JSON.parse(storage.getItem(STORAGE_KEYS.TEXT_MODEL_CONFIGS) || '[]')
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function writeConfigs(storage, configs) {
  writeModelPreference(storage, STORAGE_KEYS.TEXT_MODEL_CONFIGS, JSON.stringify(configs), 'text')
}

function resolveStorage(storage) {
  const resolved = storage || globalThis.localStorage
  if (!resolved?.getItem || !resolved?.setItem) throw new Error('当前环境不支持配置存储')
  return resolved
}

function createConfigId() {
  return `text_model_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
}
