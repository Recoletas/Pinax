<script setup>
defineProps({ title: String, scope: String, recovery: String, sessionLabel: String, confirmLabel: String, cancelLabel: String, busy: Boolean })
defineEmits(['confirm', 'cancel', 'session'])
</script>

<template>
  <section class="action-confirmation" :aria-label="title">
    <strong>{{ title }}</strong>
    <p>{{ scope }}</p>
    <small>{{ recovery }}</small>
    <footer>
      <button type="button" :disabled="busy" @click="$emit('cancel')">{{ cancelLabel }}</button>
      <button v-if="sessionLabel" type="button" :disabled="busy" @click="$emit('session')">{{ sessionLabel }}</button>
      <button type="button" :disabled="busy" @click="$emit('confirm')">{{ confirmLabel }}</button>
    </footer>
  </section>
</template>

<style scoped>
.action-confirmation { margin-block: 8px; padding: 12px; border: 1px solid var(--border-subtle); border-radius: var(--radius-control); background: var(--surface-workbench-raised); color: var(--text-primary); overflow-wrap: anywhere; font: 13px/1.5 var(--font-interface); }
.action-confirmation p { margin: 4px 0; }
.action-confirmation small { color: var(--text-secondary); }
.action-confirmation footer { display: flex; justify-content: flex-end; gap: 6px; margin-top: 8px; }
.action-confirmation button { padding: 5px 10px; border: 1px solid var(--border-subtle); border-radius: var(--radius-control); background: var(--surface-primary); color: inherit; font: inherit; cursor: pointer; }
.action-confirmation button:last-child { color: var(--accent-primary); font-weight: 600; }
.action-confirmation button:disabled { opacity: .5; }
</style>
