import { Extension, getMarkRange } from '@tiptap/core'
import { marked } from 'marked'
import { AllSelection, Plugin, PluginKey, TextSelection } from '@tiptap/pm/state'
import { closeHistory, isHistoryTransaction } from '@tiptap/pm/history'
import { joinParagraphsAtUnitBoundary } from './writingUnitExtension.js'

export const writingUnitIntegrityPluginKey = new PluginKey('writingUnitIntegrity')

export function stopHandledKey(event) {
  event.preventDefault()
  event.stopPropagation()
}

export function coversWritingDocument({ selection, doc }) {
  if (selection instanceof AllSelection) return true
  const first = TextSelection.atStart(doc).from
  const last = TextSelection.atEnd(doc).to
  return !selection.empty && selection.from <= first && selection.to >= last
}

export function flushEditorSelection(view) {
  view.domObserver.forceFlush()
  view.domObserver.flush()
}

export function isDirectWritingUnitParagraph($position) {
  return Boolean(
    $position?.depth === 2
    && $position.parent?.type?.name === 'paragraph'
    && $position.node(1)?.type?.name === 'writingUnit'
  )
}

export function writingUnitIds(doc) {
  const ids = []
  doc.forEach((node) => {
    if (node.type.name === 'writingUnit') ids.push(String(node.attrs?.unitId || ''))
  })
  return ids
}

export function selectedWritingUnitIds(state) {
  if (state.selection instanceof AllSelection) return writingUnitIds(state.doc)
  const ids = []
  const { from, to, empty } = state.selection
  state.doc.forEach((node, pos) => {
    if (node.type.name !== 'writingUnit') return
    const end = pos + node.nodeSize
    const intersects = empty
      ? from >= pos && from <= end
      : from < end && to > pos
    if (intersects) ids.push(String(node.attrs?.unitId || ''))
  })
  return ids
}

export function crossUnitTextSelection(state) {
  return state.selection instanceof TextSelection && !state.selection.empty && selectedWritingUnitIds(state).length > 1
}

export function hasSameWritingUnitTopology(before, after) {
  const beforeIds = writingUnitIds(before)
  const afterIds = writingUnitIds(after)
  return beforeIds.length === afterIds.length
    && beforeIds.every((id, index) => id && id === afterIds[index])
}

function placeCaretFromClick(view) {
  try {
    const applyAtEnd = () => {
      if (view.isDestroyed) return
      const docSize = view.state.doc.content.size
      const $end = view.state.doc.resolve(Math.max(1, docSize - 1))
      view.dispatch(view.state.tr.setSelection(TextSelection.near($end, -1)))
      view.focus()
    }
    applyAtEnd()
    setTimeout(applyAtEnd, 0)
    return true
  } catch {
    return false
  }
}

export function createBlankAreaClickSyncExtension() {
  return Extension.create({
    name: 'writingBlankAreaClickSync',
    addProseMirrorPlugins() {
      return [new Plugin({
        props: {
          handleDOMEvents: {
            mousedown: (view, event) => {
              if (event.button !== 0 || event.target !== view.dom) return false
              const handled = placeCaretFromClick(view)
              if (handled) event.preventDefault()
              return handled
            }
          }
        }
      })]
    }
  })
}

export function createSelectAllHandlerExtension() {
  return Extension.create({
    name: 'writingSelectAllHandler',
    addProseMirrorPlugins() {
      return [new Plugin({
        props: {
          handleKeyDown: (view, event) => {
            if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return false
            if (event.key !== 'a' && event.key !== 'A') return false
            view.dispatch(view.state.tr.setSelection(new AllSelection(view.state.doc)))
            event.preventDefault()
            return true
          }
        }
      })]
    }
  })
}

function literalEmphasisAt(tokens, offset, caret, backward) {
  for (const token of tokens) {
    const end = offset + token.raw.length
    if ((token.type === 'strong' || token.type === 'em') && offset <= caret && caret <= end) {
      const width = token.type === 'strong' ? 2 : 1
      if (token.raw.startsWith('*') && caret === (backward ? end : offset)) {
        return { from: offset, to: end, width }
      }
      const nested = literalEmphasisAt(token.tokens || [], offset + width, caret, backward)
      if (nested) return nested
    }
    offset = end
  }
}

function removeEmphasisAtCaret(view, event) {
  const { state } = view
  const caret = state.selection.$cursor
  if (!caret || !view.editable || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false
  const backward = event.key === 'Backspace'
  const adjacent = backward ? caret.nodeBefore : caret.nodeAfter
  if (!adjacent?.isText || adjacent.marks.some(mark => mark.type.name === 'code')) return false
  const transaction = state.tr
  if ((backward ? adjacent.text.at(-1) : adjacent.text[0]) === '*') {
    const text = caret.parent.textBetween(0, caret.parent.content.size, '', '\uFFFC')
    const span = literalEmphasisAt(marked.Lexer.lexInline(text), caret.start(), caret.pos, backward)
    if (!span) return false
    transaction.delete(span.to - span.width, span.to).delete(span.from, span.from + span.width)
  } else {
    for (const mark of adjacent.marks) {
      if (!['bold', 'italic'].includes(mark.type.name)) continue
      const range = getMarkRange(caret, mark.type)
      if (!range || (backward ? range.to : range.from) !== caret.pos) continue
      transaction.removeMark(range.from, range.to, mark).removeStoredMark(mark)
      break
    }
    if (!transaction.docChanged) return false
  }
  view.dispatch(closeHistory(transaction))
  return true
}

export function createWritingUnitIntegrityExtension({
  hasStructuralCompositionSelection,
  isApplyingExternalDocument,
  isComposing,
  onReplaceWholeDocument,
  onInsertPlainText,
  onDeleteSelection
}) {
  return Extension.create({
    name: 'writingUnitIntegrity',
    priority: 1100,
    addProseMirrorPlugins() {
      return [new Plugin({
        key: writingUnitIntegrityPluginKey,
        filterTransaction(transaction, state) {
          if (
            hasStructuralCompositionSelection()
            && transaction.docChanged
            && !transaction.getMeta('writingUnitTransition')
            && !isHistoryTransaction(transaction)
          ) return false
          if (!transaction.docChanged || hasSameWritingUnitTopology(state.doc, transaction.doc)) return true
          if (
            isApplyingExternalDocument()
            || transaction.getMeta('writingUnitTransition')
            || transaction.getMeta('writingAgentInsert')
            || isHistoryTransaction(transaction)
          ) return writingUnitIds(transaction.doc).every(Boolean)
          return false
        },
        props: {
          handleKeyDown(view, event) {
            if (event.isComposing || event.keyCode === 229 || view.composing || isComposing()) return false
            if (!['Backspace', 'Delete'].includes(event.key)) return false
            if (!(view.state.selection instanceof AllSelection)) {
              if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false
              return joinParagraphsAtUnitBoundary(view, event.key === 'Backspace') || removeEmphasisAtCaret(view, event)
            }
            stopHandledKey(event)
            return onReplaceWholeDocument('', { origin: 'structure' })
          },
          handleTextInput(view, _from, _to, text) {
            if (view.composing || isComposing()) return false
            if (!coversWritingDocument(view.state) && !crossUnitTextSelection(view.state)) return false
            return onInsertPlainText(text)
          },
          handleDOMEvents: {
            // 全选和跨单元替换由稿面一次提交。Chromium 可能直接发出 insertText，
            // 不再派发 compositionend，因此不要让 ProseMirror 同时开始另一轮组合。
            compositionstart: hasStructuralCompositionSelection,
            compositionupdate: hasStructuralCompositionSelection,
            beforeinput(view, event) {
              if (event.isComposing || view.composing || isComposing()) return false
              const inputType = String(event.inputType || '')
              if (!inputType.startsWith('insert') && !inputType.startsWith('delete')) return false
              if (event.cancelable && ['deleteContentBackward', 'deleteContentForward'].includes(inputType)
                && joinParagraphsAtUnitBoundary(view, inputType === 'deleteContentBackward')) {
                event.preventDefault()
                return true
              }
              if (!coversWritingDocument(view.state) && !crossUnitTextSelection(view.state)) return false
              if (!event.cancelable) return false
              if (inputType.startsWith('delete')) {
                event.preventDefault()
                return onDeleteSelection()
              }
              const replacement = event.data ?? event.dataTransfer?.getData('text/plain')
              const lineBreak = ['insertParagraph', 'insertLineBreak'].includes(inputType)
              if (!replacement && !lineBreak) return false
              event.preventDefault()
              return onInsertPlainText(lineBreak ? '\n' : replacement)
            }
          }
        }
      })]
    }
  })
}
