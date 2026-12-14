import { createGeneratedDraftRecovery } from '@pinax/core/usecases/generatedDraftRecovery'
import { workspacePort } from '../storage/workspaceBinding.js'
import { createKernelRuntimeRecord } from '../storage/kernelRuntimeRecord.js'
import { sha256HexOfText } from '../storage/backupHash.js'

function localRecovery() {
  return createGeneratedDraftRecovery({ storage: {
    getText: key => globalThis.localStorage.getItem(key),
    setText: (key, value) => globalThis.localStorage.setItem(key, value),
    remove: key => globalThis.localStorage.removeItem(key)
  } })
}

function kernelRecovery(owner) {
  const drafts = createKernelRuntimeRecord(owner)
  const id = key => 'generated-' + sha256HexOfText(key)
  return createGeneratedDraftRecovery({ storage: {
    getText: key => drafts.read(id(key)),
    setText: (key, value) => drafts.write(id(key), value),
    remove: key => drafts.write(id(key), null)
  } })
}

const store = workspacePort({
  local: () => ({ drafts: localRecovery() }),
  kernel: owner => ({ projectId: owner.projectId, drafts: kernelRecovery(owner) })
})

function recovery(target) {
  const { drafts, projectId } = store()
  if (projectId && projectId !== target?.projectId) throw Object.assign(new Error('草稿与当前作品不符。'), { code: 'PROJECT_CHANGED' })
  return drafts
}

export const saveGeneratedDraft = (target, text) => recovery(target).saveGeneratedDraft(target, text)
export const readGeneratedDraft = target => recovery(target).readGeneratedDraft(target)
export const clearGeneratedDraft = target => recovery(target).clearGeneratedDraft(target)
