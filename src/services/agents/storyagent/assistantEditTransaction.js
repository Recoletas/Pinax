import { validateAssistantChanges } from '@pinax/core/assistantEditProposal'
import { createAssistantProposalEngine } from '@pinax/core'
import { parseCharacterEntryProfile } from '../../characterCard.js'
import { sha256HexOfText } from '../../storage/backupHash.js'
import { manuscriptText, mergeEditedManuscript } from '../../writing/desktopManuscript.js'
import * as documents from '../../writing/writingDocumentSchema.js'

// Host projections only. Selection, dependencies, conflict checks and decisions are shared.
const engine = createAssistantProposalEngine({
  documents: { ...documents, mergeWritingDocumentFromMarkdown: mergeEditedManuscript },
  parseCharacterEntryProfile,
  idFactory: () => `assistant-${globalThis.crypto.randomUUID()}`
})
export const { selectAssistantProposalChanges, applyAssistantProposal } = engine

export function prepareAssistantProposal(input, options) {
  const change = input.changes?.length === 1 && input.changes[0]
  if (change?.kind === 'chapter' && change.field === 'content' && ['replace', 'delete'].includes(change.operation)) {
    const refs = options.selections?.filter(ref => ref.sourceDocumentId === change.targetId && ref.text === change.before)
    if (refs?.length === 1) {
      const chapter = options.book.chapters.find(row => String(row.id) === change.targetId)
      const match = /^(\d+)-(\d+)$/u.exec(refs[0].sourceLocator)
      const body = chapter && documents.getChapterMarkdown(chapter)
      if (!match || !body || body.slice(Number(match[1]), Number(match[2])) !== change.before) throw new Error('原文已变，请重新核对')
      const raw = manuscriptText(chapter).replace(/^\uFEFF/u, '')
      const offset = raw.length - body.length + Number(match[1])
      return prepareLocatedDesktopEdits([{ ...change, source: { hash: sha256HexOfText(raw), offset } }], options)
    }
  }
  return engine.prepareAssistantProposal(input, options)
}

// Desktop edit offsets were verified against the normalized file by the main
// process. Translate them to the editor's body, which can omit its TXT title.
export function prepareLocatedDesktopEdits(changes, { book, runId, worldbook }) {
  const structured = changes.filter(change => !change.source)
  if (structured.length) {
    const result = engine.prepareAssistantProposal({ changes: structured }, { book, runId, worldbook })
    const located = changes.filter(change => change.source)
    if (!located.length) return result
    const body = prepareLocatedDesktopEdits(located, { book, runId })
    let i = 0, j = 0
    result.changes = changes.map((change, index) => {
      const row = change.source ? body.changes[i++] : result.changes[j++]
      const changeId = 'change-' + (index + 1)
      return { ...row, changeId, groupId: change.groupId || changeId }
    })
    return result
  }
  const validated = validateAssistantChanges({ changes })
  const ranges = new Map()
  const chapterTexts = new Map()
  const prepared = validated.map((change, index) => {
    const source = changes[index].source
    if (change.kind !== 'chapter' || change.field !== 'content' || !['replace', 'delete'].includes(change.operation)) throw new Error('这个助手修改工具只处理章节正文。')
    if (!chapterTexts.has(change.targetId)) {
      const chapter = book.chapters.find(item => String(item.id) === change.targetId)
      if (!chapter) throw new Error('修改目标章节已不存在。')
      const baseline = documents.getChapterMarkdown(chapter)
      const raw = manuscriptText(chapter).replace(/^\uFEFF/u, '')
      const bodyStart = raw.length - baseline.replace(/^\uFEFF/u, '').length
      chapterTexts.set(change.targetId, { chapter, baseline, bodyStart, hash: sha256HexOfText(raw) })
    }
    const { chapter, baseline, bodyStart, hash } = chapterTexts.get(change.targetId)
    let from = -1
    if (source?.hash === hash && Number.isSafeInteger(source.offset)) {
      from = source.offset - bodyStart + Number(baseline.startsWith('\uFEFF'))
      if (from < 0) throw new Error(`《${chapter.title}》的修改落在章标题中，请只提交正文改动。`)
      if (baseline.slice(from, from + change.before.length) !== change.before) from = -1
    } else if (source?.prefix || source?.suffix) {
      // The raw prefix sometimes reaches into the title, which the editor
      // stores separately. Compare only the part within the chapter body.
      const prefix = String(source.prefix || '').slice(Math.max(0, bodyStart - (source.offset - String(source.prefix || '').length)))
      const suffix = String(source.suffix || '')
      const needle = prefix + change.before + suffix
      const at = baseline.indexOf(needle)
      if ((prefix || suffix) && at >= 0 && at === baseline.lastIndexOf(needle)) from = at + prefix.length
    }
    if (from < 0 && (!source || source.unique === true)) {
      const at = baseline.indexOf(change.before)
      if (at >= 0 && at === baseline.lastIndexOf(change.before)) from = at
    }
    if (from < 0) throw new Error(`《${chapter.title}》中的这处原文无法唯一核对，请让助手重读该章。`)
    const to = from + change.before.length
    const occupied = ranges.get(change.targetId) || []
    if (occupied.some(range => from < range.to && to > range.from)) throw new Error(`《${chapter.title}》的修改范围有重叠。`)
    occupied.push({ from, to })
    ranges.set(change.targetId, occupied)
    // Keep the smallest unique context for later adoption. This preserves the
    // original edit span even when the same short quote occurs many times.
    let prefix = '', suffix = ''
    let unique = false
    for (let context = 48; context <= Math.max(baseline.length * 2, 48); context *= 2) {
      prefix = baseline.slice(Math.max(0, from - context), from)
      suffix = baseline.slice(to, to + context)
      const needle = prefix + change.before + suffix
      if (baseline.indexOf(needle) === baseline.lastIndexOf(needle)) { unique = true; break }
    }
    if (!unique) throw new Error(`《${chapter.title}》中的重复原文缺少可用于核对的上下文。`)
    const block = chapter.editorDocument && documents.getWritingBlockAtPosition(chapter.editorDocument, from)
    const changeId = `change-${index + 1}`
    return { ...change, changeId, groupId: changeId, status: 'pending', label: chapter.title || change.targetId,
      baseline, anchor: { from, to, nodeId: block?.nodeId || '', unitId: block?.unitId || '', prefix, suffix } }
  })
  return { schemaVersion: 2, id: `${runId}:edit`, runId, bookId: String(book.id), worldbookId: String(book.worldbookId || ''), status: 'pending', changes: prepared }
}
