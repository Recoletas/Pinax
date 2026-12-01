<template>
  <Teleport to="body">
    <div v-if="anchor && candidates.length" ref="card" class="writing-mention-preview"
      role="group" :aria-label="tr('相关设定')" :style="position"
      @pointerenter="cancelLeave" @pointerleave="leave" @focusout="leaveFocus">
      <button v-for="entry in candidates" :key="entry.id" type="button"
        :aria-label="tr('查看设定') + ' · ' + entry.name" @click="open(entry.id)">
        <span class="writing-mention-preview__heading">
          <strong>{{ entry.name }}</strong><small>{{ tr(kindLabelOf(entry)) }}</small>
          <WorkbenchIcon name="chevron-right" :size="16" />
        </span>
        <span v-if="summary(entry)" class="writing-mention-preview__summary">{{ summary(entry) }}</span>
      </button>
    </div>
  </Teleport>
</template>

<script setup>
import { computed, nextTick, ref, shallowRef, watch } from 'vue'
import WorkbenchIcon from '../workbench/WorkbenchIcon.vue'
import { tr } from '../../i18n/index.js'
import { entrySummaryOf, kindLabelOf } from '../../services/worldbook/entryBrowserModel.js'
import { workspacePopupViewport } from '../../services/workspace/workspacePopupPosition.js'

const props = defineProps({ surface: Object, entries: Array, mentions: Array })
const emit = defineEmits(['open'])
const anchor = shallowRef(null)
const card = ref(null)
const position = ref({})
const entryMap = computed(() => new Map((props.entries || []).map(entry => [String(entry.id), entry])))
const candidates = computed(() => anchor.value
  ? JSON.parse(anchor.value.dataset.worldbookEntryIds).map(id => entryMap.value.get(id)).filter(Boolean) : [])
let pending
let enterTimer
let leaveTimer

function summary(entry) {
  return entrySummaryOf(entry) || String(entry.content || '').trim().slice(0, 120)
}
function cancelLeave() { clearTimeout(leaveTimer) }
function dismiss() {
  clearTimeout(enterTimer)
  cancelLeave()
  pending = null
  anchor.value = null
}
function leave(event) {
  if (card.value?.contains(event.relatedTarget) || anchor.value?.contains(event.relatedTarget)) return
  clearTimeout(enterTimer)
  pending = null
  cancelLeave()
  leaveTimer = setTimeout(dismiss, 180)
}
function leaveFocus(event) {
  if (!card.value?.contains(event.relatedTarget)) dismiss()
}
async function show(marker, pointerY, focus = false) {
  if (!props.surface?.contains(marker) || !window.getSelection()?.isCollapsed) return
  position.value = { visibility: 'hidden' }
  anchor.value = marker
  await nextTick()
  if (anchor.value !== marker || !card.value) return
  const { left, right, top, bottom, scale } = workspacePopupViewport()
  const rect = Array.from(marker.getClientRects()).find(line => pointerY >= line.top && pointerY <= line.bottom) || marker.getBoundingClientRect()
  const size = card.value.getBoundingClientRect()
  const below = bottom - rect.bottom - 12
  const above = rect.top - top - 12
  const flip = size.height > below && above > below
  const height = Math.max(1, flip ? above : below)
  const x = Math.max(left + 8, Math.min(rect.left, right - size.width - 8))
  const y = flip ? rect.top - 4 - Math.min(height, size.height) : rect.bottom + 4
  position.value = { left: x / scale + 'px', top: y / scale + 'px', maxHeight: height / scale + 'px' }
  if (focus) { await nextTick(); card.value?.querySelector('button')?.focus({ preventScroll: true }) }
}
function over(event) {
  const marker = event.target.closest?.('[data-worldbook-entry-ids]')
  if (!marker || event.buttons || event.pointerType === 'touch') return
  cancelLeave()
  if (marker === anchor.value || marker === pending) return
  dismiss()
  pending = marker
  enterTimer = setTimeout(() => { pending = null; void show(marker, event.clientY) }, 320)
}
function open(id) {
  if (!props.surface?.contains(anchor.value) || !entryMap.value.has(String(id))) { dismiss(); return }
  dismiss()
  emit('open', String(id))
}
function keydown(event) {
  if (event.key === 'Escape' && (anchor.value || pending)) {
    if (card.value?.contains(event.target)) {
      props.surface?.querySelector('.ProseMirror')?.focus({ preventScroll: true })
      event.preventDefault()
      event.stopPropagation()
    }
    dismiss()
  } else if (props.surface?.contains(event.target)) {
    dismiss()
    if (event.altKey && event.key === 'ArrowDown' && !event.isComposing) {
      const selection = window.getSelection()
      const marker = selection?.anchorNode?.parentElement?.closest('[data-worldbook-entry-ids]')
      if (selection?.isCollapsed && marker && props.surface.contains(marker)) {
        event.preventDefault()
        void show(marker, null, true)
      }
    }
  }
}
watch(() => props.surface, (surface, _, cleanup) => {
  if (!surface) return
  const controller = new AbortController()
  const options = { signal: controller.signal }
  surface.addEventListener('pointerover', over, options)
  surface.addEventListener('pointerout', event => {
    if (event.target.closest?.('[data-worldbook-entry-ids]')) leave(event)
  }, options)
  document.addEventListener('pointerdown', event => { if (!card.value?.contains(event.target)) dismiss() }, { ...options, capture: true })
  document.addEventListener('keydown', keydown, { ...options, capture: true })
  window.addEventListener('scroll', event => { if (event.target !== card.value && !card.value?.contains(event.target instanceof Node ? event.target : null)) dismiss() }, { ...options, capture: true })
  window.addEventListener('resize', dismiss, options)
  window.addEventListener('blur', dismiss, options)
  cleanup(() => { controller.abort(); dismiss() })
}, { immediate: true })
watch(() => props.mentions, dismiss)
</script>

<style scoped>
.writing-mention-preview { position: fixed; z-index: 1200; box-sizing: border-box; width: min(20rem, calc(100vw - 16px)); overflow: auto; overscroll-behavior: contain; border: 1px solid var(--hairline-soft); border-radius: 9px; background: var(--surface-workbench-raised); color: var(--text-primary); box-shadow: var(--shadow-workbench-float); font-family: var(--font-interface); }
.writing-mention-preview button { display: block; width: 100%; padding: 13px 16px; text-align: start; background: transparent; color: inherit; border: 0; font: inherit; cursor: pointer; }
.writing-mention-preview button + button { border-top: 1px solid var(--hairline-soft); }
.writing-mention-preview button:hover, .writing-mention-preview button:focus-visible { background: var(--nav-hover); }
.writing-mention-preview button:focus-visible { outline: 2px solid var(--workbench-focus); outline-offset: -3px; }
.writing-mention-preview__heading { display: flex; align-items: baseline; gap: 8px; }
.writing-mention-preview__heading strong { font-size: 15px; line-height: 1.5; overflow-wrap: anywhere; }
.writing-mention-preview__heading small { flex: none; font-size: 12px; color: var(--text-muted); }
.writing-mention-preview__heading svg { flex: none; align-self: center; margin-inline-start: auto; color: var(--text-muted); }
.writing-mention-preview__summary { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden; margin-top: 5px; color: var(--text-secondary); font-size: 13px; line-height: 1.65; overflow-wrap: anywhere; }
</style>
