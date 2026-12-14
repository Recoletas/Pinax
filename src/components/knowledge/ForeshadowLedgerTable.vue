<template>
  <section class="flt knowledge-tables" data-test="foreshadow-ledger-table" :aria-label="tr('伏笔台账')">
    <header class="flt-toolbar">
      <b class="flt-title">{{ tr('伏笔台账') }}</b>
      <span class="flt-sub">{{ tr('记录伏笔的埋下位置与回收进度') }}</span>
      <button
        v-if="ledger?.exists"
        type="button"
        class="primary-btn small"
        data-test="flt-add"
        :disabled="Boolean(draft) || saving || failed"
        @click="startDraft"
      >{{ tr('＋ 登记一条伏笔') }}</button>
    </header>

    <p v-if="loadError" class="flt-notice is-error" role="alert">{{ loadError }} <button type="button" @click="load">{{ tr('重新载入') }}</button></p>
    <p v-if="notice" class="flt-notice" :class="{ 'is-error': noticeIsError }" role="status" data-test="flt-notice">{{ notice }}</p>

    <div v-if="ledger && !ledger.exists" class="flt-empty" data-test="flt-unbound">
      <span>{{ tr('本书还没有伏笔台账。') }}</span>
      <button type="button" class="primary-btn small" data-test="flt-create" :disabled="saving" @click="createLedger">{{ tr('建立伏笔台账') }}</button>
    </div>

    <pre v-if="failed" class="flt-unsaved">{{ failedPreview }}</pre>
    <button v-if="failed" type="button" @click="retryChange">{{ tr('重试保存') }}</button><button v-if="failed" type="button" @click="discardFailed">{{ tr('放弃本次修改') }}</button>
    <div v-if="ledger?.exists" class="flt-scroll">
      <table class="flt-table">
        <thead>
          <tr>
            <th class="flt-col flt-col-fid">{{ tr('编号') }}</th>
            <th class="flt-col flt-col-content">{{ tr('内容') }}</th>
            <th class="flt-col">{{ tr('埋点') }}</th>
            <th class="flt-col">{{ tr('预定回收') }}</th>
            <th class="flt-col flt-col-status">{{ tr('状态') }}</th>
            <th class="flt-col flt-col-action">{{ tr('操作') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-if="draft" class="flt-row is-draft" data-test="flt-draft-row">
            <td class="flt-cell"><input v-model.trim="draft.fid" class="text-input" data-test="flt-draft-fid" :placeholder="tr('如 F01')" :aria-label="tr('编号')" /></td>
            <td class="flt-cell"><input v-model.trim="draft.content" class="text-input" data-test="flt-draft-content" :placeholder="tr('埋了什么')" :aria-label="tr('内容')" /></td>
            <td class="flt-cell"><input v-model.trim="draft.plantedAt" class="text-input" :placeholder="tr('第几章/哪一幕')" :aria-label="tr('埋点')" /></td>
            <td class="flt-cell"><input v-model.trim="draft.dueBy" class="text-input" :placeholder="tr('打算在哪收')" :aria-label="tr('预定回收')" /></td>
            <td class="flt-cell">
              <select v-model="draft.status" class="select-input" :aria-label="tr('状态')">
                <option v-for="option in STATUS_OPTIONS" :key="option.value" :value="option.value">{{ option.label }}</option>
              </select>
            </td>
            <td class="flt-cell flt-cell-action">
              <button type="button" class="primary-btn small" data-test="flt-draft-save" :disabled="saving" @click="commitDraft">{{ tr('保存') }}</button>
              <button type="button" class="ghost-btn small" data-test="flt-draft-cancel" :disabled="saving" @click="draft = null">{{ tr('取消') }}</button>
            </td>
          </tr>
          <tr v-for="row in rows" :key="row.fid" class="flt-row" :data-fid="row.fid">
            <td class="flt-cell flt-cell-fid" :title="tr('伏笔编号')">
              <span class="flt-fid">{{ row.fid }}</span>
            </td>
            <td v-for="field in TEXT_FIELDS" :key="`${row.fid}-${field.key}`" class="flt-cell">
              <input
                v-if="isEditing(row.fid, field.key)"
                v-model="draftText"
                class="text-input flt-editor"
                type="text"
                data-test="flt-editor" @compositionstart="composing = true" @compositionend="composing = false"
                @blur="commitCell(row, field.key)"
                @keydown.enter.prevent="commitCell(row, field.key)"
                @keydown.esc="cancelEdit"
              />
              <button
                v-else
                type="button"
                :class="['flt-cell-btn', { 'is-empty': !row[field.key] }]"
                :data-test="field.test"
                :disabled="saving || failed || Boolean(draft)"
                @click="startEditCell(row, field.key)"
              >{{ row[field.key] || tr('点击填写') }}</button>
            </td>
            <td class="flt-cell">
              <select :disabled="saving || failed"
                class="select-input flt-status"
                :value="row.status"
                data-test="flt-status"
                :aria-label="tr('状态')"
                @change="commitStatus(row, $event.target.value)"
              >
                <option v-for="option in STATUS_OPTIONS" :key="option.value" :value="option.value">{{ option.label }}</option>
              </select>
            </td>
            <td class="flt-cell flt-cell-action">
              <template v-if="armFid === row.fid">
                <button type="button" class="danger-btn small" data-test="flt-delete-yes" @click="confirmRemove(row)">{{ tr('确认删除') }}</button>
                <button type="button" class="ghost-btn small" data-test="flt-delete-no" @click="armFid = ''">{{ tr('留着') }}</button>
              </template>
              <button v-else type="button" class="ghost-btn small flt-delete-btn" data-test="flt-delete" @click="armRemove(row)">{{ tr('删行') }}</button>
            </td>
          </tr>
          <tr v-if="!rows.length && !draft" class="flt-row">
            <td class="flt-cell flt-cell-blank" :colspan="6">{{ tr('尚未登记伏笔。') }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>

<script setup>
import { computed, nextTick, ref, shallowRef } from 'vue'
import { tr } from '../../i18n/index.js'
import { useWorldStore } from '../../stores/worldStore'
import { FORESHADOW_STATUSES } from '../../services/worldbook/settlementService.js'
import { useSettlementLedger } from '../../composables/useSettlementLedger.js'
import './KnowledgeTableControls.css'

const props = defineProps({
  worldbook: { type: Object, default: null }
})

const emit = defineEmits(['reload'])
const { ledger, loadError, load, save } = useSettlementLedger(useWorldStore(), () => props.worldbook)

const STATUS_OPTIONS = [
  { value: 'open', label: tr('未回收') },
  { value: 'paid', label: tr('已回收') },
  { value: 'retired', label: tr('作废') }
]

/** 可在表里直接改的文本列（fid 主键与 status 枚举各有专门格子，不在这里） */
const TEXT_FIELDS = [
  { key: 'content', test: 'flt-content-cell' },
  { key: 'plantedAt', test: 'flt-plant-cell' },
  { key: 'dueBy', test: 'flt-due-cell' }
]

const notice = ref('')
const noticeIsError = ref(false)
const saving = ref(false)
const failed = shallowRef(null)
const failedPreview = computed(() => {
  const change = failed.value?.change
  const row = change?.foreshadow?.[0]
  return row ? [row.fid, row.content, row.plantedAt, row.dueBy, STATUS_OPTIONS.find(s => s.value === row.status)?.label].filter(Boolean).join(' · ') : change?.remove
})
let composing = false
let pendingWrite = null
let editSnapshot
const draft = ref(null)
const armFid = ref('')
const editing = ref({ fid: '', field: '' })
const draftText = ref('')

const rows = computed(() => ledger.value?.rows || [])

function flash(message, isError = false) {
  notice.value = message
  noticeIsError.value = isError
}

function isEditing(fid, field) {
  return editing.value.fid === fid && editing.value.field === field
}

async function writeChange(change, snapshot) {
  saving.value = true
  try {
    const result = await save(change, ['foreshadow'], snapshot)
    failed.value = null
    draft.value = null
    flash(result.indexUpdated === false ? tr('已保存，索引尚未更新。') : tr('已保存'))
    return true
  } catch (error) {
    if (!draft.value && (change.foreshadow || change.remove)) failed.value = { change, snapshot }
    flash(tr('保存失败，输入已保留：{reason}', { reason: error.message }), true)
    return false
  } finally {
    saving.value = false
  }
}

function createLedger() {
  return writeRows({})
}

function retryChange() {
  return writeRows(failed.value.change, failed.value.snapshot)
}

function discardFailed() {
  if (!window.confirm(tr('放弃这次未保存的修改并载入最新内容？'))) return
  failed.value = null
  notice.value = ''
  load()
  emit('reload')
}
function writeRows(change, snapshot = ledger.value) {
  if (pendingWrite) return pendingWrite
  pendingWrite = writeChange(change, snapshot).finally(() => { pendingWrite = null })
  return pendingWrite
}
async function flushAll() {
  if (composing) return false
  if (editing.value.fid) {
    const row = rows.value.find(item => item.fid === editing.value.fid)
    if (row) commitCell(row, editing.value.field)
  }
  if (pendingWrite) await pendingWrite
  return !draft.value && !saving.value && !failed.value
}
defineExpose({ flushAll, hasPending: () => Boolean(editing.value.fid || draft.value || saving.value || failed.value) })
function startDraft() {
  editSnapshot = ledger.value
  draft.value = { fid: '', content: '', plantedAt: '', dueBy: '', status: 'open' }
}

function commitDraft() {
  const row = draft.value
  if (!row) return
  const fid = String(row.fid || '').trim()
  if (!fid || !row.content.trim()) {
    flash(tr('请填写伏笔编号和内容。'), true)
    return
  }
  // upsert 的语义是同 fid 原位替换：拿它新增会静默改掉已有行，所以这里先拦住
  if (rows.value.some((item) => item.fid === fid)) {
    flash(tr('编号 {fid} 已使用。', { fid }), true)
    return
  }
  void writeRows({ foreshadow: [{ ...row, fid }] }, editSnapshot)
}

function commitStatus(row, value) {
  if (!FORESHADOW_STATUSES.includes(String(value))) return
  void writeRows({ foreshadow: [{ ...row, status: value }] })
}

function commitCell(row, field) {
  if (composing) return
  if (!isEditing(row.fid, field)) return
  const next = draftText.value.trim()
  editing.value = { fid: '', field: '' }
  draftText.value = ''
  if (next === String(row[field] ?? '')) return
  void writeRows({ foreshadow: [{ ...row, [field]: next }] }, editSnapshot)
}

function armRemove(row) {
  if (saving.value || failed.value || draft.value) return
  armFid.value = row.fid
  flash(tr('删除台账中的 {fid}？', { fid: row.fid }))
}

function confirmRemove(row) {
  armFid.value = ''
  void writeRows({ remove: row.fid })
}

function startEditCell(row, field) {
  if (saving.value || failed.value || draft.value) return
  editSnapshot = ledger.value
  editing.value = { fid: row.fid, field }
  draftText.value = String(row[field] ?? '')
  nextTick(() => document.querySelector('[data-test="flt-editor"]')?.focus())
}

function cancelEdit() {
  editing.value = { fid: '', field: '' }
  draftText.value = ''
}
</script>

<style scoped>
.flt {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-height: 0;
  height: 100%;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--bg-primary);
  color: var(--text-primary);
  font: 13px/1.6 var(--font-sans);
}

.flt-unsaved { white-space: pre-wrap; color: var(--text-primary); padding: 12px 18px; font: inherit; }
.flt-toolbar {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  padding: 10px 14px;
  border-bottom: 1px solid var(--border);
}

.flt-title {
  font-size: 14px;
}

.flt-sub {
  flex: 1;
  min-width: 200px;
  color: var(--text-muted);
  font-size: 12px;
}

.flt-notice {
  margin: 0;
  padding: 0 14px;
  font-size: 12px;
  color: var(--text-secondary);
}

.flt-notice.is-error {
  color: var(--warning);
}

.flt-empty {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin: 14px;
  padding: 12px;
  border: 1px dashed var(--border);
  border-radius: 8px;
  font-size: 12px;
  color: var(--text-secondary);
}

.flt-scroll {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 0 0 14px;
}

.flt-table {
  width: max(100%, 860px);
  border-collapse: collapse;
  table-layout: fixed;
}

.flt-col {
  width: 150px;
  text-align: left;
}

.flt-col-fid { width: 96px; }
.flt-col-content { width: auto; }
.flt-col-status { width: 120px; }
.flt-col-action { width: 132px; }

.flt-table thead th {
  position: sticky;
  top: 0;
  z-index: 1;
  padding: 8px 10px;
  border-bottom: 1px solid var(--border);
  background: var(--bg-secondary);
  color: var(--text-secondary);
  font-size: 12px;
  font-weight: 600;
}

/* fid 列在表体是钉住的（.flt-cell-fid，z-index 2），表头首格也一起钉左并压过它：
   不然纵向滚动时钉住的格子会从表头底下透出来，横向滚动时表头又跟不上首列。 */
.flt-table thead th:first-child {
  left: 0;
  z-index: 3;
}

.flt-cell {
  padding: 6px 10px;
  border-bottom: 1px solid var(--hairline-soft, var(--border));
  vertical-align: top;
  word-break: break-word;
}

.flt-cell-fid {
  position: sticky;
  left: 0;
  z-index: 2;
  background: var(--bg-primary);
  padding-left: 14px;
  box-shadow: inset -1px 0 0 var(--border);
  font-variant-numeric: tabular-nums;
}

.flt-fid {
  font-weight: 600;
}

.flt-cell-blank {
  color: var(--text-muted);
  font-size: 12px;
}

.flt-editor {
  width: 100%;
}

/* 格子里的按钮形态与人物表同源，见 KnowledgeTableControls.css */

.flt-row.is-draft .flt-cell {
  background: color-mix(in srgb, var(--accent) 6%, transparent);
}

.flt-status {
  width: 100%;
}

.flt-cell-action .ghost-btn,
.flt-cell-action .danger-btn,
.flt-cell-action .primary-btn {
  display: block;
  width: 100%;
  margin-top: 4px;
}

.flt-cell-action .ghost-btn:first-child,
.flt-cell-action .danger-btn:first-child,
.flt-cell-action .primary-btn:first-child {
  margin-top: 0;
}
</style>
