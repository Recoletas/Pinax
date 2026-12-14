<script setup>
import { computed } from 'vue'
import { tr } from '../../i18n/index.js'
import { objectDomains, objectStatuses, objectTypes } from '../../composables/useKernelObjectEditor.js'

const props = defineProps({ entries: { type: Array, required: true }, filters: { type: Object, required: true } })
const emit = defineEmits(['change'])
const choices = (key, labels = {}) => Object.fromEntries([...new Set(props.entries.flatMap(entry => entry[key] || []))]
  .filter(id => !/^(模板:|分组:|常驻$)/u.test(id)).sort().map(id => [id, labels[id] || id]))
const items = computed(() => [
  { key: 'type', title: '全部本体', choices: objectTypes },
  { key: 'status', title: '全部状态', choices: objectStatuses },
  { key: 'domain', title: '全部领域', choices: choices('kernelDomains', objectDomains) },
  { key: 'tag', title: '全部标签', choices: choices('kernelTags') }
])
const active = computed(() => Object.values(props.filters).filter(Boolean).length)
</script>

<template>
  <details class="object-filters">
    <summary>{{ tr('筛选设定') }}<span v-if="active">{{ active }}</span></summary>
    <div>
      <select v-for="item in items" :key="item.key" :value="filters[item.key]" :aria-label="tr(item.title)"
        @change="emit('change', item.key, $event.target.value)">
        <option value="">{{ tr(item.title) }}</option>
        <option v-for="(name, value) in item.choices" :key="value" :value="value">{{ tr(name) }}</option>
      </select>
      <button v-if="active" type="button" class="control-quiet" @click="emit('change')">{{ tr('清除筛选') }}</button>
    </div>
  </details>
</template>

<style scoped>
.object-filters { color: var(--text-secondary); font-size: 13px; flex: none; margin: 12px 0 4px; }
summary { cursor: pointer; width: fit-content; }
summary span { color: var(--accent); padding-inline-start: 6px; font-variant-numeric: tabular-nums; }
.object-filters div { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin-block: 10px; }
.object-filters select { min-width: 0; height: 32px; padding: 0 6px; color: var(--text-primary); background: var(--bg-primary); border: 1px solid var(--hairline-soft); border-radius: 5px; }
.object-filters button { width: fit-content; color: var(--accent); font-size: inherit; }
</style>
