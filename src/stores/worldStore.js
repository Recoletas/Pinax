import { workspacePort } from '../services/storage/workspaceBinding.js'
import { createKernelEntryWriter, kernelWorldbookItem } from '../services/worldbook/kernelWorldbook.js'
import { defineStore } from 'pinia'
import { createWorldbookStateModule, localWorldbookEntryWriter } from '@pinax/core/worldbook/worldbookState'
import { readCommittedItem as getItem, writeCommittedItem as setItem, removeCommittedItem as removeItem, recoverAssistantEdits } from '../services/storage/assistantEditJournal.js'
import { STORAGE_KEYS } from '../composables/useStorage'
import { resolvePlaceEntity } from '../services/worldHistory/placeEntity'
import {
  getPlaceDeleteImpact as getCatalogPlaceDeleteImpact,
  getPlaceSourceRevision,
  listPlaceEntries,
  preparePlaceForWrite
} from '../services/worldbook/worldbookPlaceCatalog'
import { archiveSourceDocuments } from '../services/worldbook/worldbookSourceArchive'
function unsupported() {
  throw Object.assign(new Error('此作品只支持按条目修改设定。'), { code: 'UNSUPPORTED_WORLDBOOK_CHANGE' })
}

const repository = workspacePort({
  local: () => ({ getItem, setItem, removeItem, entries: localWorldbookEntryWriter }),
  kernel: () => ({
    getItem: kernelWorldbookItem, setItem: unsupported, removeItem: unsupported,
    entries: createKernelEntryWriter(readWorldbookSnapshot)
  })
})

const binding = createWorldbookStateModule({
  recoverAssistantEdits,
  getItem: key => repository().getItem(key),
  setItem: (key, value) => repository().setItem(key, value),
  removeItem: key => repository().removeItem(key),
  entryWriter: {
    create: (...args) => repository().entries.create(...args),
    update: (...args) => repository().entries.update(...args),
    delete: (...args) => repository().entries.delete(...args)
  },
  STORAGE_KEYS, resolvePlaceEntity, getCatalogPlaceDeleteImpact, getPlaceSourceRevision, listPlaceEntries, preparePlaceForWrite, archiveSourceDocuments,
  WORLDBOOKS_INDEX_KEY: 'worldbooks_index', WORLDBOOK_KEY_PREFIX: 'worldbook_', ACTIVE_WORLDBOOK_ID_KEY: 'active_worldbook_id'
})

export const useWorldStore = defineStore('world', binding.options)
export const { readWorldbookSnapshot } = binding
export const worldbookEntryEditFingerprint = entry => entry?.kernelSourceHash ?? binding.worldbookEntryEditFingerprint(entry)

export function entryWriteOptions(entry, version = worldbookEntryEditFingerprint(entry), revision) {
  return entry?.kernelType ? { expectedHash: version } : { expectedFingerprint: version, expectedWorldbookRevision: revision }
}
