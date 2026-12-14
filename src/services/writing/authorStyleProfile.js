import { getChapterMarkdown } from './writingDocumentSchema.js'
import { readStyleProfile, renderStyleProfile } from '../../../shared/authorStyleProfile.mjs'

export { readStyleProfile, STYLE_FIELDS, STYLE_LIMIT } from '../../../shared/authorStyleProfile.mjs'
export { isReferenceOnlyQuestion } from '../../../shared/projectWritingContext.mjs'

export function formatStyleProfile(book, strict = false) {
  return renderStyleProfile(book, getChapterMarkdown, strict)
}

export function draftStyleProfile(book) {
  const profile = readStyleProfile(book)
  const samples = (book.chapters || []).slice(0, 3).flatMap(chapter => {
    const body = getChapterMarkdown(chapter)
    return Array.from(body.matchAll(/[“「]?[^。！？\n]{5,100}[。！？][”」]?/gu), match => ({
      chapterId: chapter.id, offset: match.index, quote: match[0]
    }))
  })
  const narration = samples.filter(row => !/[“”「」]/u.test(row.quote))
  const dialogue = samples.find(row => /^[“「].*[”」]$/u.test(row.quote))
  const viewpoint = narration.find(row => /^[我他她]/u.test(row.quote.trim()))
  function suggest(key, example, value) {
    if (example) { profile[key] = value; profile.examples[key] = example }
  }
  if (narration.length) {
    const lengths = narration.map(row => row.quote.length).sort((a, b) => a - b)
    const median = lengths[Math.floor(lengths.length / 2)]
    suggest('rhythm', narration.find(row => row.quote.length === median), '所取叙述句的中位长度为 ' + median + ' 字符。')
  }
  suggest('viewpoint', viewpoint, viewpoint?.quote.trim().startsWith('我') ? '例句使用第一人称叙述。' : '例句使用第三人称叙述。')
  suggest('dialogue', dialogue, '对白以直接引语呈现。')
  return profile
}
