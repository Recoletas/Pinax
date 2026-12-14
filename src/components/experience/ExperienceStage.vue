<template>
  <div class="game-page" :class="`reading-profile--${readingProfile}`" :style="readingProfileVars">
    <!-- Two-region reading workspace: record flow plus on-demand dossier. -->
    <div class="ws-layout">
      <ExperienceSessionHeader
        v-if="!showSessionPicker"
        v-model:reading-profile="readingProfile"
        :current-session-label="currentSessionLabel"
        :session-title-tooltip="sessionTitleTooltip"
        :codex-open="codexSheetOpen"
        :has-selected-worldbook="hasSelectedWorldbook"
        :sources-enabled="Boolean(contentWorkspace && !props.onlineSession && experienceWorldbookId)" @open-sources="openExperienceSources"
        @open-session="showSessionPicker = true"
        @open-codex="openCodexFromHeader"
        :advisor-enabled="showExperienceWorkChrome" @open-advisor="openAdvisorFromAction"
      />
      <main
        v-if="!showSessionPicker"
        class="ws-center-stage"
        :class="{ 'ws-center-stage--active': gameStore.messages.length > 0 }"
        aria-label="记录流"
      >
        <!-- UI-E13-BIG1: local demo banner — shown when isDemoMode
             (no real messages yet). It remains useful alongside a
             configured provider: the buttons are offline-only, while
             the input surface can still use the configured AI.
             script + 继续 / 切场景 buttons that don't depend on AI.
             When the user clicks 继续, useLocalDemo.applyLocalAction
             returns a synthetic event payload; Experience.vue calls
             handleLocalDemoEvent to push it into gameStore.messages
             so GamePanel re-renders the same chat surface. -->
        <section
          v-if="meta.isDemoMode"
          class="ws-demo-banner"
          aria-label="本地演示场景"
        >
          <div class="ws-demo-banner__head">
            <span class="ws-demo-banner__kicker">本地演示</span>
            <span class="ws-demo-banner__scene">{{ demoSceneTitle }}</span>
            <span class="ws-demo-banner__step">{{ demoStepLabel }}</span>
          </div>
          <p class="ws-demo-banner__hint">{{ demoBannerHint }}</p>
          <div class="ws-demo-banner__actions">
            <button class="action-btn control-primary" type="button" @click="handleLocalDemoEvent('continue')">继续</button>
            <button class="action-btn control-quiet" type="button" @click="handleLocalDemoEvent('scene')">切场景</button>
          </div>
        </section>
        <!-- UI-E10-CLEAN: .scene-stage__indicator sticky indicator deleted
             2026-06-22 — was v-if gated on sceneIndicatorVisible (total > 0),
             so the orientation the user needed in 0-message empty state
             was missing. UI-E11 (workstation) replaces with an always-on
             topstrip. -->
        <GamePanel
          @show-inline-detail="handleInlineDetail"
          @quick-action="handleQuickAction"
          @collect-writing="openWritingCollectDialog"
        />
        <p v-if="experienceSourceStatus" class="experience-source-status" role="status">{{ experienceSourceStatus }}</p>
        <NarrativeAgentStatus :status="visibleNarrativeAgentStatus" @retry="retryNarrativeGeneration" />
        <!-- C 线跑团：归档状态/已检定待回应/起团模式单挂载点 -->
        <RoleplayWorkspaceBar />
        <InputArea
          :auto-advance="autoAdvanceEnabled"
          :auto-advance-available="canUseAutoAdvance"
          :auto-advance-pending="autoAdvancePending"
          @send="handleSend"
          @manual-input="handleManualInput"
          @toggle-auto-advance="toggleAutoAdvance"
        />
      </main>
      <button
        v-if="!showSessionPicker && codexSheetOpen"
        class="ws-codex-backdrop"
        type="button"
        aria-label="关闭现场"
        @click="closeCodexSheet"
      ></button>
      <aside
        v-if="!showSessionPicker"
        id="experience-codex"
        ref="codexSheetRef"
        class="ws-right-rail"
        :class="{ 'is-mobile-open': codexSheetOpen }"
        :tabindex="codexSheetOpen ? -1 : undefined"
        aria-label="当前现场"
      >
        <ContourField density="narrative" entry="right" />
        <header class="ws-dossier-bar">
          <span class="ws-dossier-bar__label">当前现场</span>
          <button v-if="codexSheetOpen" class="ws-dossier-bar__close control-icon" type="button" aria-label="关闭现场" @click="closeCodexSheet">×</button>
          <button
            class="ws-dossier-bar__quick-cta"
            type="button"
            :disabled="meta.isDemoMode"
            :title="meta.isDemoMode ? '本地演示中，无需记录' : '快速记一段速记'"
            :aria-disabled="meta.isDemoMode.toString()"
            aria-label="打开速记面板"
            @click="quickNoteOpen = true"
          >速记</button>
        </header>
        <ExperienceSceneRail :demo-scene="meta.isDemoMode ? meta.demoScene : null" @open-detail="openCodexDetail" />
      </aside>
      <SessionPicker
        v-if="showSessionPicker"
        :status-message="experienceSourceStatus"
        :busy="isStarting || gameStore.isLoading" :scope-worldbook-id="props.workspaceEmbedded ? String(route.query.worldbookId || '') : ''"
        :worldbooks="props.workspaceEmbedded ? worldStore.worldbooksIndex.filter(world => world.id === route.query.worldbookId) : worldStore.worldbooksIndex"
        :selected-worldbook-id="sessionPickerWorldbookId"
        @select="handleSessionSelect"
        @update:selected-worldbook-id="sessionPickerWorldbookId = $event"
        @create="handleSessionCreate"
        @delete="handleSessionDelete"
        @close="showSessionPicker = false"
      />
    </div>

    <!-- K3: floating quick-notes-rail removed — the dossier hero 速记
         CTA in the right rail now owns this action, so the fixed
         floating button (which fought with the topstrip + the dossier
         hero) is gone. toggleQuickNoteWorkspace just sets
         quickNoteOpen=true, same effect. -->

    <Transition name="modal-fade">
      <div v-if="quickNoteOpen" class="quick-note-workspace-overlay" @click.self="quickNoteOpen = false">
        <Transition name="modal-scale" appear>
          <section class="quick-note-workspace">
            <FolioSurface as="div" variant="paper" :decorated="false" class="quick-note-workspace-header-wrap">
              <header class="quick-note-workspace-header">
                <div>
                  <div class="quick-note-workspace-kicker">体验素材</div>
                  <h3 class="quick-note-workspace-title">速记与对话导入</h3>
                </div>
                <button class="quick-note-close control-icon" type="button" @click="quickNoteOpen = false" aria-label="关闭速记面板">×</button>
              </header>
            </FolioSurface>

            <div class="quick-note-workspace-body">
              <section class="quick-note-editor-panel">
                <div class="quick-note-panel-head">
                  <span>速记</span>
                  <select v-model="narrativeAssetKind" class="quick-note-kind-select">
                    <option v-for="kind in narrativeAssetKinds" :key="kind.value" :value="kind.value">
                      {{ kind.label }}
                    </option>
                  </select>
                </div>
                <textarea
                  v-model="quickNoteDraft"
                  class="quick-note-workspace-input"
                  placeholder="随手记一段体验片段、设定、人物变化或正文候选..."
                  @input="handleQuickNoteInput"
                ></textarea>
                <div class="quick-note-workspace-actions">
                  <button class="action-btn control-primary" type="button" @click="saveQuickNoteAsAsset">保存素材</button>
                  <button class="action-btn control-quiet" type="button" @click="clearQuickNoteDraft">清空</button>
                </div>
              </section>

              <aside class="quick-note-dialogue-panel">
                <div class="quick-note-panel-head">
                  <span>对话段</span>
                  <button class="action-btn control-quiet" type="button" @click="toggleQuickNoteImport">
                    {{ quickNoteImportOpen ? '关闭选择' : '选择模式' }}
                  </button>
                </div>
                <div v-if="dialoguePanelMessages.length" class="quick-note-message-list">
                  <label
                    v-for="item in dialoguePanelMessages"
                    :key="item.index"
                    class="quick-note-message-item"
                    :class="{ active: gameStore.quickNoteSelectedMessageIndexes.includes(item.index) }"
                  >
                    <input
                      type="checkbox"
                      :checked="gameStore.quickNoteSelectedMessageIndexes.includes(item.index)"
                      @change="gameStore.toggleQuickNoteMessageSelection(item.index)"
                    />
                    <span class="quick-note-message-copy">
                      <span class="quick-note-message-meta">{{ item.label }}</span>
                      <span class="quick-note-message-preview">{{ item.preview }}</span>
                    </span>
                  </label>
                </div>
                <div v-else class="quick-note-import-empty">当前还没有可导入的对话段。</div>
                <div class="quick-note-stat-grid">
                  <div class="quick-note-stat"><span>总段数</span><strong>{{ dialogueImportStats.totalCount }}</strong></div>
                  <div class="quick-note-stat"><span>已选</span><strong>{{ dialogueImportStats.selectedCount }}</strong></div>
                  <div class="quick-note-stat"><span>总字数</span><strong>{{ dialogueImportStats.totalWords }}</strong></div>
                  <div class="quick-note-stat"><span>已选字</span><strong>{{ dialogueImportStats.selectedWords }}</strong></div>
                </div>
                <div class="quick-note-workspace-actions">
                  <button
                    class="action-btn control-primary"
                    type="button"
                    :disabled="dialogueImportStats.selectedCount === 0"
                    @click="importSelectedDialogueSegments"
                  >导入速记</button>
                  <button
                    class="action-btn control-secondary"
                    type="button"
                    :disabled="dialogueImportStats.selectedCount === 0"
                    @click="saveSelectedDialogueSegmentsAsAsset"
                  >存为素材</button>
                  <button
                    class="action-btn control-quiet"
                    type="button"
                    :disabled="dialogueImportStats.selectedCount === 0"
                    @click="gameStore.clearQuickNoteMessageSelection"
                  >清空选择</button>
                </div>
                <div v-if="quickNoteStatus" class="quick-note-workspace-tip">{{ quickNoteStatus }}</div>
              </aside>
            </div>
          </section>
        </Transition>
      </div>
    </Transition>

    <Teleport to="body">
      <Transition name="modal-fade">
        <div
          v-if="writingCollectOpen"
          class="writing-collect-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="writing-collect-title"
          @click.self="closeWritingCollectDialog"
        >
          <section ref="writingCollectDialogRef" class="writing-collect-dialog" @keydown="trapWritingCollectFocus">
            <header>
              <div>
                <small>体验正文</small>
                <h2 id="writing-collect-title">收进稿件</h2>
              </div>
              <button ref="writingCollectCloseRef" type="button" class="control-icon" aria-label="关闭收进稿件" @click="closeWritingCollectDialog">×</button>
            </header>
            <p class="writing-collect-preview">{{ writingCollectMessage?.content }}</p>
            <template v-if="writingCollectBooks.length">
              <label>
                <span>作品</span>
                <select v-model="writingCollectBookId" aria-label="目标作品" @change="selectFirstWritingChapter">
                  <option v-for="book in writingCollectBooks" :key="book.id" :value="book.id">{{ book.title || book.name || '未命名作品' }}</option>
                </select>
              </label>
              <label>
                <span>章节</span>
                <select v-model="writingCollectChapterId" aria-label="目标章节">
                  <option v-for="chapter in writingCollectChapters" :key="chapter.id" :value="chapter.id">{{ chapter.title || chapter.name || '未命名章节' }}</option>
                </select>
              </label>
            </template>
            <p v-else class="writing-collect-empty">还没有可接收正文的章节。<RouterLink :to="{ name: 'writing' }">去写作页创建</RouterLink></p>
            <p v-if="writingCollectStatus" class="writing-collect-status" role="status">{{ writingCollectStatus }}</p>
            <footer>
              <button type="button" class="control-quiet" @click="closeWritingCollectDialog">取消</button>
              <button
                v-if="!writingCollectSucceeded"
                type="button"
                class="control-primary"
                :disabled="!writingCollectChapterId"
                @click="confirmWritingCollect"
              >收进稿件</button>
              <RouterLink v-else :to="{ name: 'writing' }">去写作页查看</RouterLink>
            </footer>
          </section>
        </div>
      </Transition>
    </Teleport>

    <Character v-if="showCharacter" @close="showCharacter = false" />

    <!-- UI-E18: codex detail drawer — central detail surface for the
         3 right-rail sections (人物 / 地点 / 事件). Each codex rail
         summary emits `open-detail` with its section key; Experience
         renders the FULL component (no rail-mode) inside this drawer
         so all original fields stay editable. Detail lives behind a
         deliberate open — the right rail never auto-expands into a
         full editor. -->
    <Teleport to="body">
      <Transition name="modal-fade">
        <div
          v-if="codexDetailSection"
          class="ws-codex-detail-overlay"
          role="dialog"
          aria-modal="true"
          :aria-label="codexDetailLabel"
          @click.self="closeCodexDetail"
        >
          <Transition name="modal-scale" appear>
            <section class="ws-codex-detail-panel" :data-section="codexDetailSection">
              <header class="ws-codex-detail-header">
                <span class="ws-codex-detail-kicker">会话档案</span>
                <h2 class="ws-codex-detail-title">{{ codexDetailLabel }}</h2>
                <button
                  type="button"
                  ref="codexDetailCloseRef" class="ws-codex-detail-close control-icon"
                  aria-label="关闭详情"
                  @click="closeCodexDetail"
                >×</button>
              </header>
              <div class="ws-codex-detail-body">
                <TimeSettings
                  v-if="codexDetailSection === 'time'"
                  inline
                  hide-close
                  @close="closeCodexDetail"
                />
                <StatusBar
                  v-else-if="codexDetailSection === 'characters'"
                />
                <GeographyPanel
                  v-else-if="codexDetailSection === 'locations'"
                />
                <QuestLog
                  v-else-if="codexDetailSection === 'events'"
                  @open-place="openPlaceContext"
                />
              </div>
            </section>
          </Transition>
        </div>
      </Transition>
    </Teleport>

    <!-- 机制面板 -->
    <MechanismPanel
      :visible="showMechanismPanel"
      :mechanismType="gameStore.activeMechanism"
      :context="gameStore.mechanismContext"
      :playerCharacter="gameStore.playerCharacter"
      :recentMessages="mechanismRecentMessages"
      :worldId="gameStore.worldId"
      :gold="gameStore.player?.money || 100"
      @close="handleMechanismClose"
      @action="handleMechanismAction"
    />

    <!-- 里程碑事件弹窗 -->
    <MilestoneModal
      :visible="showMilestoneModal"
      :event="gameStore.milestoneEvent"
      @close="handleMilestoneClose"
    />

    <Transition name="mechanism-notice-fade">
      <button
        v-if="pendingMechanismNotice"
        class="mechanism-notice"
        type="button"
        @click="openMechanismFromNotice"
      >
        <span class="mechanism-notice-icon">⚡</span>
        <span class="mechanism-notice-copy">
          <strong>{{ pendingMechanismNotice.title }}</strong>
          <span>{{ pendingMechanismNotice.preview }}</span>
        </span>
        <span class="mechanism-notice-action">点击查看</span>
      </button>
    </Transition>

    <GmPersonaLauncher
      v-if="showExperienceWorkChrome"
      caption="当场顾问"
      :pendingCount="pendingReminderVisible ? pendingReviewCount : 0"
      @open="openAdvisorFromAction"
    />

    <!-- 内联事件详情弹窗 -->
    <Teleport to="body">
      <Transition name="modal-fade">
        <div v-if="inlineDetail" class="inline-detail-overlay" @click.self="closeInlineDetail">
          <Transition name="modal-scale" appear>
            <FolioSurface as="div" variant="chrome" :decorated="false">
              <div class="inline-detail-card">
                <header class="inline-detail-header">
                  <span class="inline-detail-icon">{{ inlineDetail.type === 'dialogue' ? '💬' : '📦' }}</span>
                  <span class="inline-detail-title">{{ inlineDetail.type === 'dialogue' ? '对话详情' : '物品信息' }}</span>
                  <button class="inline-detail-close control-icon" type="button" @click="closeInlineDetail">×</button>
                </header>
                <div class="inline-detail-body">
                  <template v-if="inlineDetail.type === 'dialogue'">
                    <p class="inline-detail-content">"{{ inlineDetail.content }}"</p>
                    <div class="inline-detail-hint">点击其他区域关闭</div>
                  </template>
                  <template v-else-if="inlineDetail.type === 'item'">
                    <p class="inline-detail-content">{{ inlineDetail.content }}</p>
                    <div class="inline-detail-actions">
                      <button class="action-btn control-primary" type="button" @click="collectItem(inlineDetail.content)">收入背包</button>
                    </div>
                  </template>
                </div>
              </div>
            </FolioSurface>
          </Transition>
        </div>
      </Transition>
    </Teleport>

    <AdvisorPanel
      v-if="showExperienceWorkChrome"
      :isOpen="advisorOpen"
      :messages="advisorMessages"
      :results="advisorResults"
      :loading="advisorLoading"
      :quickQuestions="experienceAdvisorActions"
      :notice="consistencyNotice"
      :emptyText="'当场顾问只读取当前回合、地点历史、相关角色、精简记忆与未决线索。'"
      @close="closeAdvisor"
      @ask="handleAskAdvisor"
      @dismiss-result="dismissResult($event.id)"
    />
  </div>
</template>

<script setup>
import { computed, nextTick, onMounted, onUnmounted, proxyRefs, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useGameStore } from '../../stores/gameStore'
import { useWorldStore } from '../../stores/worldStore'
import { useAdvisor } from '../../composables/useAdvisor'
import {
  AdvisorPanel,
  Character,
  ContourField,
  FolioSurface,
  GamePanel,
  GeographyPanel,
  GmPersonaLauncher,
  InputArea,
  MechanismPanel,
  MilestoneModal,
  NarrativeAgentStatus,
  QuestLog,
  ExperienceSceneRail,
  SessionPicker,
  StatusBar,
  TimeSettings,
  ExperienceSessionHeader
} from './experiencePageComponents.js'
import { getItem, setItem, STORAGE_KEYS } from '../../composables/useStorage'
import { useTipState } from '../../composables/useTipState'
import { useExperienceReadingPreferences } from '../../composables/useExperienceReadingPreferences'
import RoleplayWorkspaceBar from './roleplay/RoleplayWorkspaceBar.vue'
import { buildScopedMemoryRecallContext } from '../../services/memory/memoryCandidates'
import { buildExperienceAgentContext } from '../../services/agents/experienceAgentContext'
import { validateExperienceAgentResult } from '../../services/agents/experienceAgentResults'
import { createAuthoringTaskDispatcher } from '../../services/agents/authoring/authoringTaskDispatcher'
import { useBodyScrollLock } from '../../composables/useBodyScrollLock'
import { useWorkstationMeta } from '@/composables/useWorkstationMeta'
import {
  applyOnlineNarrativeCompletion,
  applyOnlineRuntimePatch,
  buildOnlineRuntimePatch
} from '../../services/experience/onlineExperienceBridge'
import { useExperienceAutoAdvance } from '../../composables/useExperienceAutoAdvance.js'
import { useExperienceCodexWorkspace } from '../../composables/useExperienceCodexWorkspace.js'
import { useExperienceSessionWorkflow } from '../../composables/useExperienceSessionWorkflow.js'
import { useExperienceQuickCapture } from '../../composables/useExperienceQuickCapture.js'

const props = defineProps({
  onlineSession: { type: Object, default: null },
  workspaceEmbedded: Boolean,
  workspaceActive: { type: Boolean, default: true }
})

const emit = defineEmits(['workspace-resource'])
const gameStore = useGameStore()
defineExpose({ canCloseWorkspace: () => !gameStore.isLoading && !isStarting.value, getWorkspaceTaskSummary: () => gameStore.isLoading || isStarting.value ? { label: '跑团生成中', icon: 'adventure' } : null })
const experienceSourceStatus = ref('')
const worldStore = useWorldStore()
const router = useRouter()
const route = useRoute()
const tip = useTipState()
// G1.4.10 R1: reading profile / measure / zoom reverse-compensation moved to
// a single composable. The composable reads uiZoom from themeStore so the
// emitted --experience-prose-size = physicalFontSize / uiZoom, keeping the
// rendered font at 17.5px even under global zoom 0.85. CSS owners is now
// `src/styles/experience-reading.css` owns the reading-plane geometry.
const { profileName: readingProfile, cssVars: readingProfileVars } = useExperienceReadingPreferences()
// UI-E11-A: workstation topstrip / left rail / right rail all read from
// this single source of truth. Replaces the 6 record-folio computeds
// (recordCaseNo / recordVolume / recordTime / recordCharacters /
// recordLocation / recordObjective) that previously drove the deleted
// 6-cell record-folio band.
const meta = proxyRefs(useWorkstationMeta())
const {
  advisorOpen,
  advisorMessages,
  advisorResults,
  advisorLoading,
  pendingReviewCount,
  pendingReminderVisible,
  consistencyNotice,
  askAdvisor,
  dismissResult,
  openAdvisor: openAdvisorPanel,
  closeAdvisor
} = useAdvisor({
  resultValidator(result, { task }) {
    return validateExperienceAgentResult(result, {
      taskType: task.taskType,
      allowedCandidateIds: task.target?.allowedCandidateIds,
      allowedEvidenceRefs: task.target?.allowedEvidenceRefs
    })
  }
})
const activeWorldbook = computed(() => worldStore.activeWorldbook || null)
const hasSelectedWorldbook = computed(() => Boolean(selectedWorldbookId.value && activeWorldbook.value))
const showExperienceWorkChrome = computed(() => hasUserActionMessages.value)
const hasUserActionMessages = computed(() => {
  return (gameStore.messages || []).some((message) => (message.role || message.type) === 'user')
})

// Phase C3: Experience 首次访问 → 弹 "试试联机 + 其他页面" tip
// 标记写入 STORAGE_KEYS.EXPERIENCE_FIRST_VISIT (避免与 EXPERIENCE_READING_PROFILE 冲突)
function markFirstVisitIfNeeded() {
  const visited = getItem(STORAGE_KEYS.EXPERIENCE_FIRST_VISIT)
  if (visited || meta.isDemoMode || !gameStore.messages.length) return
  setItem(STORAGE_KEYS.EXPERIENCE_FIRST_VISIT, { at: Date.now() })
  if (!tip.isSeen('experience-online-features')) {
    // 推迟 600ms, 让页面渲染稳定后再弹
    setTimeout(() => {
      tip.showTip({
        id: 'experience-online-features',
        title: '试试联机 + 其他页面',
        body: '右上角可以拉盟友/AI 协作者; 左侧抽屉切换 世界书 / 写作 / 素材 / 画布。',
        variant: 'welcome',
        autoHide: true
      })
    }, 600)
  }
}

// Phase C4: 用户首次发消息 → 弹 "记忆已激活" tip
let firstMessageWatchInstalled = false
function installFirstMessageWatch() {
  if (firstMessageWatchInstalled) return
  firstMessageWatchInstalled = true
  watch(hasUserActionMessages, (newV, oldV) => {
    if (oldV === false && newV === true && !tip.isSeen('memory-first-message')) {
      setTimeout(() => {
        tip.showTip({
          id: 'memory-first-message',
          title: '记忆已激活',
          body: '我说的话会自动整理成记忆。可在左下角 记忆 按钮查看。',
          variant: 'success',
          autoHide: true
        })
      }, 1800)
    }
  })
}

  async function retryNarrativeGeneration() {
    if (props.onlineSession || gameStore.isLoading) return
    // P1-4：重试消费 pendingDirectorNote（失败保留的导演注），不再丢失
    const pendingNote = gameStore.pendingDirectorNote || ''
    if (pendingNote) gameStore.pendingDirectorNote = null
    await gameStore.generateAIResponse({ directorNote: pendingNote })
  }
const isLocalDemoSequence = computed(() => {
  const messages = gameStore.messages || []
  return messages.length === 0 || messages.every((message) => message?.source === 'local-demo')
})

// R-X1：四个会话域 owner（状态/动作/清理一起迁出；页面只装配注入）
const experienceWorkflow = useExperienceSessionWorkflow({
  gameStore, worldStore, route, router,
  onlineSession: props.onlineSession,
  workspaceEmbedded: props.workspaceEmbedded,
  workspaceActive: computed(() => props.workspaceActive),
  notifySourceStatus: (message) => { experienceSourceStatus.value = message },
  notifyWorkspaceResource: resource => emit('workspace-resource', resource),
  buildOnlineRuntimePatch,
  applyOnlineRuntimePatch,
  applyOnlineNarrativeCompletion
})
const {
  contentWorkspace, experienceWorldbookId, openExperienceSources,
  showSessionPicker, isStarting, selectedWorldbookId, sessionPickerWorldbookId,
  handleSessionSelect, handleSessionCreate, handleSessionDelete,
  visibleNarrativeAgentStatus,
  bindOnlineSession, disposeOnlineSession
} = experienceWorkflow
const autoAdvance = useExperienceAutoAdvance({ workspaceActive: computed(() => props.workspaceActive && (props.workspaceEmbedded || contentWorkspace?.state.primaryVisible !== false)), gameStore, onlineSession: props.onlineSession, isStarting, isLocalDemoSequence, handleSend, handleLocalDemoEvent })
const {
  autoAdvanceEnabled, autoAdvancePending, canUseAutoAdvance,
  toggleAutoAdvance, handleManualInput, stopAutoAdvance
} = autoAdvance
const codexWorkspace = useExperienceCodexWorkspace({
  gameStore, router,
  overlayEscape: () => {
    if (writingCollectOpen.value) { closeWritingCollectDialog(); return true }
    if (inlineDetail.value) { closeInlineDetail(); return true }
    return false
  },
  closeQuickNoteImport: () => quickCapture.closeQuickNoteImport(),
  closeAdvisor,
  isQuickNoteOpen: () => quickCapture.isQuickNoteOpen(),
  closeQuickNote: () => quickCapture.closeQuickNote()
})
const {
  codexSheetOpen, codexTriggerRef, codexSheetRef, codexDetailSection, codexDetailCloseRef,
  codexDetailLabel, openCodexSheet, closeCodexSheet, handleCodexKeydown,
  openCodexDetail, openPlaceContext, closeCodexDetail
} = codexWorkspace
function openCodexFromHeader(event) {
  codexTriggerRef.value = event?.currentTarget || null
  openCodexSheet()
}
const quickCapture = useExperienceQuickCapture({ gameStore, advisorOpen, closeAdvisor, selectedWorldbookId })
const {
  quickNoteOpen, quickNoteDraft, quickNoteStatus, quickNoteImportOpen,
  narrativeAssetKind, narrativeAssetKinds, dialogueImportStats,
  handleQuickNoteInput, toggleQuickNoteImport,
  importSelectedDialogueSegments, saveQuickNoteAsAsset, saveSelectedDialogueSegmentsAsAsset,
  clearQuickNoteDraft,
  writingCollectOpen, writingCollectDialogRef, writingCollectCloseRef,
  writingCollectMessage, writingCollectBooks,
  writingCollectBookId, writingCollectChapterId, writingCollectStatus,
  writingCollectSucceeded, writingCollectChapters,
  openWritingCollectDialog, closeWritingCollectDialog,
  trapWritingCollectFocus, confirmWritingCollect
} = quickCapture

watch(showSessionPicker, (open) => {
  if (open && codexSheetOpen.value) closeCodexSheet({ restoreFocus: false })
  if (open) stopAutoAdvance()
  if (open) {
    sessionPickerWorldbookId.value = selectedWorldbookId.value || worldStore.activeWorldbookId || ''
  }
})
const currentSessionLabel = computed(() => {
  const sid = gameStore.currentSessionId
  if (!sid) return '无会话'
  const s = gameStore.sessions.find(s => s.id === sid)
  return s?.title || '未命名会话'
})
const sessionTitleTooltip = computed(() => {
  const s = gameStore.sessions.find(s => s.id === gameStore.currentSessionId)
  if (!s) return '切换或新建会话'
  const count = gameStore.sessions.length
  return `${s.title || '未命名会话'} · 共 ${count} 个会话`
})
const demoSceneTitle = computed(() => {
  return meta.demoScene?.title || meta.demoScene?.location || '本地演示'
})
const demoStepLabel = computed(() => {
  const total = Number(meta.demoEventsCount || 0)
  if (!total) return '0 / 0'
  return `${Number(meta.demoEventIndex || 0) + 1} / ${total}`
})
const demoBannerHint = computed(() => {
  if (meta.hasConfiguredAi) {
    return '当前是本地演示场景。下方按钮只推进示例, 不调用 AI; 在输入区发送内容即可使用已配置的文本模型。'
  }
  return '未配置可用的 AI 模型, 当前使用本地手动推进。下方按钮不依赖网络, 仅改写 localStorage 与当前会话。'
})

function handleQuickAction(action) {
  stopAutoAdvance()
  if (action === 'note') {
    quickNoteOpen.value = true
    return
  }
  if (action === 'continue' || action === 'scene') {
    if (meta.isDemoMode) {
      handleLocalDemoEvent(action)
      return
    }
    if (action === 'continue') {
      const input = document.querySelector('.ws-center-stage .input')
      if (input && typeof input.focus === 'function') {
        input.focus()
      }
      return
    }
    if (action === 'scene') {
      const chat = document.querySelector('.ws-center-stage .chat-container')
      if (chat && typeof chat.scrollTo === 'function') {
        chat.scrollTo({ top: 0, behavior: 'smooth' })
      }
      return
    }
  }
}

// UI-E13-BIG1: local demo event handler. Bridges useLocalDemo (which
// doesn't know about gameStore) and gameStore.messages (which GamePanel
// reads). The flow:
//   1. user clicks 继续 / 切场景 in the demo banner
//   2. applyLocalAction mutates useLocalDemo's sceneIndex / eventIndex
//      (persisted to localStorage)
//   3. buildEventMessage returns a synthetic event payload compatible
//      with the chat surface (role + content + timestamp)
//   4. gameStore.messages.push pushes it into the chat so GamePanel
//      re-renders. This is a pure-append push, no store schema
//      change (per E10 hard rules).
function handleLocalDemoEvent(action) {
  const event = meta.applyLocalAction(action)
  if (!event) return false
  const msg = meta.buildEventMessage(event)
  if (!msg) return false
  // gameStore doesn't have an explicit "append one message" method
  // that doesn't trigger an AI request, so we do it through the
  // existing save-current-session flow that handleSend uses. Read
  // the in-memory array, push, and persist.
  if (Array.isArray(gameStore.messages)) {
    gameStore.messages.push(msg)
    // Persist via the existing saveCurrentSession if it exists,
    // otherwise rely on the next user action to trigger a save.
    if (typeof gameStore.saveCurrentSession === 'function') {
      try { gameStore.saveCurrentSession() } catch { /* ignore */ }
    }
  }
  return true
}

function onWorkspaceCodexKeydown(event) { if (props.workspaceActive) handleCodexKeydown(event) }

onMounted(async () => {
  window.addEventListener('story-mechanism-ready', handleMechanismReady)
  window.addEventListener('keydown', onWorkspaceCodexKeydown)

  const { requestedSession, requestedMessageId } = await experienceWorkflow.bootstrapSessions()

  if (typeof gameStore.loadDialogueCharacters === 'function') {
    gameStore.loadDialogueCharacters()
  }

  bindOnlineSession()

  // Phase C3 + C4: Experience 首次访问 / 首次发消息 → 弹引导 tip
  markFirstVisitIfNeeded()
  installFirstMessageWatch()

  if (requestedSession && requestedMessageId) {
    await nextTick()
    const target = [...document.querySelectorAll('[data-message-id]')]
      .find((element) => element.dataset.messageId === requestedMessageId)
    if (target) target.scrollIntoView({ block: 'center' })
    else experienceSourceStatus.value = '来源消息已不可用'
  }
})

onUnmounted(() => {
  stopAutoAdvance({ abortRunning: true })
  window.removeEventListener('story-mechanism-ready', handleMechanismReady)
  window.removeEventListener('keydown', onWorkspaceCodexKeydown)
  clearMechanismNotice()
  disposeOnlineSession()
})

watch(() => worldStore.activeWorldbookId, (nextId) => {
  const normalized = nextId || ''
  if (selectedWorldbookId.value !== normalized) {
    selectedWorldbookId.value = normalized
  }
})

const authoringTaskDispatcher = createAuthoringTaskDispatcher()

const experienceAdvisorActions = computed(() => [
  {
    label: '生成下一步选项',
    question: '根据当前对话、地点历史、角色状态和未决线索，生成 2-3 个由玩家自行选择的下一步行动。',
    scope: 'experience',
    taskType: authoringTaskDispatcher.resolveTaskId('experience.next-actions'),
    disabled: !(gameStore.messages || []).length
  },
  {
    label: '审阅涌现候选',
    question: '审阅当前已有涌现候选，找出最符合当前对话、地点历史和角色状态的一项，并说明依据。',
    scope: 'experience',
    taskType: authoringTaskDispatcher.resolveTaskId('experience.emergence'),
    disabled: !(gameStore.emergenceCandidates || []).length
  }
])

function collectGameContext(taskType) {
  const runtimeState = gameStore.getRuntimeSnapshot()
  const query = (gameStore.messages || [])
    .slice(-4)
    .map((message) => String(message?.cleanContent || message?.content || ''))
    .join(' ')
  const memoryRecall = buildScopedMemoryRecallContext({
    projectId: worldStore.activeWorldbookId || '',
    sessionId: gameStore.currentSessionId || '',
    query,
    limitPerScope: 3,
    maxItemChars: 180
  })
  return buildExperienceAgentContext({
    taskType,
    worldbook: worldStore.activeWorldbook,
    runtimeState,
    messages: gameStore.messages,
    memoryRecall,
    projectId: worldStore.activeWorldbookId || '',
    sessionId: gameStore.currentSessionId || ''
  })
}

async function handleAskAdvisor(input) {
  const action = typeof input === 'string'
    ? {
        label: input,
        question: input,
        scope: 'experience',
        taskType: authoringTaskDispatcher.resolveTaskId('experience.next-actions')
      }
    : input
  if (!action || action.disabled) return
  const built = collectGameContext(action.taskType)
  await askAdvisor({
    ...action,
    target: built.target,
    mode: 'novel'
  }, () => built.envelope)
}

function openAdvisorFromAction() {
  quickNoteOpen.value = false
  quickNoteImportOpen.value = false
  gameStore.setQuickNoteImportMode(false)
  openAdvisorPanel()
}

const showCharacter = ref(false)
const pendingMechanismNotice = ref(null)
let mechanismNoticeTimer = null

// 机制面板与里程碑事件
const showMechanismPanel = computed(() => !!gameStore.activeMechanism)
const showMilestoneModal = computed(() => !!gameStore.milestoneEvent)
const mechanismRecentMessages = computed(() => gameStore.messages.slice(-6))

const mechanismNoticeLabels = {
  combat: '战斗触发',
  trade: '交易触发',
  quest: '任务触发',
  dialogue: '对话触发'
}

function buildMechanismNotice(detail = {}) {
  const type = String(detail.type || '').trim()
  const previewSource = String(detail.preview || detail.dialogue || detail.context || detail.match || '').replace(/\s+/g, ' ').trim()
  const speaker = String(detail.speaker || detail.name || '').trim()
  const title = `${mechanismNoticeLabels[type] || '机制触发'}${speaker ? ` · ${speaker}` : ''}`

  return {
    ...detail,
    title,
    preview: previewSource ? previewSource.slice(0, 90) : '有新的叙事触发，点击查看'
  }
}

function clearMechanismNotice() {
  if (mechanismNoticeTimer) {
    clearTimeout(mechanismNoticeTimer)
    mechanismNoticeTimer = null
  }
  pendingMechanismNotice.value = null
}

function scheduleMechanismNoticeHide() {
  if (mechanismNoticeTimer) clearTimeout(mechanismNoticeTimer)
  mechanismNoticeTimer = setTimeout(() => {
    pendingMechanismNotice.value = null
    mechanismNoticeTimer = null
  }, 10000)
}

function handleMechanismReady(event) {
  const detail = event?.detail || null
  if (!detail?.type) return
  pendingMechanismNotice.value = buildMechanismNotice(detail)
  scheduleMechanismNoticeHide()
}

function handleMechanismClose() {
  gameStore.deactivateMechanism()
}

function openMechanismFromNotice() {
  if (!pendingMechanismNotice.value) return
  gameStore.activateMechanism(pendingMechanismNotice.value.type, pendingMechanismNotice.value)
  clearMechanismNotice()
}

async function handleMechanismAction(action) {

  const actionDescriptions = {
    combat: {
      attack: '发起攻击',
      defend: '进行防御',
      skill: '释放技能',
      flee: '选择撤退'
    },
    trade: {
      buy: `购买了物品`
    },
    quest: {
      accept: '接受了任务',
      decline: '暂时忽略了任务'
    },
    dialogue: {
      respond: '做出了回应'
    }
  }

  const actionType = action.type
  const actionName = action.action
  const description = actionDescriptions[actionType]?.[actionName] || actionName

  // 构建行动描述
  let actionText = ''
  if (actionType === 'combat') {
    actionText = `【战斗行动】我选择${description}。`
  } else if (actionType === 'trade' && action.item) {
    actionText = `【交易】我决定购买${action.item.name}。`
  } else if (actionType === 'quest') {
    actionText = `【任务】我${description}。`
  } else if (actionType === 'dialogue') {
    actionText = `【对话】我选择："${action.option}"`
  }

  gameStore.deactivateMechanism()

  // 将行动注入回叙事
  if (actionText && gameStore.useAI) {
    if (props.onlineSession) {
      await handleSend(actionText)
      return
    }
    // 添加用户行动消息
    gameStore.messages.push({
      role: 'user',
      content: actionText,
      timestamp: Date.now()
    })
    gameStore.chatHistory.push({ role: 'user', content: actionText })
    gameStore.saveCurrentSession()

    // 触发 AI 生成结果
    await gameStore.generateAIResponse()
  }
}

function handleMilestoneClose() {
  gameStore.clearMilestoneEvent()
}

// 会话选择处理
// 内联事件详情
const inlineDetail = ref(null)

function handleInlineDetail(event) {
  inlineDetail.value = event
}

function closeInlineDetail() {
  inlineDetail.value = null
}

function collectItem(itemName) {
  // 简单记录到活动日志
  const activity = {
    id: Date.now().toString(),
    title: `获得物品：${itemName}`,
    type: 'item',
    timestamp: new Date().toISOString()
  }
  gameStore.saveWritingActivities([activity, ...(gameStore.activities || [])])
  closeInlineDetail()
}

const shouldLockPageScroll = computed(() => {
  return writingCollectOpen.value || quickNoteOpen.value || advisorOpen.value || Boolean(inlineDetail.value) || Boolean(codexDetailSection.value)
})

useBodyScrollLock(shouldLockPageScroll)

const dialoguePanelMessages = computed(() => {
  return (gameStore.messages || [])
    .map((message, index) => {
      const role = message.role || message.type || 'assistant'
      const content = String(message.content || '').trim()
      return {
        index,
        role,
        content,
        label: role === 'user' ? '玩家' : '叙事',
        preview: content.replace(/\s+/g, ' ').slice(0, 90)
      }
    })
    .filter((item) => item.role !== 'system' && item.content)
})

async function handleSend(text, options = {}) {
  const source = options?.source || 'manual-input'
  const isAutoAdvance = source === 'auto-advance'
  if (props.onlineSession) {
    if (!props.onlineSession.isConnected?.value) return
    props.onlineSession.proposeAction?.(text)
    return
  }
  const messageCount = gameStore.messages.length
  await gameStore.sendAction(text, options)
  // C6：send 后续接归 auto-advance owner（消除页面与 owner 的循环依赖）
  autoAdvance.handleFollowUpAfterSend({ messageCount, isAutoAdvance })
}



</script>

<style scoped src="./ExperienceStage.scoped.css"></style>
<style src="./ExperienceStage.css"></style>
<style scoped src="./ExperienceStage.chrome.css"></style>
