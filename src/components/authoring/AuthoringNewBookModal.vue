<script setup>
import { ref, watch } from 'vue'
import { tr, uiLocale } from '../../i18n/index.js'
import { useTransientLayer } from '../../composables/useTransientLayer.js'
import { useWorldStore } from '../../stores/worldStore'
import { createWritingBookRecord } from '../../services/writing/writingBooksRepository.js'

const showNewBookModal = defineModel({ type: Boolean, required: true })
const withAssistant = defineModel('withAssistant', { type: Boolean, required: true })
const emit = defineEmits(['created'])
const worldStore = useWorldStore()
const newBookWorldbookId = ref('')
const newBookTitle = ref('')
const newBookLanguage = ref('')
const newBookDesc = ref('')
const newBookInput = ref(null)
watch(showNewBookModal, open => {
  if (!open) return
  newBookTitle.value = ''
  newBookLanguage.value = uiLocale.value
  newBookDesc.value = ''
  newBookWorldbookId.value = ''
  void worldStore.loadWorldbooksIndex()
}, { immediate: true })
useTransientLayer({
  id: 'authoring-new-book', isOpen: showNewBookModal, exclusive: false,
  initialFocus: () => newBookInput.value,
  onClose: () => { showNewBookModal.value = false }
})

function confirmCreateBook() {
  if (!newBookTitle.value.trim() && !withAssistant.value) return
  const createdAt = new Date().toISOString()
  const newBook = createWritingBookRecord({
    title: newBookTitle.value.trim() || tr('未命名作品'),
    description: newBookDesc.value.trim(),
    manuscriptLanguage: newBookLanguage.value,
    worldbookId: String(newBookWorldbookId.value || '')
  })
  newBook.chapters = [{
    id: `${Date.now()}-chapter-1`,
    title: newBookLanguage.value === 'en' ? 'Chapter 1' : '第一章',
    content: '',
    contentFormat: 'md',
    outlineItems: [],
    wordCount: 0,
    createdAt,
    updatedAt: createdAt
  }]
  emit('created', newBook)
}
</script>

<template>
  <Transition name="modal-fade">
    <div v-if="showNewBookModal" class="modal-overlay" @click.self="showNewBookModal = false">
      <Transition name="modal-scale" appear>
        <form class="modal" role="dialog" aria-modal="true" aria-labelledby="new-book-title" @submit.prevent="confirmCreateBook">
          <div class="modal-header">
            <h3 id="new-book-title">{{ tr('新建书稿') }}</h3>
            <button class="modal-close" type="button" :aria-label="tr(&quot;关闭新建书稿&quot;)" @click="showNewBookModal = false">
              <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor">
                <path d="M1 1l10 10M11 1L1 11" stroke="currentColor" stroke-width="1.5"/>
              </svg>
            </button>
          </div>
          <div class="modal-body">
            <label class="input-label">{{ tr('书名') }}</label>
            <input
              v-model="newBookTitle"
              type="text"
              class="input"
              :placeholder="tr(&quot;输入书籍名称&quot;)"
              ref="newBookInput"
            />
            <fieldset class="authoring-new-book-start"><legend>{{ tr('如何开始') }}</legend><label><input v-model="withAssistant" type="radio" :value="false" />{{ tr('直接写作') }}</label><label><input v-model="withAssistant" type="radio" :value="true" />{{ tr('和助手构思') }}</label></fieldset>
            <p class="modal-hint">{{ tr('创建后会建立第一个章节，可以立即写正文。') }}</p>
            <details class="modal-options">
              <summary>{{ tr('可选：简介与世界书') }}</summary>
              <label class="input-label">{{ tr('简介') }}</label>
              <textarea
                v-model="newBookDesc"
                class="input textarea"
                :placeholder="tr(&quot;一句话记下这本书想写什么&quot;)"
              ></textarea>
              <label class="input-label">{{ tr('世界书') }}</label>
              <select v-model="newBookWorldbookId" class="input" :aria-label="tr(&quot;新建书籍绑定世界书&quot;)">
                <option value="">{{ tr('暂不绑定') }}</option>
                <option v-for="wb in worldStore.worldbooksIndex" :key="wb.id" :value="String(wb.id)">{{ wb.name || wb.id }}</option>
              </select>
            </details>
          </div>
          <div class="modal-footer">
            <button class="btn" type="button" @click="showNewBookModal = false">{{ tr('取消') }}</button>
            <button class="btn-primary" type="submit" data-test="new-book-confirm" :disabled="!newBookTitle.trim() && !withAssistant">{{ withAssistant ? tr('创建并构思') : tr('创建并开始写') }}</button>
          </div>
        </form>
      </Transition>
    </div>
  </Transition>
</template>

<style scoped>
.btn-primary {
  margin-top: 8px;
  padding: 8px 20px;
  background: var(--accent);
  border: none;
  border-radius: 4px;
  color: var(--accent-text);
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.15s;
}

.btn-primary:hover {
  background: var(--accent-hover);
}

.btn-primary:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.modal-overlay {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.4);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 100;
}

.modal {
  width: 440px;
  background: var(--bg-secondary);
  border: 1px solid var(--border);
  border-radius: 8px;
  box-shadow: 0 8px 32px var(--shadow-md);
}

.modal-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16px 20px;
  border-bottom: 1px solid var(--border);
}

.modal-header h3 {
  font-size: 14px;
  font-weight: 600;
  color: var(--text-primary);
}

.modal-close {
  width: 28px;
  height: 28px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: none;
  background: transparent;
  color: var(--text-muted);
  border-radius: 4px;
  cursor: pointer;
}

.modal-close:hover {
  background: var(--bg-hover);
}

.modal-body {
  padding: 20px;
}

.input-label {
  display: block;
  font-size: 12px;
  font-weight: 500;
  color: var(--text-secondary);
  margin-bottom: 6px;
}

.input-label:not(:first-child) {
  margin-top: 16px;
}

.modal-hint {
  margin: 10px 0 0;
  color: var(--text-secondary);
  font-size: 12px;
  line-height: 1.55;
}

.modal-options {
  margin-top: 18px;
  padding-top: 14px;
  border-top: 1px solid color-mix(in srgb, var(--border) 72%, transparent);
}

.modal-options summary {
  color: var(--text-secondary);
  font-size: 12px;
  cursor: pointer;
}

.modal-options[open] summary { margin-bottom: 16px; }
.modal-options > .input-label:first-of-type { margin-top: 0; }

.input {
  width: 100%;
  padding: 10px 12px;
  background: var(--bg-primary);
  border: 1px solid var(--border);
  border-radius: 4px;
  font-size: 14px;
  color: var(--text-primary);
  outline: none;
  transition: border-color 0.15s;
}

.input:focus {
  border-color: var(--accent);
}

.input.textarea {
  min-height: 80px;
  resize: vertical;
  line-height: 1.5;
}

.modal-footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding: 16px 20px;
  border-top: 1px solid var(--border);
}

@media (max-width: 720px) {
  .modal { width: min(440px, calc(100vw - 24px)); }
  .modal-close { width: 44px; height: 44px; }
  .modal-footer .btn,
  .modal-footer .btn-primary { min-height: 44px; }
}

.btn {
  padding: 8px 16px;
  background: var(--bg-tertiary);
  border: 1px solid var(--border);
  border-radius: 4px;
  font-size: 13px;
  color: var(--text-primary);
  cursor: pointer;
  transition: all 0.15s;
}

.btn:hover {
  background: var(--bg-hover);
}
</style>
