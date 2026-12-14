import { readDocumentBytes } from '../../documents/kernelDocuments.js'
import { createKernelClient } from '../../writing/desktopProjectBridge.js'
import { kernelRequest } from '../../writing/kernelWritingBook.js'
import { requireWorkspace } from '../../storage/workspaceBinding.js'
import { writingWorldbookSettings } from '../../../../shared/projectWritingContext.mjs'

export const REFERENCE_LIMIT = 8
export const FILE_TYPES = '.txt,.text,.md,.markdown,.pdf,.docx,.epub'

export function referenceCatalogue(book, world, { section } = {}) {
  if (!book?.id) return {}
  const linked = book.worldbookId && book.worldbookId === world?.id ? world : null
  const entries = writingWorldbookSettings(linked?.entries)
  return {
    chapterEntries: (book.chapters || []).map(row => ({ type: 'chapter', id: String(row.id), title: row.title, contentHash: row.kernelSourceHash })),
    worldEntries: entries.map(row => ({ type: 'worldbook', id: String(row.id), title: row.name || row.title, contentHash: row.kernelSourceHash, aliases: row.aliases || [] })),
    sourceEntries: section && section !== 'source' ? [] : book.storage === 'data-kernel'
      ? kernelRequest('document.list', { force: true }, book.id)
        .filter(row => FILE_TYPES.split(',').some(suffix => row.title.toLowerCase().endsWith(suffix)))
        .map(row => ({ ...row, type: 'document' }))
      : (linked?.sourceDocuments || []).map(row => ({ type: 'source', id: String(row.id), title: row.title || row.sourceLabel,
        text: row.content || row.contentPreview }))
  }
}

export async function parseAssistantFiles(files, signal) {
  const { parseSourceFilesWithWorker } = await import('../../worldbook/worldbookSourceParser.js')
  const results = await parseSourceFilesWithWorker(files, { signal })
  return results.map(row => {
    if (row.status !== 'ready') throw new Error(row.error?.message || '无法解析参考文件。')
    const text = row.chunks.map(chunk => chunk.text).join('\n\n')
    if (!text.trim()) throw new Error('文件中没有可读取的文字。')
    return { type: 'attachment', title: row.fileName, id: row.artifact.contentHash, text }
  })
}

// Only an explicit file or passage owns a snapshot. Book references are
// resolved by ID, so the project remains the authority on the next turn.
export function captureReference(ref) {
  const item = { id: String(ref.id), title: String(ref.title || ref.id), type: ref.type }
  if (ref.unavailable) item.unavailable = true
  if (ref.contentHash) item.contentHash = ref.contentHash
  if (ref.type === 'attachment' || ref.type === 'selection') item.text = ref.text
  if (ref.type === 'selection') Object.assign(item, {
    sourceDocumentId: ref.sourceDocumentId, sourceLocator: ref.sourceLocator, sourceRefs: ref.sourceRefs || []
  })
  return item
}

async function resolveDocuments(refs, project, signal) {
  const documents = refs.filter(row => row.type === 'document')
  if (!documents.length) return []
  const owner = requireWorkspace()
  if (owner.projectId !== project || owner.storage !== 'data-kernel') throw new Error('请回到引用资料的作品。')
  const query = createKernelClient(owner)
  const files = []
  for (const ref of documents) {
    signal.throwIfAborted()
    files.push(new File([await readDocumentBytes(query, ref)], ref.title))
  }
  const parsed = await parseAssistantFiles(files, signal)
  requireWorkspace(owner)
  return parsed
}

export async function resolveTurnReferences(refs, project, engine, signal) {
  const documents = await resolveDocuments(refs, project, signal)
  let index = 0
  const sources = refs.some(row => row.type === 'source') ? engine.referenceCatalogue().sourceEntries : []
  return refs.map(ref => {
    let text = ref.text
    if (ref.type === 'document') text = documents[index++].text
    if (ref.type === 'attachment' && !text) throw new Error('请重新添加附件「' + ref.title + '」。')
    if (ref.type === 'source') {
      text = sources.find(row => row.id === ref.id)?.text
      if (!text) throw new Error('所选资料已变化，请重新选择。')
    }
    return text ? { ...ref, text, summary: text.slice(0, 300) } : ref
  })
}

// The API runner pages its tool inputs from an in-memory index. Give explicitly
// pinned items precedence over the catalogue cap, including unopened chapters.
export function indexPinnedReferences(prepared) {
  const entries = prepared.pinnedRefs
  if (!entries?.length) return
  const { world, manuscript } = prepared.index.byDomain
  const chapters = new Set(entries.filter(row => row.type === 'chapter').map(row => row.id))
  const settings = new Set(entries.filter(row => row.type === 'worldbook').map(row => row.id))
  const first = (a, b, ids) => Number(ids.has(b.id)) - Number(ids.has(a.id))
  manuscript.sort((a, b) => first(a, b, chapters))
  world.sort((a, b) => first(a, b, settings))
  const sources = entries.filter(row => ['attachment', 'document'].includes(row.type)).map(row => ({
    ...row, entryType: 'source', sourceRefs: [row.type + ':' + row.id]
  }))
  world.unshift(...sources)
}
