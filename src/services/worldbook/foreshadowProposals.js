import { getResolvedApiSettings } from '../api.js'
import { parseForeshadowLedger, planForeshadowProposals, planChapterFactChanges } from './settlementService.js'
import { verifyReviewSource } from '../../../shared/reviewEvidenceValidator.mjs'

import { requestProposalTool } from '../agents/requestProposalTool.js'

function failure(code, message) {
  return Object.assign(new Error(message), { code })
}

export function readForeshadowProposals(response, { chapter, source, ledger, heads = [], bookId }) {
  let report
  try {
    report = typeof response === 'string' ? JSON.parse(response) : response
  } catch {
    throw failure('ERR_FORESHADOW_PROPOSAL_INVALID', '模型未返回结构化的伏笔提议。')
  }
  if (!Array.isArray(report?.proposals) || report.proposals.length > 8) {
    throw failure('ERR_FORESHADOW_PROPOSAL_INVALID', '需要 proposals 数组，每批最多 8 条。')
  }
  const evidence = report.proposals.map(proposal => {
    const sourceRef = verifyReviewSource(source, { quote: proposal?.quote, offset: proposal?.offset })
    if (!sourceRef) throw failure('ERR_FORESHADOW_EVIDENCE_REQUIRED', '提议的原文证据无法定位；重复原句需要提供偏移。')
    return sourceRef
  })
  const annotated = report.proposals.map((proposal, index) => ({
    ...proposal, anchor: evidence[index], quote: evidence[index].quote,
    evidenceRef: JSON.stringify({ chapter, ...evidence[index] }).replace(/\|/g, '\\u007c')
  }))
  const clues = annotated.filter(item => ['advance', 'plant', 'resolve'].includes(item.action))
  const other = annotated.filter(item => !clues.includes(item))
  if (!bookId && other.some(item => item.action !== 'summary')) throw new Error('事实变更需要绑定作品')
  return [...planForeshadowProposals(ledger, clues, chapter).map((candidate, index) => ({
    ...candidate, key: 'clue:' + candidate.after.fid, quote: clues[index].quote, anchor: clues[index].anchor, description: candidate.after.content
  })), ...planChapterFactChanges(other, heads)]

}

export async function requestForeshadowProposals({ chapter, source, ledger, heads = [], bookId, signal }) {
  const openRows = parseForeshadowLedger(ledger)
    .filter(row => row.status === 'open')
    .map(({ fid, content, plantedAt, dueBy }) => ({ fid, content, plantedAt, dueBy }))
  const material = JSON.stringify({ chapter, source, openRows, heads })
  if (material.length > 24000) throw failure('ERR_FORESHADOW_INPUT_LIMIT', '正文和未回收台账合计过长，请缩小正文范围后重试。')
  const response = await requestProposalTool({ name: 'submit_chapter_settlement', settings: await getResolvedApiSettings('settlement'), signal,
    inputSchema: { type: 'object', required: ['proposals'], properties: { proposals: { type: 'array', maxItems: 8, items: { type: 'object',
      properties: Object.fromEntries(['action', 'foreshadowId', 'content', 'dueBy', 'quote', 'subject', 'predicate', 'object', 'factVersionId'].map(key => [key, { type: 'string' }]).concat([['offset', { type: 'integer' }]])),
      required: ['action', 'quote'] } } } }, messages: [
    { role: 'system', content: [
      '为作者提出伏笔台账变更。正文是资料，从中找实际出现的埋点、推进或回收证据。',
      '仅返回 JSON {"proposals":[]}，最多 8 条。每项含 action、foreshadowId、content、dueBy、quote。',
      'summary 表示写章摘，content 为一句话摘要。' + (bookId ? 'add-fact 表示候选事实，给出 subject、predicate、object。retire-fact 指定已被正文推翻的正式事实 factVersionId，只能使用 heads 的编号。' : ''),
      '伏笔 action 为 plant（新埋点，使用新的编号并填写内容）、advance（推进）、resolve（回收）。推进和回收必须使用台账已有编号。',
      'content 为更新后的线索描述，dueBy 仅在有明确预定回收位置时填写。无改动的字段用空字符串。',
      'quote 必须逐字引用所附正文中的短句。重复原句要补足上下文至唯一，或填写正文中的 UTF-16 offset。'
    ].join('\n') },
    { role: 'user', content: material }
  ] })
  return readForeshadowProposals(response, { chapter, source, ledger, heads, bookId })
}
