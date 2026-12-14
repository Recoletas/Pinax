import { chapterKey } from '../../../shared/projectWritingContext.mjs'
import { requireWorkspace, workspacePort } from '../storage/workspaceBinding.js'
import { locateReviewSource, verifyReviewSource } from '../../../shared/reviewEvidenceValidator.mjs'
import { kernelRequest } from '../writing/kernelWritingBook.js'
import { publishLedger, readContinuity } from './ledgerPerspective.js'
import {
  appendChapterCard, appendHandoff, applyChapterSettlement, chapterLedgerSkeleton,
  foreshadowLedgerEntryDraft, foreshadowLedgerSkeleton, isChapterLedgerEntry, isForeshadowLedgerEntry,
  parseForeshadowLedger, removeForeshadowLedgerRow, updateForeshadowLedger
} from './settlementService.js'

function resolveChapter(chapters, label) {
  if (!label) return
  const exact = chapters.filter(row => row.id === label || row.title === label)
  const found = exact.length ? exact : chapters.filter(row => chapterKey(row.title) === chapterKey(label))
  return found.length === 1 ? found[0] : undefined
}

function chapterHandoffs(text, chapters) {
  const cards = []
  for (const section of text.split(/^## /gmu).slice(1)) {
    const [heading, ...lines] = section.split(/\r?\n/u)
    const title = /^交接 · (.+)（下一章 handoff）$/u.exec(heading)?.[1]
    const chapter = resolveChapter(chapters, title)
    if (!chapter) continue
    const handoff = lines.filter(line => line.startsWith('- ')).map(line => line.slice(2).trim())
    if (handoff.length) cards.push({ chapterId: chapter.id, handoff })
  }
  return cards
}

function readKernelLedger(id) {
  return kernelRequest('narrative.read', { kind: 'ledger' }, id)
}

export function readWritingLedger(book, entries) {
  if (book?.storage === 'data-kernel') return readKernelLedger(book.id)
  const enabled = entries.filter(entry => entry.enabled !== false)
  const clues = enabled.find(isForeshadowLedgerEntry)
  const cards = enabled.find(isChapterLedgerEntry)
  if (!clues && !cards) return { data: null }
  return { data: {
    foreshadow: parseForeshadowLedger(clues?.content),
    chapterCards: chapterHandoffs(cards?.content || '', book.chapters || [])
  } }
}

function localLedger(owner) {
  return (worldbook) => {
    const entry = worldbook.entries.find(isForeshadowLedgerEntry)
    const foreshadowText = entry?.content ?? foreshadowLedgerSkeleton()
    return {
      owner, exists: Boolean(entry), rows: parseForeshadowLedger(foreshadowText), foreshadowText,
      chapterText: worldbook.entries.find(isChapterLedgerEntry)?.content ?? chapterLedgerSkeleton(),
      async save(channel, data, pieces) {
        if (pieces.length !== 1 || pieces[0] !== 'foreshadow') return applyChapterSettlement(channel, data, { pieces })
        let content = foreshadowText
        if (data.remove) content = removeForeshadowLedgerRow(content, data.remove)
        for (const row of data.foreshadow || []) content = updateForeshadowLedger(content, row)
        if (entry) await channel.updateEntry(entry.id, { content })
        else await channel.addEntry({ ...foreshadowLedgerEntryDraft(), content })
        return { results: { foreshadow: { ok: true } } }
      }
    }
  }
}

function setChapterRef(row, chapters, key, label, previous) {
  const bound = previous?.[key]?.chapterId
  if (bound && (previous[label] === row[label] || chapters.some(ch => ch.id === bound && ch.title === row[label]))) return
  const chapter = resolveChapter(chapters, row[label])
  if (chapter) row[key] = { chapterId: chapter.id }
  else delete row[key]
}

function editClues(previous, changes, chapters) {
  const rows = new Map(previous.map(row => [row.fid ?? row.id, row]))
  if (changes.remove && !rows.delete(changes.remove)) throw new Error('找不到要删除的伏笔。')
  const changed = new Set()
  for (const update of changes.foreshadow || []) {
    const fid = update.fid.trim()
    if (!fid || changed.has(fid)) throw new Error('请填写不重复的伏笔编号。')
    if (!update.content.trim()) throw new Error('请填写伏笔内容。')
    changed.add(fid)
    const old = rows.get(fid)
    if (old && !old.status) throw new Error('该编号已用于其他引用，请更换伏笔编号。')
    const row = { ...old, id: old?.id ?? crypto.randomUUID(), fid, content: update.content.trim(),
      status: update.status, plantedAt: (update.plantedAt || '').trim(), dueBy: (update.dueBy || '').trim() }
    if (changes.evidence) row.evidence = changes.evidence
    else if (old?.content !== row.content) delete row.evidence
    if (update.evidenceRef !== undefined) row.evidenceRef = update.evidenceRef
    setChapterRef(row, chapters, 'planted', 'plantedAt', old)
    setChapterRef(row, chapters, 'due', 'dueBy', old)
    rows.set(fid, row)
  }
  return [...rows.values()]
}

function editCard(previous, data, pieces, chapters) {
  const chapter = data.chapterId ? chapters.find(ch => ch.id === data.chapterId) : resolveChapter(chapters, data.chapterTitle)
  if (!chapter) throw new Error('请选择本书中的章节。')
  const cards = new Map(previous.map(card => [card.chapterId, card]))
  const row = { ...cards.get(chapter.id), chapterId: chapter.id }
  if (pieces.includes('chapterCard')) {
    const { summary, hook, newTerms } = data.chapterCard
    if (!summary?.trim() && !hook?.trim() && !newTerms?.length) throw new Error('请填写章摘、钩子或新名目。')
    if (summary !== undefined) {
      if (data.evidence) row.summaryEvidence = data.evidence
      else if (row.summary !== summary.trim()) delete row.summaryEvidence
      row.summary = summary.trim()
    }
    if (hook !== undefined) row.hook = hook.trim()
    if (newTerms !== undefined) row.newTerms = newTerms
  }
  if (pieces.includes('handoff')) {
    row.handoff = data.handoff
    row.handoffRevision = data.handoffRevision
  }
  cards.set(chapter.id, row)
  return [...cards.values()]
}

export function readSettlementChapter(chapterId) {
  const file = kernelRequest('manuscript.read', { chapterId, maxBytes: 2 * 1024 * 1024 })
  return { ...file, text: file.text.replace(/^\uFEFF/u, '').replace(/\r\n?/gu, '\n') }
}

function sameAnchor(a, b) {
  return a.chapterId === b.chapterId && a.sourceRevision === b.sourceRevision &&
    a.offset === b.offset && a.quote === b.quote
}

export function settlementReview(ledger, chapterId, source) {
  const pending = [], records = []
  const locate = row => {
    const { state, offset } = locateReviewSource(source ??= readSettlementChapter(chapterId), row)
    const evidence = offset === undefined ? undefined : { chapterId, sourceRevision: source.contentHash, offset, quote: row.quote }
    return { state, evidence }
  }
  for (const row of ledger.facts) {
    const events = [], sharedEvents = []
    let current = false
    let review
    if (row.chapterId === chapterId && row.status !== 'retired') {
      review = locate(row)
      current = row.status === 'confirmed' && review.state === 'current'
    }
    // A character may learn about an earlier fact in this chapter.
    for (const event of row.knowledge || []) {
      if (event.chapterId !== chapterId) continue
      const shared = review && sameAnchor(row, event)
      if (shared && review.state === 'recheck' && row.status === 'confirmed') sharedEvents.push(event)
      else events.push({ ...event, ...(shared ? review : locate(event)) })
    }
    if (review && !current) pending.push({ ...row, ...review, sharedEvents })
    if (current || events.length) records.push({ fact: row, current, events })
  }
  return { pending, records }
}

export function selectedFactEvidence(chapterId, excerpt, start, end) {
  if (end <= start) throw new Error('请在本章原文中选中支持这条事实的句子。')
  const file = readSettlementChapter(chapterId)
  const offset = chapterExcerptStart(file, excerpt) + start
  const quote = excerpt.slice(start, end)
  if (!verifyReviewSource(file.text, { quote, offset })) throw new Error('请选取不超过 600 字的原文。')
  return { chapterId, offset, quote, sourceRevision: file.contentHash }
}

export function confirmedSettlementHeads(ledger, chapterId) {
  const live = new Set(ledger.facts.filter(row => row.status === 'confirmed').map(row => row.id))
  if (!live.size) return []
  return readContinuity(ledger.worldbookId, { mode: 'facts', chapterId }).items
    .filter(row => live.has(row.id))
    .map(({ id, subject, predicate, object }) => ({ factVersionId: id, subjectLabel: subject, predicate, object }))
}

export function chapterExcerptStart(source, excerpt) {
  const text = source.text
  const start = text.indexOf(excerpt)
  if (start < 0 || text.indexOf(excerpt, start + 1) !== -1) throw new Error('请用本章原文，重复片段需多选几句。')
  return start
}

export function chapterEvidence(source, excerpt, candidate, start = chapterExcerptStart(source, excerpt)) {
  const { offset, quote } = candidate.anchor
  return { chapterId: source.chapterId, sourceRevision: source.contentHash, offset: start + offset, quote }
}

function editFacts(previous, { fact, evidence }) {
  if (fact.action === 'add-fact' || fact.action === 'record-fact') {
    const { subject, predicate, object } = fact
    if (previous.some(row => row.kind === 'chapter-fact' && row.status !== 'retired' &&
      row.subject === subject && row.predicate === predicate && row.object === object)) throw new Error('这项事实已登记。')
    const status = fact.action === 'record-fact' ? 'confirmed' : 'candidate'
    return [...previous, { kind: 'chapter-fact', id: crypto.randomUUID(), ...evidence, subject, predicate, object, status }]
  }
  const id = fact.action === 'retire-fact' ? fact.head.factVersionId : fact.id
  const current = previous.find(row => row.kind === 'chapter-fact' && row.id === id)
  const expected = ['reconfirm', 'retire-fact', 'record-knowledge', 'reconfirm-knowledge', 'remove-knowledge', 'link-object'].includes(fact.action) ? 'confirmed' : 'candidate'
  if (!current || current.status !== expected) throw new Error('事实状态已变，请重新载入。')
  if (fact.action === 'dismiss') return previous.filter(row => row !== current)
  const update = fields => previous.map(row => row === current ? { ...row, ...fields } : row)
  if (fact.action === 'link-object') return update({ objectIds: fact.objectIds })
  if (fact.eventId && !current.knowledge?.some(row => row.id === fact.eventId)) throw new Error('这条见闻已移除。')
  if (fact.action === 'reconfirm-knowledge') {
    const event = current.knowledge.find(row => row.id === fact.eventId)
    if (event.chapterId !== evidence.chapterId || event.quote !== evidence.quote) throw new Error('请重新选取见闻依据。')
    return update({ knowledge: current.knowledge.map(row => row === event ? { ...row, ...evidence } : row) })
  }
  if (fact.action === 'record-knowledge') {
    const knowledge = current.knowledge || []
    const record = { ...fact.event, ...evidence }
    const next = fact.eventId
      ? knowledge.map(row => row.id === fact.eventId ? { id: row.id, ...record } : row)
      : [...knowledge, { id: crypto.randomUUID(), ...record }]
    return update({ knowledge: next })
  }
  if (fact.action === 'remove-knowledge') return update({ knowledge: current.knowledge.filter(row => row.id !== fact.eventId) })
  if (!['confirm', 'reconfirm', 'retire-fact'].includes(fact.action)) throw new Error('未知的事实操作。')
  const retiring = fact.action === 'retire-fact'
  if (!retiring && evidence?.chapterId !== current.chapterId) throw new Error('请选取同一章中的原文。')
  const fields = retiring ? { status: 'retired', retraction: evidence } : { ...evidence, status: 'confirmed' }
  if (fact.action === 'reconfirm' && fact.includeSharedKnowledge && evidence.quote === current.quote) {
    fields.knowledge = current.knowledge.map(event => sameAnchor(current, event) ? { ...event, ...evidence } : event)
  }
  return update(fields)
}

// Markdown is only a view for the existing preview and evidence picker. Never
// round-trip a native ledger through it: notes, references and facts share the file.
function kernelLedger(owner) {
  return ({ id }) => {
    const { data, contentHash } = readKernelLedger(id)
    const order = kernelRequest('manuscript.list', {}, id)
    const chapters = order.data.chapters.map(row => ({ id: row.chapterId, title: row.title }))
    const titles = new Map(chapters.map(row => [row.id, row.title]))
    const rows = (data?.foreshadow || []).filter(row => row.status).map(row => ({
      fid: row.fid ?? row.id, content: row.content, status: row.status, evidenceRef: row.evidenceRef,
      plantedAt: titles.get(row.planted?.chapterId) ?? row.plantedAt ?? '',
      dueBy: titles.get(row.due?.chapterId) ?? row.dueBy ?? ''
    }))
    return {
      owner, contentHash, exists: data !== null, rows, chapters,
      cards: data?.chapterCards || [],
      facts: (data?.facts || []).filter(row => row.kind === 'chapter-fact'),
      get foreshadowText() { return rows.reduce(updateForeshadowLedger, foreshadowLedgerSkeleton()) },
      get chapterText() {
        let text = chapterLedgerSkeleton()
        for (const card of data?.chapterCards || []) {
          const chapterTitle = titles.get(card.chapterId) || card.chapterId
          if (card.summary || card.hook || card.newTerms?.length) text = appendChapterCard(text, { ...card, chapterTitle })
          if (card.handoff) text = appendHandoff(text, card.handoff, { chapterTitle })
        }
        return text
      },
      save(channel, changes, pieces) {
        if (pieces.every(key => ['characterStates', 'worldReveals'].includes(key))) {
          return applyChapterSettlement(channel, changes, { pieces })
        }
        if (pieces.some(key => !['foreshadow', 'chapterCard', 'handoff', 'facts'].includes(key))) throw new Error('请选择同一台账内的改动。')
        const next = data ? { ...data } : { foreshadow: [], facts: [] }
        if (pieces.includes('facts')) next.facts = editFacts(next.facts, changes)
        if (pieces.includes('foreshadow')) next.foreshadow = editClues(next.foreshadow, changes, chapters)
        if (pieces.includes('chapterCard') || pieces.includes('handoff')) {
          next.chapterCards = editCard(next.chapterCards || [], changes, pieces, chapters)
        }
        const receipt = kernelRequest('narrative.save', { kind: 'ledger', data: next, expectedHash: contentHash }, id)
        publishLedger(owner)
        return { ...receipt, results: Object.fromEntries(pieces.map(key => [key, { ok: true }])) }
      }
    }
  }
}

const ledgerPort = workspacePort({ local: localLedger, kernel: kernelLedger })

export function openSettlementLedger(worldbook, channel) {
  const snapshot = ledgerPort()(worldbook)
  return {
    get chapterText() { return snapshot.chapterText },
    get foreshadowText() { return snapshot.foreshadowText },
    worldbookId: worldbook.id, contentHash: snapshot.contentHash,
    chapters: snapshot.chapters, cards: snapshot.cards, facts: snapshot.facts, rows: snapshot.rows, exists: snapshot.exists,
    save(changes, pieces) {
      requireWorkspace(snapshot.owner)
      return snapshot.save(channel, changes, pieces)
    }
  }
}
