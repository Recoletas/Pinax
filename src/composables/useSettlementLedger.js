import { ref, shallowRef, watch } from 'vue'
import { entryWriteOptions } from '../stores/worldStore.js'
import { createSettlementChannel } from '../services/worldbook/settlementService.js'
import { openSettlementLedger } from '../services/worldbook/settlementLedger.js'

export function useSettlementLedger(store, getWorldbook) {
  const ledger = shallowRef(null)
  const loadError = ref('')
  function load() {
    loadError.value = ''
    ledger.value = null
    const book = getWorldbook()
    if (!book) return
    try {
      const { id, entries } = book
      const versions = new Map(entries.map(entry => [entry.id, entryWriteOptions(entry)]))
      ledger.value = openSettlementLedger(book, createSettlementChannel({
        listEntries: () => entries,
        addEntry: payload => store.addEntry(id, payload, payload.extra?.auxRole ? { expectedAbsentAuxRole: payload.extra.auxRole } : {}),
        updateEntry: (key, patch) => store.updateEntry(id, key, patch, versions.get(key))
      }))
    } catch (error) {
      loadError.value = error.message
    }
  }
  watch(getWorldbook, load, { immediate: true })
  async function save(changes, pieces, snapshot = ledger.value) {
    if (!snapshot) throw new Error(loadError.value || '请先打开台账。')
    if (snapshot.worldbookId !== getWorldbook()?.id) throw new Error('设定集已切换，请回到原作品。')
    const result = await snapshot.save(changes, pieces)
    if (!snapshot.chapters || pieces.some(key => key === 'characterStates' || key === 'worldReveals')) {
      await store.loadWorldbooksIndex()
    }
    load()
    return result
  }
  return { ledger, loadError, load, save }
}
