import { workspacePort } from '../storage/workspaceBinding.js'
import { kernelRequest } from '../writing/kernelWritingBook.js'
import { randomUUID } from '../../../shared/randomId.js'
import { serializeAgentBlockContent } from '../../../shared/agentContextContract.js'

const STORAGE_KEY = 'pinax_agent_request_trace_v1'
const TRACE_LIMIT = 50

const sessionId = 'assistant-traces'

const traces = workspacePort({
  local: () => ({
    read: () => JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]'),
    save(_trace, merge) { localStorage.setItem(STORAGE_KEY, JSON.stringify(merge(this.read()))) }
  }),
  kernel: ({ projectId }) => ({
    read: () => kernelRequest('runtime.readSession', { id: sessionId }, projectId)?.traces || [],
    save(trace, merge) {
      if (trace?.projectId !== projectId) throw Object.assign(new Error('调用记录的作品已切换。'), { code: 'PROJECT_CHANGED' })
      const previous = kernelRequest('runtime.readSession', { id: sessionId, withVersion: true }, projectId)
      kernelRequest('runtime.saveSession', { id: sessionId, expectedHash: previous.contentHash,
        payload: { traces: merge(previous.payload?.traces || []) } }, projectId)
    }
  })
})

export function createAgentRequestId() {
  return randomUUID()
}

export function summarizeAgentEnvelope(envelope) {
  return {
    surface: envelope?.surface || '',
    projectId: envelope?.projectId || '',
    target: {
      type: envelope?.target?.type || '',
      id: envelope?.target?.id || null,
      revision: envelope?.target?.revision || null
    },
    budget: envelope?.budget || null,
    blocks: (envelope?.blocks || []).map((block, order) => ({
      order,
      kind: block.kind,
      chars: block.content == null
        ? Number(block.chars ?? block.retainedChars) || 0
        : serializeAgentBlockContent(block.content).length,
      priority: block.priority,
      sourceRefs: block.sourceRefs || [],
      truncated: Boolean(block.truncated),
      retainedChars: block.retainedChars ?? null,
      originalChars: block.originalChars ?? null
    })),
    dropped: envelope?.dropReport?.dropped || []
  }
}

export function recordAgentRequestTrace(trace) {
  const merge = previous => [trace, ...previous.filter(item => item?.requestId !== trace?.requestId)].slice(0, TRACE_LIMIT)
  try {
    traces().save(trace, merge)
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('pinax-agent-trace'))
    return { ok: true }
  } catch (error) {
    // A trace failure belongs in the log, not in the assistant's answer.
    const failure = { ok: false, reason: error.code || 'TRACE_WRITE_FAILED', message: error.message }
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('pinax-agent-trace', { detail: failure }))
    return failure
  }
}

export function getAgentRequestTraces() {
  return traces().read()
}
