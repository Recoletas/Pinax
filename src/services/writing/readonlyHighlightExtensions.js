import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { writingBlockIndex } from './writingSelectionIndex.js'
import { editorDocumentPositionAtBlockOffset } from './writingEditorBlocks.js'

export const annotationPluginKey = new PluginKey('writingAnnotationDecorations')
export const worldbookMentionPluginKey = new PluginKey('writingWorldbookMentionDecorations')
export const focusParagraphPluginKey = new PluginKey('writingFocusParagraphDecorations')

// 多步事务的每一步都处于不同坐标系。只对单步、段内的普通文本编辑复用装饰。
function canMapAnnotations(tr, previous) {
  if (tr.steps.length !== 1) return false
  const step = tr.steps[0]
  if (!step.slice || step.slice.openStart || step.slice.openEnd || step.structure) return false
  const start = tr.before.resolve(step.from)
  if (!start.parent.isTextblock || !start.sameParent(tr.before.resolve(step.to))) return false
  return previous.find(step.from, step.to).length === 0
}

function createHighlightExtension({ name, key, build, selectionChanged, handleClick, canMap }) {
  return Extension.create({
    name,
    addProseMirrorPlugins() {
      return [new Plugin({
        key,
        state: {
          init: (_, state) => build(state),
          apply(tr, previous, oldState, state) {
            if (tr.getMeta(key) || (tr.selectionSet && selectionChanged?.(oldState.selection, state.selection))) return build(state)
            if (!tr.docChanged) return previous
            return canMap?.(tr, previous) ? previous.map(tr.mapping, tr.doc) : build(state)
          }
        },
        props: {
          decorations: state => key.getState(state),
          handleClick
        }
      })]
    }
  })
}

function annotationText(annotation) {
  return String(
    annotation?.range?.startSelector?.exact
      || annotation?.selector?.exact
      || (annotation?.range?.start?.nodeId === annotation?.range?.end?.nodeId ? annotation?.range?.exact : '')
      || ''
  )
}

function annotationStart(annotation) {
  return Number(
    annotation?.range?.start?.offset
      ?? annotation?.selector?.start
      ?? 0
  )
}

export function resolveAnnotationDocumentRange(annotation, doc) {
  const nodePositions = writingBlockIndex(doc).byNodeId
  const startNodeId = annotation?.range?.start?.nodeId || annotation?.target?.nodeId
  const endNodeId = annotation?.range?.end?.nodeId || startNodeId
  const startNode = nodePositions.get(startNodeId)
  const endNode = nodePositions.get(endNodeId)
  if (!startNode || !endNode) return null

  const startText = startNode.text
  const endText = endNode.text
  const startOffset = Math.max(0, Math.min(startText.length, annotationStart(annotation)))
  const fallbackLength = annotationText(annotation).length
  const endOffset = annotation?.range?.end?.offset ?? (startOffset + fallbackLength)
  const safeEndOffset = Math.max(0, Math.min(endText.length, Number(endOffset) || 0))
  const from = editorDocumentPositionAtBlockOffset(startNode, startOffset)
  const to = editorDocumentPositionAtBlockOffset(endNode, safeEndOffset)
  if (!Number.isFinite(from) || !Number.isFinite(to)) return null
  return to >= from ? { from, to } : null
}

export function createAnnotationDecorationExtension({ getAnnotations, getActiveAnnotationId, onAnnotationClick }) {
  return createHighlightExtension({
    name: 'writingAnnotationDecorations',
    key: annotationPluginKey,
    canMap: canMapAnnotations,
    build({ doc }) {
      const annotations = getAnnotations()
      if (!Array.isArray(annotations) || !annotations.length) return DecorationSet.empty
      const activeId = getActiveAnnotationId()
      const ids = new Set(annotations.map(item => item?.id).filter(Boolean))
      const decorations = []
      for (const annotation of annotations) {
        if (!annotation || annotation.status === 'orphaned' || !annotationText(annotation)) continue
        if (annotation.parentId && ids.has(annotation.parentId)) continue
        const active = annotation.id === activeId
        const resolved = annotation.status === 'resolved'
        if (resolved && !active) continue
        const range = resolveAnnotationDocumentRange(annotation, doc)
        if (!range || range.from === range.to) continue
        decorations.push(Decoration.inline(range.from, range.to, {
          class: `writing-annotation-anchor is-${resolved ? 'resolved' : 'open'}${active ? ' is-active' : ''}`,
          'data-annotation-id': annotation.id,
          title: annotation.body || '打开批注'
        }, { annotationId: annotation.id }))
      }
      return DecorationSet.create(doc, decorations)
    },
    handleClick(_view, _pos, event) {
      const marker = event.target?.closest?.('[data-annotation-id]')
      if (!marker) return false
      onAnnotationClick(marker.dataset.annotationId)
      return true
    }
  })
}

export function createWorldbookMentionExtension({ getMentions }) {
  return createHighlightExtension({
    name: 'writingWorldbookMentionDecorations',
    key: worldbookMentionPluginKey,
    build({ doc }) {
      const mentions = getMentions()
      if (!mentions?.length) return DecorationSet.empty
      const positions = writingBlockIndex(doc).byNodeId
      const decorations = []
      for (const mention of mentions) {
        const block = positions.get(mention?.nodeId)
        if (!block) continue
        const from = editorDocumentPositionAtBlockOffset(block, mention.start)
        const to = editorDocumentPositionAtBlockOffset(block, mention.end)
        if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) continue
        decorations.push(Decoration.inline(from, to, {
          class: `writing-worldbook-mention is-${mention.entryType || 'general'}`,
          'data-worldbook-entry-id': mention.entryId,
          'data-worldbook-entry-ids': JSON.stringify(mention.entryIds || [mention.entryId])
        }, { worldbookEntryId: mention.entryId }))
      }
      return DecorationSet.create(doc, decorations)
    }
  })
}

// 引用内仍聚焦整块。光标恰在两块之间时，沿用前一块优先的规则。
function focusedBlock({ empty, $from }) {
  if (!empty || !$from.depth || $from.node(1).type.name !== 'writingUnit') return null
  if ($from.depth >= 2) return { from: $from.before(2), node: $from.node(2) }
  const previous = $from.nodeBefore
  const node = previous || $from.nodeAfter
  return node ? { from: $from.pos - (previous?.nodeSize || 0), node } : null
}

export function createFocusParagraphExtension({ isEnabled }) {
  return createHighlightExtension({
    name: 'writingFocusParagraphDecorations',
    key: focusParagraphPluginKey,
    // 同块内移动光标无需让 ProseMirror 重新构造装饰树。
    selectionChanged: (before, after) => isEnabled() && focusedBlock(before)?.from !== focusedBlock(after)?.from,
    build({ doc, selection }) {
      const block = isEnabled() && focusedBlock(selection)
      if (!block) return DecorationSet.empty
      return DecorationSet.create(doc, [
        Decoration.node(block.from, block.from + block.node.nodeSize, { class: 'is-focus-current-block' })
      ])
    }
  })
}
