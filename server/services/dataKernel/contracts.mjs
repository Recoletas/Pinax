import { isWorldObjectDomain, isWorldObjectId } from '@pinax/core/domain/worldObjectContract'
import { FORESHADOW_STATUSES, HANDOFF_MAX_ITEMS, HANDOFF_MIN_ITEMS } from '@pinax/core/domain/settlementService'
import { createKnowledgeLedgerModule } from '@pinax/core/memory/ledger/knowledgeLedger'
import { orphanAttitudes } from '@pinax/core/memory/ledger/knowledgeReplay'
import { defaultCalendar, normalizeStoryClock } from '@pinax/core/memory/ledger/storyClock'
import { isRelativePath, kernelError } from './files.mjs'

export const NARRATIVE_KINDS = Object.freeze(['direction', 'outline', 'scenes', 'ledger'])
const shapes = {
  direction: { authorIntent: 'text', currentFocus: 'text', styleProfile: 'style' },
  outline: { nodes: 'rows', edges: 'edges' },
  scenes: { scenes: 'rows' },
  ledger: { foreshadow: 'rows', facts: 'rows', chapterCards: 'cards' }
}

export const record = value => value !== null && typeof value === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(value))
export const nonempty = value => typeof value === 'string' && Boolean(value.trim())
const stableId = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,119}$/u.test(value)

export function check(condition, field, detail, code = 'INVALID_INPUT') {
  if (!condition) throw kernelError(code, field + ': ' + detail, { field })
}

export function validateHash(value, { nullable = false } = {}) {
  check((nullable && value === null) || (typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value)), 'expectedHash', 'expected SHA-256 hex' + (nullable ? ' or null' : ''))
}

export function parseJson(text, field) {
  try { return JSON.parse(text) }
  catch { throw kernelError('INVALID_JSON', 'Malformed JSON', { field }) }
}

export function validateProjectManifest(data) {
  const code = 'INVALID_PROJECT_SCHEMA'
  check(record(data) && data.schemaVersion === 1, 'schemaVersion', 'expected project schema 1', code)
  check(stableId(data.projectId), 'projectId', 'expected stable ID', code)
  check(nonempty(data.name), 'name', 'required', code)
  if (Object.hasOwn(data, 'domains')) {
    check(Array.isArray(data.domains) && data.domains.every(isWorldObjectDomain), 'domains', 'expected domain identifiers', code)
    check(new Set(data.domains).size === data.domains.length, 'domains', 'duplicate domains', code)
  }
  for (const field of ['createdAt', 'updatedAt']) {
    if (Object.hasOwn(data, field)) check(typeof data[field] === 'string' && Number.isFinite(Date.parse(data[field])), field, 'invalid timestamp', code)
  }
  return data
}

export function validateChapterOrder(data) {
  const code = 'INVALID_CHAPTER_ORDER'
  check(record(data) && Array.isArray(data.chapters) && Array.isArray(data.volumes), 'order', 'expected volumes and chapters', code)
  const volumes = new Set()
  const ids = new Set()
  const paths = new Set()
  for (const row of data.volumes) {
    check(record(row) && stableId(row.id) && nonempty(row.title) && !volumes.has(row.id), 'volumes', 'invalid or duplicate volume', code)
    volumes.add(row.id)
  }
  for (const row of data.chapters) {
    check(record(row) && stableId(row.chapterId) && nonempty(row.title) && !ids.has(row.chapterId), 'chapters', 'invalid or duplicate chapter', code)
    check(isRelativePath(row.relativePath) && row.relativePath.startsWith('manuscript/'), 'relativePath', 'chapter must be in manuscript/', 'PATH_ESCAPE_DENIED')
    check(/\.(txt|md)$/iu.test(row.relativePath) && !paths.has(row.relativePath), 'relativePath', 'invalid or duplicate chapter path', code)
    check(row.volumeId === undefined || volumes.has(row.volumeId), 'volumeId', 'unknown volume', code)
    paths.add(row.relativePath)
    ids.add(row.chapterId)
  }
  return data
}

function collectReferences(value, refs, depth = 0) {
  check(depth < 60, 'reference', 'nested too deeply', 'INVALID_NARRATIVE_SCHEMA')
  if (Array.isArray(value)) {
    value.forEach(item => collectReferences(item, refs, depth + 1))
    return
  }
  if (!record(value)) return
  for (const [key, item] of Object.entries(value)) {
    const match = /^(object|chapter)Ids?$/u.exec(key)
    if (!match) {
      collectReferences(item, refs, depth + 1)
      continue
    }
    const values = key.endsWith('s') ? item : [item]
    const isId = match[1] === 'object' ? isWorldObjectId : stableId
    check(Array.isArray(values) && values.every(isId), key, 'invalid reference', 'INVALID_NARRATIVE_SCHEMA')
    for (const id of values) refs.push({ targetKind: match[1], targetId: id })
  }
}

function validateStyle(style, code) {
  const fields = ['rhythm', 'viewpoint', 'dialogue']
  const allowed = new Set([...fields, 'forbiddenWords', 'examples'])
  check(record(style) && Object.keys(style).every(key => allowed.has(key)), 'styleProfile', 'invalid style profile', code)
  for (const key of fields) if (Object.hasOwn(style, key)) check(typeof style[key] === 'string', key, 'expected text', code)
  if (Object.hasOwn(style, 'forbiddenWords')) {
    check(Array.isArray(style.forbiddenWords) && style.forbiddenWords.every(nonempty), 'forbiddenWords', 'expected nonempty terms', code)
  }
  if (Object.hasOwn(style, 'examples')) {
    check(record(style.examples) && Object.keys(style.examples).every(key => fields.includes(key)), 'examples', 'invalid examples', code)
    for (const example of Object.values(style.examples)) {
      check(record(example) && stableId(example.chapterId) && nonempty(example.quote) &&
        Number.isSafeInteger(example.offset) && example.offset >= 0, 'examples', 'invalid source anchor', code)
    }
  }
}

function validateChapterCard(row, code) {
  const fields = ['chapterId', 'summary', 'summaryEvidence', 'hook', 'newTerms', 'handoff', 'handoffRevision']
  check(Object.keys(row).every(k => fields.includes(k)), 'chapterCards', 'unknown field', code)
  for (const key of ['summary', 'hook']) {
    if (Object.hasOwn(row, key)) check(typeof row[key] === 'string', key, 'expected text', code)
  }
  if (Object.hasOwn(row, 'summaryEvidence')) {
    check(nonempty(row.summary) && row.summaryEvidence?.chapterId === row.chapterId, 'summaryEvidence', 'expected source chapter', code)
    validateEvidence(row.summaryEvidence, code)
  }
  if (Object.hasOwn(row, 'handoffRevision') || Object.hasOwn(row, 'handoff')) {
    check(row.handoff && /^[a-f0-9]{64}$/u.test(row.handoffRevision), 'handoffRevision', '计划须关联本章原文版本。', code)
  }
  if (Object.hasOwn(row, 'newTerms')) check(Array.isArray(row.newTerms) && row.newTerms.every(nonempty), 'newTerms', 'expected terms', code)
  if (Object.hasOwn(row, 'handoff')) {
    check(Array.isArray(row.handoff) && row.handoff.length >= HANDOFF_MIN_ITEMS && row.handoff.length <= HANDOFF_MAX_ITEMS &&
      row.handoff.every(nonempty), 'handoff', 'expected 3–5 tasks', code)
  }
  check(nonempty(row.summary) || nonempty(row.hook) || row.newTerms?.length || row.handoff, 'chapterCards', 'empty card', code)
}

function validateEvidence(anchor, code) {
  check(record(anchor) && stableId(anchor.chapterId) && /^[a-f0-9]{64}$/u.test(anchor.sourceRevision) &&
    Number.isSafeInteger(anchor.offset) && anchor.offset >= 0 && nonempty(anchor.quote) && anchor.quote.length <= 600, 'evidence', 'invalid manuscript anchor', code)
}

const { KNOWLEDGE_CHANNELS, KNOWLEDGE_BELIEFS, KNOWLEDGE_EVENT_KINDS } = createKnowledgeLedgerModule()

// Project ledgers carry clock identities, not conversions between eras.
export function observationCalendar(clock) {
  return clock.timelineId === defaultCalendar.id ? defaultCalendar
    : { id: clock.timelineId, eras: [{ id: clock.eraId, order: 0 }] }
}

function validateObservations(row, code) {
  check(row.status !== 'candidate' && Array.isArray(row.knowledge), 'knowledge', 'expected observations of an established fact', code)
  const fields = ['id', 'objectId', 'kind', 'channel', 'belief', 'storyAt', 'storyClock', 'chapterId', 'sourceRevision', 'quote', 'offset']
  const ids = new Set()
  const groups = new Map()
  for (const [index, event] of row.knowledge.entries()) {
    check(record(event) && Object.keys(event).every(key => fields.includes(key)) &&
      stableId(event.id) && !ids.has(event.id), 'knowledge', 'invalid or duplicate observation', code)
    ids.add(event.id)
    validateEvidence(event, code)
    check(isWorldObjectId(event.objectId) && KNOWLEDGE_EVENT_KINDS.includes(event.kind), 'knowledge', 'expected character and observation kind', code)
    if (event.kind === 'known') {
      check(KNOWLEDGE_CHANNELS.includes(event.channel) && !Object.hasOwn(event, 'belief'), 'knowledge', 'invalid knowledge channel', code)
    } else {
      check(KNOWLEDGE_BELIEFS.includes(event.belief) && !Object.hasOwn(event, 'channel'), 'knowledge', 'invalid attitude', code)
    }
    if (Object.hasOwn(event, 'storyAt')) check(Number.isSafeInteger(event.storyAt), 'knowledge', 'invalid story point', code)
    const clock = normalizeStoryClock(event.storyClock)
    check(clock && (!Object.hasOwn(event, 'storyClock') || (record(event.storyClock) && Number.isSafeInteger(event.storyAt))), 'knowledge', 'invalid story clock', code)
    const key = JSON.stringify([event.objectId, clock.timelineId, clock.eraId])
    if (!groups.has(key)) groups.set(key, { events: [], clock })
    groups.get(key).events.push({ ...event, storyClock: clock, recordedSeq: index })
  }
  for (const { events, clock } of groups.values()) {
    check(!orphanAttitudes(events, observationCalendar(clock)).size, 'knowledge', '请先登记人物何时获知这条事实。', code)
  }
}

function validateChapterFact(row, code) {
  check(['candidate', 'confirmed', 'retired'].includes(row.status), 'facts', 'unknown state', code)
  check([row.subject, row.predicate, row.object].every(nonempty), 'facts', 'incomplete statement', code)
  if (Object.hasOwn(row, 'objectIds')) {
    check(Array.isArray(row.objectIds) && new Set(row.objectIds).size === row.objectIds.length, 'objectIds', 'duplicate or invalid links', code)
  }
  validateEvidence(row, code)
  check((row.status === 'retired') === Object.hasOwn(row, 'retraction'), 'retraction', 'unexpected retraction state', code)
  if (row.status === 'retired') validateEvidence(row.retraction, code)
  if (Object.hasOwn(row, 'knowledge')) validateObservations(row, code)
}

function validateClue(row, numbers, code) {
  const fid = row.fid ?? row.id
  check(nonempty(fid) && !numbers.has(fid) && fid.trim() === fid && !/[|\n\r]/u.test(fid), 'fid', 'invalid or duplicate number', code)
  numbers.add(fid)
  if (Object.hasOwn(row, 'evidence')) validateEvidence(row.evidence, code)
  // A reference-only record has no editorial state and cannot prompt the assistant.
  if (!['fid', 'status', 'content'].some(key => Object.hasOwn(row, key))) return
  check(nonempty(row.content) && FORESHADOW_STATUSES.includes(row.status), 'foreshadow', 'expected content and status', code)
  for (const key of ['plantedAt', 'dueBy', 'evidenceRef']) {
    if (Object.hasOwn(row, key)) check(typeof row[key] === 'string', key, 'expected text', code)
  }
  for (const key of ['planted', 'due']) {
    if (Object.hasOwn(row, key)) check(record(row[key]) && stableId(row[key].chapterId), key, 'expected a chapter reference', code)
  }
}

export function validateNarrative(kind, data) {
  const code = 'INVALID_NARRATIVE_SCHEMA'
  check(NARRATIVE_KINDS.includes(kind), 'kind', 'unknown narrative kind', code)
  const shape = shapes[kind]
  check(record(data) && Object.keys(data).every(key => Object.hasOwn(shape, key)), kind, 'unexpected fields', code)
  const refs = []
  for (const [key, type] of Object.entries(shape)) {
    if (type === 'text' || type === 'style') {
      if (Object.hasOwn(data, key)) {
        if (type === 'text') check(typeof data[key] === 'string', key, 'expected text', code)
        else validateStyle(data[key], code)
      }
      continue
    }
    if ((type === 'edges' || type === 'cards') && !Object.hasOwn(data, key)) continue
    check(Array.isArray(data[key]), key, 'expected an array', code)
    const ids = new Set()
    const numbers = new Set()
    const sourceKind = { nodes: 'outline', scenes: 'scene', foreshadow: 'foreshadow', facts: 'fact', chapterCards: 'chapter-card' }[key]
    for (const row of data[key]) {
      if (type === 'edges') {
        check(record(row) && stableId(row.from) && stableId(row.to) && row.from !== row.to, key, 'invalid outline edge', code)
        continue
      }
      const sourceId = type === 'cards' ? row?.chapterId : row?.id
      check(record(row) && stableId(sourceId) && !ids.has(sourceId), key, 'invalid or duplicate ID', code)
      ids.add(sourceId)
      if (type === 'cards') validateChapterCard(row, code)
      if (key === 'facts' && row.kind === 'chapter-fact') validateChapterFact(row, code)
      if (key === 'foreshadow') validateClue(row, numbers, code)
      const rowRefs = []
      collectReferences(row, rowRefs)
      for (const ref of rowRefs) refs.push({ sourceKind, sourceId, ...ref })
    }
  }
  if (kind === 'direction' && data.styleProfile?.examples) {
    // Style examples are only direction inputs; they are not narrative nodes.
    collectReferences(data.styleProfile, [])
  }
  return refs
}

export function mapReferences(data) {
  if (!record(data) || !Array.isArray(data.places)) return []
  return data.places.flatMap(row => {
    if (!record(row) || !stableId(row.id)) return []
    const refs = []
    collectReferences(row, refs)
    return refs.map(ref => ({ sourceKind: 'map', sourceId: row.id, ...ref }))
  })
}
