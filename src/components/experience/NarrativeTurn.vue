<script setup>
import { computed, ref } from 'vue'
import { tr } from '../../i18n/index.js'
import NarrativeBlock from './NarrativeBlock.vue'
import PromptPreviewPanel from '../agent/PromptPreviewPanel.vue'
import { openPromptPreview, promptPreviewKey } from '../../composables/usePromptPreview.js'
import WorkbenchIcon from '../workbench/WorkbenchIcon.vue'
import { speakerToneOf, speakerGroupMarkers } from '../../services/experience/experienceSpeakerTone'

const props = defineProps({
  canRenarrate: Boolean,
  message: { type: Object, required: true },
  index: { type: Number, required: true },
  blocks: { type: Array, default: () => [] },
  editing: { type: Boolean, default: false },
  opening: { type: Boolean, default: false },
  showTurnSpeaker: { type: Boolean, default: false },
  turnSpeaker: { type: String, default: '' },
  compressionComplete: { type: Boolean, default: false },
  canEdit: { type: Boolean, default: true },
  canCollectWriting: { type: Boolean, default: false },
  renderContent: { type: Function, required: true },
  replyVariants: { type: Object, default: null },
  branchBusy: Boolean,
  // C4：该 assistant 消息是否有多段续接（显示"撤销本次续接"按钮）
  canUndoExtension: { type: Boolean, default: false }
})

const emit = defineEmits(['body-click', 'editor-keydown', 'save-edit', 'replay-edit', 'cancel-edit', 'edit', 'delete', 'regenerate', 'renarrate', 'switch-candidate', 'undo-extension', 'collect-writing'])

// U4：按 block 顺序预计算 tone 与连续 speaker 组（组首显示姓名/组尾节奏）
const blockMeta = computed(() => {
  const tones = props.blocks.map((block) => speakerToneOf({ ...block, role: props.message?.role }))
  const markers = speakerGroupMarkers(props.blocks)
  return props.blocks.map((_, index) => ({ tone: tones[index], ...markers[index] }))
})

// M3：触屏不常驻显示消息操作 —— 点消息主体显示一次性操作入口
const actionsOpen = ref(false)
const promptPreviewOpen = computed(() => Boolean(props.message.promptSnapshotKey) && promptPreviewKey.value === props.message.promptSnapshotKey)
const isCoarsePointer = () => (
  typeof window !== 'undefined'
  && window.matchMedia?.('(hover: none), (pointer: coarse)').matches
)

function handleBodyClick(event) {
  emit('body-click', event)
  if (event?.target?.closest?.('button, a, .mechanism-trigger, [data-inline-type], textarea, input')) return
  if (isCoarsePointer()) actionsOpen.value = !actionsOpen.value
}

function shouldShowBlockSpeaker(block, index) {
  if (!block?.speaker) return false
  return blockMeta.value[index]?.speakerGroupStart ?? index === 0
}
</script>

<template>
  <div class="prose" :class="[`prose--${message.role || 'assistant'}`, `prose--${message.role || 'assistant'}-role`, { 'compression-complete': compressionComplete, 'prose--opening': opening, 'prose--editing': editing }]" :data-global-index="index" :data-message-id="message.id" :data-role="message.role">
    <span v-if="showTurnSpeaker" class="prose__speaker" :class="`prose__speaker--${message.role || 'assistant'}`">{{ turnSpeaker }}</span><span v-if="showTurnSpeaker" class="prose__sep" aria-hidden="true">&emsp;</span>
    <span v-if="editing" class="prose__editor" contenteditable="true" spellcheck="false" :data-editing-index="index" @keydown="$emit('editor-keydown', $event)" @click.stop></span>
    <div v-else class="prose__body" @click="handleBodyClick($event)">
      <NarrativeBlock
        v-for="(block, blockIndex) in blocks"
        :key="block.id || `${index}-${blockIndex}`"
        :block="block"
        :show-speaker="shouldShowBlockSpeaker(block, blockIndex)"
        :speaker-tone="blockMeta[blockIndex]?.tone || 'neutral'"
        :speaker-group-start="blockMeta[blockIndex]?.speakerGroupStart || false"
        :speaker-group-end="blockMeta[blockIndex]?.speakerGroupEnd || false"
        :render-content="renderContent"
      />
    </div>
    <span v-if="editing" class="prose__edit-actions">
      <button v-if="canRenarrate" type="button" class="tavern-btn" :disabled="branchBusy" @click="$emit('replay-edit')">换输入重跑</button>
      <button type="button" class="tavern-btn primary" @click="$emit('save-edit')">保存修改</button>
      <button type="button" class="tavern-btn" @click="$emit('cancel-edit')">取消</button>
    </span>
    <details v-if="!editing && canEdit" class="prose__actions" :class="{ 'is-tapped': actionsOpen }" @click.stop>
      <summary class="prose__actions-trigger" aria-label="消息操作" title="消息操作">
        <WorkbenchIcon name="more" :size="15" />
      </summary>
      <span class="prose__actions-menu">
        <button v-if="canCollectWriting" type="button" class="prose__action prose__action--collect" @click="$emit('collect-writing')">收进稿件</button>
        <button type="button" class="prose__action" title="编辑内容" aria-label="编辑内容" @click="$emit('edit')"><WorkbenchIcon name="pencil" :size="13" /></button>
        <button v-if="message.role === 'assistant' && message.promptSnapshotKey" type="button" class="prose__action" :title="tr('查看本轮提示词')" :aria-label="tr('查看本轮提示词')" @click="openPromptPreview(message.promptSnapshotKey)"><WorkbenchIcon name="search" :size="13" /></button>
        <button v-if="canUndoExtension" type="button" class="prose__action prose__action--undo" title="撤销本次续接" aria-label="撤销本次续接" @click="$emit('undo-extension')"><WorkbenchIcon name="undo-extension" :size="13" /></button>
        <button type="button" class="prose__action prose__action--delete" title="删除" aria-label="删除消息" @click="$emit('delete')"><WorkbenchIcon name="trash" :size="13" /></button>
        <button v-if="canRenarrate" type="button" class="prose__action" :title="tr('只重写叙述')" :aria-label="tr('只重写叙述')" :disabled="branchBusy" @click="$emit('renarrate')"><WorkbenchIcon name="edit" :size="13" /></button>
        <button v-if="message.role === 'user'" type="button" class="prose__action prose__action--regen" :title="tr('另开分支重跑')" :aria-label="tr('另开分支重跑')" :disabled="branchBusy" @click="$emit('regenerate')"><WorkbenchIcon name="refresh" :size="13" /></button>
      </span>
    </details>
    <nav v-if="replyVariants && !editing" class="prose__variants" :aria-label="tr('本轮回复分支')">
      <button type="button" :aria-label="tr('上一个回复分支')" :disabled="branchBusy || replyVariants.index === 0" @click="$emit('switch-candidate', -1)"><WorkbenchIcon name="arrow-left" :size="14" /></button>
      <span aria-live="polite">{{ replyVariants.index + 1 }} / {{ replyVariants.branches.length }}</span>
      <button type="button" :aria-label="tr('下一个回复分支')" :disabled="branchBusy || replyVariants.index === replyVariants.branches.length - 1" @click="$emit('switch-candidate', 1)"><WorkbenchIcon name="arrow-right" :size="14" /></button>
    </nav>
    <PromptPreviewPanel v-if="promptPreviewOpen" :snapshot-key="message.promptSnapshotKey" />
  </div>
</template>

<style>
.prose__variants { display: flex; align-items: center; gap: 4px; margin-top: 5px; color: var(--text-secondary); font: 12px/1 var(--font-sans); font-variant-numeric: tabular-nums; }
.prose__variants button { display: inline-grid; place-items: center; width: 28px; height: 28px; padding: 0; border: 0; border-radius: var(--radius-control); background: transparent; color: inherit; cursor: pointer; }
.prose__variants button:not(:disabled):hover { background: var(--nav-hover); }
.prose__variants button:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.prose__variants button:disabled { opacity: .4; cursor: default; }
@media (max-width: 760px), (pointer: coarse) { .prose__variants button { width: 44px; height: 44px; } }

.prose {
  position: relative;
}

.prose--editing {
  padding: 10px 12px 12px;
  border-top: 1px solid color-mix(in srgb, var(--archive-ink-soft) 16%, transparent);
  border-bottom: 1px solid color-mix(in srgb, var(--archive-ink-soft) 16%, transparent);
  background: linear-gradient(
    100deg,
    color-mix(in srgb, var(--archive-olive) 5%, var(--archive-paper-soft)),
    color-mix(in srgb, var(--archive-paper-soft) 52%, transparent) 76%,
    transparent
  );
}

.prose--editing::before {
  content: "";
  position: absolute;
  top: -1px;
  left: 12px;
  width: 36px;
  height: 2px;
  background: color-mix(in srgb, var(--archive-rose) 64%, var(--archive-gold-soft));
}

.prose__editor {
  display: block;
  box-sizing: border-box;
  width: 100%;
  min-height: 3.2em;
  padding: 8px 10px;
  border: 1px solid color-mix(in srgb, var(--archive-ink-soft) 20%, transparent);
  border-radius: 2px;
  outline: none;
  background: color-mix(in srgb, var(--archive-paper-soft) 82%, transparent);
  color: var(--archive-ink);
  caret-color: var(--archive-olive-strong);
  font: inherit;
  line-height: inherit;
  text-indent: 0;
  white-space: pre-wrap;
  word-break: break-word;
  transition: border-color 0.16s ease, background 0.16s ease, box-shadow 0.16s ease;
}

.prose__editor:focus {
  border-color: color-mix(in srgb, var(--archive-olive) 56%, var(--archive-ink-soft));
  background: color-mix(in srgb, var(--archive-paper-soft) 94%, transparent);
  box-shadow: 3px 0 0 color-mix(in srgb, var(--archive-rose) 34%, transparent) inset;
}

.prose__edit-actions {
  display: flex;
  justify-content: flex-end;
  gap: 7px;
  margin-top: 8px;
}

.prose__edit-actions .tavern-btn {
  min-height: 30px;
  padding: 3px 13px;
  border: 1px solid color-mix(in srgb, var(--archive-ink-soft) 24%, transparent);
  border-radius: 2px;
  background: color-mix(in srgb, var(--archive-paper-soft) 82%, transparent);
  color: color-mix(in srgb, var(--archive-ink) 84%, var(--archive-ink-soft));
  font-family: var(--font-sans, sans-serif);
  font-size: 12px;
  font-weight: 650;
  line-height: 1;
  cursor: pointer;
}

.prose__edit-actions .tavern-btn.primary {
  border-color: var(--archive-olive-strong);
  background: var(--archive-olive-strong);
  color: var(--archive-paper-soft);
}

.prose__edit-actions .tavern-btn:hover,
.prose__edit-actions .tavern-btn:focus-visible {
  border-color: var(--archive-olive);
  outline: none;
}

.prose__edit-actions .tavern-btn.primary:hover,
.prose__edit-actions .tavern-btn.primary:focus-visible {
  background: color-mix(in srgb, var(--archive-olive-strong) 86%, var(--archive-ink));
}

.prose__actions {
  position: absolute;
  top: -2px;
  right: -28px;
  z-index: var(--z-stage-cta);
  margin: 0;
  padding: 0;
  border: 0;
  background: transparent;
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.18s ease;
}

.prose:hover .prose__actions,
.prose__actions:focus-within,
.prose__actions[open] {
  opacity: 1;
  pointer-events: auto;
}

.prose__actions-trigger {
  width: 24px;
  height: 24px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: 0;
  background: transparent;
  color: color-mix(in srgb, var(--archive-ink-soft) 64%, transparent);
  list-style: none;
  cursor: pointer;
}

.prose__actions-trigger::-webkit-details-marker {
  display: none;
}

.prose__actions-menu {
  position: absolute;
  top: 26px;
  right: 0;
  display: inline-flex;
  gap: 3px;
  padding: 4px;
  /* U4：borderless more menu —— 菜单表面只留轻投影，动作项无逐项描边 */
  border: 0;
  background: var(--surface-workbench-raised, var(--archive-paper-soft));
  box-shadow: var(--shadow-workbench, 0 8px 20px var(--shadow));
}

.prose__action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 3px;
  background: transparent;
  color: color-mix(in srgb, var(--archive-ink) 60%, transparent);
  cursor: pointer;
  transition: color 0.15s ease, background-color 0.15s ease;
}

.prose__action--collect {
  width: auto;
  padding-inline: 9px;
  white-space: nowrap;
  font-size: 12px;
}

.prose__action:hover,
.prose__action:focus-visible {
  color: var(--archive-olive-strong);
  border-color: var(--archive-gold);
  background: var(--archive-paper);
  outline: none;
}

.prose__action--delete:hover,
.prose__action--delete:focus-visible {
  color: color-mix(in srgb, var(--archive-rose) 80%, var(--archive-ink));
  border-color: color-mix(in srgb, var(--archive-rose) 50%, transparent);
}

.prose__action--regen {
  color: color-mix(in srgb, var(--archive-olive) 80%, var(--archive-ink));
}

@media (max-width: 1100px) {
  .prose__actions {
    right: 0;
  }
}

@media (hover: none), (pointer: coarse) {
  /* M3：触屏不常驻显示消息操作 —— 点消息主体后显示一次性入口 */
  .prose__actions {
    opacity: 0;
    pointer-events: none;
  }

  .prose__actions.is-tapped,
  .prose__actions:focus-within,
  .prose__actions[open] {
    opacity: 1;
    pointer-events: auto;
  }
}

@media (prefers-reduced-motion: reduce) {
  .prose__editor,
  .prose__actions,
  .prose__action {
    transition: none;
  }
}
</style>
