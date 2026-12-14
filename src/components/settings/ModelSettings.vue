<script setup>
import { computed, onMounted, ref } from 'vue'
import AssistantRuntimeSettings from './AssistantRuntimeSettings.vue'
import { desktopAssistantAvailable } from '../../composables/useDesktopAssistantRuntime.js'
import { useSettingsPopup } from '../../composables/useSettingsPopup.js'
import { refreshTextModelStatus, textModelReadOnly } from '../../composables/useTextModelStatus.js'
import { useModelCatalog } from '../../composables/useModelCatalog.js'
import ApiSettingsPanel from '../worldbook/ApiSettingsPanel.vue'
import ImageModelPicker from '../media/ImageModelPicker.vue'
import VideoModelPicker from '../media/VideoModelPicker.vue'
import { tr } from '../../i18n/index.js'
import { readTextModelRoutes, saveTextModelRoute, TEXT_MODEL_TASKS } from '../../services/textProviderConfigStore.js'
onMounted(refreshTextModelStatus)
const routes = ref(readTextModelRoutes())
function setRoute(task, id) {
  saveTextModelRoute(task, id)
  routes.value = readTextModelRoutes()
}
const { modelKind } = useSettingsPopup()
const catalog = useModelCatalog(computed(() => modelKind.value === 'assistant' ? 'text' : modelKind.value))
const activeKind = computed(() => desktopAssistantAvailable && modelKind.value === 'text' ? 'assistant' : modelKind.value)
const kinds = [desktopAssistantAvailable ? { id:'assistant', label:'文本与助手' } : { id:'text', label:'文本' }, { id:'image', label:'图片' }, { id:'video', label:'视频' }]
</script>
<template>
  <div class="model-settings">
    <nav :aria-label="tr('模型类型')" class="model-settings-kinds"><button v-for="kind in kinds" :key="kind.id" type="button" :aria-pressed="activeKind === kind.id" @click="modelKind = kind.id">{{ tr(kind.label) }}</button></nav>
    <AssistantRuntimeSettings v-if="activeKind === 'assistant' && desktopAssistantAvailable" :open-api="modelKind === 'text'" />
    <ApiSettingsPanel v-else-if="modelKind === 'text'" manage />
    <ImageModelPicker v-else-if="modelKind === 'image'" manage :model-value="catalog.selectedId.value" :configs="catalog.configs.value" @update:model-value="catalog.select" @configs-updated="catalog.refresh" />
    <VideoModelPicker v-else manage :model-value="catalog.selectedId.value" :configs="catalog.configs.value" @update:model-value="catalog.select" @configs-updated="catalog.refresh" />
    <details v-if="!textModelReadOnly && ['text', 'assistant'].includes(activeKind)" class="task-routes">
      <summary>{{ tr('按功能选择文本模型') }}</summary>
      <label v-for="(name, task) in TEXT_MODEL_TASKS" :key="task">
        {{ tr(name) }}
        <select :value="routes[task] || ''" @change="setRoute(task, $event.target.value)">
          <option value="">{{ tr('使用默认文本模型') }}</option>
          <option v-for="config in catalog.configs.value" :key="config.id" :value="config.id">{{ config.name }}</option>
        </select>
      </label>
    </details>
    <p v-if="activeKind !== 'assistant' && catalog.error.value" role="alert">{{ tr(catalog.error.value) }}</p>
  </div>
</template>
<style scoped>
.model-settings { min-width:0; }
.model-settings-kinds { display:flex;gap:18px;margin-bottom:20px;border-bottom:1px solid var(--hairline-soft); }
.model-settings-kinds button { padding:8px 2px;border:0;border-bottom:2px solid transparent;background:transparent;color:var(--text-secondary);font:14px/1.5 var(--font-sans);cursor:pointer; }
.model-settings-kinds button[aria-pressed=true] { border-bottom-color:var(--text-primary);color:var(--text-primary); }
.model-settings-kinds button:focus-visible { outline:2px solid var(--accent);outline-offset:2px; }
.task-routes { margin-block: 16px; }
.task-routes label { display: grid; grid-template-columns: 8em 1fr; align-items: center; margin-block: 8px; }
</style>
