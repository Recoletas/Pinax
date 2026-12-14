<script setup>
import { computed, ref, watch } from 'vue'
import { useGameStore } from '../../stores/gameStore'
import { readWorldbookSnapshot, useWorldStore } from '../../stores/worldStore'
import { loadWritingBooksSnapshot, loadWritingChapter } from '../../services/writing/writingBooksRepository.js'
import { withLedgerDb } from '../../services/memory/ledger/ledgerDb'
import { readSettlementHeads, submitEvidencedCandidate } from '../../services/worldbook/chapterFactSettlement.js'
import { createWorldState, settleWorldTurn } from '@pinax/core/experience/worldStateContract'
import { proposeWorldTurn } from '../../services/experience/proposeWorldTurn.js'

const store = useGameStore(), worldStore = useWorldStore()
const books = ref([]), bookId = ref(''), chapterId = ref(''), draft = ref(null), busy = ref(false), notice = ref('')
const book = computed(() => books.value.find(row => row.id === bookId.value))
const session = computed(() => store.sessions.find(row => row.id === store.currentSessionId))
const recent = computed(() => store.structuredWorld?.events.at(-1))
watch(bookId, () => { chapterId.value = ''; draft.value = null })
watch(chapterId, () => { draft.value = null })
function refresh(event) { if (event.target.open) books.value = loadWritingBooksSnapshot() }
async function prepare() {
  const selected = book.value, chapter = loadWritingChapter(selected.id, chapterId.value)
  busy.value = true
  notice.value = ''
  draft.value = null
  try {
    const worldbook = readWorldbookSnapshot(selected.worldbookId)
    const source = String(chapter?.content || '').trim()
    if (!source) throw new Error('所选章节没有正文')
    const opening = source.split(/\n\s*\n/u).find(Boolean).slice(0, 800)
    const entries = (worldbook?.entries || []).filter(row => row.enabled !== false && row.name && opening.includes(row.name))
    const facts = (await readSettlementHeads(selected.id)).filter(row => row.subjectLabel && opening.includes(row.subjectLabel))
      .map(row => [row.subjectLabel, row.predicate, row.object])
    const material = JSON.stringify({ chapter: chapter.title, excerpt: opening, entries: entries.map(row => [row.name, row.content?.slice(0, 300)]), facts })
    const initial = createWorldState()
    const state = await settleWorldTurn(initial, 'opening', correction => proposeWorldTurn({ state: initial, narration: material, settings: store.apiSettings, correction }))
    if (selected.id === bookId.value && chapter.id === chapterId.value) draft.value = { state, opening, bookId: selected.id, worldbookId: selected.worldbookId, title: chapter.title }
  } catch (error) { notice.value = error.message }
  finally { busy.value = false }
}
async function start() {
  const data = draft.value
  busy.value = true
  try {
    if (store.currentSessionId && !store.commitCurrentSessionNow()) throw new Error('当前会话保存失败')
    if (data.worldbookId && !await worldStore.setActiveWorldbook(data.worldbookId)) throw new Error('本书设定库已移除')
    if (!data.worldbookId) await worldStore.setActiveWorldbook(null)
    const created = store.createSession({ title: data.title, worldbookId: data.worldbookId })
    store.sessions.find(row => row.id === created.id).sourceBookId = data.bookId
    store.structuredWorld = data.state
    store.messages.push({ id: crypto.randomUUID(), role: 'assistant', content: data.opening })
    store.rebuildChatHistory()
    store.isPlaying = true
    if (store.commitCurrentSessionNow() === false) throw new Error('会话保存失败')
    draft.value = null
    notice.value = '已打开新会话'
  } catch (error) { notice.value = error.message }
  finally { busy.value = false }
}
async function suggest() {
  busy.value = true
  const scope = { domain: 'book', bookId: session.value.sourceBookId }
  const title = session.value.title
  const event = recent.value, sourceId = store.currentSessionId + '/' + event.id
  try {
    await withLedgerDb(db => submitEvidencedCandidate(db, scope,
      { sourceKind: 'manual-assertion', sourceId, sourceRevision: 1, quote: event.summary },
      { subjectKey: sourceId, subjectLabel: title, predicate: '体验进展', object: event.summary, origin: 'author' }))
    notice.value = '已送至本书事实账本的候选列表'
  } catch (error) { notice.value = error.message }
  finally { busy.value = false }
}
</script>

<template>
  <details @toggle="refresh"><summary>从小说开始体验</summary>
    <select v-model="bookId" aria-label="作品" :disabled="busy"><option value="">选择作品</option><option v-for="row in books" :key="row.id" :value="row.id">{{ row.title }}</option></select>
    <select v-if="book" v-model="chapterId" aria-label="开场章节" :disabled="busy"><option value="">选择开场章节</option><option v-for="row in book.chapters" :key="row.id" :value="row.id">{{ row.title }}</option></select>
    <button v-if="chapterId" :disabled="busy || store.isLoading" @click="prepare">预览开场</button>
    <template v-if="draft"><p>{{ draft.opening }}</p><p>{{ draft.state.entities.map(row => row.name).join('、') }}</p><p>{{ draft.state.events[0].summary }}</p><button :disabled="busy || store.isLoading" @click="start">使用此开场</button></template>
    <button v-if="session?.sourceBookId && recent" :disabled="busy" @click="suggest">将最近进展提交为本书候选事实</button>
    <p v-if="notice" role="status">{{ notice }}</p>
  </details>
</template>
<style scoped>
details { padding-block: .7em; }
select, button { max-width: 100%; margin: .5em .25em 0 0; }
</style>
