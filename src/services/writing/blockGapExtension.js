import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { tr, uiLocale } from '../../i18n/index.js'

export const blockGapPluginKey = new PluginKey('writingBlockGap')

function stopHandledKey(event) {
  event.preventDefault()
  event.stopPropagation()
}

export function createBlockGapExtension({
  getState,
  getBlockGapDomId,
  getBlockGapSelector,
  isBlockedForEscape,
  onOpenBlockComposer,
  onOpenIntervention,
  onDismissBlockPreview
}) {
  function createDecorations(state) {
    const { blockComposerEnabled, blockPreview, blockComposerOpen, blockComposerTarget, interventionEnabled } = getState()
    if (!blockComposerEnabled) return DecorationSet.empty
    if (!state.selection.empty && !blockPreview?.text && !blockComposerOpen) return DecorationSet.empty
    const { $from } = state.selection
    let unit = null
    let anchorNodeId = blockPreview?.afterNodeId || blockComposerTarget?.nodeId || null
    let position = state.doc.content.size
    const fixedUnitId = blockPreview?.afterUnitId || blockComposerTarget?.unitId || ''
    if (fixedUnitId) {
      state.doc.forEach((candidate, offset) => {
        if (unit || candidate.type.name !== 'writingUnit' || candidate.attrs?.unitId !== fixedUnitId) return
        unit = candidate
        position = offset + candidate.nodeSize
        candidate.descendants((node, nodeOffset) => {
          if (node.isTextblock && node.attrs?.nodeId === anchorNodeId) position = offset + 1 + nodeOffset + node.nodeSize
          if (!blockPreview?.afterNodeId && !blockComposerTarget?.nodeId && node.isTextblock) {
            anchorNodeId = node.attrs?.nodeId || anchorNodeId
          }
        })
      })
    }
    for (let depth = $from.depth; !unit && depth > 0; depth -= 1) {
      const candidate = $from.node(depth)
      if (!anchorNodeId && candidate.isTextblock) anchorNodeId = candidate.attrs?.nodeId || null
      if (candidate.type.name !== 'writingUnit') continue
      unit = candidate
      position = $from.after(depth)
      if ($from.parent.isTextblock) position = $from.after($from.depth)
      break
    }
    if (!unit && !fixedUnitId) {
      state.doc.forEach((candidate, offset) => {
        if (unit || candidate.type.name !== 'writingUnit') return
        if (state.selection.from >= offset && state.selection.from <= offset + candidate.nodeSize) {
          unit = candidate
          position = offset + candidate.nodeSize
        }
      })
    }
    if (fixedUnitId && !unit) return DecorationSet.empty
    return DecorationSet.create(state.doc, [Decoration.widget(position, () => {
      const gap = document.createElement('div')
      gap.id = getBlockGapDomId()
      gap.className = 'writing-unit-gap'
      gap.contentEditable = 'false'
      gap.style.pointerEvents = 'none'
      if (blockPreview?.text) {
        gap.classList.add('has-preview')
      } else if (blockComposerOpen) {
        gap.classList.add('has-composer')
      } else {
        const actions = document.createElement('div')
        actions.className = 'writing-unit-gap__actions'
        const button = document.createElement('button')
        button.type = 'button'
        button.className = 'writing-unit-gap__action is-primary'
        const buttonLabel = unit?.textContent.trim() ? tr('推演下一段') : tr('推演本章开场')
        button.setAttribute('aria-label', buttonLabel)
        button.dataset.tooltip = buttonLabel
        button.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12h15"/><path d="m13 6 6 6-6 6"/></svg>'
        button.addEventListener('mousedown', (event) => event.preventDefault())
        button.addEventListener('click', () => onOpenBlockComposer({
          unitId: unit?.attrs.unitId || null,
          unitRevision: Number(unit?.attrs.unitRevision || 0),
          nodeId: anchorNodeId
        }))
        actions.append(button)
        if (interventionEnabled && unit?.textContent.trim()) {
          const intervention = document.createElement('button')
          intervention.type = 'button'
          intervention.className = 'writing-unit-gap__action is-secondary'
          const interventionLabel = tr('改变条件')
          intervention.setAttribute('aria-label', interventionLabel)
          intervention.dataset.tooltip = interventionLabel
          intervention.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="2" fill="var(--notebook-paper)"/><circle cx="15" cy="17" r="2" fill="var(--notebook-paper)"/></svg>'
          intervention.addEventListener('mousedown', (event) => event.preventDefault())
          intervention.addEventListener('click', () => onOpenIntervention({
            unitId: unit?.attrs.unitId || null,
            unitRevision: Number(unit?.attrs.unitRevision || 0),
            nodeId: anchorNodeId
          }))
          actions.append(intervention)
        }
        gap.append(actions)
      }
      return gap
    }, {
      side: -1,
      key: blockPreview?.text ? `writing-gap-preview:${blockPreview.candidateId || 'pending'}`
        : blockComposerOpen ? 'writing-gap-open'
          : `writing-gap-${uiLocale.value}-${unit?.attrs.unitId || 'empty'}-${anchorNodeId || 'none'}-${unit?.textContent.trim() ? 'text' : 'empty'}`,
      stopEvent: (event) => Boolean(event.target?.closest?.(getBlockGapSelector())),
      ignoreSelection: true
    })])
  }

  return Extension.create({
    name: 'writingBlockGap',
    addProseMirrorPlugins() {
      return [new Plugin({
        key: blockGapPluginKey,
        state: {
          init: (_, state) => createDecorations(state),
          apply: (transaction, previous, _oldState, newState) => (
            transaction.docChanged || transaction.selectionSet || transaction.getMeta(blockGapPluginKey)
              ? createDecorations(newState)
              : previous
          )
        },
        props: {
          decorations: (state) => blockGapPluginKey.getState(state),
          handleKeyDown: (view, event) => {
            if (!getState().blockPreview?.text) return false
            if (event.target?.closest?.(getBlockGapSelector())) return false
            if (event.isComposing || view.composing || isBlockedForEscape()) return false
            if (event.key === 'Escape') {
              stopHandledKey(event)
              onDismissBlockPreview()
              return true
            }
            return false
          }
        }
      })]
    }
  })
}
