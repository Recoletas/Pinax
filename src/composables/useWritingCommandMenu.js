import { computed, nextTick, ref } from 'vue'
import { Extension } from '@tiptap/core'
import { Plugin } from '@tiptap/pm/state'
import {
  Heading2,
  Expand,
  Minus,
  Quote,
  ScanSearch,
  Shrink,
  Sparkles,
  WandSparkles
} from 'lucide-vue-next'
import { tr } from '../i18n/index.js'
import { getWritingDocumentMarkdown, getWritingMarkdownPosition } from '../services/writing/writingDocumentSchema.js'
import { editorBlockPlainText } from '../services/writing/writingEditorBlocks.js'
import {
  canOpenWritingCommandMenu,
  resolveWritingCommandMenuPosition,
  resolveWritingCommandMenuKey
} from '../services/writing/liveMarkdownPreview.js'
import { WRITING_INTERACTION_OWNER } from '../services/writing/writingInteractionPolicy.js'

const COMMAND_MENU_WIDTH = 300
const COMMAND_MENU_FALLBACK_HEIGHT = 216
const COMMAND_MENU_MAX_HEIGHT = 320
const COMMAND_SUBMENU_GAP = 6

const writingMenuItems = [
  { id: 'ai-continue', label: tr('推演下一段'), description: '生成可编辑草稿，确认后成为正文单元', icon: Sparkles, agent: true },
  {
    id: 'revise-previous',
    label: '修改上一段',
    description: '改写、扩写或精简',
    icon: WandSparkles,
    children: [
      { id: 'ai-rewrite-previous', label: '改写', description: '保留原意，改善语气与节奏', icon: WandSparkles, agent: true },
      { id: 'ai-expand-previous', label: '扩写', description: '补足动作、感官与必要细节', icon: Expand, agent: true },
      { id: 'ai-shorten-previous', label: '精简', description: '删除重复解释和弱信息', icon: Shrink, agent: true }
    ]
  },
  { id: 'ai-review-chapter', label: '审查本章', description: '检查衔接、重复与连续性', icon: ScanSearch, agent: true },
  {
    id: 'insert-structure',
    label: '插入结构',
    description: '标题、题记或场景分隔',
    icon: Heading2,
    children: [
      { id: 'heading-2', label: '小节标题', description: '建立场景内层次', icon: Heading2 },
      { id: 'blockquote', label: '引用或题记', description: '插入独立引用段', icon: Quote },
      { id: 'divider', label: '场景分隔', description: '插入分隔线', icon: Minus }
    ]
  }
]
const writingCommands = writingMenuItems.flatMap((item) => item.children || [item])

function stopHandledKey(event) {
  event.preventDefault()
  event.stopPropagation()
}

export function getBodyUiScale() {
  const body = document.body
  const bodyZoom = Number.parseFloat(window.getComputedStyle(body).zoom) || 1
  if (bodyZoom !== 1) return Math.max(0.1, bodyZoom)
  const transformedScale = body?.offsetWidth > 0
    ? body.getBoundingClientRect().width / body.offsetWidth
    : 1
  return Math.max(0.1, transformedScale || 1)
}

function getCommandMenuViewport() {
  const visualViewport = window.visualViewport
  return {
    width: Number(visualViewport?.width) || window.innerWidth,
    height: Number(visualViewport?.height) || window.innerHeight,
    offsetLeft: Number(visualViewport?.offsetLeft) || 0,
    offsetTop: Number(visualViewport?.offsetTop) || 0
  }
}

function isCommandMenuStacked() {
  const viewport = getCommandMenuViewport()
  return viewport.width <= 760 || viewport.height <= 520
}

function measureCommandMenuElement(element, scale, heightLimit = COMMAND_MENU_MAX_HEIGHT) {
  if (!element) return null
  const box = element.getBoundingClientRect?.()
  const borderHeight = Math.max(0, Number(element.offsetHeight || 0) - Number(element.clientHeight || 0))
  const naturalHeight = Math.max(
    Number(box?.height || 0) / scale,
    Number(element.scrollHeight || 0) + borderHeight
  )
  return {
    width: Math.max(COMMAND_MENU_WIDTH, Number(box?.width || 0) / scale),
    height: Math.max(1, Math.min(COMMAND_MENU_MAX_HEIGHT, heightLimit, naturalHeight))
  }
}

function resolveCommandSubmenuPlacement({ anchor, viewport, mainWidth, submenuWidth, scale }) {
  if (isCommandMenuStacked()) return 'below'
  const minimumLeft = viewport.offsetLeft + 12
  const maximumRight = viewport.offsetLeft + viewport.width - 12
  const mainVisualWidth = mainWidth * scale
  const submenuVisualWidth = submenuWidth * scale
  const gap = COMMAND_SUBMENU_GAP * scale
  const anchoredLeft = Math.max(
    minimumLeft,
    Math.min(Number(anchor.left || 0), maximumRight - mainVisualWidth)
  )
  const overflowRight = Math.max(0, anchoredLeft + mainVisualWidth + gap + submenuVisualWidth - maximumRight)
  const overflowLeft = Math.max(0, minimumLeft - (anchoredLeft - gap - submenuVisualWidth))
  return overflowRight <= overflowLeft ? 'right' : 'left'
}

export function useWritingCommandMenu({
  notebookRoot,
  getEditor,
  getDocument,
  resolveEditorBlockSelection,
  isDirectWritingUnitParagraph,
  isComposing,
  isBlockedForOpen,
  onInsertDivider,
  onWritingCommand,
  onCommandMenuChange,
  onDismissInlineSuggestion
}) {
  const commandMenuRef = ref(null)
  const commandSubmenuRef = ref(null)
  const commandMenu = ref({
    open: false,
    activeIndex: 0,
    rootIndex: 0,
    sectionId: null,
    anchorFrom: null,
    anchorTo: null,
    top: 0,
    left: 0,
    width: COMMAND_MENU_WIDTH,
    maxHeight: COMMAND_MENU_MAX_HEIGHT,
    submenuPlacement: 'right',
    structureAllowed: true
  })
  let lastCommandMenuGeometry = null
  let commandMenuLiteralBypass = ''

  const availableWritingMenuItems = computed(() => commandMenu.value.structureAllowed
    ? writingMenuItems
    : writingMenuItems.filter((item) => item.id !== 'insert-structure'))
  const activeWritingSection = computed(() => (
    availableWritingMenuItems.value.find((item) => item.id === commandMenu.value.sectionId && item.children?.length) || null
  ))
  const activeWritingCommands = computed(() => activeWritingSection.value?.children || availableWritingMenuItems.value)

  function closeCommandMenu() {
    if (!commandMenu.value.open) return false
    commandMenu.value.open = false
    commandMenu.value.submenuPlacement = 'right'
    lastCommandMenuGeometry = null
    onCommandMenuChange(false)
    return true
  }

  function getWritingCommandContext(view) {
    const currentBlock = resolveEditorBlockSelection({ state: view.state }, view.state.selection.from)
    const currentNodeId = currentBlock?.node?.attrs?.nodeId || null
    const currentBlockPos = currentBlock?.pos ?? view.state.selection.from

    let previousNode = null
    view.state.doc.forEach((unit, unitPos) => {
      unit.forEach((node, blockOffset) => {
        const pos = unitPos + 1 + blockOffset
        if (pos >= currentBlockPos || !node.attrs?.nodeId) return
        previousNode = {
          nodeId: node.attrs.nodeId,
          text: editorBlockPlainText(node),
          nodeRevision: Number(node.attrs?.nodeRevision || 0)
        }
      })
    })
    const doc = getDocument()
    return {
      currentNodeId,
      previousNode,
      cursorMarkdownOffset: getWritingMarkdownPosition(doc, currentNodeId, currentBlock?.localOffset || 0),
      markdown: getWritingDocumentMarkdown(doc)
    }
  }

  function measureCommandMenuGeometry({ anchor, viewport, scale, heightLimit = COMMAND_MENU_MAX_HEIGHT }) {
    const main = measureCommandMenuElement(commandMenuRef.value, scale, heightLimit)
    if (!main) return null
    const submenu = measureCommandMenuElement(commandSubmenuRef.value, scale, heightLimit)
    if (!submenu) {
      commandMenu.value.submenuPlacement = 'right'
      return {
        menuWidth: main.width,
        menuHeight: main.height,
        collisionWidth: main.width,
        collisionHeight: main.height,
        collisionOffsetLeft: 0,
        collisionOffsetTop: 0
      }
    }

    const placement = resolveCommandSubmenuPlacement({
      anchor,
      viewport,
      mainWidth: main.width,
      submenuWidth: submenu.width,
      scale
    })
    commandMenu.value.submenuPlacement = placement
    if (placement === 'below') {
      return {
        menuWidth: submenu.width,
        menuHeight: submenu.height,
        collisionWidth: submenu.width,
        collisionHeight: submenu.height,
        collisionOffsetLeft: 0,
        collisionOffsetTop: 0
      }
    }
    return {
      menuWidth: main.width,
      menuHeight: main.height,
      collisionWidth: main.width + COMMAND_SUBMENU_GAP + submenu.width,
      collisionHeight: Math.max(main.height, submenu.height),
      collisionOffsetLeft: placement === 'left' ? -(COMMAND_SUBMENU_GAP + submenu.width) : 0,
      collisionOffsetTop: 0
    }
  }

  function resolveCommandMenuGeometry(view, geometry) {
    if (!notebookRoot.value || !geometry) return null
    let anchor = null
    try {
      anchor = view.coordsAtPos(view.state.selection.from, 1)
    } catch {
      return null
    }
    const scale = getBodyUiScale()
    const viewport = getCommandMenuViewport()
    return resolveWritingCommandMenuPosition({
      anchor,
      viewportWidth: viewport.width,
      viewportHeight: viewport.height,
      viewportOffsetLeft: viewport.offsetLeft,
      viewportOffsetTop: viewport.offsetTop,
      ...geometry,
      scale
    })
  }

  function positionCommandMenu(view, geometry = lastCommandMenuGeometry) {
    const fallbackGeometry = {
      menuWidth: COMMAND_MENU_WIDTH,
      menuHeight: COMMAND_MENU_FALLBACK_HEIGHT,
      collisionWidth: COMMAND_MENU_WIDTH,
      collisionHeight: COMMAND_MENU_FALLBACK_HEIGHT,
      collisionOffsetLeft: 0,
      collisionOffsetTop: 0
    }
    const position = resolveCommandMenuGeometry(view, geometry || fallbackGeometry)
    if (!position) return
    Object.assign(commandMenu.value, position)
  }

  function measureAndPositionCommandMenu(view) {
    nextTick(() => {
      if (!commandMenu.value.open || getEditor()?.view !== view) return
      const scale = getBodyUiScale()
      const viewport = getCommandMenuViewport()
      let anchor = null
      try {
        anchor = view.coordsAtPos(view.state.selection.from, 1)
      } catch {
        return
      }
      let geometry = measureCommandMenuGeometry({ anchor, viewport, scale })
      if (!geometry) return
      const initialPosition = resolveCommandMenuGeometry(view, geometry)
      if (!initialPosition) return
      geometry = measureCommandMenuGeometry({
        anchor,
        viewport,
        scale,
        heightLimit: initialPosition.maxHeight
      }) || geometry
      lastCommandMenuGeometry = geometry
      positionCommandMenu(view, geometry)
    })
  }

  function openCommandMenu(view) {
    if (isComposing() || isBlockedForOpen([WRITING_INTERACTION_OWNER.IME, WRITING_INTERACTION_OWNER.MODAL, WRITING_INTERACTION_OWNER.QUICK_WORD])) return false
    const { from, to } = view.state.selection
    const directParagraph = view.state.selection.$from
    const structureAllowed = isDirectWritingUnitParagraph(directParagraph)
      && directParagraph.parent.content.size === 0
    onDismissInlineSuggestion()
    commandMenuLiteralBypass = ''
    lastCommandMenuGeometry = null
    commandMenu.value = {
      ...commandMenu.value,
      open: true,
      activeIndex: 0,
      rootIndex: 0,
      sectionId: null,
      anchorFrom: from,
      anchorTo: to,
      width: COMMAND_MENU_WIDTH,
      maxHeight: COMMAND_MENU_MAX_HEIGHT,
      submenuPlacement: 'right',
      structureAllowed
    }
    onCommandMenuChange(true)
    positionCommandMenu(view)
    measureAndPositionCommandMenu(view)
    return true
  }

  function handleWritingCommandBeforeInput(view, event) {
    if (
      event.inputType !== 'insertText'
      || ![' ', '/'].includes(String(event.data || ''))
      || event.isComposing
      || view.composing
      || isComposing()
    ) return false
    const text = String(event.data || '')
    if (commandMenuLiteralBypass === text) {
      commandMenuLiteralBypass = ''
      return false
    }
    if (commandMenu.value.open) {
      closeCommandMenu()
      return false
    }
    const { $from } = view.state.selection
    if (!isDirectWritingUnitParagraph($from) || !canOpenWritingCommandMenu({
      selectionEmpty: view.state.selection.empty,
      nodeType: $from.parent.type.name,
      parentOffset: $from.parentOffset,
      contentSize: $from.parent.content.size,
      textContent: $from.parent.textContent
    })) return false
    if (!openCommandMenu(view)) return false
    event.preventDefault()
    return true
  }

  function revealActiveWritingCommand() {
    nextTick(() => {
      const submenuOpen = Boolean(commandMenu.value.sectionId)
      const menu = submenuOpen ? commandSubmenuRef.value : commandMenuRef.value
      const itemId = submenuOpen
        ? `#writing-subcommand-${commandMenu.value.activeIndex}`
        : `#writing-command-${commandMenu.value.activeIndex}`
      const item = menu?.querySelector(itemId)
      if (!menu || !item) return
      if (item.offsetTop < menu.scrollTop) menu.scrollTop = item.offsetTop
      else if (item.offsetTop + item.offsetHeight > menu.scrollTop + menu.clientHeight) {
        menu.scrollTop = item.offsetTop + item.offsetHeight - menu.clientHeight
      }
    })
  }

  function executeWritingCommand(commandId) {
    const currentEditor = getEditor()
    const command = writingCommands.find((item) => item.id === commandId)
    if (command?.agent) {
      const view = currentEditor?.view
      if (!view) return false
      closeCommandMenu()
      onWritingCommand({ id: commandId, ...getWritingCommandContext(view) })
      return true
    }
    const chain = currentEditor?.chain().focus(undefined, { scrollIntoView: false })
    if (!chain) return false
    const actions = {
      'heading-2': () => chain.toggleHeading({ level: 2 }).run(),
      blockquote: () => chain.toggleBlockquote().run(),
      divider: () => onInsertDivider()
    }
    const executed = Boolean(actions[commandId]?.())
    closeCommandMenu()
    return executed
  }

  function enterWritingCommandSection(sectionId, rootIndex = commandMenu.value.rootIndex) {
    const section = availableWritingMenuItems.value.find((item) => item.id === sectionId && item.children?.length)
    if (!section) return false
    commandMenu.value.sectionId = section.id
    commandMenu.value.rootIndex = rootIndex
    commandMenu.value.activeIndex = 0
    lastCommandMenuGeometry = null
    revealActiveWritingCommand()
    const view = getEditor()?.view
    if (view) measureAndPositionCommandMenu(view)
    return true
  }

  function leaveWritingCommandSection() {
    if (!commandMenu.value.sectionId) return false
    commandMenu.value.sectionId = null
    commandMenu.value.activeIndex = Math.max(0, commandMenu.value.rootIndex)
    lastCommandMenuGeometry = null
    revealActiveWritingCommand()
    const view = getEditor()?.view
    if (view) measureAndPositionCommandMenu(view)
    return true
  }

  function runWritingCommand(index) {
    const command = activeWritingCommands.value[index]
    if (!getEditor() || !command) return false
    if (command.children?.length) return enterWritingCommandSection(command.id)
    return executeWritingCommand(command.id)
  }

  function isRootWritingCommandActive(command, index) {
    return activeWritingSection.value
      ? command.id === activeWritingSection.value.id
      : index === commandMenu.value.activeIndex
  }

  function activateRootWritingCommand(index) {
    if (!activeWritingSection.value) commandMenu.value.activeIndex = index
  }

  function runRootWritingCommand(index) {
    const command = availableWritingMenuItems.value[index]
    if (!getEditor() || !command) return false
    if (command.children?.length) return enterWritingCommandSection(command.id, index)
    commandMenu.value.activeIndex = index
    return executeWritingCommand(command.id)
  }

  const WritingCommandMenu = Extension.create({
    name: 'writingCommandMenu',
    addProseMirrorPlugins() {
      return [new Plugin({
        props: {
          handleKeyDown(view, event) {
            if (event.isComposing || view.composing) return false
            const commandShortcut = (event.metaKey || event.ctrlKey)
              && !event.altKey
              && !event.getModifierState?.('AltGraph')
              && event.key === '/'
            if (event.repeat && commandShortcut) {
              stopHandledKey(event)
              return true
            }
            if (commandMenu.value.open) {
              if (event.key === 'Tab') {
                stopHandledKey(event)
                closeCommandMenu()
                return true
              }
              const commands = activeWritingCommands.value
              const activeCommand = commands[commandMenu.value.activeIndex]
              const result = resolveWritingCommandMenuKey({
                key: event.key,
                activeIndex: commandMenu.value.activeIndex,
                itemCount: commands.length,
                hasChildren: Boolean(activeCommand?.children?.length),
                hasParent: Boolean(commandMenu.value.sectionId)
              })
              if (result?.action === 'move') {
                stopHandledKey(event)
                commandMenu.value.activeIndex = result.index
                revealActiveWritingCommand()
                return true
              }
              if (result?.action === 'select') {
                stopHandledKey(event)
                return runWritingCommand(result.index)
              }
              if (result?.action === 'expand') {
                stopHandledKey(event)
                return enterWritingCommandSection(commands[result.index]?.id)
              }
              if (result?.action === 'back') {
                stopHandledKey(event)
                return leaveWritingCommandSection()
              }
              if (result?.action === 'close') {
                stopHandledKey(event)
                closeCommandMenu()
                return true
              }
              if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                stopHandledKey(event)
                return true
              }
              if (event.key === ' ' || event.key === '/') commandMenuLiteralBypass = event.key
              closeCommandMenu()
              return false
            }

            const { $from } = view.state.selection
            if (commandShortcut && isDirectWritingUnitParagraph($from) && canOpenWritingCommandMenu({
              selectionEmpty: view.state.selection.empty,
              nodeType: $from.parent.type.name,
              parentOffset: $from.parentOffset,
              contentSize: $from.parent.content.size,
              trigger: 'shortcut'
            })) {
              if (!openCommandMenu(view)) return false
              stopHandledKey(event)
              return true
            }
            const canOpen = isDirectWritingUnitParagraph($from) && canOpenWritingCommandMenu({
              selectionEmpty: view.state.selection.empty,
              nodeType: $from.parent.type.name,
              parentOffset: $from.parentOffset,
              contentSize: $from.parent.content.size,
              textContent: $from.parent.textContent
            })
            if (canOpen && (event.key === ' ' || event.key === '/')) {
              if (!openCommandMenu(view)) return false
              stopHandledKey(event)
              return true
            }
            return false
          },
          handleDOMEvents: {
            beforeinput: handleWritingCommandBeforeInput
          }
        }
      })]
    }
  })

  function repositionCommandMenu(view) {
    if (lastCommandMenuGeometry) positionCommandMenu(view, lastCommandMenuGeometry)
    else measureAndPositionCommandMenu(view)
  }

  return {
    commandMenuRef,
    commandSubmenuRef,
    commandMenu,
    availableWritingMenuItems,
    activeWritingSection,
    activeWritingCommands,
    closeCommandMenu,
    positionCommandMenu,
    measureAndPositionCommandMenu,
    repositionCommandMenu,
    leaveWritingCommandSection,
    runWritingCommand,
    isRootWritingCommandActive,
    activateRootWritingCommand,
    runRootWritingCommand,
    WritingCommandMenu
  }
}
