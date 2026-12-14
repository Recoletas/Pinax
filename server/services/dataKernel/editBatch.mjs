import { check, nonempty, record, validateChapterOrder, validateHash, validateNarrative } from './contracts.mjs'
import { fileHash, kernelError } from './files.mjs'

export function editReceiptId(id) {
  check(typeof id === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,199}$/u.test(id), 'id', 'invalid proposal ID')
  return id
}

const encode = data => JSON.stringify(data, null, 2) + '\n'
const checkEdits = (edits, field) => check(Array.isArray(edits) && edits.length <= 64 && edits.every(record), field, 'invalid edits')

export function prepareAssistantBatch(input, { projectId, chapterOrder, createChapter, editChapter, objectWrite, readNarrative, runtime }) {
  const { id, payload, expectedHash, chapters = [], objects = [], outline } = input
  editReceiptId(id)
  validateHash(expectedHash, { nullable: true })
  check(record(payload) && payload.id === id && payload.bookId === projectId && Array.isArray(payload.changes)
    && payload.changes.length > 0 && payload.changes.every(record), 'payload', 'expected this project’s proposal')
  checkEdits(chapters, 'chapters')
  checkEdits(objects, 'objects')
  const original = runtime.readEditReceipt(id)
  if (original.contentHash !== expectedHash) throw kernelError('CONFLICT', '这组修改已在其他窗口处理，请重新读取。')
  const changes = []
  const result = { chapters: [], objects: [] }
  const targets = new Set()
  const creations = new Map()
  function target(kind, targetId, action, expected) {
    const key = kind + ':' + targetId
    check(!targets.has(key) && payload.changes.some(row => row.kind === kind && row.targetId === targetId), key, 'missing or repeated proposal target')
    targets.add(key)
    check(['save', 'create', 'delete'].includes(action), 'action', 'unknown edit')
    if (action === 'delete') {
      const prior = original.payload?.receipt?.changes?.find(row => row.created && row.kind === kind && row.targetId === targetId)
      check(prior?.createdHash && prior.createdHash === expected, key, 'only unchanged creations by this proposal can be undone')
    }
  }
  const order = chapters.length ? chapterOrder() : null
  let orderChanged = false
  for (const edit of chapters) {
    const { action, chapterId } = edit
    target('chapter', chapterId, action, edit.expectedHash)
    if (action === 'create') {
      check(nonempty(chapterId) && edit.expectedHash === null, 'chapterId', 'new chapter requires ID and null hash')
    } else check(nonempty(edit.expectedTitle), 'expectedTitle', 'expected original chapter title')
    const prepared = action === 'create' ? createChapter(edit, order)
      : editChapter(action === 'save' ? 'manuscript.save' : 'manuscript.delete', edit, order)
    changes.push({ ...prepared.changes[0], snapshotChapterId: prepared.snapshotChapterId })
    for (const change of prepared.changes.slice(1)) {
      if (change.relativePath === 'manuscript/order.json') orderChanged = true
      else changes.push(change)
    }
    if (action === 'create') creations.set('chapter:' + chapterId, prepared.result.contentHash)
    result.chapters.push(prepared.result)
  }
  if (orderChanged) {
    validateChapterOrder(order.data)
    const text = encode(order.data)
    result.orderHash = fileHash(text)
    changes.push({ relativePath: 'manuscript/order.json', expectedHash: order.contentHash, text })
  }
  for (const edit of objects) {
    const objectId = edit.action === 'create' ? edit.object?.id : edit.id
    target('worldbook', objectId, edit.action, edit.expectedHash)
    validateHash(edit.expectedHash, { nullable: edit.action === 'create' })
    if (edit.action === 'create') check(edit.expectedHash === null, 'expectedHash', 'new object requires null hash')
    const operation = { create: 'object.upsert', save: 'object.patch', delete: 'object.delete' }[edit.action]
    const prepared = objectWrite(operation, edit)
    changes.push(...prepared.changes)
    if (edit.action === 'create') creations.set('worldbook:' + objectId, prepared.result.contentHash)
    result.objects.push(prepared.result)
  }
  if (outline !== undefined) {
    check(record(outline) && payload.changes.some(row => row.kind === 'outline'), 'outline', 'not an outline proposal')
    validateHash(outline.expectedHash, { nullable: true })
    readNarrative('outline')
    validateNarrative('outline', outline.data)
    const text = encode(outline.data)
    changes.push({ relativePath: 'narrative/outline.json', expectedHash: outline.expectedHash, text })
    result.outlineHash = fileHash(text)
  }
  result.paths = changes.map(change => change.relativePath)
  check(new Set(result.paths).size === result.paths.length, 'changes', 'multiple updates to the same file')
  const stored = structuredClone(payload)
  if (stored.receipt) {
    check(record(stored.receipt) && Array.isArray(stored.receipt.changes) && stored.receipt.changes.every(record), 'receipt', 'invalid changes')
    for (const row of stored.receipt.changes) {
      if (!row.created || !['chapter', 'worldbook'].includes(row.kind)) continue
      const prior = original.payload?.receipt?.changes?.find(prev => prev.created && prev.kind === row.kind && prev.targetId === row.targetId)
      row.createdHash = creations.get(row.kind + ':' + row.targetId) || prior?.createdHash
      check(Boolean(row.createdHash), 'createdHash', 'missing creation receipt')
    }
  }
  const serialized = JSON.stringify(stored)
  check(serialized.length <= 32 * 1024 * 1024, 'payload', 'receipt exceeds size limit', 'FILE_TOO_LARGE')
  result.contentHash = fileHash(serialized)
  return { changes, result, assistantReceipt: { id, expectedHash, payload: serialized } }
}
