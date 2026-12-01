<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import WorkbenchIcon from '../workbench/WorkbenchIcon.vue'
import { useSettingsPopup } from '../../composables/useSettingsPopup.js'
import { useTransientLayer } from '../../composables/useTransientLayer.js'
import { workspacePopupViewport } from '../../services/workspace/workspacePopupPosition.js'
import { tr } from '../../i18n/index.js'

const props = defineProps({
  kind: { type: String, default: 'text' }, modelValue: { type: String, default: '' },
  configs: { type: Array, default: () => [] }, disabled: Boolean, assistantSettings: Boolean,
  runtimeName: String, statusMessage: String, selectedConfig: Object
})
const emit = defineEmits(['update:modelValue', 'refresh'])
const trigger = ref(null), menu = ref(null), search = ref(null), list = ref(null)
const open = ref(false), query = ref(''), position = ref({})
const settings = useSettingsPopup()
const menuId = `model-menu-${useId()}`
const selected = computed(() => props.selectedConfig || props.configs.find(item => item.id === props.modelValue) || props.configs[0])
const name = computed(() => selected.value?.model || selected.value?.defaultModel || selected.value?.name || tr('选择模型'))
const label = computed(() => tr({ text: '选择文本模型', image: '选择图片模型', video: '选择视频模型', assistant: '选择助手模型' }[props.kind]))
const searchable = computed(() => props.configs.length > 6)
const matches = computed(() => {
  const words = query.value.trim().toLowerCase().split(/\s+/)
  return props.configs.filter(item => {
    const text = [item.id, item.name, item.model, item.defaultModel].join(' ').toLowerCase()
    return words.every(word => text.includes(word))
  })
})
let focusAfterClose
function place() {
  if (!menu.value || !trigger.value) return
  const bounds = workspacePopupViewport()
  const rect = trigger.value.getBoundingClientRect()
  const gap = 5 * bounds.scale
  const below = bounds.bottom - 8 - rect.bottom - gap
  const above = rect.top - gap - bounds.top - 8
  const preferredHeight = 248 * bounds.scale
  const upwards = below < preferredHeight && above > below
  const available = Math.max(0, upwards ? above : below)
  const width = menu.value.getBoundingClientRect().width
  const x = Math.max(bounds.left + 8, Math.min(rect.left, bounds.right - width - 8))
  position.value = {
    left: `${x / bounds.scale}px`,
    top: `${(upwards ? rect.top - gap : rect.bottom + gap) / bounds.scale}px`,
    maxHeight: `${Math.floor(available / bounds.scale)}px`,
    transform: upwards ? 'translateY(-100%)' : undefined
  }
}
function toggle() {
  if (props.disabled) return
  if (open.value) { open.value = false; return }
  emit('refresh')
  focusAfterClose = trigger.value
  query.value = ''
  open.value = true
}
function choose(config) { emit('update:modelValue', config.id); open.value = false }
function manage(kind) { open.value = false; settings.open('models', kind) }
function outside(event) {
  if (!open.value || trigger.value?.contains(event.target) || menu.value?.contains(event.target)) return
  focusAfterClose = event.target.closest?.('button, input, textarea, select, [tabindex], [contenteditable=true]')
  open.value = false
}
function navigate(event) {
  if (event.isComposing || event.keyCode === 229) return
  const options = [...menu.value.querySelectorAll('[role=option]')]
  const index = options.indexOf(event.target)
  const inSearch = event.target === search.value
  if (!inSearch && index < 0) return
  let next
  if (event.key === 'ArrowDown') next = Math.min(index + 1, options.length - 1)
  else if (event.key === 'ArrowUp') next = index <= 0 ? options.length - 1 : index - 1
  else if (!inSearch && event.key === 'Home') next = 0
  else if (!inSearch && event.key === 'End') next = options.length - 1
  else if (inSearch && event.key === 'Enter' && matches.value.length) {
    event.preventDefault()
    choose(matches.value[0])
    return
  } else return
  event.preventDefault()
  options[next]?.focus()
}
watch(open, (visible, _, cleanup) => {
  if (!visible) return
  place()
  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place)
  observer?.observe(trigger.value)
  window.addEventListener('resize', place)
  window.addEventListener('scroll', place, true)
  cleanup(() => {
    observer?.disconnect()
    window.removeEventListener('resize', place)
    window.removeEventListener('scroll', place, true)
  })
}, { flush: 'post' })
useTransientLayer({
  id: menuId, isOpen: open, onClose: () => { open.value = false },
  initialFocus: () => search.value || menu.value?.querySelector('[aria-selected=true]') || menu.value?.querySelector('button'),
  returnFocus: () => focusAfterClose || trigger.value
})
watch(open, async visible => {
  if (visible) {
    await nextTick()
    const selectedRow = list.value?.querySelector('[aria-selected=true]')
    if (selectedRow) list.value.scrollTop = Math.max(0, selectedRow.offsetTop - list.value.clientHeight / 2 + selectedRow.offsetHeight / 2)
  }
})
onMounted(() => document.addEventListener('pointerdown', outside))
onBeforeUnmount(() => document.removeEventListener('pointerdown', outside))
</script>
<template>
  <button ref="trigger" type="button" class="model-picker-trigger" :data-testid="`${kind}-model-config-trigger`" :disabled="disabled" :aria-label="label" :aria-controls="open ? menuId : undefined" aria-haspopup="dialog" :aria-expanded="open" :title="selected?.name" @click="toggle">
    <span>{{ runtimeName ? runtimeName + ' · ' : '' }}{{ name }}</span><WorkbenchIcon name="chevron-down" :size="12" />
  </button>
  <Teleport to="body">
    <div v-if="open" :id="menuId" ref="menu" role="dialog" class="model-picker-menu" :style="position" :aria-label="label" @keydown="navigate">
      <label v-if="searchable" class="model-search"><WorkbenchIcon name="search" :size="14" /><input ref="search" v-model="query" type="search" :placeholder="tr('搜索模型')" :aria-label="tr('搜索模型')" /></label>
      <div ref="list" class="model-options" :class="{ 'long-list': searchable && configs.length > 6 }" role="listbox" :aria-label="label">
        <button v-for="config in matches" :key="config.id" type="button" role="option" :aria-selected="modelValue === config.id" @click="choose(config)">
          <span>{{ config.name }}<small v-if="kind !== 'assistant'">{{ config.model || config.defaultModel || tr('服务器默认') }}</small></span>
          <WorkbenchIcon v-if="modelValue === config.id" name="check" :size="14" />
        </button>
        <small v-if="!query && !configs.length" role="status">{{ tr('尚未选择常用模型') }}</small>
        <small v-if="query && !matches.length" role="status">{{ tr('没有匹配的模型') }}</small>
      </div>
      <small v-if="statusMessage" role="status">{{ statusMessage }}</small>
      <footer v-if="assistantSettings || kind !== 'assistant'">
        <button v-if="assistantSettings" type="button" class="model-picker-manage" @click="manage('assistant')"><WorkbenchIcon name="settings" :size="14" />{{ tr('助手设置') }}</button>
        <button v-if="!assistantSettings && kind !== 'assistant'" type="button" class="model-picker-manage" @click="manage(kind)">{{ tr('管理模型') }}</button>
      </footer>
    </div>
  </Teleport>
</template>
<style scoped>
.model-picker-trigger { display:inline-flex;align-items:center;gap:5px;min-width:0;max-width:200px;padding:5px 7px;border:0;border-radius:var(--radius-control);background:transparent;color:var(--text-secondary);font:12px/1.5 var(--font-sans);cursor:pointer; }
.model-picker-trigger span { overflow:hidden;text-overflow:ellipsis;white-space:nowrap; }
.model-picker-trigger:hover,.model-picker-trigger[aria-expanded=true] { background:var(--nav-hover);color:var(--text-primary); }
.model-picker-menu { position:fixed;z-index:var(--z-modal,810);display:flex;flex-direction:column;box-sizing:border-box;width:232px;max-width:calc(100vw - 16px);padding:4px;overflow:auto;border:1px solid var(--hairline-soft);border-radius:var(--radius-control);background:var(--surface-workbench-overlay,var(--surface-workbench));box-shadow:var(--shadow-workbench-float);color:var(--text-primary);font:13px/1.45 var(--font-sans); }
.model-search { display:flex;flex:none;align-items:center;gap:7px;padding:4px 6px 7px;border-bottom:1px solid var(--hairline-soft);color:var(--text-secondary); }
.model-search input { min-width:0;width:100%;padding:2px;border:0;outline:none;background:transparent;color:var(--text-primary);font:inherit; }
.model-options.long-list { height:170px; }
.model-options { position:relative;min-height:0;max-height:170px;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:var(--text-muted) transparent; }
.model-picker-menu button { display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;min-height:28px;padding:4px 7px;text-align:start;border:0;border-radius:var(--radius-control);background:transparent;color:inherit;font:inherit;cursor:pointer; }
.model-picker-menu button:hover,.model-picker-menu button:focus-visible { background:var(--nav-hover); }
.model-picker-menu button[aria-selected=true] { background:var(--nav-primary-selected); }
.model-picker-menu small { display:block;color:var(--text-secondary);font-size:11px;overflow-wrap:anywhere; }
.model-picker-menu small[role=status] { padding:6px; }
footer { display:flex;flex:none;gap:4px;padding-top:3px;border-top:1px solid var(--hairline-soft); }
footer .model-picker-manage { width:auto;justify-content:flex-start;color:var(--text-secondary);font-size:12px; }
.model-picker-trigger:focus-visible,.model-picker-menu button:focus-visible { outline:2px solid var(--accent);outline-offset:-2px; }
.model-search:focus-within { border-color:var(--accent); }
</style>
