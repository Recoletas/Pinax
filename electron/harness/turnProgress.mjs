// Keep tool previews small. A chapter read can return the entire manuscript section.
function preview(value) {
  if (value == null) return ''
  const text = typeof value === 'string' ? value : JSON.stringify(value)
  return text.length > 2400 ? text.slice(0, 2400) + '…' : text
}

function inputPreview(value) {
  return value && typeof value === 'object' && JSON.stringify(value).length <= 1200 ? value : preview(value)
}

export function codexTurnUsage(total, baseline = {}) {
  const diff = key => total[key] - (baseline[key] || 0)
  return { inputTokens: diff('inputTokens'), outputTokens: diff('outputTokens'),
    cachedInputTokens: diff('cachedInputTokens'), reasoningTokens: diff('reasoningOutputTokens'), totalTokens: diff('totalTokens') }
}

export function codexToolProgress(method, item) {
  if (!item?.id) return
  const fields = {
    mcpToolCall: [item.server === 'pinax' ? item.tool : [item.server, item.tool].filter(Boolean).join('/'), item.arguments, item.result],
    commandExecution: ['command_execution', item.command, item.aggregatedOutput],
    webSearch: ['web_search', item.query, item.action],
    fileChange: ['file_change', item.changes, item.status]
  }[item.type]
  if (!fields) return
  const [name, input, output] = fields
  const failed = item.status === 'failed' || item.result?.isError || (typeof item.exitCode === 'number' && item.exitCode !== 0)
  const status = failed ? 'failed' : method === 'item/completed' ? 'completed' : 'running'
  return { tool: { callId: item.id, name, status, input: inputPreview(input), error: preview(item.error?.message) },
    ...(status !== 'running' ? { result: preview(output ?? item.error) } : {}) }
}

export function acpToolProgress(update) {
  if (!update?.toolCallId || !['tool_call', 'tool_call_update'].includes(update.sessionUpdate)) return
  const tool = { callId: update.toolCallId }
  if (update.title) tool.name = update.title
  if (update.status || update.sessionUpdate === 'tool_call') tool.status = ['completed', 'failed'].includes(update.status) ? update.status : 'running'
  if (update.rawInput != null) tool.input = inputPreview(update.rawInput)
  const output = update.rawOutput ?? update.content
  return { tool, ...(output != null ? { result: preview(output) } : {}) }
}
