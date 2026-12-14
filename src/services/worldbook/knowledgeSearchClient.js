import { workspaceBinding } from '../storage/workspaceBinding.js'
import { createKernelClient } from '../writing/desktopProjectBridge.js'

const fail = (code, message) => ({ ok: false, error: { code, message } })

async function postJson(path, input, project, signal) {
  const timeout = AbortSignal.timeout(65000)
  try {
    const response = await fetch('/api/knowledge/' + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...input, projectId: project }),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout
    })
    const result = await response.json()
    if (!response.ok || result.error) {
      return { ...fail(result.error?.code || 'HTTP_' + response.status, result.error?.message || response.statusText), status: response.status }
    }
    return { ok: true, project, result }
  } catch (error) {
    return fail(error.name === 'AbortError' ? 'ABORTED' : 'PROXY_UNREACHABLE', error.message)
  }
}

export async function searchWorldbookEntries({ projectId, bookId, q = '', cat, k, signal, worldbookId, worldbookRevision } = {}) {
  const project = projectId || bookId
  if (!project) return fail('NO_PROJECT_CONTEXT', '请先打开本地作品。')
  if (!q.trim()) return fail('EMPTY_QUERY', '检索词为空')
  const input = { q: q.trim(), cat, k, worldbookId, worldbookRevision }
  const owner = workspaceBinding()
  if (owner.storage === 'browser') return postJson('worldbook-search', { ...input, bookId }, project, signal)
  if (owner.storage !== 'data-kernel' || project !== owner.projectId || (bookId && project !== bookId)) {
    return fail('PROJECT_CHANGED', '请回到要检索的作品。')
  }
  try {
    const result = await createKernelClient(owner)('object.search', input)
    return { ok: true, project, result }
  } catch (error) {
    return fail(error.code, error.message)
  }
}

// A browser-only book has no file index. Its method cards are global.
export function searchKnowledgeCards({ q = '', dir, k, projectId, bookId, signal } = {}) {
  if (!q.trim()) return fail('EMPTY_QUERY', '检索词为空')
  const project = projectId || (workspaceBinding().storage === 'data-kernel' ? bookId : '')
  return postJson('kb-search', { q: q.trim(), dir, k }, project, signal)
}

export function readKnowledgeCard({ ref = '', maxChars, projectId = '', indexRevision, signal } = {}) {
  if (!ref.trim()) return fail('EMPTY_REF', '卡片引用为空')
  return postJson('kb-read', { ref: ref.trim(), maxChars, indexRevision }, projectId, signal)
}
