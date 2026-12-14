import { verifyReviewSource } from './reviewEvidenceValidator.mjs'

export const STYLE_FIELDS = Object.freeze({ rhythm: '句长与节奏', viewpoint: '叙事视角', dialogue: '对白风格' })
export const STYLE_LIMIT = 1200

export function readStyleProfile(book) {
  const raw = book?.styleProfile || {}
  return {
    ...Object.fromEntries(Object.keys(STYLE_FIELDS).map(key => [key, String(raw[key] || '').trim()])),
    forbiddenWords: [...new Set((Array.isArray(raw.forbiddenWords) ? raw.forbiddenWords : []).map(word => String(word).trim()).filter(Boolean))],
    examples: Object.fromEntries(Object.entries(raw.examples || {}).filter(([key]) => Object.hasOwn(STYLE_FIELDS, key)))
  }
}

function exampleText(example, chapters, read) {
  const chapter = chapters.find(ch => ch.id === example?.chapterId)
  if (!chapter) return ''
  return verifyReviewSource(read(chapter), { offset: example.offset, quote: example.quote })?.quote || ''
}

export function renderStyleProfile(book, read, strict = false) {
  const profile = readStyleProfile(book)
  const rows = profile.forbiddenWords.length ? ['禁用词：' + (strict ? profile.forbiddenWords.join('、') : profile.forbiddenWords.join('、').slice(0, 300))] : []
  for (const [key, label] of Object.entries(STYLE_FIELDS)) {
    if (!profile[key]) continue
    const example = profile.examples[key]
    const quote = exampleText(example, book.chapters || [], read)
    if (!quote && strict) throw new Error(label + '需要可核对的本书例句。')
    rows.push(label + '：' + (strict ? profile[key] : profile[key].slice(0, 225)) + (quote ? '　例：' + (strict ? quote : quote.slice(0, 80)) : ''))
  }
  const formatted = rows.join('\n')
  if (strict && formatted.length > STYLE_LIMIT) throw new Error('文风档案与例句合计最多 1,200 字符。')
  return formatted.slice(0, STYLE_LIMIT)
}
