import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'

export const inlineSuggestionPluginKey = new PluginKey('writingInlineSuggestion')

function stopHandledKey(event) {
  event.preventDefault()
  event.stopPropagation()
}

export function createInlineSuggestionExtension({
  getState,
  isBlocked,
  getAnchor,
  setAnchor,
  onAccept,
  onDismiss,
  onRetry,
  onCycle
}) {
  function createDecorations(state) {
    const { suggestion, visible, generating, error } = getState()
    if (isBlocked() || (!visible && !generating && !error) || !state.selection.empty) {
      return DecorationSet.empty
    }
    let anchor = getAnchor()
    if (anchor == null) {
      anchor = state.selection.from
      setAnchor(anchor)
    }
    if (state.selection.from !== anchor) return DecorationSet.empty

    return DecorationSet.create(state.doc, [Decoration.widget(anchor, () => {
      const widget = document.createElement('span')
      widget.className = `writing-inline-suggestion${generating ? ' is-generating' : error ? ' is-error' : ''}`
      widget.setAttribute('aria-label', generating ? 'AI 正在联想' : error ? `AI 联想失败：${error}` : `AI 续写建议：${suggestion}`)
      widget.title = generating ? '正在联想' : error ? '点击重试；Esc 忽略' : '点击采纳；Tab 全部采纳；Ctrl/Command + 右方向键采纳一句；Esc 忽略'

      const content = document.createElement('span')
      content.className = 'writing-inline-suggestion__content'
      content.textContent = generating ? '正在联想…' : error ? error : suggestion
      widget.append(content)

      const hint = document.createElement('span')
      hint.className = 'writing-inline-suggestion__hint'
      hint.textContent = generating ? '' : error ? '点击重试 · Esc 忽略' : 'Tab 采用 · ⌥[ / ⌥] 换方向 · Esc 忽略'
      if (hint.textContent) widget.append(hint)
      widget.addEventListener('mousedown', (event) => {
        if (event.button !== 0) return
        event.preventDefault()
        if (error) onRetry()
        else if (visible) onAccept('all')
      })
      return widget
    }, {
      side: 1,
      key: `writing-inline-${anchor}-${generating ? 'generating' : error ? `error:${error}` : `suggestion:${suggestion}`}`
    })])
  }

  function handleKeyDown(view, event) {
    const { visible, requesting, error } = getState()
    const active = visible || requesting || error
    if (!active || event.isComposing || view.composing || isBlocked()) return false
    if (event.key === 'Escape') {
      stopHandledKey(event)
      onDismiss()
      return true
    }
    if (error && event.key === 'Enter') {
      stopHandledKey(event)
      onRetry()
      return true
    }
    if (!visible) return false
    if (event.key === 'Tab') {
      stopHandledKey(event)
      onAccept('all')
      return true
    }
    if (event.key === 'ArrowRight' && (event.ctrlKey || event.metaKey)) {
      stopHandledKey(event)
      onAccept('unit')
      return true
    }
    const pureAlt = event.altKey
      && !event.ctrlKey
      && !event.metaKey
      && !event.getModifierState?.('AltGraph')
    if (pureAlt && (event.code === 'BracketRight' || event.key === ']')) {
      stopHandledKey(event)
      onCycle(1)
      return true
    }
    if (pureAlt && (event.code === 'BracketLeft' || event.key === '[')) {
      stopHandledKey(event)
      onCycle(-1)
      return true
    }
    return false
  }

  return Extension.create({
    name: 'writingInlineSuggestion',
    addProseMirrorPlugins() {
      return [new Plugin({
        key: inlineSuggestionPluginKey,
        state: {
          init: (_, state) => createDecorations(state),
          apply: (transaction, previous, _oldState, newState) => (
            transaction.selectionSet || transaction.docChanged || transaction.getMeta(inlineSuggestionPluginKey)
              ? createDecorations(newState)
              : previous
          )
        },
        props: {
          decorations: (state) => inlineSuggestionPluginKey.getState(state),
          handleKeyDown
        }
      })]
    }
  })
}
