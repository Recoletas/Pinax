// Protocol errors can include an opaque session id between the noun and its status.
export function missingNativeSession(error) {
  return /(?:\b(?:thread|session|conversation|trajectory)\b(?:[: ]+['"\w-]+['"]?)?[: ]+(?:not found|does not exist|no longer exists|is archived|has been archived|has expired)|\b(?:unknown|expired|archived) (?:thread|session|conversation)\b|no rollout found for thread)/iu.test(error.message)
}

export function nativeDelta(record, input) {
  if (!record || record.checkpoint !== (input.contextCompactedAt || 0) ||
      record.sessionId !== input.sessionId || input.historyBranch) return null
  if (record.messageId === input.previousMessageId) return ''
  const delta = input.deltaConversation
  if (!delta || delta.after !== record.messageId || typeof delta.text !== 'string') return null
  return delta.text.slice(-2400)
}
