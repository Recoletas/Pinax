import api from './httpShared.js'
import { getOrCreatePreferenceUserId } from './preferenceIdentity.js'
import { sendChat } from './llmClient.js'
import { getItem, STORAGE_KEYS } from '../../composables/useStorage'
import { getMemoryKindLabel, queueMemoryCandidate } from '../memory/memoryCandidates'
import {
  buildMemoryCompactionMessages,
  compactMemoryText,
  needsLlmMemoryCompaction,
  parseMemoryCompactionResult
} from '../memory/memoryCompaction'

export { compactMemoryText, getOrCreatePreferenceUserId }

const MEMORY_SCOPE_VALUES = new Set(['global-author', 'project', 'session'])

function normalizeMemoryScope(scope) {
  const value = String(scope || '').trim()
  return MEMORY_SCOPE_VALUES.has(value) ? value : ''
}

function resolveMemoryScope(type, metadata = {}) {
  const explicitScope = normalizeMemoryScope(metadata.scope)
  if (explicitScope) return explicitScope

  const normalizedType = String(type || '').trim().toLowerCase()
  if (normalizedType === 'preference' || normalizedType === 'style') {
    return 'global-author'
  }

  if (metadata.projectId || metadata.worldId) {
    return 'project'
  }

  return 'session'
}

function resolveMemoryScopeId(scope, metadata = {}) {
  const explicitScopeId = String(metadata.scopeId || '').trim()
  if (explicitScopeId) return explicitScopeId

  if (scope === 'global-author') {
    return String(metadata.userId || metadata.authorId || getOrCreatePreferenceUserId()).trim()
  }

  if (scope === 'project') {
    return String(metadata.projectId || metadata.worldId || metadata.gameId || '').trim()
  }

  return String(metadata.sessionId || metadata.currentSessionId || metadata.projectId || metadata.worldId || '').trim()
}

/**
 * Read the per-browser mem0 configuration (apiKey + host).
 * Returns `{}` when the user has not configured mem0.
 */
export function getResolvedMem0Settings() {
  const cached = getItem(STORAGE_KEYS.MEM0_SETTINGS) || {}
  return {
    apiKey: String(cached.apiKey || '').trim(),
    host: String(cached.host || '').trim()
  }
}

export async function recordPreference({ userId, action, card }) {
  if (!action || !card || !String(card.content || '').trim()) {
    return { success: false, skipped: true }
  }

  const mem0 = getResolvedMem0Settings()
  try {
    const response = await api.post('/preferences/record', {
      userId: userId || getOrCreatePreferenceUserId(),
      action,
      card,
      mem0ApiKey: mem0.apiKey,
      mem0Host: mem0.host
    })
    return response.data
  } catch {

    return { success: false, recorded: false }
  }
}

export async function compactMemoryTextForCandidate(text, type = 'general', metadata = {}) {
  const heuristic = compactMemoryText(text, type, metadata)
  if (!needsLlmMemoryCompaction(text, heuristic, type, metadata)) {
    return heuristic
  }

  const llmMemory = await compactMemoryTextWithLlm({
    source: text,
    type,
    metadata,
    heuristic
  })

  return llmMemory || heuristic
}

async function compactMemoryTextWithLlm({ source, type, metadata, heuristic }) {
  try {
    const response = await sendChat(
      buildMemoryCompactionMessages({ source, type, metadata, heuristic }),
      null,
      metadata?.worldId || metadata?.projectId || '',
      null,
      {
        temperature: 0.1,
        response_format: { type: 'json_object' },
        taskType: 'memory.compact',
        attemptName: 'memory-compact',
        max_input_chars: 2400
      }
    )
    return parseMemoryCompactionResult(response?.content || response?.text || '')
  } catch {

    return ''
  }
}

/**
 * 记录通用记忆
 * @param {string} text - 记忆内容
 * @param {string} type - 记忆类型
 * @param {object} metadata - 额外元数据
 */
export async function recordMemory(text, type = 'general', metadata = {}) {
  const compactedText = await compactMemoryTextForCandidate(text, type, metadata)
  if (!compactedText) {
    return { success: false, skipped: true }
  }

  const kindMap = {
    preference: 'author-preference',
    character: 'character-state',
    location: 'project-fact',
    decision: 'plot-event',
    event: 'plot-event',
    location_discovery: 'project-fact',
    item_acquisition: 'plot-event',
    dialogue: 'plot-event',
    style: 'style-sample',
    constraint: 'constraint',
    general: 'project-fact'
  }

  const scope = resolveMemoryScope(type, metadata)
  const candidate = queueMemoryCandidate({
    content: compactedText,
    scope,
    scopeId: resolveMemoryScopeId(scope, metadata),
    kind: metadata.kind || kindMap[type] || 'project-fact',
    confidence: metadata.confidence ?? 0.6,
    sourceRef: metadata.sourceRef || type,
    metadata: {
      ...metadata,
      userId: getOrCreatePreferenceUserId(),
      sourceType: type,
      sourceLength: String(text || '').length
    }
  })

  if (candidate.success && typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('memory-recorded', {
      detail: {
        text: compactedText.slice(0, 50),
        type,
        kind: candidate.candidate?.kind,
        scope: candidate.candidate?.scope,
        scopeId: candidate.candidate?.scopeId,
        kindLabel: candidate.candidate ? getMemoryKindLabel(candidate.candidate.kind) : ''
      }
    }))
  }

  return {
    success: Boolean(candidate.success),
    recorded: Boolean(candidate.success),
    candidate: candidate.candidate || null,
    kindLabel: candidate.candidate ? getMemoryKindLabel(candidate.candidate.kind) : ''
  }
}
