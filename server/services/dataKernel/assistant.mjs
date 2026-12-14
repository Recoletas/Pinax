import { isChapterLedgerEntry, isForeshadowLedgerEntry } from '@pinax/core/domain/settlementService'
import { authorPreferenceLines, composeWritingContext, formatProjectWritingContext, priorText } from '../../../shared/projectWritingContext.mjs'
import { renderStyleProfile } from '../../../shared/authorStyleProfile.mjs'
import { isWorldObjectId } from '@pinax/core/domain/worldObjectContract'
import { entryCategory, entryTypeForObject } from '../../../shared/worldObjectView.js'
import { searchChapters } from '../../../shared/manuscriptSearch.mjs'
import { check, nonempty } from './contracts.mjs'
import { kernelError } from './files.mjs'

export const assistantText = text => text.replace(/^\uFEFF/u, '').replace(/\r\n?/gu, '\n')

export function searchManuscript(input, rows, index, read) {
  const chapters = rows.map(row => ({ id: row.chapterId, file: row.relativePath, title: row.title,
    available: Boolean(index.chapterMetadata(row.relativePath)) }))
  try {
    return searchChapters(input, { chapters, currentId: input.chapterId },
      row => assistantText(read(row.file)))
  } catch (error) { throw kernelError('INVALID_INPUT', error.message) }
}

function excerpt(text, term, length) {
  const start = Math.max(0, text.toLowerCase().indexOf(term.toLowerCase()) - 150)
  return text.slice(start, start + length)
}

export const planningObject = row => isChapterLedgerEntry(row) || isForeshadowLedgerEntry(row)

// Both readers use the same public projection and traverse only established edges.
function settingsFor(index, term, limit, category, separateExpansion = false) {
  check(nonempty(term) && term.length <= 500, 'query', 'expected a search term of 1–500 characters')
  term = term.trim()
  const found = new Map()
  function add(row) {
    if (!row || row.status !== 'canon' || found.has(row.id) || planningObject(row)) return
    if (category && entryCategory(entryTypeForObject(row)) !== category) return
    found.set(row.id, index.getPublicObject(row.id))
  }
  if (isWorldObjectId(term)) add(index.getPublicObject(term))
  for (const filter of [{ name: term, exactName: true }, { q: term, canonSearch: true }]) {
    const size = category ? 100 : limit
    for (let offset = 0; found.size < limit; offset += size) {
      const page = index.query({ ...filter, status: 'canon', limit: size, offset })
      for (const row of page) {
        add(row)
        if (found.size === limit) break
      }
      if (page.length < size) break
    }
  }
  const hits = [...found.values()]
  const expansion = []
  const room = separateExpansion ? limit : limit - hits.length
  for (const source of hits) {
    if (expansion.length >= room) break
    for (const relation of [...source.outbound, ...source.inbound]) {
      const id = relation.sourceId === source.id ? relation.targetId : relation.sourceId
      if (found.has(id)) continue
      const peer = index.getPublicObject(id)
      if (planningObject(peer)) continue
      found.set(id, peer)
      expansion.push({ ...peer, relation })
      if (expansion.length === room) break
    }
  }
  return { hits, expansion }
}

export function searchWorldbook(index, projectId, { q, k = 20, cat, worldbookId, worldbookRevision }) {
  check(Number.isSafeInteger(k) && k >= 1 && k <= 30, 'k', 'expected 1–30')
  const revision = index.worldbookRevision()
  if ((worldbookId && worldbookId !== projectId) || (worldbookRevision && worldbookRevision !== revision)) {
    throw kernelError('STALE_INDEX', '本书设定已变化，请刷新后重新检索。')
  }
  const { hits, expansion } = settingsFor(index, q, k, cat, true)
  const card = row => ({ id: row.id, title: row.title, cat: entryCategory(entryTypeForObject(row)),
    summary: excerpt(row.canonical_facts, q, 420), source: 'project' })
  return { hits: hits.map(card), expansion: expansion.map(card),
    coverage: { engine: 'data-kernel', projectId, worldbookId: projectId, worldbookRevision: revision } }
}

export function findAssistantSettings(index, { query, review = false, limit = 8 }, readNarrative) {
  check(typeof review === 'boolean', 'review', 'expected boolean')
  check(Number.isSafeInteger(limit) && limit >= 1 && limit <= 16, 'limit', 'expected 1–16')
  const result = settingsFor(index, query, limit)
  const term = query.trim()
  const hits = [...result.hits, ...result.expansion].map(({ id, title, type, aliases, canonical_facts, relation }) => ({
    id, kind: 'worldbook', name: title, type, status: 'canon', aliases: (aliases || []).slice(0, 8),
    excerpt: excerpt(canonical_facts, term, relation ? 420 : 1200), ...(relation ? { relation } : {})
  }))
  if (!review && hits.length < limit) {
    const outline = readNarrative('outline').data
    for (const node of outline?.nodes || []) {
      if (hits.length === limit) break
      const name = typeof node.title === 'string' ? node.title : ''
      const intent = typeof node.intent === 'string' ? node.intent : ''
      if (node.id === term || name.includes(term) || intent.includes(term)) {
        hits.push({ kind: 'outline', id: node.id, name, excerpt: excerpt(intent, term, 800) })
      }
    }
  }
  return hits
}

export function assistantDirection(query, read, { projectId, chapters, chapter, cursor }) {
  const direction = query('narrative.read', { kind: 'direction' }).data
  const ledger = query('narrative.read', { kind: 'ledger' }).data
  const book = { ...direction, id: projectId, worldbookId: projectId, chapters }
  const authorPreferences = authorPreferenceLines(query('author.readPreferences', { format: 'editor' }).text)
  const entries = ledger?.foreshadow.some(row => row.status === 'open')
    ? query('object.directory', {}).map(row => ({ type: row.type, name: row.title, keys: row.aliases })) : []
  const styleProfile = direction?.styleProfile
    ? renderStyleProfile(book, row => row.file ? assistantText(read(row.id).text) : '') : ''
  return formatProjectWritingContext(composeWritingContext({
    book, entries, ledger, authorPreferences, styleProfile,
    chapterId: chapter.chapterId, nearby: priorText(assistantText(chapter.text), cursor)
  }))
}
