import { mkdirSync, realpathSync } from 'node:fs'
import { homedir, platform } from 'node:os'
import { isAbsolute, join, normalize } from 'node:path'
import { nonempty, record, validateHash } from './contracts.mjs'
import { decodeText, fileHash, kernelError, kernelPath, publishFile, readFileState } from './files.mjs'

const filename = 'projects.json'
const fields = ['projectId', 'directory', 'name', 'storage', 'mode', 'lastOpenedAt']
const directoryKey = path => platform() === 'win32' ? normalize(path).toLowerCase() : normalize(path)
const projectKey = row => fileHash(JSON.stringify([row.projectId, directoryKey(row.directory), row.storage]))

function validRow(row) {
  return record(row) && Object.keys(row).length === fields.length && fields.every(key => nonempty(row[key])) &&
    isAbsolute(row.directory) && !row.directory.includes('\0') &&
    ['desktop', 'data-kernel'].includes(row.storage) && ['read-write', 'read-only'].includes(row.mode) &&
    Number.isFinite(Date.parse(row.lastOpenedAt))
}

function parseRegistry(bytes) {
  if (bytes === null) return []
  try {
    const data = JSON.parse(decodeText(bytes))
    if (record(data) && data.schemaVersion === 1 && Object.keys(data).length === 2 &&
        Array.isArray(data.projects) && data.projects.every(validRow) &&
        new Set(data.projects.map(row => directoryKey(row.directory))).size === data.projects.length) return data.projects
  } catch { /* Preserve the damaged file. Manual project selection remains available. */ }
  throw kernelError('INTEGRITY_FAILED', '无法读取本机项目登记表 projects.json。仍可通过「打开项目」选择目录。')
}

export function createProjectRegistry(userRoot = join(homedir(), '.pinax')) {
  function read() {
    let root
    try { root = realpathSync(userRoot) }
    catch (error) {
      if (error.code === 'ENOENT') return { projects: [], contentHash: null }
      throw error
    }
    const { bytes, hash } = readFileState(kernelPath(root, filename, { privateFile: true }))
    return { root, projects: parseRegistry(bytes), contentHash: hash }
  }

  function save({ root, contentHash }, projects) {
    const text = JSON.stringify({ schemaVersion: 1, projects }, null, 2) + '\n'
    publishFile(root, kernelPath(root, '.tmp', { privateFile: true }), { relativePath: filename, expectedHash: contentHash, text })
  }

  function find(state, key) {
    const entry = state.projects.find(row => projectKey(row) === key)
    if (!entry) throw kernelError('CONFLICT', '项目登记已改变，请重新选择。')
    return entry
  }

  return {
    list(active) {
      const { projects, contentHash } = read()
      const activeKey = active && projectKey(active)
      return { contentHash, projects: projects.map(row => {
        const key = projectKey(row)
        return { ...row, key, active: key === activeKey }
      }) }
    },
    remember(active) {
      const row = { projectId: active.projectId, directory: active.directory, name: active.name,
        storage: active.storage, mode: active.mode, lastOpenedAt: new Date().toISOString() }
      if (!validRow(row)) throw kernelError('INVALID_INPUT', '无法登记本机项目。')
      mkdirSync(userRoot, { recursive: true, mode: 0o700 })
      const state = read()
      const directory = directoryKey(row.directory)
      save(state, [row, ...state.projects.filter(old => directoryKey(old.directory) !== directory)])
    },
    lookup(key) { return find(read(), key) },
    forget({ key, expectedHash }, active) {
      validateHash(expectedHash)
      const state = read()
      if (state.contentHash !== expectedHash) throw kernelError('CONFLICT', '书架已变化，请刷新后重试。')
      const target = find(state, key)
      if (active && projectKey(active) === key) throw kernelError('INVALID_INPUT', '不能移除当前项目。')
      save(state, state.projects.filter(row => row !== target))
      return this.list(active)
    }
  }
}
