import { computed, shallowRef, toRaw, watch } from 'vue'
import {
  buildWorldbookQuickWords, extractDocumentQuickWords,
  resolveAuthoringQuickWordPrefix, resolveAuthoringQuickWordSuggestions
} from '../services/authoring/authoringQuickWords.js'

export function useAuthoringQuickWordCatalog({
  worldbook, document, scopeKey, panelOpen, selection, enabledIds, recentIds, canSuggest
}) {
  const fixed = computed(() => buildWorldbookQuickWords(worldbook.value))
  const occupied = computed(() => new Set(fixed.value.map(item => item.text)))
  const extracted = shallowRef(null)
  let pending = null

  // 文档替换时可能沿用旧 revision。按对象和版本一起监听，避免撤销或换稿后漏算。
  watch([scopeKey, document, () => document.value?.revision, occupied], ([scope, doc, revision, terms], _, onCleanup) => {
    if (extracted.value?.scope !== scope || !doc) extracted.value = null
    if (!doc) return
    let timer
    function extract() {
      if (pending !== extract) return
      clearTimeout(timer)
      pending = null
      if (scopeKey() !== scope || document.value !== doc || doc.revision !== revision || occupied.value !== terms) return
      extracted.value = { scope, items: extractDocumentQuickWords(toRaw(doc), terms) }
    }
    pending = extract
    timer = setTimeout(extract, 450)
    onCleanup(() => {
      clearTimeout(timer)
      pending = null
    })
  }, { immediate: true })

  // 同一轮切章与打开面板时，先接收新文档，再补算尚未执行的任务。
  watch([panelOpen, scopeKey], ([open]) => {
    if (open) pending?.()
  }, { immediate: true })

  const catalog = computed(() => {
    const entries = extracted.value
    if (entries?.scope !== scopeKey()) return fixed.value
    return [...fixed.value, ...entries.items.filter(item => !occupied.value.has(item.text))]
  })
  const prefix = computed(() => canSuggest()
    ? resolveAuthoringQuickWordPrefix(selection.value, catalog.value, enabledIds.value)
    : '')
  const suggestions = computed(() => resolveAuthoringQuickWordSuggestions({
    catalog: catalog.value, enabledIds: enabledIds.value, recentIds: recentIds(), prefix: prefix.value
  }))

  return { catalog, prefix, suggestions }
}
