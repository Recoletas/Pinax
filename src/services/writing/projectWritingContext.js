import { isForeshadowLedgerEntry, parseForeshadowLedger } from '../worldbook/settlementService.js'

export const WRITING_DIRECTION_LIMIT = 800

function text(value, limit = Infinity) {
  return typeof value === 'string' ? value.trim().slice(0, limit) : ''
}

export function normalizeWritingDirection(book) {
  return {
    authorIntent: text(book?.authorIntent, WRITING_DIRECTION_LIMIT),
    currentFocus: text(book?.currentFocus, WRITING_DIRECTION_LIMIT)
  }
}

function revision(value) {
  let hash = 2166136261
  for (let index = 0; index < value.length; index++) {
    hash = Math.imul(hash ^ value.charCodeAt(index), 16777619)
  }
  return `writing-${(hash >>> 0).toString(36)}-${value.length}`
}

function chapterKey(value) {
  const label = text(value).normalize('NFKC').replace(/\s+/gu, '')
  const number = label.match(/^第([0-9零〇一二三四五六七八九十百千两]+)[章回节]/u)?.[1]
  if (!number) return label
  if (/^\d+$/u.test(number)) return `chapter-${Number(number)}`
  const digits = '零一二三四五六七八九'
  const units = { 十: 10, 百: 100, 千: 1000 }
  let total = 0
  let digit = 0
  for (const char of number) {
    if (units[char]) {
      total += (digit || 1) * units[char]
      digit = 0
    } else {
      digit = char === '两' ? 2 : char === '〇' ? 0 : digits.indexOf(char)
    }
  }
  return `chapter-${total + digit}`
}

function clueMatches(clue, nearby) {
  const excerpts = clue.match(/[\p{L}\p{N}]{4,}/gu) || []
  return excerpts.some((excerpt) => excerpt.length <= 24
    ? nearby.includes(excerpt)
    : nearby.includes(excerpt.slice(0, 12)))
}

export function buildProjectWritingContext({ book, worldbook, chapterId, nearby = '' } = {}) {
  const projectId = String(book?.id || '')
  if (!projectId) return { direction: '', foreshadow: '', candidates: [], dependencyRevisions: {} }
  const { authorIntent, currentFocus } = normalizeWritingDirection(book)
  const direction = [
    authorIntent && `【作者长期意图】\n${authorIntent}`,
    currentFocus && `【当前创作重点】\n${currentFocus}`
  ].filter(Boolean).join('\n\n')
  const history = Array.isArray(book.chapters) ? book.chapters : []
  const target = history.findIndex((chapter) => String(chapter.id) === String(chapterId || ''))
  const ledger = book.worldbookId && String(worldbook?.id || '') === String(book.worldbookId)
    ? worldbook.entries?.find(entry => entry.enabled !== false && isForeshadowLedgerEntry(entry))
    : null
  const chapterIds = new Map()
  const chapterTitles = new Map()
  if (ledger && target >= 0) {
    for (const [index, chapter] of history.entries()) {
      chapterIds.set(String(chapter.id), index)
      const key = chapterKey(chapter.title)
      if (key) chapterTitles.set(key, chapterTitles.has(key) ? null : index)
    }
  }
  const position = value => chapterIds.get(text(value)) ?? chapterTitles.get(chapterKey(value)) ?? -1
  const relevant = target < 0 || !ledger ? [] : parseForeshadowLedger(ledger.content)
    .filter((row) => row.status === 'open' && row.content)
    .flatMap((row) => {
      const planted = position(row.plantedAt)
      if (planted > target) return []
      const due = position(row.dueBy)
      const matched = clueMatches(row.content, nearby)
      if (due !== target && planted !== target && !matched) return []
      return [{ row, score: Number(due === target) * 4 + Number(matched) * 2 + Number(planted === target) }]
    })
    .sort((left, right) => right.score - left.score)
    .slice(0, 3)
  const foreshadow = relevant.length ? [
    '【本章相关的未回收伏笔】以下是作者的规划线索，按当前情节决定是否推进。',
    ...relevant.map(({ row }) => `- ${text(row.content, 180)}${row.dueBy ? `（预计回收 ${text(row.dueBy, 50)}）` : ''}`)
  ].join('\n') : ''

  const directionRef = `author-note:project:${projectId}`
  const ledgerRef = `author-note:foreshadow:${projectId}`
  const dependencyRevisions = {
    [directionRef]: revision(direction),
    [ledgerRef]: revision(JSON.stringify([String(book.worldbookId || ''), ledger?.id, ledger?.content, ledger ? history.map(chapter => [chapter.id, chapter.title]) : []]))
  }
  const candidate = (ref, content, label, status, attentionPriority) => ({
    id: ref, projectId, kind: 'author-note', sourceAuthority: 'author-explicit',
    narrativeStatus: status, temporalRelation: 'atemporal', scope: 'project', label,
    reason: label, primarySourceRef: ref, sourceRefs: [ref], revision: dependencyRevisions[ref],
    dependencyRevisions: { [ref]: dependencyRevisions[ref] }, representations: { full: content }, attentionPriority
  })
  const candidates = [
    ...(direction ? [candidate(directionRef, direction, '作品创作方向', 'constraint', 100)] : []),
    ...(foreshadow ? [candidate(ledgerRef, foreshadow, '当前章节相关伏笔', 'intent', 97)] : [])
  ]
  return { direction, foreshadow, candidates, dependencyRevisions }
}

export function formatProjectWritingContext(context) {
  return [context?.direction, context?.foreshadow].filter(Boolean).join('\n\n')
}
