import { existsSync, realpathSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { openDataKernel } from './dataKernel.mjs'
import { decodeText, kernelError, kernelPath, readFileState } from './files.mjs'
import { parseJson, record, validateProjectManifest } from './contracts.mjs'
import { initializeKernelProject, backupKernelProject } from './projectFiles.mjs'

export function kernelFailure(code, message, details) {
  return { ok: false, error: { code, message, ...(details ? { details } : {}) } }
}

export function readKernelProject(directory) {
  if (typeof directory !== 'string' || !isAbsolute(directory)) {
    throw kernelError('INVALID_INPUT', 'An absolute project directory is required')
  }
  const root = realpathSync(directory)
  const read = path => readFileState(kernelPath(root, path, { privateFile: true })).bytes
  const manifestBytes = read('.pinax/project.json')
  if (manifestBytes === null) throw kernelError('NOT_FOUND', 'Project manifest not found')
  const manifest = validateProjectManifest(parseJson(decodeText(manifestBytes), 'project.json'))
  // Legacy desktop and mirror manifests also use schemaVersion 1.
  if (manifest.spec || !existsSync(kernelPath(root, 'manuscript/order.json', { privateFile: true })) ||
      existsSync(root + '.pinax-sync.json') ||
      existsSync(kernelPath(root, '.pinax/project.sqlite', { privateFile: true }))) {
    throw kernelError('PROJECT_LAYOUT_UNSUPPORTED', 'Expected a Data Kernel project with manuscript/order.json and a single storage owner')
  }
  return { root, manifest }
}

export function createKernelProjectHost(options) {
  let current
  const host = Object.freeze({
    create(input) {
      const root = initializeKernelProject(input)
      return host.open(root)
    },
    async createBackup({ destinationDirectory }) {
      if (!current) throw kernelError('PROJECT_CLOSED', '请先打开项目')
      return backupKernelProject(current, destinationDirectory)
    },
    getActive() {
      return current ? { directory: current.root, projectId: current.projectId, name: current.name, mode: 'read-write', storage: 'data-kernel' } : null
    },
    open(directory, expectedProjectId) {
      let candidate
      try {
        const selection = readKernelProject(directory)
        if (expectedProjectId !== undefined && selection.manifest.projectId !== expectedProjectId) {
          return kernelFailure('CONFLICT', '目录中的作品已经更换，请从「打开项目」重新选择。')
        }
        if (current?.root === selection.root) return host.dispatch('query', { operation: 'project.open' })
        candidate = openDataKernel(selection.root, options)
        const result = candidate.query('project.open')
        if (!result.ok) return result
        current?.kernel.close()
        current = { root: selection.root, projectId: selection.manifest.projectId, name: selection.manifest.name, kernel: candidate }
        candidate = undefined
        return result
      } catch (error) {
        const code = error.code === 'ENOENT' ? 'NOT_FOUND' : [
          'INVALID_INPUT', 'INVALID_PROJECT_SCHEMA', 'INVALID_JSON', 'INVALID_CHAPTER_ORDER',
          'PROJECT_LAYOUT_UNSUPPORTED', 'PATH_ESCAPE_DENIED', 'NOT_FOUND'
        ].includes(error.code) ? error.code : 'IO_FAILED'
        return kernelFailure(code, error.message, error.details)
      } finally {
        candidate?.close()
      }
    },
    dispatch(kind, request, manuscriptView) {
      if (!current) return kernelFailure('PROJECT_CLOSED', 'Open a Data Kernel project first')
      if (!['query', 'command'].includes(kind) || !record(request) || typeof request.operation !== 'string' ||
          Object.keys(request).some(key => !['operation', 'input', 'projectId'].includes(key))) {
        return kernelFailure('INVALID_INPUT', 'Expected { operation, input?, projectId? }')
      }
      if (kind === 'command' && typeof request.projectId !== 'string') {
        return kernelFailure('INVALID_INPUT', 'Commands require a projectId')
      }
      if (request.projectId !== undefined && request.projectId !== current.projectId) {
        return kernelFailure('PROJECT_CHANGED', 'Request belongs to another project')
      }
      const result = current.kernel[kind](request.operation, request.input, manuscriptView)
      if (result.ok && request.operation === 'project.update' && request.input.manifest?.fields?.name) {
        current.name = request.input.manifest.fields.name
      }
      if (result.ok && ['project.open', 'project.health'].includes(request.operation)) current.name = result.value.project.name
      return result
    },
    close() {
      const closing = current
      current = undefined
      closing?.kernel.close()
    }
  })
  return host
}
