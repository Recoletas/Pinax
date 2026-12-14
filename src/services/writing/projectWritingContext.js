import { composeWritingContext } from '../../../shared/projectWritingContext.mjs'
import { formatStyleProfile } from './authorStyleProfile.js'
import { readWritingLedger } from '../worldbook/settlementLedger.js'

export * from '../../../shared/projectWritingContext.mjs'

export function buildProjectWritingContext({ book, worldbook, ...options } = {}) {
  const bound = book?.worldbookId && String(worldbook?.id || '') === String(book.worldbookId)
  const entries = bound ? worldbook.entries ?? [] : []
  const { data, contentHash } = readWritingLedger(book, entries)
  const result = composeWritingContext({
    ...options, book, entries, ledger: data,
    styleProfile: book?.styleProfile ? formatStyleProfile(book) : ''
  })
  if (contentHash !== undefined) result.dependencyRevisions['author-note:ledger:' + book.id] = contentHash ?? 'absent'
  return result
}
