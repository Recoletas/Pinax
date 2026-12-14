import { createWritingDocument, getChapterDocument, getWritingDocumentMarkdown, validateWritingDocument } from './writingDocumentSchema.js'

const fields = ['annotations', 'outlineItems', 'sceneAnchors']
const rows = (chapter, key) => chapter?.[key] || []

// Keep the unit/node IDs that the notebook gave a paragraph when it was
// edited. Re-parsing Markdown alone would derive new IDs from its text.
export function hydrateChapterNotes(chapter, file) {
  const notes = file.notes
  chapter.kernelNotesHash = file.notesHash
  if (file.notesError) chapter.kernelNotesError = file.notesError
  else delete chapter.kernelNotesError
  for (const field of fields) chapter[field] = rows(notes, field)
  const doc = getChapterDocument(chapter) || createWritingDocument(chapter.content)
  // A chapter's first save needs the same baseline as subsequent edits.
  // Do not replace a raw source that cannot be projected byte-for-byte.
  if (!chapter.editorDocument && getWritingDocumentMarkdown(doc) === chapter.content) {
    chapter.editorDocument = doc
    chapter.editorDocumentSchemaVersion = doc.schemaVersion
  }
  if (!notes?.units.length || notes.manuscriptHash !== file.contentHash) return
  const nodes = doc.content.flatMap(unit => unit.content)
  if (nodes.length !== notes.units.reduce((sum, unit) => sum + unit.nodes.length, 0)) return
  let position = 0
  const content = notes.units.map((unit, index) => {
    const base = doc.content[index] || doc.content[0]
    return { ...base, attrs: { ...base.attrs, unitId: unit.id },
      content: unit.nodes.map(nodeId => {
        const node = nodes[position++]
        return { ...node, attrs: { ...node.attrs, nodeId } }
      }) }
  })
  const restored = { ...doc, content }
  if (!validateWritingDocument(restored).valid || getWritingDocumentMarkdown(restored) !== chapter.content) return
  chapter.editorDocument = restored
  chapter.editorDocumentSchemaVersion = restored.schemaVersion
}

export function chapterNotesEdit(original, edited, textChanged) {
  const different = fields.some(key => JSON.stringify(rows(original, key)) !== JSON.stringify(rows(edited, key)))
  const empty = fields.every(key => !rows(edited, key).length)
  if (!different && (!textChanged || empty)) return {}
  if (original?.kernelNotesError) throw new Error('无法保存章内资料，请检查 ' + original.kernelNotesError.relativePath)
  const expectedNotesHash = original?.kernelNotesHash ?? null
  if (empty) return { expectedNotesHash, notes: null }
  const doc = getChapterDocument(edited) || createWritingDocument(edited.content)
  const units = doc.content.map(unit => ({ id: unit.attrs.unitId, nodes: unit.content.map(node => node.attrs.nodeId) }))
  const notes = Object.fromEntries(fields.map(key => [key, rows(edited, key)]))
  // The sync IPC serializer cannot clone a nested reactive Vue proxy.
  return { expectedNotesHash, notes: JSON.parse(JSON.stringify({ ...notes, units })) }
}

export function singleChangedChapter(before, after) {
  if (!before || before.storage !== 'data-kernel' || before.id !== after?.id ||
      before.chapters.length !== after.chapters.length) return null
  const ignored = new Set(['chapters', 'updatedAt'])
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (!ignored.has(key) && !same(before[key], after[key])) return null
  }
  let changed = null
  for (const [index, row] of before.chapters.entries()) {
    const edited = after.chapters[index]
    if (edited.id !== row.id) return null
    if (!same(row, edited)) {
      if (changed) return null
      changed = row
    }
  }
  return changed
}
