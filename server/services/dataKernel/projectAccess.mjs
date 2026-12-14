import { homedir } from 'node:os'
import { join } from 'node:path'
import { createKernelProjectHost, readKernelProject } from './projectHost.mjs'
import { createProjectRegistry } from './projectRegistry.mjs'
import { kernelError } from './files.mjs'

export const userDirectory = () => process.env.PINAX_APP_DATA || join(homedir(), '.pinax')

// A configured server project and the desktop shelf share the same project identities.
export function localKernelProjects() {
  const { projects } = createProjectRegistry(userDirectory()).list()
  const rows = projects.filter(row => row.storage === 'data-kernel')
  if (!process.env.PINAX_KERNEL_PROJECT_ROOT) return rows
  const { root, manifest } = readKernelProject(process.env.PINAX_KERNEL_PROJECT_ROOT)
  return [
    { projectId: manifest.projectId, name: manifest.name, directory: root, storage: 'data-kernel' },
    ...rows.filter(row => row.directory !== root)
  ]
}

export function registeredProject(projectId) {
  const matches = localKernelProjects().filter(row => row.projectId === projectId)
  if (!matches.length) throw kernelError('PROJECT_NOT_REGISTERED', '本机书架未登记该作品。')
  if (matches.length > 1) throw kernelError('CONFLICT', '书架有多个同 ID 作品，请用项目目录选择。')
  return resolveKernelProject(matches[0].directory, projectId)
}

export function resolveKernelProject(directory, expectedId) {
  const project = readKernelProject(directory)
  if (expectedId && project.manifest.projectId !== expectedId) {
    throw kernelError('PROJECT_CHANGED', '作品 ID 与项目目录不一致。')
  }
  return project
}

function value(result) {
  if (!result.ok) throw kernelError(result.error.code, result.error.message, result.error.details)
  return result.value
}

// Synchronous per-request access. The project identity is checked again when the host opens it.
export function withKernelProject({ root, manifest }, read) {
  const host = createKernelProjectHost({ userRoot: userDirectory() })
  const { projectId } = manifest
  try {
    const health = value(host.open(root, projectId))
    const dispatch = kind => (operation, input) => value(host.dispatch(kind, { operation, input, projectId }))
    return read(dispatch('query'), dispatch('command'), health)
  } finally {
    host.close()
  }
}
