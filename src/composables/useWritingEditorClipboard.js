import { DOMParser as ProseMirrorDOMParser, Fragment, Slice } from '@tiptap/pm/model'
import { coversWritingDocument, flushEditorSelection, crossUnitTextSelection } from '../services/writing/writingIntegrityExtensions.js'

export function useWritingEditorClipboard({
  editor, writingPreferences, emit, getSelection, closeCommandMenu,
  eventBelongsToCanonicalEditor, insertPlainText, replaceWholeWritingDocument,
  replaceAcrossWritingUnits, deleteSelection
}) {
  let plainPasteShortcutAt = -Infinity

  function trackPasteShortcut(event) {
    plainPasteShortcutAt = (event.ctrlKey || event.metaKey) && event.shiftKey && event.key?.toLowerCase() === 'v'
      ? performance.now() : -Infinity
  }

  function selectionClipboardContent() {
    const currentEditor = editor.value
    const text = getSelection()?.text
    if (!text || !currentEditor) return null
    if (!writingPreferences.copyWithFormatting) return { text }
    const { dom } = currentEditor.view.serializeForClipboard(currentEditor.state.selection.content())
    // Only publish the selected content and its semantic HTML. Internal IDs and
    // originalText/rawMarkdown attributes belong to the source document.
    for (const element of dom.querySelectorAll('*')) {
      for (const attribute of Array.from(element.attributes)) element.removeAttribute(attribute.name)
    }
    return { text, html: dom.innerHTML }
  }

  function handleClipboardCopy(event) {
    if (!event.clipboardData || !eventBelongsToCanonicalEditor(event)) return
    if (editor.value && !editor.value.view.composing) flushEditorSelection(editor.value.view)
    const content = selectionClipboardContent()
    if (!content) return
    event.preventDefault()
    event.clipboardData.setData('text/plain', content.text)
    if (content.html) event.clipboardData.setData('text/html', content.html)
    if (event.type === 'cut' && editor.value?.isEditable) deleteSelection()
  }

  function pasteClipboardContent({ text, html }) {
    const currentEditor = editor.value
    if (!currentEditor?.isEditable || (!text && !html)) return false
    const { state, view } = currentEditor
    const all = coversWritingDocument(state)
    const crossesUnits = crossUnitTextSelection(state)
    if (html && (!text || writingPreferences.pasteWithFormatting)) {
      const body = new DOMParser().parseFromString(html, 'text/html').body
      for (const el of body.querySelectorAll('*')) {
        for (const key of ['nodeId', 'data-id', 'rawMarkdown', 'originalText', 'leadingMarkdown', 'nodeKind', 'nodeRevision']) el.removeAttribute(key)
      }
      if (writingPreferences.pasteWithFormatting && !all && !crossesUnits) return view.pasteHTML(body.innerHTML)
      const slice = ProseMirrorDOMParser.fromSchema(state.schema).parseSlice(body)
      if ((all || crossesUnits) && writingPreferences.pasteWithFormatting) {
        const blocks = []
        const append = (node) => {
          if (node.type.name === 'writingUnit') node.forEach(append)
          else if (node.isBlock) blocks.push(node.type.create({ ...node.attrs, nodeId: crypto.randomUUID() }, node.content))
          else if (node.isInline) {
            const last = blocks.at(-1)
            if (last?.isTextblock) blocks[blocks.length - 1] = last.copy(last.content.append(Fragment.from(node)))
            else blocks.push(state.schema.nodes.paragraph.create({ nodeId: crypto.randomUUID() }, node))
          }
        }
        slice.content.forEach(append)
        if (blocks.length && crossesUnits && !all) return replaceAcrossWritingUnits(Slice.maxOpen(Fragment.fromArray(blocks)), blocks)
        if (blocks.length) return replaceWholeWritingDocument(text || body.textContent, { blocks, origin: 'structure' })
      }
      text ||= slice.content.textBetween(0, slice.content.size, '\n')
    }
    return Boolean(text && insertPlainText(text))
  }

  function handlePaste(event) {
    if (!eventBelongsToCanonicalEditor(event) || !editor.value) return
    if (!editor.value.view.composing) flushEditorSelection(editor.value.view)
    closeCommandMenu()
    emit('writing-paste', event)
    const text = event.clipboardData?.getData?.('text/plain')
    const html = event.clipboardData?.getData?.('text/html')
    if (!text && !html) return
    const plainShortcut = performance.now() - plainPasteShortcutAt < 1000
    plainPasteShortcutAt = -Infinity
    event.preventDefault()
    pasteClipboardContent({ text, html: plainShortcut && text ? '' : html })
  }

  return {
    trackPasteShortcut, selectionClipboardContent, handleClipboardCopy, pasteClipboardContent,
    handlePaste
  }
}
