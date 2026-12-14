import { explicitEditRequest } from '../../../../shared/assistantActionRisk.js'
import { editToolReceipt } from '../../../../shared/editToolReceipt.js'
import { resolveAssistantEditReview } from './assistantEditReviewState.js'

// Permission controls what may run. A discussion in auto mode is still a
// discussion; a request for advice or text in chat needs no write receipt.
export function requestsArtifactChange(question, request) {
  if (request?.reviewPassage || request?.answerRequestsEdit) return true
  if (!explicitEditRequest(question)) return false
  if (/仅供参考|只(?:发|在对话)|只给(?:我)?(?:一[个份段])?(?:示例|样稿|方案|文本|改写版|版本)|(?:写|贴|放|发)在(?:这里|对话|聊天)|改写示例|示范|给.{0,4}(?:几个|几种|[两三四五\d]个)(?:版本|方案)|怎么改/u.test(question)) return false
  return !/整理|完善/u.test(question) || /(?:原稿|正文|文稿|写入|保存|直接改|替换|本章|设定集|大纲节点)/u.test(question)
}

export function missingEdit(message, state, reason = '助手没有返回可用的修改，原稿未变。') {
  message.outcome = 'edit_missing'
  message.failureReason = reason
  message.status = 'failed'
  state.error = reason
  state.status = 'failed'
  state.hasUnread = true
  return false
}

export function desktopToolReceipt(message, readReceipt) {
  const proposal = resolveAssistantEditReview(message.proposal, readReceipt)
  const status = proposal
    ? ({ adopted: 'saved', undone: 'reverted', discarded: 'discarded' }[proposal.status] || 'pending')
    : message.status === 'failed' ? 'failed' : 'unchanged'
  return editToolReceipt(status, proposal?.changes || [], undefined, message.failureReason)
}
