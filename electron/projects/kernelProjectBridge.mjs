import { DESKTOP_ERROR_CODES as codes } from '../../shared/desktopProjectContract.js'
import { isRelativePath } from '../../server/services/dataKernel/files.mjs'

const mapCode = {
  CONFLICT: codes.STALE_REVISION, PATH_ESCAPE_DENIED: codes.PATH_OUTSIDE_PROJECT, INVALID_INPUT: codes.INVALID_INPUT,
  PROJECT_CLOSED: codes.PROJECT_NOT_OPEN, WRITE_PENDING: codes.INTEGRITY_FAILED, INTEGRITY_FAILED: codes.INTEGRITY_FAILED
}

export function desktopProjectError(error) {
  return Object.assign(new Error(error.message), { code: mapCode[error.code] || error.code, details: error.details })
}

export function unwrapProject(result) {
  if (!result.ok) throw desktopProjectError(result.error)
  return result.value
}

export function validateKernelWrite(input) {
  if (!input || typeof input.itemId !== 'string' || !input.itemId.trim() || !isRelativePath(input.relativePath) ||
    !input.relativePath.startsWith('manuscript/') || typeof input.text !== 'string' ||
    typeof input.expectedHash !== 'string' || !/^[a-f0-9]{64}$/u.test(input.expectedHash)) {
    return { valid: false, error: { code: codes.INVALID_INPUT, message: '需要章节、原稿绑定路径与读取时的文件哈希。' } }
  }
  return { valid: true, value: input }
}

export function kernelProjectBridge(host) {
  const { projectId } = host.getActive()
  const query = (operation, input) => unwrapProject(host.dispatch('query', { projectId, operation, input }))
  const readText = ({ itemId }) => {
    const row = query('manuscript.read', { chapterId: itemId })
    return { ...row, itemId, byteLength: Buffer.byteLength(row.text) }
  }
  return {
    readText,
    listText({ kind, directory, view }) {
      if (kind === 'reference') return []
      if (directory && !isRelativePath(directory)) throw desktopProjectError({ code: 'PATH_ESCAPE_DENIED', message: '无效的章节子目录' })
      const prefix = directory ? 'manuscript/' + directory + '/' : 'manuscript/'
      return query('manuscript.list', { metadata: true, force: true }).data.chapters
        .filter(row => row.relativePath.startsWith(prefix))
        .map(row => view === 'summary' ? { ...row, itemId: row.chapterId, recordedByteLength: row.bytes } : readText({ itemId: row.chapterId }))
    },
    writeText({ itemId, expectedHash, relativePath, text }) {
      const row = unwrapProject(host.dispatch('command', { projectId, operation: 'manuscript.save',
        input: { chapterId: itemId, expectedPath: relativePath, expectedHash, text } }))
      return { ...row, text, itemId, byteLength: Buffer.byteLength(text) }
    },
    checkIntegrity: () => query('project.integrity'),
    createBackup: input => host.createBackup(input)
  }
}
