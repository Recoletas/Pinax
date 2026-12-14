import { WRITING_LANGUAGES } from '../../../shared/writingLanguage.js'
import { check, nonempty, record, validateChapterOrder, validateHash, validateNarrative, validateProjectManifest } from './contracts.mjs'
import { fileHash } from './files.mjs'

const domains = ['manifest', 'order', 'direction', 'outline']
const properties = ['name', 'description', 'manuscriptLanguage']

export function prepareProjectUpdate(input, { manifest, chapterOrder, readNarrative }) {
  const changes = []
  const result = { paths: [] }
  check(Object.keys(input).length > 0 && Object.keys(input).every(key => domains.includes(key)), 'project', 'expected project edits')
  for (const [kind, edit] of Object.entries(input)) {
    check(record(edit), kind, 'expected an edit')
    validateHash(edit.expectedHash, { nullable: kind !== 'manifest' })
    let data, relativePath
    if (kind === 'manifest') {
      const { fields } = edit
      check(record(fields) && Object.keys(fields).length && Object.keys(fields).every(key =>
        properties.includes(key) && typeof fields[key] === 'string'), kind, 'invalid metadata fields')
      if ('name' in fields) check(nonempty(fields.name) && fields.name.length <= 200 && !/[\r\n]/u.test(fields.name), 'name', 'expected a title')
      if ('manuscriptLanguage' in fields) check(WRITING_LANGUAGES.includes(fields.manuscriptLanguage), 'manuscriptLanguage', 'invalid language')
      data = validateProjectManifest({ ...manifest, ...fields, updatedAt: new Date().toISOString() })
      relativePath = '.pinax/project.json'
    } else if (kind === 'order') {
      const { chapterIds } = edit
      data = chapterOrder().data
      const byId = new Map(data.chapters.map(row => [row.chapterId, row]))
      check(Array.isArray(chapterIds) && chapterIds.length === byId.size && new Set(chapterIds).size === byId.size &&
        chapterIds.every(id => byId.has(id)), 'chapterIds', 'reordering must retain every chapter exactly once')
      data.chapters = chapterIds.map(id => byId.get(id))
      validateChapterOrder(data)
      relativePath = 'manuscript/order.json'
    } else {
      // A damaged narrative file is reported independently by the catalog.
      // Never replace that file with the editor's empty fallback.
      readNarrative(kind)
      validateNarrative(kind, edit.data)
      data = edit.data
      relativePath = 'narrative/' + kind + '.json'
    }
    const text = JSON.stringify(data, null, 2) + '\n'
    changes.push({ relativePath, text, expectedHash: edit.expectedHash })
    result.paths.push(relativePath)
    result[kind + 'Hash'] = fileHash(text)
  }
  return { changes, result }
}
