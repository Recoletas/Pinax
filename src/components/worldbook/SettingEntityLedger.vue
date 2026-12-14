<script setup>
import { computed, ref, shallowRef, watch } from 'vue'
import { entityLedger, knowledgeChannels as channels, knowledgeBeliefs as attitudes } from '../../services/worldbook/ledgerPerspective.js'
import WorldFactPassages from '../authoring/WorldFactPassages.vue'
import { tr } from '../../i18n'
import { worldbookEntityKey } from '../../services/project/knowledgeReadModel/identity'
import { worldClaimLabel } from '../../services/memory/ledger/worldClaimLabel'

const props = defineProps({ book: Object, worldbook: Object, busy: Boolean, entry: Object, scene: Object, chapterId: String })
const emit = defineEmits(['entry', 'locate'])
const sourceId = ref('')
const view = ref('facts')
const scope = computed(() => ({ domain: 'book', bookId: props.book.id }))
const entities = computed(() => new Map(props.worldbook.entries.map(entry => [worldbookEntityKey(props.worldbook.id, entry.id), entry])))
function relatedEntries(fact) {
  const refs = [fact.subjectKey, fact.objectRef, ...(fact.eventContext?.placeRefs || []), ...(fact.eventContext?.participants || []).map(person => person.entityRef)]
  return [...new Set(refs)].filter(ref => ref !== key.value && entities.value.has(ref)).map(ref => entities.value.get(ref))
}
function locate(target) {
  emit('locate', { chapterId: target.id, nodeId: target.nodeId, start: target.start, end: target.end, term: target.matchText })
}
const opened = ref(true)
const sceneTime = ref(true)
const limit = ref(12)
const result = shallowRef(null)
const error = ref('')
const dated = computed(() => Number.isSafeInteger(props.scene?.storyAt))
const key = computed(() => worldbookEntityKey(props.worldbook.id, props.entry.id))

const chapterTitle = source => props.book.chapters.find(row => row.id === source.chapterId)?.title || source.chapterId
function locateSource(source) {
  emit('locate', { chapterId: source.chapterId, contentHash: source.sourceRevision, start: source.offset, end: source.offset + source.quote.length, term: source.quote })
}
watch([opened, () => props.entry, () => props.book, () => props.scene, sceneTime, () => props.chapterId],
  ([show, entry, book, scene, atScene, chapterId], _, cleanup) => {
    sourceId.value = ''; result.value = null; error.value = ''; limit.value = 12
    if (!show) return
    const onError = cause => {
      error.value = cause.message || tr('暂时无法读取本书的记录。')
      result.value = null
    }
    try {
      cleanup(entityLedger()({
        book, entry, worldbook: props.worldbook,
        // 关闭时点筛选只取消截止日期，人物经历仍按本场历法排序。
        storyAt: atScene && dated.value ? scene.storyAt : null, storyClock: scene?.storyClock ?? null,
        chapterId: atScene ? chapterId : undefined
      }, value => { result.value = value; error.value = '' }, onError))
    } catch (cause) { onError(cause) }
  }, { immediate: true })
</script>

<template>
  <details class="entity-ledger" :open="opened" @toggle.self="opened = $event.currentTarget.open">
    <summary>{{ tr('本书世界模型') }}</summary>
    <label v-if="dated"><input v-model="sceneTime" type="checkbox" /> {{ tr('按本章末段的故事时点') }} · {{ scene.time || scene.storyClock?.eraId }} {{ scene.storyAt }}</label>
    <label v-else-if="chapterId && result?.supportsChapterScope"><input v-model="sceneTime" type="checkbox" /> {{ tr('只看截至本章的记录') }}</label>
    <p v-if="error" role="alert">{{ error }}</p>
    <p v-else-if="!result" role="status">{{ tr('加载中…') }}</p>
    <template v-else>
      <nav v-if="result.knowledge" class="ledger-views" :aria-label="tr('记录类型')">
        <button type="button" :aria-pressed="view === 'facts'" @click="view = 'facts'">{{ tr('相关事实') }} <small>{{ result.facts.items.length }}</small></button>
        <button type="button" :aria-pressed="view === 'knowledge'" @click="view = 'knowledge'">{{ tr('人物见闻') }} <small>{{ result.knowledge.items.length }}</small></button>
      </nav>
      <template v-if="view === 'facts' || !result.knowledge">
      <ul v-if="result.facts.items.length"><li v-for="row in result.facts.items.slice(0, limit)" :key="row.id">
        <template v-if="row.polarity !== 'negative' && !row.literalValue && (row.subjectKey === key || row.objectRef === key)">
          <span class="fact-label">{{ row.predicate }}</span>
          <button v-if="relatedEntries(row).length === 1" type="button" class="fact-value" :disabled="busy" @click="emit('entry', relatedEntries(row)[0])">{{ row.subjectKey === key ? row.object : row.subjectLabel }} <span aria-hidden="true">›</span></button>
          <strong v-else>{{ row.subjectKey === key ? row.object : row.subjectLabel }}</strong>
        </template>
        <span v-else>{{ worldClaimLabel(row) }}</span>
        <small v-if="row.objectRef === key && row.subjectKey !== key && row.object !== (entry.name || key) && row.polarity !== 'negative' && !row.literalValue">{{ row.object }}</small>
        <small v-for="person in row.eventContext?.participants.filter(person => person.entityRef === key)" :key="person.role">{{ person.role }}</small>
        <div class="entity-actions">
          <button v-for="other in (relatedEntries(row).length === 1 && row.polarity !== 'negative' && !row.literalValue && (row.subjectKey === key || row.objectRef === key) ? [] : relatedEntries(row))" :key="other.id" type="button" :disabled="busy" @click="emit('entry', other)">{{ other.name || other.id }}</button>
          <button type="button" :aria-expanded="sourceId === row.id" @click="sourceId = sourceId === row.id ? '' : row.id">{{ tr(sourceId === row.id ? '收起出处' : '查看出处') }}</button>
        </div>
        <template v-if="sourceId === row.id">
          <blockquote v-for="source in (row.evidenceIds || []).map(id => result.sources.get(id)).filter(Boolean)" :key="source.id">
            <button v-if="source.chapterId" type="button" :disabled="busy" @click="locateSource(source)">{{ chapterTitle(source) }} ›</button>
            <strong v-else>{{ entities.get(source.sourceId)?.name }}</strong>
            <p>{{ source.quote }}</p>
          </blockquote>
        </template>
        <WorldFactPassages v-if="sourceId === row.id && !(row.evidenceIds || []).every(id => result.sources.has(id))" :book="book" :worldbook-id="worldbook.id" :scope="scope" :fact-version-id="row.factVersionId" :disabled="busy" @locate="locate" />
      </li></ul>
      <p v-else>{{ tr('此视图没有查到相关正式事实。') }}</p>
      <p v-if="result.facts.unknownTimeCount">{{ tr('部分相关事实的日期尚无法判定。') }}</p>
      </template>
      <template v-else>
        <p v-if="result.knowledge.status === 'unknown'">{{ tr('当前记录不足以完整判断人物所知。') }}</p>
        <ul v-else-if="result.knowledge.items.length"><li v-for="row in result.knowledge.items.slice(0, limit)" :key="row.id">
          {{ worldClaimLabel(row) }} <small>{{ tr(channels[row.channel] || '渠道未登记') }}{{ row.speaker ? ' · ' + row.speaker.label : '' }}<template v-if="row.knownAt != null"> · {{ tr('故事时点') }} {{ row.knownAt }}</template> · {{ tr(attitudes[row.belief] || '未表态') }}</small>
          <div v-if="row.source" class="entity-actions">
            <button type="button" :disabled="busy" :title="row.source.quote" @click="locateSource(row.source)">{{ chapterTitle(row.source) }} ›</button>
            <button v-if="row.attitudeSource" type="button" :disabled="busy" :title="row.attitudeSource.quote" @click="locateSource(row.attitudeSource)">{{ tr('态度变化') }} ›</button>
          </div>
        </li></ul>
        <p v-else>{{ tr('此时没有已记录的获知。') }}</p>
        <p v-if="result.knowledge.dateUnknown || result.knowledge.incomparable">{{ tr('有些经历日期未定或历法无法比较。') }}</p>
      </template>
      <p v-if="(view === 'knowledge' && result.knowledge ? result.knowledge : result.facts).recheck">{{ tr('部分原句已变化，请到章回结算复核。') }}</p>
      <button v-if="(view === 'knowledge' ? result.knowledge?.items.length : result.facts.items.length) > limit" type="button" @click="limit += 12">{{ tr('显示更多') }}</button>
    </template>
  </details>
</template>

<style scoped>
.entity-ledger { padding-block: 16px; border-block: 1px solid var(--hairline-soft); }
.entity-actions { display: flex; flex-wrap: wrap; gap: .4rem; margin-block: .25rem; }
summary { cursor: pointer; font-weight: 600; }
label, p, small { color: var(--text-secondary); }
label, small { display: block; margin-block-start: 4px; }
h4 { margin-block: 12px 4px; font-size: 13px; }
blockquote { margin: .5rem 0; padding-inline-start: .65rem; border-inline-start: 2px solid var(--hairline-soft); }
blockquote p { margin: .25rem 0; white-space: pre-wrap; }
ul { margin-block: 4px; padding-inline-start: 18px; }
li { margin-block: 5px; overflow-wrap: anywhere; }
button { font: inherit; color: var(--text-primary); background: transparent; border: 1px solid var(--hairline-soft); border-radius: 4px; cursor: pointer; }
.entity-ledger { font: 13px/1.65 var(--font-interface); }
.entity-ledger > summary { padding-block: 4px; font-size: 14px; color: var(--text-primary); }
.ledger-views { display: flex; gap: 16px; margin-block-start: 12px; border-bottom: 1px solid var(--hairline-soft); }
.ledger-views button { display: flex; gap: 6px; align-items: baseline; padding: 5px 1px; border: 0; border-bottom: 2px solid transparent; border-radius: 0; color: var(--text-secondary); }
.ledger-views button[aria-pressed=true] { border-bottom-color: var(--accent); color: var(--text-primary); }
.ledger-views small { font-size: 11px; }
ul { padding: 0; list-style: none; }
li { position: relative; margin: 0; padding: 10px 0; border-bottom: 1px solid var(--hairline-soft); }
.fact-label { display: block; font-size: 12px; color: var(--text-secondary); }
.fact-value, li strong { font-weight: 550; }
.fact-value, .entity-actions button { border: 0; padding: 0; background: transparent; text-align: start; }
.fact-value:hover, .entity-actions button:hover { text-decoration: underline; }
.entity-actions { margin: 2px 0 0; }
.entity-actions button { color: var(--text-muted); font-size: 12px; }
</style>
