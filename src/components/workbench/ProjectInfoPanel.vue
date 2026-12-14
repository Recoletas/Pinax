<template>
  <div class="project-info__overlay" @click.self="panel.close()">
    <section class="project-info" role="dialog" aria-modal="true" aria-labelledby="project-info-title" @keydown.esc.stop.prevent="panel.close()">
      <header class="project-info__head">
        <h2 id="project-info-title">{{ tr('项目资料') }}</h2>
        <button class="project-info__close" type="button" :aria-label="tr('关闭')" @click="panel.close()">×</button>
      </header>

      <div class="project-info__body">
        <label class="project-info__field">
          <span>{{ tr('书名') }}</span>
          <input ref="titleInput" v-model.trim="form.title" maxlength="120" type="text" :placeholder="tr('输入书名')" data-test="project-info-title">
        </label>

        <label class="project-info__field">
          <span>{{ tr('简介（可选）') }}</span>
          <textarea v-model.trim="form.description" rows="2" :placeholder="tr('一句话述说这本书想写什么')"></textarea>
        </label>

        <label class="project-info__field">
          <span>{{ tr('作者长期意图') }}</span>
          <textarea v-model.trim="form.authorIntent" :maxlength="WRITING_DIRECTION_LIMIT" rows="3" data-test="project-author-intent"></textarea>
        </label>
        <label class="project-info__field">
          <span>{{ tr('当前创作重点') }}</span>
          <textarea v-model.trim="form.currentFocus" :maxlength="WRITING_DIRECTION_LIMIT" rows="3" data-test="project-current-focus"></textarea>
        </label>
        <details class="project-info__style">
          <summary>{{ tr('作者文风') }}</summary>
          <button type="button" @click="form.styleProfile = draftStyleProfile({ ...current, styleProfile: form.styleProfile })">{{ tr('从前三章生成候选') }}</button>
          <label v-for="(label, key) in STYLE_FIELDS" :key="key" class="project-info__field">
            <span>{{ tr(label) }}</span><input v-model.trim="form.styleProfile[key]" maxlength="400">
            <input :value="form.styleProfile.examples[key]?.quote || ''" :aria-label="tr('原文例句')" :placeholder="tr('粘贴本书例句')" @change="setStyleExample(key, $event.target.value)">
          </label>
          <label class="project-info__field"><span>{{ tr('禁用词') }}</span><input :value="form.styleProfile.forbiddenWords.join('、')" @change="form.styleProfile.forbiddenWords = $event.target.value.split(/[、，,\s]+/u).filter(Boolean)"></label>
        </details>
        <p v-if="error" class="project-info__error" role="alert">{{ error }}</p>
      </div>

      <footer class="project-info__foot">
        <button type="button" class="project-info__secondary" @click="panel.close()">{{ tr('取消') }}</button>
        <button type="button" class="project-info__primary" data-test="project-info-confirm" :disabled="busy || !form.title" @click="confirm">
          {{ busy ? tr('正在保存…') : tr('保存') }}
        </button>
      </footer>
    </section>
  </div>
</template>

<script setup>
import { STYLE_FIELDS, draftStyleProfile, readStyleProfile } from '../../services/writing/authorStyleProfile.js'
import { getChapterMarkdown } from '../../services/writing/writingDocumentSchema.js'
import { tr } from '../../i18n/index.js'
import { ref, onMounted } from 'vue'
import { useProjectInfoPanel } from '../../composables/useProjectInfoPanel.js'
import { updateWritingBookDetails } from '../../services/writing/writingBooksRepository.js'
import { normalizeWritingDirection, WRITING_DIRECTION_LIMIT } from '../../services/writing/projectWritingContext.js'

const panel = useProjectInfoPanel()
const current = panel.book.value
const titleInput = ref(null)
const busy = ref(false)
const error = ref('')

function fields(book) {
  return {
    title: book.title, description: book.description ?? '',
    ...normalizeWritingDirection(book), styleProfile: readStyleProfile(book)
  }
}

const baseline = fields(current)
const form = ref(fields(current))
onMounted(() => titleInput.value.focus())

function setStyleExample(key, quote) {
  const matches = []
  for (const chapter of current.chapters || []) {
    const body = getChapterMarkdown(chapter)
    const offset = body.indexOf(quote)
    if (quote && offset >= 0 && offset === body.lastIndexOf(quote)) matches.push({ chapterId: chapter.id, offset, quote })
    else if (quote && offset >= 0) matches.push(null)
  }
  form.value.styleProfile.examples[key] = matches.length === 1 && matches[0] ? matches[0] : { quote }
  error.value = quote && !form.value.styleProfile.examples[key]?.chapterId ? tr('例句需要在本书中唯一定位。') : ''
}

async function confirm() {
  if (busy.value || !form.value.title) return
  const changes = Object.fromEntries(Object.entries(fields(form.value))
    .filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(baseline[key])))
  if (!Object.keys(changes).length) return panel.close()
  busy.value = true
  try {
    const updated = await updateWritingBookDetails(current, changes)
    if (!updated.ok) {
      error.value = ['CONFLICT', 'mutator-rejected'].includes(updated.reason)
        ? tr('项目资料已变更，请重新打开后再保存。')
        : updated.message || tr('项目资料未能保存。')
    } else if (panel.book.value === current) panel.close()
  } catch (cause) {
    error.value = cause.message
  } finally {
    busy.value = false
  }
}
</script>

<style scoped>
.project-info__overlay {
  position: fixed;
  inset: 0;
  z-index: 130;
  display: grid;
  place-items: center;
  padding: 24px;
  background: color-mix(in srgb, var(--archive-ink) 46%, transparent);
}

.project-info {
  width: min(560px, 100%);
  max-height: min(720px, calc(var(--app-viewport-height, 100vh) - 48px));
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface-panel, var(--surface-raised));
  color: var(--text-primary);
  box-shadow: 0 24px 70px color-mix(in srgb, var(--archive-ink) 24%, transparent);
}

.project-info__head,
.project-info__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 16px 20px;
}
.project-info__head { border-bottom: 1px solid var(--border); }
.project-info__head h2 { margin: 2px 0 0; font: 700 19px/1.3 var(--font-sans); }
.project-info__close { width: 40px; height: 40px; border: 0; background: transparent; color: var(--text-secondary); font-size: 22px; cursor: pointer; }

.project-info__body { min-height: 0; overflow: auto; padding: 18px 20px; display: grid; gap: 14px; }
.project-info__style > * + * { margin-top: 10px; }
.project-info__style summary { cursor: pointer; color: var(--text-primary); }
.project-info__field { display: grid; gap: 5px; color: var(--text-secondary); font-size: 12px; font-weight: 600; }
.project-info__field input,
.project-info__field textarea {
  box-sizing: border-box; min-height: 38px; border: 1px solid var(--border); border-radius: 8px;
  padding: 7px 11px; background: var(--bg-primary); color: var(--text-primary); font: inherit;
}
.project-info__field textarea { resize: vertical; }
.project-info__error { margin: 0; font-size: 12px; line-height: 1.55; }
.project-info__error { color: var(--danger); }

.project-info__foot { border-top: 1px solid var(--border); }
.project-info__primary,
.project-info__secondary { min-height: 40px; padding: 0 16px; border-radius: 8px; font: inherit; cursor: pointer; }
.project-info__secondary { border: 1px solid var(--border); background: transparent; color: var(--text-primary); }
.project-info__primary { border: 1px solid var(--accent); background: var(--accent); color: #fff; }
.project-info__primary:disabled { opacity: 0.45; cursor: default; }

@media (max-width: 640px) {
  .project-info__overlay { align-items: end; padding: 0; }
  .project-info { max-height: calc(var(--app-viewport-height, 100vh) - 36px); border-radius: 10px 10px 0 0; }
}
</style>
