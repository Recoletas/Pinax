import { loadWritingBooksSnapshot } from '../../writing/writingBooksRepository.js'
import { buildProjectWritingContext, formatProjectWritingContext, normalizeWritingDirection } from '../../writing/projectWritingContext.js'
import { isForeshadowLedgerEntry } from '../../worldbook/settlementService.js'

function projectBook(projectId) {
  return loadWritingBooksSnapshot().find(book => String(book.id) === String(projectId))
}

export function readBookWritingDirection(book) {
  return book ? { ...book, ...normalizeWritingDirection(projectBook(book.id)) } : null
}

export function readProjectWritingContext(projectId, worldbook, chapterId, nearby = '') {
  return buildProjectWritingContext({ book: projectBook(projectId), worldbook, chapterId, nearby })
}

export function readChapterWritingDirection(projectId, worldbook, chapterId, markdown, cursor) {
  const nearby = String(markdown || '').slice(Math.max(0, cursor - 900), cursor + 200)
  return formatProjectWritingContext(readProjectWritingContext(projectId, worldbook, chapterId, nearby))
}

export function writingWorldbookSettings(entries) {
  return (entries || []).filter(entry => !isForeshadowLedgerEntry(entry))
}
