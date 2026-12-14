import { createMemoryHistoryRepository } from '@pinax/core/memory/memoryHistoryStore'
import { check, nonempty, record, validateHash } from './contracts.mjs'
import { fileHash, kernelError } from './files.mjs'

const { validateMemoryHistory } = createMemoryHistoryRepository()
const hash = rows => rows.length ? fileHash(JSON.stringify(rows)) : null
const validId = id => nonempty(id) && id.length <= 512

// The candidate store supplies the same immutable revisions it uses on the
// web. A kernel transaction can archive them alongside their new head.
export function openMemory(db, projectId) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS memory_revisions (
      id TEXT PRIMARY KEY, candidate_id TEXT NOT NULL, recorded_at INTEGER NOT NULL,
      payload TEXT NOT NULL, imported INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS memory_candidate_history ON memory_revisions(candidate_id, recorded_at DESC);
  `)
  const candidates = db.prepare('SELECT payload FROM memory_candidates ORDER BY rowid')
  const replace = db.prepare('INSERT INTO memory_candidates VALUES (?, ?, ?)')
  const revisions = db.prepare('SELECT payload FROM memory_revisions ORDER BY recorded_at DESC, id')
  const byCandidate = db.prepare('SELECT payload FROM memory_revisions WHERE candidate_id=? ORDER BY recorded_at DESC, id')
  const find = db.prepare('SELECT payload FROM memory_revisions WHERE id=?')
  const append = db.prepare('INSERT INTO memory_revisions VALUES (?, ?, ?, ?, ?)')
  const remove = db.prepare('DELETE FROM memory_revisions WHERE id=? AND imported = 1')
  const decode = row => JSON.parse(row.payload)

  function validateItem(item) {
    check(record(item) && validId(item.id) && typeof item.content === 'string' &&
      ['global-author', 'project', 'session'].includes(item.scope) &&
      ['pending', 'active', 'stale', 'rejected'].includes(item.status), 'candidate', '无效的记忆候选')
    if (item.scope === 'project') check(item.scopeId === projectId, 'scopeId', '候选属于其他项目', 'PROJECT_CHANGED')
  }

  function addHistory(rows, imported) {
    try { validateMemoryHistory(rows) }
    catch (error) { throw kernelError('INVALID_INPUT', error.message) }
    const inserted = []
    for (const row of rows) {
      validateItem(row.after)
      const payload = JSON.stringify(row)
      const prior = find.get(row.id)
      if (prior) {
        check(prior.payload === payload, 'history', '同一修订已经存在不同内容', 'CONFLICT')
        continue
      }
      append.run(row.id, row.candidateId, row.recordedAt, payload, Number(imported))
      inserted.push(row.id)
    }
    return inserted
  }

  function readMemory() {
    const items = candidates.all().map(decode)
    return { items, contentHash: hash(items) }
  }

  function saveMemory({ items, expectedHash }, beforeCommit) {
    validateHash(expectedHash, { nullable: true })
    const current = readMemory()
    check(current.contentHash === expectedHash, 'memory', '记忆在另一窗口发生变化，请重新载入', 'CONFLICT')
    check(Array.isArray(items) && items.length <= 100000 && JSON.stringify(items).length <= 32 * 1024 * 1024,
      'memory', '无效的记忆快照或超出大小限制')
    const ids = new Set()
    const next = []
    for (const item of items) {
      validateItem(item)
      check(!ids.has(item.id), 'id', '重复的候选标识')
      ids.add(item.id)
      const { _historyPending: pending = [], ...candidate } = item
      check(Array.isArray(pending) && pending.every(row => row?.candidateId === item.id), 'history', '修订不属于该候选')
      addHistory(pending, false)
      const head = find.get(candidate._historyHead ?? '')
      check(head && decode(head).candidateId === item.id, 'history', '记忆的修订版本不存在')
      next.push(candidate)
    }
    db.exec('DELETE FROM memory_candidates')
    for (const item of next) replace.run(item.id, JSON.stringify(item), String(item.createdAt || Date.now()))
    beforeCommit?.(current.items, next)
    return { contentHash: hash(next) }
  }

  function history({ candidateId, scope, scopeId }) {
    if (candidateId !== undefined) check(validId(candidateId), 'candidateId', '无效的记忆标识')
    return (candidateId ? byCandidate.all(candidateId) : revisions.all()).map(decode)
      .filter(row => (!scope || row.after.scope === scope) && (scopeId === undefined || row.after.scopeId === scopeId))
  }

  function rollback({ ids }) {
    check(Array.isArray(ids) && ids.every(validId), 'ids', '无效的记忆修订列表')
    const heads = new Set(readMemory().items.map(item => item._historyHead))
    for (const id of ids) if (!heads.has(id)) remove.run(id)
    return true
  }

  return { readMemory, saveMemory, history, importHistory: input => addHistory(input.rows, true), rollback }
}
