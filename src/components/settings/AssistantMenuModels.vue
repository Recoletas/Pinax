<script setup>
import { computed } from 'vue'
import { useAssistantModelMenu } from '../../composables/useAssistantModelMenu.js'
import { tr } from '../../i18n/index.js'

const props = defineProps({ source: { type: String, required: true }, models: { type: Array, required: true }, refreshable: Boolean, loading: Boolean })
defineEmits(['refresh'])
const { visible, toggle, error } = useAssistantModelMenu(() => props.source, () => props.models)
const checked = computed(() => new Set(visible.value.map(model => model.id)))
</script>

<template>
  <section class="menu-models" :aria-label="tr('助手菜单中的模型')">
    <header>
      <strong>{{ tr('助手菜单中的模型') }}</strong>
      <button v-if="refreshable" type="button" :disabled="loading" @click="$emit('refresh')">{{ tr(loading ? '正在读取模型…' : '刷新模型目录') }}</button>
    </header>
    <div v-if="models.length" class="menu-model-list">
      <label v-for="model in models" :key="model.id">
        <input type="checkbox" :checked="checked.has(model.id)" @change="toggle(model.id, $event.target.checked)" />
        <span>{{ model.name }}<small v-if="model.model && model.model !== model.name">{{ model.model }}</small></span>
      </label>
    </div>
    <p v-if="error" role="alert">{{ tr(error) }}</p>
  </section>
</template>

<style scoped>
.menu-models { margin-block:18px; }
header { display:flex; align-items:center; justify-content:space-between; gap:12px; min-height:30px; margin-bottom:6px; }
strong { font-size:14px; font-weight:550; }
button { padding:4px 8px; border:1px solid var(--hairline-soft); border-radius:var(--radius-control); background:transparent; color:var(--text-secondary); font:inherit; font-size:12px; cursor:pointer; }
button:hover, label:hover { background:var(--nav-hover); }
button:disabled { cursor:wait; }
.menu-model-list { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%, 13rem), 1fr)); gap:2px 8px; padding-block:6px; border-block:1px solid var(--hairline-soft); }
label { display:flex; align-items:center; gap:8px; padding:5px 6px; border-radius:var(--radius-control); font-size:13px; cursor:pointer; }
input { accent-color:var(--accent); }
span { min-width:0; overflow-wrap:anywhere; }
small { display:block; color:var(--text-secondary); }
button:focus-visible, input:focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
</style>
