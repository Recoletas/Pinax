export function normalizedText(value) {
  return String(value ?? '').trim()
}

export function messageId(prefix = 'knowledge') {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

export function cloneQueryInput(value) {
  function freeze(input) {
    if (input && typeof input === 'object') {
      Object.values(input).forEach(freeze)
      Object.freeze(input)
    }
    return input
  }
  return value == null ? null : freeze(cloneSnapshot(value))
}

// Match the JSON representation in the conversation store, including Vue proxies.
export function cloneSnapshot(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value))
}
