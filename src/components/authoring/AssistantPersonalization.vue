<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { tr } from '../../i18n/index.js'
import { useSettingsPopup } from '../../composables/useSettingsPopup.js'
import { loadWritingBooksSnapshot, subscribeWritingBooks } from '../../services/writing/writingBooksRepository.js'
import { readStyleProfile } from '../../services/writing/authorStyleProfile.js'
import { readAuthorPreferences, saveBookPersonalization } from '../../services/writing/assistantPersonalization.js'
import WorkbenchIcon from '../workbench/WorkbenchIcon.vue'

const props = defineProps({ projectId: String, busy: Boolean })
const settings = useSettingsPopup()
const book = ref(null)
const preferences = ref([])
const focus = ref('')
const vocabulary = ref('')
const saving = ref(false)
const error = ref('')
const profile = computed(() => readStyleProfile(book.value))
let baseline
let unsubscribe
function refresh() {
  book.value = loadWritingBooksSnapshot().find(row => String(row.id) === props.projectId) || null
  preferences.value = readAuthorPreferences()
}
function open(event) {
  if (event.currentTarget.parentElement.open) return
  refresh()
  reset()
}
function reset() {
  baseline = { focus: book.value?.currentFocus || '', words: [...profile.value.forbiddenWords] }
  focus.value = baseline.focus
  vocabulary.value = baseline.words.join('、')
  error.value = ''
}
async function save() {
  const projectId = props.projectId
  saving.value = true
  try {
    const result = await saveBookPersonalization(projectId, {
      ...(focus.value.trim() !== baseline.focus ? { focus: focus.value, expectedFocus: baseline.focus } : {}),
      ...(vocabulary.value !== baseline.words.join('、') ? { words: vocabulary.value.split(/[、，,\n]/u), expectedWords: baseline.words } : {})
    })
    if (projectId !== props.projectId) return
    if (result.ok) { refresh(); reset() }
    else error.value = tr('设置已变化或保存失败。请重新打开后再编辑。')
  } finally { saving.value = false }
}
watch(() => props.projectId, () => { refresh(); reset() }, { immediate: true })
watch(() => props.busy, refresh)
onMounted(() => {
  unsubscribe = subscribeWritingBooks(refresh)
  window.addEventListener('storage', refresh)
  window.addEventListener('assistant-preferences-updated', refresh)
})
onUnmounted(() => {
  unsubscribe?.()
  window.removeEventListener('storage', refresh)
  window.removeEventListener('assistant-preferences-updated', refresh)
})
</script>

<template>
  <details v-if="book" class="assistant-personalization">
    <summary @click="open">
      <WorkbenchIcon name="chevron-down" :size="13" />
      {{ tr('创作偏好') }}
      <span v-if="preferences.length">{{ tr('{count} 条作者偏好', { count: preferences.length }) }}</span>
      <span v-if="book.currentFocus">{{ tr('已设最近重点') }}</span>
      <span v-if="profile.forbiddenWords.length">{{ tr('{count} 个禁用词', { count: profile.forbiddenWords.length }) }}</span>
    </summary>
    <form @submit.prevent="save">
      <label>{{ tr('最近创作重点') }}<textarea v-model="focus" rows="2" maxlength="800" /></label>
      <label>{{ tr('本书禁用词') }}<input v-model="vocabulary" :placeholder="tr('用顿号分隔')" /></label>
      <p v-if="error" role="alert">{{ error }}</p>
      <ul v-if="preferences.length"><li v-for="row in preferences" :key="row.id">{{ row.content }}</li></ul>
      <footer>
        <button type="button" @click="settings.open('memory')">{{ tr('管理作者偏好') }}</button>
        <button type="submit" :disabled="saving || (focus === baseline?.focus && vocabulary === baseline?.words.join('、'))">{{ tr('保存') }}</button>
      </footer>
    </form>
  </details>
</template>

<style scoped>
.assistant-personalization { padding: 0 14px; color: var(--text-secondary); font-size: 12px; border-bottom: 1px solid var(--border); }
.assistant-personalization summary { display: flex; align-items: center; gap: 6px 10px; flex-wrap: wrap; min-height: 32px; cursor: pointer; list-style: none; }
.assistant-personalization summary:focus-visible, button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.assistant-personalization summary span::before { content: '·'; margin-right: 7px; }
.assistant-personalization:not([open]) summary svg { transform: rotate(-90deg); }
summary, form { max-width: 46rem; margin-inline: auto; }
form, label { display: grid; gap: 5px; }
form { padding: 4px 0 10px; gap: 10px; }
input, textarea, button { font: inherit; color: var(--text-primary); background: var(--bg-primary); border: 1px solid var(--border); border-radius: var(--radius-control, 4px); padding: 5px 7px; }
textarea { resize: vertical; }
ul { margin: 0; padding-inline-start: 16px; overflow-wrap: anywhere; }
footer { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 5px; }
button:not(:disabled) { cursor: pointer; }
button:disabled { opacity: .5; }
</style>
