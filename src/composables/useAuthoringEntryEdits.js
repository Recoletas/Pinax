import { entryWriteOptions, readWorldbookSnapshot } from '../stores/worldStore.js'
import { workspaceBinding, requireWorkspace } from '../services/storage/workspaceBinding.js'
import { mutationFailure } from '../services/storage/durableMutationResult.js'
import { tr } from '../i18n/index.js'

// Capture the entry the author saw, even if the panel switches before the
// queued save runs. The store publishes the committed snapshot.
export function useAuthoringEntryEdits({ worldStore, boundWorldbook, notify }) {
  let pending = Promise.resolve()

  function submit(entryId, payload, label, options = {}) {
    const owner = workspaceBinding()
    const worldbook = boundWorldbook.value
    const entry = worldbook?.entries.find(item => String(item.id) === String(entryId))
    if (!entry) {
      const message = tr('未找到该设定。')
      notify(message)
      return mutationFailure('NOT_FOUND', { message })
    }
    const version = entryWriteOptions(entry)
    pending = pending.then(async () => {
      requireWorkspace(owner)
      const result = payload
        ? await worldStore.updateEntryDurable(worldbook.id, entryId, payload, version)
        : await worldStore.deleteEntryDurable(worldbook.id, entryId, version)
      if (workspaceBinding() !== owner || boundWorldbook.value?.id !== worldbook.id) return result
      if (!result.ok) {
        notify(result.message)
        options.onFailure?.(result)
        if (result.reason === 'CONFLICT') boundWorldbook.value = readWorldbookSnapshot(worldbook.id)
        return result
      }
      boundWorldbook.value = worldStore.activeWorldbook
      if (result.indexUpdated === false) notify(tr('已保存，检索索引尚未更新。'))
      else if (!payload) notify(label === '角色' ? tr('角色已删除') : tr('设定已删除'))
      else if (!options.silent) notify(tr('已保存{value0}「{value1}」', { value0: label, value1: payload.name }))
      return result
    }).catch(error => {
      notify(error.message)
      return mutationFailure(error.code || 'worldbook-mutation-failed', { message: error.message, details: error.details })
    })
    return pending
  }

  return {
    updateAuthoringCharacter: (id, payload, options) => submit(id, payload, '角色', options),
    updateAuthoringSetting: (id, payload, options) => submit(id, payload, '设定', options),
    removeAuthoringCharacter: id => submit(id, null, '角色'),
    removeAuthoringSetting: id => submit(id, null, '设定')
  }
}
