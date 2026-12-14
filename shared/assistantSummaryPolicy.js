export const SUMMARY_HEADINGS = Object.freeze(['【已达成共识与作者偏好】', '【待跟进事项】', '【提及但以当前原稿为准的章节清单】'])
export const SUMMARY_INSTRUCTION = '仅记录讨论元信息。按顺序输出' + SUMMARY_HEADINGS.join('、') +
  '三节，无内容写“无”。只记作者在本次会话明确敲定的写作共识、临时约束、未决任务及章名或定位。省略来自设置的跨书偏好、作品长期意图、最近重点、文风档案和禁用词，续聊会读最新版。省略原稿摘录、改写候选、工具读取结果和旧设定内容。续聊时重新读取作品。'

export function stripTransientWritingContext(text) {
  return String(text || '').replace(/<pinax-writing-context>[\s\S]*?<\/pinax-writing-context>/gu, '')
}

export function summaryMessages(messages) {
  return messages.map(message => message.role === 'system'
    ? { ...message, content: stripTransientWritingContext(message.content) + '\n' + SUMMARY_INSTRUCTION }
    : { ...message, content: message.content.replace(/^>[^\n]*(?:\n|$)/gmu, '') })
}

export function verifyAssistantSummary(summary, sourceText = '') {
  const sections = String(summary || '').trim().split(new RegExp('(' + SUMMARY_HEADINGS.join('|') + ')', 'u'))
  if (sections.length !== 7 || sections[0] || !SUMMARY_HEADINGS.every((heading, i) =>
    sections[i * 2 + 1] === heading && sections[i * 2 + 2].trim())) {
    throw Object.assign(new Error('摘要格式无效，请重新压缩。'), { code: 'invalid-summary' })
  }
  const excerpts = sourceText.matchAll(/^>\s*(.+)$/gmu)
  for (const [, quote] of excerpts) {
    if (quote.trim() && summary.includes(quote.trim())) {
      throw Object.assign(new Error('摘要包含原稿引文，请重新压缩。'), { code: 'stale-summary-excerpt' })
    }
  }
  return summary.trim()
}
