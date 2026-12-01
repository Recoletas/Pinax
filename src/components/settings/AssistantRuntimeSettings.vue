<script setup>
import { computed, nextTick, ref, watch } from 'vue'
import { availableRuntimes, chooseModel, connections, connectRuntime, currentModel, importRuntime, loadModels, loadingModels,
  modelChoices, modelError, runtimeError, runtimeName, scanRuntimes, scanningRuntimes, selectedRuntime, selectRuntime } from '../../composables/useDesktopAssistantRuntime.js'
import { useModelCatalog } from '../../composables/useModelCatalog.js'
import { refreshTextModelStatus, textModelReadOnly } from '../../composables/useTextModelStatus.js'
import AssistantMenuModels from './AssistantMenuModels.vue'
import ApiSettingsPanel from '../worldbook/ApiSettingsPanel.vue'
import { apiModelSource } from '../../composables/useAssistantModelMenu.js'
import { tr } from '../../i18n/index.js'

const props = defineProps({ openApi: Boolean })
const showApi = ref(props.openApi)
watch(() => props.openApi, open => { showApi.value = open })
const managing = ref(false)
const importing = ref(false)
const importError = ref('')
const manageButton = ref(null)
const backButton = ref(null)
const catalog = useModelCatalog('text')
const textChoices = computed(() => textModelReadOnly.value ? catalog.configs.value.filter(item => item.builtin) : catalog.configs.value)
const busy = computed(() => scanningRuntimes.value || importing.value)
watch(selectedRuntime, agent => {
  if (agent) void loadModels(agent)
  else void refreshTextModelStatus()
}, { immediate: true })

function refresh() {
  importError.value = ''
  void scanRuntimes().catch(() => {})
}
async function manage() {
  managing.value = true
  refresh()
  await nextTick()
  backButton.value?.focus()
}
async function back() {
  managing.value = false
  await nextTick()
  manageButton.value?.focus()
}
async function add(agent) {
  importError.value = ''
  importing.value = true
  try {
    if (agent) connectRuntime(agent)
    else await importRuntime()
  } catch (error) { importError.value = error.message }
  finally { importing.value = false }
}
function hostLabel(agent) { return agent.host ? 'WSL · ' + agent.host : tr('本机') }
</script>

<template>
  <section class="runtime-settings" aria-labelledby="runtime-heading">
    <template v-if="managing">
      <button ref="backButton" type="button" class="back" @click="back">‹ {{ tr('写作助手') }}</button>
      <header><h3 id="runtime-heading">{{ tr('导入与检测') }}</h3><button type="button" :disabled="busy" @click="refresh">{{ tr(scanningRuntimes ? '正在检测…' : '重新检测') }}</button></header>
      <p>{{ tr('检测本机和 WSL 中的 Codex 与 Antigravity，添加到助手列表。') }}</p>
      <div v-for="agent in availableRuntimes" :key="agent.id" class="installation">
        <div><strong>{{ runtimeName(agent) }}</strong><small>{{ hostLabel(agent) }} · {{ agent.version }}</small><small class="path">{{ agent.binary }}</small></div>
        <span v-if="connections.some(item => item.id === agent.id)" class="added">{{ tr('已添加') }}</span>
        <button v-else type="button" :disabled="busy" :aria-label="tr('添加') + ' ' + runtimeName(agent)" @click="add(agent)">{{ tr('添加') }}</button>
      </div>
      <p v-if="!busy && !availableRuntimes.length" role="status">{{ tr('没有检测到助手，可以手动选择可执行文件。') }}</p>
      <button type="button" class="browse" :disabled="busy" @click="add()">{{ tr('从文件导入…') }}</button>
      <small>{{ tr('选择 codex、agy 或相应的 .exe 文件。WSL 文件可从文件选择器的 Linux 目录进入。') }}</small>
      <p v-if="importError || runtimeError" role="alert">{{ importError || runtimeError }}</p>
    </template>
    <template v-else>
      <header><h3 id="runtime-heading">{{ tr('默认助手') }}</h3><button ref="manageButton" type="button" @click="manage">{{ tr('导入与检测') }}</button></header>
      <div role="radiogroup" :aria-label="tr('写作助手')">
        <label class="choice"><input name="assistant-runtime" type="radio" :checked="!selectedRuntime" @change="selectRuntime(null)" /><span><strong>Pinax</strong><small>{{ tr('API 供应商') }}</small></span></label>
        <label v-for="agent in connections" :key="agent.id" class="choice"><input name="assistant-runtime" type="radio" :checked="selectedRuntime?.id === agent.id" @change="selectRuntime(agent)" /><span><strong>{{ runtimeName(agent) }}</strong><small>{{ hostLabel(agent) }}</small></span></label>
      </div>
      <label class="model">
        <strong>{{ tr('对话模型') }}</strong>
        <select v-if="selectedRuntime" :value="currentModel" @change="chooseModel($event.target.value)">
          <option value="">{{ tr('跟随助手默认模型') }}</option>
          <option v-if="currentModel && !modelChoices.some(item => item.id === currentModel)" :value="currentModel">{{ currentModel }}</option>
          <option v-for="item in modelChoices" :key="item.id" :value="item.id">{{ item.name }}</option>
        </select>
        <select v-else :value="textModelReadOnly ? textChoices[0]?.id : catalog.selectedId.value" @change="catalog.select($event.target.value)">
          <option v-if="!textChoices.length" value="">{{ tr('服务器默认') }}</option>
          <option v-for="item in textChoices" :key="item.id" :value="item.id">{{ item.model || item.defaultModel || item.name }}</option>
        </select>
      </label>
      <AssistantMenuModels :source="selectedRuntime?.id || apiModelSource" :models="selectedRuntime ? modelChoices : textChoices"
        :refreshable="Boolean(selectedRuntime)" :loading="loadingModels" @refresh="loadModels(selectedRuntime, true)" />
      <div v-if="selectedRuntime && modelError" role="alert"><p>{{ modelError }}</p></div>
      <details :open="showApi" @toggle="showApi = $event.target.open">
        <summary>{{ tr('管理 API 供应商') }}</summary>
        <ApiSettingsPanel v-if="showApi" manage />
      </details>
      <p v-if="runtimeError || (!selectedRuntime && catalog.error.value)" role="alert">{{ runtimeError || catalog.error.value }}</p>
    </template>
  </section>
</template>

<style scoped>
.runtime-settings { max-width: 42rem; }
summary { padding:8px 0; font-size:14px; cursor:pointer; }
header, .installation, .choice, .model { display:flex; align-items:center; gap:12px; }
header, .installation, .model { justify-content:space-between; }
h3 { margin:0; font-size:16px; }
button, select { padding:6px 10px; border:1px solid var(--hairline-soft); border-radius:var(--radius-control); background:var(--surface-workbench); color:var(--text-primary); font:inherit; font-size:13px; cursor:pointer; }
button:hover, .choice:hover { background:var(--nav-hover); }
button:focus-visible, select:focus-visible { outline:2px solid var(--accent); }
p, small, .added { color:var(--text-secondary); font-size:13px; line-height:1.6; }
p { margin:8px 0 12px; }
.choice, .installation { padding:12px 8px; border-bottom:1px solid var(--hairline-soft); }
.choice { cursor:pointer; }
input { accent-color:var(--accent); }
strong, small { display:block; }
strong { font-weight:550; }
.path { overflow-wrap:anywhere; }
.model { margin-top:20px; }
.model select { max-width:70%; }
.back { border:0; margin-bottom:12px; padding-inline:0; color:var(--text-secondary); }
.browse { margin:16px 0 6px; }
</style>
