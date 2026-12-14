<script setup>
import { ref, watch } from 'vue'
import { tr } from '../../i18n/index.js'
const props = defineProps({ bookId: String, chapterId: String })
const emit = defineEmits(['spot-fix'])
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
      <template v-if="Array.isArray(report.findings)">
        <p v-if="report.discardedFindings" class="review-note">{{ tr('已略过 {count} 条无法核对原文的意见', { count: report.discardedFindings }) }}</p>
        <p v-if="!report.findings.length" class="review-note">{{ tr('本次未提交需要核对的意见') }}</p>
        <ol v-else class="review-findings">
          <li v-for="(finding, index) in report.findings" :key="index">
            <strong>{{ finding.category }}</strong><small v-if="finding.judgement === 'uncertain'">{{ tr('无法判断') }}</small>
            <p>{{ finding.message }}</p>
            <blockquote v-for="(source, sourceIndex) in finding.sourceRefs" :key="sourceIndex">
              <small>{{ tr('第 {line} 行', { line: source.line }) }}</small>
              <p>{{ source.quote }}</p>
              <button v-if="!report.stale" type="button" @click="emit('spot-fix', { chapterId, fileHash: report.contentHash, offset: source.offset, quote: source.quote, reason: finding.message })">{{ tr('定点修复') }}</button>
            </blockquote>
          </li>
        </ol>
      </template>
      <template v-else>
        <p class="review-note">{{ tr('报告未逐条核对原文') }}</p>
        <p>{{ report.text }}</p>
      </template>
    </details>
  </section>
</template>
<style scoped>
.chapter-reports { padding: 12px; border-top: 1px solid var(--hairline-soft); font-size: 13px; }
summary { padding-block: 6px; color: var(--text-secondary); cursor: pointer; }
p { white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.65; }
.review-note, small { color: var(--text-secondary); }
.review-findings { margin-block: 8px; padding-inline-start: 20px; }
.review-findings li + li { margin-block-start: 12px; }
.review-findings li > small { margin-inline-start: 8px; }
.review-findings p { margin-block: 4px; }
blockquote { margin: 6px 0 0; padding-inline-start: 8px; border-inline-start: 1px solid var(--hairline-soft); }
</style>
