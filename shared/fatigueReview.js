import { verifyReviewSource } from './reviewEvidenceValidator.mjs'

const phrases = ['不由自主', '不禁', '下意识地', '与此同时', '不知为何', '莫名地', '微微一怔', '深吸了一口气']

export function fatigueVocabulary(previous = [], forbidden = []) {
  const banned = new Set(forbidden.filter(word => typeof word === 'string' && word.trim()).map(word => word.trim()))
  return [...new Set([...phrases, ...banned])].map(word => ({
    word, forbidden: banned.has(word),
    previousCount: previous.slice(-3).reduce((count, chapter) => count + chapter.split(word).length - 1, 0)
  }))
}

export function scanFatigue(blocks, vocabulary, limit) {
  const hits = []
  function add(block, offset, quote, reason) {
    if (!verifyReviewSource(block.text, { offset, quote })) return
    hits.push({ block, offset, quote, reason })
  }
  let lastOpening = '', consecutive = 0
  for (const block of blocks) {
    const opening = /^\s*[“「]?([\p{Script=Han}]{3})/u.exec(block.text)
    consecutive = opening && opening[1] === lastOpening ? consecutive + 1 : 1
    lastOpening = opening?.[1] || ''
    if (consecutive >= 3) add(block, opening[0].indexOf(lastOpening), lastOpening, '连续三段以相同的字词起句。')
    if (hits.length >= limit) return hits
  }
  for (const { word, forbidden, previousCount } of vocabulary) {
    const occurrences = []
    let count = previousCount
    for (const block of blocks) {
      let from = 0
      while (from < block.text.length && (count < 3 || occurrences.length < limit)) {
        const offset = block.text.indexOf(word, from)
        if (offset < 0) break
        count++
        if (occurrences.length < limit) occurrences.push({ block, offset })
        from = offset + word.length
      }
    }
    if (!forbidden && count < 3) continue
    for (const { block, offset } of occurrences) {
      add(block, offset, word, forbidden ? '命中本书禁用词。' : '这一措辞在当前范围和近期章节中反复出现。')
      if (hits.length >= limit) return hits
    }
  }
  return hits
}
