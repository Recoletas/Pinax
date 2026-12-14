import { randomUUID } from 'node:crypto'
import { checkKernelDatabase, openKernelDatabase } from './database.mjs'
import { checkHash, decodeText, fileHash, kernelError, kernelPath, publishFile, readFileState } from './files.mjs'

import { openMemory } from './memory.mjs'

export function openRuntime(root, path, projectId) {
  let memory
  const db = openKernelDatabase(path)
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS command_receipts (
        id TEXT PRIMARY KEY, command TEXT NOT NULL, state TEXT NOT NULL,
        changes_json TEXT, result_json TEXT, created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS chapter_snapshots (
        id TEXT PRIMARY KEY, chapter_id TEXT NOT NULL,
        command_id TEXT NOT NULL REFERENCES command_receipts(id), content_hash TEXT NOT NULL,
        text TEXT NOT NULL, created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS snapshots_chapter ON chapter_snapshots(chapter_id);
      CREATE TABLE IF NOT EXISTS chapter_reviews (
        id TEXT PRIMARY KEY, chapter_id TEXT NOT NULL, content_hash TEXT NOT NULL,
        payload TEXT NOT NULL, created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS chapter_drafts (
        chapter_id TEXT NOT NULL, id TEXT NOT NULL, payload TEXT NOT NULL, updated_at TEXT NOT NULL,
        PRIMARY KEY (chapter_id, id)
      );
      CREATE TABLE IF NOT EXISTS assistant_sessions (
        id TEXT PRIMARY KEY, payload TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS assistant_edit_receipts (
        id TEXT PRIMARY KEY, payload TEXT NOT NULL, created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS assistant_edit_intents (
        command_id TEXT PRIMARY KEY REFERENCES command_receipts(id),
        proposal_id TEXT NOT NULL UNIQUE, payload TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS memory_candidates (
        id TEXT PRIMARY KEY, payload TEXT NOT NULL, created_at TEXT NOT NULL
      );
    `)
    memory = openMemory(db, projectId)
  } catch (error) {
    db.close()
    throw error
  }
  const exclusive = operation => db.transaction(operation).immediate()
  const insert = db.prepare('INSERT INTO command_receipts VALUES (?, ?, ?, ?, ?, ?)')
  const snapshot = db.prepare('INSERT INTO chapter_snapshots VALUES (?, ?, ?, ?, ?, ?)')
  const finish = db.prepare('UPDATE command_receipts SET state = ?, changes_json = ?, result_json = ? WHERE id = ?')
  const lookup = db.prepare('SELECT * FROM command_receipts WHERE id = ?')
  const pending = db.prepare("SELECT id FROM command_receipts WHERE state = 'pending' ORDER BY created_at, id")
  const target = relativePath => kernelPath(root, relativePath)
  const putIntent = db.prepare('INSERT INTO assistant_edit_intents VALUES (?, ?, ?)')
  const clearIntent = db.prepare('DELETE FROM assistant_edit_intents WHERE command_id = ?')
  const publishIntent = db.prepare(`INSERT INTO assistant_edit_receipts (id, payload, created_at)
    SELECT proposal_id, payload, ? FROM assistant_edit_intents WHERE command_id = ?
    ON CONFLICT(id) DO UPDATE SET payload=excluded.payload, created_at=excluded.created_at`)
  const editRow = db.prepare('SELECT payload FROM assistant_edit_receipts WHERE id=?')
  const hasIntent = db.prepare('SELECT 1 FROM assistant_edit_intents WHERE proposal_id=?')
  const version = row => row ? fileHash(row.payload) : null
  const versioned = row => ({ payload: row ? JSON.parse(row.payload) : null, contentHash: version(row) })
  function checkVersion(row, expectedHash) {
    if (version(row) !== expectedHash) throw kernelError('CONFLICT', '运行记录已在其他窗口更新，请重新载入。')
  }

  function apply(id) {
    const receipt = lookup.get(id)
    if (receipt.state !== 'pending') return { state: receipt.state, result: JSON.parse(receipt.result_json) }
    const changes = JSON.parse(receipt.changes_json)
    const remaining = changes.filter(change => readFileState(target(change.relativePath)).hash !== change.resultingHash)
    try {
      remaining.forEach(change => checkHash(target(change.relativePath), change.expectedHash, change.relativePath))
    } catch (error) {
      // A stale writer with no published file can be rejected permanently.
      // A partly published multi-file change needs inspection or completion.
      const published = changes.some(change => change.expectedHash !== change.resultingHash && !remaining.includes(change))
      if (error.code !== 'CONFLICT' || published) throw error
      const result = { message: error.message, details: error.details }
      clearIntent.run(id)
      finish.run('rejected', null, JSON.stringify(result), id)
      return { state: 'rejected', result }
    }
    const temporaryDirectory = kernelPath(root, '.pinax/tmp', { privateFile: true })
    remaining.forEach(change => publishFile(root, temporaryDirectory, change))
    if (receipt.command === 'assistant.commit') {
      publishIntent.run(receipt.created_at, id)
      clearIntent.run(id)
    }
    finish.run('committed', null, receipt.result_json, id)
    return { state: 'committed', result: JSON.parse(receipt.result_json) }
  }

  function recoverLocked() {
    const pendingErrors = []
    for (const { id } of pending.all()) {
      try { apply(id) }
      catch (error) {
        const paths = JSON.parse(lookup.get(id).changes_json).map(change => change.relativePath)
        pendingErrors.push({ receiptId: id, paths, code: error.code || 'IO_FAILED', message: error.message, ...error.details })
      }
    }
    return pendingErrors
  }

  const recover = () => exclusive(recoverLocked)

  function commit(commandName, prepare) {
    const id = randomUUID()
    // Finish older intents and register ours while holding the same SQLite
    // writer lock, including when another process opens this project.
    const outcome = exclusive(() => {
      const errors = recoverLocked()
      try {
        const { changes, result, snapshotChapterId, assistantReceipt } = prepare()
        if (assistantReceipt) {
          if (hasIntent.get(assistantReceipt.id)) throw kernelError('CONFLICT', '上一次改稿尚未完成。')
          checkVersion(editRow.get(assistantReceipt.id), assistantReceipt.expectedHash)
        }
        const blocked = errors.find(error => changes.some(change => error.paths.includes(change.relativePath)))
        if (blocked) throw kernelError('CONFLICT', 'Unresolved prior write: ' + blocked.message, blocked)
        const createdAt = new Date().toISOString()
        const states = changes.map(change => checkHash(target(change.relativePath), change.expectedHash, change.relativePath))
        const durable = changes.map(change => ({ ...change, resultingHash: change.text === null ? null : fileHash(change.text) }))
        db.transaction(() => {
          insert.run(id, commandName, 'pending', JSON.stringify(durable), JSON.stringify(result), createdAt)
          if (assistantReceipt) putIntent.run(id, assistantReceipt.id, assistantReceipt.payload)
          changes.forEach((change, position) => {
            const chapterId = change.snapshotChapterId || (position === 0 && snapshotChapterId)
            const state = states[position]
            if (chapterId && state.bytes && durable[position].resultingHash !== state.hash) {
              snapshot.run(randomUUID(), chapterId, id, state.hash, decodeText(state.bytes), createdAt)
            }
          })
        })()
        return {}
      } catch (error) { return { error } }
    })
    if (outcome.error) throw outcome.error
    let applied
    try { applied = exclusive(() => apply(id)) }
    catch (error) {
      if (error.code === 'PATH_ESCAPE_DENIED') throw error
      throw kernelError('WRITE_PENDING', 'Durable write intent requires recovery', { receiptId: id, cause: error.message })
    }
    const { state, result } = applied
    if (state === 'rejected') throw kernelError('CONFLICT', result.message, result.details)
    return { ...result, receiptId: id }
  }

  const listSnapshots = db.prepare(`SELECT s.id, chapter_id AS chapterId, command_id AS commandId,
    content_hash AS contentHash, text, s.created_at AS createdAt,
    json_extract(r.result_json, '$.label') AS label FROM chapter_snapshots s
    JOIN command_receipts r ON s.command_id = r.id WHERE chapter_id = ? AND r.state = 'committed' ORDER BY s.created_at DESC, s.rowid DESC`)
  const listReviews = db.prepare(`SELECT id, chapter_id AS chapterId, content_hash AS contentHash,
    payload, created_at AS createdAt FROM chapter_reviews WHERE chapter_id = ? ORDER BY created_at DESC, rowid DESC`)
  const putReview = db.prepare('INSERT INTO chapter_reviews VALUES (?, ?, ?, ?, ?)')
  const deleteSnapshot = db.prepare('DELETE FROM chapter_snapshots WHERE chapter_id = ? AND id = ?')
  const listDrafts = db.prepare(`SELECT id, payload FROM chapter_drafts
    WHERE chapter_id = ? AND (json_extract(payload, '$.kind') IS 'chapter-proposal') = ? ORDER BY updated_at DESC`)
  const putDraft = db.prepare(`INSERT INTO chapter_drafts VALUES (?, ?, ?, ?)
    ON CONFLICT(chapter_id, id) DO UPDATE SET payload=excluded.payload, updated_at=excluded.updated_at`)
  const clearDraft = db.prepare('DELETE FROM chapter_drafts WHERE chapter_id = ? AND id = ?')
  const upsertSession = db.prepare(`INSERT INTO assistant_sessions VALUES (?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET payload=excluded.payload, updated_at=excluded.updated_at`)
  const readReceipt = db.prepare(`SELECT id, command, state, created_at AS createdAt,
    result_json AS result FROM command_receipts WHERE id = ?`)
  const readSession = db.prepare('SELECT payload FROM assistant_sessions WHERE id=?')
  return {
    close: () => db.close(), exclusive, commit, recover, memory,
    integrity: () => ({ ...checkKernelDatabase(db), pending: pending.all() }),
    readReceipt(id) {
      const receipt = readReceipt.get(id)
      return receipt ? { ...receipt, result: JSON.parse(receipt.result) } : null
    },
    listSnapshots: chapterId => listSnapshots.all(chapterId),
    deleteSnapshot: ({ chapterId, id }) => ({ deleted: deleteSnapshot.run(chapterId, id).changes > 0 }),
    captureSnapshot({ chapterId, hash, text, label }) {
      const id = randomUUID()
      const commandId = randomUUID()
      const createdAt = new Date().toISOString()
      insert.run(commandId, 'runtime.captureSnapshot', 'committed', null, JSON.stringify({ label }), createdAt)
      snapshot.run(id, chapterId, commandId, hash, text, createdAt)
      return { id, chapterId, contentHash: hash, text, createdAt, label }
    },
    listReviews: chapterId => listReviews.all(chapterId).map(row => ({ ...row, payload: JSON.parse(row.payload) })),
    listDrafts: (chapterId, proposals) => listDrafts.all(chapterId, Number(proposals)).map(row => ({ ...JSON.parse(row.payload), id: row.id, chapterId })),
    saveDraft({ chapterId, id, payload }) {
      putDraft.run(chapterId, id, payload, new Date().toISOString())
      return { id }
    },
    clearDraft: ({ chapterId, id }) => ({ deleted: clearDraft.run(chapterId, id).changes > 0 }),
    appendReview({ chapterId, contentHash, payload }) {
      const id = randomUUID()
      const createdAt = new Date().toISOString()
      putReview.run(id, chapterId, contentHash, JSON.stringify(payload), createdAt)
      return { id, createdAt }
    },
    saveSession({ id, payload, expectedHash }) {
      checkVersion(readSession.get(id), expectedHash)
      upsertSession.run(id, payload, new Date().toISOString())
      return { id, contentHash: fileHash(payload) }
    },
    readSession: (id, withVersion) => withVersion ? versioned(readSession.get(id)) : JSON.parse(readSession.get(id)?.payload || 'null'),
    readEditReceipt: id => versioned(editRow.get(id))
  }
}
