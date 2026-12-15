import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { resolveAnnotationLaneLayout } from '../services/writing/writingAnnotations.js'

/** Desktop margin-note geometry and observer lifecycle. */
export function useAuthoringAnnotationLayout({
  annotations,
  draftAnchor,
  activeAnnotationId,
  inspectorOpen,
  inspectorTab,
  getDocumentRevision,
  getEditorRoot,
  getWritingMain,
  getAnchorMetrics
}) {
  const annotationLaneRef = ref(null)
  const annotationLaneLayout = shallowRef({})
  const annotationLaneHeight = ref(240)
  const annotationNoteRefs = new Map()
  let annotationLayoutFrame = 0
  let annotationResizeObserver = null
  let savedLaneScrollTop = 0

  const annotationLaneStyle = computed(() => ({
    '--annotation-lane-height': `${annotationLaneHeight.value}px`
  }))

  function setAnnotationNoteRef(element, annotationId) {
    const previous = annotationNoteRefs.get(annotationId)
    if (previous === element) return
    if (previous && previous !== element) annotationResizeObserver?.unobserve(previous)
    if (element) {
      annotationNoteRefs.set(annotationId, element)
      annotationResizeObserver?.observe(element)
    } else {
      annotationNoteRefs.delete(annotationId)
    }
  }

  function getAnnotationNoteStyle(annotation) {
    const position = annotationLaneLayout.value[annotation.id]
    if (!position) return undefined
    const maxOffset = Math.max(0, position.height / 2 - 8)
    const anchorOffset = Math.max(-maxOffset, Math.min(maxOffset, position.anchorOffset))
    return {
      top: `${position.top}px`,
      '--annotation-anchor-offset': `${anchorOffset}px`
    }
  }

  function panelVisible() {
    return inspectorOpen.value && inspectorTab.value === 'comments' && window.matchMedia?.('(min-width: 981px)').matches
  }

  function scheduleAnnotationLayout() {
    if (!panelVisible()) {
      annotationResizeObserver?.disconnect()
      annotationResizeObserver = null
      if (annotationLayoutFrame) cancelAnimationFrame(annotationLayoutFrame)
      annotationLayoutFrame = 0
      return
    }
    if (annotationLayoutFrame) cancelAnimationFrame(annotationLayoutFrame)
    annotationLayoutFrame = requestAnimationFrame(() => {
      annotationLayoutFrame = 0
      nextTick(refreshAnnotationLayout)
    })
  }

  function setupAnnotationResizeObserver() {
    if (annotationResizeObserver || typeof ResizeObserver === 'undefined') return
    const root = getEditorRoot()
    if (!root) return
    annotationResizeObserver = new ResizeObserver(scheduleAnnotationLayout)
    annotationResizeObserver.observe(root)
    const writingMain = getWritingMain()
    if (writingMain) annotationResizeObserver.observe(writingMain)
    annotationNoteRefs.forEach((note) => annotationResizeObserver.observe(note))
  }

  function refreshAnnotationLayout() {
    if (!panelVisible()) return
    if (annotationLayoutFrame) cancelAnimationFrame(annotationLayoutFrame)
    annotationLayoutFrame = 0
    setupAnnotationResizeObserver()
    const lane = annotationLaneRef.value
    const root = getEditorRoot()
    if (!lane || !root) return
    const laneRect = lane.getBoundingClientRect()
    const rootRect = root.getBoundingClientRect()
    const laneScale = lane.offsetHeight > 0 ? laneRect.height / lane.offsetHeight : 1
    const safeScale = Number.isFinite(laneScale) && laneScale > 0 ? laneScale : 1
    const layoutAnnotations = draftAnchor.value
      ? [...annotations.value, draftAnchor.value]
      : annotations.value
    // 先测视口附近和活动项。其余卡片沿用上次读数，分帧补齐，避免漏掉滚动目标。
    const previous = annotationLaneLayout.value
    const pending = []
    let laneTop = laneRect.top
    const items = layoutAnnotations.map((annotation, index) => {
      const old = previous[annotation.id]
      const top = laneRect.top + (old?.top ?? index * 78) * safeScale
      const item = {
        id: annotation.id,
        height: old?.height || 64,
        desiredCenter: old?.anchored ? old.top + old.height / 2 + old.anchorOffset : undefined
      }
      const measure = () => {
        const metrics = annotation.status === 'orphaned' ? null : getAnchorMetrics(annotation)
        item.height = annotationNoteRefs.get(annotation.id)?.offsetHeight || 64
        item.desiredCenter = metrics ? (metrics.viewportY - laneTop) / safeScale : undefined
      }
      if (annotation.id === activeAnnotationId.value || annotation === draftAnchor.value
        || (top + item.height * safeScale >= -600 && top <= window.innerHeight + 600)) measure()
      else pending.push(measure)
      return item
    })
    function publish() {
      const layout = resolveAnnotationLaneLayout(items, { gap: 14 })
      annotationLaneLayout.value = layout
      const bottom = Object.values(layout).reduce((max, item) => Math.max(max, item.top + item.height), 0)
      annotationLaneHeight.value = Math.max(240, (rootRect.bottom - laneRect.top) / safeScale, bottom + 24)
    }
    publish()
    let cursor = 0
    function measureBatch() {
      annotationLayoutFrame = 0
      if (!panelVisible() || lane !== annotationLaneRef.value) return
      laneTop = lane.getBoundingClientRect().top
      const end = Math.min(cursor + 64, pending.length)
      while (cursor < end) pending[cursor++]()
      if (cursor < pending.length) annotationLayoutFrame = requestAnimationFrame(measureBatch)
      else publish()
    }
    if (pending.length) annotationLayoutFrame = requestAnimationFrame(measureBatch)
  }

  function captureAnnotationLaneScroll() {
    savedLaneScrollTop = annotationLaneRef.value?.scrollTop ?? 0
  }

  async function restoreAnnotationLaneScroll() {
    await nextTick()
    if (annotationLaneRef.value && savedLaneScrollTop) {
      annotationLaneRef.value.scrollTop = savedLaneScrollTop
    }
  }

  watch(
    [annotations, draftAnchor, activeAnnotationId, inspectorOpen, inspectorTab, () => getDocumentRevision()],
    scheduleAnnotationLayout,
    { flush: 'post' }
  )

  onMounted(() => {
    window.addEventListener('resize', scheduleAnnotationLayout)
  })

  onBeforeUnmount(() => {
    window.removeEventListener('resize', scheduleAnnotationLayout)
    annotationResizeObserver?.disconnect()
    if (annotationLayoutFrame) cancelAnimationFrame(annotationLayoutFrame)
  })

  return {
    annotationLaneRef,
    annotationLaneStyle,
    setAnnotationNoteRef,
    getAnnotationNoteStyle,
    refreshAnnotationLayout,
    scheduleAnnotationLayout,
    captureAnnotationLaneScroll,
    restoreAnnotationLaneScroll
  }
}
