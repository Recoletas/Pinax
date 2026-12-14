import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { canOpenWritingCommandMenu, getLiveMarkdownPrefix } from './liveMarkdownPreview.js'

export const liveMarkdownPluginKey = new PluginKey('writingLiveMarkdownDecorations')

export function createLiveMarkdownExtension({
  isBlockMenuEnabled,
  getTaskUnitId,
  isDirectWritingUnitParagraph,
  onContextMenu,
  onBlur
}) {
  function createDecorations(state) {
    const { $from } = state.selection
    const decorations = []
    for (let depth = $from.depth; depth > 0; depth -= 1) {
      const node = $from.node(depth)
      if (node.type.name !== 'writingUnit') continue
      const from = $from.before(depth)
      decorations.push(Decoration.node(from, from + node.nodeSize, {
        class: 'is-current-writing-unit'
      }))
      if (isBlockMenuEnabled()) decorations.push(Decoration.widget(from + 1, () => {
        const button = document.createElement('button')
        button.type = 'button'
        button.className = 'writing-unit-menu'
        button.contentEditable = 'false'
        button.textContent = '⋯'
        button.setAttribute('aria-label', '当前文本块操作')
        button.title = '当前文本块操作（也可右键或 Shift+F10）'
        button.addEventListener('pointerdown', (event) => event.preventDefault())
        button.addEventListener('click', (event) => {
          event.stopPropagation()
          onContextMenu(event, { keyboardTriggered: true, anchorRect: button.getBoundingClientRect() })
        })
        return button
      }, { side: -1, key: `unit-menu:${node.attrs.unitId}`, stopEvent: () => true }))
      break
    }
    const taskUnitId = getTaskUnitId()
    if (taskUnitId) {
      state.doc.forEach((node, pos) => {
        if (node.type.name === 'writingUnit' && node.attrs.unitId === taskUnitId) {
          decorations.push(Decoration.node(pos, pos + node.nodeSize, { class: 'is-task-writing-unit' }))
        }
      })
    }
    for (let depth = $from.depth; depth > 0; depth -= 1) {
      const node = $from.node(depth)
      if (!node.isTextblock) continue
      const from = $from.before(depth)
      const attrs = { class: 'is-current-writing-line' }
      if (isDirectWritingUnitParagraph($from) && canOpenWritingCommandMenu({
        selectionEmpty: state.selection.empty,
        nodeType: node.type.name,
        parentOffset: $from.parentOffset,
        contentSize: node.content.size
      })) {
        attrs.class += ' is-empty-command-line'
        attrs['data-empty-hint'] = '按空格或 / 调出工具'
      }
      decorations.push(Decoration.node(from, from + node.nodeSize, attrs))
      break
    }
    for (let depth = $from.depth; depth > 0; depth -= 1) {
      const node = $from.node(depth)
      const prefix = getLiveMarkdownPrefix({ type: node.type.name, attrs: node.attrs })
      if (!prefix) continue
      const from = $from.before(depth)
      decorations.push(Decoration.node(from, from + node.nodeSize, {
        class: 'is-live-markdown-active',
        'data-markdown-prefix': prefix
      }))
      break
    }

    return decorations.length
      ? DecorationSet.create(state.doc, decorations)
      : DecorationSet.empty
  }

  return Extension.create({
    name: 'writingLiveMarkdownDecorations',
    addProseMirrorPlugins() {
      return [new Plugin({
        key: liveMarkdownPluginKey,
        state: {
          init: (_, state) => createDecorations(state),
          apply: (transaction, previous, _oldState, newState) => (
            transaction.docChanged || transaction.selectionSet || transaction.getMeta(liveMarkdownPluginKey)
              ? createDecorations(newState)
              : previous
          )
        },
        props: {
          decorations: (state) => liveMarkdownPluginKey.getState(state),
          handleDOMEvents: {
            focus: (view) => {
              view.dispatch(view.state.tr.setMeta(liveMarkdownPluginKey, 'focus'))
              return false
            },
            blur: () => {
              onBlur()
              return false
            }
          }
        }
      })]
    }
  })
}
