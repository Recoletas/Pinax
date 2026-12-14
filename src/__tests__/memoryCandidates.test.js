import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { STORAGE_KEYS } from '@/composables/useStorage'
import {
  batchUpdateMemoryCandidateScope,
  batchArchiveMemoryCandidates,
  buildScopedMemoryContext,
  buildScopedMemoryRecallContext,
  rankScopedActiveMemoryCandidates,
  MEMORY_RECALL_PREVIEW_LIMIT,
  archiveMemoryCandidate,
  confirmMemoryCandidate,
  createMemoryContentHash,
  createMemoryCandidate,
  findDuplicateMemoryCandidate,
  invalidateMemoryBySource,
  listScopedActiveMemoryCandidates,
  listMemoryCandidates,
  queueMemoryCandidate,
  rejectMemoryCandidate,
  mergeMemoryCandidateConflicts,
  replaceMemoryCandidateConflicts,
  restoreMemoryCandidate,
  supersedeMemoryCandidates,
  updateMemoryCandidate
} from '@/services/memory/memoryCandidates'
import { deriveMemoryImportance } from '@/services/memory/memoryImportance'
import { historicalCandidatePatch, validateMemoryHistory } from '@/services/memory/memoryHistoryStore'
import { rankMemoryCandidates } from '@/services/memory/memoryRetrieval'
import {
  isMemorySourceCurrent,
  memorySourceKey
} from '@/services/memory/memoryProvenance'
import { createMemoryRecallReceipt, inspectMemoryCapacity } from '@/services/experimental/memoryReceipt'
import {
  deriveMemoryFromDelta,
  runObserverMemoryDerivation
} from '@/services/agents/observers/authoringObserverDerivation'
import { createAuthoringObserverScheduler } from '@/services/agents/observers/authoringObserverScheduler'
import { isExtractionJobSuperseded, readOrderedExtractionRevision } from '@/services/memory/extraction/extractionRunner'
import { validateMemoryExtractionResponse } from '@/services/memory/extraction/structuredExtraction'
import { recoverExtractionEvidence } from '@/services/memory/extraction/extractionClaimSemantics'

const key = STORAGE_KEYS.MEMORY_CANDIDATES
const project = { scope: 'project', scopeId: 'project-1', kind: 'project-fact' }
const session = { scope: 'session', scopeId: 'session-1', kind: 'plot-event' }
const preference = { scope: 'global-author', kind: 'author-preference' }

function seed(...records) {
  localStorage.setItem(key, JSON.stringify(records))
}

beforeEach(() => localStorage.removeItem(key))

describe('memory candidates', () => {
  it('notifies once per saved candidate and separates a duplicate, a similar fact and a conflict', () => {
    const events = vi.spyOn(window, 'dispatchEvent')
    onTestFinished(() => events.mockRestore())
    const add = (content, options) => queueMemoryCandidate({ ...project, content, ...options })
    const content = '旧书店在西街。'
    const { candidate } = add(content, { derivedBy: 'prose-commit' })
    expect(candidate).toMatchObject({ status: 'pending', syncStatus: 'pending', contentHash: createMemoryContentHash(content) })
    expect(events.mock.lastCall[0].detail).toMatchObject({ id: candidate.id, attention: false, conflictCount: 0 })
    const before = localStorage.getItem(key)
    events.mockClear()
    expect(add(' 旧书店 在 西街 ')).toMatchObject({ queued: false, reason: 'exact-duplicate', duplicateOf: candidate.id })
    expect(events).not.toHaveBeenCalled()
    expect(localStorage.getItem(key)).toBe(before)

    const active = createMemoryCandidate({ ...project, status: 'active', content })
    seed(active)
    expect(findDuplicateMemoryCandidate({ ...candidate, id: 'new' }, [candidate, active]).id).toBe(active.id)
    expect(add('旧书店在西街附近。').candidate).toMatchObject({ similarTo: active.id, conflictsWith: [] })
    expect(add(content, { scopeId: 'project-2' }).candidate).toMatchObject({ duplicateOf: '', similarTo: '', conflictsWith: [] })
    const conflict = add('旧书店已经搬到东街。', { derivedBy: 'boundary' })
    expect(conflict.candidate.conflictsWith).toEqual([active.id])
    expect(events.mock.lastCall[0].detail).toMatchObject({ id: conflict.candidate.id, attention: true, conflictCount: 1 })

    events.mockClear()
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota-exceeded') })
    onTestFinished(() => write.mockRestore())
    expect(add('无法写入。')).toMatchObject({ queued: false, reason: 'storage-failed' })
    expect(events).not.toHaveBeenCalled()
  })

  it('edits, moves, confirms and restores the same records', () => {
    const dialogue = queueMemoryCandidate({
      ...session, type: 'dialogue',
      content: '林霁舰长沉声说：“所有人立刻撤离。”警报声在走廊里回荡，主角意识到舰桥即将失守，必须立刻选择路线。'
    }).candidate
    expect(listMemoryCandidates()[0].content).toBe('对话：林霁舰长：所有人立刻撤离。')
    const note = queueMemoryCandidate({ ...session, content: '旧内容' }).candidate
    const ids = [dialogue.id, note.id]
    expect(batchUpdateMemoryCandidateScope(ids, { scope: 'project' })).toMatchObject({ success: false, reason: 'missing-scope-id' })
    expect(batchUpdateMemoryCandidateScope(ids, project).updatedCount).toBe(2)
    expect(listMemoryCandidates({ scope: 'project', scopeId: project.scopeId })).toHaveLength(2)
    expect(updateMemoryCandidate(note.id, { content: dialogue.content }).duplicateOf).toBe(dialogue.id)
    expect(updateMemoryCandidate(note.id, { content: '作者偏好短句。', kind: preference.kind })).toMatchObject({
      content: '作者偏好短句。', kind: preference.kind
    })
    expect(batchUpdateMemoryCandidateScope([note.id], { scope: 'global-author' }).updatedCandidates[0])
      .toMatchObject({ scope: 'global-author', scopeId: '' })
    expect(confirmMemoryCandidate(note.id)).toMatchObject({ status: 'active', syncStatus: 'local-only' })
    expect(archiveMemoryCandidate(dialogue.id).candidate).toMatchObject({ status: 'stale', metadata: { previousStatus: 'pending' } })
    expect(restoreMemoryCandidate(dialogue.id).candidate.status).toBe('pending')
    expect(batchArchiveMemoryCandidates(ids).archivedCount).toBe(2)
    expect(restoreMemoryCandidate(note.id).candidate).toMatchObject({ status: 'active', metadata: { restoredStatus: 'active' } })
    expect(rejectMemoryCandidate(note.id)).toMatchObject({ status: 'rejected', syncStatus: 'local-only' })
  })

  it('keeps the previous revisions when replacing or merging an author preference', () => {
    for (const resolve of [replaceMemoryCandidateConflicts, mergeMemoryCandidateConflicts]) {
      const original = createMemoryCandidate({ ...preference, status: 'active', content: '作者偏好短句。' })
      seed(original)
      const { candidate } = queueMemoryCandidate({ ...preference, content: '作者偏好使用更完整的句子。' })
      expect(candidate.conflictsWith).toEqual([original.id])
      const { candidate: resolved } = resolve(candidate.id)
      expect(listMemoryCandidates({ status: 'active' }).map(item => item.id)).toEqual([resolved.id])
      expect(resolved.supersedes.sort()).toEqual([candidate.id, original.id].sort())
      expect(resolved.content).toContain(candidate.content)
      expect(resolved.content.includes(original.content)).toBe(resolve === mergeMemoryCandidateConflicts)
      const stale = listMemoryCandidates({ status: 'stale' })
      expect(stale.map(item => item.id).sort()).toEqual([candidate.id, original.id].sort())
      expect(stale.every(item => item.metadata.supersededBy === resolved.id)).toBe(true)
    }
  })

  it('deduplicates changed passages and preserves the original meaning of extracted quotes', async () => {
    const callbacks = []
    const run = vi.fn(async () => ({ status: 'completed' }))
    const scheduler = createAuthoringObserverScheduler({
      run,
      delayFn: (callback) => {
        callbacks.push(callback)
        return callback
      },
      cancelFn: vi.fn()
    })
    const payload = {
      documentId: 'doc-dedupe',
      documentRevision: 'doc-r7',
      text: '全文的旧内容。尾部新增了线索。',
      changedText: '尾部新增了线索。'
    }

    expect(scheduler.scheduleObservers(payload).accepted).toBe(true)
    expect(scheduler.scheduleObservers({
      ...payload,
      changedText: undefined,
      changedRanges: [{ text: '尾部新增了线索。' }]
    })).toMatchObject({ accepted: false, skipped: true, reason: 'duplicate-pending' })

    await callbacks[0]()
    expect(run).toHaveBeenCalledTimes(1)
    expect(scheduler.scheduleObservers({ ...payload })).toMatchObject({
      accepted: false,
      skipped: true,
      reason: 'duplicate-executed'
    })
    expect(scheduler.scheduleObservers({ ...payload, changedText: '尾部又新增了另一条线索。' }).accepted).toBe(true)
    scheduler.cancelAll()
    const fullText = '旧开头记载了无关天气。旧第二句仍是背景材料。林昭在尾声发现密室钥匙。'
    const changedText = '林昭在尾声发现密室钥匙。'
    const fromChangedText = deriveMemoryFromDelta({ text: fullText, changedText })
    expect(fromChangedText[0].text).toBe(changedText)

    const start = fullText.indexOf(changedText)
    const fromRange = deriveMemoryFromDelta({
      text: fullText,
      changedRanges: [{ start, end: start + changedText.length }]
    })
    expect(fromRange[0].text).toBe(changedText)
    expect(deriveMemoryFromDelta({ text: fullText, changedText: '' })).toEqual([])
    expect(deriveMemoryFromDelta({ text: fullText })[0].text).toBe('旧开头记载了无关天气。旧第二句仍是背景材料。')

    const skippedQueue = vi.fn(async () => ({
      success: false,
      queued: false,
      skipped: true,
      reason: 'exact-duplicate',
      candidate: { id: 'mem-existing' }
    }))
    const derivation = await runObserverMemoryDerivation({
      delta: {
        text: fullText,
        changedText,
        revision: 'doc-r7',
        sourceRefs: ['chapter:1']
      },
      projectId: 'project-1',
      queue: skippedQueue
    })
    expect(derivation.queued).toEqual([])
    expect(derivation.skipped[0]).toMatchObject({
      reason: 'exact-duplicate',
      candidateId: 'mem-existing'
    })
    const extraction = { id: 'new', projectId: 'book-1', sourceRefs: ['chapter:ch-1', 'unit:u-1'], sourceRevision: 'ch-1:doc-r1', revisionSeq: 1, createdAt: 20, status: 'queued' }
    const priorHash = { ...extraction, id: 'old-hash', sourceRevision: 'chapter:ch-1:gj-1qp81ao', revisionSeq: 81, createdAt: 10 }
    const newer = { ...extraction, id: 'newer', sourceRevision: 'ch-1:doc-r2', revisionSeq: 2, createdAt: 30 }
    expect(readOrderedExtractionRevision(priorHash.sourceRevision)).toBeNull()
    expect(readOrderedExtractionRevision('chapter:ch-1:70-8k5zc4')).toBeNull()
    expect(readOrderedExtractionRevision('ch-1:doc-r29')).toEqual({ namespace: 'ch-1:doc-r', sequence: 29 })
    expect(isExtractionJobSuperseded(extraction, [priorHash])).toBe(false)
    expect(isExtractionJobSuperseded(extraction, [newer])).toBe(true)
    for (const change of [
      { projectId: 'book-2' }, { sourceRefs: ['chapter:ch-2', 'unit:u-1'] },
      { sourceRefs: ['chapter:ch-1', 'unit:u-2'] }, { sourceRefs: ['chapter:ch-1', 'unit:u-1', 'unit:u-2'] },
      { sourceRefs: ['exploration:ch-1', 'unit:u-1'] }, { sourceRevision: 'ch-1:unit-r2' },
      { createdAt: 10 }, { status: 'cancelled' }, { status: 'source-changed' }
    ]) expect(isExtractionJobSuperseded(extraction, [{ ...newer, ...change }])).toBe(false)
    expect(isExtractionJobSuperseded(priorHash, [newer])).toBe(false)
    expect(isExtractionJobSuperseded({ ...extraction, sessionTag: 'runtime-1' }, [{ ...newer, createdAt: extraction.createdAt, sessionTag: 'runtime-1' }])).toBe(true)
    expect(isExtractionJobSuperseded({ ...extraction, sessionTag: 'runtime-1' }, [{ ...newer, createdAt: extraction.createdAt, sessionTag: 'runtime-2' }])).toBe(false)
    const cases = [
      ['林岚答应明早把信交给周渡。', '把信交给周渡', '交给', '信', 'positive'],
      ['周渡计划下周到访旧港。', '到访旧港', '到访', '旧港', 'positive'],
      ['林岚没有拿走钥匙。', '拿走钥匙', '拿走', '钥匙', 'negative'],
      ['如果拿到通行证，林岚就离开港口。', '离开港口', '离开', '港口', 'hedged'],
      ['据说林岚已经抵达北站。', '已经抵达北站', '抵达', '北站', 'report'],
      ['Lin promised to visit the port tomorrow.', 'visit the port', 'visited', 'port', 'positive'],
      ['林岚没有迟疑，把信交给周渡。', '把信交给周渡', '交给', '信', 'positive']
    ]
    for (const [sourceText, quote, predicate, object, polarity] of cases) {
      const guarded = validateMemoryExtractionResponse({ proposals: [{ subject: '林岚', predicate, object, quote, polarity }] }, { sourceText })
      expect(guarded.rejected).toEqual([])
      expect(guarded.proposals[0]).toMatchObject({ quote: sourceText, object: sourceText, predicate: `原文记载（${predicate}）` })
    }
    const sourceText = '林岚答应明早交信。第二天，林岚交信后离开了。'
    const quotedSource = '林岚说：“明早交信。”周渡离开了旧港。'
    expect(recoverExtractionEvidence('林岚说：“明早交信。”', quotedSource)).toBe('林岚说：“明早交信。”')
    expect(recoverExtractionEvidence('离开了旧港', quotedSource)).toBe('周渡离开了旧港。')
    expect(validateMemoryExtractionResponse({ proposals: [{ subject: '林岚', predicate: '交了', object: '信', quote: '交信' }] }, { sourceText }).rejected[0].reason).toBe('quote-context-ambiguous')
    for (const item of [
      { predicate: '答应交信', object: '明早', quote: '林岚答应明早交信。' },
      { predicate: '交信后离开了', object: '旧港', quote: '第二天，林岚交信后离开了。' }
    ]) {
      const kept = validateMemoryExtractionResponse({ proposals: [{ subject: '林岚', ...item }] }, { sourceText })
      expect(kept.proposals[0]).toMatchObject(item)
    }
  })

  it('recalls only accepted memories for the current book and bounds previews and per-scope results', () => {
    const scope = { authorId: 'author-1', projectId: project.scopeId, sessionId: session.scopeId }
    const active = (content, options = {}) => createMemoryCandidate({ ...session, status: 'active', content, ...options })
    const hidden = ['pending', 'rejected', 'stale'].map(status => active('旧书店传言 ' + status, { status }))
    const foreign = active('其他作品的资料。', { ...project, scopeId: 'project-2' })
    seed(...hidden, foreign)
    expect(buildScopedMemoryRecallContext(scope)).toMatchObject({ content: '', items: [] })

    const author = active('作者偏好短句。', { ...preference, scopeId: scope.authorId })
    const book = active('旧书店在西街。', project)
    const match = active('主角在旧书店遇见了林舟。', { confidence: 0.9, updatedAt: 1 })
    seed(...hidden, foreign, author, book, match)
    const visible = [author, book, match].map(item => item.content)
    expect(listScopedActiveMemoryCandidates(scope).map(item => item.content)).toEqual(visible)
    const context = buildScopedMemoryContext(scope)
    for (const content of visible) expect(context).toContain(content)
    expect(context).not.toMatch(/其他作品|旧书店传言/u)

    const unrelated = active('潮盐行会发出警告。', { confidence: 0.9, updatedAt: 20 })
    const weaker = active('主角在旧书店打听过林舟。', { confidence: 0.4, updatedAt: 99 })
    seed(...hidden, foreign, author, book, match, unrelated, weaker)
    const query = '旧书店 林舟'
    const ranked = rankScopedActiveMemoryCandidates({ ...scope, query })
    expect(ranked.queryTerms).toEqual(expect.arrayContaining(['旧书店', '林舟']))
    const sessionHits = ranked.items.filter(item => item.scope === 'session')
    expect(sessionHits[0].id).toBe(match.id)
    expect(sessionHits[0].score).toBeGreaterThan(sessionHits.find(item => item.id === unrelated.id).score)
    const recall = buildScopedMemoryRecallContext({ ...scope, query, limitPerScope: 1, maxItemChars: 32 })
    expect(recall.included.map(item => item.id).sort()).toEqual([author.id, book.id, match.id].sort())
    expect(recall.excluded.map(item => item.skipReason)).toEqual(['per-scope-cap', 'per-scope-cap'])
    expect(recall.items).toHaveLength(5)
    expect(recall.items.every(item => !('content' in item) && item.preview.length <= MEMORY_RECALL_PREVIEW_LIMIT + 1)).toBe(true)

    const longText = '钟楼调查员' + '非常'.repeat(120) + '。'
    seed(active(longText, { skipCompaction: true }))
    const longContext = buildScopedMemoryContext({ ...scope, maxItemChars: 180 })
    expect(longContext).toContain(longText.slice(0, 179))
    expect(longContext).not.toContain(longText.slice(0, 181))
  })
})

describe('memory schema and recall', () => {
  const ref = 'chapter:1:node:7'

  it('migrates legacy records and preserves authority, source and revision history', () => {
    const content = '林昭答应在天亮前返回。'
    for (const [status, authority] of [['pending', 'derived'], ['active', 'accepted'], ['stale', 'derived']]) {
      const record = createMemoryCandidate({ ...project, schemaVersion: 1, status, content, sourceRef: ref })
      expect(record, status).toMatchObject({ schemaVersion: 2, authority, sourceRef: ref, sourceRefs: [ref], sourceRevision: '', supersedes: [] })
    }
    expect(createMemoryCandidate({ ...project, status: 'active', content }).metadata.migrationWarning).toBe('missing-source-ref')
    expect(() => createMemoryCandidate({ status: 'active', authority: 'derived', content })).toThrow('MEMORY_SOURCE_REQUIRED')
    const record = createMemoryCandidate({
      ...project, content, status: 'active', authority: 'explicit-accepted', derivedBy: 'explicit',
      sourceRefs: [ref, ref, ''], sourceRevision: 'rev-2', importanceOverride: 1, supersedes: ['old', 'old'],
      recallCount: 3, lastRecalledAt: 12345
    })
    expect(record).toMatchObject({
      authority: 'accepted', derivedBy: 'explicit', sourceRefs: [ref], importanceOverride: 1,
      supersedes: ['old'], recallCount: 3, lastRecalledAt: 12345
    })
    seed({ ...project, id: 'old', schemaVersion: 1, status: 'active', content, sourceRef: ref })
    expect(listMemoryCandidates()[0]).toMatchObject({ authority: 'accepted', sourceRefs: [ref] })
    expect(JSON.parse(localStorage.getItem(key))[0].schemaVersion).toBe(2)
    seed({
      ...session, schemaVersion: 1, status: 'pending', metadata: { sourceType: 'event' },
      content: '小说体验事件：警报声在舰桥响起，红色灯光铺满金属墙壁，林霁舰长要求所有人撤离，主角意识到旧航道已经被封锁，只能寻找备用通道。'
    })
    expect(listMemoryCandidates()[0].content).not.toContain('小说体验事件')
  })

  const promise = {
    ...project, id: 'promise', kind: 'plot-event', content: '林昭答应在天亮前返回钟楼。',
    sourceRefs: [ref], sourceRevision: 'rev-1'
  }

  it('requires a source revision to confirm a derived fact and records the reversible change', () => {
    const missing = createMemoryCandidate({ ...promise, sourceRevision: '', status: 'pending', authority: 'derived' })
    seed(missing)
    expect(confirmMemoryCandidate(missing.id)).toBeNull()
    expect(replaceMemoryCandidateConflicts(missing.id)).toMatchObject({ success: false, reason: 'missing-source-provenance' })
    expect(listMemoryCandidates({ status: 'active' })).toHaveLength(0)

    seed(createMemoryCandidate({ ...promise, status: 'pending', authority: 'derived' }))
    expect(confirmMemoryCandidate(promise.id)).toMatchObject({ status: 'active', authority: 'accepted' })
    const history = JSON.parse(localStorage.getItem(key))[0]._historyPending
    const [baseline, revision] = validateMemoryHistory(history)
    expect(baseline.operation).toBe('legacy-baseline')
    expect(revision).toMatchObject({
      operation: 'revision', parentId: baseline.id, before: { status: 'pending' },
      after: { status: 'active' }, storyTime: { precision: 'unknown' }
    })
    expect(historicalCandidatePatch(revision)).toMatchObject({ status: 'pending', authority: 'derived' })
    expect(listMemoryCandidates()[0]).not.toHaveProperty('_historyPending')
    expect(() => validateMemoryHistory([...history, baseline])).toThrow()
  })

  it('commits a correction only in its own project and leaves the original intact if saving fails', () => {
    const original = createMemoryCandidate({ ...promise, status: 'active' })
    const correction = {
      ...project, kind: 'plot-event', content: '林昭改为在正午返回。',
      sourceRefs: ['chapter:2:node:3'], sourceRevision: 'rev-2', supersedes: [original.id]
    }
    seed(original)
    expect(supersedeMemoryCandidates({ ...correction, scopeId: 'project-2' }).success).toBe(false)
    expect(listMemoryCandidates({ status: 'stale' })).toHaveLength(0)
    const result = supersedeMemoryCandidates(correction)
    expect(result.candidate).toMatchObject({ status: 'active', supersedes: [original.id] })
    expect(listMemoryCandidates({ status: 'stale' })).toMatchObject([
      { id: original.id, metadata: { supersededBy: result.candidate.id } }
    ])

    const pending = createMemoryCandidate({ ...promise, status: 'pending', authority: 'derived' })
    seed(pending)
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota-exceeded') })
    onTestFinished(() => write.mockRestore())
    expect(replaceMemoryCandidateConflicts(pending.id)).toMatchObject({ success: false, reason: 'storage-failed' })
    expect(listMemoryCandidates()).toMatchObject([{ id: pending.id, status: 'pending' }])
  })

  it('invalidates outdated chapter facts but keeps the current revision and explicit author preferences', () => {
    const revised = { ...promise, id: 'current', sourceRevision: 'rev-2' }
    const prefs = { ...preference, id: 'author', content: '作者偏好短句。', derivedBy: 'explicit', sourceRefs: [ref] }
    const records = [
      createMemoryCandidate({ ...promise, status: 'active', authority: 'derived' }),
      createMemoryCandidate({ ...promise, status: 'active', authority: 'accepted', id: 'confirmed' }),
      createMemoryCandidate({ ...revised, status: 'active', authority: 'derived' }),
      createMemoryCandidate({ ...prefs, status: 'active', authority: 'accepted' })
    ]
    seed(...records)
    expect(memorySourceKey(ref, 'rev-2')).toBe('chapter:1:node:7@rev-2')
    expect(isMemorySourceCurrent(promise, { [ref]: 'rev-2' })).toBe(false)
    expect(isMemorySourceCurrent(revised, { [ref]: 'rev-2' })).toBe(true)
    const result = invalidateMemoryBySource({ sourceRef: ref, currentRevision: 'rev-2' })
    expect(result.staledIds.sort()).toEqual(['confirmed', 'promise'])
    expect(listMemoryCandidates({ status: 'active' }).map(item => item.id).sort()).toEqual(['author', 'current'])
    for (const item of listMemoryCandidates({ status: 'stale' })) {
      expect(item.metadata).toMatchObject({ previousStatus: 'active', staleReason: 'source-revision-changed' })
    }
  })

  it('ranks by relevance and the author’s priority, never by the number of past recalls', () => {
    const now = 1_700_000_000_000
    const first = { ...promise, status: 'active', authority: 'accepted', updatedAt: now, importance: 0.45 }
    const second = { ...first, id: 'later', content: '林昭答应在天亮前返回钟楼，另一句。', sourceRefs: ['chapter:1:node:2'] }
    const rank = (candidates, options) => rankMemoryCandidates({
      projectId: project.scopeId, sessionId: session.scopeId, query: '林昭 天亮', candidates, now, ...options
    })
    expect(rank([first, { ...second, recallCount: 999 }]).included[0].id).toBe(first.id)
    expect(rank([{ ...first, importanceOverride: 0 }, second]).included[0].id).toBe(second.id)
    expect(rank([first], { query: '' }).included).toEqual([])
    expect(rank([first], { currentRevisions: { [ref]: 'rev-2' } }).excluded[0].skipReason).toBe('source-stale')
    const many = Array.from({ length: 6 }, (_, i) => ({ ...first, id: 'fact-' + i, importance: i / 10 }))
    const results = rank(many)
    expect(results.included).toHaveLength(3)
    expect(results.excluded.map(item => item.skipReason)).toEqual(Array(3).fill('per-scope-cap'))

    const constraint = createMemoryCandidate({ ...project, kind: 'constraint', content: '角色绝不能知道真凶身份。' })
    const commitment = deriveMemoryImportance({ ...promise, signals: { explicitCommitment: true, independentSourceCount: 2 } })
    const guess = deriveMemoryImportance({ ...project, content: '也许门后有人。', signals: { inferenceOnly: true } })
    expect(guess).toBeLessThan(constraint.importance)
    expect(guess).toBeLessThan(commitment)
    expect(deriveMemoryImportance({ ...promise, override: 0.25 })).toBe(0.25)
  })

  it('keeps source IDs and reasons in the recall receipt without storing the question or the prose', () => {
    const query = '林昭为什么回来'
    const receipt = createMemoryRecallReceipt({
      requestId: 'req-1', taskId: 'authoring.continue', query,
      included: [{ ...promise, score: { relevance: 0.4, final: 0.66 } }],
      excluded: [{ id: 'other', content: '未选中的正文', skipReason: 'below-threshold' }]
    })
    expect(receipt).toMatchObject({
      queryChars: query.length,
      included: [{ id: promise.id, sourceRefs: [ref], score: { final: 0.66 }, reason: 'included' }],
      excluded: [{ id: 'other', skipReason: 'below-threshold' }]
    })
    const serialized = JSON.stringify(receipt)
    for (const raw of [query, promise.content, '未选中的正文']) expect(serialized).not.toContain(raw)
  })

  it('counts active and pending records in this project and never removes them at the soft limit', () => {
    const rows = [
      { ...promise, status: 'active' }, { ...promise, id: 'pending', status: 'pending' },
      { ...promise, id: 'old', status: 'stale' }, { ...promise, id: 'other', status: 'active', scopeId: 'project-2' }
    ]
    seed(...rows)
    const inspect = softLimit => inspectMemoryCapacity({ projectId: project.scopeId, softLimit })
    expect(inspect(2)).toMatchObject({ totalCount: 2, overLimit: false, action: 'none' })
    expect(inspect(1)).toMatchObject({ totalCount: 2, overLimit: true, action: 'review-required' })
    expect(JSON.parse(localStorage.getItem(key))).toEqual(rows)
  })
})
