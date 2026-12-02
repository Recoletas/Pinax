// Experience 现场索引（Codex）工作区（R-X1）：sheet 打开/关闭、详情抽屉、
// 地点跳转与焦点恢复。
// 依赖由页面注入：不 import 页面；Escape 链中排在前面的其他覆盖层
// （收集团/内联详情/速记）通过注入回调参与优先级判定。
import { computed, nextTick, ref } from 'vue'

const CODEX_DETAIL_LABELS = {
  time: '时间设定',
  characters: '在场人物',
  locations: '地点卷',
  events: '事件卷'
}

export function useExperienceCodexWorkspace({
  gameStore,
  router,
  // Escape 优先级链：其他覆盖层打开时优先关闭并返回 true
  overlayEscape = () => false,
  // 打开详情抽屉时需要收起的姐妹覆盖层
  closeQuickNoteImport = () => {},
  closeAdvisor = () => {},
  isQuickNoteOpen = () => false,
  closeQuickNote = () => {}
}) {
  const codexSheetOpen = ref(false)
  const codexTriggerRef = ref(null)
  const codexSheetRef = ref(null)
  const codexDetailSection = ref(null)
  const codexDetailCloseRef = ref(null)
  let detailTrigger = null

  const codexDetailLabel = computed(() => CODEX_DETAIL_LABELS[codexDetailSection.value] || '详情')

  function openCodexSheet() {
    codexSheetOpen.value = true
    nextTick(() => codexSheetRef.value?.focus())
  }

  function closeCodexSheet({ restoreFocus = true } = {}) {
    codexSheetOpen.value = false
    if (restoreFocus) nextTick(() => codexTriggerRef.value?.focus())
  }

  // Escape 优先级链（原页面 handleCodexKeydown 整体迁入）：
  // 收集团 → 内联详情 → codex 详情 → 速记 → codex sheet。
  function handleCodexKeydown(event) {
    if (event.key !== 'Escape') return
    if (overlayEscape()) return
    if (codexDetailSection.value) {
      closeCodexDetail()
      return
    }
    if (isQuickNoteOpen()) {
      closeQuickNote()
      return
    }
    if (codexSheetOpen.value) closeCodexSheet()
  }

  function openCodexDetail(sectionKey, trigger) {
    if (!Object.hasOwn(CODEX_DETAIL_LABELS, sectionKey)) return
    detailTrigger = trigger || null
    codexDetailSection.value = sectionKey
    if (typeof gameStore.setQuickNoteImportMode === 'function') {
      gameStore.setQuickNoteImportMode(false)
    }
    closeQuickNoteImport()
    closeAdvisor()
    nextTick(() => codexDetailCloseRef.value?.focus())
  }

  function openPlaceContext({ placeId, target } = {}) {
    if (!placeId) return
    const routeName = target === 'settings' ? 'settings-structured' : 'settings-world-map'
    router.push({ name: routeName, query: { placeId } })
  }

  function closeCodexDetail() {
    codexDetailSection.value = null
    const trigger = detailTrigger
    detailTrigger = null
    nextTick(() => trigger?.isConnected && trigger.focus())
  }

  return {
    codexSheetOpen,
    codexTriggerRef,
    codexSheetRef,
    codexDetailSection,
    codexDetailCloseRef,
    codexDetailLabel,
    openCodexSheet,
    closeCodexSheet,
    handleCodexKeydown,
    openCodexDetail,
    openPlaceContext,
    closeCodexDetail
  }
}
