<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useGameStore } from '../../stores/gameStore'
import { getItem, setItem } from '../../composables/useStorage'
import { generateImage } from '../../services/media/imageProviderService.js'
import { resolveSelectedImageProviderConfig } from '../../services/media/imageProviderConfigStore.js'
import { getMediaAssetDataUrl, saveMediaAsset } from '../../services/media/mediaAssetStore.js'

const store = useGameStore()
const kinds = { character: '角色', item: '物品', scene: '场景' }
const enabled = ref([])
const subject = ref('')
const picture = ref('')
const error = ref('')
const busy = ref(false)
const choices = computed(() => (store.structuredWorld?.entities || []).filter(entity =>
  !entity.disposition && enabled.value.includes(entity.kind === 'place' ? 'scene' : entity.kind)))
const prompt = computed(() => {
  const world = store.structuredWorld
  const target = choices.value.find(entity => entity.id === subject.value)
  if (!target) return ''
  const names = new Map(world.entities.map(entity => [entity.id, entity.name]))
  const relations = world.edges.filter(edge => !edge.validUntilTurn && (edge.fromId === target.id || edge.toId === target.id))
    .map(edge => [names.get(edge.fromId), edge.kind, names.get(edge.toId)].join(' ')).sort()
  return [target.name, ...relations, '以当前有效关系描绘主体与物品，画面中不添加文字。'].join('\n')
})
watch(() => store.currentSessionId, id => {
  enabled.value = (id && getItem('experience-art:' + id)) || []
}, { immediate: true })
watch(choices, rows => {
  if (!rows.some(row => row.id === subject.value)) subject.value = rows[0]?.id || ''
}, { immediate: true })
function toggle(kind) {
  enabled.value = enabled.value.includes(kind) ? enabled.value.filter(value => value !== kind) : [...enabled.value, kind]
  setItem('experience-art:' + store.currentSessionId, enabled.value)
}
let request
onBeforeUnmount(() => request?.abort())
watch([prompt, () => store.currentSessionId], () => {
  request?.abort()
  picture.value = ''
  error.value = ''
}, { flush: 'sync' })
async function illustrate() {
  const controller = request = new AbortController()
  const { signal } = controller
  const session = store.currentSessionId
  const text = prompt.value
  busy.value = true
  error.value = ''
  try {
    const config = resolveSelectedImageProviderConfig()
    if (!config) throw new Error('请先在设置中选择图片模型')
    const bytes = new TextEncoder().encode(JSON.stringify([session, config.id, config.defaultModel, text]))
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
    const id = 'scene-art-' + Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('')
    let url = await getMediaAssetDataUrl(id)
    signal.throwIfAborted()
    if (!url) {
      url = await generateImage(config, { prompt: text, signal })
      await saveMediaAsset({ id, projectId: session, promptSnapshot: text, model: config.defaultModel, provider: config.type }, { binary: url, signal })
    }
    signal.throwIfAborted()
    picture.value = url
  } catch (cause) {
    if (!signal.aborted) error.value = cause.message
  } finally { if (request === controller) busy.value = false }
}
</script>

<template>
  <details v-if="store.currentSessionId" class="scene-rail__section">
    <summary>体验配图</summary>
    <label v-for="(label, kind) in kinds" :key="kind"><input type="checkbox" :checked="enabled.includes(kind)" @change="toggle(kind)">{{ label }}</label>
    <template v-if="choices.length">
      <select v-model="subject" aria-label="配图对象"><option v-for="row in choices" :key="row.id" :value="row.id">{{ row.name }}</option></select>
      <button type="button" :disabled="busy" @click="illustrate">{{ busy ? '生成中' : '查看或生成配图' }}</button>
    </template>
    <p v-else-if="enabled.length">当前会话尚无这类对象。</p>
    <img v-if="picture" :src="picture" :alt="choices.find(row => row.id === subject)?.name">
    <p v-if="error" role="alert">{{ error }}</p>
  </details>
</template>

<style scoped>
label, select, button { margin: .5em .4em .25em 0; }
img { display: block; max-width: 100%; margin-top: .6em; }
</style>
