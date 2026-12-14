import channelsModule from './channels.cjs'
import { kernelManuscript } from '../projects/kernelManuscript.mjs'
import { desktopProjectError, kernelProjectBridge, unwrapProject, validateKernelWrite } from '../projects/kernelProjectBridge.mjs'
import { hasKernelProjectLayout } from '../../server/services/dataKernel/files.mjs'
import { kernelFailure } from '../../server/services/dataKernel/projectHost.mjs'
import { createProjectRegistry } from '../../server/services/dataKernel/projectRegistry.mjs'
import {
  DESKTOP_ERROR_CODES,
  failure,
  success,
  validateCacheLimitInput,
  validateCreateProjectInput,
  validateOpenProjectInput,
  validateWriteTextInput
} from '../../shared/desktopProjectContract.js'
import {
  validateMigrationDryRunTokenInput,
  validateMigrationImportTokenInput
} from '../../shared/legacyMigrationContract.js'

const { DESKTOP_CHANNELS } = channelsModule

export function registerProjectHandlers({ ipcMain, getWindow, isTrustedUrl, dialog, repository, migrationService, cacheManager, kernelHost, userRoot }) {
  let pendingSelection
  const registry = createProjectRegistry(userRoot)
  const getActive = () => kernelHost?.getActive() || repository.getActive()
  let registered
  let registrationNotice = ''
  function track(active, opened = false) {
    if (!active) { registered = undefined; return active }
    const identity = JSON.stringify([active.directory, active.projectId, active.name, active.mode, active.storage])
    if (!opened && identity === registered) return active
    // Failure to update the shelf must not turn an already completed switch
    // into an apparent failure and leave the renderer on the previous book.
    try {
      registry.remember(active)
      registered = identity
      registrationNotice = ''
    } catch (error) {
      registrationNotice = '本机书架未能记录这次打开。' + error.message
    }
    return active
  }

  async function openProject({ directory, mode, storage, projectId }) {
    const native = kernelHost && hasKernelProjectLayout(directory)
    if (storage && storage !== (native ? 'data-kernel' : 'desktop')) {
      throw Object.assign(new Error('目录不存在或项目已更换，请重新选择目录。'), { code: DESKTOP_ERROR_CODES.STALE_REVISION })
    }
    if (native) {
      if (mode !== 'read-write') throw Object.assign(new Error('此格式请以常规方式打开'), { code: DESKTOP_ERROR_CODES.INVALID_INPUT })
      unwrapProject(kernelHost.open(directory, projectId))
      await repository.close()
      return track(kernelHost.getActive(), true)
    }
    const opened = await repository.open({ directory, mode, expectedProjectId: projectId })
    kernelHost?.close()
    return track(opened, true)
  }
  const kernelHandlers = [
    [DESKTOP_CHANNELS.KERNEL_OPEN, async () => {
      if (pendingSelection) return pendingSelection
      const window = getWindow()
      pendingSelection = dialog.showOpenDialog(window, { properties: ['openDirectory'] }).then(async result => {
        if (result.canceled || !result.filePaths[0] || window !== getWindow() || window.isDestroyed()) return success(null)
        const opened = kernelHost.open(result.filePaths[0])
        if (opened.ok) {
          await repository?.close()
          track(kernelHost.getActive(), true)
        }
        return opened
      })
      try { return await pendingSelection }
      finally { pendingSelection = undefined }
    }],
    [DESKTOP_CHANNELS.KERNEL_QUERY, payload => kernelHost.dispatch('query', payload)],
    [DESKTOP_CHANNELS.KERNEL_COMMAND, payload => {
      const result = kernelHost.dispatch('command', payload)
      if (result.ok && payload.operation === 'project.update') track(kernelHost.getActive())
      return result
    }],
    [DESKTOP_CHANNELS.KERNEL_CLOSE, () => {
      if (pendingSelection) return kernelFailure('PROJECT_OPEN_PENDING', 'Finish selecting a project before closing it')
      kernelHost.close()
      return success(null)
    }]
  ]
  for (const [channel, invoke] of kernelHandlers) {
    ipcMain.handle(channel, async (event, payload) => {
      if (!isTrustedSender(event, getWindow(), isTrustedUrl)) {
        return failure(DESKTOP_ERROR_CODES.INVALID_INPUT, 'Untrusted desktop IPC sender')
      }
      try { return toSerializable(await invoke(payload)) }
      catch (error) { return failure(DESKTOP_ERROR_CODES.IO_FAILED, error?.message) }
    })
  }

  ipcMain.on(DESKTOP_CHANNELS.PROJECT_MANUSCRIPT, (event, input) => {
    if (!isTrustedSender(event, getWindow(), isTrustedUrl)) {
      event.returnValue = failure(DESKTOP_ERROR_CODES.INVALID_INPUT, 'Untrusted desktop IPC sender')
      return
    }
    if (kernelHost?.getActive()) {
      try {
        const result = kernelManuscript(kernelHost, input)
        if (result.ok && input?.action === 'project.update') track(kernelHost.getActive())
        event.returnValue = toSerializable(result)
      }
      catch (error) { event.returnValue = kernelFailure(error.code, error.message, error.details) }
      return
    }
    if (input?.directory !== undefined) {
      event.returnValue = kernelFailure('PROJECT_CHANGED', '原作品已关闭。')
      return
    }
    void repository.manuscript(input).then(
      value => { event.returnValue = success(toSerializable(value)) },
      error => { event.returnValue = failure(error?.code, error?.message, error?.details) }
    )
  })
  const activeRepository = () => kernelHost?.getActive() ? kernelProjectBridge(kernelHost) : repository
  const registrations = [
    [DESKTOP_CHANNELS.PROJECT_CHOOSE_DIRECTORY, noPayload, async () => {
      const result = await dialog.showOpenDialog(getWindow(), { properties: ['openDirectory', 'createDirectory'] })
      return result.canceled ? null : result.filePaths[0] || null
    }],
    [DESKTOP_CHANNELS.PROJECT_CREATE, payload => {
      const result = validateCreateProjectInput(payload)
      if (result.valid && payload.initial !== undefined) {
        if (!kernelHost) return invalid('此版本无法创建本地书稿，请重启开发版。')
        result.value.initial = payload.initial
      }
      return result
    }, async input => {
      if (!kernelHost) return track(await repository.create(input), true)
      unwrapProject(kernelHost.create(input))
      await repository.close()
      return track(kernelHost.getActive(), true)
    }],
    [DESKTOP_CHANNELS.PROJECT_OPEN, validateOpenProjectInput, openProject],
    [DESKTOP_CHANNELS.PROJECT_GET_ACTIVE, noPayload, async () => track(await getActive())],
    [DESKTOP_CHANNELS.PROJECT_LIST_RECENT, noPayload, async () => {
      const active = await getActive()
      return { ...registry.list(active), notice: registrationNotice }
    }],
    [DESKTOP_CHANNELS.PROJECT_REOPEN, validateRegistryKey, ({ key }) => openProject(registry.lookup(key))],
    [DESKTOP_CHANNELS.PROJECT_FORGET, validateRegistryKey, async input => registry.forget(input, await getActive())],
    [DESKTOP_CHANNELS.PROJECT_LIST_TEXT, validateListInput, input => activeRepository().listText(input)],
    [DESKTOP_CHANNELS.PROJECT_READ_TEXT, validateItemInput, input => activeRepository().readText(input)],
    [DESKTOP_CHANNELS.PROJECT_WRITE_TEXT, input => kernelHost?.getActive() ? validateKernelWrite(input) : validateWriteTextInput(input),
      input => activeRepository().writeText(input)],
    [DESKTOP_CHANNELS.PROJECT_CHECK_INTEGRITY, noPayload, () => activeRepository().checkIntegrity()],
    [DESKTOP_CHANNELS.PROJECT_CREATE_BACKUP, validateBackupInput, input => activeRepository().createBackup(input)],
    [DESKTOP_CHANNELS.PROJECT_CLOSE, noPayload, async () => {
      const closedKernel = Boolean(kernelHost?.getActive())
      kernelHost?.close()
      return await repository.close() || closedKernel
    }],
    [DESKTOP_CHANNELS.MIGRATION_CHOOSE_BUNDLE, noPayload, () => migrationService.chooseBundle()],
    [DESKTOP_CHANNELS.MIGRATION_CHOOSE_DESTINATION, noPayload, () => migrationService.chooseDestination()],
    [DESKTOP_CHANNELS.MIGRATION_DRY_RUN, validateMigrationDryRunTokenInput, (input) => migrationService.dryRun(input)],
    [DESKTOP_CHANNELS.MIGRATION_IMPORT, validateMigrationImportTokenInput, (input) => migrationService.importProject(input)],
    [DESKTOP_CHANNELS.MIGRATION_CANCEL, noPayload, () => migrationService.cancelImport()],
    [DESKTOP_CHANNELS.CACHE_GET_USAGE, noPayload, () => cacheManager.usage()],
    [DESKTOP_CHANNELS.CACHE_SET_LIMIT, validateCacheLimitInput, (input) => cacheManager.setLimit(input.bytes)],
    [DESKTOP_CHANNELS.CACHE_PRUNE, noPayload, () => cacheManager.prune()]
  ]

  for (const [channel, validate, invoke] of registrations) {
    ipcMain.handle(channel, async (event, payload) => {
      if (!isTrustedSender(event, getWindow(), isTrustedUrl)) {
        return failure(DESKTOP_ERROR_CODES.INVALID_INPUT, 'Untrusted desktop IPC sender')
      }
      const validation = validate(payload)
      if (!validation.valid) return failure(validation.error.code, validation.error.message)
      try {
        return success(toSerializable(await invoke(validation.value)))
      } catch (error) {
        const cause = kernelHost && error ? desktopProjectError(error) : error
        return failure(cause?.code, cause?.message, cause?.details)
      }
    })
  }
}

function isTrustedSender(event, window, isTrustedUrl) {
  const frame = event?.senderFrame
  return Boolean(window && frame && frame === window.webContents?.mainFrame && isTrustedUrl(frame.url))
}

function noPayload() {
  return { valid: true, value: undefined }
}

function validateRegistryKey(input) {
  if (typeof input?.key !== 'string' || !/^[a-f0-9]{64}$/u.test(input.key)) return invalid('无效的项目登记键。')
  return { valid: true, value: { key: input.key, expectedHash: input.expectedHash } }
}

function validateListInput(input) {
  if (!input || !['manuscript', 'reference'].includes(input.kind)) return invalid('Invalid text list kind')
  if (input.directory !== undefined && typeof input.directory !== 'string') return invalid('Invalid contained directory')
  if (input.view !== undefined && !['full', 'summary'].includes(input.view)) return invalid('Invalid text list view')
  return { valid: true, value: { kind: input.kind, directory: input.directory || '', view: input.view ?? 'full' } }
}

function validateItemInput(input) {
  if (!input || typeof input.itemId !== 'string' || !input.itemId.trim()) return invalid('Project item id is required')
  return { valid: true, value: { itemId: input.itemId.trim() } }
}

function validateBackupInput(input) {
  if (!input || typeof input.destinationDirectory !== 'string' || !input.destinationDirectory.trim()) {
    return invalid('Backup destination is required')
  }
  return { valid: true, value: { destinationDirectory: input.destinationDirectory.trim() } }
}

function invalid(message) {
  return { valid: false, error: { code: DESKTOP_ERROR_CODES.INVALID_INPUT, message } }
}

function toSerializable(value) {
  if (value === undefined) return null
  try {
    return JSON.parse(JSON.stringify(value))
  } catch {
    throw Object.assign(new Error('Desktop response is not serializable'), { code: DESKTOP_ERROR_CODES.IO_FAILED })
  }
}
