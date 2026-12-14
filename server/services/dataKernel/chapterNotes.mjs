import { isWorldObjectId } from '@pinax/core/domain/worldObjectContract'
import { check, nonempty, parseJson, record, validateHash } from './contracts.mjs'
import { decodeText, fileHash, readFileState } from './files.mjs'

export const notesPath = id => 'narrative/chapters/' + id + '.json'
const rows = ['annotations', 'outlineItems', 'sceneAnchors']
const fields = new Set(['schemaVersion', 'chapterId', 'manuscriptHash', 'units', ...rows])
const validId = value => nonempty(value) && value.length <= 256

function requireNotes(ok, field) {
  check(ok, field, 'invalid chapter notes', 'INVALID_CHAPTER_NOTES')
}

export function validateNotes(notes, chapterId) {
  requireNotes(record(notes) && notes.schemaVersion === 1 && notes.chapterId === chapterId &&
    Object.keys(notes).every(key => fields.has(key)), 'chapterId')
  validateHash(notes.manuscriptHash)
  const references = []
  for (const field of rows) {
    const ids = new Set()
    requireNotes(Array.isArray(notes[field]), field)
    for (const row of notes[field]) {
      requireNotes(record(row) && validId(row.id) && !ids.has(row.id), field)
      ids.add(row.id)
      if (field === 'annotations') {
        requireNotes(!row.chapterId || row.chapterId === chapterId, 'annotations.chapterId')
        continue
      }
      const source = { sourceKind: field === 'sceneAnchors' ? 'scene' : 'outline', sourceId: chapterId + ':' + row.id }
      references.push({ ...source, targetKind: 'chapter', targetId: chapterId })
      if (field !== 'sceneAnchors') continue
      requireNotes(validId(row.unitId), 'sceneAnchors.unitId')
      const targets = [row.locationId, row.viewpointCharacterId].filter(id => id !== undefined && id !== '')
      for (const key of ['presentCharacterIds', 'plannedCharacterIds']) {
        if (row[key] === undefined) continue
        requireNotes(Array.isArray(row[key]), key)
        for (const id of row[key]) targets.push(id)
      }
      for (const targetId of new Set(targets)) {
        requireNotes(isWorldObjectId(targetId), 'sceneAnchors.targetId')
        references.push({ ...source, targetKind: 'object', targetId })
      }
    }
  }
  requireNotes(Array.isArray(notes.units), 'units')
  const unitIds = new Set(), nodeIds = new Set()
  for (const unit of notes.units) {
    requireNotes(record(unit) && Object.keys(unit).every(key => ['id', 'nodes'].includes(key)) &&
      validId(unit.id) && !unitIds.has(unit.id) && Array.isArray(unit.nodes) && unit.nodes.length, 'units')
    unitIds.add(unit.id)
    for (const id of unit.nodes) {
      requireNotes(validId(id) && !nodeIds.has(id), 'units.nodes')
      nodeIds.add(id)
    }
  }
  return references
}

export function readChapterNotes(resolve, chapterId) {
  const relativePath = notesPath(chapterId)
  try {
    const { bytes, hash } = readFileState(resolve(relativePath))
    if (!bytes) return { notes: null, notesHash: null }
    const notes = parseJson(decodeText(bytes), relativePath)
    validateNotes(notes, chapterId)
    return { notes, notesHash: hash }
  } catch (error) {
    // Never substitute an empty writable record for a broken file.
    return { notesError: { relativePath, code: error.code || 'INVALID_CHAPTER_NOTES' } }
  }
}

export function withChapterNotes(prepared, input, removing = false) {
  if (!removing && input.notes === undefined) return prepared
  const { chapterId, contentHash } = prepared.result
  const expectedHash = removing && input.expectedNotesHash === undefined ? null : input.expectedNotesHash
  validateHash(expectedHash, { nullable: true })
  const relativePath = notesPath(chapterId)
  let text = null
  if (!removing && input.notes !== null) {
    requireNotes(record(input.notes), 'notes')
    const notes = { ...input.notes, schemaVersion: 1, chapterId, manuscriptHash: contentHash }
    validateNotes(notes, chapterId)
    text = JSON.stringify(notes, null, 2) + '\n'
  }
  prepared.changes.push({ relativePath, expectedHash, text })
  prepared.result.notesHash = text === null ? null : fileHash(text)
  return prepared
}
