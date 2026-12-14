import { verifyReviewSource } from '../../../shared/reviewEvidenceValidator.mjs'
import { assistantText } from './assistant.mjs'
import { check, record } from './contracts.mjs'

const digits = '零一二三四五六七八九'
// Keep unsupported magnitudes in the same token. A suffix such as 五分钟
// must never turn 一百零五分钟 into five minutes.
const number = '[0-9０-９零〇一二两三四五六七八九十百千万]+'
const clock = new RegExp('(' + number + ')(?:[:：]([0-9０-９]{2})|[点时](?:钟|整|(半|一刻|三刻)|(' + number + ')分?)?)', 'gu')
const duration = new RegExp('(?:(' + number + ')个?(半)?小时(?:零?(' + number + ')分(?:钟)?)?|半个?小时|(' + number + ')分钟|([一二三两])刻钟)', 'gu')

function count(literal) {
  const value = literal.normalize('NFKC').replaceAll('两', '二').replaceAll('〇', '零')
  if (/^[0-9]{1,4}$/u.test(value)) return Number(value)
  if (digits.includes(value) && value.length === 1) return digits.indexOf(value)
  if (value.length === 2 && value[0] === '零' && digits.includes(value[1])) return digits.indexOf(value[1])
  const tens = /^([一二三四五六七八九]?)十([一二三四五六七八九]?)$/u.exec(value)
  if (!tens) return NaN
  return 10 * (tens[1] ? digits.indexOf(tens[1]) : 1) + digits.indexOf(tens[2])
}

function parseClock(match, prefix) {
  const [, hours, digital, fraction, minutes] = match
  let h = count(hours)
  const m = fraction ? { 半: 30, 一刻: 15, 三刻: 45 }[fraction] : count(digital || minutes || '0')
  // A new day resets the period. Within one day, “下午四点出门，五点开船”
  // shares the afternoon, but “晚上十一点出发，次日一点到港” does not.
  const day = [...prefix.matchAll(/今天|今日|今早|今晚|次日|翌日|第二天|隔天|明天|明早|明晚/gu)].at(-1)
  const tomorrow = Boolean(day && !day[0].startsWith('今'))
  const local = day ? prefix.slice(day.index) : prefix
  const period = local.match(/凌晨|早晨|上午|清晨|早上|今早|明早|正午|中午|下午|傍晚|晚上|今晚|明晚|夜里|午夜/gu)?.at(-1)
  if (!(h < 24 && m < 60)) return
  if (period && h === 0 && !/凌晨|午夜/u.test(period)) return
  if (/凌晨|午夜/u.test(period) && h === 12) h = 0
  if (/下午|傍晚|晚上|今晚|明晚|夜里/u.test(period) && h < 12) h += 12
  if (/正午|中午/u.test(period) && h >= 1 && h <= 2) h += 12
  if ((/凌晨|上午|清晨|早晨|早上|今早|明早/u.test(period) && h > 12) || (/晚上|今晚|明晚|夜里/u.test(period) && h === 12)) return
  const undated = prefix.replace(/第二天/gu, '')
  if (/昨天|昨日|昨晚|前天|后天|上周|下周|星期|周[一二三四五六日天]|[0-9０-９一二三四五六七八九十][年月日号天]/u.test(undated)) return
  return { minutes: h * 60 + m, tomorrow }
}

function parseDuration([value, hours, half, minutes, simple, quarter], context) {
  let total
  if (hours) total = count(hours) * 60 + (half ? 30 : 0) + count(minutes || '0')
  else if (value.startsWith('半')) total = 30
  else total = quarter ? count(quarter) * 15 : count(simple)
  if (!Number.isSafeInteger(total) || total < 1) return
  const minimum = /至少|最少|最快|不低于|不得少于|不少于|最短/u.test(context)
  const maximum = /至多|最多|最迟|不超过|不多于|最长/u.test(context)
  if (minimum && maximum) return
  return { minutes: total, bound: minimum ? 'minimum' : maximum ? 'maximum' : 'exact' }
}

// Parse the surrounding clause, then require the cited span to cover the
// whole quantity. Quoting "五分钟" inside "三十五分钟" cannot change the cost.
function extract(text, { offset, quote }, elapsed) {
  const end = offset + quote.length
  const left = text.slice(Math.max(0, offset - 60), offset).split(/[。！？；\n]/u).at(-1)
  const right = text.slice(end, end + 60).split(/[。！？；\n]/u)[0]
  const context = left + quote + right
  const hits = [...context.matchAll(elapsed ? duration : clock)].filter(m =>
    m.index < left.length + quote.length && m.index + m[0].length > left.length)
  if (hits.length !== 1) return
  const [match] = hits
  const finish = match.index + match[0].length
  if (match.index < left.length || finish > left.length + quote.length) return
  const prefix = context.slice(0, match.index).split(/[。！？；\n]/u).at(-1)
  const before = prefix.split(/[，,]/u).at(-1)
  const after = context.slice(finish).split(/[，,。！？；\n]/u)[0]
  const clause = before + match[0] + after
  if (/约莫|大约|大概|差不多|左右|不到|不是|也许|可能|估计|将近|几乎|似乎/u.test(clause)
      || /(?:近|约|差|逾|多|[.．:：—~～\-点])\s*$/u.test(before)
      || (!elapsed && /快\s*$/u.test(before))
      || /^\s*(?:多|半|许|过|前后|左右|上下|[.．:：—~～-][0-9０-９]|[零一二三四五六七八九十\d０-９]+[分秒])/u.test(after)) return
  if (elapsed && (/[0-9０-９一二三四五六七八九十]\s*(?:到|至)/u.test(clause)
      || /分钟|小时|刻钟|[0-9０-９一二两三四五六七八九十半][天日周]|整天|秒/u.test(before + after))) return
  if (!elapsed && (/^(?:一点|一时)$/u.test(match[0]) && /^(?:儿|点|间|之间|光|时|也|都)/u.test(after))) return
  return elapsed ? parseDuration(match, clause) : parseClock(match, prefix)
}

function timeOfDay(value) {
  const day = Math.floor(value / 1440)
  const minute = value - day * 1440
  const label = day === 0 ? '' : day === 1 ? '次日 ' : day === -1 ? '前一日 ' : (day > 0 ? '+' : '') + day + ' 天 '
  return label + [Math.floor(minute / 60), minute % 60].map(n => String(n).padStart(2, '0')).join(':')
}

export function checkStoryTime(input, readChapter) {
  check(record(input) && Object.keys(input).every(key => ['departure', 'deadline', 'duration'].includes(key)), 'time', '仅接受出发、截止和耗时的原文依据。')
  const sources = []
  const files = new Map()
  function read(role) {
    const ref = input[role]
    check(record(ref) && Object.keys(ref).every(k => ['chapterId', 'quote', 'offset'].includes(k)) && typeof ref.chapterId === 'string', role, '需要章节和原句。')
    if (!files.has(ref.chapterId)) {
      const file = readChapter(ref.chapterId)
      files.set(ref.chapterId, { text: assistantText(file.text), revision: file.contentHash })
    }
    const file = files.get(ref.chapterId)
    const hit = verifyReviewSource(file.text, { quote: ref.quote, offset: ref.offset })
    check(hit, role, '请逐字引用，原句重复时附上位置。', 'ERR_REVIEW_EVIDENCE_REQUIRED')
    const quantity = extract(file.text, hit, role === 'duration')
    // A true substring can be a false quantity (五分钟 inside 三十五分钟).
    // Only show evidence that actually contributed to the calculation.
    if (quantity) sources.push({ role, chapterId: ref.chapterId, sourceRevision: file.revision, ...hit })
    return quantity
  }
  const departure = read('departure')
  const deadline = read('deadline')
  const required = Object.hasOwn(input, 'duration') ? read('duration') : null
  const insufficient = reason => ({ status: 'insufficient', reason, sources })
  if (!departure || !deadline) return insufficient('需要明确到分钟的时刻，每条引文只含一个时刻。')
  if (departure.tomorrow && !deadline.tomorrow) return insufficient('出发在次日，截止日期不明。')
  const nextDay = deadline.tomorrow && !departure.tomorrow
  const due = deadline.minutes + (nextDay ? 1440 : 0)
  const available = due - departure.minutes
  if (available < 0) return insufficient('截止早于出发，缺少跨日依据。')
  const interval = { basis: nextDay ? 'next_day' : 'same_day', departure: timeOfDay(departure.minutes), deadline: timeOfDay(due), availableMinutes: available }
  if (!required) return { ...interval, ...insufficient('缺少明确的耗时依据。') }
  const slack = available - required.minutes
  const result = { ...interval, bound: required.bound, requiredMinutes: required.minutes, sources }
  if (required.bound === 'maximum' && slack < 0) return { ...result, ...insufficient('只有耗时上限，无法判定一定迟到。') }
  const status = slack < 0 ? 'late' : required.bound === 'minimum' ? 'possible' : 'fits'
  return { ...result, status, slackMinutes: slack, latestDeparture: timeOfDay(due - required.minutes) }
}
