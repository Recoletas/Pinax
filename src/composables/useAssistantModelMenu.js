import { computed, toValue, ref } from 'vue'
import { getItem, setItem } from './useStorage.js'

export const apiModelSource = 'pinax-api'
const key = 'pinax_assistant_menu_models'
const settings = ref(getItem(key) || {})

export function useAssistantModelMenu(source, catalog) {
  const error = ref('')
  const visible = computed(() => {
    const items = toValue(catalog)
    const ids = settings.value[toValue(source)]
    if (Array.isArray(ids)) return items.filter(item => ids.includes(item.id))
    return toValue(source) === apiModelSource ? items : items.slice(0, 2)
  })

  function toggle(id, checked) {
    const sourceId = toValue(source)
    const ids = new Set(settings.value[sourceId] ?? visible.value.map(item => item.id))
    if (checked) ids.add(id)
    else ids.delete(id)
    const next = { ...settings.value, [sourceId]: [...ids] }
    if (setItem(key, next)) {
      settings.value = next
      error.value = ''
    } else error.value = '模型选择未保存，请重试。'
  }
  return { visible, toggle, error }
}
