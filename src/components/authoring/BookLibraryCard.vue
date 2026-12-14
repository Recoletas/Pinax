<template>
  <component :is="book.projectKey ? 'button' : RouterLink" class="book-card"
    v-bind="book.projectKey ? { type: 'button', title: book.directory } : { to: workspaceTo || { name: 'authoring', query: { bookId: book.id } } }"
    :aria-label="tr('打开《{value0}》', { value0: book.title || '未命名书稿' })">
    <div class="book-card__cover" aria-hidden="true">
      <strong>{{ book.title || tr('未命名书稿') }}</strong>
    </div>
    <div class="book-card__details">
      <h3 :title="book.title">{{ book.title || tr('未命名书稿') }}</h3>
      <p v-if="book.projectKey" class="book-card__location"><bdi dir="ltr">{{ locationLabel }}</bdi></p>
      <p v-else>{{ tr('{value} 章', { value: book.chapters?.length || 0 }) }}<span aria-hidden="true">·</span>{{ tr('{value} 字', { value: wordCount.toLocaleString(uiLocale) }) }}</p>
      <span v-if="modifiedLabel" class="book-card__date">{{ modifiedLabel }}</span>
    </div>
    <span class="book-card__open" aria-hidden="true">{{ tr('打开书稿 ↗') }}</span>
  </component>
</template>

<script setup>
import { tr, uiLocale } from '../../i18n/index.js'
import { countWritingText } from '../../../shared/writingTextMetrics.js'
import { getChapterMarkdown } from '../../services/writing/writingDocumentSchema.js'
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
const props = defineProps({ book: { type: Object, required: true }, workspaceTo: { type: Object, default: null } })
const locationLabel = computed(() => props.book.directory.split(/[\\/]/u).filter(Boolean).slice(-2).join(' / '))
const wordCount = computed(() => (props.book.chapters || []).reduce((sum, chapter) => {
  const count = props.book.storage === 'data-kernel' && Number.isFinite(chapter.wordCount)
    ? chapter.wordCount : countWritingText(getChapterMarkdown(chapter), props.book.manuscriptLanguage)
  return sum + (Number.isFinite(count) ? Math.max(0, count) : 0)
}, 0))
const modifiedLabel = computed(() => {
  if (props.book.projectKey) return tr('{value0} 打开', { value0: new Date(props.book.lastUsedAt).toLocaleDateString(uiLocale.value) })
  const date = new Date(props.book.updatedAt || props.book.createdAt)
  return Number.isNaN(date.getTime()) ? '' : tr('{value0} 修改', { value0: date.toLocaleDateString(uiLocale.value) })
})
</script>

<style scoped>
.book-card { display: block; min-width: 0; color: var(--archive-ink); text-decoration: none; }
button.book-card { width: 100%; padding: 0; border: 0; background: transparent; text-align: start; cursor: pointer; }
button.book-card .book-card__cover { padding-right: 34px; }
.book-card__location { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; direction: rtl; text-align: left; }
.book-card__cover { aspect-ratio: 2 / 3; padding: 22px; display: flex; flex-direction: column; background: url('/pinax-cover-fold.png') center / cover; border-radius: 3px 6px 6px 3px; color: #f6f3ea; box-shadow: 0 3px 8px #10223720; }
.book-card__cover strong { flex-shrink: 0; margin: 0; font: 600 25px/1.35 var(--font-serif); overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.book-card__details { font-family: var(--font-sans); }
.book-card__details h3 { margin: 14px 0 6px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 500 16px/1.5 var(--font-sans); }
.book-card__details p { margin: 0 0 8px; font: 400 13px/1.5 var(--font-sans); color: var(--archive-ink-soft); }
.book-card__details p span { padding: 0 6px; }
.book-card__date { font: 400 12px/1.5 var(--font-sans); color: var(--archive-ink-soft); }
.book-card__open { display: block; margin-top: 14px; color: var(--archive-olive); font-size: 15px; }
.book-card:hover .book-card__cover { box-shadow: 0 6px 18px #10223735; }
.book-card:focus-visible { outline: 2px solid var(--archive-olive); outline-offset: 6px; border-radius: 4px; }
@media (max-width: 520px) {
  .book-card__cover { padding: 16px; }
  .book-card__cover strong { font-size: 22px; }
}
</style>
