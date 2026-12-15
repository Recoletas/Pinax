import { getTextItem, setTextItem, STORAGE_KEYS } from '../../composables/useStorage'

function createPreferenceUserId() {
  return `u_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`
}

export function getOrCreatePreferenceUserId() {
  const key = STORAGE_KEYS.PREFERENCE_USER_ID || 'preference_user_id'
  const existing = getTextItem(key).trim()
  if (existing) return existing

  const nextId = createPreferenceUserId()
  setTextItem(key, nextId)
  return nextId
}
