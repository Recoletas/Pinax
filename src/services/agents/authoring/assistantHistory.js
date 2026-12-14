// Only project the history sent to the model. Local revisions keep verbatim
// selections and edit payloads for retry, merge, rejection and undo.
function excerpt(text, width) {
  return typeof text === 'string' && text.length > width
    ? text.slice(0, width / 2) + '…' + text.slice(-width / 2) : text
}

export function modelMessage(message) {
  if (message.role === 'user') {
    const request = message.request
    if (!request?.refs?.length) return message
    const refs = request.refs.map(row => {
      if (row.type !== 'selection') return row.title
      const original = row.title + '\n' + row.text.replace(/^/gm, '> ')
      const ref = [row.title, row.sourceDocumentId, row.sourceLocator, excerpt(row.text, 80)].filter(Boolean).join(' · ')
      return ref.length < original.length ? ref : original
    })
    return { ...message, question: [...refs, request.question].join('\n\n') }
  }
  // A failed edit may have streamed "已完成". It is never a source of truth.
  if (message.readOnlyEditRequest) return { ...message, text: '上轮为只读，未写入原稿。' }
  if (message.outcome === 'edit_missing') return { ...message, text: '上次未收到有效改稿，原稿未变。' }
  if (message.outcome === 'proposal_recovered' || message.outcome === 'edit_pending') {
    return { ...message, text: '上次改稿已保留，是否采用请查看改稿记录。' }
  }
  if (message.status === 'failed' || message.status === 'cancelled' || message.status === 'interrupted') return { ...message, text: '' }
  return message
}

export function modelEditDecisions(decisions) {
  if (!decisions?.proposals?.length) return decisions
  const proposals = []
  const limit = 3200
  let available = limit
  const rows = decisions.proposals
  for (let i = rows.length - 1; i >= 0 && available > 0; i--) {
    const { proposalId, changes, status, taskId } = rows[i]
    const proposal = { proposalId, taskId, status, changes: [] }
    available -= JSON.stringify(proposal).length + 1
    for (const { kind, targetId, field, operation, status, before, after } of changes) {
      const row = { kind, targetId, field, operation, status, before: excerpt(before, 90), after: excerpt(after, 90) }
      const size = JSON.stringify(row).length + 1
      if (size > available) break
      proposal.changes.push(row)
      available -= size
    }
    if (!proposal.changes.length) break
    const omitted = changes.length - proposal.changes.length
    if (omitted) proposal.omitted = omitted
    proposals.unshift(proposal)
    if (omitted) break
  }
  return { proposals, ...(proposals.length < rows.length ? { earlierProposals: rows.length - proposals.length } : {}) }
}

export function latestEditState(decisions) {
  const recent = decisions?.proposals?.at(-1)
  if (!recent) return ''
  const counts = new Map()
  for (const row of recent.changes) counts.set(row.status, (counts.get(row.status) || 0) + 1)
  const labels = { adopted: '已采用', discarded: '已拒绝', undone: '已撤销', pending: '待审阅' }
  return [...counts].map(([state, count]) => (labels[state] || state) + count + '处').join('，')
}
