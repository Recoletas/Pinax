import api from './httpShared.js'
import { getOrCreatePreferenceUserId } from './preferenceIdentity.js'
import { buildContextMessage } from './writingContextApi.js'
import {
  validateGenerationAgentTurnRequest
} from '../../../shared/generationToolContract'
import {
  parseNarrativeAgentSseEvent,
  reduceNarrativeAgentStreamEvents
} from '../../../shared/narrativeAgentStreamContract'
import { STRUCTURED_GENERATION_TIMEOUTS } from '../../../shared/structuredSettingContract'
import {
  resolveSelectedTextProviderConfig,
  toResolvedTextApiSettings
} from '../textProviderConfigStore'

/**
 * Read the resolved text-model configuration.
 *
 * 用户自定义配置存浏览器 localStorage, 由 textProviderConfigStore 解析;
 * 服务器模型行（模型由 pi-agent 内核持有）返回合同占位值 —— 服务端在
 * 直连退役后不再读取 provider 字段, 内容一律由内核生成。
 * 返回形状与旧版一致 ({ provider, baseUrl, apiKey, model, format }), 消费方零改动。
 */
export async function getResolvedApiSettings(task = 'utility') {
  return toResolvedTextApiSettings(resolveSelectedTextProviderConfig({ task }))
}

/**
 * Execute one provider step over the normalized SSE protocol. The stream is
 * reduced back to the existing provider-neutral response shape so the browser
 * remains the owner of tool execution and the transcript state machine.
 */
export async function sendNarrativeAgentStepStream({
  messages,
  tools,
  settings = null,
  options = {},
  requestId = '',
  signal = null,
  onEvent = null
} = {}) {
  const apiSettings = settings || await getResolvedApiSettings()
  const validation = validateGenerationAgentTurnRequest({
    requestId: requestId || createRequestId().replace(/^gen_/, 'nstream_'),
    provider: {
      id: apiSettings.provider,
      baseUrl: apiSettings.baseUrl,
      apiKey: apiSettings.apiKey,
      model: apiSettings.model,
      format: apiSettings.format
    },
    messages,
    tools,
    options
  })
  if (!validation.valid) {
    const error = new Error(validation.error.message)
    error.code = validation.error.code
    error.retryable = false
    throw error
  }

  const response = await fetch('/api/generate/agent-step/stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    body: JSON.stringify(validation.request),
    signal: signal || undefined
  })
  if (!response.ok) {
    let payload = {}
    try {
      payload = await response.json()
    } catch {
      payload = { error: `叙事 Agent 流请求失败（${response.status}）` }
    }
    const error = new Error(payload.error || '叙事 Agent 流请求失败')
    error.code = payload.code || 'NARRATIVE_PROVIDER_REQUEST_FAILED'
    error.retryable = Boolean(payload.retryable)
    error.requestId = payload.requestId || validation.request.requestId
    error.status = response.status
    throw error
  }
  if (!response.body?.getReader) {
    const error = new Error('浏览器不支持叙事 Agent 事件流')
    error.code = 'NARRATIVE_STREAM_UNSUPPORTED'
    error.retryable = false
    throw error
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  const events = []
  let buffer = ''
  const consume = (chunk) => {
    buffer += chunk
    const frames = buffer.split(/\n\n/)
    buffer = frames.pop() || ''
    for (const frame of frames) {
      const event = parseNarrativeAgentSseEvent(frame)
      if (!event) continue
      events.push(event)
      onEvent?.(event)
    }
  }
  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    consume(decoder.decode(value, { stream: true }))
  }
  consume(decoder.decode())
  if (buffer.trim()) {
    const event = parseNarrativeAgentSseEvent(buffer)
    if (event) {
      events.push(event)
      onEvent?.(event)
    }
  }
  const reduced = reduceNarrativeAgentStreamEvents(events)
  if (reduced.error) {
    const error = new Error(reduced.error.message || '叙事 Agent 事件流失败')
    error.code = reduced.error.code || 'NARRATIVE_PROVIDER_REQUEST_FAILED'
    error.retryable = Boolean(reduced.error.retryable)
    error.requestId = validation.request.requestId
    error.generatedText = events.some(event => event.type === 'tool.input.delta' || event.type === 'tool.call') ? '' : reduced.finalText || ''
    throw error
  }
  return {
    schemaVersion: 1,
    requestId: validation.request.requestId,
    kind: reduced.kind,
    calls: reduced.calls,
    text: reduced.text,
    finishReason: reduced.finishReason || '',
    parts: [
      ...(reduced.text ? [{ type: 'text', text: reduced.text }] : []),
      ...reduced.calls.map((call) => ({
        type: 'tool-call',
        toolCallId: call.id,
        toolName: call.name,
        input: call.arguments
      }))
    ],
    usage: reduced.usage,
    streamEvents: events.length
  }
}

function normalizeGenerationOptions(options = {}) {
  const normalized = {}

  if (Number.isFinite(Number(options.max_tokens))) {
    normalized.max_tokens = Number(options.max_tokens)
  }

  if (Number.isFinite(Number(options.temperature))) {
    normalized.temperature = Number(options.temperature)
  }

  if (options.response_format && typeof options.response_format === 'object') {
    normalized.response_format = options.response_format
  }

  if (typeof options.format === 'string' && options.format.trim()) {
    normalized.format = options.format.trim()
  }

  if (Number.isFinite(Number(options.max_input_chars))) {
    normalized.max_input_chars = Math.max(1200, Math.floor(Number(options.max_input_chars)))
  }

  if (Number.isFinite(Number(options.timeout_ms))) {
    normalized.timeout_ms = Math.max(1000, Math.min(120000, Math.floor(Number(options.timeout_ms))))
  }

  if (Number.isFinite(Number(options.retryCount))) {
    normalized.retryCount = Math.max(0, Math.floor(Number(options.retryCount)))
  }

  if (typeof options.request_id === 'string' && options.request_id.trim()) {
    normalized.request_id = options.request_id.trim()
  }

  if (typeof options.taskType === 'string' && options.taskType.trim()) {
    normalized.taskType = options.taskType.trim()
  }

  if (typeof options.promptVersion === 'string' && options.promptVersion.trim()) {
    normalized.promptVersion = options.promptVersion.trim()
  }

  if (typeof options.attemptName === 'string' && options.attemptName.trim()) {
    normalized.attemptName = options.attemptName.trim()
  }

  if (typeof options.reasoning_effort === 'string' && options.reasoning_effort.trim()) {
    normalized.reasoning_effort = options.reasoning_effort.trim()
  }

  return normalized
}

function createRequestId() {
  return `gen_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
}

function notifyGenerationMeta(meta) {
  if (typeof window === 'undefined' || !meta || typeof meta !== 'object') return
  try {
    window.dispatchEvent(new CustomEvent('ai-generation-meta', { detail: meta }))
  } catch { /* Best-effort fallback intentionally ignores diagnostics. */ }
}

/**
 * 发送聊天请求
 * settings 参数优先传入，否则自动 resolve
 */
export async function sendChat(messages, character = null, worldId = null, settings = null, generationOptions = null, requestOptions = {}) {
  const apiSettings = settings || await getResolvedApiSettings()
  const userId = getOrCreatePreferenceUserId()
  const generation = normalizeGenerationOptions({
    ...apiSettings,
    ...(generationOptions || {}),
    request_id: generationOptions?.request_id || createRequestId()
  })

  if (!apiSettings.baseUrl || !apiSettings.apiKey || !apiSettings.model) {
    throw new Error('AI 配置不完整，请前往设置填写 API Key、Base URL 和模型名称')
  }

  try {
    const response = await api.post(
      '/generate',
      {
        messages,
        character,
        worldId,
        userId,
        provider: apiSettings.provider,
        baseUrl: apiSettings.baseUrl,
        apiKey: apiSettings.apiKey,
        model: apiSettings.model,
        ...generation
      },
      {
        timeout: generation.timeout_ms || 30000,
        signal: requestOptions.signal || undefined
      }
    )

    const meta = response?.data?.meta
    if (meta && (meta.truncatedInput || Number(meta.retryCount) > 0 || (Array.isArray(meta.warnings) && meta.warnings.length > 0))) {
      notifyGenerationMeta(meta)
    }

    return response.data
  } catch (error) {
    const errorMeta = error?.response?.data?.meta
    if (errorMeta && (errorMeta.truncatedInput || Number(errorMeta.retryCount) > 0 || (Array.isArray(errorMeta.warnings) && errorMeta.warnings.length > 0))) {
      notifyGenerationMeta(errorMeta)
    }
    handleApiError(error)
  }
}

/**
 * Execute one structured worldbook generation request.
 * The provider key remains browser-owned; the server only translates the
 * request and returns a schema-validated draft envelope.
 */
export async function sendStructuredGeneration({
  schemaId,
  target,
  context,
  settings = null,
  options = {},
  signal = null
} = {}) {
  const apiSettings = settings || await getResolvedApiSettings()
  if (!apiSettings.baseUrl || !apiSettings.apiKey || !apiSettings.model) {
    const error = new Error('AI 配置不完整，请前往设置填写 API Key、Base URL 和模型名称')
    error.code = 'STRUCTURED_GENERATION_REQUEST_INVALID'
    throw error
  }
  const requestId = options.request_id || createRequestId().replace(/^gen_/, 'setting_')
  try {
    const requestedTimeoutMs = Number(options.timeout_ms || options.timeoutMs || STRUCTURED_GENERATION_TIMEOUTS.shortMs)
    const response = await api.post('/generate/structured', {
      schemaVersion: 1,
      schemaId,
      requestId,
      provider: {
        id: apiSettings.provider,
        baseUrl: apiSettings.baseUrl,
        apiKey: apiSettings.apiKey,
        model: apiSettings.model,
        format: apiSettings.format,
        promptCacheKey: options.prompt_cache_key
      },
      target,
      context,
      options: {
        // 2026-10-09 预算完全废弃：调用方不再写死预算，未声明即不发送该字段（交内核缺省）。
        ...(Number.isFinite(Number(options.max_tokens || options.maxTokens))
          ? { maxTokens: Number(options.max_tokens || options.maxTokens) }
          : {}),
        temperature: Number.isFinite(Number(options.temperature)) ? Number(options.temperature) : 0.2,
        timeoutMs: requestedTimeoutMs
      }
    }, {
      signal: signal || undefined,
      timeout: Math.min(
        STRUCTURED_GENERATION_TIMEOUTS.maxMs + STRUCTURED_GENERATION_TIMEOUTS.clientGraceMs,
        requestedTimeoutMs + STRUCTURED_GENERATION_TIMEOUTS.clientGraceMs
      )
    })
    return response.data
  } catch (error) {
    const payload = error?.response?.data || {}
    const status = Number(error?.response?.status || 0) || null
    const hasStructuredRouteError = Boolean(payload?.code || payload?.requestId || payload?.error)
    const message = status === 404 && !hasStructuredRouteError
      ? '后端尚未加载结构化设定路由，请重启后端服务后重试'
      : payload.error || error?.message || '结构化设定生成失败'
    const normalized = new Error(message)
    normalized.code = payload.code || error?.code || 'STRUCTURED_GENERATION_UPSTREAM_FAILED'
    normalized.retryable = Boolean(payload.retryable)
    normalized.requestId = payload.requestId || requestId
    normalized.status = status
    throw normalized
  }
}

/**
 * 发送流式聊天请求
 * @param {Function} onChunk - 每次收到内容块时的回调: (chunk: { content?: string, reasoning_content?: string }) => void
 * @param {Function} onComplete - 完成时的回调: (meta: object) => void
 * @param {Function} onError - 错误时的回调: (error: Error) => void
 */
export async function sendChatStream(messages, character = null, worldId = null, settings = null, generationOptions = null, callbacks = {}, requestOptions = {}) {
  const { onChunk, onComplete, onError } = callbacks
  const apiSettings = settings || await getResolvedApiSettings()
  const userId = getOrCreatePreferenceUserId()
  const generation = normalizeGenerationOptions({
    ...apiSettings,
    ...(generationOptions || {}),
    request_id: generationOptions?.request_id || createRequestId()
  })

  if (!apiSettings.baseUrl || !apiSettings.apiKey || !apiSettings.model) {
    const error = new Error('AI 配置不完整，请前往设置填写 API Key、Base URL 和模型名称')
    if (onError) onError(error)
    throw error
  }

  const timeoutMs = Number.isFinite(Number(generationOptions?.timeout_ms))
    ? Math.max(1000, Math.floor(Number(generationOptions.timeout_ms)))
    : 30000
  const abortController = new AbortController()
  let timedOut = false
  const timeoutId = setTimeout(() => {
    timedOut = true
    abortController.abort()
  }, timeoutMs)
  const onExternalAbort = () => abortController.abort(requestOptions.signal?.reason)
  if (requestOptions.signal) {
    if (requestOptions.signal.aborted) onExternalAbort()
    else requestOptions.signal.addEventListener('abort', onExternalAbort, { once: true })
  }

  try {
    const response = await fetch('/api/chat/stream', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        messages,
        character,
        worldId,
        userId,
        provider: apiSettings.provider,
        baseUrl: apiSettings.baseUrl,
        apiKey: apiSettings.apiKey,
        model: apiSettings.model,
        ...generation
      }),
      signal: abortController.signal
    })

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}))
      const error = new Error(errorData.error || `请求失败 (${response.status})`)
      if (onError) onError(error)
      throw error
    }

    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    let fullContent = ''
    // 忽略推理/思考过程，不处理 reasoning_content

    while (true) {
      const { done, value } = await reader.read()
      if (done) break

      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() || ''

      for (const line of lines) {
        const trimmed = line.trim()
        if (!trimmed || !trimmed.startsWith('data: ')) continue

        const data = trimmed.slice(6)
        if (data === '[DONE]') {
          if (onComplete) {
            onComplete({ content: fullContent })
          }
          return { content: fullContent }
        }

        try {
          const parsed = JSON.parse(data)

          if (parsed.error) {
            const error = new Error(parsed.error)
            if (onError) onError(error)
            throw error
          }

          // 只处理正文内容，忽略推理/思考过程
          if (parsed.content) {
            fullContent += parsed.content
            if (onChunk) onChunk({ content: parsed.content })
          }
          // 忽略 reasoning_content，不处理
        } catch (e) {
          // Skip invalid JSON but rethrow actual errors
          if (e.message && !e.message.includes('JSON')) {
            throw e
          }
        }
      }
    }

    if (onComplete) onComplete({ content: fullContent })

    return { content: fullContent }
  } catch (error) {
    if (error?.name === 'AbortError') {
      const abortError = new Error(timedOut ? '请求超时，请稍后重试' : '生成已取消')
      abortError.code = timedOut ? 'NARRATIVE_STREAM_TIMEOUT' : 'NARRATIVE_AGENT_ABORTED'
      if (onError) onError(abortError)
      throw abortError
    }
    if (onError) onError(error)
    throw error
  } finally {
    clearTimeout(timeoutId)
    requestOptions.signal?.removeEventListener?.('abort', onExternalAbort)
  }
}

/**
 * 测试 API 连接
 */
export async function testApiConnection(apiSettings) {
  try {
    const response = await api.post('/chat/test', {
      baseUrl: apiSettings.baseUrl,
      apiKey: apiSettings.apiKey,
      provider: apiSettings.provider,
      model: apiSettings.model,
      format: apiSettings.format
    })
    return response.data
  } catch (error) {
    return {
      ok: false,
      message: error.response?.data?.message || '连接请求失败'
    }
  }
}

/**
 * 获取支持的模型列表
 */
export async function fetchAvailableModels(apiSettings) {
  try {
    const response = await api.post('/chat/models', {
      baseUrl: apiSettings.baseUrl,
      apiKey: apiSettings.apiKey,
      provider: apiSettings.provider
    })
    return response.data.models || []
  } catch {

    return []
  }
}

/**
 * 计算提示词信息
 */
export function getPromptInfo(chatHistory = []) {
  const contextMsg = buildContextMessage()

  let historyLength = 0
  chatHistory.forEach(m => {
    if (m.content) historyLength += m.content.length
  })

  return {
    contextLength: contextMsg ? contextMsg.content.length : 0,
    contextTokens: contextMsg ? Math.ceil(contextMsg.content.length / 4) : 0,
    historyLength,
    historyTokens: Math.ceil(historyLength / 4),
    totalLength: (contextMsg ? contextMsg.content.length : 0) + historyLength,
    totalTokens: (contextMsg ? Math.ceil(contextMsg.content.length / 4) : 0) + Math.ceil(historyLength / 4)
  }
}

/**
 * 通用错误处理辅助函数
 */
function handleApiError(error) {
  const errorData = error.response?.data


  // 抛出一个友好的错误，包含后端返回的细节
  const timeoutMessage = error?.code === 'ECONNABORTED' ? 'AI 请求超时，请缩短输入或稍后重试' : ''
  const baseMessage = errorData?.message || errorData?.error?.message || errorData?.error || timeoutMessage || '请求失败，请检查网络或配置'
  const code = errorData?.code
  const message = code ? `${baseMessage} [${code}]` : baseMessage
  const normalized = new Error(message)
  normalized.code = code || error?.code || 'API_REQUEST_FAILED'
  normalized.status = Number(error?.response?.status || 0) || null
  normalized.retryable = Boolean(errorData?.retryable)
  throw normalized
}
