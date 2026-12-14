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

function toolPayload(output) {
  let value = output
  // Both MCP and ACP wrap the actual tool payload in text content blocks.
  for (let depth = 0; depth < 5 && value; depth++) {
    if (typeof value === 'string') {
      try { value = JSON.parse(value) } catch { return null }
    } else if (Array.isArray(value)) {
      value = value.find(item => item?.type === 'text' || item?.content?.type === 'text')
    } else if (Array.isArray(value.results) || value.textHash) return value
    else value = value.structuredContent || value.text || value.content
  }
  return null
}

function toolResult(name, input, output, status) {
  const raw = preview(output)
  if (status !== 'completed' || !/(?:^|[\s_/])read_(?:chapter|reference)$/u.test(String(name || ''))) return raw
  const page = toolPayload(output)
  if (!page?.textHash || typeof page.text !== 'string') return raw
  const reference = JSON.stringify({
    chapterId: page.chapterId || input?.chapterId, referenceId: page.referenceId, title: page.title, textHash: page.textHash,
    offset: page.offset ?? input?.offset ?? 0, length: page.text.length, nextOffset: page.nextOffset,
    excerpt: page.text.slice(0, 80)
  })
  return reference.length < Math.min(raw.length, page.text.length) ? reference : raw
}

function manuscriptRetrievalProgress(name, input, output) {
  if (!/(?:^|[\s_/])search_chapters$/u.test(String(name || ''))) return null
  const value = toolPayload(output)
  if (!Array.isArray(value?.results)) return null
  const matches = new Map()
  for (const result of value.results) {
    for (const excerpt of result.excerpts || []) {
      const sourceRef = `chapter:${excerpt.chapterId}`
      if (!matches.has(sourceRef)) matches.set(sourceRef, {
        sourceRef, label: excerpt.title || excerpt.chapterId, decision: 'selected', reasons: ['literal-match']
      })
    }
  }
  return {
    query: value.results.map(result => result.term).join(' · '),
    scope: input?.scope === 'following' ? 'following' : input?.scope === 'previous' || input?.previousCount != null ? 'previous' : 'whole-book',
    catalogCount: value.searched ?? value.chapterCount,
    selectedCount: matches.size,
    candidates: [...matches.values()].slice(0, 36)
  }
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
    ...(status !== 'running' ? { result: toolResult(name, input, output ?? item.error, status) } : {}),
    ...(status === 'completed' ? { retrieval: manuscriptRetrievalProgress(name, input, output) } : {}) }
}

export function acpToolProgress(update) {
  if (!update?.toolCallId || !['tool_call', 'tool_call_update'].includes(update.sessionUpdate)) return
  const tool = { callId: update.toolCallId }
  if (update.title) tool.name = update.title
  if (update.status || update.sessionUpdate === 'tool_call') tool.status = ['completed', 'failed'].includes(update.status) ? update.status : 'running'
  if (update.rawInput != null) tool.input = inputPreview(update.rawInput)
  const output = update.rawOutput ?? update.content
  return { tool, ...(output != null ? { result: toolResult(update.name || update.title, update.rawInput, output, tool.status) } : {}),
    ...(tool.status === 'completed' && output != null ? { retrieval: manuscriptRetrievalProgress(update.name || update.title, update.rawInput, output) } : {}) }
}
