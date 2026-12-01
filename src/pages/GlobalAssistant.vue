<script setup>
import { computed, onMounted, unref } from 'vue'
import { tr } from '../i18n/index.js'
import { useGlobalAssistant } from '../composables/useGlobalAssistant.js'
import AuthoringKnowledgeAssistant from '../components/authoring/AuthoringKnowledgeAssistant.vue'
import WorkbenchIcon from '../components/workbench/WorkbenchIcon.vue'
const global = useGlobalAssistant()
const assistant = global.assistant
const state = computed(() => Object.fromEntries(['agentState', 'messages', 'draft', 'selectedIntent', 'busy', 'error', 'persistenceError'].map(key => [key, unref(assistant[key])])))
const targetPending = computed(() => {
  const running = state.value.messages.findLast(message => message.kind === 'agent' && message.status === 'running')
  return state.value.busy && running && (running.projectId !== (global.selectedBookId.value || 'pinax-workspace-assistant') || running.chapterId !== (global.chapterId.value || global.selectedBook.value?.chapters?.[0]?.id || ''))
})
const chapters = computed(() => global.selectedBook.value?.chapters || [])
const labels = { writing: '进入写作', settings: '打开设定', sources: '查阅资料', comics: '打开漫画', video: '打开视频', roleplay: '进入跑团', illustration: '打开画师', map: '查看地图', online: '进入联机', models: '模型设置' }
const actions = computed(() => [...new Map(global.navigationActions.value.filter(action => (!action.bookId || action.bookId === global.selectedBookId.value) && action.surface !== 'writing').map(action => [`${action.bookId || ''}:${action.surface}`, action])).values()])
onMounted(() => assistant.markRead())
</script>
<template>
  <section class="global-assistant" aria-label="助手">
    <header class="global-assistant__header">
      <strong>{{ tr('助手') }}</strong>
      <div class="global-assistant__target">
        <WorkbenchIcon :name="global.selectedBook.value ? 'book' : 'library'" :size="16" />
        <select :value="global.selectedBookId.value" :aria-label="tr('助手当前作品')" :title="global.selectedBook.value?.title" @change="global.selectProject($event.target.value)">
          <option value="">{{ tr('未选择作品') }}</option>
          <option v-for="book in global.books.value" :key="book.id" :value="book.id">{{ book.title }}</option>
        </select>
        <select v-if="chapters.length > 1" :value="global.chapterId.value || chapters[0].id" @change="global.chapterId.value = $event.target.value" :aria-label="tr('助手当前章节')" :title="chapters.find(chapter => chapter.id === (global.chapterId.value || chapters[0]?.id))?.title">
          <option v-for="chapter in chapters" :key="chapter.id" :value="chapter.id">{{ chapter.title }}</option>
        </select>
      </div>
      <button v-if="global.selectedBook.value" class="global-assistant__legacy" type="button" :aria-label="tr('本书原有对话')" :title="tr('本书原有对话')" @click="global.openLegacy()"><WorkbenchIcon name="history" :size="16" /></button>
      <button v-if="global.selectedBook.value" type="button" @click="global.openNavigation({ surface: 'writing', bookId: global.selectedBookId.value })"><WorkbenchIcon name="arrow-right" :size="16" />{{ tr('进入写作') }}</button>
    </header>
    <p v-if="targetPending" class="global-assistant__pending" role="status">{{ tr('目标调整将用于下一条消息') }}</p>
    <nav v-if="actions.length" class="global-assistant__actions" :aria-label="tr('工作台入口')">
      <button v-for="action in actions" :key="`${action.bookId}:${action.surface}`" type="button" @click="global.openNavigation(action)">{{ tr(labels[action.surface] || action.surface) }}<WorkbenchIcon name="arrow-right" :size="14" /></button>
    </nav>
    <AuthoringKnowledgeAssistant :assistant="assistant" :agent-state="state.agentState" :project-id="global.selectedBookId.value" :project-title="global.selectedBook.value?.title || ''"
      :messages="state.messages" :draft="state.draft" :selected-intent="state.selectedIntent" :busy="state.busy" :error="state.error" :persistence-error="state.persistenceError" expanded :empty-book="!state.messages.length" global
      @update:draft="assistant.updateDraft" @select-intent="assistant.selectIntent" @ask="assistant.ask" @cancel="assistant.cancel()" @retry="assistant.retry()"
      @open-illustrator="global.openNavigation({ surface: 'illustration', bookId: global.selectedBookId.value })" />
  </section>
</template>
<style scoped>
.global-assistant { display: flex; flex: 1; flex-direction: column; min-width: 0; min-height: 0; color: var(--text-primary); background: var(--surface-assistant); }
.global-assistant__header { display: flex; align-items: center; flex: none; gap: 16px; min-height: 52px; padding: 0 24px; border-bottom: 1px solid var(--hairline-soft); font: 14px/1.5 var(--font-sans); }
.global-assistant__header strong { font-size: 15px; font-weight: 600; }
.global-assistant__target { display: flex; flex: 1; align-items: center; min-width: 0; gap: 4px; color: var(--text-secondary); }
.global-assistant__target > svg { flex: none; }
.global-assistant__target select { flex: 0 1 auto; width: auto; max-width: min(26vw, 280px); cursor: pointer; }
.global-assistant select { min-width: 0; max-width: 220px; min-height: 36px; padding: 4px 8px; border: 0; border-radius: var(--radius-control); color: var(--text-secondary); background: transparent; font: inherit; text-overflow: ellipsis; }
.global-assistant select:hover { background: var(--nav-hover); }
.global-assistant button { display: inline-flex; align-items: center; gap: 6px; min-height: 36px; padding: 6px 10px; border: 0; border-radius: var(--radius-control); background: transparent; color: var(--text-secondary); font: inherit; cursor: pointer; }
.global-assistant button:hover { color: var(--text-primary); background: var(--nav-hover); }
.global-assistant__header > .global-assistant__legacy { margin-inline-start: auto; }
.global-assistant :is(button, select):focus-visible { outline: 2px solid var(--workbench-focus); outline-offset: 2px; }
.global-assistant__pending { flex: none; margin: 8px 24px 0; color: var(--text-muted); font: 12px/1.5 var(--font-sans); }
.global-assistant__actions { display: flex; flex: none; flex-wrap: wrap; gap: 4px; padding: 8px 24px 0; font: 13px/1.5 var(--font-sans); }
.global-assistant > :deep(.authoring-knowledge) { flex: 1; min-height: 0; }
@media(max-width:720px) { .global-assistant__target { flex-wrap: wrap; } .global-assistant__target select { max-width: min(100%, 200px); flex: 1 1 110px; width: 0; } .global-assistant__header > button:last-child { margin-inline-start: auto; } .global-assistant__header { gap: 8px; padding-inline: 12px; flex-wrap: wrap; } .global-assistant select { max-width: 160px; min-height: 44px; } .global-assistant button { min-height: 44px; } }
</style>
