<script setup>
import { computed, defineAsyncComponent, ref } from 'vue'
import { useRoute } from 'vue-router'
import ExperienceStage from '../components/experience/ExperienceStage.vue'

const OnlineExperienceShell = defineAsyncComponent(() => import('../components/experience/OnlineExperienceShell.vue'))

const props = defineProps({
  onlineSession: { type: Object, default: null },
  workspaceEmbedded: Boolean,
  workspaceActive: { type: Boolean, default: true }
})

const emit = defineEmits(['workspace-resource'])
const route = useRoute()
const activeView = ref(null)

const isOnlineMode = computed(() => route.name === 'online-experience' && !props.onlineSession)

defineExpose({
  canCloseWorkspace: () => activeView.value?.canCloseWorkspace?.() ?? true,
  getWorkspaceTaskSummary: () => activeView.value?.getWorkspaceTaskSummary?.() ?? null
})
</script>

<template>
  <OnlineExperienceShell
    v-if="isOnlineMode"
    ref="activeView"
    :workspace-embedded="props.workspaceEmbedded"
    :workspace-active="props.workspaceActive"
    @workspace-resource="emit('workspace-resource', $event)"
  />
  <ExperienceStage
    v-else
    ref="activeView"
    :online-session="props.onlineSession"
    :workspace-embedded="props.workspaceEmbedded"
    :workspace-active="props.workspaceActive"
    @workspace-resource="emit('workspace-resource', $event)"
  />
</template>
