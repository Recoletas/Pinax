import { getItem, setItem, removeItem } from '../../composables/useStorage.js'
import { workspacePort } from '../storage/workspaceBinding.js'
import { createKernelRuntimeRecord } from '../storage/kernelRuntimeRecord.js'
import { sha256HexOfText } from '../storage/backupHash.js'

const key = (worldbookId, entryId, panel) => `worldbook_entry_pending:${JSON.stringify([worldbookId, entryId, panel])}`
const panelDrafts = workspacePort({
  local: () => ({
    read: name => getItem(name),
    write: (name, value) => value === null ? removeItem(name) : setItem(name, value)
  }),
  kernel(owner) {
    const record = createKernelRuntimeRecord(owner)
    const id = name => 'entry-' + sha256HexOfText(name)
    return {
      read: (name, projectId) => record.read(id(name), projectId),
      write: (name, value, projectId) => record.write(id(name), value, projectId)
    }
  }
})

export function readEntryPanelDraft(worldbookId, entryId, panel) {
  return panelDrafts().read(key(worldbookId, entryId, panel), worldbookId)
}

export function saveEntryPanelDraft(worldbookId, entryId, panel, value) {
  return panelDrafts().write(key(worldbookId, entryId, panel), value, worldbookId)
}

export const clearEntryPanelDraft = (worldbookId, entryId, panel) => saveEntryPanelDraft(worldbookId, entryId, panel, null)
