export const MAX_REVIEW_SOURCES = 4
export const MAX_REVIEW_FINDINGS = 32
export const REVIEW_JUDGEMENTS = ['issue', 'uncertain']

export function validReviewText(value, limit) {
  return typeof value === 'string' && value.length <= limit && Boolean(value.trim())
}

function startsInsideCodePoint(content, offset) {
  const code = content.charCodeAt(offset)
  return code >= 0xdc00 && code <= 0xdfff
}

export function verifyReviewSource(content, source) {
  const { offset: suppliedOffset, quote } = source || {}
  if (!validReviewText(quote, 600) || Object.keys(source).some(key => key !== 'quote' && key !== 'offset')) return null
  let offset = suppliedOffset
  if (offset === undefined) {
    offset = content.indexOf(quote)
    if (offset < 0 || content.indexOf(quote, offset + 1) !== -1) return null
  }
  if (!Number.isSafeInteger(offset) || offset < 0) return null
  if (!content.startsWith(quote, offset)
      || startsInsideCodePoint(content, offset)
      || startsInsideCodePoint(content, offset + quote.length)) return null
  return { offset, quote }
}

// A moved quote is a suggestion for the author, never a new binding.
export function locateReviewSource(file, source) {
  if (!file) return { state: 'missing' }
  if (source.sourceRevision === file.contentHash) {
    const valid = verifyReviewSource(file.text, { offset: source.offset, quote: source.quote })
    return valid ? { state: 'current', ...valid } : { state: 'invalid' }
  }
  const hit = verifyReviewSource(file.text, { quote: source.quote })
  if (hit) return { state: 'recheck', ...hit }
  return { state: file.text.includes(source.quote) ? 'ambiguous' : 'removed' }
}

function sourceWithLine(content, source) {
  const matched = verifyReviewSource(content, source)
  if (!matched) return null
  let line = 1
  for (let newline = content.indexOf('\n'); newline >= 0 && newline < matched.offset; newline = content.indexOf('\n', newline + 1)) {
    line += 1
  }
  return { ...matched, line }
}

export function verifyReviewFinding(content, input) {
  const { category, judgement, message, sourceRefs } = input || {}
  if (!validReviewText(category, 60) || !REVIEW_JUDGEMENTS.includes(judgement) || !validReviewText(message, 2000)
      || !Array.isArray(sourceRefs) || sourceRefs.length < 1 || sourceRefs.length > MAX_REVIEW_SOURCES
      || Object.keys(input).length !== 4) return null
  const sources = sourceRefs.map(source => sourceWithLine(content, source))
  if (sources.some(source => !source)) return null
  return { category: category.trim(), judgement, message: message.trim(), sourceRefs: sources }
}

export function buildVerifiedReview(content, findings) {
  if (!Array.isArray(findings) || findings.length > MAX_REVIEW_FINDINGS) {
    throw Object.assign(new Error(`核对意见须为数组，最多 ${MAX_REVIEW_FINDINGS} 条。`), { code: 'ERR_REVIEW_FINDINGS_INVALID' })
  }
  const verified = findings.map(finding => verifyReviewFinding(content, finding)).filter(Boolean)
  const discardedFindings = findings.length - verified.length
  if (discardedFindings && !verified.length) {
    throw Object.assign(new Error('没有意见通过原文核对。请精确引用原句；同一句在章内重复时请补充上下文或提供绝对偏移。'), { code: 'ERR_REVIEW_EVIDENCE_REQUIRED' })
  }
  const text = verified.length
    ? verified.map(finding => {
      const label = finding.judgement === 'uncertain' ? '无法判断' : '问题'
      const evidence = finding.sourceRefs.map(ref => `第 ${ref.line} 行：${ref.quote}`).join('\n')
      return `[${label} · ${finding.category}] ${finding.message}\n${evidence}`
    }).join('\n\n')
    : '本次未提交需要核对的意见。'
  return { text, findings: verified, discardedFindings }
}
