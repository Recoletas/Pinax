export function projectExperienceReplies(store) {
  const messages = store.messages || []
  const visibleIds = store.currentBranchVisibleMessageIds()
  const activeTurns = store.currentBranchTurnIds()
  const variantRoots = new Map(messages.map(message => [message.id, message.variantOf || message.id]))
  const byUser = new Map()
  const replyIds = new Set(messages.filter(message => message?.role === 'assistant').map(message => message.id))
  const turns = Object.values(store.turnRecords || {})
    .filter(turn => turn.status === 'committed' && turn.branchId && turn.postRuntimeSnapshot
      && turn.assistantMessageIds?.some(id => replyIds.has(id)))
    .sort((left, right) => (left.committedAt || 0) - (right.committedAt || 0) || left.id.localeCompare(right.id))
  for (const turn of turns) {
    for (const userId of turn.userMessageIds || []) {
      const id = variantRoots.get(userId) || userId
      if (!byUser.has(id)) byUser.set(id, { branches: [], active: '' })
      const item = byUser.get(id)
      if (!item.branches.includes(turn.branchId)) item.branches.push(turn.branchId)
      if (activeTurns.has(turn.id)) item.active = turn.branchId
    }
  }
  return messages.flatMap((message, index) => {
    if (!message || (message.role || message.type) === undefined) return []
    // A replay can reuse its original user message on another branch. The
    // committed turn chain owns those messages even if their branch flag differs.
    if (message.branchId ? !visibleIds.has(message.id) : message.superseded) return []
    const item = byUser.get(variantRoots.get(message.id))
    const variantIndex = item?.branches.indexOf(item.active) ?? -1
    return [{
      message, index,
      variants: variantIndex >= 0 && item.branches.length > 1
        ? { branches: item.branches, index: variantIndex }
        : null
    }]
  })
}
