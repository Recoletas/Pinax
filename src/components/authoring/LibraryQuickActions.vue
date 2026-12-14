<script setup>
import { tr } from '../../i18n/index.js'
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import WorkbenchIcon from '../workbench/WorkbenchIcon.vue'
import { useDesktopProject } from '../../composables/useDesktopProject.js'
import { enterDesktopWorkspace, leaveDesktopWorkspace, supportsDesktopProjects } from '../../services/writing/desktopWorkspace.js'
const router = useRouter()
const desktop = supportsDesktopProjects()
const project = useDesktopProject()
async function chooseProject(create) {
  if (project.busy.value || !await leaveDesktopWorkspace(router)) return
  const active = await (create ? project.chooseAndCreate() : project.chooseAndOpen())
  if (active) enterDesktopWorkspace(active)
}
defineEmits(['backup'])
defineProps({ empty: Boolean })
const menu = ref(null)
function closeMenu(event) {
  if (event.type === 'focusout' && menu.value?.contains(event.relatedTarget)) return
  menu.value?.removeAttribute('open')
  if (event.key === 'Escape') menu.value?.querySelector('summary')?.focus()
}
function onOutsidePointer(event) {
  if (!menu.value?.contains(event.target)) closeMenu(event)
}
onMounted(() => document.addEventListener('pointerdown', onOutsidePointer))
onBeforeUnmount(() => document.removeEventListener('pointerdown', onOutsidePointer))
</script>

<template>
  <div class="library-quick-actions">
    <template v-if="desktop">
      <button class="library-quick-actions__create" data-test="library-create-project" type="button" :disabled="project.busy.value"
        :title="tr('选择空文件夹创建作品')" @click="chooseProject(true)">
        <WorkbenchIcon name="new-manuscript" :size="18" />{{ tr('新建作品') }}
      </button>
      <button data-test="library-open-project" type="button" :disabled="project.busy.value" @click="chooseProject(false)">
        <WorkbenchIcon name="folder-open" :size="18" />{{ tr('打开项目') }}
      </button>
    </template>
    <div v-else class="library-quick-actions__new"><router-link data-test="welcome-start-authoring" to="/authoring?start=new&guide=first-run"><WorkbenchIcon name="new-manuscript" :size="18" /><span><strong>{{ tr(empty ? '开始写作' : '新建作品') }}</strong></span></router-link><details v-if="!empty" ref="menu" @keydown.esc.stop.prevent="closeMenu" @focusout="closeMenu"><summary :aria-label="tr(&quot;新建作品选项&quot;)"><WorkbenchIcon name="chevron-down" :size="17" /></summary><div class="library-quick-actions__menu"><router-link to="/authoring?start=new&view=assistant">{{ tr('和助手构思') }}</router-link><router-link to="/authoring?start=new&guide=first-run">{{ tr('直接写作') }}</router-link><router-link to="/authoring?start=import&guide=first-run">{{ tr('从已有书稿创建') }}</router-link></div></details></div>
    <router-link v-if="empty && !desktop" data-test="welcome-start-assistant" to="/authoring?start=new&view=assistant"><WorkbenchIcon name="assistant" :size="18" /><span><strong>{{ tr('和助手构思') }}</strong></span></router-link>
    <router-link data-test="welcome-import-manuscript" to="/authoring?start=import&guide=first-run"><WorkbenchIcon name="import-manuscript" :size="18" /><span><strong>{{ tr('导入书稿') }}</strong></span></router-link>
    <button type="button" @click="$emit('backup')"><WorkbenchIcon name="backup" :size="18" /><span><strong>{{ tr('备份与恢复') }}</strong></span></button>
    <router-link to="/docs/01-quickstart"><WorkbenchIcon name="guide" :size="18" /><span><strong>{{ tr('创作指南') }}</strong></span></router-link>
    <p v-if="desktop && project.error.value" class="library-quick-actions__error" role="alert">{{ project.error.value.message }}</p>
  </div>
</template>

<style scoped>
.library-quick-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin: 0; font: 14px/1.5 var(--font-sans); }
.library-quick-actions > a, .library-quick-actions > button, .library-quick-actions__new { display: inline-flex; align-items: center; gap: 8px; min-height: 36px; padding: 0 16px; border: 1px solid var(--hairline-soft); border-radius: var(--radius-control); background: transparent; color: var(--text-primary); text-decoration: none; font: inherit; text-align: left; cursor: pointer; transition: background .16s ease, color .16s ease; }
.library-quick-actions__new { position: relative; padding: 0; gap: 0; color: var(--accent-text); background: var(--accent); border-color: transparent; }
.library-quick-actions__new > a { display: flex; min-width: 0; align-items: center; gap: 8px; min-height: 36px; padding: 0 18px; border-radius: var(--radius-control) 0 0 var(--radius-control); color: inherit; text-decoration: none; }
.library-quick-actions__new > a:only-child { border-radius: inherit; }
.library-quick-actions :is(a, button) > span { min-width: 0; }
.library-quick-actions > button, .library-quick-actions > a:last-child { border-color: transparent; color: var(--text-secondary); }
.library-quick-actions > button.library-quick-actions__create { color: var(--accent-text); background: var(--accent); }
.library-quick-actions > button.library-quick-actions__create:hover { filter: brightness(.94); background: var(--accent); }
.library-quick-actions__error { flex-basis: 100%; margin: 0; font-size: 13px; text-align: right; color: var(--text-secondary); }
.library-quick-actions svg { flex-shrink: 0; }
.library-quick-actions strong { font-size: 14px; font-weight: 400; white-space: nowrap; }
.library-quick-actions__new strong { font-weight: 500; }
.library-quick-actions details { position: relative; flex: none; }
.library-quick-actions summary { display: grid; place-items: center; width: 36px; height: 36px; border-left: 1px solid color-mix(in srgb, var(--accent-text) 22%, transparent); border-radius: 0 var(--radius-control) var(--radius-control) 0; cursor: pointer; list-style: none; }
.library-quick-actions summary::-webkit-details-marker { display: none; }
.library-quick-actions__menu { position: absolute; z-index: 5; left: 0; top: calc(100% + 8px); width: 224px; padding: 8px; border: 1px solid var(--hairline-soft); border-radius: var(--radius-popover); background: var(--surface-workbench-raised); box-shadow: var(--shadow-workbench-float); }
.library-quick-actions__menu a { display: flex; align-items: center; padding: 8px 12px; min-height: 36px; color: var(--text-primary); text-decoration: none; font-size: 14px; border-radius: var(--radius-control); }
.library-quick-actions__menu a:hover, .library-quick-actions > a:hover, .library-quick-actions > button:hover { background: var(--nav-hover); color: var(--text-primary); }
.library-quick-actions__new > a:hover, .library-quick-actions summary:hover { background: color-mix(in srgb, var(--accent-text) 12%, transparent); }
.library-quick-actions :is(a, button, summary):focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
.library-quick-actions__new :is(a, summary):focus-visible { outline-color: var(--text-primary); }
.library-quick-actions :is(a, button, summary):active { filter: brightness(.94); }
@media (max-width: 520px) {
 .library-quick-actions { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; width: 100%; margin: 0; }
 .library-quick-actions__new > a { flex: 1; }
 .library-quick-actions__new details { position: static; }
 .library-quick-actions__menu { width: min(280px, calc(100vw - 32px)); }
 .library-quick-actions strong { white-space: normal; line-height: 1.35; overflow-wrap: anywhere; }
 .library-quick-actions > a, .library-quick-actions > button { min-height: 36px; padding-inline: 10px; }
 .library-quick-actions__new > a { padding-inline: 8px; }
 .library-quick-actions__new, .library-quick-actions__new > a { min-height: 36px; }
}
@media (max-width: 760px), (pointer: coarse) {
 .library-quick-actions > a, .library-quick-actions > button, .library-quick-actions__new, .library-quick-actions__new > a, .library-quick-actions summary, .library-quick-actions__menu a { min-height: 44px; }
 .library-quick-actions summary { width: 44px; height: 44px; }
}
</style>
