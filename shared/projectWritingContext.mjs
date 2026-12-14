import { isChapterLedgerEntry, isCovertCardEntry, isForeshadowLedgerEntry } from '@pinax/core/domain/settlementService'

export const WRITING_DIRECTION_LIMIT = 800
export const ASSISTANT_WRITING_CONTEXT_LIMIT = 2800
export const WRITING_CONTEXT_PRIORITY = '当轮明确要求优先，其次是当前创作重点、本书文风和长期意图，最后是跨书作者偏好。伏笔是规划线索。'

export function writingRuleDocuments(documents) {
  return documents.filter(row => /^documents\/rules\/[^/]+\.(md|txt|markdown)$/iu.test(row.id)).map(row => ({
    id: row.id, name: row.id.split('/').pop().replace(/\.[^.]+$/u, ''), contentHash: row.contentHash,
    kind: /^documents\/rules\/(文风|风格|style)/iu.test(row.id) ? 'style' : 'rule'
  }))
}

function text(value, limit = Infinity) {
  return typeof value === 'string' ? value.trim().slice(0, limit) : ''
}

function aliasesOf(entry) {
  const names = new Set([...(entry.aliases || []), ...(entry.keys || [])].map(value => text(value)))
  names.delete('')
  names.delete(text(entry.name || entry.title))
  return [...names]
}

export function writingWorldbookSettings(entries = []) {
  return entries.filter(row => row.enabled !== false && row.status !== 'draft' &&
    (!row.kernelStatus || row.kernelStatus === 'canon') &&
    !isChapterLedgerEntry(row) && !isForeshadowLedgerEntry(row) && !isCovertCardEntry(row))
    .map(row => ({ ...row, aliases: aliasesOf(row) }))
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

export function chapterKey(value) {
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

const chineseWords = new Intl.Segmenter('zh-Hans', { granularity: 'word' })
const shortChineseName = /^[\p{Script=Han}]{2,3}$/u
const namedEntityTypes = new Set(['character', 'location', 'item', 'organization', 'entity'])

function clueMatchPriority(clue, nearby, registeredNames, nearbyWords) {
  if (registeredNames.some(name => clue.includes(name))) return 2
  const phrases = clue.match(/[\p{L}\p{N}]+/gu) ?? []
  const matched = phrases.some((excerpt) => {
    if (excerpt.length < 4) return shortChineseName.test(excerpt) && nearbyWords.has(excerpt)
    return nearby.includes(excerpt.length <= 24 ? excerpt : excerpt.slice(0, 12))
  }) || Array.from(chineseWords.segment(clue))
    .some(({ segment, isWordLike }) => isWordLike && shortChineseName.test(segment) && nearbyWords.has(segment))
  return Number(matched)
}

export function composeWritingContext({ book, chapterId, entries = [], ledger, styleProfile = '', nearby = '', authorPreferences = [] }) {
  const projectId = String(book?.id || '')
  if (!projectId) return { direction: '', foreshadow: '', candidates: [], dependencyRevisions: {} }
  const { authorIntent, currentFocus } = normalizeWritingDirection(book)
  const direction = [
    currentFocus && `【当前创作重点】\n${currentFocus}`,
    authorIntent && `【作者长期意图】\n${authorIntent}`
  ].filter(Boolean).join('\n\n')
  const history = Array.isArray(book.chapters) ? book.chapters : []
  const target = history.findIndex((chapter) => String(chapter.id) === String(chapterId || ''))
  const clues = ledger?.foreshadow || []
  const previous = history[target - 1]
  const card = previous && ledger?.chapterCards?.find(row => row.chapterId === previous.id)
  const handoff = card?.handoff
  const handoffChanged = card?.handoffRevision && (previous.kernelSourceHash || previous.contentHash) !== card.handoffRevision
  const tasks = handoff?.length ? [handoffChanged ? '【上章交接 · 上章已修改，以下计划待复核】' : '【上章交接 · 下一章计划，尚未发生】', ...handoff.map(item => '- ' + text(item, 100))].join('\n') : ''
  const registeredNames = clues.length ? [...new Set(writingWorldbookSettings(entries)
    .filter(entry => namedEntityTypes.has(entry.type))
    .flatMap(entry => [text(entry.name), ...entry.aliases])
    .filter(name => shortChineseName.test(name)))].sort() : []
  const nearbyWords = new Set()
  const nearbyNames = registeredNames.filter(name => nearby.includes(name))
  if (clues.length) {
    for (const { segment, isWordLike } of chineseWords.segment(nearby)) {
      if (isWordLike && shortChineseName.test(segment)) nearbyWords.add(segment)
    }
  }
  const chapterIds = new Map()
  const chapterTitles = new Map()
  if (clues.length && target >= 0) {
    for (const [index, chapter] of history.entries()) {
      chapterIds.set(String(chapter.id), index)
      const key = chapterKey(chapter.title)
      if (key) chapterTitles.set(key, chapterTitles.has(key) ? null : index)
    }
  }
  const position = value => chapterIds.get(text(value)) ?? chapterTitles.get(chapterKey(value)) ?? -1
  const relevant = target < 0 ? [] : clues
    .filter((row) => row.status === 'open' && row.content)
    .flatMap((row) => {
      const planted = row.planted ? chapterIds.get(row.planted.chapterId) : position(row.plantedAt)
      if (planted === undefined || planted > target) return []
      if (planted < 0 && /^chapter-\d+$/u.test(chapterKey(row.plantedAt))) return []
      const due = row.due ? chapterIds.get(row.due.chapterId) : position(row.dueBy)
      const matched = clueMatchPriority(row.content, nearby, nearbyNames, nearbyWords)
      if (due !== target && planted !== target && !matched) return []
      return [{ row, dueBy: history[due]?.title ?? row.dueBy, score: Number(due === target) * 8 + matched * 2 + Number(planted === target) }]
    })
    .sort((left, right) => right.score - left.score)
    .slice(0, 3)
  const foreshadow = relevant.length ? [
    '【本章相关的未回收伏笔】以下是作者的规划线索，按当前情节决定是否推进。',
    ...relevant.map(({ row, dueBy }) => `- ${text(row.content, 180)}${dueBy ? `（预计回收 ${text(dueBy, 50)}）` : ''}`)
  ].join('\n') : ''

  const plan = [foreshadow, tasks].filter(Boolean).join('\n\n')
  const directionRef = `author-note:project:${projectId}`
  const ledgerRef = `author-note:foreshadow:${projectId}`
  const dependencyRevisions = {
    [directionRef]: revision(JSON.stringify([direction, book.styleProfile, authorPreferences])),
    ['author-note:previous-chapter:' + projectId]: target > 0
      ? revision(JSON.stringify([history[target - 1].id, history[target - 1].title, history[target - 1].content])) : 'none',
    [ledgerRef]: revision(JSON.stringify([String(book.worldbookId || ''), clues, handoff, handoffChanged, ledger ? history.map(chapter => [chapter.id, chapter.title]) : [], registeredNames]))
  }
  const candidate = (ref, content, label, status, attentionPriority) => ({
    id: ref, projectId, kind: 'author-note', sourceAuthority: 'author-explicit',
    narrativeStatus: status, temporalRelation: 'atemporal', scope: 'project', label,
    reason: label, primarySourceRef: ref, sourceRefs: [ref], revision: dependencyRevisions[ref],
    dependencyRevisions: { [ref]: dependencyRevisions[ref] }, representations: { full: content }, attentionPriority
  })
  const candidates = [
    ...(direction ? [candidate(directionRef, direction, '作品创作方向', 'constraint', 100)] : []),
    ...(plan ? [candidate(ledgerRef, plan, '本章伏笔与上章交接', 'intent', 97)] : [])
  ]
  return { direction, authorIntent, currentFocus, authorPreferences, foreshadow, handoff: tasks, candidates, dependencyRevisions, styleProfile }
}

export function formatProjectWritingContext(context, { referenceOnly = false } = {}) {
  if (!context || referenceOnly) return ''
  const block = (label, body, limit) => body && `【${label}】\n${body.slice(0, limit)}`
  const preferences = (context.authorPreferences || []).map(row => '- ' + row).join('\n')
  const blocks = [
    block('作者长期偏好（跨书）', preferences, 290),
    block('当前创作重点', context.currentFocus, 400),
    block('作者长期意图', context.authorIntent, 370),
    block('本书文风与禁忌', context.styleProfile, 655),
    text(context.foreshadow, 540),
    text(context.handoff, 360)
  ].filter(Boolean)
  return blocks.length ? [WRITING_CONTEXT_PRIORITY, ...blocks].join('\n\n').slice(0, ASSISTANT_WRITING_CONTEXT_LIMIT) : ''
}

export function isReferenceOnlyQuestion(question = '') {
  const request = question.trim().replace(/^(?:请|麻烦)?(?:你)?(?:帮我|给我)?\s*/u, '')
  // History and continuity questions must not receive unpublished plans.
  // Keep the direction for a mixed request such as “查完前文再续写”。
  if (/(?:不看|忽略|不参考|别用|不要参考|排除)(?:后续|本书|创作)?(?:大纲|计划|伏笔|规划)/u.test(request)) return true
  if (/伏笔|交接|创作重点|作者意图|文风|大纲|规划|下一章(?:怎么|计划)/u.test(request)) return false
  if (/^(?:只|仅)(?:查|核对|搜|找|看)/u.test(request)) return true
  if (/写法|写成|改写|修改|改成|改为|改一|点评|构思|创作|润色|重写|续写|接着写|往下写|推演|假如|如果/u.test(request)) return false
  return /^(?:查|检索|搜索|列出|找|核对|核实|翻[看查]|回顾)/u.test(request) ||
    /原文|出处|原句|已经发生|发生了什么|哪一?章|哪一?段|谁说|当时|前[几一两\d]*章|前文|上文/u.test(request) ||
    /知不知道|是否(?:已经)?(?:知道|在场|知情)|(?:知道|听说|见过|知情|在场)[了过]?吗|有没有(?:提到|提过|见过|听说)|谁告诉|(?:何时|什么时候|怎么|从哪).{0,10}(?:知道|得知|听说|获知|出现|出场)/u.test(request)
}

export function priorText(markdown, cursor) {
  const source = String(markdown || '')
  const position = Number.isFinite(cursor) ? Math.max(0, Math.min(cursor, source.length)) : source.length
  return source.slice(Math.max(0, position - 900), position + 200)
}

export function authorPreferenceLines(raw) {
  const lines = (raw || '').split(/\r?\n/u).map(line => line.replace(/^\s*[-*]\s+/u, '').trim()).filter(Boolean)
  return [...new Set(lines)].slice(0, 5)
}
