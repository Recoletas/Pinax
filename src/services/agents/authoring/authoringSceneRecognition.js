// Suggestions stay separate from the saved scene and its prompt projection.
import { writingWorldbookEntryTerms } from '../../writing/writingWorldbookMentions.js'

const PLACE_ENDING = /(?:街|巷|城|镇|村|区|井|学校|学院|书屋|书店|工厂|测量室|实验室|教堂|银行|码头|车站|广场|庄园|旅馆|酒馆|图书馆)$/u
const LOCAL_PLACES = /书房|客厅|会客室|餐厅|厨房|大厅|门厅|地下室|阁楼|后院|教室|工坊|工厂|走廊|病房|仓库|车厢|码头|广场|走道|书屋|旅馆|酒馆/gu
const INSTITUTION_PLACE = /(?:学校|学院|医院|工厂|图书馆|银行)$/u
const CHARACTER_TITLE = /(?:先生|女士|夫人|小姐|教授|医生|队长|少爷|太太)$/u
const ARRIVAL = /(?:走进|走入|踏进|踏入|钻进|迈进|进了|推门进了|跨进|来到|到了|抵达|回到|赶到|走到|停在|站在|坐在|就在|留在|住在|正待在|待在|仍在|正在|在)(?:了|那间|这间|那座|这座|那家|这家|一间|一座|一处)?$/u
const REMOTE = /(?:想起|想象|记得|提到|听说|据说|听闻|谈到|想到|忆起|谈及|回忆|梦见|是说|去过|曾经|以前|从前|准备|打算|将要|要去|前往|朝着|望向|遥望|路过|离开|走出|从那里|并不在|不在|尚未|还没|没有)/u
const DESTINATION = /^(?:的方向|那边|而去|去看看|去了没有|附近有没有|的时候)/u
const PARTICIPANT_ACTION = /^(?:忽然|突然|立刻|正|仍|已经|也|便|就|又|才|先|只|却){0,3}(?:在|说|问|答|喊|叫|笑|点头|摇头|转身|起身|坐|站|走|跑|取|拿|递|推|拉|敲|停|打开|关上|看|望|盯|拍|松开|应声|让|把|将|抬|伸手|低头)/u
const SEES_PARTICIPANT = /(?:看见|瞧见|望见|听见|跟着|对着|望着|扶着|按住)$/u
const TIME_TERMS = /[一二三四五六七八九十冬腊正0-9]{1,2}月[一二三四五六七八九十廿初0-9]{1,3}[日号](?:凌晨|清晨|黎明|早晨|上午|正午|中午|午后|下午|傍晚|黄昏|深夜|午夜|半夜)?|凌晨|清晨|黎明|拂晓|一大早|一早|早晨|上午|正午|中午|午后|下午|傍晚|黄昏|日落时|入夜|深夜|午夜|半夜|天黑后|平安夜|圣诞夜/gu

function list(value) { return Array.isArray(value) ? value : [] }
function plain(value) { return String(value ?? '').trim() }
function pattern(text) { return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') }

function evidence(source, start, end) {
  const before = source.slice(Math.max(0, start - 42), start)
  const after = source.slice(end, end + 12)
  const clause = before.split(/[。！？；：，、\n]/u).at(-1)
  const inDialogue = (before.lastIndexOf('“') > before.lastIndexOf('”')) || (before.lastIndexOf('「') > before.lastIndexOf('」'))
  const negative = inDialogue || REMOTE.test(clause) || DESTINATION.test(after) || /从$/u.test(clause)
  const located = !negative && (ARRIVAL.test(clause) || /^(?:内|里)(?!面?的事|程|行|钱|外|应)/u.test(after))
  const participating = !negative && (PARTICIPANT_ACTION.test(after) || SEES_PARTICIPANT.test(clause))
  return { negative, located, participating,
    excerpt: source.slice(Math.max(0, start - 24), Math.min(source.length, end + 24)) }
}

function timeHint(blocks) {
  for (const [distance, block] of list(blocks).slice(0, 7).entries()) {
    const source = String(block?.text || '')
    for (const match of source.matchAll(TIME_TERMS)) {
      const start = match.index
      const end = start + match[0].length
      const before = source.slice(Math.max(0, start - 12), start)
      const after = source.slice(end, end + 8)
      if (/(?:昨天|昨夜|明天|明日|前一日|前天|等到|直到|熬到|约在)$/u.test(before)
        || /^(?:之前|以前|以后|之后|的事|来临前|才去|再去)/u.test(after)) continue
      const clue = evidence(source, start, end)
      if (!clue.negative) return { name: match[0], excerpt: clue.excerpt, distance }
    }
  }
  return null
}

function placeVariants(term) {
  const ending = term.match(PLACE_ENDING)
  if (!ending || ending.index < 2) return []
  const root = term.slice(0, ending.index)
  return root.endsWith('的') ? [root.slice(0, -1) + ending[0]] : [root + '的' + ending[0]]
}

function locationHint(ranked) {
  const [first, second] = ranked.filter(item => item.kind === 'location' && item.located)
  if (!first || (second && second.score >= first.score - 6 && second.distance === first.distance)) return null
  return first
}

export function recognizeAuthoringSceneMentions({ blocks = [], worldbook = null, projection = null,
  includePresent = false, includeTextClues = false, includeRelated = false } = {}) {
  const institution = entry => includeTextClues && entry.type === 'organization' && INSTITUTION_PLACE.test(plain(entry.name))
  const entries = list(worldbook?.entries).filter(entry => entry?.id && (includeRelated || ['character', 'location'].includes(entry.type) || institution(entry)))
  const vocabulary = new Map()
  function add(term, entry, variant = false) {
    const key = term.toLocaleLowerCase()
    const owners = vocabulary.get(key) || new Map()
    const id = String(entry.id)
    const existing = owners.get(id)
    if (!existing || !variant) owners.set(id, { entry, variant })
    vocabulary.set(key, owners)
  }
  for (const entry of entries) for (const term of writingWorldbookEntryTerms(entry)) {
    add(term, entry)
    if (entry.type === 'location' || institution(entry)) {
      for (const variant of placeVariants(term)) add(variant, entry, true)
    }
    if (entry.type === 'character') {
      const name = term.replace(CHARACTER_TITLE, '')
      if (name !== term && name.length >= 2) add(name, entry, true)
    }
    if (includeRelated && entry.type === 'item' && /^纯(?:银|金|铜).{2,}$/u.test(term)) add(term.slice(1), entry, true)
  }
  const terms = [...vocabulary].sort(([left], [right]) => right.length - left.length)
    .map(([term, owners]) => ({ regex: new RegExp(pattern(term), 'giu'), owners }))
  const present = new Set(list(projection?.presentCharacters).map(person => String(person.id)))
  if (projection?.viewpointCharacter?.id) present.add(String(projection.viewpointCharacter.id))
  const best = new Map()
  const addMatch = (candidate, start, end, source, distance) => {
    const clue = evidence(source, start, end)
    if (clue.negative && (!includeRelated || !candidate.id)) return
    const score = (clue.located && candidate.kind === 'location' ? 100 : 0)
      + (clue.participating && candidate.kind === 'character' ? 18 : 0) + 32 - distance * 12
      + Math.min(10, end - start) - (candidate.variant ? 2 : 0) - (candidate.id ? 0 : 15) - (clue.negative ? 12 : 0)
    const record = { ...candidate, ...clue, score, distance }
    const key = candidate.id || 'text:' + candidate.name
    if (!best.has(key) || best.get(key).score < score) best.set(key, record)
  }
  list(blocks).forEach((block, distance) => {
    const source = String(block?.text || '')
    const occupied = []
    for (const { regex, owners } of terms) {
      for (const match of source.matchAll(regex)) {
        const start = match.index
        const end = start + match[0].length
        if (occupied.some(range => start < range.end && end > range.start)) continue
        occupied.push({ start, end })
        if (owners.size !== 1) continue
        const { entry, variant } = owners.values().next().value
        const id = String(entry.id)
        if (institution(entry)) {
          addMatch({ id: '', relatedEntryId: id, kind: 'location', name: plain(entry.name), variant }, start, end, source, distance)
        }
        if (!includePresent && (entry.type === 'character' ? present.has(id) : String(projection?.location?.id || '') === id)) continue
        addMatch({ id, kind: entry.type, name: plain(entry.name) || match[0], variant,
          sourceRef: `worldbook-entry:${id}` }, start, end, source, distance)
      }
    }
    if (!includeTextClues) return
    for (const match of source.matchAll(LOCAL_PLACES)) {
      const start = match.index
      const end = start + match[0].length
      if (occupied.some(range => start < range.end && end > range.start)) continue
      if (!evidence(source, start, end).located) continue
      addMatch({ id: '', kind: 'location', name: match[0] }, start, end, source, distance)
    }
  })
  return [...best.values()].sort((left, right) => right.score - left.score).slice(0, includeRelated ? 48 : 12)
}

export function deriveAuthoringSceneClues(position, worldbook, projection) {
  const empty = { location: null, time: position?.unitId && !projection?.time ? timeHint(position.sceneBlocks) : null, people: [], related: [] }
  if (!position?.unitId || projection?.anchorStatus === 'worldbook-mismatch') return empty
  if (projection?.worldbookId && projection.worldbookId !== worldbook?.id) return empty
  const candidates = recognizeAuthoringSceneMentions({
    blocks: position.sceneBlocks, worldbook, projection, includePresent: true, includeTextClues: true, includeRelated: true
  })
  const hint = locationHint(candidates)
  const location = hint && projection?.location?.id !== hint.id && projection?.location?.name !== hint.name
    && !(projection?.anchorStatus === 'explicit' && projection.location) ? hint : null
  const confirmed = new Set([projection?.location?.id, projection?.viewpointCharacter?.id,
    ...list(projection?.presentCharacters).map(character => character.id)].filter(Boolean).map(String))
  const related = candidates.filter(candidate => candidate.id && candidate.id !== location?.id && candidate.id !== location?.relatedEntryId
    && candidate.distance <= (candidate.kind === 'location' ? 6 : 4) && !confirmed.has(candidate.id))
  const people = related.filter(candidate => candidate.kind === 'character' && candidate.participating && candidate.distance <= 3).slice(0, 3)
  return { location, time: empty.time, people, related }
}
