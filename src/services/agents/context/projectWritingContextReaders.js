import { isReferenceOnlyQuestion } from '../../writing/authorStyleProfile.js'
import { loadWritingBooksSnapshot } from '../../writing/writingBooksRepository.js'
import { priorText, buildProjectWritingContext, formatProjectWritingContext, normalizeWritingDirection } from '../../writing/projectWritingContext.js'
import { readAuthorPreferences } from '../../writing/assistantPersonalization.js'
export { writingWorldbookSettings } from '../../../../shared/projectWritingContext.mjs'

function projectBook(projectId) {
  return loadWritingBooksSnapshot().find(book => String(book.id) === String(projectId))
}

export function readBookWritingDirection(book) {
  if (!book) return null
  const saved = projectBook(book.id)
  return { ...book, ...normalizeWritingDirection(saved || book), styleProfile: saved ? saved.styleProfile : book.styleProfile }
}

export function readProjectWritingContext(projectId, worldbook, chapterId, nearby = '') {
  return buildProjectWritingContext({ book: projectBook(projectId), worldbook, chapterId, nearby, authorPreferences: readAuthorPreferences().map(row => row.content) })
}

export function readChapterWritingDirection(projectId, worldbook, chapterId, markdown, cursor, question = '') {
  if (isReferenceOnlyQuestion(question)) return ''
  return formatProjectWritingContext(readProjectWritingContext(projectId, worldbook, chapterId, priorText(markdown, cursor)))
}
