<script setup>
import { ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import WorkbenchIcon from '../workbench/WorkbenchIcon.vue'

import { exportInteractiveStory } from '../../services/experience/interactiveStory.js'

const storyFile = ref(null)
const exportError = ref('')
async function exportStory(event) {
  const file = event.target.files[0]
  if (!file) return
  try {
    if (file.size > 2_000_000) throw new Error('故事文件超过 2 MB')
    const graph = JSON.parse(await file.text())
    const html = exportInteractiveStory(graph)
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = file.name.replace(/\.json$/i, '') + '.html'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    exportError.value = ''
    moreOpen.value = false
  } catch (error) {
    exportError.value = error.message
  } finally {
    event.target.value = ''
  }
}

const props = defineProps({
  currentSessionLabel: { type: String, required: true },
  sessionTitleTooltip: { type: String, default: '' },
  codexOpen: Boolean,
  advisorEnabled: Boolean,
  sourcesEnabled: Boolean,
  hasSelectedWorldbook: Boolean,
  readingProfile: { type: String, default: 'standard' }
})
const emit = defineEmits(['open-session', 'open-codex', 'open-advisor', 'open-sources', 'update:reading-profile'])
const router = useRouter()
const moreOpen = ref(false)

watch(() => props.codexOpen, (open) => {
  if (open) moreOpen.value = false
})

function navigate(name) {
  moreOpen.value = false
  router.push({ name })
}
</script>

<template>
  <section class="ws-topstrip" aria-label="当前体验会话" @keydown.escape="moreOpen = false">
    <div class="ws-topstrip__main">
      <button class="ws-session-trigger control-quiet" type="button" :title="sessionTitleTooltip" aria-label="切换会话" @click="emit('open-session')">
        <span class="ws-session-trigger__label">{{ currentSessionLabel }}</span>
      </button>
    </div>
    <div class="ws-topstrip__actions">
      <button v-if="sourcesEnabled" class="ws-topstrip__sources control-quiet" type="button" title="在旁边打开资料" @click="emit('open-sources')">资料</button>
      <button class="ws-topstrip__codex-toggle control-quiet" type="button" aria-controls="experience-codex" :aria-expanded="codexOpen.toString()" @click="emit('open-codex', $event)">现场</button>
      <button class="ws-more-trigger control-icon" data-transient-trigger="advisor-review" type="button" aria-label="更多体验设置" :aria-expanded="moreOpen.toString()" @click="moreOpen = !moreOpen">
        <WorkbenchIcon name="more" :size="18" />
      </button>
      <div v-if="moreOpen" class="ws-more-menu" role="menu" aria-label="体验设置">
        <button class="ws-more-menu__session" type="button" role="menuitem" @click="emit('open-session')"><span>当前会话</span><strong>{{ currentSessionLabel }}</strong></button>
        <label class="ws-more-menu__select" role="menuitem">
          <span>阅读节奏</span>
          <select :value="readingProfile" aria-label="阅读节奏" @change="emit('update:reading-profile', $event.target.value)">
            <option value="compact">紧凑</option><option value="standard">标准</option><option value="relaxed">舒展</option>
          </select>
        </label>
        <button v-if="advisorEnabled" class="ws-more-menu__item" type="button" role="menuitem" @click="moreOpen = false; emit('open-advisor')">当场顾问</button>
        <button class="ws-more-menu__item" type="button" role="menuitem" :disabled="!hasSelectedWorldbook" @click="navigate('settings-structured')">设定</button>
        <input ref="storyFile" type="file" accept=".json,application/json" hidden @change="exportStory">
        <button class="ws-more-menu__item" type="button" role="menuitem" @click="storyFile.click()">从故事图导出互动 HTML</button>
        <span v-if="exportError" role="alert">{{ exportError }}</span>
        <button class="ws-more-menu__item" type="button" role="menuitem" @click="navigate('online-experience')">联机</button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.ws-topstrip__sources { display: inline-flex; flex: none; white-space: nowrap; align-items: center; justify-content: center; min-height: 36px; padding: 0 10px; border: 0; border-radius: var(--radius-control); background: transparent; color: var(--text-secondary); font: 13px var(--font-sans); cursor: pointer; }
.ws-topstrip__sources:hover { background: var(--nav-hover); color: var(--text-primary); }
.ws-topstrip__sources:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
@media (max-width: 760px), (pointer: coarse) { .ws-topstrip__sources { min-width: 44px; min-height: 44px; } }
</style>
