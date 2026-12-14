import { mkdirSync, realpathSync, statSync, unlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, posix } from 'node:path'
import { randomUUID } from 'node:crypto'
import { isWorldObjectId, parseWorldObject, serializeWorldObject, WORLD_OBJECT_TYPES } from '@pinax/core/domain/worldObjectContract'
import { checkHash, decodeText, fileHash, isRelativePath, kernelError, kernelPath, publishFile, readFileState } from './files.mjs'
import { check, NARRATIVE_KINDS, nonempty, parseJson, record, validateChapterOrder, validateHash, validateNarrative, validateProjectManifest } from './contracts.mjs'
import { prepareAssetWrite, queryAssets } from './assets.mjs'
import { openIndex } from './index.mjs'
import { chapterContinuity, verifyLedgerChanges } from './ledgerEvidence.mjs'
import { checkStoryTime } from './storyTime.mjs'
import { buildVerifiedReview } from '../../../shared/reviewEvidenceValidator.mjs'
import { editReceiptId, prepareAssistantBatch } from './editBatch.mjs'
import { findAssistantSettings, searchManuscript, searchWorldbook } from './assistant.mjs'
import { prepareProjectUpdate } from './projectUpdate.mjs'
import { notesPath, readChapterNotes, withChapterNotes } from './chapterNotes.mjs'
import { preferenceText, publishPreferenceChanges, retainPreferenceMarks } from './authorPreferences.mjs'
import { openRuntime } from './runtime.mjs'

const manifestPath = '.pinax/project.json'
const indexPath = '.pinax/index.db'
const runtimePath = '.pinax/runtime.db'
const orderPath = 'manuscript/order.json'
const preferencePath = 'author/preferences.md'
const emptyOrder = { volumes: [], chapters: [] }
const asJson = value => JSON.stringify(value, null, 2) + '\n'

const queryOps = new Set(['document.list', 'document.read', 'asset.list', 'asset.listBinary', 'asset.readBinary', 'project.open', 'project.health', 'project.integrity', 'manuscript.list', 'manuscript.read', 'manuscript.search', 'assistant.checkTime', 'assistant.continuity', 'assistant.findSettings', 'object.query',
  'object.get', 'object.search', 'object.directory', 'narrative.read', 'author.readPreferences', 'runtime.listSnapshots', 'runtime.listReviews',
  'runtime.readMemory', 'runtime.memoryHistory', 'runtime.readSession', 'runtime.readEditReceipt', 'runtime.readReceipt', 'runtime.listDrafts', 'review.context'])
const commandOps = new Set(['document.save', 'asset.save', 'asset.putBinary', 'asset.deleteBinary', 'manuscript.save', 'manuscript.create', 'manuscript.delete', 'object.upsert', 'object.patch', 'object.delete', 'project.update',
  'narrative.save', 'author.savePreferences', 'index.rebuild', 'runtime.appendReview', 'runtime.saveSession', 'assistant.commit',
  'runtime.saveMemory', 'runtime.importMemoryHistory', 'runtime.rollbackMemoryImport',
  'runtime.saveDraft', 'runtime.clearDraft', 'runtime.captureSnapshot', 'runtime.deleteSnapshot'])
const typedErrors = new Set(['PATH_ESCAPE_DENIED', 'INVALID_INPUT', 'INVALID_JSON', 'INVALID_PROJECT_SCHEMA',
  'INVALID_OBJECT_SCHEMA', 'INVALID_CHAPTER_ORDER', 'INVALID_CHAPTER_NOTES', 'INVALID_NARRATIVE_SCHEMA', 'INDEX_VERSION_UNSUPPORTED', 'STALE_INDEX',
  'CONFLICT', 'NOT_FOUND', 'ERR_REVIEW_FINDINGS_INVALID', 'ERR_REVIEW_EVIDENCE_REQUIRED', 'PROJECT_CHANGED', 'PROJECT_CLOSED', 'WRITE_PENDING', 'FILE_TOO_LARGE'])
const textInput = (value, field) => check(typeof value === 'string', field, 'expected text')

function stableKey(value, { object = false } = {}) {
  check(typeof value === 'string' && Boolean(value), 'id', 'required')
  check(isRelativePath(value) && !value.includes('/'), 'id', 'unsafe identifier', 'PATH_ESCAPE_DENIED')
  check(object ? isWorldObjectId(value) : /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,119}$/u.test(value), 'id', 'invalid identifier')
  return value
}

function optionalText(path) {
  const state = readFileState(path)
  return { text: state.bytes ? decodeText(state.bytes) : null, contentHash: state.hash }
}

function matchingFileIdentity(path) {
  try {
    const stat = statSync(path)
    return [stat.dev, stat.ino, stat.birthtimeMs].join(':')
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
}

export function openDataKernel(projectRoot, { userRoot = join(homedir(), '.pinax'), scanIntervalMs = 500, indexRead } = {}) {
  const root = realpathSync(projectRoot)
  const resolve = path => kernelPath(root, path)
  const own = path => kernelPath(root, path, { privateFile: true })
  const readManifest = () => {
    const file = optionalText(own(manifestPath))
    if (file.text === null) throw kernelError('NOT_FOUND', 'Project manifest not found')
    return { manifest: validateProjectManifest(parseJson(file.text, manifestPath)), hash: file.contentHash }
  }
  const initial = readManifest()
  own('.pinax/tmp')
  for (const suffix of ['-wal', '-shm']) own(runtimePath + suffix)
  const runtime = openRuntime(root, own(runtimePath), initial.manifest.projectId)
  let index
  let indexIdentity
  let manifest = initial.manifest
  let manifestHash
  let lastScan = -Infinity
  let closed = false
  let needsSync = true
  const forced = new Set()
  let recoveryErrors
  try { recoveryErrors = runtime.recover() }
  catch (error) { runtime.close(); throw error }

  function currentManifest() {
    const next = readManifest()
    if (next.manifest.projectId !== initial.manifest.projectId) throw kernelError('PROJECT_CHANGED', 'Project manifest identity changed')
    return next
  }

  function sync({ force = false } = {}) {
    const directory = own(indexPath)
    for (const suffix of ['-wal', '-shm']) own(indexPath + suffix)
    const identity = matchingFileIdentity(directory)
    const sameIndex = index && identity !== null && identity === indexIdentity
    if (!force && !needsSync && sameIndex && Date.now() - lastScan < scanIntervalMs) return
    const next = currentManifest()
    manifest = next.manifest
    manifestHash = next.hash
    const domains = manifest.domains || []
    if (!sameIndex) {
      index?.close()
      index = undefined
      index = openIndex(root, directory, { read: indexRead })
      indexIdentity = matchingFileIdentity(directory)
    }
    index.sync({ domains, force: forced })
    forced.clear()
    needsSync = false
    lastScan = Date.now()
  }

  function chapterOrder(view) {
    if (view?.order) return view.order
    const file = optionalText(resolve(orderPath))
    const order = { data: file.text === null ? structuredClone(emptyOrder) : validateChapterOrder(parseJson(file.text, orderPath)), contentHash: file.contentHash }
    if (view) view.order = order
    return order
  }

  function chapter(id, view) {
    stableKey(id)
    const row = chapterOrder(view).data.chapters.find(entry => entry.chapterId === id)
    if (!row) throw kernelError('NOT_FOUND', 'Chapter ID not found', { chapterId: id })
    return row
  }

  function manuscriptLayout(text, relativePath) {
    const indentedTxt = /\.txt$/iu.test(relativePath) && /(?:^|\n)\u3000+[^\n]+(?:\r?\n\u3000+[^\n]+)+/u.test(text)
    return { format: indentedTxt ? 'indentedTxt' : /\.md$/iu.test(relativePath) ? 'markdown' : 'text',
      indentedTxt, newline: text.includes('\r\n') ? '\r\n' : '\n' }
  }

  function chapterText(relativePath, maxBytes) {
    const path = resolve(relativePath)
    if (maxBytes !== undefined) {
      check(Number.isSafeInteger(maxBytes) && maxBytes >= 1, 'maxBytes', 'expected a positive byte limit')
      let size
      try { size = statSync(path).size }
      catch (error) { if (error.code !== 'ENOENT') throw error }
      if (size > maxBytes) throw kernelError('FILE_TOO_LARGE', 'Manuscript exceeds byte limit', { maxBytes })
    }
    const file = optionalText(path)
    if (file.text === null) throw kernelError('NOT_FOUND', 'Manuscript file missing', { relativePath })
    return file
  }

  function viewText(view, path, maxBytes) {
    if (!view) return chapterText(path, maxBytes)
    if (!view.files.has(path)) view.files.set(path, chapterText(path, maxBytes))
    else if (maxBytes !== undefined) {
      check(Number.isSafeInteger(maxBytes) && maxBytes >= 1, 'maxBytes', 'expected a positive byte limit')
      if (Buffer.byteLength(view.files.get(path).text) > maxBytes) throw kernelError('FILE_TOO_LARGE', 'Manuscript exceeds byte limit', { maxBytes })
    }
    return view.files.get(path)
  }

  function readChapter(id, maxBytes, view) {
    const row = chapter(id, view)
    const file = viewText(view, row.relativePath, maxBytes)
    return { ...row, ...file, layout: manuscriptLayout(file.text, row.relativePath) }
  }

  function validateChapterTitle(title) {
    check(nonempty(title) && title.length <= 120 && !/[\r\n]/u.test(title), 'title', 'expected 1–120 characters on one line')
  }

  function createChapter(input, order = chapterOrder()) {
    const { chapterId = randomUUID(), title, text, afterChapterId } = input
    validateChapterTitle(title)
    stableKey(chapterId)
    textInput(text, 'text')
    const chapters = order.data.chapters
    const after = afterChapterId === undefined ? chapters.length - 1 : chapters.findIndex(row => row.chapterId === stableKey(afterChapterId))
    if (afterChapterId !== undefined && after < 0) throw kernelError('NOT_FOUND', 'Insertion chapter not found', { afterChapterId })
    if (chapters.some(row => row.chapterId === chapterId)) throw kernelError('CONFLICT', 'Chapter ID already exists', { chapterId })
    const layouts = chapters.map(row => {
      const file = optionalText(resolve(row.relativePath))
      return file.text === null ? null : manuscriptLayout(file.text, row.relativePath)
    }).filter(Boolean)
    const indented = layouts.filter(layout => layout.indentedTxt)
    const indentedTxt = indented.length > layouts.length / 2
    const newline = indented.filter(layout => layout.newline === '\r\n').length > indented.length / 2 ? '\r\n' : '\n'
    const relativePath = 'manuscript/' + chapterId + (indentedTxt ? '.txt' : '.md')
    const body = indentedTxt ? text.split(/\r?\n+/u).filter(line => line.trim()).map(line => '\u3000\u3000' + line.trimStart()).join(newline) : text
    const volumeId = chapters[after]?.volumeId
    const row = { chapterId, title, relativePath, ...(volumeId ? { volumeId } : {}) }
    chapters.splice(after + 1, 0, row)
    return withChapterNotes({
      changes: [{ relativePath, expectedHash: null, text: body }, { relativePath: orderPath, expectedHash: order.contentHash, text: asJson(order.data) }],
      result: { ...row, orderHash: fileHash(asJson(order.data)), contentHash: fileHash(body), layout: manuscriptLayout(body, relativePath) }
    }, { notes: input.notes ?? null, expectedNotesHash: null })
  }

  function readNarrative(kind) {
    check(NARRATIVE_KINDS.includes(kind), 'kind', 'unknown narrative kind')
    const path = 'narrative/' + kind + '.json'
    const file = optionalText(resolve(path))
    if (file.text === null) return { data: null, contentHash: null }
    const data = parseJson(file.text, path)
    validateNarrative(kind, data)
    return { data, contentHash: file.contentHash }
  }

  function preferences({ text, expectedHash, format } = {}, write = false) {
    if (write) {
      textInput(text, 'text')
      validateHash(expectedHash, { nullable: true })
      mkdirSync(userRoot, { recursive: true, mode: 0o700 })
    }
    let globalRoot
    try { globalRoot = realpathSync(userRoot) }
    catch (error) {
      if (error.code === 'ENOENT' && !write) return { text: null, contentHash: null }
      throw error
    }
    const path = kernelPath(globalRoot, preferencePath, { privateFile: true })
    if (!write) {
      const file = optionalText(path)
      return format === 'editor' ? { ...file, text: preferenceText(file.text) } : file
    }
    if (format === 'editor') text = retainPreferenceMarks(optionalText(path).text, text)
    publishFile(globalRoot, kernelPath(globalRoot, '.tmp', { privateFile: true }), { relativePath: preferencePath, expectedHash, text })
    return { contentHash: fileHash(text) }
  }

  function projectHealth() {
    return { project: structuredClone(manifest), contentHash: manifestHash, parseErrors: index.listErrors(),
      danglingRelations: index.listDanglingRelations(), pendingWrites: recoveryErrors }
  }

  function runQuery(operation, input, manuscriptView) {
    check(queryOps.has(operation), 'query', 'unknown query')
    if (operation === 'author.readPreferences') return preferences(input)
    if (operation.startsWith('asset.')) return queryAssets(root, currentManifest().manifest.projectId, operation, input)
    if (operation.startsWith('runtime.')) currentManifest()
    else sync({ force: operation === 'project.open' || operation === 'project.integrity' || input.force === true })
    const { chapterId, id, kind } = input
    switch (operation) {
      case 'project.open':
      case 'project.health': return projectHealth()
      case 'project.integrity': {
        const { pending, ...sqlite } = runtime.integrity()
        const missingItemFiles = []
        try {
          for (const row of chapterOrder().data.chapters) {
            if (!matchingFileIdentity(resolve(row.relativePath))) missingItemFiles.push({ itemId: row.chapterId, relativePath: row.relativePath })
          }
        } catch (error) {
          if (!index.listErrors().some(row => row.relativePath === orderPath)) throw error
        }
        return { ...projectHealth(), manifest: { valid: true, value: structuredClone(manifest) },
          sqlite, recoverableTransactions: pending, missingItemFiles }
      }
      case 'document.list':
        return index.documents().map(row => ({ ...row, title: posix.basename(row.id) }))
      case 'document.read': {
        validateHash(input.expectedHash)
        const doc = index.documents().find(row => row.id === id)
        check(doc, 'id', '资料已移除，请重新选择。', 'NOT_FOUND')
        const bytes = checkHash(resolve(doc.id), input.expectedHash, doc.id).bytes
        return { id, title: posix.basename(id), contentHash: input.expectedHash, base64: bytes.toString('base64') }
      }
      case 'manuscript.list': {
        const order = manuscriptView ? structuredClone(chapterOrder(manuscriptView)) : chapterOrder()
        for (const row of order.data.chapters) {
          if (input.metadata === true) Object.assign(row, index.chapterMetadata(row.relativePath) || { bytes: 0, contentHash: null })
          if (input.includeNotes === true) Object.assign(row, readChapterNotes(resolve, row.chapterId))
        }
        return order
      }
      case 'manuscript.read': {
        const file = readChapter(chapterId, input.maxBytes, manuscriptView)
        return input.includeNotes === true ? { ...file, ...readChapterNotes(resolve, chapterId) } : file
      }
      case 'manuscript.search': return searchManuscript(input, chapterOrder(manuscriptView).data.chapters, index,
        path => viewText(manuscriptView, path, 2 * 1024 * 1024).text)
      case 'assistant.checkTime': return checkStoryTime(input, key => readChapter(key, 2 * 1024 * 1024, manuscriptView))
      case 'assistant.continuity': return chapterContinuity(input, {
        ledger: readNarrative('ledger').data, chapters: chapterOrder(manuscriptView).data.chapters,
        readObject: index.getPublicObject,
        readChapter: key => readChapter(key, 2 * 1024 * 1024, manuscriptView)
      })
      case 'assistant.findSettings': return findAssistantSettings(index, input, readNarrative)
      case 'object.query': {
        const { q, type, domain, tag, status, name, exactName, visibleOnly, includeTotal, canonSearch, limit = 100, offset = 0 } = input
        for (const [field, value] of Object.entries({ q, domain, tag, name })) {
          if (value !== undefined) check(typeof value === 'string' && value.length <= 500, field, 'invalid query filter')
        }
        if (type !== undefined) check(WORLD_OBJECT_TYPES.includes(type), 'type', 'unknown type')
        if (status !== undefined) check(['canon', 'provisional', 'deprecated'].includes(status), 'status', 'unknown status')
        check(Number.isSafeInteger(limit) && limit >= 1 && limit <= 500, 'limit', 'expected 1–500')
        check(Number.isSafeInteger(offset) && offset >= 0 && offset <= 100000, 'offset', 'expected 0–100000')
        return index.query({ q: q?.trim(), type, domain, tag, status, name: name?.trim(), exactName: exactName === true,
          visibleOnly: visibleOnly === true, includeTotal: includeTotal === true, canonSearch: canonSearch === true, limit, offset })
      }
      case 'object.search': return searchWorldbook(index, manifest.projectId, input)
      case 'object.directory':
        check(input.scope === undefined || input.scope === 'nonCanonical', 'scope', 'invalid object directory scope')
        return index.directory(input.scope === 'nonCanonical')
      case 'object.get': {
        const { graphDepth = 1 } = input
        check(Number.isSafeInteger(graphDepth) && graphDepth >= 0 && graphDepth <= 3, 'graphDepth', 'expected 0–3')
        stableKey(id, { object: true })
        if (input.publicOnly === true) return index.getPublicObject(id)
        return index.getObject(id, graphDepth)
      }
      case 'narrative.read': return readNarrative(kind)
      case 'runtime.listSnapshots': return runtime.listSnapshots(stableKey(chapterId))
      case 'runtime.listReviews': return runtime.listReviews(stableKey(chapterId))
      case 'runtime.listDrafts':
        check(kind === undefined || kind === 'chapter-proposal', 'kind', 'invalid draft collection')
        return runtime.listDrafts(stableKey(chapterId), kind === 'chapter-proposal')
      case 'runtime.readReceipt': return runtime.readReceipt(stableKey(id))
      case 'runtime.readMemory': return runtime.memory.readMemory()
      case 'runtime.memoryHistory': return runtime.memory.history(input)
      case 'runtime.readSession': return runtime.readSession(stableKey(id), input.withVersion === true)
      case 'runtime.readEditReceipt': return runtime.readEditReceipt(editReceiptId(id))
      case 'review.context': return index.reviewContext()
    }
  }

  function objectWrite(operation, input) {
    const id = stableKey(operation === 'object.upsert' ? input.object?.id : input.id, { object: true })
    const paths = index.sourcePaths(id)
    if (paths.length > 1) throw kernelError('CONFLICT', 'Multiple files declare this ID', { id, paths })
    if (paths.length === 0 && operation !== 'object.upsert') throw kernelError('NOT_FOUND', 'Object ID not found', { id })
    const relativePath = paths[0] || posix.join('objects', id + '.md')
    const { expectedHash = null } = input
    validateHash(expectedHash, { nullable: operation === 'object.upsert' && !paths.length })
    let object = input.object
    if (operation === 'object.patch') {
      const { fields } = input
      check(record(fields) && Object.keys(fields).length && !('id' in fields || 'updatedAt' in fields), 'fields', 'invalid object patch')
      const source = checkHash(resolve(relativePath), expectedHash, relativePath)
      const parsed = parseWorldObject(decodeText(source.bytes), { domains: manifest.domains }).object
      if (parsed.id !== id) throw kernelError('CONFLICT', 'Object identity changed', { id })
      object = { ...parsed, ...fields, updatedAt: new Date().toISOString() }
      if (input.publicRelations === true && Array.isArray(fields.relations)) {
        const hidden = (parsed.relations || []).filter(edge => edge.covert ||
          (edge.confidence || 'established') !== 'established' || !index.isCanonical(edge.target))
        object.relations = [...hidden, ...fields.relations]
      }
    }
    const text = operation === 'object.delete' ? null : serializeWorldObject(object, { domains: manifest.domains })
    return { changes: [{ relativePath, expectedHash, text }], result: { id, relativePath, contentHash: text === null ? null : fileHash(text) } }
  }

  function prepareWrite(operation, input) {
    sync({ force: true })
    if (operation.startsWith('asset.')) return prepareAssetWrite(root, manifest.projectId, operation, input)
    if (operation === 'document.save') {
      const { id, expectedHash, text } = input
      check(isRelativePath(id) && id.startsWith('documents/') && /\.(?:txt|md|markdown|json)$/iu.test(id),
        'id', 'expected a text document in documents/')
      own(id)
      validateHash(expectedHash, { nullable: true })
      textInput(text, 'text')
      return { changes: [{ relativePath: id, expectedHash, text }], result: { relativePath: id, contentHash: fileHash(text) } }
    }
    if (operation === 'project.update') return prepareProjectUpdate(input, { manifest, chapterOrder, readNarrative })
    if (operation === 'assistant.commit') return prepareAssistantBatch(input, {
      projectId: manifest.projectId, chapterOrder, createChapter, editChapter, objectWrite, readNarrative, runtime
    })
    if (operation.startsWith('object.')) return objectWrite(operation, input)
    if (operation === 'manuscript.create') return createChapter(input)
    if (operation === 'narrative.save') {
      const { kind, data, expectedHash } = input
      validateHash(expectedHash, { nullable: true })
      validateNarrative(kind, data)
      if (kind === 'ledger') verifyLedgerChanges(readNarrative(kind).data, data, id => readChapter(id), index.getPublicObject)
      const text = asJson(data)
      return { changes: [{ relativePath: 'narrative/' + kind + '.json', expectedHash, text }], result: { kind, contentHash: fileHash(text) } }
    }
    return editChapter(operation, input, chapterOrder())
  }

  function editChapter(operation, input, order) {
    const { chapterId, expectedHash, title, expectedTitle } = input
    validateHash(expectedHash)
    stableKey(chapterId)
    const position = order.data.chapters.findIndex(row => row.chapterId === chapterId)
    if (position < 0) throw kernelError('NOT_FOUND', 'Chapter ID not found', { chapterId })
    const row = order.data.chapters[position]
    if (input.expectedPath !== undefined && input.expectedPath !== row.relativePath) {
      throw kernelError('CONFLICT', 'Chapter binding changed since reading', { chapterId, actualPath: row.relativePath })
    }
    const removing = operation === 'manuscript.delete'
    const text = !removing && input.keepText === true ? chapterText(row.relativePath).text : input.text
    if (!removing) textInput(text, 'text')
    if (removing || title !== undefined || expectedTitle !== undefined) {
      validateChapterTitle(expectedTitle)
      if (expectedTitle !== row.title) throw kernelError('CONFLICT', 'Chapter title changed since reading', { chapterId, actualTitle: row.title })
    }
    if (title !== undefined) validateChapterTitle(title)
    const rename = title !== undefined && title !== row.title
    const changes = [{ relativePath: row.relativePath, expectedHash, text: removing ? null : text }]
    if (removing || rename) {
      if (removing) order.data.chapters.splice(position, 1)
      else row.title = title
      changes.push({ relativePath: orderPath, expectedHash: order.contentHash, text: asJson(order.data) })
    }
    const contentHash = removing ? null : fileHash(text)
    return withChapterNotes({ snapshotChapterId: removing || contentHash !== expectedHash ? chapterId : undefined, changes,
      result: { ...row, contentHash, ...(changes.length > 1 ? { orderHash: fileHash(changes[1].text) } : {}) } }, input, removing)
  }

  function runCommand(operation, input) {
    check(commandOps.has(operation), 'command', 'unknown command')
    if (operation === 'author.savePreferences') return preferences(input, true)
    if (['runtime.saveMemory', 'runtime.importMemoryHistory', 'runtime.rollbackMemoryImport'].includes(operation)) {
      return runtime.exclusive(() => {
        currentManifest()
        if (operation === 'runtime.saveMemory') return runtime.memory.saveMemory(input, (previous, next) =>
          publishPreferenceChanges(manifest.projectId, previous, next, preferences))
        if (operation === 'runtime.importMemoryHistory') return runtime.memory.importHistory(input)
        return runtime.memory.rollback(input)
      })
    }
    if (operation === 'runtime.captureSnapshot') return runtime.exclusive(() => {
      sync({ force: true })
      const { chapterId, label = '' } = input
      check(typeof label === 'string' && label.length <= 120, 'label', 'expected at most 120 characters')
      const { contentHash, text } = readChapter(chapterId)
      return runtime.captureSnapshot({ chapterId, hash: contentHash, text, label })
    })
    if (['runtime.saveDraft', 'runtime.clearDraft', 'runtime.deleteSnapshot'].includes(operation)) return runtime.exclusive(() => {
      const { chapterId, id, payload } = input
      stableKey(chapterId)
      stableKey(id)
      currentManifest()
      if (operation === 'runtime.clearDraft') return runtime.clearDraft({ chapterId, id })
      if (operation === 'runtime.deleteSnapshot') return runtime.deleteSnapshot({ chapterId, id })
      const target = chapter(chapterId)
      check(record(payload), 'payload', 'expected a draft object')
      if (payload.kind === 'chapter-proposal') {
        validateHash(payload.contentHash)
        checkHash(resolve(target.relativePath), payload.contentHash, target.relativePath)
      }
      const json = JSON.stringify(payload)
      check(json.length <= 8 * 1024 * 1024, 'payload', 'draft exceeds size limit', 'FILE_TOO_LARGE')
      return runtime.saveDraft({ chapterId, id, payload: json })
    })
    if (operation === 'index.rebuild') return runtime.exclusive(() => {
      currentManifest()
      index?.close()
      index = undefined
      for (const suffix of ['', '-wal', '-shm']) {
        try { unlinkSync(own(indexPath + suffix)) }
        catch (error) { if (error.code !== 'ENOENT') throw error }
      }
      sync({ force: true })
      return projectHealth()
    })
    if (operation === 'runtime.appendReview' || operation === 'runtime.saveSession') return runtime.exclusive(() => {
      currentManifest()
      check(record(input.payload), 'payload', 'expected an object')
      if (operation === 'runtime.saveSession') {
        validateHash(input.expectedHash, { nullable: true })
        const payload = JSON.stringify(input.payload)
        check(payload.length <= 32 * 1024 * 1024, 'payload', 'session exceeds size limit', 'FILE_TOO_LARGE')
        return runtime.saveSession({ id: stableKey(input.id), payload, expectedHash: input.expectedHash })
      }
      const { chapterId, contentHash, payload } = input
      validateHash(contentHash)
      const file = chapter(chapterId).relativePath
      const source = checkHash(resolve(file), contentHash, file)
      const verified = buildVerifiedReview(decodeText(source.bytes), payload.findings)
      check(nonempty(payload.runtime) && payload.runtime.length <= 60, 'runtime', 'expected review source')
      const saved = { file, runtime: payload.runtime, ...verified }
      return { ...runtime.appendReview({ chapterId, contentHash, payload: saved }), ...saved }
    })
    const result = runtime.commit(operation, () => prepareWrite(operation, input))
    needsSync = true
    if (result.relativePath) forced.add(result.relativePath)
    for (const path of result.paths || []) forced.add(path)
    if (operation.startsWith('manuscript.')) forced.add(orderPath)
    if (result.chapterId && 'notesHash' in result) forced.add(notesPath(result.chapterId))
    if (operation === 'narrative.save') forced.add('narrative/' + input.kind + '.json')
    try {
      runtime.exclusive(() => sync({ force: true }))
      recoveryErrors = runtime.recover()
      return { ...result, indexUpdated: true }
    } catch {
      // The file and receipt have committed. Retrying the write would hide
      // that success behind an outdated expectedHash; leave sync pending instead.
      return { ...result, indexUpdated: false }
    }
  }

  function call(run, operation, input) {
    try {
      if (closed) throw kernelError('PROJECT_CLOSED', 'Kernel has closed')
      check(record(input), 'input', 'expected an object')
      return { ok: true, value: run(operation, input) }
    } catch (error) {
      return { ok: false, error: { code: typedErrors.has(error.code) ? error.code : 'IO_FAILED', message: error.message,
        ...(error.details || error.field ? { details: error.details || { field: error.field } } : {}) } }
    }
  }

  return Object.freeze({
    // A turn can retain its own reads in process. The view never comes from a
    // serialized IPC request and is not part of any project or runtime table.
    query: (operation, input = {}, manuscriptView) => call((op, args) => runtime.exclusive(() => runQuery(op, args, manuscriptView)), operation, input),
    command: (operation, input = {}) => call(runCommand, operation, input),
    close() {
      if (closed) return
      closed = true
      try { index?.close() }
      finally { runtime.close() }
    }
  })
}
