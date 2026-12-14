import { sha256HexOfText } from '@pinax/core/domain/contentHash'
import { withLedgerDb } from '../memory/ledger/ledgerDb'
import { queryFacts } from '../memory/ledger/queryFacts'
import { appendEvidence, createProposal, retractFact } from '../memory/ledger/factLedger'

function checked(result) {
  if (!result.ok || result.suppressed) throw new Error(result.reason || '候选已被拒绝')
  return result
}

export function submitEvidencedCandidate(db, scope, evidenceInput, proposalInput) {
  return db.transaction('rw', ['factProposals', 'evidenceSnapshots', 'rejectionMarks', 'factVersions'], async () => {
    const { evidence } = checked(await appendEvidence(db, { ...evidenceInput, scope }))
    return checked(await createProposal(db, { ...proposalInput, scope, evidenceIds: [evidence.id] }))
  })
}

export async function readSettlementHeads(bookId) {
  if (!bookId) return []
  return withLedgerDb(async db => {
    const scope = { domain: 'book', bookId }
    const items = []
    let cursor = null
    do {
      const page = checked(await queryFacts(db, { scope, limit: 100, cursor }))
      if (page.completeness === 'partial-scan-limit') throw new Error('正式事实超过可核对范围')
      items.push(...page.items.map(({ factVersionId, factKey, subjectLabel, predicate, object }) => ({ factVersionId, factKey, subjectLabel, predicate, object })))
      cursor = page.nextCursor
    } while (cursor)
    return items
  })
}

export async function applyChapterFactChange({ bookId, chapter, source }, candidate) {
  const scope = { domain: 'book', bookId }
  return withLedgerDb(async db => {
    if (candidate.action === 'retire-fact') {
      return checked(await retractFact(db, { scope, factKey: candidate.head.factKey, expectedHead: candidate.head.factVersionId,
        commandId: 'settlement-retire:' + candidate.head.factVersionId, actorRef: 'chapter-settlement', reason: candidate.quote }))
    }
    return submitEvidencedCandidate(db, scope,
      { sourceKind: 'chapter-quote', sourceId: chapter, sourceRevision: sha256HexOfText(source), quote: candidate.quote },
      { subjectKey: candidate.subject, subjectLabel: candidate.subject, predicate: candidate.predicate, object: candidate.object, origin: 'ai' })
  })
}
