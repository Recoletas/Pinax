import { workspacePort, requireWorkspace } from '../storage/workspaceBinding.js'
import { kernelRequest } from '../writing/kernelWritingBook.js'
import { worldbookEntityKey } from '../project/knowledgeReadModel/identity.js'

export const knowledgeChannels = { witnessed: '亲眼所见', heard: '听说', inferred: '推断', 'author-granted': '作者指定' }
export const knowledgeBeliefs = { active: '相信', confirmed: '已证实', disputed: '存疑', disproved: '已推翻', forgotten: '已遗忘' }

export function readContinuity(projectId, input) {
  const items = [], recheck = [], omissions = new Set()
  let offset = 0
  do {
    const page = kernelRequest('assistant.continuity', { ...input, offset }, projectId)
    items.push(...(input.mode === 'knowledge' ? page.knowledge : page.facts))
    recheck.push(...page.recheck)
    for (const reason of page.omissions || []) omissions.add(reason)
    offset = page.nextOffset
  } while (offset !== null)
  return { items, recheck, omissions }
}

export function readKernelViewpoint({ projectId, actorId, storyAt, storyClock }, chapterId) {
  const { items, recheck, omissions } = readContinuity(projectId, { mode: 'knowledge', chapterId, actorId, storyAt, storyClock })
  if (recheck.length || omissions.has('calendar-incomparable') || omissions.has('knowledge-date-unknown')) return null
  return items.map(({ subject, predicate, object, channel, belief }) => ({ subject, predicate, object, channel, belief }))
}

function kernelProjection({ book, worldbook, entry, storyAt, storyClock, chapterId }) {
  const id = book.id
  const source = readContinuity(id, { mode: 'facts', objectId: entry.id, chapterId })
  const key = worldbookEntityKey(worldbook.id, entry.id)
  const sources = new Map(source.items.map(row => [row.id, row]))
  const facts = { items: source.items.map(row => ({
    ...row, subjectLabel: row.subject, subjectKey: row.subject === entry.name ? key : '', evidenceIds: [row.id]
  })), recheck: source.recheck.length }
  let knowledge = null
  if (entry.type === 'character') {
    const view = readContinuity(id, { mode: 'knowledge', chapterId, actorId: entry.id, storyAt, storyClock })
    knowledge = { items: view.items.map(row => ({ ...row, subjectLabel: row.subject })), recheck: view.recheck.length,
      dateUnknown: view.omissions.has('knowledge-date-unknown'), incomparable: view.omissions.has('calendar-incomparable') }
  }
  return { facts, knowledge, sources, supportsChapterScope: true }
}

const subscribers = new WeakMap()
export function publishLedger(owner) {
  for (const reload of subscribers.get(owner) || []) reload()
}

function watchKernel(owner) {
  const listeners = new Set()
  subscribers.set(owner, listeners)
  return (input, onData, onError) => {
    const reload = () => {
      try {
        requireWorkspace(owner)
        onData(kernelProjection(input))
      } catch (error) { onError(error) }
    }
    listeners.add(reload)
    reload()
    return () => listeners.delete(reload)
  }
}

function watchLocal(owner) {
  return (input, onData, onError) => {
    let active = true, db, subscription
    const { book, entry, worldbook, storyAt, storyClock } = input
    const entityRef = worldbookEntityKey(worldbook.id, entry.id)
    const query = { scope: { domain: 'book', bookId: book.id }, storyAt, storyClock }
    async function observe() {
      const [{ liveQuery }, { openLedgerDb }, { readWorldFacts, readWorldPerspective }] = await Promise.all([
        import('dexie'), import('../memory/ledger/ledgerDb.js'), import('../memory/ledger/worldModelWorkspace.js')
      ])
      if (!active) return
      requireWorkspace(owner)
      const opened = await openLedgerDb({ openTimeoutMs: 1500 })
      if (!active) { opened.db?.close(); return }
      if (!opened.ok) throw new Error(opened.reason)
      db = opened.db
      subscription = liveQuery(() => db.transaction('r', ['factVersions', 'factDecisions', 'ledgerMeta', 'worldClaims', 'knowledgeEvents', 'evidenceSnapshots'], async () => {
        const [facts, knowledge] = await Promise.all([
          readWorldFacts(db, { ...query, entityRef }),
          entry.type === 'character' ? readWorldPerspective(db, { ...query, actorKey: entityRef }) : null
        ])
        if (!facts.ok || knowledge && !knowledge.ok) throw new Error(facts.reason || knowledge?.reason)
        const ids = [...new Set(facts.items.flatMap(row => row.evidenceIds || []))]
        const evidence = await db.evidenceSnapshots.bulkGet(ids)
        const entities = new Set(worldbook.entries.filter(entry => entry.type === 'source').map(entry => worldbookEntityKey(worldbook.id, entry.id)))
        const sources = new Map(evidence.filter(row => row?.scope?.bookId === book.id && entities.has(row.sourceId)).map(row => [row.id, row]))
        return { facts, knowledge, sources }
      })).subscribe({ next(value) { if (active) onData(value) }, error(error) { if (active) onError(error) } })
    }
    observe().catch(error => { if (active) onError(error) })
    return () => { active = false; subscription?.unsubscribe(); db?.close() }
  }
}

export const entityLedger = workspacePort({ local: watchLocal, kernel: watchKernel })
