<template>
  <section
    ref="notebookRoot"
    class="writing-notebook-editor"
    :data-block-boundaries="writingPreferences.zen ? 'hidden' : writingPreferences.blockBoundaries"
    :class="{ 'is-focus-paragraph': focusParagraph, 'is-composing': interactionComposing || compositionSettling }"
    aria-label="实时 Markdown 写作编辑器"
    @compositionstart.capture="handleCompositionStart"
    @compositionend.capture="handleCompositionEnd"
    @copy.capture="handleClipboardCopy"
    @cut.capture="handleClipboardCopy"
    @paste.capture="handlePaste"
    @beforeinput.capture="handleNotebookBeforeInput"
    @keydown.capture="handleNotebookHistoryKeydown"
  >
    <EditorContent
      v-if="editor"
      ref="notebookSurface"
      :editor="editor"
      class="writing-notebook-editor__surface"
      @contextmenu="handleContextMenu"
    />

    <WritingMentionPreview v-if="worldbookMentions.length" :surface="notebookRoot" :entries="worldbookEntries"
      :mentions="worldbookMentions" @open="emit('worldbook-mention-click', $event)" />

    <div
      v-if="currentLineOverlay.visible"
      class="writing-current-line"
      :style="{
        top: `${currentLineOverlay.top}px`,
        left: `${currentLineOverlay.left}px`,
        width: `${currentLineOverlay.width}px`,
        height: `${currentLineOverlay.height}px`
      }"
      aria-hidden="true"
    ></div>

    <Teleport to="body">
      <div
        v-if="commandMenu.open"
        class="writing-command-menu-shell"
        :class="{
          'is-submenu-left': commandMenu.submenuPlacement === 'left',
          'is-stacked': commandMenu.submenuPlacement === 'below',
          'is-sublevel': Boolean(activeWritingSection)
        }"
        :style="{
          top: `${commandMenu.top}px`,
          left: `${commandMenu.left}px`,
          width: `${commandMenu.width}px`
        }"
        @mousedown.prevent
      >
        <div
          ref="commandMenuRef"
          class="writing-command-menu"
          role="menu"
          aria-label="插入写作内容"
          :aria-activedescendant="activeWritingSection ? undefined : `writing-command-${commandMenu.activeIndex}`"
          :style="{ maxHeight: `${commandMenu.maxHeight}px` }"
        >
          <button
            v-for="(command, index) in availableWritingMenuItems"
            :id="`writing-command-${index}`"
            :key="command.id"
            type="button"
            role="menuitem"
            tabindex="-1"
            class="writing-command-menu__item"
            :class="{ 'is-active': isRootWritingCommandActive(command, index) }"
            @mouseenter="activateRootWritingCommand(index)"
            @click="runRootWritingCommand(index)"
          >
            <component :is="command.icon" :size="16" :stroke-width="1.7" aria-hidden="true" />
            <span class="writing-command-menu__copy">
              <strong>{{ command.label }}</strong>
              <small>{{ command.description }}</small>
            </span>
            <ChevronRight
              v-if="command.children?.length"
              :size="15"
              :stroke-width="1.8"
              class="writing-command-menu__expand"
              aria-hidden="true"
            />
          </button>
        </div>

        <div
          v-if="activeWritingSection"
          ref="commandSubmenuRef"
          class="writing-command-menu writing-command-submenu"
          role="menu"
          :aria-label="activeWritingSection.label"
          :aria-activedescendant="`writing-subcommand-${commandMenu.activeIndex}`"
          :style="{ maxHeight: `${commandMenu.maxHeight}px` }"
        >
          <div class="writing-command-submenu__title">
            <!-- W2：子菜单标题可点击返回一级（移动端二级视图的返回入口） -->
            <button
              type="button"
              class="writing-command-submenu__back"
              :aria-label="`返回 ${activeWritingSection.label} 上一级`"
              @click="leaveWritingCommandSection()"
            >← <span>{{ activeWritingSection.label }}</span></button>
          </div>
          <button
            v-for="(command, index) in activeWritingCommands"
            :id="`writing-subcommand-${index}`"
            :key="command.id"
            type="button"
            role="menuitem"
            tabindex="-1"
            class="writing-command-menu__item"
            :class="{ 'is-active': index === commandMenu.activeIndex }"
            @mouseenter="commandMenu.activeIndex = index"
            @click="runWritingCommand(index)"
          >
            <component :is="command.icon" :size="16" :stroke-width="1.7" aria-hidden="true" />
            <span class="writing-command-menu__copy">
              <strong>{{ command.label }}</strong>
              <small>{{ command.description }}</small>
            </span>
          </button>
        </div>
      </div>
    </Teleport>

    <div v-if="!editor" class="writing-notebook-editor__loading">正在建立写作面……</div>
  </section>
</template>

<script setup>
import { useWritingEditorClipboard } from '../../composables/useWritingEditorClipboard.js'
import { useWritingEditorUnits } from '../../composables/useWritingEditorUnits.js'
import { useWritingEditorSelection } from '../../composables/useWritingEditorSelection.js'
import WritingMentionPreview from './WritingMentionPreview.vue'
import { uiLocale } from '../../i18n/index.js'
import { computed, onBeforeUnmount, ref, toRaw, watch } from 'vue'
import { EditorContent, useEditor } from '@tiptap/vue-3'
import { useWritingTypographyStore } from '../../stores/writingTypographyStore.js'
import { useWritingCommandMenu } from '../../composables/useWritingCommandMenu.js'
import StarterKit from '@tiptap/starter-kit'
import { UniqueID } from '@tiptap/extension-unique-id'
import { createAssistantEditDecorations, assistantEditDecorationKey } from '../../services/writing/assistantEditDecorations.js'
import { blockGapPluginKey, createBlockGapExtension } from '../../services/writing/blockGapExtension.js'
import { createInlineSuggestionExtension, inlineSuggestionPluginKey } from '../../services/writing/inlineSuggestionExtension.js'
import { createLiveMarkdownExtension, createLiveMarkdownInputExtension, liveMarkdownPluginKey } from '../../services/writing/liveMarkdownExtension.js'
import {
  annotationPluginKey, createAnnotationDecorationExtension, worldbookMentionPluginKey,
  createWorldbookMentionExtension, focusParagraphPluginKey, createFocusParagraphExtension
} from '../../services/writing/readonlyHighlightExtensions.js'
import { resolveEditorBlockSelection, editorDocumentPositionAtBlockOffset } from '../../services/writing/writingEditorBlocks.js'
import {
  stopHandledKey, coversWritingDocument, flushEditorSelection, isDirectWritingUnitParagraph,
  createBlankAreaClickSyncExtension, createSelectAllHandlerExtension,
  createWritingUnitIntegrityExtension, crossUnitTextSelection, selectedWritingUnitIds
} from '../../services/writing/writingIntegrityExtensions.js'
import { AllSelection, NodeSelection, TextSelection } from '@tiptap/pm/state'
import { closeHistory, isHistoryTransaction, redoNoScroll, undoNoScroll } from '@tiptap/pm/history'
import { AddMarkStep, RemoveMarkStep } from '@tiptap/pm/transform'
import { ChevronRight } from 'lucide-vue-next'
import {
  createWritingDocument, editorContentToWritingDocument, getWritingDocumentMarkdown,
  writingDocumentToEditorContent
} from '../../services/writing/writingDocumentSchema.js'
import {
  MediaReferenceNode,
  WritingDocumentNode,
  WritingNodeAttributes,
  WritingUnitNode
} from '../../services/writing/writingUnitExtension.js'
import {
  WRITING_INTERACTION_OWNER,
  blocksPassiveInlineSuggestion
} from '../../services/writing/writingInteractionPolicy.js'

const writingPreferences = useWritingTypographyStore()
writingPreferences.init()
const props = defineProps({
  assistantReview: { type: Object, default: null },
  taskUnitId: { type: String, default: '' },
  blockMenuEnabled: Boolean,
  modelValue: { type: String, default: '' },
  document: { type: Object, default: null },
  editable: { type: Boolean, default: true },
  annotations: { type: Array, default: () => [] },
  worldbookEntries: { type: Array, default: () => [] },
  worldbookMentions: { type: Array, default: () => [] },
  activeAnnotationId: { type: String, default: null },
  inlineSuggestion: { type: String, default: '' },
  inlineSuggestionVisible: Boolean,
  inlineSuggestionGenerating: Boolean,
  inlineSuggestionRequesting: Boolean,
  inlineSuggestionError: { type: String, default: '' },
  typewriter: Boolean,
  focusParagraph: Boolean,
  blockComposerOpen: Boolean,
  blockComposerTarget: { type: Object, default: null },
  blockPreview: { type: Object, default: null },
  blockComposerEnabled: { type: Boolean, default: true },
  interventionEnabled: { type: Boolean, default: false },
  atomicUndoAvailable: Boolean,
  atomicRedoAvailable: Boolean,
  historyLocked: Boolean,
  interactionOwner: { type: String, default: WRITING_INTERACTION_OWNER.EDITOR },
  beforeDestructiveEdit: { type: Function, default: null },
  blockGapId: { type: String, default: 'authoring-block-gap' }
})

const emit = defineEmits(['update:modelValue', 'update:document', 'selection-change', 'unit-transition', 'input', 'context-menu', 'annotation-click', 'worldbook-mention-click', 'writing-command', 'open-block-composer', 'open-intervention', 'accept-block-preview', 'dismiss-block-preview', 'accept-inline-suggestion', 'dismiss-inline-suggestion', 'cycle-inline-suggestion', 'retry-inline-suggestion', 'history-command', 'command-menu-change', 'composition-change', 'writing-paste', 'editor-focus', 'editor-blur', 'scroll-owner', 'ready', 'assistant-edit-action'])

const initialDocument = props.document || createWritingDocument(props.modelValue)
const notebookRoot = ref(null)
const notebookSurface = ref(null)
const interactionComposing = ref(false)
const compositionSettling = ref(false)
let applyingExternalDocument = false
let compositionRefreshTimer = null
let componentUnmounting = false
let structuralCompositionSelection = null
// U42：selectAll() 命令的作者意图标记。PM 在 writingUnit 包裹的文档中
// 可能将全选映射为 TextSelection 而非 AllSelection（DOM 选区不含结构边界），
// 导致 handleCompositionStart 的 instanceof 检查失败。此标记在 selectAll()
// 和实际 compositionstart 之间持续生效，不依赖 PM 选区类型。
let selectAllIntentActive = false
let compositionSessionToken = 0
let editorDocumentGeneration = 0

const blockGapDomId = computed(() => String(props.blockGapId || 'authoring-block-gap').replace(/[^a-zA-Z0-9_-]/g, '') || 'authoring-block-gap')
const blockGapSelector = computed(() => `#${blockGapDomId.value}`)

const inlineSuggestionAnchor = ref(null)

function isInlineSuggestionLayerBlocked() {
  return interactionComposing.value
    || compositionSettling.value
    || commandMenu.value.open
    || props.blockComposerOpen
    || Boolean(props.blockPreview?.text)
    || blocksPassiveInlineSuggestion(props.interactionOwner)
}

function handleNotebookBeforeInput(event) {
  if (!eventBelongsToCanonicalEditor(event) || event.defaultPrevented) return
  const pendingSelection = structuralCompositionSelection
  const currentEditor = editor.value
  // Chromium can commit as plain insertText after its provisional text was
  // rejected, with no compositionend when it already left the editing DOM.
  if (pendingSelection && currentEditor?.isEditable && event.cancelable && event.data &&
      (event.inputType === 'insertFromComposition' || event.inputType === 'insertText' && !event.isComposing) &&
      pendingSelection.$from.doc === currentEditor.state.doc) {
    stopHandledKey(event)
    currentEditor.view.dispatch(currentEditor.state.tr.setSelection(pendingSelection))
    insertPlainText(event.data)
    cancelPendingComposition('committed')
    refreshInlineSuggestionLayer()
    return
  }
  if (event.isComposing ||
      interactionComposing.value || compositionSettling.value) return
  if (!['deleteByCut', 'deleteByDrag', 'deleteContentBackward', 'deleteContentForward'].includes(event.inputType)) return
  if (!currentEditor?.isEditable || currentEditor.view.composing) return
  flushEditorSelection(currentEditor.view)
  if (currentEditor.state.selection.empty || !event.cancelable) return
  stopHandledKey(event)
  deleteSelection()
}

function handleNotebookHistoryKeydown(event) {
  trackPasteShortcut(event)
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || interactionComposing.value || compositionSettling.value) return
  if (!eventBelongsToCanonicalEditor(event)) return
  const currentEditor = editor.value
  if (currentEditor?.isEditable && !currentEditor.view.composing && event.key === 'Enter' &&
      !event.ctrlKey && !event.metaKey && !event.altKey) {
    flushEditorSelection(currentEditor.view)
    if (crossUnitTextSelection(currentEditor.state)) {
      stopHandledKey(event)
      insertPlainText('\n')
      return
    }
  }
  if (currentEditor?.isEditable && !currentEditor.view.composing && ['Backspace', 'Delete'].includes(event.key)) {
    // Read the current mouse selection even when native selectionchange has
    // not reached ProseMirror yet (e.g. release the mouse and press Delete).
    flushEditorSelection(currentEditor.view)
    if (!currentEditor.state.selection.empty) {
      stopHandledKey(event)
      deleteSelection()
      return
    }
  }
  const modifier = event.ctrlKey || event.metaKey
  if (!modifier || event.altKey) return
  const key = String(event.key || '').toLowerCase()
  const undoRequested = key === 'z' && !event.shiftKey
  const redoRequested = (key === 'z' && event.shiftKey) || (key === 'y' && !event.shiftKey)
  if ((undoRequested || redoRequested) && props.historyLocked) {
    stopHandledKey(event)
    emit('history-command', redoRequested ? 'redo' : 'undo')
  } else if (undoRequested && props.atomicUndoAvailable) {
    stopHandledKey(event)
    emit('history-command', 'undo')
  } else if (redoRequested && props.atomicRedoAvailable) {
    stopHandledKey(event)
    emit('history-command', 'redo')
  }
}

function writingInputType(transaction) {
  const explicit = transaction.getMeta('writingInputOrigin')
  if (explicit) return explicit
  if (transaction.getMeta('writingAgentInsert')) return 'writing-agent'
  if (isHistoryTransaction(transaction)) {
    const historyMeta = Object.values(transaction.meta || {})
      .find((value) => value && typeof value === 'object' && 'redo' in value && 'historyState' in value)
    return historyMeta?.redo ? 'historyRedo' : 'historyUndo'
  }
  return transaction.getMeta('uiEvent') || 'input'
}

watch(uiLocale, () => {
  if (editor.value && !editor.value.isDestroyed) editor.value.view.dispatch(editor.value.state.tr.setMeta(blockGapPluginKey, true).setMeta('addToHistory', false))
})

const BlockGapDecorations = createBlockGapExtension({
  getState: () => ({
    blockComposerEnabled: props.blockComposerEnabled,
    blockPreview: props.blockPreview,
    blockComposerOpen: props.blockComposerOpen,
    blockComposerTarget: props.blockComposerTarget,
    interventionEnabled: props.interventionEnabled
  }),
  getBlockGapDomId: () => blockGapDomId.value,
  getBlockGapSelector: () => blockGapSelector.value,
  isBlockedForEscape: () => interactionComposing.value || commandMenu.value.open,
  onOpenBlockComposer(payload) {
    activateBlockTarget(payload)
    emit('open-block-composer', payload)
  },
  onOpenIntervention(payload) {
    activateBlockTarget(payload)
    emit('open-intervention', payload)
  },
  onDismissBlockPreview: () => emit('dismiss-block-preview')
})

const LiveMarkdownInput = createLiveMarkdownInputExtension({
  isComposing: () => interactionComposing.value || compositionSettling.value,
  isDirectWritingUnitParagraph
})

const {
  commandMenuRef,
  commandSubmenuRef,
  commandMenu,
  availableWritingMenuItems,
  activeWritingSection,
  activeWritingCommands,
  closeCommandMenu,
  measureAndPositionCommandMenu,
  repositionCommandMenu,
  leaveWritingCommandSection,
  runWritingCommand,
  isRootWritingCommandActive,
  activateRootWritingCommand,
  runRootWritingCommand,
  WritingCommandMenu
} = useWritingCommandMenu({
  notebookRoot,
  getEditor: () => editor.value,
  getDocument: () => currentDocument.value,
  resolveEditorBlockSelection,
  isDirectWritingUnitParagraph,
  isComposing: () => interactionComposing.value || compositionSettling.value,
  isBlockedForOpen: blockedOwners => Boolean(props.blockPreview?.text) || blockedOwners.includes(props.interactionOwner),
  onInsertDivider: () => insertDivider(),
  onWritingCommand: payload => emit('writing-command', payload),
  onCommandMenuChange: open => emit('command-menu-change', open),
  onDismissInlineSuggestion: () => emit('dismiss-inline-suggestion')
})

const BlankAreaClickSync = createBlankAreaClickSyncExtension()
const SelectAllHandler = createSelectAllHandlerExtension()
const WritingUnitIntegrity = createWritingUnitIntegrityExtension({
  hasStructuralCompositionSelection: () => Boolean(structuralCompositionSelection),
  isApplyingExternalDocument: () => applyingExternalDocument,
  isComposing: () => interactionComposing.value || compositionSettling.value,
  onReplaceWholeDocument: (text, options) => replaceWholeWritingDocument(text, options),
  onInsertPlainText: text => insertPlainText(text),
  onDeleteSelection: () => deleteSelection()
})

const currentDocument = ref(initialDocument)

const editor = useEditor({
  extensions: [
    StarterKit.configure({
      document: false,
      heading: { levels: [1, 2, 3] },
      // canonical writingDocument 只建模 prose/heading/divider/quote；关闭
      // 无法无损往返的节点，避免列表/代码块/硬换行在保存时被吞稿。
      bulletList: false,
      orderedList: false,
      listItem: false,
      codeBlock: false,
      hardBreak: false,
      history: true
    }),
    WritingDocumentNode,
    WritingUnitNode,
    MediaReferenceNode,
    WritingNodeAttributes,
    WritingUnitIntegrity,
    BlankAreaClickSync,
    SelectAllHandler,
    createAnnotationDecorationExtension({
      getAnnotations: () => props.annotations,
      getActiveAnnotationId: () => props.activeAnnotationId,
      onAnnotationClick: id => emit('annotation-click', id)
    }),
    createWorldbookMentionExtension({ getMentions: () => props.worldbookMentions }),
    BlockGapDecorations,
    createFocusParagraphExtension({ isEnabled: () => props.focusParagraph }),
    LiveMarkdownInput,
    createLiveMarkdownExtension({
      isBlockMenuEnabled: () => props.blockMenuEnabled,
      getTaskUnitId: () => props.taskUnitId,
      isDirectWritingUnitParagraph,
      onContextMenu: (event, detail) => emit('context-menu', event, detail),
      onBlur: closeCommandMenu
    }),
    WritingCommandMenu,
    createInlineSuggestionExtension({
      getState: () => ({
        suggestion: String(props.inlineSuggestion || ''),
        visible: Boolean(props.inlineSuggestionVisible && props.inlineSuggestion),
        generating: Boolean(props.inlineSuggestionGenerating),
        requesting: Boolean(props.inlineSuggestionRequesting),
        error: String(props.inlineSuggestionError || '')
      }),
      isBlocked: isInlineSuggestionLayerBlocked,
      getAnchor: () => inlineSuggestionAnchor.value,
      setAnchor: (value) => { inlineSuggestionAnchor.value = value },
      onAccept: (mode) => emit('accept-inline-suggestion', mode),
      onDismiss: () => emit('dismiss-inline-suggestion'),
      onRetry: () => emit('retry-inline-suggestion'),
      onCycle: (delta) => emit('cycle-inline-suggestion', delta)
    }),
    createAssistantEditDecorations({ getReview: () => props.assistantReview, getDocument: () => currentDocument.value, act: payload => emit('assistant-edit-action', payload) }),
    UniqueID.configure({
      types: ['paragraph', 'heading', 'horizontalRule', 'blockquote', 'mediaReference'],
      attributeName: 'nodeId',
      generateID: ({ node, pos }) => `node-editor-${node.type.name}-${pos}-${Date.now().toString(36)}`
    })
  ],
  content: {
    type: 'doc',
    content: writingDocumentToEditorContent(toRaw(currentDocument.value))
  },
  editable: props.editable,
  onCreate({ editor: currentEditor }) {
    emit('ready', currentEditor)
    // 初始 document 已由父页完成 hydrate。这里不能伪装成一次用户编辑，
    // 否则刚打开章节就会进入未保存 → 自动保存，并触发观察器与“已保存”闪现。
    emitCurrentSelectionSnapshot(currentEditor, false)
    updateCurrentLineOverlay()
  },
  onUpdate({ editor: currentEditor, transaction }) {
    if (!transaction.docChanged) return
    // U33：键盘 undo/redo 的事务副作用可能使 PM view 丢失焦点（DOM 重渲染
    // 替换含 caret 的节点），导致后续 redo/继续编辑的键盘事件无法到达编辑器。
    // historyUndo/historyRedo 后显式恢复焦点。
    if (writingInputType(transaction) === 'historyUndo' || writingInputType(transaction) === 'historyRedo') {
      if (!currentEditor.view.dom.contains(document.activeElement)) {
        // setTimeout 而非 nextTick：PM 事务的 DOM 渲染在 microtask 之后，
        // nextTick 的 focus 会被后续渲染覆盖。
        setTimeout(() => {
          if (componentUnmounting || !currentEditor.view || currentEditor.isDestroyed) return
          currentEditor.commands.focus(undefined, { scrollIntoView: false })
        }, 0)
      }
    }
    const transition = transaction.getMeta('writingUnitTransition') || null
    emitDocument(currentEditor, transition, transaction)
    // Tiptap 会先发 selectionUpdate、再发 update。文本事务若在前一个事件里
    // 发布选区，markdown 偏移仍会按旧 document 计算。文档真源更新后在这里
    // 统一发布一次；父页随后处理 input 时拿到的也是同一 revision 的选区。
    publishCurrentSelectionState(currentEditor, !applyingExternalDocument)
    if (transition) emit('unit-transition', transition)
    emit('input', {
      inputType: writingInputType(transaction),
      composing: Boolean(transaction.getMeta('composition'))
    })
  },
  onSelectionUpdate({ editor: currentEditor, transaction }) {
    if (applyingExternalDocument) return
    // docChanged 事务由紧随其后的 onUpdate 在 currentDocument 更新后发布，
    // 防止同一次输入出现一份旧 markdown 坐标和一份新坐标。
    if (transaction?.docChanged) return
    publishCurrentSelectionState(currentEditor)
  },
  onTransaction({ editor: currentEditor, transaction }) {
    trackSelectionTransaction(currentEditor, transaction)
    // 光标处 Ctrl/Cmd+B/I 只改变 stored marks，不一定触发 selectionUpdate
    // 或 docChanged；仍需把真实 Tiptap mark 状态同步给外层工具栏。
    if (!applyingExternalDocument && transaction.storedMarksSet && !transaction.docChanged && !transaction.selectionSet) {
      emitCurrentSelectionSnapshot(currentEditor)
    }
  },
  onFocus({ editor: currentEditor }) {
    // 点击默认章首可能不改变 selection，focus 仍代表作者明确选了这里。
    if (!applyingExternalDocument) {
      emitCurrentSelectionSnapshot(currentEditor)
    }
    emit('editor-focus')
    updateCurrentLineOverlay()
    scrollTypewriterIntoView()
  },
  onBlur() {
    closeCommandMenu()
    currentLineOverlay.value.visible = false
    emit('editor-blur')
  }
})

const {
  currentLineOverlay, activateBlockTarget, trackSelectionTransaction, emitCurrentSelectionSnapshot,
  publishCurrentSelectionState, scrollTypewriterIntoView, updateCurrentLineOverlay,
  getScrollElement, focus, blur, hasEditorFocus, getSelection, getRootElement,
  getAnnotationAnchorMetrics, setSelection, findTextRange, selectText, selectNodeRange,
  findNodeRange, focusNode, focusWritingUnit, captureSelectionBookmark, getSelectionSnapshot,
  restoreSelectionBookmark, focusAssistantEdit
} = useWritingEditorSelection({
  editor, props, emit, currentDocument, notebookRoot, notebookSurface, commandMenu,
  closeCommandMenu, repositionCommandMenu, measureAndPositionCommandMenu
})

const {
  sealEditorHistoryGroup, createPlainTextParagraphs, replaceWholeWritingDocument,
  insertPlainText, insertDivider, insertAsNewWritingUnit, insertMediaReference,
  insertWritingUnitBatch, replaceWritingUnit, normalizeParagraphs, restoreWritingUnitSnapshot,
  splitWritingUnit, mergeWritingUnit, moveWritingUnit, replaceAcrossWritingUnits,
  deleteSelection
} = useWritingEditorUnits({
  editor, props, currentDocument, getSelection
})

const {
  trackPasteShortcut, selectionClipboardContent, handleClipboardCopy, pasteClipboardContent,
  handlePaste
} = useWritingEditorClipboard({
  editor, writingPreferences, emit, getSelection, closeCommandMenu,
  eventBelongsToCanonicalEditor, insertPlainText, replaceWholeWritingDocument,
  replaceAcrossWritingUnits, deleteSelection
})

// A character-format edit preserves the imported paragraph's own line ending.
// The Markdown renderer otherwise supplies one even when the next block owns it.
function preserveMarkEditSpacing(previous, next) {
  next.content.forEach((unit, unitIndex) => {
    unit.content.forEach((node, nodeIndex) => {
      const old = previous.content[unitIndex]?.content[nodeIndex]
      if (!old || old.attrs.nodeId !== node.attrs.nodeId) return
      node.attrs.leadingMarkdown = old.attrs.leadingMarkdown
      if (node.type !== 'paragraph' || old.attrs.rawMarkdown == null || node.attrs.rawMarkdown != null) return
      const body = getWritingDocumentMarkdown({ content: [{ content: [node] }] })
        .slice((node.attrs.leadingMarkdown || '').length).replace(/\n$/u, '')
      const ending = old.attrs.rawMarkdown.match(/[\r\n]*$/u)[0]
      node.attrs.rawMarkdown = body + ending
      node.attrs.originalText = old.attrs.originalText
    })
  })
}

function emitDocument(currentEditor, transition, transaction) {
  const historyBaseline = transaction.getMeta('writingHistoryBaseline')
  const baseline = historyBaseline ? { ...historyBaseline, revision: currentDocument.value.revision } : currentDocument.value
  const nextDocument = editorContentToWritingDocument(currentEditor.getJSON(), toRaw(baseline))
  if (historyBaseline) {
    for (const [unitIndex, unit] of nextDocument.content.entries()) {
      for (const [nodeIndex, node] of unit.content.entries()) {
        const previous = historyBaseline.content[unitIndex]?.content[nodeIndex]
        if (previous?.attrs.nodeId === node.attrs.nodeId) node.attrs.leadingMarkdown = previous.attrs.leadingMarkdown
      }
    }
  }
  if (transaction.steps.length && transaction.steps.every(step => step instanceof AddMarkStep || step instanceof RemoveMarkStep)) {
    preserveMarkEditSpacing(currentDocument.value, nextDocument)
  }
  currentDocument.value = nextDocument
  if (currentEditor.storage) currentEditor.storage.writingDocument = nextDocument
  // 结构 transaction 的新文档与 transition 必须同拍交给父层。若父层先按
  // 普通文本变更重定位批注、随后才收到 split/merge，重复词会被第一次
  // 模糊匹配永久改错 offset，第二次 typed reconcile 已无法恢复。
  emit('update:document', nextDocument, transition)
  emit('update:modelValue', getWritingDocumentMarkdown(nextDocument))
}

function handleContextMenu(event) {
  const target = event?.target instanceof Element ? event.target : null
  // block composer / editable draft 是嵌在 EditorContent 内的独立表单所有者。
  // 它们必须保留系统右键菜单，绝不能把 cut/delete/paste 转发到旧的 PM 选区。
  if (
    !target?.closest?.('.ProseMirror')
    || target.closest(blockGapSelector.value)
    || target.closest('textarea, input, select, [contenteditable="true"]:not(.ProseMirror)')
  ) return
  event.preventDefault()
  // 鼠标右键的 button=2；Shift+F10/Menu 键及触屏长按通常为 0。后两者
  // 应保留浏览器已建立的 caret/selection，而不是拿合成坐标再命中别处。
  const keyboardTriggered = Number(event?.button || 0) !== 2
  // 右键点在现有选区外时，让“拆分/合并/粘贴”等命令明确作用于点击处；
  // 点在已有选区内则保留整段选区，供复制、剪切和删除使用。
  const currentEditor = editor.value
  const hit = keyboardTriggered
    ? null
    : currentEditor?.view?.posAtCoords?.({ left: event.clientX, top: event.clientY })
  if (!keyboardTriggered && currentEditor && Number.isFinite(hit?.pos)) {
    const { from, to, empty } = currentEditor.state.selection
    if (empty || hit.pos < from || hit.pos > to) {
      const safePos = Math.max(0, Math.min(currentEditor.state.doc.content.size, hit.pos))
      const selection = TextSelection.near(currentEditor.state.doc.resolve(safePos))
      currentEditor.view.dispatch(currentEditor.state.tr.setSelection(selection))
    }
  }
  let anchorRect = null
  if (keyboardTriggered && currentEditor) {
    try {
      anchorRect = currentEditor.view.coordsAtPos(currentEditor.state.selection.head, 1)
    } catch {
      anchorRect = null
    }
  }
  emit('context-menu', event, { keyboardTriggered, anchorRect })
}

function refreshInlineSuggestionLayer() {
  if (!editor.value) return
  editor.value.view.dispatch(editor.value.state.tr.setMeta(inlineSuggestionPluginKey, true))
}

function eventBelongsToCanonicalEditor(event) {
  const target = event?.target instanceof Element ? event.target : null
  return Boolean(target?.closest?.('.ProseMirror') && !target.closest(blockGapSelector.value))
}

function cancelPendingComposition(reason = 'cancelled') {
  const owned = interactionComposing.value
    || compositionSettling.value
    || structuralCompositionSelection
    || Boolean(compositionRefreshTimer)
  compositionSessionToken += 1
  if (compositionRefreshTimer) clearTimeout(compositionRefreshTimer)
  compositionRefreshTimer = null
  structuralCompositionSelection = null
  selectAllIntentActive = false
  interactionComposing.value = false
  compositionSettling.value = false
  if (owned) emit('composition-change', false, { reason })
}

function handleCompositionStart(event) {
  if (!eventBelongsToCanonicalEditor(event)) return
  if (compositionRefreshTimer) {
    clearTimeout(compositionRefreshTimer)
    compositionRefreshTimer = null
  }
  compositionSessionToken += 1
  compositionSettling.value = false
  const view = editor.value?.view
  if (view && !view.composing) flushEditorSelection(view)
  const state = view?.state
  // Keep the structural range until the IME commits its final text.
  structuralCompositionSelection = state && (selectAllIntentActive || coversWritingDocument(state) || crossUnitTextSelection(state))
    ? (selectAllIntentActive ? new AllSelection(state.doc) : state.selection)
    : null
  selectAllIntentActive = false
  interactionComposing.value = true
  closeCommandMenu()
  emit('composition-change', true)
}

function handleCompositionEnd(event) {
  if (!eventBelongsToCanonicalEditor(event)) return
  interactionComposing.value = false
  compositionSettling.value = true
  const pendingSelection = structuralCompositionSelection
  const selectAll = Boolean(pendingSelection && coversWritingDocument({ selection: pendingSelection, doc: pendingSelection.$from.doc }))
  const committedCompositionText = pendingSelection ? String(event?.data || '') : ''
  const settledSessionToken = compositionSessionToken
  const settledDocumentGeneration = editorDocumentGeneration
  // capture 回调先于 ProseMirror 的 compositionend 处理。等当前事件与 Vue
  // prop flush 都结束，再显式 flush DOMObserver 并重绘装饰，避免打断候选串
  // 或丢掉最后一个合成字符。
  queueMicrotask(() => {
    if (
      componentUnmounting
      || compositionSessionToken !== settledSessionToken
      || editorDocumentGeneration !== settledDocumentGeneration
    ) return
    compositionRefreshTimer = setTimeout(() => {
      compositionRefreshTimer = null
      if (
        componentUnmounting
        || compositionSessionToken !== settledSessionToken
        || editorDocumentGeneration !== settledDocumentGeneration
      ) return
      editor.value?.view?.domObserver?.flush?.()
      if (pendingSelection && committedCompositionText && pendingSelection.$from.doc === editor.value?.state.doc) {
        if (selectAll) replaceWholeWritingDocument(committedCompositionText, { origin: 'structure' })
        else {
          editor.value.view.dispatch(editor.value.state.tr.setSelection(pendingSelection))
          insertPlainText(committedCompositionText)
        }
      }
      structuralCompositionSelection = null
      compositionSettling.value = false
      refreshInlineSuggestionLayer()
      // 直到 DOMObserver/final transaction 已完成才交还交互 owner。父层会在
      // 此事件后冻结联想 fingerprint；提前发会把合成前快照排进定时器，最终
      // 因 fingerprint 不一致静默丢掉整次中文输入后的联想。
      emit('composition-change', false)
    }, 0)
  })
}

watch(() => props.editable, (editable) => {
  editor.value?.setEditable(editable)
})
watch(() => props.taskUnitId, () => {
  if (editor.value) editor.value.view.dispatch(editor.value.state.tr.setMeta(liveMarkdownPluginKey, true))
})

function applyExternalWritingDocument(nextDocument) {
  const currentEditor = editor.value
  if (!currentEditor) return
  // compositionend 的最终提交在下一轮 task 执行。同 key 恢复快照/切换同一
  // 文档版本时必须先作废旧会话，否则迟到的全选 IME 文本会覆盖新文档。
  editorDocumentGeneration += 1
  cancelPendingComposition('external-document')
  closeCommandMenu()
  currentDocument.value = nextDocument
  applyingExternalDocument = true
  try {
    currentEditor.chain()
      .setMeta('addToHistory', false)
      .setContent({
        type: 'doc',
        content: writingDocumentToEditorContent(toRaw(nextDocument))
      }, { emitUpdate: false })
      .run()
  } finally {
    applyingExternalDocument = false
  }
  if (currentEditor.storage) currentEditor.storage.writingDocument = nextDocument
  // setContent 可能保留相同的 ProseMirror selection，因而不会触发
  // selectionUpdate；切章完成后仍须主动公布新文档下的真 selection。
  emitCurrentSelectionSnapshot(currentEditor, false)
  updateCurrentLineOverlay()
  scrollTypewriterIntoView()
}

watch(() => [props.document, props.modelValue], ([nextDocument, nextMarkdown], [previousDocument, previousMarkdown]) => {
  if (!editor.value) return
  const documentMarkdown = nextDocument && getWritingDocumentMarkdown(toRaw(nextDocument))
  const structured = nextDocument && (documentMarkdown === nextMarkdown
    || (nextDocument !== previousDocument && nextMarkdown === previousMarkdown))
  if (structured && nextDocument === currentDocument.value) return
  const currentMarkdown = getWritingDocumentMarkdown(toRaw(currentDocument.value))
  if (currentMarkdown === (structured ? documentMarkdown : nextMarkdown)) {
    // A TXT projection can have identical source bytes with different
    // paragraph boundaries. Ordinary save-time document clones can be skipped.
    const blockCount = document => document?.content?.reduce((count, unit) => count + unit.content.length, 0)
    if (!structured || blockCount(nextDocument) === blockCount(currentDocument.value)) return
  }
  applyExternalWritingDocument(structured ? nextDocument : createWritingDocument(nextMarkdown))
})

// 单元修订号随段内输入变化，不影响高亮区间。只刷新真正参与渲染的字段。
function sameMarker(a, b) {
  return a === b || (a.id === b.id && a.parentId === b.parentId && a.status === b.status && a.body === b.body
    && !a.range && !b.range && a.target?.nodeId === b.target?.nodeId
    && a.selector?.start === b.selector?.start && a.selector?.exact === b.selector?.exact)
}

watch([() => props.annotations, () => props.activeAnnotationId], ([items, active], [before, lastActive]) => {
  if (!editor.value) return
  if (active === lastActive && items.length === before.length && items.every((item, i) => sameMarker(item, before[i]))) return
  editor.value.view.dispatch(editor.value.state.tr.setMeta(annotationPluginKey, true))
})

watch(() => props.worldbookMentions, () => {
  if (!editor.value) return
  editor.value.view.dispatch(editor.value.state.tr.setMeta(worldbookMentionPluginKey, true))
}, { deep: true })

watch(() => props.focusParagraph, () => {
  if (!editor.value) return
  editor.value.view.dispatch(editor.value.state.tr.setMeta(focusParagraphPluginKey, true))
})

watch(() => [props.blockComposerOpen, props.blockComposerTarget, props.blockPreview], () => {
  if (!editor.value) return
  if (props.blockComposerOpen || props.blockPreview?.text) closeCommandMenu()
  editor.value.view.dispatch(editor.value.state.tr.setMeta(blockGapPluginKey, true))
  refreshInlineSuggestionLayer()
})

watch(() => [props.assistantReview, props.assistantReview && currentDocument.value, interactionComposing.value, compositionSettling.value], () => {
  if (editor.value && !editor.value.isDestroyed && !interactionComposing.value && !compositionSettling.value) {
    editor.value.view.dispatch(editor.value.state.tr.setMeta(assistantEditDecorationKey, true).setMeta('addToHistory', false))
  }
}, { deep: true, flush: 'post' })

watch(
  () => [props.inlineSuggestionVisible, props.inlineSuggestion, props.inlineSuggestionGenerating, props.inlineSuggestionError, props.interactionOwner],
  ([visible, suggestion, generating, error], [wasVisible, wasSuggestion, wasGenerating, wasError]) => {
    const active = Boolean((visible && suggestion) || generating || error)
    const wasActive = Boolean(wasVisible || wasGenerating || wasError)
    if (!active) inlineSuggestionAnchor.value = null
    // 部分采纳会同步推进 selection，随后把 props.suggestion 替换为余文。
    // owner 仍是 inline-review，但锚点必须跟到新光标；否则余文装饰消失，
    // 键盘处理器却仍会吞 Tab/Ctrl+→，形成“隐藏采纳”。
    else if (!wasActive || suggestion !== wasSuggestion) {
      inlineSuggestionAnchor.value = editor.value?.state.selection.from ?? null
    }
    if (editor.value) editor.value.view.dispatch(editor.value.state.tr.setMeta(inlineSuggestionPluginKey, true))
  }
)

onBeforeUnmount(() => {
  componentUnmounting = true
  if (commandMenu.value.open) closeCommandMenu()
  cancelPendingComposition('editor-unmount')
  editor.value?.destroy()
})

function insertText(text) {
  if (!editor.value || text == null) return false
  return editor.value.chain().focus(undefined, { scrollIntoView: false }).insertContent(String(text)).run()
}

function runHistoryWithoutScroll(command, baseline) {
  const currentEditor = editor.value
  if (!currentEditor) return false
  const changed = command(currentEditor.state, transaction => {
    if (baseline) transaction.setMeta('writingHistoryBaseline', baseline)
    currentEditor.view.dispatch(transaction)
  })
  if (changed) currentEditor.commands.focus(undefined, { scrollIntoView: false })
  return Boolean(changed)
}

function undo(baseline) {
  return runHistoryWithoutScroll(undoNoScroll, baseline)
}

function redo(baseline) {
  return runHistoryWithoutScroll(redoNoScroll, baseline)
}

function toggleMark(mark) {
  if (!editor.value || !['bold', 'italic', 'strike', 'code'].includes(mark)) return false
  return editor.value.chain().focus(undefined, { scrollIntoView: false }).toggleMark(mark).run()
}

function replaceTextRange(from, to, text, options = {}) {
  if (!editor.value) return false
  const start = Number(from)
  const end = Number(to)
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 1 || end < start) return false
  const origin = options.origin === 'writing-agent' ? 'writing-agent' : 'input'
  const transaction = editor.value.state.tr
    .insertText(String(text ?? ''), start, end)
    .setMeta('writingInputOrigin', origin)
  editor.value.view.dispatch(origin === 'writing-agent' ? closeHistory(transaction) : transaction)
  if (origin === 'writing-agent') sealEditorHistoryGroup(editor.value)
  editor.value.commands.focus(undefined, { scrollIntoView: false })
  return true
}

function replaceNodeText(nodeId, text, options = {}) {
  const range = findNodeRange(nodeId)
  if (!range || !editor.value) return false
  if (range.node.type.name !== 'blockquote') return replaceTextRange(range.from, range.to, text, options)
  const origin = options.origin === 'writing-agent' ? 'writing-agent' : 'input'
  const paragraphs = createPlainTextParagraphs(editor.value.state, String(text ?? ''), {
    marks: null,
    blankLineParagraphs: true
  })
  if (!paragraphs.length) return false
  const replacement = range.node.type.create(range.node.attrs, paragraphs, range.node.marks)
  const transaction = editor.value.state.tr
    .replaceWith(range.pos, range.pos + range.node.nodeSize, replacement)
    .setMeta('writingInputOrigin', origin)
  editor.value.view.dispatch(origin === 'writing-agent' ? closeHistory(transaction) : transaction)
  if (origin === 'writing-agent') sealEditorHistoryGroup(editor.value)
  editor.value.commands.focus(undefined, { scrollIntoView: false })
  return true
}

function replaceNodeRanges(patches, options = {}) {
  if (!editor.value || !Array.isArray(patches) || !patches.length) return false
  const origin = options.origin === 'writing-agent' ? 'writing-agent' : 'input'
  const ranges = patches.map((patch) => {
    const node = findNodeRange(patch?.nodeId)
    if (!node) return null
    const editorRange = patch?.editorRange
    const from = Number.isFinite(Number(editorRange?.from))
      ? Number(editorRange.from)
      : editorDocumentPositionAtBlockOffset(node, patch?.range?.startOffset || 0)
    const to = Number.isFinite(Number(editorRange?.to))
      ? Number(editorRange.to)
      : editorDocumentPositionAtBlockOffset(node, patch?.range?.endOffset ?? node.textLength)
    if (!Number.isFinite(from) || !Number.isFinite(to) || from < node.from || to < from || to > node.to) return null
    return { from, to, text: String(patch?.replacement ?? patch?.text ?? '') }
  })
  if (ranges.some((range) => !range)) return false
  const ordered = [...ranges].sort((left, right) => right.from - left.from)
  for (let index = 1; index < ordered.length; index += 1) {
    if (ordered[index - 1].from < ordered[index].to) return false
  }
  const transaction = editor.value.state.tr.setMeta('writingInputOrigin', origin)
  ordered.forEach((range) => transaction.insertText(range.text, range.from, range.to))
  editor.value.view.dispatch(origin === 'writing-agent' ? closeHistory(transaction) : transaction)
  if (origin === 'writing-agent') sealEditorHistoryGroup(editor.value)
  editor.value.commands.focus(undefined, { scrollIntoView: false })
  return true
}

function replaceText(query, replacement, occurrence = 0) {
  const range = findTextRange(query, occurrence)
  if (!range) return false
  return editor.value.chain().focus(undefined, { scrollIntoView: false }).insertContentAt(range, String(replacement ?? '')).run()
}

function replaceAll(query, replacement) {
  if (!editor.value || !String(query || '')) return false
  const ranges = []
  for (let occurrence = 0; ; occurrence += 1) {
    const range = findTextRange(query, occurrence)
    if (!range) break
    ranges.push(range)
  }
  if (!ranges.length) return false
  const transaction = editor.value.state.tr
  ranges.reverse().forEach((range) => {
    transaction.insertText(String(replacement ?? ''), range.from, range.to)
  })
  editor.value.view.dispatch(transaction)
  editor.value.commands.focus(undefined, { scrollIntoView: false })
  return true
}

function clearMarks() {
  if (!editor.value) return false
  return editor.value.chain().focus(undefined, { scrollIntoView: false }).unsetAllMarks().run()
}

function selectAll() {
  if (!editor.value) return false
  selectAllIntentActive = true
  return editor.value.chain().focus(undefined, { scrollIntoView: false }).selectAll().run()
}

function getCommandAvailability() {
  const currentEditor = editor.value
  if (!currentEditor) {
    return {
      undo: false,
      redo: false,
      cut: false,
      copy: false,
      deleteSelection: false,
      selectAll: false,
      splitUnit: false,
      mergePreviousUnit: false,
      mergeNextUnit: false,
      moveUnitUp: false,
      moveUnitDown: false,
      bold: false,
      italic: false
    }
  }
  const commands = currentEditor.can()
  const selection = currentEditor.state.selection
  const hasSelection = !selection.empty
  const allSelection = selection instanceof AllSelection
  const textSelection = selection instanceof TextSelection
  const nodeSelection = selection instanceof NodeSelection
  const selectedUnits = selectedWritingUnitIds(currentEditor.state)
  const crossesUnitBoundary = !allSelection && selectedUnits.length > 1
  const selectedPlainText = hasSelection ? String(getSelection()?.text || '') : ''
  const hasSerializableText = Boolean(selectedPlainText) && (textSelection || allSelection) && !nodeSelection
  const canDeleteSelection = hasSelection && (!crossesUnitBoundary || textSelection)
  const startBlock = textSelection
    ? resolveEditorBlockSelection(currentEditor, selection.from)
    : null
  const endBlock = textSelection
    ? resolveEditorBlockSelection(currentEditor, Math.max(selection.from, selection.to - 1), selection.to)
    : null
  let selectedTextHasMarks = false
  if (textSelection && hasSelection) {
    currentEditor.state.doc.nodesBetween(selection.from, selection.to, (node) => {
      if (node.isText && node.marks?.length) selectedTextHasMarks = true
    })
  }
  // 无样式正文可通过纯文本剪贴板往返，标题和引用继续提供复制。
  let selectedPlainProse = true
  if (crossesUnitBoundary && textSelection) currentEditor.state.doc.nodesBetween(selection.from, selection.to, node => {
    if (node.isBlock && !['writingUnit', 'paragraph'].includes(node.type.name)) selectedPlainProse = false
  })
  const canLosslesslyCut = hasSerializableText
    && canDeleteSelection
    && !allSelection
    && (crossesUnitBoundary ? selectedPlainProse : startBlock?.pos === endBlock?.pos && startBlock?.node?.type?.name === 'paragraph')
    && !selectedTextHasMarks
  return {
    undo: Boolean(commands.undo?.()),
    redo: Boolean(commands.redo?.()),
    cut: canLosslesslyCut,
    copy: hasSerializableText,
    paste: !nodeSelection,
    deleteSelection: canDeleteSelection,
    selectAll: currentEditor.state.doc.content.size > 0,
    splitUnit: Boolean(commands.splitWritingUnit?.()),
    mergePreviousUnit: Boolean(commands.mergeWritingUnit?.('previous')),
    mergeNextUnit: Boolean(commands.mergeWritingUnit?.('next')),
    moveUnitUp: Boolean(commands.moveWritingUnit?.('up')),
    moveUnitDown: Boolean(commands.moveWritingUnit?.('down')),
    bold: currentEditor.isActive('bold'),
    italic: currentEditor.isActive('italic')
  }
}

defineExpose({
  focusAssistantEdit,
  editor,
  focus,
  blur,
  insertText,
  insertPlainText,
  pasteClipboardContent,
  selectionClipboardContent,
  insertAsNewWritingUnit,
  insertMediaReference,
  insertWritingUnitBatch,
  replaceWritingUnit,
  normalizeParagraphs,
  restoreWritingUnitSnapshot,
  insertDivider,
  undo,
  redo,
  toggleMark,
  getSelection,
  getRootElement,
  getScrollElement,
  hasEditorFocus,
  closeCommandMenu,
  getAnnotationAnchorMetrics,
  setSelection,
  selectText,
  selectNodeRange,
  findNodeRange,
  focusNode,
  focusWritingUnit,
  replaceNodeText,
  replaceNodeRanges,
  splitWritingUnit,
  mergeWritingUnit,
  moveWritingUnit,
  replaceTextRange,
  replaceText,
  replaceAll,
  clearMarks,
  deleteSelection,
  selectAll,
  getSelectionSnapshot,
  captureSelectionBookmark,
  restoreSelectionBookmark,
  getCommandAvailability
})
</script>

<style src="./WritingNotebookEditor.css"></style>
