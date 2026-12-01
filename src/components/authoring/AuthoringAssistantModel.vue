<script setup>
import { computed, watch } from 'vue'
import ModelPickerMenu from '../settings/ModelPickerMenu.vue'
import { useModelCatalog } from '../../composables/useModelCatalog.js'
import { refreshTextModelStatus, textModelReadOnly } from '../../composables/useTextModelStatus.js'
import { desktopAssistantAvailable, selectedRuntime, runtimeName, chooseModel, currentModel, loadModels, loadingModels, modelChoices, modelError } from '../../composables/useDesktopAssistantRuntime.js'
import { useAssistantModelMenu, apiModelSource } from '../../composables/useAssistantModelMenu.js'
import { tr } from '../../i18n/index.js'
const catalog = useModelCatalog('text')
const configs = computed(() => textModelReadOnly.value ? catalog.configs.value.filter(config => config.builtin) : catalog.configs.value)
const choices = computed(() => selectedRuntime.value ? modelChoices.value : configs.value)
const { visible } = useAssistantModelMenu(() => selectedRuntime.value?.id || apiModelSource, choices)
const runtimeConfigs = computed(() => {
  return [{ id: '', name: tr('默认模型') }, ...visible.value]
})
const activeRuntimeModel = computed(() => modelChoices.value.find(item => item.id === currentModel.value)
  || { id: currentModel.value, name: currentModel.value || tr('默认模型') })
const activeTextModel = computed(() => textModelReadOnly.value ? configs.value[0] : catalog.selected.value)
watch(selectedRuntime, agent => {
  if (!agent) void refreshTextModelStatus()
}, { immediate: true })
</script>
<template>
  <div class="assistant-model">
    <ModelPickerMenu v-if="selectedRuntime" kind="assistant" assistant-settings :runtime-name="runtimeName(selectedRuntime)"
      :selected-config="activeRuntimeModel" :model-value="currentModel" :configs="runtimeConfigs" :status-message="loadingModels ? tr('正在读取模型…') : modelError"
      @refresh="loadModels(selectedRuntime)" @update:model-value="chooseModel" />
    <ModelPickerMenu v-else kind="text" :configs="visible" :selected-config="activeTextModel" :assistant-settings="desktopAssistantAvailable"
      :model-value="activeTextModel?.id" @update:model-value="catalog.select" />
    <span v-if="!selectedRuntime && catalog.error.value" role="alert">{{ catalog.error.value }}</span>
  </div>
</template>
<style scoped>
.assistant-model { flex:1 1 0;min-width:0;max-width:none; }.assistant-model :deep(.model-picker-trigger) { width:fit-content;max-width:100%;padding-inline:6px;font-size:12px; } .assistant-model :deep(.model-picker-trigger svg) { flex:none; } .assistant-model span[role=alert] { color:var(--danger);font-size:11px; }</style>
