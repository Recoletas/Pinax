<script setup>
import { entryDetailsText } from '../../../shared/assistantEntryDetails.js'
import './AuthoringCatalogWorkbench.css'
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { readEntryPanelDraft, saveEntryPanelDraft, clearEntryPanelDraft } from '../../services/worldbook/entryPanelDraft.js'
import { tr, formatUiNumber, uiLocale } from '../../i18n/index.js'
import { KERNEL_SETTING_TYPES } from '../../services/worldbook/settingWorkspaceModel.js'
import WorkbenchIcon from '../workbench/WorkbenchIcon.vue'
import AuthoringInlineEdit from './AuthoringInlineEdit.vue'
import { useAssistantObjectEdits } from '../../composables/useAssistantObjectEdits.js'
import AuthoringSettingAiReview from './AuthoringSettingAiReview.vue'
import { buildAuthoringSettingContext } from '../../services/authoring/authoringSettingContext.js'

import { useRouter } from 'vue-router'
import { useComposableWorkspace } from '../../composables/useComposableWorkspace.js'

const props = defineProps({
  assistantReview: { type: Object, default: null },
  worldbook: { type: Object, default: null }, selectedText: { type: String, default: '' },
  bookId: { type: String, default: '' }, documentScope: { type: String, default: '' },
  sceneProjection: { type: Object, default: null }, sceneClues: { type: Object, default: null },
  annotations: { type: Array, default: () => [] }, document: { type: Object, default: null },
  caretContext: { type: Object, default: null }, focusEntryId: { type: String, default: '' }
})
const emit = defineEmits(['bind', 'create', 'created', 'update', 'remove', 'open-full', 'close', 'assistant-edit-action'])
const router = useRouter()
const workspace = useComposableWorkspace()
// N-A：本书资料概况与入口（NA04 右栏片）。资料数量来自绑定世界书的 sourceDocuments。
const sourceCount = computed(() => (Array.isArray(props.worldbook?.sourceDocuments) ? props.worldbook.sourceDocuments.length : 0))
function openSourcesPanel() {
  if (!props.bookId) return
  if (workspace?.openResource({ type: 'sources', bookId: props.bookId, worldbookId: String(props.worldbook?.id || '') })) return
  router.push({ name: 'settings-sources', query: { bookId: props.bookId } })
}
function openAddSources() {
  if (!props.bookId) return
  router.push({ name: 'settings-worldbook-create', query: { bookId: props.bookId, mode: 'sources' } })
}
const CreateDialog = defineAsyncComponent(() => import('../workbench/DirectoryCreateDialog.vue'))
const createRequest = ref(null)
const ENTRY_TYPES = [
  ['general', '通用'], ['character', '人物'], ['lore', '背景'], ['location', '地点'], ['organization', '组织'],
  ['event', '事件'], ['item', '物品'], ['quest', '任务'], ['rule', '规则'], ['style', '文风'], ['forbidden', '禁则'],
  ['source', '资料'], ['relation', '关系'], ['relationship', '关系']
]
const query = ref('')
const directoryMode = ref('contextual')
const typeFilter = ref('all')
const selectedId = ref('')
const manualSelection = ref(false)
const aiReviewOpen = ref(false)
const collapsedFolders = ref(new Set())
const contentInput = ref(null)
const draft = reactive({ name: '', type: 'general', content: '', keysText: '', group: '', mode: 'selective' })
let hydrating = false
let contentResizeObserver = null
let saveTimer = null
let draftDirty = false
let draftBaseline = ''
let draftOwnerWorldbookId = ''
const externalConflict = ref(false)
const fingerprint = entry => entry?.kernelSourceHash ?? JSON.stringify(entry || null)
function preserveExternalDraft() {
  if (draftDirty && selectedId.value && !selectedEntry.value?.__assistantPendingCreate) saveEntryPanelDraft(draftOwnerWorldbookId, selectedId.value, 'setting', { baseline: draftBaseline, draft: { ...draft } })
}
function reloadExternalDraft() {
  if (window.confirm(tr('载入最新条目会替换当前未保存的输入，是否继续？'))) { clearEntryPanelDraft(props.worldbook?.id, selectedId.value, 'setting'); loadDraft(selectedEntry.value) }
}
function overwriteExternalDraft() {
  if (!window.confirm(tr('条目已经更新，确定用当前输入覆盖吗？'))) return
  draftBaseline = fingerprint(selectedEntry.value); externalConflict.value = false; flushSave()
}

const { catalog: entryCatalog, relatedIds: assistantEntryIds, state: assistantEdits, field: assistantField, act: assistantAct } = useAssistantObjectEdits({ review: () => props.assistantReview, items: () => props.worldbook?.entries || [], selectedId: () => selectedId.value, worldbook: () => props.worldbook, emit: action => emit('assistant-edit-action', action) })
const sceneHint = computed(() => props.sceneClues?.location || null)
const filterTypes = computed(() => {
  if (props.worldbook?.storage === 'data-kernel') return KERNEL_SETTING_TYPES.map(({ value, label }) => [value, label])
  const known = new Set(ENTRY_TYPES.map(([type]) => type))
  const additional = [...new Set(entryCatalog.value.map(entry => entry.type).filter(type => type && !known.has(type)))]
  return [...ENTRY_TYPES, ...additional.map(type => [type, type])]
})
const editableTypes = computed(() => filterTypes.value.filter(([type]) => type !== 'character'))
function entryTypeLabel(type) { return tr(filterTypes.value.find(([value]) => value === type)?.[1] || '通用') }
async function handleAssistantAction(action) { if (action !== 'done') { flushSave(); await nextTick() }; assistantAct(action) }
const selectedEntry = computed(() => entryCatalog.value.find((entry) => String(entry.id) === selectedId.value) || null)
const settingContext = computed(() => buildAuthoringSettingContext({
  worldbook: props.worldbook, document: props.document, caretContext: props.caretContext,
  sceneProjection: props.sceneProjection, annotations: props.annotations
}))
const entriesById = computed(() => new Map(entryCatalog.value.map(entry => [String(entry.id), entry])))
const contextualGroups = computed(() => {
  const groups = settingContext.value.groups.filter(group => group.key !== 'constraints').map(group => ({
    key: group.key, name: group.label, entries: group.items.map(item => item.entry)
  }))
  const included = new Set(groups.flatMap(group => group.entries.map(entry => String(entry.id))))
  function addGroup(key, name, ids) {
    const entries = [...new Set(ids.map(String))].filter(id => !included.has(id) && entriesById.value.has(id))
      .map(id => entriesById.value.get(id))
    if (!entries.length) return
    entries.forEach(entry => included.add(String(entry.id)))
    groups.push({ key, name, entries })
  }
  const relatedId = sceneHint.value?.id || sceneHint.value?.relatedEntryId
  if (relatedId) addGroup('scene-hint', '正文地点线索', [relatedId])
  addGroup('scene-related', '场内提及', (props.sceneClues?.related || []).map(clue => clue.id))
  addGroup('constraints', '常驻约束', settingContext.value.groups.find(group => group.key === 'constraints')?.items.map(item => item.id) || [])
  addGroup('proposal', '待处理的设定', [...assistantEntryIds.value, ...entryCatalog.value.filter(entry => entry.__assistantPendingCreate).map(entry => entry.id)])
  return groups
})
const groupedEntries = computed(() => {
  const needle = query.value.trim().toLocaleLowerCase()
  const matches = (entry) => (typeFilter.value === 'all' || entry.type === typeFilter.value)
    && (!needle || [entry.name, entry.content, ...(entry.keys || []), ...(entry.keysSecondary || [])].join(' ').toLocaleLowerCase().includes(needle))
  if (directoryMode.value === 'contextual') return contextualGroups.value.map(group => ({
    ...group, entries: group.entries.filter(matches)
  })).filter(group => group.entries.length)
  const groups = new Map()
  for (const entry of entryCatalog.value.filter(matches)) {
    const group = String(entry.injection?.group || '').trim()
    if (!groups.has(group)) groups.set(group, [])
    groups.get(group).push(entry)
  }
  return [...groups.entries()].map(([name, entries]) => ({ key: `all:${name}`, name, entries }))
})
const emptyContext = computed(() => !props.caretContext?.blocks?.length
  ? '把光标放在正文，查看相关设定。'
  : '当前落笔处没有命中的设定')
function loadDraft(entry) {
  draftOwnerWorldbookId = String(props.worldbook?.id || '')
  clearTimeout(saveTimer); saveTimer = null; draftDirty = false; externalConflict.value = false; draftBaseline = fingerprint(entry)
  hydrating = true
  Object.assign(draft, {
    name: entry?.name || '', type: entry?.type || 'general', content: entry?.content || '',
    keysText: (entry?.keys || []).join('、'), group: entry?.injection?.group || '', mode: entry?.injection?.mode || 'selective'
  })
  const saved = entry && readEntryPanelDraft(props.worldbook?.id, entry?.id, 'setting')
  if (saved?.draft && typeof saved.baseline === 'string') {
    for (const key of Object.keys(draft)) if (typeof saved.draft[key] === 'string') draft[key] = saved.draft[key]
    draftBaseline = saved.baseline; draftDirty = true; externalConflict.value = true
  }
  hydrating = false
  nextTick(resizeContent)
}
function resizeContent() {
  const element = contentInput.value
  if (!element || !element.getClientRects().length) return
  element.style.height = 'auto'
  element.style.height = `${Math.max(54, Math.ceil(element.scrollHeight))}px`
}
// The editor can reappear after inline review or receive a different width
// without a new input event. Observe width only to avoid a resize feedback loop.
watch(contentInput, (element) => {
  contentResizeObserver?.disconnect()
  contentResizeObserver = null
  if (!element) return
  nextTick(resizeContent)
  if (typeof ResizeObserver === 'undefined') return
  let previousWidth = -1
  contentResizeObserver = new ResizeObserver(([entry]) => {
    const width = entry.contentRect.width
    if (width === previousWidth) return
    previousWidth = width
    resizeContent()
  })
  contentResizeObserver.observe(element)
}, { flush: 'post' })
watch(() => draft.content, resizeContent, { flush: 'post' })
function selectEntry(entry, { manual = true } = {}) {
  if (!entry?.id) return
  manualSelection.value = manual
  if (selectedId.value === String(entry.id)) return
  flushSave()
  selectedId.value = String(entry.id)
  aiReviewOpen.value = false
  loadDraft(entry)
}
function entryPayload() {
  const entry = selectedEntry.value
  if (!entry || !draft.name.trim()) return null
  return {
    name: draft.name.trim(), type: draft.type,
    keys: [...new Set([draft.name.trim(), ...draft.keysText.split(/[，,、\n]/).map((item) => item.trim()).filter(Boolean)])],
    content: draft.content,
    injection: { ...(entry.injection || {}), mode: draft.mode, group: draft.group.trim() || null }
  }
}
function flushSave() {
  clearTimeout(saveTimer)
  saveTimer = null
  if (!draftDirty || selectedEntry.value?.__assistantPendingCreate) return
  if (draftOwnerWorldbookId !== String(props.worldbook?.id || '')) { preserveExternalDraft(); return }
  if (externalConflict.value || fingerprint(selectedEntry.value) !== draftBaseline) { externalConflict.value = true; preserveExternalDraft(); return }
  const payload = entryPayload()
  if (!payload) { preserveExternalDraft(); return }
  const owner = draftOwnerWorldbookId
  const entryId = selectedEntry.value.id
  const submitted = { baseline: draftBaseline, draft: { ...draft } }
  draftDirty = false
  emit('update', entryId, payload, {
    silent: true,
    onFailure(result) {
      if (selectedId.value === String(entryId) && draftOwnerWorldbookId === owner) {
        draftDirty = true
        externalConflict.value = result.reason === 'CONFLICT'
        preserveExternalDraft()
      } else saveEntryPanelDraft(owner, entryId, 'setting', submitted)
    }
  })
}
function scheduleSave() {
  if (hydrating || !selectedEntry.value || selectedEntry.value.type === 'character' || selectedEntry.value.__assistantPendingCreate) return
  draftDirty = true
  manualSelection.value = true
  clearTimeout(saveTimer)
  saveTimer = setTimeout(flushSave, 500)
}
function startCreate() {
  flushSave()
  const seed = props.selectedText.trim().slice(0, 28)
  if (props.worldbook?.storage === 'data-kernel') {
    createRequest.value = { type: 'entry', initialName: seed, bookId: props.bookId, worldbookId: props.worldbook.id }
    return
  }
  emit('create', {
    name: seed || tr('新设定'), type: 'general', keys: seed ? [seed] : [], content: '',
    injection: { mode: 'selective', probability: 100, cooldown: 0, depth: 1, excludeRecursion: false, group: '设定' }
  })
}
function created(resources) {
  createRequest.value = null
  emit('created', resources[0].id)
}
function toggleFolder(name) {
  const next = new Set(collapsedFolders.value)
  if (next.has(name)) next.delete(name)
  else next.add(name)
  collapsedFolders.value = next
}
function requestRemove() {
  if (!selectedEntry.value || !window.confirm(tr('确定删除设定「{name}」？', { name: selectedEntry.value.name || tr('未命名设定') }))) return
  clearTimeout(saveTimer)
  saveTimer = null
  emit('remove', selectedEntry.value.id)
}
function applyAiCandidate(candidate) {
  Object.assign(draft, {
    name: candidate.name || draft.name, type: candidate.type || draft.type,
    content: candidate.content || draft.content, keysText: (candidate.keys || []).join('、'),
    group: candidate.injection?.group || draft.group, mode: candidate.injection?.mode || draft.mode
  })
  nextTick(() => { resizeContent(); flushSave() })
}

watch(() => fingerprint(selectedEntry.value), (current) => {
  if (current === draftBaseline) return
  if (draftDirty) { clearTimeout(saveTimer); saveTimer = null; externalConflict.value = true; preserveExternalDraft() }
  else if (selectedEntry.value) { clearEntryPanelDraft(props.worldbook?.id, selectedId.value, 'setting'); loadDraft(selectedEntry.value) }
})
watch(draft, scheduleSave, { deep: true, flush: 'sync' })
watch([() => props.bookId, () => props.worldbook?.id, () => props.documentScope], ([book, worldbook], [previousBook, previousWorldbook]) => {
  if (book === previousBook && worldbook === previousWorldbook) flushSave()
  preserveExternalDraft()
  manualSelection.value = false
  selectedId.value = ''
  loadDraft(null)
  query.value = ''
  directoryMode.value = 'contextual'
  typeFilter.value = 'all'
  collapsedFolders.value = new Set()
})
watch([() => props.caretContext?.key, directoryMode], ([position, mode], [previous, previousMode]) => {
  if (mode !== 'contextual' || (position === previous && previousMode === mode)) return
  flushSave()
  manualSelection.value = false
}, { flush: 'pre' })
watch([() => props.focusEntryId, () => entriesById.value.get(String(props.focusEntryId || ''))], ([id, target], [previousId, previousTarget]) => {
  if (target && (id !== previousId || !previousTarget)) selectEntry(target)
}, { immediate: true })
watch([groupedEntries, selectedEntry, manualSelection, () => props.caretContext?.key], () => {
  if (draftDirty || externalConflict.value || (manualSelection.value && selectedEntry.value)) return
  if (directoryMode.value !== 'contextual') return
  const preferred = groupedEntries.value.find(group => group.key !== 'ambiguous')?.entries[0]
  if (preferred) selectEntry(preferred, { manual: false })
  else if (selectedId.value) {
    selectedId.value = ''
    loadDraft(null)
  }
}, { immediate: true })
onBeforeUnmount(() => { contentResizeObserver?.disconnect(); flushSave(); preserveExternalDraft() })
</script>

<template>
  <CreateDialog v-if="createRequest" :request="createRequest" @close="createRequest = null" @created="created" />
  <section class="authoring-setting-workbench catalog-workbench" data-catalog="settings">
    <main class="setting-sheet catalog-sheet">
      <div v-if="externalConflict" class="catalog-external-conflict" role="alert"><p>{{ tr('条目已更新，当前输入尚未保存。') }}</p><button type="button" @click="reloadExternalDraft">{{ tr('载入最新') }}</button><button type="button" @click="overwriteExternalDraft">{{ tr('保存当前输入') }}</button></div>
      <template v-if="selectedEntry?.type === 'character'">
        <header class="setting-sheet__head catalog-sheet-head">
          <h2>{{ selectedEntry.name }}</h2>
          <button type="button" class="setting-ai" @click="emit('open-full', selectedEntry.id)">{{ tr('展开人物设定') }}</button>
        </header>
        <div class="setting-sheet__scroll catalog-sheet-body">
          <p class="setting-character-preview">{{ selectedEntry.content }}</p>
        </div>
      </template>
      <template v-else-if="selectedEntry && (worldbook || selectedEntry.__assistantPendingCreate)">
        <header class="setting-sheet__head catalog-sheet-head">
          <AuthoringInlineEdit v-if="assistantField(entry => entry.name)" :parts="assistantField(entry => entry.name)" title-field />
          <input v-else v-model="draft.name" :aria-label="tr('设定名称')" @blur="flushSave" />
          <AuthoringInlineEdit v-if="assistantEdits" :state="assistantEdits" actions-only @action="handleAssistantAction" />
          <button v-else type="button" class="setting-ai" :aria-pressed="aiReviewOpen.toString()" @click="aiReviewOpen = !aiReviewOpen">{{ tr('AI 补全') }}</button>
          <button v-if="!assistantEdits" type="button" class="setting-delete" :aria-label="tr('删除设定')" :title="tr('删除设定')" @click="requestRemove"><WorkbenchIcon name="trash" :size="15" /></button>
        </header>
        <AuthoringSettingAiReview v-if="!assistantEdits" v-model:open="aiReviewOpen" :worldbook="worldbook" :entry="selectedEntry" @apply="applyAiCandidate" />
        <div class="setting-sheet__scroll catalog-sheet-body">
          <AuthoringInlineEdit v-if="assistantField(entryDetailsText)" :parts="assistantField(entryDetailsText)" />
          <!-- A2-1：内容优先；触发词/注入归"用于AI的规则"折叠；类型/分组归对象属性 -->
          <label class="setting-content"><span>{{ tr('内容') }}</span><AuthoringInlineEdit v-if="assistantField(entry => entry.content)" :parts="assistantField(entry => entry.content)" :label="tr('内容')" /><textarea v-else :readonly="selectedEntry.__assistantPendingCreate" ref="contentInput" v-model="draft.content" rows="1" @input="scheduleSave()" @blur="flushSave"></textarea></label>
          <div class="setting-object-row">
            <label><span>{{ tr('类型') }}</span><select class="workbench-select" :disabled="selectedEntry.__assistantPendingCreate" v-model="draft.type" @change="flushSave"><option v-for="item in editableTypes" :key="item[0]" :value="item[0]">{{ tr(item[1]) }}</option></select></label>
            <label><span>{{ tr('分组') }}</span><input :readonly="selectedEntry.__assistantPendingCreate" v-model="draft.group" :placeholder="tr('可选')" @blur="flushSave" /></label>
          </div>
          <details class="setting-ai-rules">
            <summary>{{ tr('用于 AI 的规则') }}</summary>
            <div class="setting-ai-rules__body">
              <label><span>{{ tr('触发词') }}</span><input v-model="draft.keysText" :placeholder="tr('用顿号分隔')" @blur="flushSave" /></label>
              <label><span>{{ tr('进入上下文') }}</span><select class="workbench-select" v-model="draft.mode" @change="flushSave"><option value="selective">{{ tr('命中触发词时') }}</option><option value="constant">{{ tr('始终') }}</option></select></label>
            </div>
          </details>
        </div>
      </template>
      <div v-else-if="worldbook" class="setting-empty">
        <strong>{{ tr(entryCatalog.length ? '选择一条设定' : '还没有设定') }}</strong>
        <button v-if="!entryCatalog.length" type="button" @click="startCreate">{{ tr('新建设定') }}</button>
      </div>
      <div v-else class="setting-empty">
        <strong>{{ tr('从第一条设定开始') }}</strong>
        <p>{{ tr('新建时会自动为这本书建立资料库；也可以关联已有资料库。') }}</p>
        <button type="button" @click="startCreate">{{ tr('新建设定') }}</button>
        <button type="button" @click="emit('bind')">{{ tr('关联已有资料库') }}</button>
      </div>
      <div class="setting-sources" data-test="authoring-sources-line">
        <span class="setting-sources__label">
          {{ tr('资料 · {count}', { count: formatUiNumber(sourceCount) }) }}
        </span>
        <button type="button" class="setting-sources__action" :disabled="!bookId" @click="openAddSources">{{ tr('添加资料') }}</button>
        <button type="button" class="setting-sources__action setting-sources__action--quiet" :disabled="!bookId || !sourceCount" @click="openSourcesPanel">{{ tr('查看与管理') }}</button>
      </div>
    </main>
    <aside class="setting-directory catalog-directory">
      <div class="catalog-window-controls"><button type="button" :title="tr('关闭设定工作台')" :aria-label="tr('关闭设定工作台')" @click="emit('close')"><WorkbenchIcon name="close" :size="18" /></button></div>
      <div class="catalog-search"><WorkbenchIcon name="search" :size="16" /><input v-model="query" type="search" :placeholder="tr('设定')" :aria-label="tr('搜索设定')" /></div>
      <div class="catalog-actions"><button type="button" class="primary" @click="startCreate">{{ tr('新建') }}</button><button type="button" @click="emit('open-full', selectedEntry?.id)">{{ tr('展开设定') }}</button></div>
      <header><strong>{{ tr('目录') }}</strong></header>
      <nav class="setting-directory__modes" :aria-label="tr('设定目录范围')"><button type="button" :aria-pressed="directoryMode === 'contextual'" @click="directoryMode = 'contextual'">{{ uiLocale === 'en' ? tr('相关设定') : tr('当前落笔处') }}</button><button type="button" :aria-pressed="directoryMode === 'all'" @click="directoryMode = 'all'">{{ tr('全部') }}</button></nav>
      <select v-model="typeFilter" class="setting-type-filter workbench-select" :aria-label="tr('筛选设定类型')"><option value="all">{{ tr('全部类型') }}</option><option v-for="item in filterTypes" :key="item[0]" :value="item[0]">{{ tr(item[1]) }}</option></select>
      <p v-if="directoryMode === 'contextual' && sceneHint && !sceneHint.id && !sceneHint.relatedEntryId" class="setting-context-heading" :title="sceneHint.excerpt">{{ tr(sceneHint.distance ? '附近线索：{name}' : '正文线索：{name}', { name: sceneHint.name }) }}</p>
      <section v-for="group in groupedEntries" :key="group.key" class="setting-directory__group">
        <h3 v-if="directoryMode === 'contextual'" class="setting-context-heading">{{ tr(group.name) }}</h3>
        <h3 v-else><button type="button" :aria-expanded="(!collapsedFolders.has(group.key)).toString()" @click="toggleFolder(group.key)"><span class="catalog-folder-caret" :class="{ open: !collapsedFolders.has(group.key) }">›</span><WorkbenchIcon name="folder" :size="17" /><span>{{ group.name || tr('未分组') }}</span></button></h3>
        <template v-if="!collapsedFolders.has(group.key)">
          <button
            v-for="entry in group.entries"
            :key="entry.id"
            type="button"
            class="setting-directory__entry"
            :class="{ active: selectedId === String(entry.id), 'is-assistant-created': entry.__assistantPendingCreate }"
            :aria-current="selectedId === String(entry.id) ? 'true' : undefined"
            :aria-description="directoryMode === 'contextual' && group.key === 'ambiguous' ? entry.injection?.group : undefined"
            :title="entry.name || tr('未命名设定')"
            @click="selectEntry(entry)"
          >
            <span>{{ entry.name || tr('未命名设定') }}</span>
            <small :title="directoryMode === 'contextual' && group.key === 'ambiguous' ? entry.injection?.group : undefined">{{ entryTypeLabel(entry.type) }}</small>
          </button>
        </template>
      </section>
      <div v-if="!groupedEntries.length" class="setting-directory__empty">{{ tr(directoryMode === 'contextual' && !query.trim() && typeFilter === 'all' ? emptyContext : '没有匹配的设定') }}</div>
    </aside>
  </section>
</template>

<style scoped>
.authoring-setting-workbench{display:grid;grid-template-columns:minmax(300px,1.35fr) minmax(210px,.95fr);min-height:100%;height:100%;background:var(--surface-workbench-raised)}
button{border:0;background:transparent;color:var(--text-secondary);font:inherit;cursor:pointer}.primary{background:var(--accent-primary,var(--accent,#1677ff))!important;color:var(--accent-text)!important}
.setting-sheet{position:relative;display:flex;min-width:0;min-height:0;flex-direction:column;border-right:1px solid var(--border-subtle)}.setting-sheet__head{display:flex;min-height:62px;align-items:center;gap:12px;padding:8px 16px}.setting-sheet__head input{min-width:0;flex:1;border:0;background:transparent;color:var(--text-primary);font:600 17px/1.5 var(--font-body);outline:0}.setting-sheet__head input:focus{box-shadow:inset 0 -1px var(--accent-primary)}.setting-ai{color:var(--accent-primary);font-size:11px}.setting-delete{width:28px;height:28px}.setting-sheet__scroll{flex:1;min-height:0;overflow:auto;padding:7px 16px 32px}.setting-sheet__scroll label{display:grid;gap:7px;padding:14px 0;border-bottom:1px dashed var(--border-subtle)}.setting-sheet__scroll label>span{color:var(--text-secondary);font-size:12px}.setting-sheet__scroll input,.setting-sheet__scroll textarea,.setting-sheet__scroll select{box-sizing:border-box;width:100%;border:0;outline:0;background:transparent;color:var(--text-primary);font:14px/1.8 var(--font-body)}.setting-sheet__scroll textarea{height:auto;min-height:54px;max-height:none;overflow:hidden;resize:none}.setting-sheet__scroll input:focus,.setting-sheet__scroll textarea:focus,.setting-sheet__scroll select:focus{box-shadow:inset 0 -1px var(--accent-primary)}.setting-row{display:grid;grid-template-columns:1fr 1fr;gap:16px}
.setting-object-row{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;padding:10px 0 4px}
.setting-ai-rules{border-top:1px dashed var(--border-subtle);margin-top:4px;padding-top:2px}
.setting-ai-rules summary{color:var(--text-secondary);font:500 12px/1 var(--font-sans);cursor:pointer;padding:10px 0;list-style:none;user-select:none}
.setting-ai-rules summary::before{content:'› ';display:inline-block;transition:transform 120ms}
.setting-ai-rules[open] summary::before{transform:rotate(90deg)}
.setting-ai-rules__body{display:grid;gap:7px;padding-bottom:10px}.setting-empty{display:grid;place-content:center;gap:10px;height:100%;color:var(--text-secondary);text-align:center}.setting-empty button{color:var(--accent-primary)}
.setting-directory{display:flex;min-width:0;min-height:0;flex-direction:column;overflow:auto;padding:6px 12px 12px}.catalog-window-controls{display:flex;height:28px;align-items:center;justify-content:flex-end;gap:3px}.catalog-window-controls button{width:28px;height:28px;border-radius:5px;font-size:18px}.catalog-window-controls button:hover{background:color-mix(in srgb,var(--text-primary) 6%,transparent);color:var(--text-primary)}.setting-directory__search-row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px;margin-bottom:9px}.catalog-search{display:grid;grid-template-columns:auto minmax(0,1fr);align-items:center;gap:7px;height:36px;padding:0 10px;border:1px solid var(--border-subtle);border-radius:6px;background:var(--surface-workbench-muted);color:var(--text-secondary)}.catalog-search input{min-width:0;border:0;outline:0;background:transparent;color:var(--text-primary);font:inherit}.setting-create{display:inline-flex;min-width:72px;height:36px;align-items:center;justify-content:center;gap:5px;padding:0 10px;border-radius:6px!important;background:color-mix(in srgb,var(--accent-primary,var(--accent,#1677ff)) 10%,transparent)!important;color:var(--accent-primary,var(--accent,#1677ff))!important;font-size:12px!important;font-weight:560}.setting-create:hover{background:color-mix(in srgb,var(--accent-primary,var(--accent,#1677ff)) 16%,transparent)!important}.setting-directory__modes{display:flex;border-bottom:1px solid var(--border-subtle)}.setting-directory__modes button{min-height:34px;flex:1;border-bottom:2px solid transparent}.setting-directory__modes button[aria-pressed="true"]{border-bottom-color:var(--accent-primary);color:var(--text-primary)}.setting-type-filter{height:32px;margin-top:7px;border:0;border-bottom:1px solid var(--border-subtle);outline:0;background:transparent;color:var(--text-secondary)}.setting-directory__group h3{margin:10px 0 5px;font-size:13px;font-weight:500}.setting-directory__group h3 button{display:flex;width:100%;min-height:30px;align-items:center;gap:6px;padding:0 6px;color:var(--text-primary);text-align:left}.catalog-folder-caret{display:inline-block;width:10px;color:var(--text-secondary);font-size:15px;transform-origin:center;transition:transform var(--motion-fast,120ms)}.catalog-folder-caret.open{transform:rotate(90deg)}.setting-directory__group>button{width:100%;min-height:38px;padding:0 12px 0 27px;border-radius:5px;text-align:left;color:var(--text-primary)}.setting-directory__group>button:hover{background:color-mix(in srgb,var(--text-primary) 5%,transparent)}.setting-directory__group>button.active{background:color-mix(in srgb,var(--accent-primary,var(--accent,#1677ff)) 10%,var(--surface-workbench-raised));box-shadow:inset 2px 0 var(--accent-primary,var(--accent,#1677ff));font-weight:600}.setting-directory__empty{padding:24px 5px;color:var(--text-secondary);font-size:11px;line-height:1.6}.setting-open-full{margin-top:auto;padding:12px 4px 2px;text-align:left;color:var(--accent-primary);font-size:11px}
.setting-sheet__head input{font-size:var(--authoring-catalog-title-size,17px)}.setting-ai{font-size:var(--authoring-catalog-meta-size,10px)}.setting-sheet__scroll label>span{font-size:var(--authoring-catalog-label-size,12px)}.setting-sheet__scroll input,.setting-sheet__scroll textarea,.setting-sheet__scroll select{font-size:var(--authoring-catalog-body-size,14px)}.catalog-search input,.setting-directory__modes button,.setting-type-filter{font-size:var(--authoring-catalog-control-size,14px)}.setting-directory__group h3{font-size:var(--authoring-catalog-folder-size,13px)}.setting-directory__group h3 button{font-size:inherit}.setting-directory__group>button{font-size:var(--authoring-catalog-entry-size,13px)}.setting-open-full{font-size:var(--authoring-catalog-meta-size,10px)}
.setting-directory__group h3{margin:6px 0 0}
.setting-directory__group h3 button{min-height:34px;padding-inline:4px}
.setting-directory__group h3 button>span:last-child{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.setting-directory { scrollbar-gutter: stable; }
.setting-directory > * { flex-shrink: 0; }
.setting-directory__entry {
  display: grid;
  grid-template-columns: minmax(0, 1fr) fit-content(40%);
  align-items: center;
  gap: 8px;
  line-height: 1.4;
}
.setting-directory__entry > span {
  display: -webkit-box;
  overflow: hidden;
  overflow-wrap: anywhere;
  text-wrap: pretty;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}
.setting-type-filter { width: 100%; min-width: 0; flex: none; }
.setting-sheet__scroll select { min-height: 34px; }
.setting-sheet__scroll select:disabled { color: var(--text-muted); }
.setting-sheet__scroll select:focus-visible,
.setting-type-filter:focus-visible { outline: 2px solid var(--workbench-focus); outline-offset: -2px; }
.setting-context-heading { color: var(--text-secondary); padding-inline: 4px; }
.setting-character-preview { white-space: pre-wrap; overflow-wrap: anywhere; }
.setting-directory__entry > small {
  min-width: 0;
  overflow: hidden;
  color: var(--text-secondary);
  font-size: 11px;
  font-weight: 400;
  text-align: end;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.setting-ai,.setting-delete{flex-shrink:0;white-space:nowrap}
.setting-directory .catalog-actions button { padding-inline: 4px; word-break: keep-all; }
.setting-directory__modes button{min-width:0;line-height:1.4;padding:6px 2px;word-break:keep-all}
.setting-directory__modes button:first-child { flex: 1.45; }
.setting-empty{padding:20px;font-size:13px;line-height:1.6}
@media(max-width:720px){.authoring-setting-workbench{grid-template-columns:1fr;grid-template-rows:minmax(0,42%) minmax(0,58%)}.setting-directory{order:-1;border-bottom:1px solid var(--border-subtle)}.setting-sheet{border-right:0}}
@media(pointer:coarse){.catalog-window-controls button,.setting-delete,.setting-create{min-width:44px;min-height:44px}.setting-directory__group>button{min-height:44px}.setting-directory__search-row{grid-template-columns:minmax(0,1fr) auto}}
.setting-sources { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; padding: 8px 10px; border-bottom: 1px solid var(--border); }
.setting-sources__label { font-size: 13px; color: var(--text-secondary); }
.setting-sources__label strong { color: var(--text-primary); }
.setting-sources__action { font: inherit; font-size: 12px; min-height: 30px; padding: 4px 10px; border: 1px solid var(--border); border-radius: 4px; background: var(--bg-primary); color: var(--text-primary); cursor: pointer; }
.setting-sources__action:disabled { opacity: .5; cursor: default; }
.setting-sources__action--quiet { color: var(--text-secondary); }
</style>
