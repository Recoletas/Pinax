import { locateReviewSource, verifyReviewSource } from '../../../shared/reviewEvidenceValidator.mjs'
import { isWorldObjectId } from '@pinax/core/domain/worldObjectContract'
import { normalizeStoryClock } from '@pinax/core/memory/ledger/storyClock'
import { foldEvents } from '@pinax/core/memory/ledger/knowledgeReplay'
import { assistantText } from './assistant.mjs'
import { check, observationCalendar } from './contracts.mjs'
import { kernelError } from './files.mjs'

function requireCharacter(readObject, id) {
  check(isWorldObjectId(id), 'actorId', '需要人物设定 ID。')
  const entry = readObject(id)
  check(entry?.type === 'entity' && entry.status === 'canon' && entry.tags?.includes('人物'), 'actorId', '请选取本书的正式人物设定。')
}

// Validate only the statements being committed. An unrelated change must not
// invalidate the rest of a ledger when an early chapter has just been rewritten.
export function verifyLedgerChanges(before, next, readChapter, readObject) {
  const sources = new Map()
  function source(id) {
    if (!sources.has(id)) sources.set(id, readChapter(id))
    return sources.get(id)
  }
  function verify({ chapterId, sourceRevision, offset, quote }) {
    const file = source(chapterId)
    if (file.contentHash !== sourceRevision) {
      throw kernelError('CONFLICT', '原稿已修改，请重新载入原文并核对。', { field: 'sourceRevision', chapterId })
    }
    if (!verifyReviewSource(assistantText(file.text), { offset, quote })) {
      throw kernelError('ERR_REVIEW_EVIDENCE_REQUIRED', '原句与当前章节不符，请重新选择。', { field: 'evidence', chapterId })
    }
  }
  const facts = new Map(before?.facts.map(row => [row.id, row]))
  for (const row of next.facts) {
    if (row.kind !== 'chapter-fact') continue
    const old = facts.get(row.id)
    if (JSON.stringify(row) === JSON.stringify(old)) continue
    if (!old || row.status !== 'retired' || ['chapterId', 'sourceRevision', 'offset', 'quote', 'subject', 'predicate', 'object']
      .some(key => old[key] !== row[key])) verify(row)
    if (row.status === 'retired') verify(row.retraction)
    for (const id of row.objectIds || []) {
      if (!old?.objectIds?.includes(id)) check(readObject(id)?.status === 'canon', 'objectIds', '请选择本书的正式设定。')
    }
    const prior = new Map(old?.knowledge?.map(event => [event.id, event]))
    const claimChanged = old && ['subject', 'predicate', 'object'].some(key => old[key] !== row[key])
    for (const event of row.knowledge || []) {
      check(!claimChanged || !prior.has(event.id), 'knowledge', '事实内容已变，请重新登记相关人物见闻。')
      if (JSON.stringify(event) === JSON.stringify(prior.get(event.id))) continue
      requireCharacter(readObject, event.objectId)
      verify(event)
    }
  }
  const cards = new Map(before?.chapterCards?.map(row => [row.chapterId, row]))
  for (const row of next.chapterCards || []) {
    const old = cards.get(row.chapterId)
    if (row.summaryEvidence && (old?.summary !== row.summary || JSON.stringify(old?.summaryEvidence) !== JSON.stringify(row.summaryEvidence))) verify(row.summaryEvidence)
    if (row.handoff && (old?.handoffRevision !== row.handoffRevision || JSON.stringify(old?.handoff) !== JSON.stringify(row.handoff))) {
      if (source(row.chapterId).contentHash !== row.handoffRevision) {
        throw kernelError('CONFLICT', '本章已修改，请重新载入原文并核对计划。', { field: 'handoffRevision', chapterId: row.chapterId })
      }
    }
  }
  const clues = new Map(before?.foreshadow.map(row => [row.id, row]))
  for (const row of next.foreshadow) {
    const old = clues.get(row.id)
    if (row.evidence && (old?.content !== row.content || JSON.stringify(old?.evidence) !== JSON.stringify(row.evidence))) verify(row.evidence)
  }
}

const pageSize = 12

function readKnowledge(input, { rows, read, readObject, visible, offset }) {
  const { actorId, storyAt = null, storyClock } = input
  requireCharacter(readObject, actorId)
  const clock = normalizeStoryClock(storyClock)
  check(clock && (storyAt === null || Number.isSafeInteger(storyAt)), 'storyAt', '故事时点需要整数和有效的时间线。')
  const events = []
  const facts = new Map()
  for (const row of rows) {
    if (!row.knowledge?.length) continue
    facts.set(row.id, row)
    for (const note of row.knowledge) {
      if (note.objectId !== actorId || !visible(note.chapterId)) continue
      events.push({ ...note, schemaVersion: 2, factVersionId: row.id, recordedSeq: events.length + 1 })
    }
  }
  const omissions = new Set()
  const beliefs = foldEvents(events, storyAt, reason => omissions.add(reason), false, clock, observationCalendar(clock))
    .filter(row => row.belief !== 'forgotten')
  const knowledge = [], recheck = []
  for (const belief of beliefs.slice(offset, offset + pageSize)) {
    const row = facts.get(belief.factVersionId)
    // Never restore a superseded belief because its later correction went stale.
    const history = belief.history.map(event => events[event.recordedSeq - 1])
    const stale = [row, ...history].find(anchor => locateReviewSource(read(anchor.chapterId), anchor).state !== 'current')
    if (stale) {
      recheck.push({ id: row.id, kind: 'knowledge', chapterId: stale.chapterId, state: 'recheck' })
      continue
    }
    const last = history.at(-1)
    const known = history.findLast(event => event.kind === 'known')
    const cite = ({ chapterId, sourceRevision, quote, offset }) => ({ chapterId, sourceRevision, quote, offset })
    knowledge.push({ id: row.id, subject: row.subject, predicate: row.predicate, object: row.object,
      channel: belief.lastKnownVia, belief: belief.belief, knownAt: belief.knownAtStory,
      source: cite(known), ...(last !== known ? { attitudeSource: cite(last) } : {}) })
  }
  return { mode: 'knowledge', actorId, storyAt, knowledge, recheck, omissions: [...omissions],
    nextOffset: offset + pageSize < beliefs.length ? offset + pageSize : null }
}

// First apply the chapter boundary. A dated viewpoint additionally replays
// explicit observations in fictional time, including corrections and forgetting.
export function chapterContinuity(input, { ledger, chapters, readChapter, readObject }) {
  const { mode = 'facts', chapterId, query = '', offset = 0, review = false } = input
  check(['facts', 'impact', 'knowledge'].includes(mode), 'mode', 'expected facts, knowledge or impact')
  check(typeof query === 'string' && query.length <= 120, 'query', 'expected a short query')
  check(Number.isSafeInteger(offset) && offset >= 0, 'offset', 'expected a nonnegative offset')
  const positions = new Map(chapters.map((row, i) => [row.chapterId, i]))
  const at = mode !== 'impact' && chapterId === undefined ? chapters.length - 1 : positions.get(chapterId)
  check(at !== undefined, 'chapterId', '未找到该章。', 'NOT_FOUND')
  const files = new Map()
  const read = id => {
    if (!positions.has(id)) return null
    if (!files.has(id)) {
      try {
        const row = readChapter(id)
        files.set(id, { contentHash: row.contentHash, text: assistantText(row.text) })
      } catch (error) {
        if (error.code !== 'NOT_FOUND') throw error
        files.set(id, null)
      }
    }
    return files.get(id)
  }
  const rows = []
  const add = (kind, id, anchor, details) => {
    if (mode === 'impact' && anchor.chapterId !== chapterId && details.dependsOnChapterId !== chapterId) return
    if (mode === 'facts' && !(positions.get(anchor.chapterId) <= at)) return
    rows.push({ kind, id, anchor, details })
  }
  const term = query.trim().toLowerCase()
  const matches = (...fields) => !term || fields.some(value => value?.toLowerCase().includes(term))
  const visible = id => positions.get(id) <= at
  const statements = (ledger?.facts || []).filter(row => row.kind === 'chapter-fact' && row.status !== 'candidate' &&
    matches(row.subject, row.predicate, row.object, row.quote))
  if (mode === 'knowledge') return readKnowledge(input, {
    rows: statements.filter(row => visible(row.chapterId)), visible, read, readObject, offset
  })
  for (const row of statements) {
    const { id, subject, predicate, object } = row
    if (mode === 'facts' && input.objectId && !row.objectIds?.includes(input.objectId)) continue
    if (mode === 'facts' && row.status === 'retired' && !(positions.get(row.retraction.chapterId) > at)) continue
    add('fact', id, row, mode === 'facts' ? { subject, predicate, object } : {})
    if (mode === 'impact') {
      const link = { factId: id, dependsOnChapterId: row.chapterId }
      for (const event of row.knowledge || []) add('knowledge', event.id, event, { ...link, actorId: event.objectId })
      if (row.retraction) add('retraction', id, row.retraction, link)
    }
  }
  if (mode === 'impact' && !review) {
    for (const card of ledger?.chapterCards || []) {
      if (card.summaryEvidence && matches(card.summary, card.summaryEvidence.quote)) add('summary', card.chapterId, card.summaryEvidence, {})
      if (card.handoffRevision && card.chapterId === chapterId && matches(...card.handoff)) {
        const file = read(chapterId)
        rows.push({ kind: 'handoff', id: chapterId, state: !file ? 'missing' : file.contentHash === card.handoffRevision ? 'current' : 'recheck',
          targetChapterId: chapters[at + 1]?.chapterId })
      }
    }
    for (const clue of ledger?.foreshadow || []) {
      if (clue.evidence && matches(clue.fid, clue.content, clue.evidence.quote)) {
        add('clue', clue.id, clue.evidence, { targetChapterId: clue.due?.chapterId })
      }
    }
  }
  const facts = [], dependencies = [], recheck = []
  for (const row of rows.slice(offset, offset + pageSize)) {
    if (row.kind === 'handoff') {
      (row.state === 'current' ? dependencies : recheck).push(row)
      continue
    }
    const { anchor, kind, id, details } = row
    const source = locateReviewSource(read(anchor.chapterId), anchor)
    const info = { kind, id, chapterId: anchor.chapterId, ...source, ...(mode === 'impact' ? details : {}) }
    if (source.state !== 'current') recheck.push(info)
    else if (mode === 'facts') facts.push({ ...info, ...details, sourceRevision: anchor.sourceRevision })
    else dependencies.push({ ...info, sourceRevision: anchor.sourceRevision })
  }
  return { mode, chapterId, facts, dependencies, recheck, total: rows.length, nextOffset: offset + pageSize < rows.length ? offset + pageSize : null }
}
