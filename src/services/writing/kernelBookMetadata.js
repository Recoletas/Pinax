import { mutationSuccess } from '../storage/durableMutationResult.js'
import { createKernelClient } from './desktopProjectBridge.js'
import { kernelRequest, readKernelWritingBooks, replaceKernelBook } from './kernelWritingBook.js'

const manifestFields = { title: 'name', description: 'description', manuscriptLanguage: 'manuscriptLanguage' }
const directionFields = ['authorIntent', 'currentFocus', 'styleProfile']
const versions = ['kernelManifestHash', 'kernelDirectionHash', 'kernelOutlineHash', 'kernelOrderHash']
const supported = new Set([...Object.keys(manifestFields), ...directionFields, ...versions, 'outlineNodes', 'outlineEdges', 'updatedAt', 'chapters'])
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

export function kernelOutline(book, expectedHash) {
  return { expectedHash, data: { nodes: book.outlineNodes || [], edges: book.outlineEdges || [] } }
}

// Read the two editable files on an explicit open, without reloading chapters.
export async function readKernelBookDetails(owner) {
  const query = createKernelClient(owner)
  const [{ project, contentHash }, direction] = await Promise.all([
    query('project.health', { force: true }),
    query('narrative.read', { kind: 'direction' })
  ])
  const [book] = readKernelWritingBooks()
  for (const [key, property] of Object.entries(manifestFields)) book[key] = project[property] ?? ''
  for (const key of directionFields) {
    if (direction.data && Object.hasOwn(direction.data, key)) book[key] = direction.data[key]
    else delete book[key]
  }
  book.kernelManifestHash = contentHash
  book.kernelDirectionHash = direction.contentHash
  replaceKernelBook(book)
  return book
}

// The form may outlive edits to other files. Keep the current chapter list
// and use the version the author saw for each file the form actually edits.
export function kernelDetailChanges(opened, latest, fields) {
  const changes = { ...fields }
  const changed = key => Object.hasOwn(fields, key) && !same(fields[key], latest[key])
  if (Object.keys(manifestFields).some(changed)) changes.kernelManifestHash = opened.kernelManifestHash
  if (directionFields.some(changed)) changes.kernelDirectionHash = opened.kernelDirectionHash
  return changes
}

// The existing repository can submit a whole normalized book. Only persist
// changed metadata. Chapter bodies must come through the editor/assistant CAS.
export function saveKernelMetadata(books) {
  const [before] = readKernelWritingBooks()
  const book = books?.[0]
  if (books?.length !== 1 || book?.id !== before.id || book.storage !== 'data-kernel') {
    throw Object.assign(new Error('仅可修改当前作品的项目资料。'), { code: 'PROJECT_CHANGED' })
  }
  const changed = key => !same(before[key], book[key])
  const unsupported = Object.keys({ ...before, ...book }).filter(key => changed(key) && !supported.has(key))
  if (unsupported.length) {
    throw Object.assign(new Error('项目资料无法修改这些字段：' + unsupported.join('、')), {
      code: 'UNSUPPORTED_BOOK_CHANGE', details: { fields: unsupported }
    })
  }
  const input = {}
  const fields = Object.fromEntries(Object.keys(manifestFields).filter(changed).map(key => [manifestFields[key], book[key] ?? '']))
  if (Object.keys(fields).length) input.manifest = { expectedHash: book.kernelManifestHash, fields }
  if (directionFields.some(changed)) {
    input.direction = { expectedHash: book.kernelDirectionHash,
      data: Object.fromEntries(directionFields.filter(key => book[key] != null).map(key => [key, book[key]])) }
  }
  if (changed('outlineNodes') || changed('outlineEdges')) input.outline = kernelOutline(book, book.kernelOutlineHash)
  if (changed('chapters')) {
    const chapters = new Map(before.chapters.map(chapter => [chapter.id, chapter]))
    if (!Array.isArray(book.chapters) || chapters.size !== book.chapters.length ||
        book.chapters.some(row => !same(row, chapters.get(row.id)))) {
      throw Object.assign(new Error('章节内容须通过正文编辑器保存。'), { code: 'UNSUPPORTED_BOOK_CHANGE', details: { fields: ['chapters'] } })
    }
    input.order = { expectedHash: book.kernelOrderHash, chapterIds: book.chapters.map(row => row.id) }
  }
  const targets = Object.keys(input)
  if (!targets.length) return mutationSuccess({ changed: false })
  const saved = kernelRequest('project.update', input, book.id)
  for (const kind of targets) {
    const key = 'kernel' + kind[0].toUpperCase() + kind.slice(1) + 'Hash'
    book[key] = saved[kind + 'Hash']
  }
  replaceKernelBook(book)
  return mutationSuccess({ changed: true, indexUpdated: saved.indexUpdated })
}
