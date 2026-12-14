import { LEXICON_FORMAT, parseLexiconFile } from '../../../shared/lexiconFileContract.js'
import { createKernelClient } from '../writing/desktopProjectBridge.js'
import { readDocumentText } from './kernelDocuments.js'

const DOC_FILE_RE = /\.(md|markdown|json|txt)$/iu

function documentFile(path, name, read) {
  const ext = path.split('.').pop().toLowerCase()
  return { path, name, ext: ext === 'markdown' ? 'md' : ext, read }
}

// Enumerate metadata once. Read a chapter or attachment only when selected.
export async function projectDocumentFiles(owner) {
  const query = createKernelClient(owner)
  const [order, documents, outline] = await Promise.all([
    query('manuscript.list'), query('document.list', { force: true }), query('narrative.read', { kind: 'outline' })
  ])
  const entries = order.data.chapters.map(({ relativePath, title, chapterId }) =>
    documentFile(relativePath, title, async () => (await query('manuscript.read', { chapterId })).text))
  if (outline.data) {
    entries.push(documentFile('narrative/outline.json', 'outline.json', () => JSON.stringify(outline.data)))
  }
  for (const row of documents) {
    if (DOC_FILE_RE.test(row.id)) entries.push(documentFile(row.id, row.title, () => readDocumentText(query, row)))
  }
  return { entries, truncated: false }
}

const WALK_LIMITS = Object.freeze({
  maxDepth: 8,
  maxFiles: 500,
  maxFileBytes: 2 * 1024 * 1024
})

export function isFileSystemAccessAvailable() {
  return typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function'
}

/** 拉起系统目录选择器（read 模式，不产生任何写权限）；用户取消返回 null。 */
export async function pickProjectDirectory() {
  if (!isFileSystemAccessAvailable()) return null
  try {
    return await window.showDirectoryPicker({ mode: 'read' })
  } catch (error) {
    if (error?.name === 'AbortError') return null
    throw error
  }
}

/**
 * 递归走查目录句柄，
 * 跳过点目录与常见依赖目录；超限截断并在 result.truncated 记账。
 */
export async function walkDocumentFiles(handle, options = {}) {
  const limits = { ...WALK_LIMITS, ...options }
  const out = { entries: [], truncated: false }
  async function walk(current, prefix, depth) {
    if (out.truncated) return
    if (depth > limits.maxDepth) {
      out.truncated = true
      return
    }
    for await (const entry of current.values()) {
      if (out.truncated) return
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
      if (entry.kind === 'directory') {
        await walk(entry, `${prefix}${entry.name}/`, depth + 1)
        continue
      }
      if (!DOC_FILE_RE.test(entry.name)) continue
      if (out.entries.length >= limits.maxFiles) {
        out.truncated = true
        return
      }
      out.entries.push(documentFile(prefix + entry.name, entry.name, async () => {
        const file = await entry.getFile()
        if (file.size > limits.maxFileBytes) throw new Error('文件超过读取上限')
        return file.text()
      }))
    }
  }
  await walk(handle, '', 0)
  out.entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  return out
}

/** webkitdirectory 回落：FileList → 与 walkDocumentFiles 同形状的条目（无 read 句柄，读在 file 上）。 */
export function entriesFromFileList(fileList, options = {}) {
  const limits = { ...WALK_LIMITS, ...options }
  const out = { entries: [], truncated: false }
  for (const file of Array.from(fileList || [])) {
    if (out.entries.length >= limits.maxFiles) {
      out.truncated = true
      break
    }
    const relative = String(file.webkitRelativePath || file.name)
    if (relative.split('/').length - 1 > limits.maxDepth) { out.truncated = true; continue }
    const segments = relative.split('/')
    if (segments.slice(0, -1).some((segment) => segment.startsWith('.') || segment === 'node_modules')) continue
    if (!DOC_FILE_RE.test(file.name)) continue
    if (file.size > limits.maxFileBytes) { out.truncated = true; continue }
    const name = segments[segments.length - 1]
    out.entries.push(documentFile(segments.slice(1).join('/') || name, name, () => file.text()))
  }
  out.entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  return out
}

export function parseLexiconJsonText(input) {
  if (typeof input !== 'string' || !input.includes(LEXICON_FORMAT)) {
    return { ok: false, lexicon: null, warning: '' }
  }
  const parsed = parseLexiconFile(input)
  const { format, project, banned, own, canon } = parsed
  return {
    ok: true,
    lexicon: { format, project, banned, own, canon },
    warning: (parsed.warnings || []).join(' ')
  }
}
