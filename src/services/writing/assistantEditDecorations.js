import { autoUpdate, computePosition, flip, offset, shift } from '@floating-ui/dom'
import { h, render as renderVue } from 'vue'
import WorkbenchIcon from '../../components/workbench/WorkbenchIcon.vue'
import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { ChangeSet } from '@tiptap/pm/changeset'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { getWritingDocumentMarkdown, getWritingMarkdownPosition } from './writingDocumentSchema.js'
import { pendingAssistantEdit } from '../agents/authoring/assistantEditReviewState.js'
import { tr } from '../../i18n/index.js'
import { assistantInlineChangeRanges, locateAssistantChapterEdit } from '../agents/authoring/assistantChangeDiff.js'

export const assistantEditDecorationKey = new PluginKey('assistantEditReview')
export const isInlineChapterChange = change => change.kind === 'chapter' && change.field === 'content' && change.operation !== 'create'

export function inlineChapterEdits(proposal) {
  return proposal.changes.filter(change => isInlineChapterChange(change) && pendingAssistantEdit(proposal, change))
}

function boundOffset(length, predicate) {
  let low = 0, high = length
  while (low < high) {
    const middle = (low + high) >>> 1
    if (predicate(middle)) high = middle
    else low = middle + 1
  }
  return low
}

function mapReviewDecorations(decorations, transaction, previousDocument) {
  if (decorations === DecorationSet.empty) return decorations
  const changes = ChangeSet.create(previousDocument).addSteps(transaction.doc, transaction.mapping.maps, null).changes
  const staleKeys = new Set()
  for (const { fromA, toA } of changes) {
    for (const item of decorations.find(fromA, toA)) {
      if (item.spec.sourceRange && item.from < toA && item.to > fromA) staleKeys.add(item.spec.editKey)
    }
  }
  // The component rebuilds the review from the current canonical manuscript
  // after the edit. Keep unaffected markers stable in the meantime.
  const valid = staleKeys.size ? decorations.remove(decorations.find(undefined, undefined, spec => staleKeys.has(spec.editKey))) : decorations
  return valid.map(transaction.mapping, transaction.doc)
}

export function createAssistantEditDecorations({ getReview, getDocument, act }) {
  function render(state) {
    const { proposals, chapterId, busy } = getReview() || {}
    if (!proposals?.length || !chapterId) return DecorationSet.empty
    const canonical = getDocument()
    const markdown = getWritingDocumentMarkdown(canonical)
    const positions = []
    state.doc.descendants((node, pos) => {
      if (!node.isTextblock || !node.attrs.nodeId) return
      const first = getWritingMarkdownPosition(canonical, node.attrs.nodeId, 0)
      const last = getWritingMarkdownPosition(canonical, node.attrs.nodeId, node.textContent.length)
      if (first != null && last != null) positions.push({ pos, node, first, last })
    })
    const decorations = []
    for (const proposal of proposals) {
      const edits = inlineChapterEdits(proposal).filter(change => change.targetId === chapterId)
      for (const change of edits) {
        const editKey = JSON.stringify([proposal.id, change.changeId])
        const locatedFrom = locateAssistantChapterEdit(markdown, change)
        const { first, removed, added } = assistantInlineChangeRanges(change)
        const from = locatedFrom < 0 ? -1 : locatedFrom + first
        const anchor = positions.find(block => block.last >= from) || positions.at(-1)
        const blockEnd = from < 0 || !anchor ? 1 : anchor.pos + anchor.node.nodeSize
        const preview = added.join('\n')
        if (from >= 0) {
          for (const range of removed) {
            const startOffset = locatedFrom + range.from
            const endOffset = locatedFrom + range.to
            for (const { pos, node, first: startOfNode, last } of positions) {
              if (last <= startOffset || startOfNode >= endOffset) continue
              const offsetAt = local => getWritingMarkdownPosition(canonical, node.attrs.nodeId, local)
              const count = node.textContent.length
              const start = boundOffset(count, local => offsetAt(local) >= startOffset)
              const end = boundOffset(count + 1, local => offsetAt(local) > endOffset) - 1
              if (end > start) decorations.push(Decoration.inline(pos + 1 + start, pos + 1 + end, {
                class: 'assistant-edit-original-range', 'data-assistant-edit': editKey
              }, { editKey, sourceRange: true }))
            }
          }
        }
        decorations.push(Decoration.widget(blockEnd, () => {
          const widget = document.createElement('div')
          widget.className = 'assistant-inline-edit'
          widget.contentEditable = 'false'
          widget.dataset.proposalId = proposal.id
          widget.dataset.changeId = change.changeId
          widget.dataset.assistantEdit = editKey
          if (!preview) widget.classList.add('is-deletion')
          const actions = document.createElement('div')
          actions.className = 'assistant-inline-edit__actions'
          const buttons = [['采纳', 'adopt', 'check'], ['拒绝', 'discard', 'close']]
          for (const [label, action, icon] of buttons) {
            const button = document.createElement('button')
            button.type = 'button'
            button.className = `assistant-inline-edit__${action}`
            button.title = tr(label)
            button.setAttribute('aria-label', tr(label))
            // Vue can flush watchers synchronously while ProseMirror is
            // reconciling this widget. Mount the icon after the view update.
            queueMicrotask(() => renderVue(h(WorkbenchIcon, { name: icon, size: 15, strokeWidth: 2.2 }), button))
            button.disabled = Boolean(busy || (from < 0 && action === 'adopt'))
            button.addEventListener('pointerdown', event => event.preventDefault())
            button.addEventListener('click', event => {
              event.stopPropagation()
              act({ action, changeId: change.changeId, messageId: proposal.messageId, chapterId })
            })
            actions.append(button)
          }
          if (from < 0) {
            const hint = document.createElement('span')
            hint.textContent = tr('当前原文已变化，无法定位这处修改')
            hint.className = 'assistant-inline-edit__conflict'
            widget.append(hint)
          }
          widget.append(actions)
          if (preview) {
            const content = document.createElement('div')
            content.className = 'assistant-inline-edit__added'
            content.setAttribute('aria-label', tr('新增内容'))
            if (preview.length > 180 || preview.split('\n').length > 4) {
              content.tabIndex = 0
              content.setAttribute('role', 'region')
            }
            content.textContent = preview
            widget.append(content)
          }
          return widget
        }, { key: JSON.stringify([editKey, preview, busy, from < 0]), editKey, side: 1, stopEvent: () => true, ignoreSelection: true,
          destroy: widget => queueMicrotask(() => widget.querySelectorAll('button').forEach(button => renderVue(null, button)))
        }))
      }
    }
    return DecorationSet.create(state.doc, decorations)
  }
  return Extension.create({
    name: 'assistantEditReview',
    addProseMirrorPlugins() {
      return [new Plugin({
        key: assistantEditDecorationKey,
        state: {
          init: (_, state) => render(state),
          apply: (transaction, previous, old, state) => transaction.docChanged
            ? mapReviewDecorations(previous, transaction, old.doc)
            : transaction.getMeta(assistantEditDecorationKey) ? render(state) : previous
        },
        props: { decorations: state => assistantEditDecorationKey.getState(state) },
        view(view) {
          const dom = view.dom
          let active = null
          let stopPositioning
          let leaveTimer
          function show(widget, reference = widget) {
            if (active?.widget === widget && active?.reference === reference) return
            stopPositioning?.()
            active?.widget.classList.remove('is-hovered')
            active = null
            if (!widget) return
            const toolbar = widget.querySelector('.assistant-inline-edit__actions')
            const placement = { widget, reference }
            active = placement
            widget.classList.add('is-hovered')
            stopPositioning = autoUpdate(reference, toolbar, () => {
              void computePosition(reference, toolbar, {
                placement: 'top-end', middleware: [offset(4), flip({ padding: 8 }), shift({ padding: 8 })]
              }).then(({ x, y }) => {
                if (active !== placement) return
                Object.assign(toolbar.style, { left: `${x}px`, top: `${y}px`, right: 'auto' })
              })
            })
          }
          const anchorFor = target => target instanceof Element ? target.closest('[data-assistant-edit]') : null
          function over(event) {
            const anchor = anchorFor(event.target)
            if (!anchor) return
            clearTimeout(leaveTimer)
            if (event.target.closest('.assistant-inline-edit__actions') && active?.widget === anchor) return
            const widget = anchor.classList.contains('assistant-inline-edit') ? anchor
              : [...dom.querySelectorAll('.assistant-inline-edit')].find(item => item.dataset.assistantEdit === anchor.dataset.assistantEdit)
            if (widget) show(widget, anchor)
          }
          function out(event) {
            const from = anchorFor(event.target)?.dataset.assistantEdit
            const to = anchorFor(event.relatedTarget)?.dataset.assistantEdit
            if (!from || from === to) return
            clearTimeout(leaveTimer)
            leaveTimer = setTimeout(() => show(null), 180)
          }
          dom.addEventListener('pointerover', over)
          dom.addEventListener('pointerout', out)
          dom.addEventListener('focusin', over)
          dom.addEventListener('focusout', out)
          return {
            update() {
              if (active && (!active.widget.isConnected || !active.reference.isConnected)) show(null)
            },
            destroy() {
              clearTimeout(leaveTimer)
              dom.removeEventListener('pointerover', over)
              dom.removeEventListener('pointerout', out)
              dom.removeEventListener('focusin', over)
              dom.removeEventListener('focusout', out)
              show(null)
            }
          }
        }
      })]
    }
  })
}
