<script setup>
import { ref, watch } from 'vue'
import { tr } from '../../i18n/index.js'
const props = defineProps({ bookId: String, chapterId: String })
const reports = ref([])
const error = ref('')
watch(() => [props.bookId, props.chapterId], async ([bookId, chapterId], _, onCleanup) => {
  let active = true
  onCleanup(() => { active = false })
  reports.value = []
  error.value = ''
  if (!bookId || !chapterId) return
  try {
    const items = await globalThis.pinaxDesktop.chapterReview('list', { bookId, chapterId })
    if (active) reports.value = items.filter(item => !item.question)
  } catch (cause) { if (active) error.value = cause.message }
}, { immediate: true })
</script>
<template>
  <section v-if="reports.length || error" class="chapter-reports">
    <strong>{{ tr('本章核对记录') }}</strong>
    <p v-if="error" role="alert">{{ error }}</p>
    <details v-for="report in reports" :key="report.id">
      <summary>{{ report.runtime }} · {{ new Date(report.createdAt).toLocaleString() }} {{ report.stale ? tr('原稿已更新') : '' }}</summary>
      <p>{{ report.text }}</p>
    </details>
  </section>
</template>
<style scoped>
.chapter-reports { padding: 12px; border-top: 1px solid var(--hairline-soft); font-size: 13px; }
summary { padding-block: 6px; color: var(--text-secondary); cursor: pointer; }
p { white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.65; }
</style>
