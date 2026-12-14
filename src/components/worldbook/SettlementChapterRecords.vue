<script setup>
import { computed, ref, shallowRef, watch } from 'vue'
import { tr } from '../../i18n/index.js'
import WorkbenchIcon from '../workbench/WorkbenchIcon.vue'
import { confirmedSettlementHeads } from '../../services/worldbook/settlementLedger.js'
import { knowledgeChannels, knowledgeBeliefs } from '../../services/worldbook/ledgerPerspective.js'

const props = defineProps({
  ledger: Object, chapterId: String, records: Array, entries: Array, busy: Boolean,
  capture: Function, save: Function
})
const mode = ref('')
const draft = ref({})
const error = ref('')
const heads = shallowRef([])
const entities = computed(() => props.entries.filter(row => row.kernelStatus === 'canon'))
const actors = computed(() => entities.value.filter(row => row.type === 'character'))
const names = computed(() => new Map(entities.value.map(row => [row.id, row.name])))
const factCount = computed(() => props.records.filter(record => record.current).length)
const eventCount = computed(() => props.records.reduce((sum, record) => sum + record.events.length, 0))
const label = fact => [fact.subject, fact.predicate, fact.object].join(' · ')
watch(() => props.ledger, () => start(''))

function start(next, fact, event) {
  error.value = ''
  mode.value = ''
  if (!next) return
  if (next === 'observation') {
    try {
      heads.value = confirmedSettlementHeads(props.ledger, props.chapterId)
    } catch (cause) { error.value = cause.message; return }
    if (!heads.value.length) { error.value = tr('请先确认一条本章或前文事实。'); return }
    if (!actors.value.length) { error.value = tr('需要本书的人物设定。'); return }
  }
  draft.value = {
    factId: fact?.id || '', actor: event?.objectId || '', what: event?.channel || event?.belief || '',
    storyAt: event?.storyAt ?? '', eventId: event?.id, storyClock: event?.storyClock,
    subject: '', predicate: '', object: ''
  }
  mode.value = next
}

async function commit(fact, message, selection = false) {
  error.value = ''
  try {
    const evidence = selection ? props.capture() : undefined
    if (await props.save({ fact, evidence }, message)) mode.value = ''
  } catch (cause) { error.value = cause.message }
}

function record() {
  const { subject, predicate, object, actor, what, storyAt, storyClock, factId, eventId } = draft.value
  if (mode.value === 'fact') return commit({ action: 'record-fact', subject, predicate, object }, '已确认章节事实。', true)
  const event = Object.hasOwn(knowledgeChannels, what) ? { kind: 'known', channel: what } : { kind: 'belief', belief: what }
  event.objectId = actor
  if (storyAt !== '') event.storyAt = storyAt
  if (storyClock) event.storyClock = storyClock
  return commit({ action: 'record-knowledge', id: factId, event, eventId }, '已保存人物见闻。', true)
}

function link(row, id, remove = false) {
  const previous = row.objectIds || []
  const objectIds = remove ? previous.filter(value => value !== id) : previous.concat(id)
  return commit({ action: 'link-object', id: row.id, objectIds }, '已更新关联设定。')
}

function reconfirm(row, event) {
  const fact = { action: 'reconfirm-knowledge', id: row.id, eventId: event.id }
  return props.save({ fact, evidence: event.evidence }, '已确认见闻依据。')
}
</script>

<template>
  <details class="chapter-records">
    <summary>
      {{ tr('章节事实与人物见闻') }}<WorkbenchIcon name="chevron-down" :size="16" />
      <small>{{ tr('已确认的事实') }} {{ factCount }} · {{ tr('见闻') }} {{ eventCount }}</small>
    </summary>
    <article v-for="{ fact: row, current, events } in records" :key="row.id">
      <strong>{{ label(row) }}</strong>
      <small v-if="row.status === 'retired'"> · {{ tr('已撤回') }}</small>
      <blockquote v-if="current">{{ row.quote }}</blockquote>
      <div v-if="current" class="links">
        <button v-for="id in row.objectIds" :key="id" type="button" :disabled="busy" :title="tr('取消关联')" @click="link(row, id, true)">
          {{ names.get(id) || id }}<WorkbenchIcon name="close" :size="13" />
        </button>
        <select v-if="entities.length > (row.objectIds?.length || 0)" :aria-label="tr('关联设定')" :disabled="busy"
          @change="link(row, $event.target.value); $event.target.value = ''">
          <option value="" disabled selected>{{ tr('关联设定') }}</option>
          <option v-for="entry in entities.filter(item => !row.objectIds?.includes(item.id))" :key="entry.id" :value="entry.id">{{ entry.name }}</option>
        </select>
      </div>
      <div v-for="event in events" :key="event.id" class="observation">
        <div class="links">
          <span>{{ names.get(event.objectId) || event.objectId }} · {{ tr(knowledgeChannels[event.channel] || knowledgeBeliefs[event.belief]) }}</span>
          <small><template v-if="event.storyAt != null">{{ tr('故事时点') }} {{ event.storyAt }}</template></small>
          <template v-if="row.status === 'confirmed' && (current || row.chapterId !== chapterId)">
            <button v-if="event.state === 'recheck'" type="button" :disabled="busy" @click="reconfirm(row, event)">{{ tr('确认沿用原句') }}</button>
            <button type="button" :disabled="busy" @click="start('observation', row, event)">{{ tr('更新见闻') }}</button>
            <button type="button" :disabled="busy" @click="commit({ action: 'remove-knowledge', id: row.id, eventId: event.id }, '已移除见闻。')">{{ tr('移除') }}</button>
          </template>
        </div>
        <small v-if="row.status === 'confirmed' && !current && row.chapterId === chapterId">{{ tr('请先复核上方的章节事实。') }}</small>
        <small v-else-if="event.state !== 'current' && row.status === 'confirmed'">{{ tr(event.state === 'recheck' ? '本章已修改，原句仍可定位。' : '原文已变化，请重新选取依据。') }}</small>
        <blockquote v-if="!current || event.quote !== row.quote || event.offset !== row.offset">{{ event.quote }}</blockquote>
      </div>
    </article>
    <div v-if="!mode" class="links">
      <button type="button" :disabled="busy" @click="start('fact')"><WorkbenchIcon name="plus" :size="15" />{{ tr('登记事实') }}</button>
      <button type="button" :disabled="busy" @click="start('observation')"><WorkbenchIcon name="plus" :size="15" />{{ tr('登记人物见闻') }}</button>
    </div>
    <form v-else @submit.prevent="record">
      <div v-if="mode === 'fact'" class="fields">
        <label>{{ tr('主体') }}<input v-model.trim="draft.subject" required :placeholder="tr('谁或什么')" /></label>
        <label>{{ tr('动作或关系') }}<input v-model.trim="draft.predicate" required /></label>
        <label>{{ tr('对象或结果') }}<input v-model.trim="draft.object" required /></label>
      </div>
      <template v-else>
        <label>{{ tr('相关事实') }}
          <select v-model="draft.factId" required :disabled="!!draft.eventId">
            <option value="" disabled>{{ tr('选择已确认的事实') }}</option>
            <option v-for="head in heads" :key="head.factVersionId" :value="head.factVersionId">{{ head.subjectLabel }} · {{ head.predicate }} · {{ head.object }}</option>
          </select>
        </label>
        <div class="fields">
          <label>{{ tr('人物') }}
            <select v-model="draft.actor" required>
              <option value="" disabled>{{ tr('选择人物') }}</option>
              <option v-for="actor in actors" :key="actor.id" :value="actor.id">{{ actor.name }}</option>
            </select>
          </label>
          <label>{{ tr('见闻或态度') }}
            <select v-model="draft.what" required>
              <option value="" disabled>{{ tr('选择变化') }}</option>
              <optgroup :label="tr('获知方式')"><option v-for="(text, key) in knowledgeChannels" :key="key" :value="key">{{ tr(text) }}</option></optgroup>
              <optgroup :label="tr('态度变化')"><option v-for="(text, key) in knowledgeBeliefs" :key="key" :value="key">{{ tr(text) }}</option></optgroup>
            </select>
          </label>
          <label>{{ tr('故事时点') }}<input v-model.number="draft.storyAt" type="number" step="1" :required="!!draft.storyClock" :placeholder="tr('可选，整数')" /></label>
        </div>
      </template>
      <div class="links">
        <small>{{ tr('请在上方原文里选中作为依据的句子。') }}</small>
        <button type="button" :disabled="busy" @click="start('')">{{ tr('取消') }}</button>
        <button type="submit" :disabled="busy">{{ tr('用选中原文确认') }}</button>
      </div>
    </form>
    <p v-if="error" role="alert">{{ error }}</p>
  </details>
</template>

<style scoped>
.chapter-records { font: 14px/1.6 var(--font-sans); color: var(--text-primary); }
summary { display: flex; align-items: center; gap: 8px; min-height: 44px; font-size: 13px; font-weight: 620; color: var(--text-secondary); cursor: pointer; list-style: none; }
summary:hover { color: var(--text-primary); }
details[open] summary { border-bottom: 1px solid var(--hairline-soft); }
details[open] summary svg { transform: rotate(180deg); }
details > :not(summary) { margin-block: 10px; }
summary small, .links small { flex: 1; text-align: end; font-weight: 400; }
small, label, blockquote { color: var(--text-secondary); }
article + article, form { border-top: 1px solid var(--hairline-soft); padding-top: 10px; }
article p, blockquote { margin: 4px 0; overflow-wrap: anywhere; }
.observation { margin-top: 4px; padding-left: 12px; border-left: 2px solid var(--hairline-soft); }
.fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 10px; }
label { display: grid; gap: 4px; min-width: 0; font-size: 13px; }
input, select, button { min-width: 0; min-height: 34px; border: 0; border-radius: var(--radius-control); padding: 5px 9px; font: inherit; color: var(--text-primary); background: var(--surface-workbench-input); }
input, select { box-sizing: border-box; width: 100%; }
option, optgroup { background: var(--surface-workbench-raised); color: var(--text-primary); }
button, select { cursor: pointer; }
button { display: inline-flex; align-items: center; gap: 4px; background: transparent; }
button:hover { background: var(--nav-hover); }
button[type="submit"] { color: var(--accent-text); background: var(--accent); }
.links { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.links select { width: auto; max-width: 230px; }
.links small { text-align: start; }
form { display: grid; gap: 10px; }
[role="alert"] { color: var(--text-secondary); }
</style>
