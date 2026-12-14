import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { getBodyUiScale } from './useWritingCommandMenu.js'
import { resolveAnnotationDocumentRange } from '../services/writing/readonlyHighlightExtensions.js'
import {
  resolveEditorBlockSelection, collectDirectWritingBlocks, editorBlockPlainText, editorDocumentPositionAtBlockOffset
} from '../services/writing/writingEditorBlocks.js'
import { AllSelection } from '@tiptap/pm/state'
import { getWritingMarkdownPosition } from '../services/writing/writingDocumentSchema.js'
import { resolveCurrentLineOverlayGeometry } from '../services/writing/liveMarkdownPreview.js'

export function useWritingEditorSelection({
  editor, props, emit, currentDocument, notebookRoot, notebookSurface, commandMenu,
  closeCommandMenu, repositionCommandMenu, measureAndPositionCommandMenu
}) {
  const currentLineOverlay = ref({ visible: false, top: 0, left: 0, width: 0, height: 0 })
  let programmaticScrollUntil = 0
  let userScrollIntentUntil = 0

  // 初始化/切章产生的默认选区不是作者指定的续写起点。
  let hasExplicitPosition = false
  let referenceSelection = null

  function buildEditorPlainTextSnapshot(currentEditor, startBlockSelection, endBlockSelection) {
    const { from, to } = currentEditor.state.selection
    const blocks = collectDirectWritingBlocks(currentEditor.state.doc)
    const fullText = blocks.map((block) => block.text).join('\n')
    if (currentEditor.state.selection instanceof AllSelection) {
      return { text: fullText, beforeText: '', afterText: '' }
    }
    const findBlockIndex = (selection) => blocks.findIndex((block) => (
      block.pos === selection?.pos
      || (
        selection?.node?.attrs?.nodeId
        && block.node.attrs?.nodeId === selection.node.attrs.nodeId
      )
    ))
    const startIndex = findBlockIndex(startBlockSelection)
    const endIndex = findBlockIndex(endBlockSelection)
    if (startIndex < 0 || endIndex < startIndex) {
      return {
        text: currentEditor.state.doc.textBetween(from, to, '\n'),
        beforeText: currentEditor.state.doc.textBetween(0, from, '\n'),
        afterText: currentEditor.state.doc.textBetween(to, currentEditor.state.doc.content.size, '\n')
      }
    }
    const absoluteOffset = (index, localOffset) => {
      const prefix = blocks.slice(0, index).reduce((length, block) => length + block.text.length + 1, 0)
      return prefix + Math.max(0, Math.min(blocks[index].text.length, Number(localOffset) || 0))
    }
    const start = absoluteOffset(startIndex, startBlockSelection?.localOffset)
    const end = absoluteOffset(endIndex, endBlockSelection?.localOffset)
    return {
      text: fullText.slice(start, Math.max(start, end)),
      beforeText: fullText.slice(0, start),
      afterText: fullText.slice(Math.max(start, end))
    }
  }

  function readSelection(currentEditor) {
    const { from, to } = currentEditor.state.selection
    const startBlockSelection = resolveEditorBlockSelection(currentEditor, from)
    const endBlockSelection = from === to
      ? startBlockSelection
      : resolveEditorBlockSelection(currentEditor, Math.max(from, to - 1), to) || startBlockSelection
    const plainTextSnapshot = buildEditorPlainTextSnapshot(
      currentEditor,
      startBlockSelection,
      endBlockSelection
    )
    let cursorRect = null
    if (from !== to && currentEditor.state.selection !== referenceSelection) {
      try {
        const head = currentEditor.state.selection.head
        const domPosition = currentEditor.view.domAtPos(head, head === from ? -1 : 1)
        const caretRange = document.createRange()
        caretRange.setStart(domPosition.node, domPosition.offset)
        caretRange.collapse(true)
        const caretBox = caretRange.getBoundingClientRect()
        const coordinates = caretBox.height > 0
          ? caretBox
          : currentEditor.view.coordsAtPos(head, -1)
        cursorRect = {
          top: coordinates.top,
          right: coordinates.right,
          bottom: coordinates.bottom,
          left: coordinates.left
        }
      } catch {
        cursorRect = null
      }
    }
    return { from, to, startBlockSelection, endBlockSelection, plainTextSnapshot, cursorRect }
  }

  function buildSelectionSnapshot(currentEditor) {
    const { from, to, startBlockSelection, endBlockSelection, plainTextSnapshot, cursorRect } = readSelection(currentEditor)
    const startBlock = startBlockSelection?.node
    const resolveCanonicalTarget = (blockSelection) => {
      const unitId = String(blockSelection?.unit?.attrs?.unitId || '')
      const nodeId = String(blockSelection?.node?.attrs?.nodeId || '')
      const unit = (currentDocument.value?.content || []).find((candidate) => (
        String(candidate?.attrs?.unitId || '') === unitId
      ))
      const node = (unit?.content || []).find((candidate) => (
        String(candidate?.attrs?.nodeId || '') === nodeId
      ))
      return {
        unitId: unitId || null,
        unitRevision: Number(unit?.attrs?.unitRevision ?? blockSelection?.unit?.attrs?.unitRevision ?? 0),
        nodeId: nodeId || null,
        nodeRevision: Number(node?.attrs?.nodeRevision ?? blockSelection?.node?.attrs?.nodeRevision ?? 0)
      }
    }
    // editorContentToWritingDocument 会推进 canonical revision，但不会为了版本号
    // 再向 ProseMirror 回写一轮事务。选区身份因此必须按稳定 ID 回查当前文档，
    // 不能继续读取 editor node 上的旧 revision。
    const startTarget = resolveCanonicalTarget(startBlockSelection)
    const endTarget = resolveCanonicalTarget(endBlockSelection)
    const markdownFrom = getWritingMarkdownPosition(
      currentDocument.value,
      startTarget.nodeId,
      startBlockSelection?.localOffset
    )
    const markdownTo = getWritingMarkdownPosition(
      currentDocument.value,
      endTarget.nodeId,
      endBlockSelection?.localOffset
    )
    return {
      from,
      to,
      empty: from === to,
      text: plainTextSnapshot.text,
      beforeText: plainTextSnapshot.beforeText,
      afterText: plainTextSnapshot.afterText,
      currentNodeText: editorBlockPlainText(startBlock),
      hasExplicitPosition,
      cursorLocalOffset: Number(startBlockSelection?.localOffset || 0),
      selectionLocalStart: Number(startBlockSelection?.localOffset || 0),
      selectionLocalEnd: Number(endBlockSelection?.localOffset || 0),
      nodeId: startTarget.nodeId,
      unitId: startTarget.unitId,
      unitRevision: startTarget.unitRevision,
      selectionBookmark: currentEditor.state.selection.getBookmark(),
      documentRevision: Number(currentDocument.value?.revision || 0),
      nodeRevision: startTarget.nodeRevision,
      focusNodeId: currentEditor.state.selection.head === from ? startTarget.nodeId : endTarget.nodeId,
      startNodeId: startTarget.nodeId,
      startNodeRevision: startTarget.nodeRevision,
      endUnitId: endTarget.unitId,
      endUnitRevision: endTarget.unitRevision,
      endNodeId: endTarget.nodeId,
      endNodeRevision: endTarget.nodeRevision,
      markdownFrom,
      markdownTo,
      activeMarks: {
        bold: currentEditor.isActive('bold'),
        italic: currentEditor.isActive('italic'),
        strike: currentEditor.isActive('strike'),
        code: currentEditor.isActive('code')
      },
      cursorRect
    }
  }

  function trackSelectionTransaction(currentEditor, transaction) {
    // 从出处跳转时保留选中和复制，隐藏正文编辑浮条。
    if (transaction.selectionSet || transaction.docChanged) {
      referenceSelection = transaction.getMeta('pinaxSourceJump') ? currentEditor.state.selection : null
    }
  }

  function emitCurrentSelectionSnapshot(currentEditor, explicit = true) {
    hasExplicitPosition = explicit
    emit('selection-change', buildSelectionSnapshot(currentEditor))
  }

  function publishCurrentSelectionState(currentEditor, explicit = true) {
    const { from, to } = currentEditor.state.selection
    if (
      commandMenu.value.open
      && (from !== commandMenu.value.anchorFrom || to !== commandMenu.value.anchorTo)
    ) closeCommandMenu()
    emitCurrentSelectionSnapshot(currentEditor, explicit)
    updateCurrentLineOverlay()
    scrollTypewriterIntoView()
  }

  // 直接居中光标行，逐字输入时避免平滑滚动。
  function centerWritingPosition(currentEditor, position) {
    const scrollElement = getScrollElement()
    if (!scrollElement || !currentEditor.view.hasFocus()) return
    const coordinates = currentEditor.view.coordsAtPos(position, 1)
    const box = scrollElement.getBoundingClientRect()
    const delta = (coordinates.top + coordinates.bottom) / 2 - (box.top + box.height / 2)
    if (Math.abs(delta) > 1) {
      programmaticScrollUntil = Date.now() + 120
      // DOMRect is in visual pixels, scrollTop is in unscaled layout pixels.
      scrollElement.scrollTop += delta / getBodyUiScale()
    }
  }

  function scrollTypewriterIntoView() {
    const currentEditor = editor.value
    if (!props.typewriter || !currentEditor || currentEditor.isDestroyed || !currentEditor.state.selection.empty) return
    centerWritingPosition(currentEditor, currentEditor.state.selection.head)
  }

  function updateCurrentLineOverlay() {
    const currentEditor = editor.value
    const root = notebookRoot.value
    if (!props.typewriter || !currentEditor || !root || !currentEditor.view.hasFocus() || !currentEditor.state.selection.empty) {
      currentLineOverlay.value.visible = false
      return
    }
    try {
      const coordinates = currentEditor.view.coordsAtPos(currentEditor.state.selection.head, 1)
      const rootBox = root.getBoundingClientRect()
      const editorBox = currentEditor.view.dom.getBoundingClientRect()
      const bodyZoom = Number.parseFloat(getComputedStyle(document.body).zoom) || 1
      const measuredScale = root.offsetWidth > 0 ? rootBox.width / root.offsetWidth : 1
      const scale = bodyZoom !== 1 ? bodyZoom : measuredScale
      const lineHeight = Number.parseFloat(getComputedStyle(currentEditor.view.dom).lineHeight)
      const geometry = resolveCurrentLineOverlayGeometry({
        coordinates,
        rootBox,
        editorBox,
        lineHeight,
        scale
      })
      currentLineOverlay.value = geometry ? {
        visible: true,
        ...geometry
      } : { visible: false, top: 0, left: 0, width: 0, height: 0 }
    } catch {
      currentLineOverlay.value.visible = false
    }
  }

  function handleScrollOwnerScroll() {
    updateCurrentLineOverlay()
    const now = Date.now()
    const userOwned = now <= userScrollIntentUntil
    if (commandMenu.value.open && userOwned) {
      // 命令锚点属于原空行；用户主动浏览后不能把菜单钉在视口边缘、继续
      // 对离屏旧位置执行操作。
      closeCommandMenu()
    } else if (commandMenu.value.open && editor.value?.view) {
      repositionCommandMenu(editor.value.view)
    }
    // wheel/touch/滚动条意图优先于刚发生的打字机自动居中窗口；否则用户
    // 紧接着主动浏览时，滚动事件会被误吞，迟到 Ghost 仍会弹出。
    if (userOwned) emit('scroll-owner', { source: 'user' })
    else if (now > programmaticScrollUntil) emit('scroll-owner', { source: 'selection-follow' })
  }

  function markUserScrollIntent(event) {
    if (event.type === 'pointerdown' && event.target !== boundScrollOwner) return
    userScrollIntentUntil = Date.now() + 500
  }

  function handleViewportChange() {
    bindScrollOwner()
    updateCurrentLineOverlay()
    if (commandMenu.value.open && editor.value?.view) measureAndPositionCommandMenu(editor.value.view)
  }

  // 有章节标题时滚动整张稿纸，独立编辑时滚动正文容器。
  let boundScrollOwner = null

  function getScrollElement() {
    const root = notebookRoot.value
    return root?.closest?.('.wall__dossier-scroll')
      || notebookSurface.value?.$el
      || notebookSurface.value
      || null
  }

  function bindScrollOwner() {
    const nextOwner = getScrollElement()
    if (nextOwner === boundScrollOwner) return
    unbindScrollOwner()
    boundScrollOwner = nextOwner
    if (!boundScrollOwner) return
    boundScrollOwner.addEventListener('scroll', handleScrollOwnerScroll, { passive: true })
    for (const event of scrollIntents) boundScrollOwner.addEventListener(event, markUserScrollIntent, { passive: true })
  }

  const scrollIntents = ['wheel', 'touchmove', 'pointerdown']

  function unbindScrollOwner() {
    if (!boundScrollOwner) return
    boundScrollOwner.removeEventListener('scroll', handleScrollOwnerScroll)
    for (const event of scrollIntents) boundScrollOwner.removeEventListener(event, markUserScrollIntent)
    boundScrollOwner = null
  }

  watch(() => props.typewriter, () => nextTick(updateCurrentLineOverlay))

  onMounted(() => {
    nextTick(bindScrollOwner)
    window.addEventListener('resize', handleViewportChange, { passive: true })
    window.visualViewport?.addEventListener('resize', handleViewportChange, { passive: true })
    window.visualViewport?.addEventListener('scroll', handleViewportChange, { passive: true })
  })

  onBeforeUnmount(() => {
    unbindScrollOwner()
    window.removeEventListener('resize', handleViewportChange)
    window.visualViewport?.removeEventListener('resize', handleViewportChange)
    window.visualViewport?.removeEventListener('scroll', handleViewportChange)
  })

  function focus(options = {}) {
    const view = editor.value?.view
    if (!view) return
    view.focus()
    // 右键菜单关闭后同步恢复原来的选区方向。
    const { anchor, head } = view.state.selection
    const start = view.domAtPos(anchor)
    const end = view.domAtPos(head)
    window.getSelection()?.setBaseAndExtent(start.node, start.offset, end.node, end.offset)
    if (options.scrollIntoView !== false) view.dispatch(view.state.tr.scrollIntoView())
  }

  function blur() {
    return Boolean(editor.value?.commands.blur?.())
  }

  function hasEditorFocus() {
    return Boolean(editor.value?.view?.hasFocus?.())
  }

  function getSelection() {
    if (!editor.value) return null
    const { from, to, plainTextSnapshot, cursorRect } = readSelection(editor.value)
    return {
      from,
      to,
      empty: from === to,
      text: plainTextSnapshot.text,
      previousText: plainTextSnapshot.beforeText.slice(-1),
      nextText: plainTextSnapshot.afterText.slice(0, 1),
      cursorRect
    }
  }

  function getRootElement() {
    return editor.value?.view?.dom || null
  }

  function getAnnotationAnchorMetrics(annotation) {
    if (!editor.value || !annotation) return null
    const range = resolveAnnotationDocumentRange(annotation, editor.value.state.doc)
    if (!range) return null
    try {
      const startDom = editor.value.view.domAtPos(range.from, 1)
      const endDom = editor.value.view.domAtPos(range.to, -1)
      const domRange = document.createRange()
      domRange.setStart(startDom.node, startDom.offset)
      domRange.setEnd(endDom.node, endDom.offset)
      const box = domRange.getBoundingClientRect()
      if (box.height > 0) {
        return {
          from: range.from,
          to: range.to,
          viewportY: (box.top + box.bottom) / 2
        }
      }
      const start = editor.value.view.coordsAtPos(range.from, 1)
      const end = editor.value.view.coordsAtPos(range.to, -1)
      return {
        from: range.from,
        to: range.to,
        viewportY: (start.top + end.bottom) / 2
      }
    } catch {
      return null
    }
  }

  function setSelection(from, to = from, reveal = false) {
    if (!editor.value) return false
    const max = editor.value.state.doc.content.size
    const safeFrom = Math.max(1, Math.min(max, Number(from) || 1))
    const safeTo = Math.max(safeFrom, Math.min(max, Number(to) || safeFrom))
    const owner = editor.value
    const selected = owner.chain().focus(undefined, { scrollIntoView: false })
      .setTextSelection({ from: safeFrom, to: safeTo }).setMeta('pinaxSourceJump', reveal).run()
    // A reference jump may be requested while this editor is still behind the
    // settings tab. Tiptap applies focus on the next frame.
    if (selected && reveal) requestAnimationFrame(() => {
      if (owner !== editor.value || owner.isDestroyed) return
      const selection = owner.state.selection
      if (selection.from === safeFrom && selection.to === safeTo) centerWritingPosition(owner, safeFrom)
    })
    return selected
  }

  function findTextRange(query, occurrence = 0, nodeId = null) {
    if (!editor.value || !String(query || '')) return null
    const queryText = String(query)
    const needle = queryText.toLocaleLowerCase()
    const requestedOccurrence = Number.isFinite(Number(occurrence)) ? Math.max(0, Number(occurrence)) : 0
    let seen = 0
    let result = null

    // 只遍历 writingUnit 的直接块：blockquote 内部 paragraph 是编辑器实现，
    // canonical ID/偏移属于外层 quote，不能把内部节点当成另一个正文块。
    editor.value.state.doc.forEach((unit, unitPos) => {
      unit.forEach((node, blockOffset) => {
        if (result || (nodeId && node.attrs?.nodeId !== nodeId)) return
        const location = { node, pos: unitPos + 1 + blockOffset }
        const haystack = editorBlockPlainText(node).toLocaleLowerCase()
        let index = haystack.indexOf(needle)
        while (index >= 0) {
          if (seen === requestedOccurrence) {
            result = {
              from: editorDocumentPositionAtBlockOffset(location, index),
              to: editorDocumentPositionAtBlockOffset(location, index + queryText.length)
            }
            return
          }
          seen += 1
          index = haystack.indexOf(needle, index + needle.length)
        }
      })
    })
    return result
  }

  function selectText(query, occurrence = 0, nodeId = null) {
    const range = findTextRange(query, occurrence, nodeId)
    return range ? setSelection(range.from, range.to) : false
  }

  function selectNodeRange(startNodeId, startOffset, endNodeId, endOffset, reveal = false) {
    const startNode = findNodeRange(startNodeId)
    const endNode = findNodeRange(endNodeId || startNodeId)
    if (!editor.value || !startNode || !endNode) return false
    if (endNode.from < startNode.from) return false
    const from = editorDocumentPositionAtBlockOffset(startNode, startOffset)
    const to = editorDocumentPositionAtBlockOffset(endNode, endOffset)
    if (!Number.isFinite(from) || !Number.isFinite(to)) return false
    if (to < from) return false
    return setSelection(from, to, reveal)
  }

  function findNodeRange(nodeId) {
    if (!editor.value || !nodeId) return null
    const location = collectDirectWritingBlocks(editor.value.state.doc)
      .find(({ node }) => node.attrs?.nodeId === nodeId)
    if (!location) return null
    const { node, pos } = location
    return {
        nodeId,
        pos,
        from: editorDocumentPositionAtBlockOffset({ node, pos }, 0),
        to: editorDocumentPositionAtBlockOffset({ node, pos }, editorBlockPlainText(node).length),
        textLength: editorBlockPlainText(node).length,
        node
    }
  }

  // 初次点段旁操作时，按该段末尾定位。已有光标时保留作者选定的落笔处。
  function activateBlockTarget({ nodeId }) {
    if (hasExplicitPosition) return
    const range = findNodeRange(nodeId)
    if (!range) return
    if (editor.value.state.selection.from === range.to) emitCurrentSelectionSnapshot(editor.value)
    else editor.value.commands.setTextSelection(range.to)
  }

  function focusNode(nodeId) {
    const range = findNodeRange(nodeId)
    if (!editor.value || !range) return false
    const position = Math.max(1, Number(range.from) || 1)
    const focused = editor.value.chain().focus(undefined, { scrollIntoView: false }).setTextSelection({ from: position, to: position }).run()
    editor.value.commands.scrollIntoView?.()
    return Boolean(focused)
  }

  function focusWritingUnit(unitId) {
    const currentEditor = editor.value
    if (!currentEditor || !unitId) return false
    let position = null
    currentEditor.state.doc.forEach((unit, unitPos) => {
      if (position != null || String(unit?.attrs?.unitId || '') !== String(unitId)) return
      let firstTextblockOffset = null
      unit.forEach((node, offset) => {
        if (firstTextblockOffset == null && node.isTextblock) firstTextblockOffset = offset
      })
      position = unitPos + 1 + Number(firstTextblockOffset || 0) + 1
    })
    if (position == null) return false
    const focused = currentEditor.chain().focus(undefined, { scrollIntoView: false }).setTextSelection(position).scrollIntoView().run()
    return Boolean(focused)
  }

  function captureSelectionBookmark() {
    return editor.value?.state.selection.getBookmark() || null
  }

  // 双栏提交和 selection-change 共用同一份选区计算。
  function getSelectionSnapshot() {
    return editor.value ? buildSelectionSnapshot(editor.value) : null
  }

  function restoreSelectionBookmark(bookmark, options = {}) {
    if (!editor.value || !bookmark?.resolve) return false
    try {
      const view = editor.value.view
      const selection = bookmark.resolve(editor.value.state.doc)
      view.dispatch(editor.value.state.tr.setSelection(selection))
      // tiptap commands.focus() 走异步 focus 管理：右键菜单刚卸载、焦点还在
      // 菜单按钮上时，DOM 选区可能滞留不画——journey/用户看到的仍是“无选区”。
      // view.focus() 同步聚焦并从内部 state 回写 DOM selection。
      view.focus()
      if (options.scrollIntoView === false) {
        const dom = view.domAtPos(editor.value.state.selection.from)
        const targetNode = dom.node instanceof Element ? dom.node : dom.node.parentElement
        targetNode?.scrollIntoView?.({ block: 'nearest' })
      }
      return true
    } catch {
      return false
    }
  }

  function focusAssistantEdit(changeId, proposalId) {
    const edit = [...(notebookRoot.value?.querySelectorAll('.assistant-inline-edit') || [])]
      .find(item => item.dataset.changeId === changeId && (!proposalId || item.dataset.proposalId === proposalId))
    if (!edit) return false
    edit.scrollIntoView({ block: 'center' })
    edit.querySelector('button:not(:disabled)')?.focus({ preventScroll: true })
    return true
  }

  return {
    currentLineOverlay, activateBlockTarget, trackSelectionTransaction, emitCurrentSelectionSnapshot,
    publishCurrentSelectionState, scrollTypewriterIntoView, updateCurrentLineOverlay,
    getScrollElement, focus, blur, hasEditorFocus, getSelection, getRootElement,
    getAnnotationAnchorMetrics, setSelection, findTextRange, selectText, selectNodeRange,
    findNodeRange, focusNode, focusWritingUnit, captureSelectionBookmark, getSelectionSnapshot,
    restoreSelectionBookmark, focusAssistantEdit
  }
}
