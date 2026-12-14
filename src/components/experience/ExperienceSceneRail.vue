<script setup>
import { computed } from 'vue'
import { useGameStore } from '../../stores/gameStore'
import { buildExperienceSceneView } from '../../services/experience/experienceSceneView.js'
import { tr } from '../../i18n/index.js'
import ExperienceIllustration from './ExperienceIllustration.vue'
import ExperienceBookBridge from './ExperienceBookBridge.vue'
import WorkbenchIcon from '../workbench/WorkbenchIcon.vue'

const props = defineProps({ demoScene: { type: Object, default: null } })
const emit = defineEmits(['open-detail'])
const store = useGameStore()
const view = computed(() => buildExperienceSceneView(store, props.demoScene))
const hasScene = computed(() => view.value.place || view.value.time || view.value.player || view.value.cast.length)
const archive = [
  { id: 'time', label: '时间设定' },
  { id: 'characters', label: '人物' },
  { id: 'locations', label: '地点卷' },
  { id: 'events', label: '事件卷' }
]
</script>

<template>
  <div class="scene-rail" data-test="experience-scene-state">
    <section v-if="hasScene" class="scene-rail__section scene-rail__scene" :aria-label="tr('当前场景')">
      <h2 v-if="view.place">{{ view.place }}</h2>
      <p v-if="view.time" class="scene-rail__secondary">{{ view.time }}</p>
      <dl v-if="view.player || view.cast.length" class="scene-rail__cast">
        <template v-if="view.player"><dt>{{ tr('主角') }}</dt><dd>{{ view.player }}</dd></template>
        <template v-if="view.cast.length"><dt>{{ tr(view.demo ? '演示人物' : '本段人物') }}</dt><dd>{{ view.cast.join('、') }}</dd></template>
      </dl>
    </section>
    <section v-if="view.resources.length" class="scene-rail__section" data-testid="rp-resources" :aria-label="tr('资源')">
      <h3>{{ tr('资源') }}</h3>
      <div v-for="entry in view.resources" :key="entry.key" class="scene-rail__resource">
        <div class="scene-rail__value"><strong>{{ tr(entry.label) }}</strong><span>{{ entry.value }}<template v-if="entry.max != null"> / {{ entry.max }}</template></span></div>
        <meter v-if="entry.max != null" :aria-label="tr(entry.label)" :min="entry.min" :max="entry.max" :value="entry.value" />
        <p v-if="entry.reason" class="scene-rail__secondary">{{ tr(entry.reason) }}<template v-if="entry.delta != null"> · {{ entry.delta > 0 ? '+' : '' }}{{ entry.delta }}</template></p>
      </div>
    </section>
    <section v-if="view.holdings.length" class="scene-rail__section" :aria-label="tr('随身物品')">
      <h3>{{ tr('随身物品') }}</h3>
      <ul class="scene-rail__list">
        <li v-for="item in view.holdings" :key="item.key" class="scene-rail__value"><span>{{ tr(item.label) }}</span><span>× {{ item.count }}</span></li>
      </ul>
    </section>
    <section v-if="view.clues.length || view.clueCount" class="scene-rail__section" data-test="experience-scene-clues" :aria-label="tr('线索')">
      <div class="scene-rail__value"><h3>{{ tr('线索') }}</h3><span v-if="view.clueCount">{{ tr('{count} 条可调查', { count: view.clueCount }) }}</span></div>
      <ul v-if="view.clues.length" class="scene-rail__list">
        <li v-for="clue in view.clues" :key="clue.id">
          <div class="scene-rail__value"><strong>{{ clue.name }}</strong><span>{{ tr(clue.stage || '已确认') }}</span></div>
          <p v-if="clue.summary" class="scene-rail__secondary">{{ clue.summary }}</p>
        </li>
      </ul>
    </section>
    <section v-if="view.latestEvent" class="scene-rail__section" :aria-label="tr('最近进展')">
      <h3>{{ tr('最近进展') }}</h3>
      <p>{{ view.latestEvent }}</p>
    </section>
    <ExperienceBookBridge />
    <ExperienceIllustration v-if="!view.demo" />
    <nav class="scene-rail__section scene-rail__archive" :aria-label="tr('会话档案')">
      <h3>{{ tr('会话档案') }}</h3>
      <button v-for="entry in archive" :key="entry.id" type="button" @click="emit('open-detail', entry.id, $event.currentTarget)">
        {{ tr(entry.label) }}<WorkbenchIcon name="chevron-right" :size="14" aria-hidden="true" />
      </button>
    </nav>
  </div>
</template>

<style scoped>
.scene-rail { padding: 2px 0 12px; min-height: 0; overflow-y: auto; scrollbar-gutter: stable; color: var(--text-primary); font: 13px/1.55 var(--font-sans); }
.scene-rail__section { margin-inline: 2px; padding: 14px 0; border-bottom: 1px solid var(--hairline-soft); }
.scene-rail__section:last-child { border-bottom: 0; }
.scene-rail h2 { margin: 0 0 3px; font: 650 19px/1.4 var(--font-sans); overflow-wrap: anywhere; }
.scene-rail h3 { margin: 0; font: 600 13px/1.5 var(--font-sans); color: var(--text-primary); }
.scene-rail p { margin: 4px 0 0; overflow-wrap: anywhere; }
.scene-rail__secondary, .scene-rail__value > span:last-child, .scene-rail__cast dt { color: var(--text-secondary); }
.scene-rail__cast { margin: 8px 0 0; }
.scene-rail__cast dd + dt { margin-top: 6px; }
.scene-rail__cast dd { margin: 1px 0 0; overflow-wrap: anywhere; }
.scene-rail__value { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
.scene-rail__value > span:last-child { flex: none; font-variant-numeric: tabular-nums; }
.scene-rail__value strong { font-weight: 560; overflow-wrap: anywhere; }
.scene-rail__resource { margin-top: 10px; }
.scene-rail meter { display: block; width: 100%; height: 7px; margin-top: 4px; appearance: none; border: 0; }
.scene-rail meter::-webkit-meter-bar { background: var(--surface-workbench-muted); border: 0; border-radius: 3px; }
.scene-rail meter::-webkit-meter-optimum-value { background: var(--accent); border-radius: 3px; }
.scene-rail__list { display: grid; gap: 8px; margin: 8px 0 0; padding: 0; list-style: none; }
.scene-rail__archive button { display: flex; align-items: center; justify-content: space-between; width: 100%; min-height: 34px; margin-top: 2px; padding: 4px 8px; border: 0; border-radius: var(--radius-control); background: transparent; color: var(--text-secondary); cursor: pointer; font: inherit; }
.scene-rail__archive button:hover { background: var(--nav-hover); color: var(--text-primary); }
.scene-rail__archive button:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
@media (max-width: 1100px) { .scene-rail { padding-inline: 16px; } }
@media (max-width: 760px), (pointer: coarse) { .scene-rail__archive button { min-height: 44px; } }
</style>
