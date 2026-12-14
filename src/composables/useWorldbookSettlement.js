import { computed, onBeforeUnmount, reactive, ref, shallowRef, watch, useTemplateRef } from 'vue'
import { tr } from '../i18n/index.js'
import { loadWritingBooksSnapshot } from '../services/writing/writingBooksRepository.js'
import {
  FORESHADOW_STATUSES, HANDOFF_MAX_ITEMS, HANDOFF_MIN_ITEMS,
  isChapterLedgerEntry, isCovertCardEntry, isForeshadowLedgerEntry,
  settlementFromTurn, parseForeshadowLedger
} from '../services/worldbook/settlementService'
import {
  chapterEvidence, chapterExcerptStart, confirmedSettlementHeads,
  readSettlementChapter, selectedFactEvidence, settlementReview
} from '../services/worldbook/settlementLedger.js'
import { useSettlementLedger } from './useSettlementLedger.js'
import { applyChapterFactChange, readSettlementHeads } from '../services/worldbook/chapterFactSettlement.js'
import { requestForeshadowProposals } from '../services/worldbook/foreshadowProposals.js'

export function useWorldbookSettlement({
  worldStore, editorTab, activeWorldbook, context, entries, splitKeywords, entryTypeLabel
}) {
  const settlementBusy = ref(false)
  const settlementError = ref('')
  const settlementMessage = ref('')
  const { ledger: settlementLedger, loadError: ledgerLoadError, load: readLedger, save: saveSettlement } =
    useSettlementLedger(worldStore, () => editorTab.value === 'settlement' ? activeWorldbook.value : null)
  const settlementSource = useTemplateRef('settlementSource')
  const chapterReview = shallowRef({ pending: [], records: [] })
  const chapterFactError = ref('')
  const factReviewLabels = {
    recheck: '本章已修改，原句仍可定位。', ambiguous: '原句重复，请在上方选中对应句子。',
    removed: '原句已删改，请在上方选中新的依据。', invalid: '原句位置不符，请重新选择。'
  }
  const pendingChapterFacts = computed(() => chapterReview.value.pending)
  const settlementNames = computed(() => new Map(entries.value.map(row => [row.id, row.name])))
  const newSettlementDraft = () => ({
    chapterId: '',
    chapterTitle: '',
    sourceRevision: '',
    sourceText: '',
    card: { summary: '', hook: '', newTermsText: '' },
    handoffText: '',
    characters: [],
    foreshadow: [],
    reveals: [],
    revealText: ''
  })
  const settlementDraft = reactive(newSettlementDraft())

  function reviewChapterFacts(source) {
    chapterFactError.value = ''
    chapterReview.value = { pending: [], records: [] }
    if (!settlementLedger.value?.chapters || !settlementDraft.chapterId) return
    try {
      chapterReview.value = settlementReview(settlementLedger.value, settlementDraft.chapterId, source)
    } catch (error) { chapterFactError.value = error.message }
  }

  watch(settlementLedger, () => reviewChapterFacts())

  watch(() => activeWorldbook.value?.id, () => {
    Object.assign(settlementDraft, newSettlementDraft())
    settlementMessage.value = ''
    settlementError.value = ''
  })
  const settlementHandoffMin = HANDOFF_MIN_ITEMS
  const settlementHandoffMax = HANDOFF_MAX_ITEMS
  const settlementForeshadowStatuses = FORESHADOW_STATUSES
  const handoffOutdated = computed(() => {
    if (!settlementDraft.chapterId) return false
    const card = settlementLedger.value?.cards.find(row => row.chapterId === settlementDraft.chapterId)
    return Boolean(card?.handoff && card.handoffRevision !== settlementDraft.sourceRevision)
  })

  function selectSettlementChapter() {
    settlementMessage.value = ''
    settlementError.value = ''
    const chapter = settlementLedger.value.chapters.find(row => row.id === settlementDraft.chapterId)
    settlementDraft.chapterTitle = chapter?.title || ''
    settlementDraft.sourceRevision = ''
    settlementDraft.sourceText = ''
    settlementDraft.characters = []
    settlementDraft.foreshadow = []
    settlementDraft.reveals = []
    settlementDraft.revealText = ''
    const card = settlementLedger.value.cards.find(row => row.chapterId === chapter?.id)
    settlementDraft.card = { summary: card?.summary || '', hook: card?.hook || '', newTermsText: card?.newTerms?.join('、') || '' }
    settlementDraft.handoffText = card?.handoff?.join('\n') || ''
    if (chapter) loadSettlementChapter()
    else reviewChapterFacts()
  }

  function reloadLedger() {
    foreshadowRequest?.abort()
    foreshadowReview.value = null
    readLedger()
    if (settlementLedger.value?.chapters) selectSettlementChapter()
  }

  function loadSettlementChapter() {
    settlementDraft.sourceRevision = ''
    chapterReview.value = { pending: [], records: [] }
    try {
      const file = readSettlementChapter(settlementDraft.chapterId)
      settlementDraft.sourceText = file.text
      settlementDraft.sourceRevision = file.contentHash
      reviewChapterFacts(file)
      settlementError.value = ''
    } catch (error) { setSettlementError(error.message) }
  }

  function captureSettlementSelection() {
    const { selectionStart, selectionEnd } = settlementSource.value
    return selectedFactEvidence(settlementDraft.chapterId, settlementDraft.sourceText, selectionStart, selectionEnd)
  }

  function saveChapterRecord(changes, message) {
    return runSettlementWrite('更新章节记录', changes, ['facts'], () => setSettlementMessage(message))
  }

  function resolveChapterFact(row, action) {
    let evidence = row.evidence
    if (!evidence && action !== 'dismiss') {
      try {
        evidence = captureSettlementSelection()
      } catch (error) { return setSettlementError(error.message) }
    }
    const includeSharedKnowledge = row.sharedEvents.length > 0
    const message = includeSharedKnowledge ? '已确认原句及见闻。' : action === 'dismiss' ? '候选已移除。' : '已确认章节事实。'
    return saveChapterRecord({ fact: { id: row.id, action, includeSharedKnowledge }, evidence }, message)
  }
  const foreshadowReview = shallowRef(null)
  const foreshadowPending = ref(false)
  const foreshadowActionLabels = { summary: '章摘', 'add-fact': '候选事实', 'retire-fact': '撤回正式事实', plant: '埋设', advance: '推进', resolve: '回收' }
  let foreshadowRequest
  onBeforeUnmount(() => foreshadowRequest?.abort())

  watch(() => [activeWorldbook.value?.id, settlementDraft.chapterId, settlementDraft.chapterTitle, settlementDraft.sourceText], () => {
    foreshadowReview.value = null
    foreshadowRequest?.abort()
  })

  async function generateForeshadowProposals() {
    const worldbookId = activeWorldbook.value.id
    const chapter = settlementDraft.chapterTitle.trim()
    const source = settlementDraft.sourceText
    const controller = new AbortController()
    foreshadowRequest = controller
    foreshadowPending.value = true
    settlementError.value = ''
    settlementMessage.value = ''
    try {
      const linked = loadWritingBooksSnapshot().filter(book => book.worldbookId === worldbookId)
      const bookId = String(context.value?.bookId || (linked.length === 1 ? linked[0].id : ''))
      const snapshot = settlementLedger.value
      const chapterSource = snapshot.chapters ? readSettlementChapter(settlementDraft.chapterId) : null
      const start = chapterSource ? chapterExcerptStart(chapterSource, source) : null
      const heads = chapterSource
        ? confirmedSettlementHeads(snapshot, settlementDraft.chapterId)
        : await readSettlementHeads(bookId)
      const items = await requestForeshadowProposals({ bookId, heads,
        chapter, source, ledger: snapshot.foreshadowText, signal: controller.signal
      })
      if (controller.signal.aborted) return
      if (chapterSource) for (const item of items) item.evidence = chapterEvidence(chapterSource, source, item, start)
      foreshadowReview.value = { worldbookId, bookId, chapter, source, items, snapshot, summary: settlementDraft.card.summary }
      if (!items.length) setSettlementMessage(tr('没有可核实的伏笔变动。'))
    } catch (error) {
      if (!controller.signal.aborted) setSettlementError(error.message)
    } finally {
      if (foreshadowRequest === controller) {
        foreshadowPending.value = false
        foreshadowRequest = null
      }
    }
  }

  function dismissForeshadow(candidate) {
    const review = foreshadowReview.value
    foreshadowReview.value = { ...review, items: review.items.filter(item => item.key !== candidate.key) }
  }

  async function acceptForeshadow(candidate) {
    const review = foreshadowReview.value
    if (!review || settlementBusy.value || review.worldbookId !== activeWorldbook.value?.id
        || review.chapter !== settlementDraft.chapterTitle.trim() || review.source !== settlementDraft.sourceText) return
    settlementBusy.value = true
    try {
      const { evidence } = candidate
      const ledger = review.snapshot
      let result
      if (candidate.action === 'summary') {
        if (review.summary !== settlementDraft.card.summary) throw new Error(tr('章摘已编辑，请重新生成提议。'))
        result = await saveSettlement({ chapterTitle: review.chapter, chapterId: settlementDraft.chapterId, evidence,
          chapterCard: { summary: candidate.content } }, ['chapterCard'], ledger)
        if (!result.results.chapterCard?.ok || result.results.chapterCard.skipped) throw new Error('章摘未写入，请检查已有章卡。')
        settlementDraft.card.summary = candidate.content
      } else if (candidate.after) {
        const before = parseForeshadowLedger(foreshadowLedgerText.value).find(row => row.fid === candidate.after.fid) ?? null
        if (JSON.stringify(before) !== JSON.stringify(candidate.before)) throw new Error(tr('这条伏笔已变化，请重新生成提议。'))
        result = await saveSettlement({ foreshadow: [candidate.after], evidence }, ['foreshadow'], ledger)
      } else if (evidence) {
        result = await saveSettlement({ fact: candidate, evidence }, ['facts'], ledger)
      } else {
        await applyChapterFactChange(review, candidate)
      }
      if (foreshadowReview.value === review) {
        if (result && settlementLedger.value) review.snapshot = settlementLedger.value
        dismissForeshadow(candidate)
      }
      if (review.worldbookId === activeWorldbook.value?.id) setSettlementMessage(result?.indexUpdated === false ? '已保存，索引尚未更新。' : '已保存。')
    } catch (error) {
      if (review.worldbookId === activeWorldbook.value?.id) setSettlementError(error.message)
    } finally {
      settlementBusy.value = false
    }
  }
  const settlementCharacterOptions = computed(() => entries.value
    .filter((entry) => !isChapterLedgerEntry(entry) && !isForeshadowLedgerEntry(entry) && !isCovertCardEntry(entry))
    .map((entry) => ({ value: entry.id, label: `${entry.name || tr('未命名条目')}（${entryTypeLabel(entry.type)}）` })))
  const chapterLedgerText = computed(() => settlementLedger.value?.chapterText || '')
  const foreshadowLedgerText = computed(() => settlementLedger.value?.foreshadowText || '')
  const covertEntries = computed(() => entries.value.filter(isCovertCardEntry))
  const settlementHandoffItems = computed(() => settlementDraft.handoffText
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean))
  const settlementCardWriteReady = computed(() => Boolean(
    settlementDraft.chapterTitle.trim() && (settlementDraft.card.summary.trim()
    || settlementDraft.card.hook.trim()
    || settlementDraft.card.newTermsText.trim())
  ))
  const settlementHandoffWriteReady = computed(() => {
    if (settlementLedger.value?.chapters && !settlementDraft.sourceRevision) return false
    const count = settlementHandoffItems.value.length
    return Boolean(settlementDraft.chapterTitle.trim()) && count >= settlementHandoffMin && count <= settlementHandoffMax
  })

  function setSettlementError(message) {
    settlementError.value = message
    settlementMessage.value = ''
  }

  function setSettlementMessage(message) {
    settlementMessage.value = message
    settlementError.value = ''
  }

  function generateSettlementDraft() {
    if (!activeWorldbook.value?.id) return
    const draft = settlementFromTurn({
      chapterTitle: settlementDraft.chapterTitle,
      text: settlementDraft.sourceText,
      entries: entries.value
    })
    settlementDraft.card.summary = draft.chapterCard.summary
    settlementDraft.card.hook = draft.chapterCard.hook
    settlementDraft.card.newTermsText = draft.chapterCard.newTerms.join(', ')
    settlementDraft.characters = draft.characterStates.map((row) => ({
      ...row,
      deltas: { ...row.deltas },
      written: false
    }))
    if (!settlementDraft.foreshadow.length) addForeshadowRow()
    setSettlementMessage('草案已生成，请确认后保存。')
  }

  function addCharacterRow(event) {
    const entryId = String(event?.target?.value || '').trim()
    if (event?.target) event.target.value = ''
    if (!entryId || settlementDraft.characters.some((row) => row.entryId === entryId)) return
    settlementDraft.characters.push({
      entryId,
      name: entries.value.find((entry) => entry.id === entryId)?.name || '',
      deltas: { injury: '', money: '', knowledge: '', relations: '', location: '', note: '' },
      written: false
    })
  }

  function removeCharacterRow(index) {
    settlementDraft.characters.splice(index, 1)
  }

  function settlementRowHasDelta(row) {
    return ['injury', 'money', 'knowledge', 'relations', 'location', 'note']
      .some(key => String(row?.deltas?.[key] || '').trim())
  }

  function addForeshadowRow() {
    settlementDraft.foreshadow.push({
      fid: '',
      content: '',
      plantedAt: settlementDraft.chapterTitle.trim(),
      dueBy: '',
      status: 'open'
    })
  }

  function removeForeshadowRow(index) {
    settlementDraft.foreshadow.splice(index, 1)
  }

  function addReveal() {
    const text = settlementDraft.revealText.trim()
    if (!text) return
    settlementDraft.reveals.push({ text, name: '', adopted: false })
    settlementDraft.revealText = ''
  }

  function removeReveal(index) {
    settlementDraft.reveals.splice(index, 1)
  }

  async function runSettlementWrite(label, payload, pieces, onDone) {
    if (!activeWorldbook.value?.id) return
    settlementBusy.value = true
    settlementError.value = ''
    try {
      const { results, indexUpdated } = await saveSettlement({ ...payload, chapterId: settlementDraft.chapterId }, pieces)
      const failed = Object.entries(results).filter(([, result]) => result?.ok === false)
      if (failed.length) {
        setSettlementError(`${label}失败：${failed.map(([, result]) => result.error || '未知错误').join('；')}`)
        return
      }
      if (typeof onDone === 'function') onDone(results)
      if (indexUpdated === false) setSettlementMessage('已保存，索引尚未更新。')
      return true
    } catch (error) {
      setSettlementError(`${label}失败：${error?.message || '未知错误'}`)
    } finally {
      settlementBusy.value = false
    }
  }

  async function writeChapterCard() {
    await runSettlementWrite(
      '写入章卡',
      {
        chapterTitle: settlementDraft.chapterTitle,
        chapterCard: {
          summary: settlementDraft.card.summary,
          hook: settlementDraft.card.hook,
          newTerms: splitKeywords(settlementDraft.card.newTermsText)
        }
      },
      ['chapterCard'],
      (results) => {
        const skipped = results.chapterCard?.skipped
        setSettlementMessage(skipped ? '该章已经有章卡。' : '章卡已保存。')
      }
    )
  }

  async function writeChapterHandoff() {
    await runSettlementWrite(
      '保存计划',
      { chapterTitle: settlementDraft.chapterTitle, handoff: settlementHandoffItems.value, handoffRevision: settlementDraft.sourceRevision },
      ['handoff'],
      (results) => {
        setSettlementMessage(results.handoff?.skipped
          ? '请填写 3 至 5 条计划。'
          : '已保存下一章计划。')
      }
    )
  }

  async function writeCharacterRow(row) {
    row.written = false
    await runSettlementWrite(
      '写入人物状态',
      { characterStates: [{ entryId: row.entryId, name: row.name, deltas: { ...row.deltas } }] },
      ['characterStates'],
      (results) => {
        const result = results.characterStates
        if (result?.applied?.length) {
          row.written = true
          setSettlementMessage('人物状态已写入条目（当前状态改写+变动史追加）。')
        } else if (result?.skipped?.length) {
          setSettlementMessage('没有可写入的状态变动。')
        }
      }
    )
  }

  async function writeForeshadowRows() {
    const rows = settlementDraft.foreshadow
      .filter((row) => row.fid.trim())
      .map((row) => ({ ...row }))
    if (!rows.length) return
    await runSettlementWrite(
      '写入伏笔台账',
      { foreshadow: rows },
      ['foreshadow'],
      () => setSettlementMessage('伏笔台账已更新。')
    )
  }

  async function adoptReveal(reveal) {
    await runSettlementWrite(
      '采纳世界揭示',
      { worldReveals: [{ text: reveal.text, name: reveal.name, adopted: false }] },
      ['worldReveals'],
      () => {
        reveal.adopted = true
        setSettlementMessage('揭示已采纳为设定条目。')
      }
    )
  }

  return {
    settlementBusy, settlementError, settlementMessage, settlementLedger, ledgerLoadError,
    chapterReview, chapterFactError, factReviewLabels, pendingChapterFacts, settlementNames,
    settlementDraft, settlementHandoffMin, settlementHandoffMax, settlementForeshadowStatuses,
    handoffOutdated, selectSettlementChapter, reloadLedger, loadSettlementChapter,
    captureSettlementSelection, saveChapterRecord, resolveChapterFact, foreshadowReview,
    foreshadowPending, foreshadowActionLabels, generateForeshadowProposals, dismissForeshadow,
    acceptForeshadow, settlementCharacterOptions, chapterLedgerText, foreshadowLedgerText,
    covertEntries, settlementHandoffItems, settlementCardWriteReady, settlementHandoffWriteReady,
    generateSettlementDraft, addCharacterRow, removeCharacterRow, settlementRowHasDelta,
    addForeshadowRow, removeForeshadowRow, addReveal, removeReveal, writeChapterCard,
    writeChapterHandoff, writeCharacterRow, writeForeshadowRows, adoptReveal
  }
}
