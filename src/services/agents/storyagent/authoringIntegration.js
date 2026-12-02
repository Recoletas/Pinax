import { acknowledgeAssistantReview } from '@pinax/core'
import { entryDetailsText } from '../../../../shared/assistantEntryDetails.js'
import { buildProjectWritingContext, formatProjectWritingContext } from '../../writing/projectWritingContext.js'
import { isForeshadowLedgerEntry } from '../../worldbook/settlementService.js'
import { worldbookFoundation } from '../../worldbook/worldbookFoundation.js'
import { matchWorldbookEntries } from '../../worldbook/worldbookContextBuilder.js'
import { assistantProjectState } from '../authoring/assistantSuggestions.js'
import { compileLexiconPrompt } from '../../../../shared/lexiconFileContract.js'
import { readLocalRuleFilesForBook, readLocalLexiconForBook } from '../../localMirrorSettings.js'
import { assertAssistantPermission, normalizeAssistantPermission } from '../../../../shared/assistantPermission.js'
import { requestAssistantPolicy } from './assistantPolicyClient.js'
import { withWritingBooksLock } from '../../storage/writingBooksLock.js'
import { withAssistantEditLock } from '../../storage/assistantEditLock.js'
import { persistAssistantEdits, withAssistantJournalLock } from '../../storage/assistantEditJournal.js'
import { getItem, STORAGE_KEYS } from '../../../composables/useStorage.js'
import { buildAssistantWorkspaceItems } from './assistantWorkspaceContext.js'
import { createStoryAgentEngine } from './agentEngine.js'
import { getChapterMarkdown, getWritingBlockAtPosition, getWritingDocumentNodes } from '../../writing/writingDocumentSchema.js'
import { resolveAssistantEditReview } from '../authoring/assistantEditReviewState.js'

import { locateAssistantChapterEdit } from '../authoring/assistantChangeDiff.js'

export function refreshAssistantChapterAnchors(proposal, book, selectedChanges) {
  const selected = new Set(selectedChanges.map(change => change.changeId))
  const changes = proposal.changes.map(change => {
    if (!selected.has(change.changeId) || change.kind !== 'chapter' || change.field !== 'content' || !change.anchor?.nodeId) return change
    const chapter = book.chapters?.find(item => String(item.id) === change.targetId)
    const document = chapter?.editorDocument
    if (!document || getWritingDocumentNodes(document).some(({ node }) => node.attrs.nodeId === change.anchor.nodeId)) return change
    const location = locateAssistantChapterEdit(getChapterMarkdown(chapter), change)
    if (location < 0) return change
    const block = getWritingBlockAtPosition(document, location)
    return { ...change, anchor: { ...change.anchor, nodeId: block?.nodeId || '', unitId: block?.unitId || '' } }
  })
  return { ...proposal, changes }
}

export function createAuthoringStoryAgent({ projectId, getBook, getChapter, getWorldbook, readWorldbookSnapshot, getLiveText, getLiveDocument, getSelection, getNotes, getOutline, persistCurrent, readBooks, saveBooks, publishBooks, readDesktopAssistantChapter, persistDesktopAssistantEdit, protectCurrent, protectChanges, observeAdoption, publishWorldbook, publishRepository, generateNarrative } = {}) {
  let bridge
  let currentPermission = null
  let permissionEpoch = 0
  const loadBridge = async () => {
    if (!bridge) {
      const { createPiNarrativeAgentBridge } = await import('./piNarrativeAgentBridge.js')
      bridge = createPiNarrativeAgentBridge()
    }
    return bridge
  }
  const lazyBridge = Object.fromEntries(['run', 'resume', 'cancel', 'compact', 'waitForTaskIdle', 'healthz', 'tasks'].map(name => [name, async (...args) => (await loadBridge())[name](...args)]))
  const context = (bookId, { text = '' } = {}) => {
    const book = getBook?.()
    if (String(book?.id || '') !== String(bookId || '')) throw new Error('作品已切换，请重新发送。')
    const chapter = getChapter?.()
    const linked = getWorldbook?.()
    const world = book.worldbookId && String(linked?.id || '') === String(book.worldbookId) ? linked : null
    const item = (entry, type) => ({ id: String(entry.id), title: entry.title || entry.name || '未命名', type, text: String(entry.text ?? entry.content ?? ''), summary: String(type === 'chapter' ? entry.text ?? entry.content ?? '' : entry.summary || entry.content || entry.text || ''), aliases: [...new Set([...(Array.isArray(entry.keys) ? entry.keys : []), ...(Array.isArray(entry.aliases) ? entry.aliases : [])])], sourceRefs: [`${type}:${entry.id}`] })
    const manuscriptItems = [...(book.chapters || [])].sort((a, b) => Number(String(b.id) === String(chapter?.id)) - Number(String(a.id) === String(chapter?.id))).map(entry => item({ ...entry, text: String(entry.id) === String(chapter?.id) ? getLiveText?.() : getChapterMarkdown(entry) }, 'chapter'))
    const books = (readBooks?.() || []).filter(item => item?.id)
    const workspaceBooks = [book, ...books.filter(item => String(item.id) !== String(book.id))]
    return {
      writingDirection: formatProjectWritingContext(buildProjectWritingContext({
        book, worldbook: world, chapterId: chapter?.id, nearby: text + '\n' + String(getLiveText?.() || '').slice(-1200)
      })),
      projectState: assistantProjectState({ book, worldbook: world, manuscriptText: getLiveText?.() }),
      worldFoundation: world ? worldbookFoundation(world).content : '',
      worldConstraints: matchWorldbookEntries({ worldbook: world, chatHistory: [{ role: 'user', content: `${getLiveText?.() || ''}\n${text}` }], includeStarterEntries: false })
        .filter(entry => ['rule', 'style', 'forbidden'].includes(String(entry.type || '').toLowerCase()))
        .map(entry => ({ id: entry.id, title: entry.name || entry.title, text: entry.content || '' })),
      manuscriptText: String(getLiveText?.() || ''),
      workspaceProjects: workspaceBooks.map(item => ({ id: String(item.id), title: item.title || '未命名作品' })),
      workspaceItems: buildAssistantWorkspaceItems(workspaceBooks, book.id, getChapterMarkdown, item => item.worldbookId ? (String(item.worldbookId) === String(world?.id) ? world : readWorldbookSnapshot?.(item.worldbookId)) : null),
      currentChapterId: String(chapter?.id || ''), selection: getSelection?.() || null,
      editBaseline: JSON.parse(JSON.stringify({ book: { ...book, chapters: (book.chapters || []).map(entry => String(entry.id) === String(chapter?.id) ? { ...entry, content: getLiveText?.() || '', editorDocument: getLiveDocument?.() || null } : entry) }, worldbook: world })),
      bookTitle: book.title || '', chapterTitle: chapter?.title || '', manuscriptTail: String(getLiveText?.() || '').slice(-2400),
      chapterEntries: manuscriptItems,
      manuscriptItems,
      worldEntries: (world?.entries || []).filter(entry => !isForeshadowLedgerEntry(entry)).map(entry => ({ ...item({ ...entry, text: [entry.content, entryDetailsText(entry)].filter(Boolean).join('\n\n') }, 'worldbook'), entryType: String(entry.type || '') })),
      sourceEntries: (world?.sourceDocuments || []).map(entry => item({ ...entry, content: entry.content || entry.contentPreview || '', title: entry.title || entry.sourceLabel }, 'source')),
      notesItems: (getNotes?.() || []).map(entry => item(entry, 'notes')),
      outlineItems: (getOutline?.() || []).map(entry => item({ ...entry, text: entry.intent || entry.summary || entry.description || entry.title }, 'outline'))
    }
  }
  const engine = createStoryAgentEngine({ bridge: lazyBridge, projectId, resolveContext: context, formatInstructions: '讨论与检索正常回答。正文、设定、大纲与标题修改都可以调用 submit_edit_proposals，查清目标与原文后直接提交修改。需要推演或长篇生成时可选择 generate_narrative_draft；根据作者要求选择，不强制推演。修改按本轮审阅或自动修改权限交付，不把聊天回答冒充已修改正文。' })
  return Object.freeze({
    ...engine,
    projectState() { return assistantProjectState({ book: getBook?.(), worldbook: getWorldbook?.(), manuscriptText: getLiveText?.() }) },
    permissionContext() {
      const destination = this.destination()
      if (!destination.bookId) throw new Error('请先打开作品。')
      return { bookId: destination.bookId, currentChapterId: destination.chapterId, kernel: { serialization: { blocks: [] } } }
    },
    chapterOptions() {
      return (getBook?.()?.chapters || []).map(chapter => ({ id: String(chapter.id), title: chapter.title || '未命名章节' }))
    },
    prepare(input) {
      const prepared = engine.prepare(input)
      if (typeof generateNarrative === 'function' && prepared.currentChapterId) prepared.kernel.serialization.blocks.push({ kind: 'assistant-narrative', title: '推演写作能力', text: '正文可直接通过 submit_edit_proposals 提交修改；generate_narrative_draft 是可选的推演与长篇生成能力，仅按任务需要使用。' })
      return prepared
    },
    async prepareNarrativeProposal(request, prepared, runId, signal) {
      if (typeof generateNarrative !== 'function' || !prepared.editBaseline || request?.targetId !== prepared.currentChapterId) throw new Error('本轮没有可执行的推演写作目标。')
      const changes = [{ kind: 'chapter', targetId: request.targetId, operation: request.operation, field: 'content', before: request.before, after: '', reason: request.instruction }]
      assertAssistantPermission(prepared.permission, changes, prepared.bookId)
      const generated = await generateNarrative({ request, prepared, signal })
      if (signal?.aborted) throw signal.reason || new DOMException('请求已停止', 'AbortError')
      if (this.destination().bookId !== prepared.bookId || this.destination().chapterId !== prepared.currentChapterId || currentPermission?.policyId !== prepared.permission.policyId || currentPermission?.revision !== prepared.permission.revision) throw new Error('作品或权限已变化，生成结果不能采用。')
      assertAssistantPermission(currentPermission, changes, prepared.bookId)
      const text = String(generated?.text || '').trim()
      if (!text || generated.adoptable === false) throw Object.assign(new Error('推演未返回可采用的正文。'), { generatedText: text })
      changes[0].after = text
      const proposal = await this.prepareProposal({ changes }, prepared, runId)
      proposal.narrativeReceipt = { manifestFingerprint: generated.contextManifest?.fingerprint || '', receipt: generated.contextReceipt || null }
      return proposal
    },
    async authorize(permission, sessionId, prepared, signal) {
      const epoch = ++permissionEpoch
      await loadBridge()
      if (epoch !== permissionEpoch) throw new Error('助手权限已更新。')
      const destination = this.destination()
      if (destination.bookId !== prepared.bookId) throw new Error('作品已切换，授权未建立。')
      const input = normalizeAssistantPermission(permission, { ...destination, chapterId: prepared.currentChapterId || destination.chapterId, sessionId })
      const policy = await requestAssistantPolicy('', { ...input, chapterId: prepared.currentChapterId || destination.chapterId }, { signal })
      if (epoch !== permissionEpoch) throw new Error('助手权限已更新。')
      if (destination.bookId !== this.destination().bookId) throw new Error('作品已切换，授权未建立。')
      currentPermission = policy
      prepared.permission = policy
      prepared.kernel.serialization.blocks.push({ kind: 'assistant-policy', title: '权限引用', text: JSON.stringify(policy) })
      return policy
    },
    revokePermission() {
      permissionEpoch++
      const previous = currentPermission; currentPermission = null
      if (previous) void requestAssistantPolicy('revoke', previous).catch(() => {})
    },
    chapterUndoTarget(proposal) {
      const destination = this.destination()
      if (!destination.chapterId || destination.bookId !== proposal?.bookId) return null
      const receipts = (proposal.receipt?.changes || []).filter(change =>
        change.kind === 'chapter' && change.field === 'content' && change.targetId === destination.chapterId)
      const last = receipts.at(-1)
      if (!last || String(getLiveText?.() || '') !== last.applied) return null
      return {
        adoptedAt: last.adoptedAt || proposal.receipt.adoptedAt || 0,
        changeIds: last.adoptionId ? receipts.filter(change => change.adoptionId === last.adoptionId).map(change => change.changeId) : [last.changeId]
      }
    },
    destination: () => ({ bookId: String(getBook?.()?.id || ''), chapterId: String(getChapter?.()?.id || '') }),
    async enrichPrepared(prepared, { text, signal }) {
      const [rules, lexicon] = await Promise.all([
        readLocalRuleFilesForBook(prepared.bookId), readLocalLexiconForBook(prepared.bookId)
      ])
      if (signal?.aborted) throw signal.reason || new Error('请求已取消')
      const ruleText = rules.files.map(item => `【${item.name}】\n${String(item.content || '')}`).join('\n\n')
      const lexiconText = compileLexiconPrompt(lexicon.lexicon)
      if (ruleText || lexiconText) prepared.kernel.serialization.blocks.push({ kind: 'local-rules', title: '作者词汇与本地约束', text: [ruleText, lexiconText].filter(Boolean).join('\n\n') })
      const documents = prepared.editBaseline?.worldbook?.sourceDocuments || []
      if (!documents.some(document => document.chunkIds?.length)) return prepared
      const { retrieveAssistantSourceChunks } = await import('./assistantSourceRetrieval.js')
      const pinnedDocumentIds = (prepared.pinnedRefs || []).filter(ref => ref.type === 'source').map(ref => String(ref.sourceDocumentId || ref.id))
      const sources = await retrieveAssistantSourceChunks(documents, [text, prepared.manuscriptTail].filter(Boolean).join('\n'), { signal, pinnedDocumentIds })
      // Retrieval already happened for the assistant catalogue. Reuse these
      // frozen excerpts for writing even when the model does not call lookup.
      prepared.writingReferences = sources.filter(source => source.pinned || source.score > 0)
      prepared.index.byDomain.world = [...prepared.index.byDomain.world.filter(item => item.type !== 'source').slice(0, 96), ...sources]
      return prepared
    },
    captureDesktopEdit(bookId, chapterId, preference, sessionId) {
      const book = getBook?.()
      if (String(book?.id || '') !== bookId || this.destination().chapterId !== chapterId) throw new Error('正文或作品已切换。')
      const snapshot = JSON.parse(JSON.stringify(book))
      const target = snapshot.chapters.find(item => String(item.id) === chapterId)
      if (!target) throw new Error('当前章节已不存在。')
      const liveText = getLiveText?.()
      if (typeof liveText === 'string') {
        target.content = liveText
        target.editorDocument = getLiveDocument?.() || null
      }
      return {
        bookId, chapterId,
        permission: normalizeAssistantPermission(preference, { bookId, chapterId, sessionId }),
        editBaseline: { book: snapshot, worldbook: null }
      }
    },
    async prepareDesktopProposal(changes, prepared, runId) {
      if (this.destination().bookId !== prepared.bookId) throw new Error('作品已切换。')
      assertAssistantPermission(prepared.permission, changes, prepared.bookId)
      const chapters = prepared.editBaseline.book.chapters
      for (const chapterId of new Set(changes.map(change => change.targetId))) {
        if (chapterId === prepared.chapterId || chapterId === this.destination().chapterId) continue
        const index = chapters.findIndex(chapter => String(chapter.id) === chapterId)
        const chapter = index >= 0 && readDesktopAssistantChapter?.(prepared.bookId, chapterId)
        if (!chapter) throw new Error('未能载入待修改的原稿章节。')
        chapters[index] = chapter
      }
      const { prepareLocatedDesktopEdits } = await import('./assistantEditTransaction.js')
      const proposal = prepareLocatedDesktopEdits(changes, { ...prepared.editBaseline, runId })
      return { ...proposal, permission: prepared.permission }
    },
    async prepareProposal(input, prepared, runId) {
      const { prepareAssistantProposal } = await import('./assistantEditTransaction.js')
      if (!prepared.editBaseline) throw new Error('本轮缺少编辑基线。')
      assertAssistantPermission(prepared.permission, input.changes, prepared.bookId)
      const proposal = prepareAssistantProposal(input, { ...prepared.editBaseline, runId })
      assertAssistantPermission(prepared.permission, proposal.changes, prepared.bookId)
      return { ...proposal, permission: prepared.permission }
    },
    applyProposal(proposal, options = {}) { return withAssistantEditLock(() => this.commitProposal(proposal, options)) },
    async commitProposal(proposal, { undo = false, discard = false, changeIds = null, acknowledge = null } = {}) {
      const { applyAssistantProposal, selectAssistantProposalChanges } = await import('./assistantEditTransaction.js')
      const rawReceipt = getItem(`assistant_edit_receipt:${proposal.id}`, null)
      const savedReceipt = rawReceipt ? resolveAssistantEditReview(rawReceipt) : null
      const receiptStillCurrent = () => JSON.stringify(getItem(`assistant_edit_receipt:${proposal.id}`)) === JSON.stringify(rawReceipt)
      const receiptChanged = () => ({ ok: false, error: '这组修改已在其他窗口处理，请刷新后继续。' })
      const saveReview = next => withAssistantJournalLock(() => {
        if (String(getBook?.()?.id) !== proposal.bookId) return { ok: false, error: '作品已切换，请返回原作品。' }
        if (!receiptStillCurrent()) return receiptChanged()
        persistAssistantEdits([{ key: `assistant_edit_receipt:${proposal.id}`, after: next }], proposal.id)
        Object.assign(proposal, next)
        return { ok: true, status: next.status, ...(next.reviewStatus ? { reviewStatus: next.reviewStatus } : {}) }
      })
      if (savedReceipt && JSON.stringify(savedReceipt.changes) !== JSON.stringify(proposal.changes)) return receiptChanged()
      const resolvingConflict = acknowledge?.action === 'resolve-conflict'
      let executionProposal = proposal
      if (resolvingConflict && acknowledge.reconsiderDiscarded) {
        if (undo || discard) return { ok: false, error: '重新处理建议不能与撤销同时执行。' }
        const { reconsiderDiscardedAssistantChanges } = await import('./assistantEditConflict.js')
        executionProposal = reconsiderDiscardedAssistantChanges(proposal, changeIds)
      }
      if (acknowledge && !resolvingConflict) {
        if (String(getBook?.()?.id) !== proposal.bookId) return { ok: false, error: '作品已切换，请返回原作品。' }
        let next
        try {
          next = acknowledgeAssistantReview({ ...proposal, reviewedTargets: savedReceipt?.reviewedTargets || proposal.reviewedTargets || [] }, acknowledge)
        } catch (error) { return { ok: false, error: error.message } }
        return saveReview(next)
      }
      if (discard) {
        const result = applyAssistantProposal(proposal, { book: getBook(), worldbook: getWorldbook(), discard: true, changeIds })
        const next = { ...proposal, changes: result.proposalChanges, status: result.status }
        return saveReview(next)
      }
      const selectedChanges = undo ? (proposal.receipt?.changes || []).filter(change => !changeIds || changeIds.includes(change.changeId)) : selectAssistantProposalChanges(executionProposal, changeIds)
      const book = getBook?.()
      if (String(book?.id) !== proposal.bookId) return { ok: false, error: '作品已切换，请返回原作品。' }
      if ((!undo && !['pending', 'partial'].includes(executionProposal.status)) || (undo && !proposal.receipt?.changes?.length)) return { ok: false, error: '建议状态已变化。' }
      const authorized = currentPermission
      if (!undo && !discard) {
        if (!currentPermission || currentPermission.sessionId !== proposal.permission?.sessionId) return { ok: false, error: '请在原会话重新授权后采用修改。' }
        const policy = await requestAssistantPolicy('check', currentPermission)
        if (String(getBook?.()?.id) !== proposal.bookId || currentPermission?.revision !== policy.revision) return { ok: false, error: '授权或作品已变化，修改未应用。' }
        const selected = selectAssistantProposalChanges(executionProposal, changeIds)
        assertAssistantPermission(policy, selected, proposal.bookId)
      }
      let resolveConflicts
      if (resolvingConflict) {
        if (undo || discard) return { ok: false, error: '冲突处理不能与撤销同时执行。' }
        resolveConflicts = (await import('./assistantEditConflict.js')).resolveAssistantConflicts
      }
      return withAssistantJournalLock(() => {
        if (String(getBook?.()?.id) !== proposal.bookId || (!undo && currentPermission !== authorized)) {
          return { ok: false, error: '授权或作品已变化，修改未应用。' }
        }
        if (!receiptStillCurrent()) return receiptChanged()
        const mayPublishBook = selectedChanges.some(change => change.kind === 'chapter' || change.kind === 'outline')
          || !book.worldbookId || (undo && proposal.receipt?.createdWorldbook)
        if (mayPublishBook && !persistCurrent?.()) return { ok: false, error: '当前稿件尚未保存。' }
        const latest = readBooks()
        const targetBook = latest.find(item => String(item.id) === proposal.bookId)
        if (!targetBook) return { ok: false, error: '作品已移除，未写入修改。' }
        const linked = targetBook.worldbookId && (readWorldbookSnapshot ? readWorldbookSnapshot(targetBook.worldbookId) : getWorldbook?.())
        const target = { book: targetBook, worldbook: linked && String(linked.id) === String(targetBook.worldbookId) ? linked : null }
        if (resolveConflicts) executionProposal = resolveConflicts(executionProposal, acknowledge.resolutions, target, changeIds)
        if (!undo) executionProposal = refreshAssistantChapterAnchors(executionProposal, targetBook, selectedChanges)
        const result = applyAssistantProposal(executionProposal, { ...target, undo, discard, changeIds })
        const nextBooks = latest.map(item => String(item.id) === proposal.bookId ? result.book : item)
        const usesWorldbook = (undo ? selectedChanges : result.changes).some(change => change.kind === 'worldbook')
        const undoneIds = new Set(selectedChanges.map(change => change.changeId))
        const adoptedAt = Date.now()
        const adoptionId = undo ? '' : globalThis.crypto.randomUUID()
        const receiptChanges = undo
          ? (proposal.receipt.changes || []).filter(change => !undoneIds.has(change.changeId))
          : [...(proposal.receipt?.changes || []), ...result.changes.map(change => ({ ...change, adoptionId, adoptedAt }))]
        const receipt = { proposalId: proposal.id, changes: receiptChanges, createdWorldbook: result.createdWorldbook || proposal.receipt?.createdWorldbook,
          worldbookId: result.book.worldbookId, adoptedAt: undo ? proposal.receipt.adoptedAt : adoptedAt }
        const reviewedTargets = (savedReceipt?.reviewedTargets || proposal.reviewedTargets || []).filter(key => !result.changes.some(change => key === `${change.kind}:${change.targetId}`))
        const nextProposal = { ...executionProposal, changes: result.proposalChanges, status: result.status, receipt, reviewedTargets }
        const writesBook = selectedChanges.some(change => ['chapter', 'outline'].includes(change.kind)) || String(result.book.worldbookId || '') !== String(targetBook.worldbookId || '')
        const writes = writesBook ? [{ key: STORAGE_KEYS.WRITING_BOOKS, after: nextBooks }] : []
        if (usesWorldbook) {
          if (result.worldbook) result.worldbook.pendingFileSync = true
          const id = result.worldbook?.id || proposal.receipt?.worldbookId || proposal.worldbookId
          writes.push({ key: `worldbook_${id}`, after: result.worldbook })
          const index = (getItem('worldbooks_index', []) || []).filter(item => String(item.id) !== String(id))
          if (result.worldbook) index.push({ id, name: result.worldbook.name, entryCount: result.worldbook.entries.length, updatedAt: result.worldbook.updatedAt })
          writes.push({ key: 'worldbooks_index', after: index })
        }
        writes.push({ key: `assistant_edit_receipt:${proposal.id}`, after: nextProposal })
        if (!undo && protectChanges?.(result.protectionSnapshots, proposal.id) === false) return { ok: false, error: '修改前的版本未能保存，建议已保留。' }
        const commit = () => persistAssistantEdits(writes, proposal.id)
        if (proposal.desktopManuscript && writesBook) {
          if (!persistDesktopAssistantEdit) throw new Error('原稿写入通道不可用，修改建议已保留。')
          persistDesktopAssistantEdit(targetBook, result.book, selectedChanges, commit)
        } else commit()
        Object.assign(proposal, nextProposal)
        if (writesBook) {
          publishRepository?.(nextBooks)
          publishBooks(nextBooks, this.destination().chapterId || result.changes.find(change => change.kind === 'chapter' && change.created)?.targetId || '', { preserveViewport: proposal.desktopManuscript })
        }
        if (usesWorldbook) publishWorldbook?.(result.worldbook)
        return { ok: true, receipt, status: proposal.status }
      })
    },
    async adopt(message) {
      const destination = this.destination()
      if (message?.projectId !== destination.bookId || message?.chapterId !== destination.chapterId || !destination.chapterId) return { ok: false, error: '请回到生成时的章节后采纳。' }
      if (message.status !== 'completed' || !message.text?.trim()) return { ok: false, error: '只有完整完成的回答可以采纳。' }
      const { adoptStoryAgentTextToChapter } = await import('./adoptToChapter.js')
      const result = await withWritingBooksLock(() => {
        const now = this.destination()
        if (now.bookId !== destination.bookId || now.chapterId !== destination.chapterId) return { ok: false, error: '章节已切换，尚未采纳。' }
        if (!persistCurrent?.()) return { ok: false, error: '当前文稿未能保存，尚未采纳。' }
        const latest = readBooks()
        const targetBook = latest.find(book => String(book.id) === destination.bookId)
        const targetChapter = targetBook?.chapters?.find(chapter => String(chapter.id) === destination.chapterId)
        if (!targetChapter) return { ok: false, error: '当前章节已移除，尚未采纳。' }
        const next = adoptStoryAgentTextToChapter({ books: latest, ...destination, text: message.text, sourceId: message.id })
        if (!next.ok) return { ...next, error: next.reason === 'already-imported' ? '这段文字已采纳。' : '当前章节无法接收这段文字。' }
        const protection = protectCurrent?.(message.id, targetChapter)
        if (protection?.ok === false) return { ok: false, error: '采纳前的版本未能保存，尚未采纳。' }
        if (!saveBooks(next.books)?.ok) return { ok: false, error: '文稿保存失败，尚未采纳；回答仍在对话中。' }
        publishBooks(next.books, destination.chapterId)
        return next
      })
      if (!result.ok) return result
      let warning = ''
      if (observeAdoption) {
        try { await observeAdoption({ text: message.text, unitId: result.unitId, bookId: destination.bookId, chapterId: destination.chapterId }) }
        catch { warning = '正文已保存，现场状态将在稍后刷新。' }
      }
      return { ok: true, unitId: result.unitId, ...(warning ? { warning } : {}) }
    }
  })
}
