<script setup>
import { defineAsyncComponent } from 'vue'
import WorkbenchIcon from '../workbench/WorkbenchIcon.vue'
import { tr, uiLocale } from '../../i18n/index.js'
import { sceneTimeLabel } from '../../services/agents/authoring/authoringSceneAnchors.js'
import { getAssetKindLabel } from '../../services/media/narrativeAssets'
import AuthoringAnnotationPane from './AuthoringAnnotationPane.vue'
import { useAuthoringWorkspaceContext } from '../../composables/authoringWorkspaceContext.js'

const { state, actions, models, handles } = useAuthoringWorkspaceContext()
const {
  assistantWorkspace, assistantPendingTools, activeInspectorTool, inspectorDualColumn,
  authoringRehearsalActive, inspectorPinned, activeInspectorLabel, blockComposer, sceneLaboratory,
  authoringTaskBusy, rehearsalPreparing, rehearsalDrafting, rehearsal, ifBusy, blockPreview,
  openAnnotationCount, sceneProjection, authoringSceneClues, sceneRecognitionPending, sceneDetailNotice,
  inspectorDetailState, sceneDetailModel, sceneCurationDraft, bookWorldbookStatus,
  curationCharacterCandidates, curationLocationCandidates, curationCalendars,
  sceneRecognitionSuggestions, curationMissingCharacterIds, curationMissingLocationId, sceneCurationBusy,
  sceneCurationError, sceneCurationCanUndo, sceneCurationCanRestoreInheritance, livingStoryProjection,
  activeWritingUnitId, chapterShelfSheetMode, sceneOverviewPresentNames, interventionComposer,
  activeSceneLaboratoryIntent, sceneLaboratoryPressure, sceneLaboratoryDirections, characterIfBranches,
  characterIfActiveBranch, ifPlans, characterIfExperiment, ifEntryActor, rehearsalDraftState,
  rehearsalNotice, firstRunPanelHint, rehearsalMemoryWorkflow, rehearsalOriginTitle, wt3ActiveDoc,
  selectedChapterId, knowledgeAssistant, reviewWorkflow, selectedBookId, currentBook,
  currentChapterTitle, authoringMemoryNotice, authoringMemoryCandidates, canJumpToMemorySource,
  authoringRehearsalState, authoringRehearsalBusy, authoringRehearsalError, chapterOutlineItems,
  wt3OutlineNodes, wt3OutlineEdges, wt3OutlineConflicts, chapters, wt3ExplorationDocs, selectedText,
  inspectorOutlineNodeId, boundWorldbook, writingDocument, authoringPosition, activeDocumentSaveScopeKey,
  inspectorWorldbookEntryId, chapterAnnotations, authoringHistory, composerPeople,
  inspectorCharacterEntryId, inboxAssets, RehearsalReviewSurface
} = state
const {
  beforeInspectorToolSelect, selectRailTool, selectRehearsalTask, scrollRehearsalBackToManuscript,
  closeWritingInspector, closeSceneDetail, handleDetailSetActor, handleDetailOpenFull,
  handleDetailAdvanceWith, handleDetailAddToOutline, handleDetailConfirmEmergence,
  handleDetailDismissEmergence, handleDetailOpenEmergenceSource, handleDetailOpenMap,
  handleCurationDraftUpdate, scanCurrentSceneMentions, acceptSceneRecognitionSuggestion,
  skipSceneRecognition, saveSceneRecognitionReview, cancelSceneRecognitionReview, handleCurationUndo,
  handleCurationRestoreInheritance, openBindingSelect, openProjectSettingsSurface, handleCurationSearch,
  handleSceneRunIntent, openIfEntry, locateLivingStoryBeat, openLivingStorySource,
  interveneFromLivingStory, openSceneDetail, handleSceneEditRequest, openBlockComposer,
  selectSceneLaboratoryDirection, planIfBranch, selectIfDirection, confirmSceneLaboratoryDirection,
  openSceneLaboratoryEvidence, openOrdinaryTurnFromSceneLaboratory, supplementSceneFromSceneLaboratory,
  retrySceneLaboratoryDirections, startCharacterIfExperiment, switchIfDraft, writeIfBranchDraft,
  resolveBlockComposerTarget, startRehearsal, writeRehearsalDraft, cancelRehearsalWorkflow,
  locateRehearsalOrigin, revealRehearsalDraft, openRehearsalIf, openRehearsalConnectionSettings,
  runDocumentBoundary, selectBook, confirmAuthoringMemoryCandidate, rejectAuthoringMemoryCandidate,
  pinAuthoringMemoryCandidate, demoteAuthoringMemoryCandidate, supersedeAuthoringMemoryCandidate,
  mergeAuthoringMemoryCandidate, jumpToMemorySource, closeMemoryReview, copyAuthoringRehearsalInvite,
  proposeAuthoringRehearsalDirection, voteAuthoringRehearsalProposal, generateAuthoringRehearsalProposal,
  promoteAuthoringRehearsalBranch, leaveAuthoringRehearsalRoom, closeAuthoringCollaborationInspector,
  addManualChapterOutlineItem, updateChapterOutlineItem, updateProjectOutlineFromInspector,
  removeChapterOutlineItemFromChapter, moveChapterOutlineItem, insertChapterOutlineItem, selectChapter,
  openExplorationDoc, openOutlineInDual, selectInspectorTool, createAuthoringSetting, selectNewSetting,
  updateAuthoringSetting, removeAuthoringSetting, createAuthoringCharacter, updateAuthoringCharacter,
  removeAuthoringCharacter, openIllustratorForCharacter, openInboxAssetFromInspector, openAssetInbox,
  openMaterialsPage
} = actions
const {
  inspectorOpen, inspectorTab, sceneInspectorMode, ifEntryOpen, sceneLaboratoryAppendRequirement,
  memoryReviewOpen, wt3OutlineFilter
} = models

const AuthoringLivingStoryProjection = defineAsyncComponent(() => import('./AuthoringLivingStoryProjection.vue'))
const AuthoringSceneLaboratory = defineAsyncComponent(() => import('./AuthoringSceneLaboratory.vue'))
const AuthoringRehearsalPanel = defineAsyncComponent(() => import('./AuthoringRehearsalPanel.vue'))
import AuthoringWorkspaceToolRail from './AuthoringWorkspaceToolRail.vue'
const AuthoringAssistantWorkspace = defineAsyncComponent(() => import('./AuthoringAssistantWorkspace.vue'))
const AuthoringInspectorDetail = defineAsyncComponent(() => import('./AuthoringInspectorDetail.vue'))
const AuthoringRehearsalScene = defineAsyncComponent(() => import('./AuthoringRehearsalScene.vue'))
const AuthoringOutlinePanel = defineAsyncComponent(() => import('./AuthoringOutlinePanel.vue'))
const AuthoringCharacterPanel = defineAsyncComponent(() => import('./AuthoringCharacterPanel.vue'))
const AuthoringWorldbookPanel = defineAsyncComponent(() => import('./AuthoringWorldbookPanel.vue'))
const AuthoringMemoryReview = defineAsyncComponent(() => import('./AuthoringMemoryReview.vue'))
const AuthoringHistoryPanel = defineAsyncComponent(() => import('./AuthoringHistoryPanel.vue'))
</script>

<template>
  <AuthoringWorkspaceToolRail
    :workspace-hidden="assistantWorkspace.expanded.value"
      :pending="assistantPendingTools"
    :active-tool="inspectorOpen ? activeInspectorTool : ''"
    :dual="inspectorDualColumn"
    :collaboration-visible="authoringRehearsalActive"
    @before-select="beforeInspectorToolSelect"
    @select="selectRailTool"
  />

  <aside
    v-if="activeInspectorTool !== 'dual'"
    class="writing-inspector"
    :ref="handles.writingInspector"
    :class="{ 'is-open': inspectorOpen, 'is-pinned': inspectorPinned, 'is-dual': inspectorDualColumn, 'is-assistant': activeInspectorTool === 'ai', 'is-rehearsal': activeInspectorTool === 'rehearsal', 'is-catalog-workbench': ['outline', 'characters', 'worldbook'].includes(activeInspectorTool) }"
    :aria-label="tr(&quot;写作检查器&quot;)"
  >
    <header class="writing-inspector__head">
      <div>
        <strong>{{ tr(activeInspectorLabel) }}</strong>
        <select v-if="activeInspectorTool === 'rehearsal'" class="writing-inspector__task-select" :aria-label="tr('推演任务')" :value="blockComposer.open && !sceneLaboratory.open ? 'prose' : 'explore'" :disabled="authoringTaskBusy || rehearsalPreparing || rehearsalDrafting || rehearsal.busy.value || ifBusy || Boolean(blockPreview)" @change="selectRehearsalTask($event.target.value)">
          <option value="prose">{{ tr('写下一段') }}</option><option value="explore">{{ tr('推演情节') }}</option>
        </select>
        <small v-if="uiLocale === 'en' && ['worldbook', 'scene', 'collaboration'].includes(activeInspectorTool)" class="writing-inspector__locale-note" :title="tr('此工具部分界面目前仅中文')">{{ tr('部分翻译') }}</small>
        <span v-if="activeInspectorTool === 'annotations' && openAnnotationCount" class="writing-inspector__head-count">{{ tr('{openAnnotationCount} 条待处理', { openAnnotationCount: openAnnotationCount }) }}</span>
      </div>
      <div class="writing-inspector__head-actions">
        <!-- 顺序展开（≤1180）时推演排在正文之后：回程入口必须常驻 sticky 标题栏，
             不能放在会随内容滚走的出处行里。宽屏由 CSS 隐藏。 -->
        <button
          v-if="activeInspectorTool === 'rehearsal'"
          class="writing-inspector__manuscript-btn"
          type="button"
          :aria-label="tr(&quot;回到正文&quot;)"
          :title="tr(&quot;回到正文&quot;)"
          @click="scrollRehearsalBackToManuscript"
        >{{ tr('正文') }}</button>
        <button class="writing-inspector__icon-btn" type="button" :title="tr(&quot;关闭检查器&quot;)" @click="closeWritingInspector"><WorkbenchIcon name="close" :size="15" /></button>
      </div>
    </header>

    <AuthoringRehearsalScene v-if="activeInspectorTool === 'rehearsal'" :projection="sceneProjection" :scene-clues="authoringSceneClues" :detail-open="inspectorTab === 'detail'" :recognition-pending="sceneRecognitionPending">
    <nav v-if="inspectorTab !== 'detail'" class="writing-inspector__tabs" :aria-label="tr(&quot;现场与因果视图&quot;)">
      <button type="button" :class="{ active: sceneInspectorMode === 'current' }" @click="sceneInspectorMode = 'current'">{{ tr('当前') }}</button>
      <button type="button" :class="{ active: sceneInspectorMode === 'story' }" @click="sceneInspectorMode = 'story'">{{ tr('场景与因果') }}</button>
    </nav>
    <div v-if="inspectorTab === 'detail'" class="writing-scene-content" data-authoring-inspector="scene">
      <p v-if="sceneDetailNotice" class="writing-review-status" role="status">{{ sceneDetailNotice }}</p>
      <AuthoringInspectorDetail
        :detail="inspectorDetailState"
        :model="sceneDetailModel"
        :curation="sceneCurationDraft"
        :worldbook-status="bookWorldbookStatus.status"
        :character-candidates="curationCharacterCandidates"
        :location-candidates="curationLocationCandidates" :calendars="curationCalendars"
        :recognition-suggestions="sceneRecognitionSuggestions"
        :recognition-pending="sceneRecognitionPending"
        :missing-character-ids="curationMissingCharacterIds"
        :missing-location-id="curationMissingLocationId"
        :busy="sceneCurationBusy"
        :error="sceneCurationError"
        :can-undo="sceneCurationCanUndo"
        :can-restore-inheritance="sceneCurationCanRestoreInheritance"
        @close="closeSceneDetail"
        @set-actor="handleDetailSetActor"
        @open-full="handleDetailOpenFull"
        @advance-with="handleDetailAdvanceWith"
        @add-to-outline="handleDetailAddToOutline"
        @confirm-emergence="handleDetailConfirmEmergence"
        @dismiss-emergence="handleDetailDismissEmergence"
        @open-source="handleDetailOpenEmergenceSource"
        @open-map="handleDetailOpenMap"
        @update-draft="handleCurationDraftUpdate"
        @recognize="scanCurrentSceneMentions"
        @accept-recognition="acceptSceneRecognitionSuggestion"
        @skip-recognition="skipSceneRecognition"
        @save="saveSceneRecognitionReview"
        @cancel="cancelSceneRecognitionReview"
        @undo="handleCurationUndo"
        @restore-inheritance="handleCurationRestoreInheritance"
        @bind-worldbook="openBindingSelect"
        @open-worldbook="openProjectSettingsSurface('settings')"
        @search="handleCurationSearch"
        @run-intent="handleSceneRunIntent"
        @if-experiment="openIfEntry"
      />
    </div>
    <div v-else-if="sceneInspectorMode === 'story'" class="writing-scene-content" data-authoring-inspector="living-story">
      <AuthoringLivingStoryProjection
        :projection="livingStoryProjection"
        :active-unit-id="activeWritingUnitId || ''"
        @locate="locateLivingStoryBeat"
        @open-source="openLivingStorySource"
        @intervene="interveneFromLivingStory"
      />
    </div>
    <div v-else class="writing-scene-overview" data-authoring-inspector="scene">
      <p v-if="sceneDetailNotice" class="writing-review-status" role="status">{{ sceneDetailNotice }}</p>
      <!-- UX-03：桌面由左栏索引负责定位；右侧只放紧凑概览与主动作。
           窄屏左栏收入抽屉，当前地点文字可直达详情，但不恢复整套交互索引。 -->
      <dl class="writing-scene-overview__summary">
        <div><dt>{{ tr('时间') }}</dt><dd>{{ sceneTimeLabel(sceneProjection.time, tr('故事序号')) || tr('未设置') }}</dd></div>
        <div>
          <dt>{{ tr('地点') }}</dt>
          <dd>
            <button
              v-if="chapterShelfSheetMode && sceneProjection.location?.id"
              class="writing-scene-overview__fact-link"
              type="button"
              :aria-label="tr(&quot;查看地点详情&quot;)"
              @click="openSceneDetail({ kind: 'location', id: sceneProjection.location.id })"
            >{{ sceneProjection.location.name }}</button>
            <template v-else>{{ sceneProjection.location?.name || tr('未设置') }}</template>
          </dd>
        </div>
        <div><dt>{{ tr('人物') }}</dt><dd>{{ sceneOverviewPresentNames || tr('未设置') }}</dd></div>
      </dl>
      <section v-if="sceneProjection.unresolvedEvents?.length" class="writing-scene-overview__events" :aria-label="tr(&quot;本场未决事件&quot;)">
        <strong>{{ tr('全部未决事件') }}</strong>
        <button
          v-for="event in sceneProjection.unresolvedEvents"
          :key="event.id"
          type="button"
          @click="openSceneDetail({ kind: 'event', id: event.id })"
        >{{ event.label }}</button>
      </section>
      <div class="writing-inspector__actions">
        <button type="button" class="control-primary" data-test="scene-overview-edit" @click="handleSceneEditRequest"><WorkbenchIcon name="pencil" :size="14" />{{ tr('调整') }}</button>
        <button type="button" data-test="scene-overview-if" @click="openIfEntry()">{{ tr('人物 IF 试验') }}</button>
        <button v-if="!activeWritingUnitId" type="button" @click="openBlockComposer()">{{ tr('推演本章开场') }}</button>
      </div>
    </div>
    </AuthoringRehearsalScene>
    <div :ref="handles.rehearsalComposerHost" v-show="activeInspectorTool === 'rehearsal' && ((blockComposer.open && !blockPreview && !sceneLaboratory.open) || (interventionComposer.open && interventionComposer.phase !== 'ghosts'))" class="writing-inspector__compose-host" />
    <div v-if="activeInspectorTool === 'rehearsal' && !((blockComposer.open && !blockPreview && !sceneLaboratory.open) || (interventionComposer.open && interventionComposer.phase !== 'ghosts'))" class="writing-inspector__rehearsal">
      <AuthoringSceneLaboratory v-if="ifEntryOpen && sceneLaboratory.open"
            :entry-intent="activeSceneLaboratoryIntent"
            :pressure="sceneLaboratoryPressure"
            :directions="sceneLaboratoryDirections"
            :selected-direction-id="sceneLaboratory.selectedDirectionId"
            :phase="sceneLaboratory.phase"
            :notice="sceneLaboratory.notice"
            @select="selectSceneLaboratoryDirection"
            :append-requirement="sceneLaboratoryAppendRequirement"
            :if-branches="characterIfBranches"
            :if-active-branch="characterIfActiveBranch"
            :if-plans="ifPlans"
            :if-busy="ifBusy"
            :initial-if-open="ifEntryOpen"
            :initial-if-actor="characterIfExperiment.active.value?.actorRef?.slice('character:'.length) || ifEntryActor"
            :if-baseline="characterIfExperiment.active.value?.baselineFacts || []"
            @plan-if="planIfBranch"
            @select-if="selectIfDirection"
            @append-requirement="sceneLaboratoryAppendRequirement = $event"
            @confirm="confirmSceneLaboratoryDirection"
            @back="openSceneLaboratoryEvidence"
            @close="ifEntryOpen = false"
            @ordinary="openOrdinaryTurnFromSceneLaboratory"
            @supplement="supplementSceneFromSceneLaboratory"
            @retry="retrySceneLaboratoryDirections"
            @start-if="startCharacterIfExperiment"
            @switch-if-branch="switchIfDraft"
            @write-if-draft="writeIfBranchDraft"
          />
      <AuthoringRehearsalPanel v-else :rehearsal="rehearsal"
        :preparing="rehearsalPreparing || (sceneLaboratory.open && ['preparing-context', 'planning-directions'].includes(sceneLaboratory.phase))"
        :drafting="rehearsalDrafting" :draft-state="rehearsalDraftState" :notice="rehearsalNotice || (!rehearsal.run.value ? sceneLaboratory.notice : '')"
        :first-run-hint="firstRunPanelHint"
        :memory-workflow="rehearsalMemoryWorkflow"
        :title="rehearsalOriginTitle" :source-excerpt="rehearsal.run.value?.target?.anchorExcerpt || resolveBlockComposerTarget().anchorExcerpt" :waiting-review="sceneRecognitionPending"
        @start="startRehearsal" @draft="writeRehearsalDraft" @cancel="cancelRehearsalWorkflow"
        @locate="locateRehearsalOrigin" @view-draft="revealRehearsalDraft" @if="openRehearsalIf"
        @check-connection="openRehearsalConnectionSettings" />
    </div>
    <nav v-if="activeInspectorTool === 'annotations' || activeInspectorTool === 'history'" class="writing-inspector__tabs" :aria-label="tr(&quot;检查器视图&quot;)">
      <button type="button" :class="{ active: inspectorTab === 'comments' }" @click="inspectorTab = 'comments'">{{ tr('批注') }}</button>
      <button type="button" :class="{ active: inspectorTab === 'version' }" @click="inspectorTab = 'version'">{{ tr('正文历史') }}</button>
    </nav>

    <div v-if="activeInspectorTool === 'ai'" class="writing-inspector__body writing-inspector__body--assistant" data-authoring-inspector="ai">
      <AuthoringAssistantWorkspace :ref="handles.assistantRail" :chapter-id="wt3ActiveDoc ? undefined : String(selectedChapterId || '')" :assistant="knowledgeAssistant" :review-workflow="reviewWorkflow"
        :project-id="selectedBookId" :project-title="currentBook?.title || ''" :document-title="wt3ActiveDoc?.title || currentChapterTitle"
        :expanded="assistantWorkspace.expanded.value" :empty-book="assistantWorkspace.emptyBook.value" :notice="authoringMemoryNotice"
        @expand="assistantWorkspace.enter" @collapse="assistantWorkspace.leave" @open-evidence="assistantWorkspace.locateEvidence"
        @select-surface="assistantWorkspace.openSurface" @select-book="id => runDocumentBoundary(selectBook, id)" @open-settings="assistantWorkspace.openSettings" @open-sources="assistantWorkspace.openSources" @review-notice="memoryReviewOpen = true" @open-illustrator="assistantWorkspace.openIllustrator" />
      <AuthoringMemoryReview :open="memoryReviewOpen" :candidates="authoringMemoryCandidates" :can-jump-source="canJumpToMemorySource"
        @confirm="confirmAuthoringMemoryCandidate" @reject="rejectAuthoringMemoryCandidate" @pin="pinAuthoringMemoryCandidate"
        @demote="demoteAuthoringMemoryCandidate" @supersede="supersedeAuthoringMemoryCandidate" @merge="mergeAuthoringMemoryCandidate"
        @jump-source="jumpToMemorySource" @close="closeMemoryReview" />
    </div>
    <div v-else-if="activeInspectorTool === 'collaboration'" class="writing-inspector__body" data-authoring-inspector="collaboration">
      <RehearsalReviewSurface
        :mode="authoringRehearsalState.room?.hostId === authoringRehearsalState.selfMemberId ? 'host' : 'reviewer'"
        :connection-state="authoringRehearsalState.connectionState"
        :members="authoringRehearsalState.members"
        :artifacts="authoringRehearsalState.artifacts"
        :proposals="authoringRehearsalState.proposals"
        :votes="authoringRehearsalState.votes"
        :generation="authoringRehearsalState.generation"
        :invite-url="authoringRehearsalState.invite?.url || ''"
        :busy-action="authoringRehearsalBusy"
        :error="authoringRehearsalState.error || authoringRehearsalError"
        :stale="authoringRehearsalState.stale"
        @copy-invite="copyAuthoringRehearsalInvite"
        @propose="proposeAuthoringRehearsalDirection"
        @vote="voteAuthoringRehearsalProposal"
        @select-generate="generateAuthoringRehearsalProposal"
        @promote="promoteAuthoringRehearsalBranch"
        @leave="leaveAuthoringRehearsalRoom"
        @close="closeAuthoringCollaborationInspector"
      />
    </div>
    <div v-else-if="activeInspectorTool === 'outline'" class="writing-inspector__body writing-inspector__body--catalog" data-authoring-inspector="outline">
      <AuthoringOutlinePanel :assistant-review="null" @assistant-edit-action="knowledgeAssistant.actOnProposal" :key="selectedBookId" :book-id="selectedBookId"
        :chapter-id="selectedChapterId"
        :items="chapterOutlineItems"
        :project-nodes="wt3OutlineNodes"
        :project-edges="wt3OutlineEdges"
        :project-conflicts="wt3OutlineConflicts"
        :project-filter="wt3OutlineFilter"
        :chapters="chapters"
        :explorations="wt3ExplorationDocs"
        :chapter-title="currentChapterTitle"
        :selected-text="selectedText"
        :focus-project-node-id="inspectorOutlineNodeId"
        @add="addManualChapterOutlineItem"
        @update="updateChapterOutlineItem"
        @update-project="updateProjectOutlineFromInspector"
        @remove="removeChapterOutlineItemFromChapter"
        @move="moveChapterOutlineItem"
        @insert="insertChapterOutlineItem"
        @filter="wt3OutlineFilter = $event"
        @open-project-chapter="id => runDocumentBoundary(selectChapter, id)"
        @open-project-exploration="id => runDocumentBoundary(openExplorationDoc, id)"
        @open-dual="openOutlineInDual"
        @history="selectInspectorTool('history')"
        @close="closeWritingInspector"
      />
    </div>
    <div v-else-if="activeInspectorTool === 'worldbook'" class="writing-inspector__body" data-authoring-inspector="worldbook">
      <AuthoringWorldbookPanel :assistant-review="null" @assistant-edit-action="knowledgeAssistant.actOnProposal"
        :worldbook="boundWorldbook"
        :book-id="selectedBookId"
        :selected-text="selectedText"
        :document="writingDocument"
        :caret-context="authoringPosition"
        :document-scope="activeDocumentSaveScopeKey()"
        :focus-entry-id="inspectorWorldbookEntryId"
        :scene-projection="sceneProjection" :scene-clues="authoringSceneClues"
        :annotations="chapterAnnotations"
        @bind="openBindingSelect"
        @create="createAuthoringSetting"
        @created="selectNewSetting"
        @update="updateAuthoringSetting"
        @remove="removeAuthoringSetting"
        @open-full="entryId => openProjectSettingsSurface('settings', { entryId })"
        @close="closeWritingInspector"
      />
    </div>

    <AuthoringAnnotationPane v-else-if="activeInspectorTool === 'annotations' && inspectorTab === 'comments'" />

    <AuthoringHistoryPanel
      v-else-if="activeInspectorTool === 'history' || (activeInspectorTool === 'annotations' && inspectorTab === 'version')"
      class="writing-inspector__body"
      :history="authoringHistory"
      :chapter-title="currentChapterTitle"
      :document-revision="writingDocument?.revision || 0"
      :chapter-selected="Boolean(selectedChapterId) && !wt3ActiveDoc"
    />
    <div v-else-if="activeInspectorTool === 'characters'" class="writing-inspector__body writing-inspector__body--catalog" data-authoring-inspector="characters">
      <AuthoringCharacterPanel :assistant-review="null" @assistant-edit-action="knowledgeAssistant.actOnProposal" :manuscript-language="currentBook?.manuscriptLanguage"
        :worldbook="boundWorldbook"
        :chapters="chapters"
        :current-chapter-id="selectedChapterId"
        :present-people="composerPeople"
        :selected-text="selectedText"
        :focus-entry-id="inspectorCharacterEntryId"
        @bind="openBindingSelect"
        @create="createAuthoringCharacter"
        @update="updateAuthoringCharacter"
        @remove="removeAuthoringCharacter"
        @generate="openIllustratorForCharacter"
        @open-chapter="id => runDocumentBoundary(selectChapter, id)"
        @open-full="entryId => openProjectSettingsSurface('settings', { entryId })"
        @close="closeWritingInspector"
      />
    </div>
    <div v-else-if="activeInspectorTool === 'materials'" class="writing-inspector__body" data-authoring-inspector="materials">
      <p class="writing-inspector__context"><strong>{{ tr('写作素材') }}</strong><span>{{ tr('这里只显示可直接用于当前稿面的收件箱内容') }}</span></p>
      <div v-if="inboxAssets.length" class="writing-inspector-simple-list">
        <button
          v-for="asset in inboxAssets.slice(0, 12)"
          :key="asset.id"
          type="button"
          @click="openInboxAssetFromInspector(asset)"
        ><strong>{{ asset.title || tr('未命名素材') }}</strong><span>{{ getAssetKindLabel(asset.kind) }}</span></button>
      </div>
      <div v-else class="writing-inspector__actions">
        <span>{{ tr('当前收件箱没有素材。') }}</span>
        <button type="button" @click="openAssetInbox">{{ tr('打开收件箱') }}</button>
      </div>
      <div class="writing-inspector__actions">
        <button type="button" @click="openMaterialsPage">{{ tr('查看素材') }}</button>
      </div>
    </div>
  </aside>

  <button v-if="!inspectorOpen" class="writing-inspector__reopen" type="button" :title="tr(&quot;打开检查器&quot;)" @click="inspectorOpen = true">{{ tr('批注') }}<span v-if="openAnnotationCount">{{ openAnnotationCount }}</span></button>
</template>
