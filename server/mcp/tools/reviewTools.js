import { readChapterSnapshot, resolveProject } from '../localProjects.js'
import { saveReview } from '../../../shared/chapterReviewFiles.mjs'

const MAX_FINDINGS = 32
const MAX_SOURCES = 4
const JUDGEMENTS = ['issue', 'uncertain']
const sourceRefSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['quote'],
  properties: {
    offset: { type: 'integer', minimum: 0, description: '原句在全章重复时必填。章节完整正文中的绝对 UTF-16 偏移，等于该页返回的 offset 加页内位置。也可延长引用至全章唯一。' },
    quote: { type: 'string', minLength: 1, maxLength: 600, description: '该位置逐字一致的原句。' }
  }
}
const findingSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['category', 'judgement', 'message', 'sourceRefs'],
  properties: {
    category: { type: 'string', minLength: 1, maxLength: 60 },
    judgement: { type: 'string', enum: JUDGEMENTS },
    message: { type: 'string', minLength: 1, maxLength: 2000 },
    sourceRefs: { type: 'array', minItems: 1, maxItems: MAX_SOURCES, items: sourceRefSchema }
  }
}

function fail(code, message) {
  throw Object.assign(new Error(message), { code })
}

function validText(value, limit) {
  return typeof value === 'string' && value.length <= limit && Boolean(value.trim())
}

function startsInsideCodePoint(content, offset) {
  const code = content.charCodeAt(offset)
  return code >= 0xdc00 && code <= 0xdfff
}

function verifySource(content, source) {
  const { offset: suppliedOffset, quote } = source || {}
  if (!validText(quote, 600) || Object.keys(source).some(key => key !== 'quote' && key !== 'offset')) return null
  let offset = suppliedOffset
  if (offset === undefined) {
    offset = content.indexOf(quote)
    if (offset < 0 || content.indexOf(quote, offset + 1) !== -1) return null
  }
  if (!Number.isSafeInteger(offset) || offset < 0) return null
  if (!content.startsWith(quote, offset)
      || startsInsideCodePoint(content, offset)
      || startsInsideCodePoint(content, offset + quote.length)) return null
  let line = 1
  for (let newline = content.indexOf('\n'); newline >= 0 && newline < offset; newline = content.indexOf('\n', newline + 1)) {
    line += 1
  }
  return { offset, quote, line }
}

function verifyFinding(content, input) {
  const { category, judgement, message, sourceRefs } = input || {}
  if (!validText(category, 60) || !JUDGEMENTS.includes(judgement) || !validText(message, 2000)
      || !Array.isArray(sourceRefs) || sourceRefs.length < 1 || sourceRefs.length > MAX_SOURCES
      || Object.keys(input).length !== 4) return null
  const sources = sourceRefs.map(source => verifySource(content, source))
  if (sources.some(source => !source)) return null
  return { category: category.trim(), judgement, message: message.trim(), sourceRefs: sources }
}

export const reviewTools = [{
  name: 'pinax_chapter_review_submit',
  title: '提交章节核对报告',
  description: '保存版本绑定的章节核对报告。先读章节并回传 contentHash；用 findings 提交逐条意见和原句位置，不能匹配的意见会被丢弃。旧客户端可用 text 提交未逐条核对的报告。',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['projectPath', 'index', 'contentHash'],
    properties: {
      projectPath: { type: 'string' },
      index: { type: 'integer', minimum: 0 },
      contentHash: { type: 'string' },
      text: { type: 'string', minLength: 1, maxLength: 200000, description: '旧版纯文本报告。传入 findings 时，正文由核对通过的意见生成。' },
      findings: { type: 'array', maxItems: MAX_FINDINGS, items: findingSchema }
    }
  },
  annotations: { readOnlyHint:false, destructiveHint:false, idempotentHint:false, openWorldHint:false },
  async run({ projectPath, index, contentHash, text, findings }) {
    const { root } = resolveProject({projectPath})
    const chapter = readChapterSnapshot(root, { index })
    if (chapter.contentHash !== contentHash) fail('ERR_REVIEW_STALE_CHAPTER', '章节已变化，请重新读取原稿并核对。')
    const record = { file: chapter.file, contentHash, runtime: 'MCP' }
    if (findings === undefined) {
      if (!validText(text, 200000)) fail('ERR_REVIEW_REQUIRED', '请提交 findings 或报告内容。')
      const review = await saveReview(root, { ...record, text })
      return { id: review.id, file: review.file }
    }
    if (!Array.isArray(findings) || findings.length > MAX_FINDINGS) {
      fail('ERR_REVIEW_FINDINGS_INVALID', `核对意见须为数组，最多 ${MAX_FINDINGS} 条。`)
    }
    const verified = findings.map(finding => verifyFinding(chapter.content, finding)).filter(Boolean)
    const discarded = findings.length - verified.length
    if (discarded > 0 && !verified.length) {
      fail('ERR_REVIEW_EVIDENCE_REQUIRED', '没有意见通过原文核对。请精确引用原句；同一句在章内重复时请补充上下文或提供绝对偏移。')
    }
    const reportText = verified.length
      ? verified.map(finding => {
        const label = finding.judgement === 'uncertain' ? '无法判断' : '问题'
        const evidence = finding.sourceRefs.map(ref => `第 ${ref.line} 行：${ref.quote}`).join('\n')
        return `[${label} · ${finding.category}] ${finding.message}\n${evidence}`
      }).join('\n\n')
      : '本次未提交需要核对的意见。'
    const review = await saveReview(root, { ...record, text: reportText, findings: verified, discardedFindings: discarded })
    return { id: review.id, file: review.file, acceptedFindings: verified.length, discardedFindings: discarded }
  }
}]
