import { createHash, randomUUID } from 'node:crypto'
import { closeSync, existsSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { platform } from 'node:process'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

export function kernelError(code, message, details) {
  return Object.assign(new Error(message), { code, details })
}

export const hasKernelProjectLayout = root => existsSync(join(root, 'manuscript/order.json')) ||
  existsSync(join(root, '.pinax/runtime.db'))

export function isRelativePath(value) {
  return typeof value === 'string' && Boolean(value) && !/[\\:]/u.test(value) && !value.includes(String.fromCharCode(0)) &&
    value.split('/').every(part => part && part !== '.' && part !== '..')
}

function inside(root, path) {
  const delta = relative(root, path)
  return !isAbsolute(delta) && delta !== '..' && !delta.startsWith('..' + sep)
}

export function kernelPath(root, relativePath, { privateFile = false } = {}) {
  if (!isRelativePath(relativePath)) throw kernelError('PATH_ESCAPE_DENIED', 'Invalid relative path', { relativePath })
  let path = root
  const parts = relativePath.split('/')
  for (const [index, part] of parts.entries()) {
    path = join(path, part)
    try {
      const entry = lstatSync(path)
      if (entry.isSymbolicLink()) {
        if (privateFile) throw kernelError('PATH_ESCAPE_DENIED', 'Kernel metadata cannot be a symlink', { relativePath })
        try { path = realpathSync(path) }
        catch { throw kernelError('PATH_ESCAPE_DENIED', 'Symlink target is inaccessible', { relativePath }) }
        if (!inside(root, path)) throw kernelError('PATH_ESCAPE_DENIED', 'Path points outside its root', { relativePath })
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
      return resolve(path, ...parts.slice(index + 1))
    }
  }
  return path
}

export const fileHash = value => createHash('sha256').update(value).digest('hex')
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
export const decodeText = bytes => decoder.decode(bytes)

export function readFileState(path) {
  try {
    const bytes = readFileSync(path)
    return { bytes, hash: fileHash(bytes) }
  } catch (error) {
    if (error.code === 'ENOENT') return { bytes: null, hash: null }
    throw error
  }
}

export function checkHash(path, expectedHash, relativePath) {
  const current = readFileState(path)
  if (expectedHash !== current.hash) throw kernelError('CONFLICT', 'File changed since reading', { relativePath, expectedHash, actualHash: current.hash })
  return current
}

function syncDirectory(path) {
  let handle
  try {
    handle = openSync(path, 'r')
    fsyncSync(handle)
  } catch (error) {
    if (!['EINVAL', 'ENOTSUP', 'EBADF', 'EISDIR'].includes(error.code) && !(platform === 'win32' && error.code === 'EPERM')) throw error
  } finally {
    if (handle !== undefined) closeSync(handle)
  }
}

function unlinkIfPresent(path) {
  try { unlinkSync(path) }
  catch (error) { if (error.code !== 'ENOENT') throw error }
}

export function publishFile(root, temporaryDirectory, { relativePath, expectedHash, text }) {
  const path = kernelPath(root, relativePath)
  checkHash(path, expectedHash, relativePath)
  if (text === null) {
    unlinkSync(path)
    syncDirectory(dirname(path))
    return
  }
  mkdirSync(temporaryDirectory, { recursive: true })
  mkdirSync(dirname(path), { recursive: true })
  const staged = join(temporaryDirectory, randomUUID())
  const fd = openSync(staged, 'wx', 0o600)
  try {
    try {
      writeFileSync(fd, text)
      fsyncSync(fd)
    } finally { closeSync(fd) }
    const target = kernelPath(root, relativePath)
    if (target !== path) throw kernelError('PATH_ESCAPE_DENIED', 'Target changed during staging', { relativePath })
    checkHash(target, expectedHash, relativePath)
    if (expectedHash === null) {
      try { linkSync(staged, target) }
      catch (error) {
        if (error.code === 'EEXIST') throw kernelError('CONFLICT', 'File already exists', { relativePath })
        throw error
      }
    } else renameSync(staged, target)
    syncDirectory(dirname(target))
  } finally { unlinkIfPresent(staged) }
}
