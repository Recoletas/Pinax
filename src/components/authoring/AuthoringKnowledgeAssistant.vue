<template>
  <section ref="knowledgeRootRef" class="authoring-knowledge" :class="{ 'is-expanded': expanded, 'is-starting': !messages.length && !reviewOpen }" :aria-label="tr('作品资料助手')">
    <header v-if="!reviewOpen" class="authoring-knowledge__toolbar">
      <div v-if="!expanded" class="authoring-knowledge__toolbar-primary"><slot name="workspace-actions"><div class="authoring-knowledge__model">
        <strong>{{ expanded ? tr('当前对话') : projectTitle || tr('未命名作品') }}</strong>
      </div></slot></div>
      <div v-if="!reviewOpen" class="authoring-knowledge__toolbar-actions">
        <button v-if="projectId" type="button" :aria-label="tr('作品创作方向')" v-workbench-tooltip="tr('作品创作方向')" @click="openWritingDirection">
          <WorkbenchIcon name="settings" :size="17" />
        </button>
        <button v-if="messages.length" type="button" :class="{ active: searchOpen }" :aria-pressed="searchOpen" :aria-label="tr('搜索当前问答')" v-workbench-tooltip="tr('搜索当前问答')" @click="toggleSearch">
          <WorkbenchIcon name="search" :size="18" />
        </button>
        <button type="button" class="assistant-conversation-toggle" :class="{ active: historyOpen }" :aria-pressed="historyOpen" :aria-label="tr('对话')" v-workbench-tooltip="tr('对话')" @click="toggleHistory">
          <WorkbenchIcon name="history" :size="18" /><span>{{ tr('对话') }}</span>
        </button>
        <AuthoringRunLogDrawer :show-compaction="Boolean(agentState.enabled || externalAssistant)" :project-id="projectId" :messages="messages" :compacted="!!unref(assistant?.contextCompacted)" :can-compact="!!unref(assistant?.canCompactContext)" :compacting="!!unref(assistant?.compacting)" @compact="runCompaction()" />
      </div>
    </header>
    <AuthoringGoalReview v-if="reviewOpen" ref="goalReviewRef" :workflow="reviewWorkflow" @spot-fix="requestSpotFix" @close="closeReview" />
    <template v-else>
    <AssistantPersonalization v-if="projectId" :key="projectId" :project-id="projectId" :busy="busy" />
    <div v-if="searchOpen" class="authoring-knowledge__search">
      <WorkbenchIcon name="search" :size="15" />
      <input ref="searchInputRef" v-model="searchTerm" type="search" :placeholder="tr('搜索问题或回答')" :aria-label="tr('搜索问题或回答')" />
      <button type="button" :aria-label="tr('关闭搜索')" @click="closeSearch"><WorkbenchIcon name="close" :size="16" /></button>
    </div>

    <div v-if="historyOpen" class="authoring-knowledge__history" :aria-label="tr('作品对话')">
      <AssistantConversationList v-if="assistant" :assistant="assistant" :busy="busy || agentState.adoptionBusy" @select="selectConversation" @new="startConversation" @deleted="emit('active-question', '')" />
    <ChapterReviewHistory v-if="desktopAssistantAvailable && chapterId" :book-id="projectId" :chapter-id="chapterId" @spot-fix="requestSpotFix" />
    </div>

    <div class="authoring-knowledge__body">
    <div v-if="!messages.length" class="authoring-knowledge__intro">
      <h3>{{ tr(emptyBook ? '先聊聊你的故事' : '接下来，想写什么？') }}</h3>
    </div>

    <div ref="threadRef" class="authoring-knowledge__thread" aria-live="polite" @scroll.passive="updateActiveQuestion">
      <template v-for="message in visibleMessages" :key="message.id">
        <div v-if="message.role === 'user'" class="authoring-knowledge__question-row" :class="{ 'is-editing': editingQuestionId === message.id }" :data-message-id="message.id" tabindex="-1">
          <button v-if="assistant?.editQuestion && editingQuestionId !== message.id" type="button" class="authoring-knowledge__edit-trigger" :disabled="busy || agentState.adoptionBusy" v-workbench-tooltip="tr('编辑提问')" :aria-label="tr('编辑提问')" @click="startQuestionEdit(message)"><WorkbenchIcon name="pencil" :size="16" /></button>
          <div class="authoring-knowledge__question">
          <template v-if="editingQuestionId === message.id">
            <textarea spellcheck="false" v-model="editedQuestion" class="authoring-knowledge__edit-input" rows="3" :aria-label="tr('编辑提问')" @input="fitEditedQuestion" @keydown.esc.stop.prevent="cancelQuestionEdit" />
            <div class="authoring-knowledge__message-actions"><button type="button" @click="cancelQuestionEdit">{{ tr('取消') }}</button><button type="button" :disabled="busy || agentState.adoptionBusy || !editedQuestion.trim()" @click="saveQuestionEdit(message)">{{ tr('保存并重新生成') }}</button></div>
          </template>
          <template v-else>
            <div v-if="message.request?.refs?.length" class="assistant-question-refs">
              <span v-for="entry in message.request.refs" :key="entry.type + ':' + entry.id" :title="entry.type === 'selection' ? entry.text : entry.title">
                <WorkbenchIcon :name="referenceIcon(entry)" :size="13" /><span>{{ entry.title }}</span>
              </span>
            </div>
            <p>{{ message.request?.question ?? message.question }}</p>
          </template>
          </div>
        </div>
        <article v-else-if="message.kind === 'agent'" class="authoring-knowledge__answer">
          <div class="authoring-knowledge__answer-meta"><span><WorkbenchIcon name="message-square" :size="16" />{{ tr('助手') }}</span><span v-if="message.usage?.totalTokens" class="authoring-knowledge__answer-tokens" :title="assistantUsageDetails(message.usage)">{{ tr('用量 {n}', { n: formatUiNumber(message.usage.totalTokens) }) }}</span><time>{{ formatTime(message.createdAt) }}</time></div>
          <div v-if="message.thinking || message.tools?.length" class="authoring-knowledge__process">
          <details v-if="message.thinking" class="authoring-knowledge__agent-detail"><summary><WorkbenchIcon name="chevron-down" :size="12" />{{ tr('思考过程') }}</summary><p>{{ message.thinking }}</p></details>
          <AssistantToolActivity :tools="message.tools || []" :status="message.status" />
          </div>
          <AuthoringActionConfirmation v-if="message.proposal?.actionConfirmation && ['pending', 'partial'].includes(message.proposal.status)"
            :title="tr(message.proposal.actionConfirmation.reason)" :scope="message.proposal.actionConfirmation.targets.join('、') + ' · ' + tr('{count} 处修改', { count: message.proposal.actionConfirmation.count })"
            :recovery="[message.proposal.actionConfirmation.affectedLines && tr('涉及 {count} 行', { count: message.proposal.actionConfirmation.affectedLines }), tr('采纳后可撤销')].filter(Boolean).join(' · ')" :session-label="Object.keys(message.proposal.actionConfirmation.suggestedGrant || {}).length ? tr('允许本会话此类操作') : ''" @session="assistant.decideAction(message, 'session')" :confirm-label="tr('同意本次')" :cancel-label="tr('拒绝')" :busy="busy || agentState.adoptionBusy"
            @confirm="assistant.decideAction(message, true)" @cancel="assistant.decideAction(message, false)" />
          <p v-if="message.proposal?.scopeWarning && ['pending', 'partial'].includes(message.proposal.status)" role="status">{{ tr(message.proposal.scopeWarning.reason) }}</p>
          <button v-if="message.readOnlyEditRequest && agentState.permission?.mode === 'read'" type="button" @click="assistant.setAgentPermission({ mode: 'review' })">{{ tr('切到审阅修改') }}</button>
          <AssistantUserInput v-if="message.questions?.length && !message.questionResponse && messages.at(-1)?.id === message.id" :key="message.id" :questions="message.questions" :busy="busy || agentState.adoptionBusy" @answer="assistant?.answerQuestions(message.id, $event)" />
          <details v-else-if="(message.outcome === 'edit_missing' || message.readOnlyEditRequest) && message.text" class="authoring-knowledge__agent-detail">
            <summary>{{ tr(message.readOnlyEditRequest ? '本轮只读，原稿未变。查看回复' : '仅收到文字回复') }}</summary>
            <div class="authoring-knowledge__answer-text authoring-knowledge__markdown" v-html="renderAssistantAnswer(visibleAgentText(message))" />
          </details>
          <div v-else-if="message.outcome !== 'proposal_recovered' || visibleAgentText(message)" class="authoring-knowledge__answer-text authoring-knowledge__markdown" v-html="renderAssistantAnswer(visibleAgentText(message))" />
          <AssistantSourceList :sources="message.references || []" @open="onEvidenceClick" />
          <p v-if="desktopEditStates.get(message.id)?.saved || desktopEditStates.get(message.id)?.pending" class="authoring-knowledge__edit-state" role="status">
            <span v-if="desktopEditStates.get(message.id).saved">{{ tr('已写回原稿 {count} 处', { count: desktopEditStates.get(message.id).saved }) }}</span>
            <span v-if="desktopEditStates.get(message.id).pending">{{ tr('{count} 处待采纳，尚未写入原稿', { count: desktopEditStates.get(message.id).pending }) }}</span>
          </p>
          <div v-if="savedTargetNames(message).length" class="authoring-knowledge__message-actions">
            <span>{{ savedTargetNames(message).join('、') }}</span>
            <button type="button" :disabled="agentState.adoptionBusy" @click="assistant.undoAgentProposal(message.id)">{{ tr('撤销本轮') }}</button>
          </div>
          <p v-if="message.outcome === 'desktop_edit_unverified' && message.failureReason !== error" class="authoring-knowledge__stale" role="status">{{ message.failureReason }}</p>

          <div v-if="chapterEditLinks.get(message.id)?.length" class="authoring-knowledge__message-actions">
            <button v-for="edit in chapterEditLinks.get(message.id)" :key="edit.chapterId" type="button" @click="assistant?.reviewProposal(message.id, { changeId: edit.changeId })">
              {{ tr('查看正文修改') }} · {{ edit.title }} ({{ edit.count }})
            </button>
          </div>
          <p v-if="['cancelled', 'interrupted', 'failed'].includes(message.status) && (!error || assistantErrorText(message.failureReason) !== assistantErrorText(error))" class="authoring-knowledge__stale">{{ tr(assistantErrorText(message.failureReason) || (message.status === 'failed' ? '生成中断，文字已保留。可以复制或重试。' : '生成已停止，文字已保留。')) }}</p>

          <AssistantMessageActions v-if="message.status !== 'running'" :message="message" :messages="messages" :assistant="assistant" :busy="busy || agentState.adoptionBusy" :copied="copiedAnswerId === message.id" @copy="copyAnswer(message)" @continue="continueFromAnswer(message)" />
        </article>
        <article v-else-if="message.answer" class="authoring-knowledge__answer">
          <div class="authoring-knowledge__answer-meta">
            <span :class="message.answer.answerKind === 'free-advice' ? 'is-free' : 'is-grounded'">
              <WorkbenchIcon name="message-square" :size="16" />{{ tr('助手') }}
            </span>
            <time>{{ formatTime(message.answer.createdAt) }}</time>
          </div>
          <p v-if="message.answer.stale" class="authoring-knowledge__stale" role="status">
            {{ tr('资料已更新，这份回答保留供回看；请重新查询后再据此继续创作。') }}
          </p>
          <div class="authoring-knowledge__answer-text authoring-knowledge__markdown" v-html="renderAssistantAnswer(message.answer.answer)" />

          <section v-if="message.answer.calculations.length" class="authoring-knowledge__calculations" :aria-label="tr('计算过程')">
            <div v-for="calculation in message.answer.calculations" :key="calculation.label">
              <strong>{{ calculation.label }}</strong>
              <p>{{ calculation.inputs.map(formatCalculationInput).join('；') }}</p>
              <code>{{ calculation.expression }} = {{ formatCalculationResult(calculation) }}</code>
            </div>
          </section>

          <ul v-if="message.answer.missingInformation.length" class="authoring-knowledge__missing">
            <li v-for="item in message.answer.missingInformation" :key="item">{{ item }}</li>
          </ul>

          <section v-if="message.answer.evidence.length" class="authoring-knowledge__evidence" :aria-label="tr('参考资料')">
            <div class="authoring-knowledge__evidence-list">
              <button v-for="evidence in visibleEvidence(message)" :key="evidence.sourceRef" type="button"
                :class="{ 'is-stale': staleSource(message.answer, evidence.sourceRef) }"
                :title="evidence.excerpt" @click="onEvidenceClick(evidence, $event.currentTarget)">
                <WorkbenchIcon name="document" :size="14" /><span>{{ evidence.label }}</span>
              </button>
              <button v-if="message.answer.evidence.length > 3" type="button" class="authoring-knowledge__more-sources" @click="toggleSources(message.id)">{{ expandedSources.has(message.id) ? tr('收起') : tr('另 {count} 条资料', { count: message.answer.evidence.length - 3 }) }}</button>
            </div>
          </section>
          <AssistantMessageActions v-if="message.status !== 'running'" :message="message" :messages="messages" :assistant="assistant" :busy="busy || agentState.adoptionBusy" :copied="copiedAnswerId === message.id" @copy="copyAnswer(message)" @continue="continueFromAnswer(message)" />
        </article>
        <AuthoringActionConfirmation v-if="feedbackCards.has(message.id)"
          :title="tr(feedbackCards.get(message.id).title)" :scope="feedbackCards.get(message.id).content"
          :confirm-label="tr('确认')" :cancel-label="tr('忽略')" :busy="busy || agentState.adoptionBusy"
          @confirm="applyFeedback(message.id, true)" @cancel="applyFeedback(message.id, false)" />
      </template>

      <p v-if="messages.length && !visibleMessages.length" class="authoring-knowledge__no-results">{{ tr('没有找到相关问答') }}</p>

      <div v-if="busy" class="authoring-knowledge__thinking" role="status">
        <span aria-hidden="true"></span>{{ tr(unref(assistant?.compacting) ? '正在压缩上下文…' : messages.at(-1)?.tools?.some(tool => tool.name === 'generate_narrative_draft' && tool.status === 'running') ? '正在推演正文…' : selectedIntent === 'free' ? '正在整理思路…' : '正在核对项目资料…') }}
      </div>
      <button v-if="notice?.text" type="button" class="authoring-knowledge__notice" @click="$emit('review-notice')">
        <span>{{ notice.text }}</span><small v-if="notice.reviewable">{{ tr('查看') }}</small>
      </button>
      <div v-if="error" class="authoring-knowledge__error" role="alert">
        <span>{{ tr(assistantErrorText(error)) }}</span><button v-if="!assistant || unref(assistant.lastRequest)" type="button" :disabled="busy || agentState.adoptionBusy" @click="$emit('retry')">{{ tr('重试') }}</button><details v-if="isAssistantContextOverflow(error)"><summary>{{ tr('错误详情') }}</summary><p>{{ error }}</p></details>
      </div>
      <p v-if="projectInfoError" class="authoring-knowledge__persistence-error" role="alert">{{ projectInfoError }}</p>
      <p v-if="persistenceError" class="authoring-knowledge__persistence-error" role="alert">{{ tr(persistenceError) }}</p>
    </div>

    <AssistantChangesDiff v-if="sidebarEditProposals.length || pendingActionError" :proposals="sidebarEditProposals" :busy="busy || agentState.adoptionBusy" :working="pendingActionBusy" :error="pendingActionError" :notice="pendingActionNotice" @adopt="applyAllEdits($event)" @undo="applyAllEdits({ ...$event, undo: true })" @keep="applyAllEdits({ ...$event, discard: true })" @resolve="resolveEditConflict($event)" />
    <footer class="authoring-knowledge__composer">
      <p v-if="compactNotice" class="authoring-knowledge__edit-state" role="status">{{ tr('上下文已压缩') }}</p>
      <AssistantMessageQueue :items="unref(assistant?.pendingMessages) || []" :busy="busy" :has-draft="!!draft.trim()" @edit="editQueuedMessage" @remove="assistant?.removeQueuedMessage($event)" @resume="assistant?.resumeQueuedMessages()" />
      <div v-if="documentTitle" class="assistant-document-context"><WorkbenchIcon name="chapter" :size="14" /><button type="button" :title="tr('返回当前文稿')" @click="$emit('direct-writing')">{{ documentTitle }}</button></div>
      <AuthoringAgentTools v-if="agentState.enabled && assistant && !externalAssistant" :assistant="assistant" :busy="busy" :project-id="projectId" />
      <div class="authoring-knowledge__input-row">
        <input ref="fileInput" type="file" hidden multiple :accept="FILE_TYPES" @change="attachFiles" />
        <div v-if="references.length" class="assistant-selection-quotes">
          <div v-for="entry in references" :key="entry.type + ':' + entry.id" class="assistant-selection-quote" :title="entry.type === 'selection' ? entry.title + '\n' + entry.text : entry.title">
            <WorkbenchIcon :name="referenceIcon(entry)" :size="14" />
            <span>{{ entry.type === 'selection' ? entry.text : entry.title }}{{ entry.unavailable ? tr('（请重新添加）') : '' }}</span>
            <button type="button" :aria-label="tr('移除参考 {title}', { title: entry.title })" @click="removeReference(entry)"><WorkbenchIcon name="close" :size="13" /></button>
          </div>
        </div>
        <span v-if="fileLoading" class="assistant-file-notice" role="status">{{ tr('正在读取附件…') }}</span>
        <span v-if="fileError || (mention && catalogueError)" class="assistant-file-notice" role="alert">{{ fileError || catalogueError }}</span>
        <div v-if="commandOpen" class="authoring-knowledge__mentions assistant-command-menu" role="group" :aria-label="tr('助手指令')" @focusout="leaveCommand">
          <button type="button" :aria-disabled="!canCompact" :class="{ 'is-command-active': canCompact }" @pointerdown.prevent @click="runSlashCommand">
            <span><b>/compact</b> {{ tr('压缩上下文') }}</span>
            <small>{{ tr(compactCommandDescription) }}</small>
          </button>
        </div>
        <div v-else-if="mentionCandidates.length" class="authoring-knowledge__mentions" role="listbox" :aria-label="tr('选择参考资料')">
          <template v-for="(entry, index) in mentionCandidates" :key="entry.type + ':' + entry.id">
            <small v-if="entry.type === 'method' && mentionCandidates[index - 1]?.type !== 'method'">{{ tr('本轮技法') }}</small>
            <button type="button" role="option" :aria-selected="index === mentionIndex" @pointerdown.prevent="pickMention(entry)">{{ entry.type === 'method' ? entry.title.slice(3) : entry.title }}</button>
          </template>
        </div>
        <textarea spellcheck="false" ref="draftInputRef" :value="draft" rows="1" :placeholder="tr(inputCandidate || placeholder)" :class="{ 'has-input-candidate': inputCandidate }" :aria-label="tr('向助手提问')"
          @input="updateMentionDraft" @focus="commandFocused = true" @blur="leaveCommand" @click="updateMention($event.target)" @keyup="updateMentionCursor" @compositionstart="composing = true"
          @compositionend="composing = false; updateMention($event.target)" @keydown="draftKeydown"></textarea>
        <button v-if="inputCandidate" type="button" class="assistant-input-candidate" :aria-label="tr('采纳输入建议')" :title="tr('Tab 采纳输入建议')" @pointerdown.prevent @click="acceptInputCandidate"><kbd>Tab</kbd></button>
        <div class="authoring-knowledge__composer-actions">
          <details ref="toolsRef" class="authoring-knowledge__tools" @toggle="toggleReferenceMenu($event.currentTarget)" @keydown.esc.stop.prevent="closeMenu($event.currentTarget, true)" @focusout="leaveMenu">
            <summary :aria-label="tr('添加参考')" v-workbench-tooltip="tr('添加文件或章节')" @keydown.down.prevent="focusFirstMenu($event.currentTarget.parentElement)"><WorkbenchIcon name="plus" :size="20" /></summary>
            <div class="authoring-knowledge__tool-menu" :class="{ 'is-picking': referencePicker }" :aria-label="tr('添加参考')">
              <template v-if="referencePicker">
                <div class="assistant-reference-search">
                  <button type="button" :aria-label="tr('返回')" @click="backToCategories"><WorkbenchIcon name="arrow-left" :size="16" /></button>
                  <input ref="referenceSearch" v-model="referenceQuery" type="search" :placeholder="tr('搜索参考资料')" :aria-label="tr('搜索添加参考')" />
                  <small>{{ references.length }}/{{ REFERENCE_LIMIT }}</small>
                </div>
                <p v-if="catalogueError" role="alert">{{ catalogueError }}</p>
                <p v-else-if="!referenceCandidates.length">{{ tr('当前没有匹配的参考') }}</p>
                <button v-for="entry in referenceCandidates" :key="entry.type + entry.id" type="button" :title="entry.title"
                  :disabled="busy || (atLimit && !referenceSelected(entry))" :aria-pressed="referenceSelected(entry)" @click="toggleReference(entry)">
                  <WorkbenchIcon :name="referenceSelected(entry) ? 'check' : referenceIcon(entry)" :size="15" /><span>{{ entry.title }}</span>
                </button>
              </template>
              <template v-else>
                <button type="button" :disabled="busy || !projectId || atLimit || fileLoading" @click="openFileImport"><WorkbenchIcon name="sources" :size="17" /><span>{{ tr('添加文件') }}</span></button>
                <button v-for="category in referenceCategories" :key="category.id" type="button" :disabled="busy || !agentState.enabled" @click="selectCategory(category.id)">
                  <WorkbenchIcon :name="category.icon" :size="17" /><span>{{ tr(category.title) }}</span><WorkbenchIcon name="chevron-right" :size="13" />
                </button>
                <button v-if="!externalAssistant && reviewWorkflow" type="button" :disabled="busy || emptyBook" @click="useTool('review')"><WorkbenchIcon name="guide" :size="18" /><span>{{ tr('检查文稿') }}</span></button>
                <button v-if="!externalAssistant" type="button" @click="useTool('illustrator')"><WorkbenchIcon name="image" :size="18" /><span>{{ tr('生成插图') }}</span></button>
              </template>
            </div>
          </details>
          <AuthoringAssistantModel v-if="desktopAssistantAvailable || agentState.enabled" />
          <details v-if="!externalAssistant || agentState.enabled" ref="purposeRef" class="authoring-knowledge__purpose" @toggle="placeMenu($event.currentTarget)" @keydown.esc.stop.prevent="closeMenu($event.currentTarget, true)" @focusout="leaveMenu">
            <summary :aria-label="tr('助手权限')" :title="`${tr(permissionLabel)} · ${tr(permissionScopeLabel)}`" @keydown.down.prevent="focusFirstMenu($event.currentTarget.parentElement)"><WorkbenchIcon name="assistant" :size="15" /><span>{{ tr(permissionLabel) }}</span><WorkbenchIcon name="chevron-down" :size="12" /></summary>
            <div class="authoring-knowledge__tool-menu authoring-knowledge__purpose-menu" :aria-label="tr('助手权限')">
              <label class="assistant-revision-mode" v-if="agentState.permission?.mode !== 'read' && assistant?.setRevisionMode">{{ tr('改稿方式') }}
                <select :value="agentState.revisionMode" :disabled="busy" @change="assistant.setRevisionMode($event.target.value)">
                  <option v-for="mode in REVISION_MODES" :key="mode.id" :value="mode.id">{{ tr(mode.title) }}</option>
                </select>
              </label>
              <AuthoringAssistantPermissions :assistant="assistant" :busy="agentState.adoptionBusy" @resize="placeMenu(purposeRef)" />
            </div>
          </details>
          <div class="assistant-send-actions">
            <button v-if="busy || agentState.stopPending" type="button" class="assistant-stop" :aria-label="tr('停止生成')" :title="tr('停止生成')" @click="$emit('cancel')"><WorkbenchIcon name="stop" :size="13" /></button>
            <details v-if="busy && !externalAssistant" ref="sendOptionsRef" class="authoring-knowledge__purpose assistant-send-options" @toggle="placeMenu($event.currentTarget)" @keydown.esc.stop.prevent="closeMenu($event.currentTarget, true)" @focusout="leaveMenu">
              <summary :aria-label="tr('运行中发送方式')" :title="tr(sendMode === 'steer' ? '补充到当前任务' : '本轮结束后发送')"><WorkbenchIcon name="chevron-down" :size="13" /></summary>
              <div class="authoring-knowledge__tool-menu"><button type="button" :aria-pressed="sendMode === 'followup'" @click="setSendMode('followup', $event)">{{ tr('本轮结束后发送') }}</button><button type="button" :aria-pressed="sendMode === 'steer'" @click="setSendMode('steer', $event)">{{ tr('补充到当前任务') }}</button></div>
            </details>
            <button type="button" class="authoring-knowledge__send" :aria-label="tr(busy ? sendMode === 'steer' ? '补充到当前任务' : '排队发送' : '发送问题')" :title="tr(busy ? sendMode === 'steer' ? '补充到当前任务' : '排队发送' : '发送问题')" :disabled="fileLoading || !draft.trim()" @click="submit"><WorkbenchIcon name="arrow-up" :size="19" /></button>
          </div>
        </div>
      </div>
    </footer>
    <PromptPreviewPanel v-if="promptPreviewOpen" :snapshot-key="promptPreviewKey" />
    <WorldbookSourceImportDialog v-if="fileImportOpen && projectId" :key="projectId" :book-id="projectId" file-mode @close="fileImportOpen = false" @completed="filesImported" />

    <div v-if="!messages.length && (!externalAssistant || chapterId)" class="authoring-knowledge__start-options">
      <div class="authoring-knowledge__prompt-list" :aria-label="tr('写作起点')">
        <button v-for="task in (externalAssistant ? chapterTasks : emptyBook ? startingPoints : suggestedTasks)" :key="task.suggestion" type="button" @click="chooseSuggestion(task)"><WorkbenchIcon :name="task.id === 'free' ? 'message-square' : 'search'" :size="15" /><span>{{ tr(task.label) }}</span></button>
      </div>
    </div>
    </div>
    </template>
  </section>
</template>

<script setup>
import { useAssistantReferences } from '../../composables/useAssistantReferences.js'
import { FILE_TYPES, REFERENCE_LIMIT } from '../../services/agents/authoring/assistantReferences.js'
import { workspaceBinding } from '../../services/storage/workspaceBinding.js'
import AssistantPersonalization from './AssistantPersonalization.vue'
import { confirmMemoryCandidate, listMemoryCandidates, rejectMemoryCandidate } from '../../services/memory/memoryCandidates.js'
import AuthoringActionConfirmation from './AuthoringActionConfirmation.vue'
import { WRITING_SKILL_METHODS } from '../../../shared/writingSkillMethodContract.js'
import { REVISION_MODES } from '../../../shared/revisionModeContract.js'
import { desktopAssistantAvailable, desktopEditAnswerText, externalAssistant } from '../../composables/useDesktopAssistantRuntime.js'
import ChapterReviewHistory from './ChapterReviewHistory.vue'
import AuthoringAssistantModel from './AuthoringAssistantModel.vue'
import AssistantMessageQueue from './AssistantMessageQueue.vue'
import { inlineChapterEdits, isInlineChapterChange } from '../../services/writing/assistantEditDecorations.js'
import AssistantChangesDiff from './AssistantChangesDiff.vue'
import { assistantChangeGroup } from '../../services/agents/authoring/assistantChangeDiff.js'
import { useProjectInfoPanel } from '../../composables/useProjectInfoPanel.js'
import { loadWritingBookDetails } from '../../services/writing/writingBooksRepository.js'
import { readAssistantEditReceipt } from '../../services/storage/kernelAssistantStorage.js'
import { pendingAssistantEdit, assistantConversationWorkingSet, assistantEditActionGroups, resolveAssistantEditReview } from '../../services/agents/authoring/assistantEditReviewState.js'
import AssistantToolActivity from './AssistantToolActivity.vue'
import AssistantSourceList from './AssistantSourceList.vue'
import AuthoringAssistantPermissions from './AuthoringAssistantPermissions.vue'
import AssistantUserInput from './AssistantUserInput.vue'
import AssistantMessageActions from './AssistantMessageActions.vue'
import AssistantConversationList from './AssistantConversationList.vue'
import { promptPreviewKey, closePromptPreview } from '../../composables/usePromptPreview.js'
const PromptPreviewPanel = defineAsyncComponent(() => import('../agent/PromptPreviewPanel.vue'))
const AuthoringRunLogDrawer = defineAsyncComponent(() => import('./AuthoringRunLogDrawer.vue'))
import { assistantUsageDetails } from './assistantUsageLabel.js'
import { formatUiNumber, tr, uiLocale } from '../../i18n/index.js'
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onDeactivated, onMounted, ref, unref, watch } from 'vue'
import WorkbenchIcon from '../workbench/WorkbenchIcon.vue'
import { vWorkbenchTooltip } from '../workbench/workbenchTooltip.js'
import { marked } from 'marked'
import { sanitizeHtml } from '../../utils/sanitize.js'
import { assistantErrorText, isAssistantContextOverflow } from '../../../shared/assistantErrors.js'

function visibleAgentText(message) {
  const draft = message.status === 'running' && message.generatedDrafts?.findLast(item => item.status === 'generating')?.text
  if (draft && !String(message.text || '').includes(draft)) return [message.text, draft].filter(Boolean).join('\n\n')
  return desktopEditAnswerText(message.text)
}
function renderAssistantAnswer(text) {
  return sanitizeHtml(marked.parse(String(text || '').trim(), { async: false, gfm: true, breaks: true }))
}
const AuthoringAgentTools = defineAsyncComponent(() => import('./AuthoringAgentTools.vue'))
const WorldbookSourceImportDialog = defineAsyncComponent(() => import('../worldbook/WorldbookSourceImportDialog.vue'))
const AuthoringGoalReview = defineAsyncComponent(() => import('./AuthoringGoalReview.vue'))

import { mentionAtCursor, filterMentions, applyMention } from '../../services/agents/storyagent/panelComposer.js'
import { recordKnowledgeSeamFocus } from '../../composables/useAuthoringKnowledgeAssistant.js'
import { workspacePopupViewport } from '../../services/workspace/workspacePopupPosition.js'

const props = defineProps({
  assistant: { type: Object, default: null },
  agentState: { type: Object, default: () => ({}) },
  reviewWorkflow: { type: Object, default: null },
  chapterId: String,
  projectId: { type: String, default: '' },
  projectTitle: { type: String, default: '' },
  documentTitle: { type: String, default: '' },
  expanded: Boolean,
  emptyBook: Boolean,
  messages: { type: Array, default: () => [] },
  draft: { type: String, default: '' },
  selectedIntent: { type: String, default: 'free' },
  busy: Boolean,
  error: { type: String, default: '' },
  persistenceError: { type: String, default: '' },
  notice: { type: Object, default: null }
})
const emit = defineEmits(['update:draft', 'select-intent', 'ask', 'cancel', 'retry', 'open-evidence', 'review-notice', 'open-illustrator', 'direct-writing', 'active-question'])
const feedbackRevision = ref(0)
const feedbackCards = computed(() => {
  feedbackRevision.value
  const cards = new Map()
  if (props.busy) return cards
  const pending = new Set(listMemoryCandidates({ scope: 'global-author', status: 'pending' }).map(row => row.id))
  let source
  for (const message of props.messages) {
    if (message.role === 'user') { source = message; continue }
    const proposal = source?.personalization
    if (proposal && !proposal.decided && source.question?.endsWith(proposal.question) && (message.status === 'completed' || message.answer)) {
      if (proposal.kind === 'focus' || pending.has(proposal.candidateId)) {
        cards.set(message.id, { ...proposal, userId: source.id, title: proposal.kind === 'focus' ? '更新本书最近重点' : '加入作者偏好（跨书）' })
      }
      source = null
    }
  }
  return cards
})
async function applyFeedback(messageId, accept) {
  const proposal = feedbackCards.value.get(messageId)
  if (!proposal || props.busy) return
  if (proposal.kind === 'focus') await props.assistant?.decideFocus(proposal.userId, accept)
  else {
    if (!listMemoryCandidates({ status: 'pending' }).some(row => row.id === proposal.candidateId)) { feedbackRevision.value++; return }
    const result = (accept ? confirmMemoryCandidate : rejectMemoryCandidate)(proposal.candidateId)
    if (!result) return
    window.dispatchEvent(new Event('assistant-preferences-updated'))
  }
  feedbackRevision.value++
}
const projectInfo = useProjectInfoPanel()
const projectInfoError = ref('')
async function openWritingDirection() {
  projectInfoError.value = ''
  const id = props.projectId
  try {
    const book = await loadWritingBookDetails(id)
    if (props.projectId !== id) return
    if (book) projectInfo.open(book)
    else projectInfoError.value = tr('未找到该作品。')
  } catch (error) {
    if (props.projectId === id) projectInfoError.value = error.message
  }
}
const copiedAnswerId = ref('')
async function copyAnswer(message) {
  const text = message.text || message.answer?.answer || ''
  try { await navigator.clipboard.writeText(text); copiedAnswerId.value = message.id }
  catch { const range = document.createRange(); const answer = knowledgeRootRef.value?.querySelectorAll('.authoring-knowledge__answer-text'); const index = visibleMessages.value.filter(item => item.role === 'assistant').findIndex(item => item.id === message.id); if (answer?.[index]) { range.selectNodeContents(answer[index]); const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range) } }
}
const editingQuestionId = ref('')
const editedQuestion = ref('')
function cancelQuestionEdit() { editingQuestionId.value = ''; editedQuestion.value = '' }
function fitEditedQuestion(event) { const input = event.target; input.style.height = 'auto'; input.style.height = `${input.scrollHeight}px` }
async function startQuestionEdit(message) {
  editingQuestionId.value = message.id; editedQuestion.value = message.request?.question ?? message.question
  await nextTick()
  const input = knowledgeRootRef.value?.querySelector('.authoring-knowledge__edit-input')
  if (input) { fitEditedQuestion({ target: input }); input.focus() }
}
async function saveQuestionEdit(message) {
  const text = editedQuestion.value.trim()
  if (!text || props.busy || props.agentState.adoptionBusy) return
  const pending = props.assistant?.editQuestion?.(message.id, text)
  await nextTick()
  const current = props.messages.find(item => item.id === message.id)
  if ((current?.request?.question ?? current?.question) === text) cancelQuestionEdit()
  const succeeded = await pending
  if (succeeded) cancelQuestionEdit()
}
function continueFromAnswer(message) {
  if (props.assistant?.continueFromMessage?.(message.id)) { cancelQuestionEdit(); searchTerm.value = ''; nextTick(() => draftInputRef.value?.focus()) }
}
watch(() => [props.projectId, unref(props.assistant?.sessions)?.find(session => session.active)?.sessionId], () => { cancelQuestionEdit(); closePromptPreview({ restoreFocus: false }) })
const promptPreviewOpen = computed(() => Boolean(promptPreviewKey.value && props.messages.some(message => message.promptSnapshotKey === promptPreviewKey.value || message.narrativePromptKey === promptPreviewKey.value)))
watch(() => props.projectId, () => closePromptPreview({ restoreFocus: false }))
onDeactivated(() => closePromptPreview({ restoreFocus: false }))
onBeforeUnmount(() => closePromptPreview({ restoreFocus: false }))
const {
  catalogue, catalogueError, loadCatalogue, referencePicker, referenceQuery, referenceSearch, referenceCandidates, selectCategory,
  references, atLimit, referenceSelected, toggleReference, addReferences, removeReference,
  fileInput, fileLoading, fileError, openAttachment, attachFiles
} = useAssistantReferences(props, emit)
const referenceCategories = [
  { id: 'chapter', title: '引用章节', icon: 'book' },
  { id: 'world', title: '引用设定', icon: 'setting-file' },
  { id: 'source', title: '引用已有资料', icon: 'archive' }
]
const referenceIcon = entry => ({ chapter: 'chapter', worldbook: 'setting-file', selection: 'quote' })[entry.type] || 'source-file'
function toggleReferenceMenu(menu) {
  if (!menu.open) selectCategory('')
  placeMenu(menu)
}
function backToCategories() {
  selectCategory('')
  nextTick(() => toolsRef.value?.querySelector('button:not(:disabled)')?.focus({ preventScroll: true }))
}
const fileImportOpen = ref(false)
let importOwner = ''
function openFileImport() {
  closeMenu(toolsRef.value, true)
  if (externalAssistant.value || workspaceBinding().storage === 'data-kernel') { openAttachment(); return }
  importOwner = props.projectId
  fileImportOpen.value = true
}
async function filesImported(payload) {
  fileImportOpen.value = false
  if (String(payload?.bookId || '') !== props.projectId || importOwner !== props.projectId) return
  await nextTick()
  addReferences((payload.sources || []).map(source => ({ id: String(source.id), type: 'source', title: source.title })))
}
function startConversation() { if (props.assistant?.newConversation?.()) { historyOpen.value = false; emit('active-question', ''); nextTick(() => draftInputRef.value?.focus()) } }
function selectConversation(id) { if (props.assistant?.selectSession?.(id)) { historyOpen.value = false; emit('active-question', ''); nextTick(() => draftInputRef.value?.focus()) } }

watch(() => props.projectId, () => { fileImportOpen.value = false; historyOpen.value = false })
const knowledgeRootRef = ref(null)
const goalReviewRef = ref(null)
let pendingReviewFocus = false
const reviewOpen = ref(props.reviewWorkflow?.goalMode.value && props.reviewWorkflow?.panelOpen.value)
watch(() => [props.reviewWorkflow?.goalMode.value, props.reviewWorkflow?.panelOpen.value], ([goalMode, open]) => { reviewOpen.value = Boolean(goalMode && open) })
function openReview() {
  if (props.busy || props.emptyBook) return
  if (props.reviewWorkflow?.open({ goalMode: true })) {
    pendingReviewFocus = true
    reviewOpen.value = true
  }
}
watch(goalReviewRef, (review) => {
  if (!review || !pendingReviewFocus) return
  nextTick(() => {
    if (!reviewOpen.value || goalReviewRef.value !== review) return
    pendingReviewFocus = false
    knowledgeRootRef.value?.querySelector('.goal-review-controls textarea:not(:disabled)')?.focus({ preventScroll: true })
  })
})
async function requestSpotFix(target) {
  if (!target) return
  const sent = props.assistant?.requestSpotFix(target)
  closeReview()
  historyOpen.value = false
  await sent
}
function closeReview() {
  pendingReviewFocus = false
  reviewOpen.value = false
  nextTick(() => draftInputRef.value?.focus({ preventScroll: true }))
}
// 点证据先在助手内预览；对 K 可映射的来源（世界设定/历史/相关记忆）同时登记
// 为下一次提问的可信点名来源（受限 I0，默认关）。正文/大纲/现场等不可
// 映射来源不登记——不制造注定失败的接缝请求。
const SEAM_MAPPABLE_AUTHORITIES = ['worldbook', 'history', 'memory']
function onEvidenceClick(evidence, trigger) {
  if (evidence && SEAM_MAPPABLE_AUTHORITIES.includes(evidence.authority)) {
    recordKnowledgeSeamFocus(evidence.sourceRef, evidence.projectId)
  }
  emit('open-evidence', evidence, trigger)
}

const threadRef = ref(null)
let activeQuestionFrame = null
let lastActiveQuestionId = ''
let focusedQuestion = null
let lastThreadPosition = null
let positionRestoreFrame = null
let positionRestoreSequence = 0
let threadRestorePending = false
function discardThreadRestore() {
  positionRestoreSequence += 1
  threadRestorePending = false
  if (positionRestoreFrame !== null) window.cancelAnimationFrame(positionRestoreFrame)
  positionRestoreFrame = null
}
function queueThreadRestore(position) {
  discardThreadRestore()
  threadRestorePending = true
  const sequence = positionRestoreSequence
  nextTick(() => {
    if (sequence !== positionRestoreSequence) return
    positionRestoreFrame = window.requestAnimationFrame(() => {
      if (sequence !== positionRestoreSequence) return
      positionRestoreFrame = null
      threadRestorePending = false
      if (reviewOpen.value) return
      restoreThreadPosition(position)
      updateActiveQuestion()
    })
  })
}
function updateActiveQuestion() {
  if (activeQuestionFrame !== null) return
  activeQuestionFrame = window.requestAnimationFrame(() => {
    activeQuestionFrame = null
    if (threadRestorePending) return
    const thread = threadRef.value
    if (!thread?.getClientRects().length) return
    const questions = Array.from(thread.querySelectorAll('[data-message-id]'))
    let active = questions[0]
    if (focusedQuestion && Math.abs(thread.scrollTop - focusedQuestion.scrollTop) < 1) {
      active = questions.find(question => question.dataset.messageId === focusedQuestion.id) || active
    } else {
      focusedQuestion = null
      if (thread.scrollHeight - thread.clientHeight - thread.scrollTop < 8) active = questions[questions.length - 1]
      else for (const question of questions) {
        if (question.offsetTop > thread.scrollTop + 24) break
        active = question
      }
    }
    const id = active?.dataset.messageId || ''
    if (id !== lastActiveQuestionId) { lastActiveQuestionId = id; emit('active-question', id) }
    lastThreadPosition = captureThreadPosition()
  })
}
function captureThreadPosition() {
  const thread = threadRef.value
  if (!thread) return null
  const anchor = Array.from(thread.querySelectorAll('[data-message-id]')).find(question => question.dataset.messageId === lastActiveQuestionId)
  return {
    projectId: props.projectId,
    messageCount: props.messages.length,
    atBottom: !focusedQuestion && thread.scrollHeight - thread.clientHeight - thread.scrollTop < 8,
    id: lastActiveQuestionId,
    offset: anchor ? anchor.offsetTop - thread.scrollTop : 0,
    scrollTop: thread.scrollTop,
    pinned: focusedQuestion?.id === lastActiveQuestionId
  }
}
function restoreThreadPosition(position) {
  const thread = threadRef.value
  if (!position || position.projectId !== props.projectId || position.messageCount !== props.messages.length || !thread?.getClientRects().length) return
  const anchor = Array.from(thread.querySelectorAll('[data-message-id]')).find(question => question.dataset.messageId === position.id)
  thread.scrollTop = position.atBottom ? thread.scrollHeight : anchor ? Math.max(0, anchor.offsetTop - position.offset) : position.scrollTop
  focusedQuestion = position.pinned && anchor ? { id: position.id, scrollTop: thread.scrollTop } : null
  updateActiveQuestion()
}
let reviewThreadPosition = null
watch(reviewOpen, (open) => {
  if (open) {
    discardThreadRestore()
    reviewThreadPosition = lastThreadPosition || captureThreadPosition()
    return
  }
  queueThreadRestore(reviewThreadPosition)
})
watch(() => props.expanded, () => {
  if (reviewOpen.value) return
  const position = lastThreadPosition || captureThreadPosition()
  queueThreadRestore(position)
})
const draftInputRef = ref(null)
const composing = ref(false)
const searchOpen = ref(false)
const historyOpen = ref(false)
const searchTerm = ref('')
const searchInputRef = ref(null)
const toolsRef = ref(null)
const purposeRef = ref(null)
const sendOptionsRef = ref(null)
const expandedSources = ref(new Set())
const menusToPlace = new Set()
let menuFrame = null
function placeMenu(menu) {
  if (!menu) return
  menusToPlace.add(menu)
  if (menuFrame !== null) return
  menuFrame = window.requestAnimationFrame(() => {
    menuFrame = null
    for (const pending of menusToPlace) positionMenu(pending)
    menusToPlace.clear()
  })
}
function positionMenu(menu) {
  const panel = menu?.querySelector('.authoring-knowledge__tool-menu')
  if (!panel) return
  if (!menu.open) return
  const anchor = panel.offsetParent
  const trigger = menu.querySelector('summary')?.getBoundingClientRect()
  if (!anchor || !trigger) return
  const host = anchor.getBoundingClientRect()
  const scale = host.width / anchor.offsetWidth || 1
  const viewport = workspacePopupViewport()
  const bounds = knowledgeRootRef.value?.getBoundingClientRect()
  const top = Math.max(viewport.top, bounds?.top || 0)
  const bottom = Math.min(viewport.bottom, bounds?.bottom ?? Infinity)
  const referenceMenu = menu === toolsRef.value
  const vertical = referenceMenu ? menu.closest('.authoring-knowledge__input-row').getBoundingClientRect() : trigger
  const anchorTop = referenceMenu
    ? menu.closest('footer').querySelector('.assistant-document-context')?.getBoundingClientRect().top ?? vertical.top
    : vertical.top
  const availableAbove = anchorTop - top - 8
  const availableBelow = bottom - vertical.bottom - 8
  if (referenceMenu) panel.style.setProperty('--assistant-menu-width', Math.floor(vertical.width / scale) + 'px')
  const height = (panel.scrollHeight + 2) * scale
  const below = availableBelow >= height || availableBelow > availableAbove
  const maxHeight = Math.max(44, Math.min(below ? availableBelow : availableAbove, referenceMenu ? 350 * scale : Infinity))
  panel.style.maxHeight = `${maxHeight / scale}px`
  panel.style.bottom = 'auto'
  panel.style.right = 'auto'
  const width = panel.getBoundingClientRect().width
  const viewportLeft = Math.max(viewport.left, bounds?.left ?? 0)
  const viewportRight = Math.min(viewport.right, bounds?.right ?? Infinity)
  const align = referenceMenu ? vertical.left : trigger.right - width
  const left = Math.max(viewportLeft + 8, Math.min(align, viewportRight - width - 8))
  panel.style.left = `${(left - host.left) / scale}px`
  panel.style.top = `${(below ? vertical.bottom + 6 : anchorTop - Math.min(height, maxHeight) - 6) / scale - host.top / scale}px`

}
function closeMenu(menu, restoreFocus = false) {
  if (!menu?.open) return
  menu.open = false
  if (restoreFocus) menu.querySelector('summary')?.focus({ preventScroll: true })
}
function leaveMenu(event) {
  const menu = event.currentTarget
  // Clicking a label or menu padding blurs the focused control with no next
  // focus target. Keep the details open: closing it during that mouse press
  // invalidates Blink's hit-test position before its text-selection handler.
  // Outside pointer presses are handled by closeMenusOutside; Tab navigation
  // supplies an explicit relatedTarget and may close the menu here.
  if (event.relatedTarget && !menu.contains(event.relatedTarget)) closeMenu(menu)
}
function closeMenusOutside(event) {
  for (const menu of [toolsRef.value, purposeRef.value, sendOptionsRef.value]) {
    if (!menu?.contains(event.target)) closeMenu(menu)
  }
}
function focusFirstMenu(menu) {
  if (!menu) return
  menu.open = true
  nextTick(() => menu.querySelector('button:not(:disabled)')?.focus({ preventScroll: true }))
}
function useTool(tool) {
  closeMenu(toolsRef.value, true)
  closeMenu(purposeRef.value)
  closeMenu(sendOptionsRef.value)
  if (tool === 'review') openReview()
  else if (tool === 'illustrator') emit('open-illustrator')
}
function fitDraft() {
  const input = draftInputRef.value
  if (!input?.getClientRects().length) return
  input.style.height = '0px'
  input.style.height = `${Math.min(160, Math.max(28, input.scrollHeight))}px`
  for (const menu of [toolsRef.value, purposeRef.value, sendOptionsRef.value]) if (menu?.open) placeMenu(menu)
}
function resizeConversation(event) {
  // A thread scroll is authored navigation, not a layout change to undo.
  if (event?.type === 'scroll') {
    if (event.target?.closest?.('.authoring-knowledge__tool-menu')) return
    for (const menu of [toolsRef.value, purposeRef.value, sendOptionsRef.value]) if (menu?.open) placeMenu(menu)
    return
  }
  const position = lastThreadPosition || captureThreadPosition()
  fitDraft()
  if (!reviewOpen.value) queueThreadRestore(position)
}
onMounted(() => { document.addEventListener('pointerdown', closeMenusOutside); window.addEventListener('resize', resizeConversation); document.addEventListener('scroll', resizeConversation, true); window.visualViewport?.addEventListener('resize', resizeConversation) })
onBeforeUnmount(() => { document.removeEventListener('pointerdown', closeMenusOutside); window.removeEventListener('resize', resizeConversation); document.removeEventListener('scroll', resizeConversation, true); window.visualViewport?.removeEventListener('resize', resizeConversation); discardThreadRestore(); if (activeQuestionFrame !== null) window.cancelAnimationFrame(activeQuestionFrame); if (menuFrame !== null) window.cancelAnimationFrame(menuFrame); menusToPlace.clear() })
watch(() => [props.draft, props.expanded, props.projectId, props.selectedIntent], () => nextTick(fitDraft), { immediate: true })
watch(draftInputRef, () => nextTick(fitDraft))
watch(() => [referencePicker.value, referenceQuery.value, referenceCandidates.value.length, references.value.length], () => nextTick(() => placeMenu(toolsRef.value)))
watch(() => [props.agentState.permission?.mode, props.agentState.permission?.scope, props.agentState.permission?.chapterIds?.length], () => nextTick(() => { if (purposeRef.value?.open) placeMenu(purposeRef.value) }))
const declinedInputCandidate = ref('')
const inputCandidateKey = computed(() => `${props.projectId}:${props.messages.at(-1)?.id || ''}:${unref(props.assistant?.inputCandidate) || ''}`)
const inputCandidate = computed(() => !externalAssistant.value && props.agentState.enabled && !props.draft && !props.busy && !props.agentState.adoptionBusy && !composing.value && inputCandidateKey.value !== declinedInputCandidate.value ? unref(props.assistant?.inputCandidate) || '' : '')
function acceptInputCandidate() {
  if (!inputCandidate.value) return
  emit('update:draft', tr(inputCandidate.value))
  nextTick(() => { const input = draftInputRef.value; input?.focus({ preventScroll: true }); input?.setSelectionRange(input.value.length, input.value.length) })
}
watch(inputCandidate, () => nextTick(fitDraft))
const editReceiptRevision = ref(0)
const editProposals = computed(() => {
  void editReceiptRevision.value
  // Read receipts for active messages only. Retained pre-HMR controllers may
  // still expose an old cross-conversation aggregate: do not use it here.
  return assistantConversationWorkingSet(props.messages.filter(message => !message.applyingDesktopEdit), readAssistantEditReceipt)
})
const desktopEditStates = computed(() => new Map(props.messages.flatMap(message => {
  if (!message.proposal?.desktopManuscript || message.applyingDesktopEdit) return []
  const working = editProposals.value.find(proposal => proposal.messageId === message.id)
  const receipt = unref(props.assistant?.editProposals)?.find(proposal => proposal.id === message.proposal.id)
    || resolveAssistantEditReview(message.proposal, readAssistantEditReceipt)
  return [[message.id, {
    pending: working?.changes.filter(change => pendingAssistantEdit(working, change)).length || 0,
    saved: receipt?.changes?.filter(change => change.status === 'adopted').length || 0
  }]]
})))
const chapterEditLinks = computed(() => new Map(editProposals.value.map(proposal => {
  const chapters = new Map()
  for (const change of inlineChapterEdits(proposal)) {
    const entry = chapters.get(change.targetId)
    if (entry) entry.count++
    else chapters.set(change.targetId, { chapterId: change.targetId, title: change.label || tr('正文'), changeId: change.changeId, count: 1 })
  }
  return [proposal.messageId, [...chapters.values()]]
})))
const sidebarEditProposals = computed(() => editProposals.value.map(proposal => ({
  ...proposal,
  changes: proposal.changes.filter(change => !isInlineChapterChange(change)),
  receipt: proposal.receipt ? { ...proposal.receipt, changes: proposal.receipt.changes.filter(change => !isInlineChapterChange(change)) } : null
})).filter(proposal => proposal.changes.length))

const pendingActionBusy = ref(false)
const pendingActionError = ref('')
const pendingActionNotice = ref('')
function savedTargetNames(message) {
  return [...new Set((message.proposal?.receipt?.changes || []).map(row => row.label || row.title || row.targetId))]
}
async function resolveEditConflict({ proposalId, changeIds, acknowledge }) {
  if (pendingActionBusy.value || props.busy || props.agentState.adoptionBusy) return
  const assistant = props.assistant, projectId = props.projectId
  const proposal = editProposals.value.find(item => item.id === proposalId)
  if (!proposal) return
  const preference = JSON.parse(JSON.stringify(props.agentState.permission || {}))
  pendingActionBusy.value = true; pendingActionError.value = ''; pendingActionNotice.value = ''
  try {
    if (!assistant.reviewProposal(proposal.messageId, { locate: false })) throw new Error(unref(assistant.error) || '找不到建议，未写入修改。')
    if (!await assistant.setAgentPermission(preference)) throw new Error(unref(assistant.error) || '授权未完成，未写入修改。')
    if (props.projectId !== projectId) return
    const ok = await assistant.applyAgentProposal({ permission: preference, changeIds, acknowledge })
    if (props.projectId !== projectId) return
    if (!ok) pendingActionError.value = unref(assistant.error) || '未保存，请重新读取对比。'
    else pendingActionNotice.value = acknowledge.resolutions.every(item => item.after === item.expected.text) ? '已确认保留当前版本。' : '已保存你确认的版本，可撤销本次修改。'
  } catch (error) {
    if (props.projectId === projectId) pendingActionError.value = error.message || '未保存，建议已保留。'
  } finally { editReceiptRevision.value++; pendingActionBusy.value = false }
}
async function applyAllEdits({ undo = false, discard = false, group = '全部', proposalId = null, changeIds = null, selections = null } = {}) {
  if (pendingActionBusy.value || props.busy || props.agentState.adoptionBusy) return
  const assistant = props.assistant, projectId = props.projectId
  const originalSession = unref(assistant?.sessions)?.find(session => session.active)?.sessionId
  const preference = JSON.parse(JSON.stringify(props.agentState.permission || {}))
  pendingActionBusy.value = true; pendingActionError.value = ''; pendingActionNotice.value = ''
  let compatibility = false
  try {
    let ok
    // Keep the action planner in the live component: retained session controllers
    // can outlive HMR and otherwise keep an obsolete batch implementation.
    {
      // Retained live controllers keep their existing API until the task ends.
      compatibility = true
      const proposals = sidebarEditProposals.value.filter(proposal => !proposalId || proposal.id === proposalId)
      if (undo) proposals.sort((a, b) => (b.receipt?.adoptedAt || 0) - (a.receipt?.adoptedAt || 0))
      ok = true
      const failures = []
      for (const proposal of proposals) {
        const matches = change => (group === '全部' || assistantChangeGroup(change) === group) && (!changeIds || changeIds.includes(change.changeId)) && (!selections || selections.some(item => item.proposalId === proposal.id && item.changeIds.includes(change.changeId)))
        const pendingIds = proposal.changes.filter(change => pendingAssistantEdit(proposal, change) && matches(change)).map(change => change.changeId)
        const adoptedIds = (proposal.receipt?.changes || []).filter(matches).map(change => change.changeId)
        const actions = [...(undo && adoptedIds.length ? [{ undo: true, changeIds: adoptedIds }] : []), ...assistantEditActionGroups(proposal, pendingIds).map(changeIds => ({ discard: undo || discard, changeIds }))]
        for (const action of actions) {
          if (props.projectId !== projectId) return
          if (!assistant?.reviewProposal?.(proposal.messageId, { locate: false })) { failures.push('无法打开建议，记录已保留。'); continue }
          if (!undo && !discard && !await assistant.setAgentPermission(preference)) { failures.push(unref(assistant?.error) || '授权失败，未写入修改。'); break }
          if (!await assistant.applyAgentProposal({ ...action, permission: preference })) failures.push(unref(assistant?.error) || '修改冲突，建议已保留。')
        }
      }
      // Completing the whole review persists a terminal decision, rather than
      // setting a component visibility flag. Receipts remain as history.
      if (!failures.length && group === '全部' && !proposalId && !changeIds && !selections) {
        for (const proposal of proposals) {
          if (props.projectId !== projectId) return
          if (chapterEditLinks.value.get(proposal.messageId)?.length) continue
          if (!assistant.reviewProposal(proposal.messageId, { locate: false }) || !await assistant.applyAgentProposal({ acknowledge: { action: 'finish-review' } })) {
            failures.push(unref(assistant.error) || '审阅结果尚未归档，请重试。')
          }
        }
      }
      ok = failures.length === 0
      if (!ok) pendingActionError.value = `${failures.length} 组未处理，其他条目已继续处理。${[...new Set(failures)].join('；')}`
    }
    if (props.projectId !== projectId) return
    if (!ok) pendingActionError.value ||= unref(assistant?.error) || (undo ? '部分修改未撤销，原记录已保留。' : '部分修改未采纳，剩余建议已保留。')
    else if (discard) pendingActionNotice.value = '已保留现有内容，所选建议已忽略。'
    else pendingActionNotice.value = selections || proposalId || changeIds ? (undo ? '已撤销所选修改。' : '已采纳所选修改。') : group === '全部' ? (undo ? '已撤销全部修改。' : '已采纳全部修改。') : tr(undo ? '已撤销{group}修改。' : '已采纳{group}修改。', { group: tr(group) })
  } catch (error) {
    if (props.projectId === projectId) pendingActionError.value = error.message || '操作未完成，修改记录已保留。'
  } finally {
    try {
      if (compatibility && props.projectId === projectId) {
        if (originalSession) assistant.selectSession?.(originalSession)
        await assistant.setAgentPermission?.(preference)
      }
    } catch (error) {
      if (props.projectId === projectId) pendingActionError.value ||= error.message || '会话权限恢复失败，请查看当前权限。'
    } finally { editReceiptRevision.value++; pendingActionBusy.value = false }
  }
}
watch(() => props.projectId, () => { pendingActionError.value = ''; pendingActionNotice.value = ''; projectInfoError.value = '' })
const permissionLabel = computed(() => ({ read: '只读', review: '审阅修改', auto: '自动修改' })[props.agentState.permission?.mode] || '审阅修改')
const permissionScopeLabel = computed(() => { const policy = props.agentState.permission || {}; return policy.scope === 'book' ? '全部章节' : (!policy.scope || policy.scope === 'current') ? '当前章节' : '自定义' })
const discussing = computed(() => props.selectedIntent === 'free')
const placeholder = computed(() => externalAssistant.value ? '查阅本书，或说说想怎样修改…' : props.agentState.enabled ? '讨论情节、查阅资料，或说说想怎样修改…' : '说说你的故事想法…')
const suggestedTasks = Object.freeze([
  { id: 'whole-book', label: '理清人物关系', suggestion: '请根据已有正文和设定梳理主要人物的关系，并列出出处。没有依据的关系请不要补全。' },
  { id: 'whole-book', label: '回顾前文', suggestion: '请根据已有正文整理前情，按事件先后列出重要变化，并标注对应原文。' },
  { id: 'free', label: '讨论下一段', suggestion: '我想讨论接下来的一段该怎么写。请先问我想推动哪件事，再一起想人物的选择和后果。' }
])
const chapterTasks = [
  { id: 'free', label: '核对本章设定', suggestion: '请核对本章正文与本书设定，指出有依据的矛盾，并引用原句。' },
  suggestedTasks[2]
]
const startingPoints = Object.freeze([
  { id: 'free', label: '构思人物', suggestion: '我想先构思一个人物。请和我讨论他的处境、愿望和冲突，先给几个方向让我选择。' },
  { id: 'free', label: '展开情节', suggestion: '我有一个故事想法，想和你讨论它能怎样展开。先帮我梳理需要想清楚的问题。' },
  { id: 'free', label: '想个开场', suggestion: '我想讨论故事的第一场戏。请先和我确定人物、场景和开场冲突，再一起尝试写出来。' }
])
function visibleEvidence(message) {
  return expandedSources.value.has(message.id) ? message.answer.evidence : message.answer.evidence.slice(0, 3)
}
function toggleSources(id) {
  const next = new Set(expandedSources.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  expandedSources.value = next
}
const visibleMessages = computed(() => {
  const query = searchTerm.value.trim().toLocaleLowerCase('zh-CN')
  if (!query) return props.messages
  return props.messages.filter((message) => [message.question, message.answer?.answer, message.text]
    .filter(Boolean)
    .some((value) => String(value).toLocaleLowerCase('zh-CN').includes(query)))
})

function formatTime(value) {
  const date = new Date(Number(value) || Date.now())
  return date.toLocaleTimeString(uiLocale.value, { hour: '2-digit', minute: '2-digit', hour12: false })
}

function staleSource(answer, sourceRef) {
  return (answer?.staleSources || []).some((item) => item.sourceRef === sourceRef)
}

function formatCalculationInput(item = {}) {
  return `${item.label || '输入'} ${item.value ?? ''}${item.unit || ''}`.trim()
}

function formatCalculationResult(calculation = {}) {
  return `${calculation.result ?? ''}${calculation.unit || ''}`
}

function chooseSuggestion(task) {
  emit('select-intent', task.id)
  emit('update:draft', tr(task.suggestion))
  nextTick(() => draftInputRef.value?.focus({ preventScroll: true }))
}

function toggleSearch() {
  searchOpen.value = !searchOpen.value
  historyOpen.value = false
  if (searchOpen.value) nextTick(() => searchInputRef.value?.focus())
}
function toggleHistory() {
  const open = !historyOpen.value
  closeSearch()
  historyOpen.value = open
}

function closeSearch() {
  searchOpen.value = false
  searchTerm.value = ''
}



async function focusQuestion(id) {
  if (props.reviewWorkflow?.loading?.value || props.reviewWorkflow?.rewrite?.loading?.value) return
  discardThreadRestore()
  closeSearch()
  historyOpen.value = false
  if (reviewOpen.value) props.reviewWorkflow?.close?.({ restore: false })
  reviewOpen.value = false
  await nextTick()
  discardThreadRestore()
  const question = Array.from(threadRef.value?.querySelectorAll('[data-message-id]') || [])
    .find((element) => element.dataset.messageId === String(id))
  if (!question || !threadRef.value) return
  threadRef.value.scrollTop = Math.max(0, question.offsetTop - 20)
  focusedQuestion = { id: String(id), scrollTop: threadRef.value.scrollTop }
  question.focus({ preventScroll: true })
  lastActiveQuestionId = String(id)
  emit('active-question', lastActiveQuestionId)
  lastThreadPosition = captureThreadPosition()
}

watch(() => props.projectId, () => {
  discardThreadRestore()
  if (reviewOpen.value) props.reviewWorkflow?.close?.({ restore: false })
  reviewOpen.value = false
  closeSearch()
  historyOpen.value = false
  composing.value = false
  pendingReviewFocus = false
  closeMenu(toolsRef.value)
  closeMenu(purposeRef.value)
  closeMenu(sendOptionsRef.value)
  expandedSources.value = new Set()
  lastActiveQuestionId = ''
  focusedQuestion = null
  lastThreadPosition = null
  reviewThreadPosition = null
  emit('active-question', '')
})

defineExpose({ focusQuestion, focusDraft: () => {
  const input = reviewOpen.value ? knowledgeRootRef.value?.querySelector('.goal-review-controls textarea') : draftInputRef.value
  input?.focus({ preventScroll: true })
} })

const mention = ref(null)
const mentionIndex = ref(0)
const commandFocused = ref(false)
const commandDismissed = ref('')
const compactNotice = ref(false)
const canCompact = computed(() => !!unref(props.assistant?.canCompactContext))
const slashDraft = computed(() => props.draft.trim())
const commandMatches = computed(() => Boolean(props.assistant?.compactContext) && /^\/[\w\u4e00-\u9fff]*$/u.test(slashDraft.value)
  && ('/compact'.startsWith(slashDraft.value.toLowerCase()) || '/压缩上下文'.startsWith(slashDraft.value)))
const commandOpen = computed(() => commandFocused.value && !composing.value && commandMatches.value && commandDismissed.value !== slashDraft.value)
const compactCommandDescription = computed(() => props.busy ? '等当前任务结束后再压缩' : canCompact.value
  ? '保留聊天记录，缩短后续发送的上下文' : '至少需要三轮可压缩的对话')
function leaveCommand(event) {
  if (event.relatedTarget === draftInputRef.value || event.relatedTarget?.closest('.assistant-command-menu')) return
  commandFocused.value = false
  mention.value = null
}
async function runCompaction() {
  compactNotice.value = Boolean(await props.assistant?.compactContext())
}
function runSlashCommand() {
  if (!canCompact.value) return
  commandDismissed.value = slashDraft.value
  emit('update:draft', '')
  void runCompaction()
}
watch(() => props.draft, () => { commandDismissed.value = ''; compactNotice.value = false })
watch(() => props.messages, () => { compactNotice.value = false })
const mentionCandidates = computed(() => {
  if (!props.agentState.enabled || !props.projectId || !mention.value || composing.value) return []
  const context = catalogue.value
  const methods = WRITING_SKILL_METHODS.map(row => ({ id: row.id, title: '技法/' + row.title, type: 'method' }))
  const entries = filterMentions([...(context.worldEntries || []), ...(context.chapterEntries || []), ...(context.sourceEntries || [])], mention.value.token)
  return [...entries, ...filterMentions(methods, mention.value.token)]
})
function updateMention(input) {
  if (!input || composing.value || !props.agentState.enabled) { mention.value = null; return }
  const next = mentionAtCursor(input.value, input.selectionStart)
  if (next && !mention.value) loadCatalogue()
  if (next?.token !== mention.value?.token) mentionIndex.value = 0
  mention.value = next
}
function updateMentionCursor(event) { if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) updateMention(event.target) }
function updateMentionDraft(event) { emit('update:draft', event.target.value); updateMention(event.target) }
function pickMention(entry) {
  if (!mention.value || props.busy) return
  if (entry.type !== 'method' && !referenceSelected(entry) && !addReferences([entry])) return
  const result = applyMention(props.draft, mention.value.start, mention.value.token.length, entry.title)
  mention.value = null
  emit('update:draft', result.text)
  nextTick(() => { draftInputRef.value?.focus(); draftInputRef.value?.setSelectionRange(result.caret, result.caret) })
}
function draftKeydown(event) {
  if (event.isComposing || composing.value) return
  if (commandOpen.value) {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); commandDismissed.value = slashDraft.value; return }
    if ((event.key === 'Enter' && !event.shiftKey) || ['ArrowDown', 'ArrowUp'].includes(event.key)) {
      event.preventDefault()
      if (event.key === 'Enter') runSlashCommand()
      return
    }
  }
  if (mentionCandidates.value.length) {
    if (event.key === 'Escape') { event.preventDefault(); mention.value = null; return }
    if (['ArrowUp', 'ArrowDown'].includes(event.key)) { event.preventDefault(); mentionIndex.value = (mentionIndex.value + (event.key === 'ArrowDown' ? 1 : -1) + mentionCandidates.value.length) % mentionCandidates.value.length; return }
    if (['Tab', 'Enter'].includes(event.key) && !event.shiftKey) { event.preventDefault(); pickMention(mentionCandidates.value[mentionIndex.value] || mentionCandidates.value[0]); return }
  }
  if (inputCandidate.value && event.key === 'Escape') { event.preventDefault(); declinedInputCandidate.value = inputCandidateKey.value; return }
  if (inputCandidate.value && event.key === 'Tab' && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey) { event.preventDefault(); acceptInputCandidate(); return }
  if (event.key === 'Enter') submitOnEnter(event)
}
watch(() => props.projectId, () => { mention.value = null; mentionIndex.value = 0 })
const sendMode = ref('followup')
function setSendMode(mode, event) { sendMode.value = mode; closeMenu(event.target.closest('details'), true) }
watch(() => props.busy, busy => { if (!busy) { sendMode.value = 'followup'; closeMenu(sendOptionsRef.value) } })
async function editQueuedMessage(id) { if (props.assistant?.editQueuedMessage(id)) { await nextTick(); draftInputRef.value?.focus() } }
function submit() {
  if (fileLoading.value) return
  const question = props.draft.trim()
  if (!question) return
  if (commandMatches.value) { runSlashCommand(); return }
  compactNotice.value = false
  if (props.busy) { void props.assistant?.queueMessage({ question, intent: props.selectedIntent }, sendMode.value); return }
  emit('ask', { intent: props.selectedIntent === 'agent' ? 'agent' : discussing.value ? 'free' : 'whole-book', question })
}

function submitOnEnter(event) {
  if (event.shiftKey || event.isComposing || composing.value) return
  event.preventDefault()
  submit()
}

watch(() => [props.projectId, props.messages, props.messages.length, props.busy], (current, previous) => {
  const changedConversation = !previous || current[0] !== previous[0] || current[1] !== previous[1]
  const followLatest = changedConversation || lastThreadPosition?.atBottom !== false
    || (current[2] !== previous?.[2] && props.messages.at(-1)?.role === 'user')
  if (changedConversation) { searchTerm.value = ''; lastThreadPosition = null }
  nextTick(() => {
    discardThreadRestore()
    if (followLatest) focusedQuestion = null
    if (!props.messages.length) { lastActiveQuestionId = ''; emit('active-question', '') }
    if (followLatest && threadRef.value) threadRef.value.scrollTop = threadRef.value.scrollHeight
    updateActiveQuestion()
  })
}, { immediate: true })
watch(searchTerm, () => { focusedQuestion = null; nextTick(updateActiveQuestion) })
</script>

<style scoped>
.authoring-knowledge { --assistant-reading-width: 760px; --assistant-gutter: 16px; --assistant-input-padding: 14px; --assistant-input-radius: 20px; --assistant-input-min-height: 98px; position: relative; display: flex; min-width: 0; min-height: 0; height: 100%; flex-direction: column; color: var(--text-primary); background: var(--surface-assistant); font: 14px/1.5 var(--font-interface, var(--font-sans)); }
.authoring-knowledge__toolbar { display: flex; min-height: 52px; box-sizing: border-box; flex: none; align-items: center; justify-content: space-between; gap: 12px; padding: 7px 12px 7px 14px; border-bottom: 0; }
.authoring-knowledge__toolbar-primary { min-width: 0; }
.authoring-knowledge__toolbar-primary:empty { display: none; }
.authoring-knowledge__toolbar-actions { flex: none; margin-inline-start: auto; }
.authoring-knowledge__body { display: flex; min-width: 0; min-height: 0; flex: 1; flex-direction: column; }
.authoring-knowledge__model { display: grid; min-width: 0; gap: 1px; }
.authoring-knowledge__model strong { overflow: hidden; font-size: 14px; font-weight: 560; text-overflow: ellipsis; white-space: nowrap; }
.authoring-knowledge__model small { overflow: hidden; color: var(--text-secondary); font-size: 12px; text-overflow: ellipsis; white-space: nowrap; }
.authoring-knowledge__toolbar-actions { display: flex; align-items: center; gap: 2px; }
.authoring-knowledge__toolbar-actions > button { display: grid; flex: none; width: 36px; height: 36px; place-items: center; border: 0; border-radius: var(--workspace-radius, 10px); background: transparent; color: var(--text-secondary); cursor: pointer; }
.authoring-knowledge__toolbar-actions > button:hover, .authoring-knowledge__toolbar-actions > button.active { background: var(--surface-workbench-muted); color: var(--text-primary); }
.authoring-knowledge__search { display: grid; min-height: 44px; flex: none; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 7px; padding: 6px 10px; border-bottom: 1px solid var(--archive-paper-strong); color: var(--text-secondary); }
.authoring-knowledge__search input { min-width: 0; border: 0; outline: 0; background: transparent; color: var(--text-primary); font: inherit; font-size: 14px; }
.authoring-knowledge__search button { min-width: 36px; min-height: 36px; border-radius: 12px; border: 0; background: transparent; color: var(--text-secondary); font-size: 20px; cursor: pointer; }
.authoring-knowledge__history { position: absolute; z-index: 4; inset: 54px var(--assistant-gutter) auto; max-height: min(360px, 48vh); overflow-y: auto; padding: 8px; border: 1px solid var(--hairline-soft); border-radius: var(--radius-popover, 16px); background: var(--surface-workbench-overlay, var(--surface-workbench-raised)); box-shadow: var(--shadow-workbench-float); }
.authoring-knowledge__history > div { display: flex; align-items: center; justify-content: space-between; margin-bottom: 6px; }
.authoring-knowledge__history > div strong { font-size: 13px; }
.authoring-knowledge__history button { width: 100%; min-height: 36px; padding: 8px 10px; overflow: hidden; border: 0; border-radius: 10px; background: transparent; color: var(--text-secondary); font: inherit; font-size: 13px; text-align: start; text-overflow: ellipsis; white-space: nowrap; cursor: pointer; }
.authoring-knowledge__history > div button { width: auto; border: 0; color: var(--accent-primary, var(--accent)); }
.authoring-knowledge__history p { margin: 18px 0; color: var(--text-secondary); font-size: 13px; text-align: center; }
.authoring-knowledge__thread { position: relative; min-height: 0; flex: 1 1 auto; overflow-y: auto; overscroll-behavior: contain; padding: 20px var(--assistant-gutter) 28px; scrollbar-width: thin; scrollbar-color: var(--border-strong) transparent; }
.authoring-knowledge__question-row { display: flex; align-items: center; gap: 6px; width: fit-content; max-width: min(100%, calc(88% + 38px)); margin: 0 0 22px auto; }
.authoring-knowledge__question { min-width: 0; width: fit-content; max-width: 100%; margin: 0; padding: 10px 16px; border-radius: 18px; background: var(--surface-workbench-input); overflow-wrap: anywhere; }
.authoring-knowledge__question p { margin: 0; font: var(--assistant-question-size, 15px)/1.7 var(--font-interface, var(--font-sans)); }
.authoring-knowledge__answer { margin: 0 0 32px; }
.authoring-knowledge__answer-meta { display: flex; align-items: center; gap: 10px; margin-bottom: 12px; color: var(--text-secondary); font: 13px/1.5 var(--font-interface, var(--font-sans)); }
.authoring-knowledge__answer-meta > span { display: inline-flex; align-items: center; gap: 6px; color: var(--text-primary); font-weight: 500; }
.authoring-knowledge__answer-meta .is-grounded { color: var(--text-primary); }
.authoring-knowledge__answer-meta time { color: var(--text-muted); font-size: 12px; }
.authoring-knowledge__answer-text { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; font: var(--assistant-answer-size, 15px)/1.85 var(--font-interface, var(--font-sans)); }
.authoring-knowledge__markdown { white-space: normal; }
.authoring-knowledge__markdown :deep(p) { margin: 0 0 1em; }
.authoring-knowledge__markdown :deep(> :first-child) { margin-top: 0; }
.authoring-knowledge__markdown :deep(> :last-child) { margin-bottom: 0; }
.authoring-knowledge__markdown :deep(h1), .authoring-knowledge__markdown :deep(h2), .authoring-knowledge__markdown :deep(h3), .authoring-knowledge__markdown :deep(h4), .authoring-knowledge__markdown :deep(h5), .authoring-knowledge__markdown :deep(h6) { margin: 1.3em 0 .55em; color: var(--text-primary); font-size: 1.08em; font-weight: 600; line-height: 1.5; }
.authoring-knowledge__markdown :deep(strong) { font-weight: 600; }
.authoring-knowledge__markdown :deep(ul), .authoring-knowledge__markdown :deep(ol) { margin: .6em 0 1em; padding-inline-start: 1.5em; }
.authoring-knowledge__markdown :deep(li) { margin: .35em 0; padding-inline-start: .2em; }
.authoring-knowledge__markdown :deep(li > p) { margin: .35em 0; }
.authoring-knowledge__markdown :deep(hr) { margin: 1.3em 0; border: 0; border-top: 1px solid var(--hairline-soft); }
.authoring-knowledge__markdown :deep(blockquote) { margin: 1em 0; padding-inline-start: 1em; border-inline-start: 2px solid var(--hairline-soft); color: var(--text-secondary); }
.authoring-knowledge__markdown :deep(a) { color: var(--accent); text-decoration: underline; text-underline-offset: 3px; }
.authoring-knowledge__markdown :deep(pre) { max-width: 100%; overflow-x: auto; margin: 1em 0; padding: 12px; background: var(--surface-workbench-muted); border-radius: var(--radius-control); font-size: .88em; line-height: 1.6; }
.authoring-knowledge__markdown :deep(code) { font-family: var(--font-mono, monospace); white-space: pre-wrap; }
.authoring-knowledge__markdown :deep(pre code) { white-space: pre; }
.authoring-knowledge__markdown :deep(table) { display: block; max-width: 100%; overflow-x: auto; border-collapse: collapse; margin: 1em 0; font-size: .92em; }
.authoring-knowledge__markdown :deep(th), .authoring-knowledge__markdown :deep(td) { padding: 6px 10px; border-bottom: 1px solid var(--hairline-soft); text-align: start; }
.authoring-knowledge__markdown :deep(img) { max-width: 100%; height: auto; }

.authoring-knowledge__stale { margin: 0 0 10px; padding: 8px 10px; border-inline-start: 2px solid var(--signal-warm); background: color-mix(in srgb, var(--signal-warm) 8%, transparent); color: var(--text-secondary); font-size: 13px; line-height: 1.55; }
.authoring-knowledge__missing { margin: 12px 0 0; padding: 9px 10px 9px 28px; background: var(--archive-paper); color: var(--text-secondary); font-size: 13px; line-height: 1.6; }
.authoring-knowledge__calculations { display: grid; gap: 8px; margin-top: 12px; }
.authoring-knowledge__calculations > div { padding: 9px 10px; border: 1px solid var(--archive-paper-strong); border-radius: 12px; }
.authoring-knowledge__calculations strong, .authoring-knowledge__calculations p, .authoring-knowledge__calculations code { display: block; margin: 0 0 4px; font-size: 13px; }
.authoring-knowledge__calculations code { margin: 0; color: var(--accent-primary, var(--accent)); white-space: normal; }
.authoring-knowledge__evidence { margin-top: 14px; }
.authoring-knowledge__evidence-list { display: flex; flex-wrap: wrap; gap: 6px; }
.authoring-knowledge__evidence-list button { display: inline-flex; min-width: 0; max-width: 100%; align-items: center; gap: 7px; min-height: 32px; padding: 5px 9px; border: 1px solid var(--hairline-soft); border-radius: var(--workspace-radius, 10px); background: transparent; color: var(--text-secondary); font: 12px/1.5 var(--font-interface, var(--font-sans)); cursor: pointer; }
.authoring-knowledge__evidence-list button span { overflow: hidden; max-width: 250px; text-overflow: ellipsis; white-space: nowrap; }
.authoring-knowledge__evidence-list button:hover { background: var(--surface-workbench-muted); color: var(--text-primary); }
.authoring-knowledge__evidence-list button.is-stale { opacity: .66; }
.authoring-knowledge__evidence-list button.authoring-knowledge__more-sources { border-color: transparent; }
.authoring-knowledge__thinking { display: flex; align-items: center; gap: 8px; color: var(--text-secondary); font-size: 13px; }
.authoring-knowledge__thinking span { width: 7px; height: 7px; border-radius: 50%; background: var(--accent-primary, var(--accent)); animation: knowledge-pulse 900ms ease-in-out infinite alternate; }
.authoring-knowledge__notice, .authoring-knowledge__error { display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; margin-top: 10px; padding: 9px 10px; border: 0; border-radius: 12px; background: var(--archive-paper); color: var(--text-secondary); font-size: 13px; text-align: start; }
.authoring-knowledge__notice { cursor: pointer; }
.authoring-knowledge__notice small, .authoring-knowledge__error button { border: 0; background: transparent; color: var(--accent-primary, var(--accent)); cursor: pointer; }
.authoring-knowledge__no-results { margin-top: 20vh; color: var(--text-secondary); text-align: center; }
.authoring-knowledge__persistence-error { margin: 12px 0 0; color: var(--signal-warm); font-size: 13px; line-height: 1.6; }
.authoring-knowledge__composer { position: relative; z-index: 1; flex: none; padding: 10px var(--assistant-gutter) 16px; background: var(--surface-assistant); }
.authoring-knowledge__input-row { position: relative; box-sizing: border-box; display: flex; min-height: var(--assistant-input-min-height); flex-direction: column; align-items: stretch; gap: 12px; padding: var(--assistant-input-padding); border: 1px solid var(--hairline-soft); border-radius: var(--assistant-input-radius); background: var(--surface-workbench-input); box-shadow: none; }
.assistant-selection-quotes { display: flex; flex-wrap: wrap; gap: 4px; min-width: 0; max-height: 92px; overflow: auto; }
.assistant-question-refs { display: flex; flex-wrap: wrap; gap: 4px 8px; margin-block-end: 5px; font-size: 12px; color: var(--text-secondary); }
.assistant-question-refs > span { display: inline-flex; align-items: center; gap: 4px; min-width: 0; max-width: 100%; }
.assistant-question-refs > span > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.assistant-question-refs svg { flex: none; }
.assistant-file-notice { color: var(--text-secondary); font-size: 13px; }
.assistant-file-notice[role="alert"] { color: var(--signal-warm); }
.assistant-selection-quote { display: inline-flex; align-items: center; gap: 6px; min-width: 0; max-width: 100%; padding-inline-start: 7px; color: var(--text-secondary); background: var(--surface-workbench-muted); border: 1px solid var(--hairline-soft); border-radius: 6px; font-size: 13px; }
.assistant-selection-quote > svg { flex: none; }
.assistant-selection-quote span { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.assistant-selection-quote button { display: grid; place-items: center; flex: none; width: 26px; height: 26px; border: 0; border-radius: 5px; color: inherit; background: transparent; cursor: pointer; }
.assistant-selection-quote button:hover { background: var(--nav-hover); }
.authoring-knowledge__input-row:focus-within { outline: 2px solid var(--workbench-focus); outline-offset: 1px; border-color: transparent; }
.authoring-knowledge__input-row textarea { display: block; box-sizing: border-box; flex: none; width: 100%; min-width: 0; min-height: 28px; max-height: 160px; resize: none; border: 0; outline: 0; padding: 0 4px; background: transparent; color: var(--text-primary); font: 15px/28px var(--font-interface, var(--font-sans)); }
.authoring-knowledge__composer-actions { display: flex; min-width: 0; align-items: center; flex-wrap: nowrap; gap: 4px; }
.assistant-send-actions { display: flex; flex: none; align-items: center; gap: 2px; margin-inline-start: auto; }
.assistant-stop { display: grid; flex: none; width: 28px; height: 32px; padding: 0; place-items: center; border: 0; border-radius: 6px; background: transparent; color: var(--text-secondary); cursor: pointer; }
.assistant-stop:hover { background: var(--nav-hover); }
.assistant-stop :deep(svg) { fill: currentColor; stroke-width: 0; }
.assistant-send-options summary { width: 24px; height: 32px; padding: 0; justify-content: center; }
@media (pointer: coarse) { .assistant-stop, .assistant-send-options summary { width: 44px; min-height: 44px; } }
.authoring-knowledge__input-row textarea.has-input-candidate { padding-inline-end: 42px; }
.authoring-knowledge__input-row .assistant-input-candidate { position: absolute; inset-block-start: 12px; inset-inline-end: 14px; min-width: 30px; min-height: 28px; padding: 2px 5px; border: 1px solid var(--hairline-soft); border-radius: 5px; background: transparent; color: var(--text-muted); cursor: pointer; }
.assistant-input-candidate kbd { font: 11px/1.4 var(--font-interface); }
.authoring-knowledge__input-row .assistant-input-candidate:hover { background: var(--nav-hover); color: var(--text-primary); }
.assistant-input-candidate:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
@media (pointer: coarse) { .authoring-knowledge__input-row .assistant-input-candidate { min-width: 44px; min-height: 44px; inset-block-start: 4px; } .authoring-knowledge__input-row textarea.has-input-candidate { padding-inline-end: 50px; } }
.authoring-knowledge__input-row textarea::placeholder { color: var(--text-muted); opacity: 1; }
.authoring-knowledge__tools { position: relative; flex: none; }
.authoring-knowledge__purpose { position: relative; min-width: 0; flex: none; margin-inline-start: 0; }
.authoring-knowledge__tools summary { display: grid; width: var(--workspace-control-height, 36px); height: var(--workspace-control-height, 36px); place-items: center; border-radius: var(--workspace-radius, 10px); color: var(--text-secondary); cursor: pointer; list-style: none; }
.authoring-knowledge__tools summary::-webkit-details-marker, .authoring-knowledge__purpose summary::-webkit-details-marker { display: none; }
.authoring-knowledge__tools[open] summary, .authoring-knowledge__tools summary:hover { background: var(--surface-workbench-muted); color: var(--archive-ink); }
.authoring-knowledge__purpose summary { display: flex; min-width: 0; min-height: var(--workspace-control-height, 36px); box-sizing: border-box; align-items: center; gap: 4px; padding: 4px 5px; border-radius: var(--workspace-radius, 10px); color: var(--text-secondary); font: 13px/1.4 var(--font-interface, var(--font-sans)); white-space: nowrap; cursor: pointer; list-style: none; }
.authoring-knowledge__purpose summary small { font-size: 11px; color: var(--text-muted); }
.authoring-knowledge__purpose summary span { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.authoring-knowledge__purpose summary > svg { flex: none; }
.authoring-knowledge__purpose summary:hover, .authoring-knowledge__purpose[open] summary { background: var(--nav-hover); color: var(--text-primary); }
.authoring-knowledge__tool-menu { position: absolute; box-sizing: border-box; z-index: 5; inset-inline-start: 0; bottom: calc(100% + 14px); width: 210px; max-width: calc(100vw - 40px); overflow-y: auto; overscroll-behavior: contain; padding: 6px; border: 1px solid var(--hairline-soft); border-radius: var(--radius-popover, 16px); background: var(--surface-workbench-overlay, var(--surface-workbench-raised)); box-shadow: var(--shadow-workbench-float); }
.assistant-revision-mode { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 6px 8px 10px; color: var(--text-secondary); border-bottom: 1px solid var(--hairline-soft); }
.assistant-revision-mode select { font: inherit; color: var(--text-primary); background: var(--surface-workbench-raised); border: 1px solid var(--border-subtle); border-radius: var(--radius-control); padding: 3px 6px; }
.authoring-knowledge__purpose-menu { inset-inline-start: auto; inset-inline-end: 0; width: 250px; }
.authoring-knowledge__tool-menu button { display: flex; width: 100%; min-height: 42px; align-items: center; gap: 12px; padding: 10px 12px; border: 0; border-radius: 9px; background: transparent; color: var(--archive-ink); font: 14px/1.5 var(--font-interface, var(--font-sans)); text-align: start; cursor: pointer; }
.authoring-knowledge__tool-menu button small { display: block; margin-top: 3px; color: var(--text-muted); font-size: 12px; }
.authoring-knowledge__purpose-menu.is-compact { padding: 4px; }
.authoring-knowledge__purpose-menu.is-compact button small { display: none; }
.authoring-knowledge__tool-menu button:hover { background: var(--nav-hover); }
.authoring-knowledge__tool-menu button[aria-pressed="true"] { background: var(--nav-selected-secondary, var(--nav-selected)); color: var(--text-primary); }
.authoring-knowledge__tool-menu button > svg { flex: none; }
.authoring-knowledge__tools .authoring-knowledge__tool-menu { max-height: min(350px, 55vh); }
.authoring-knowledge__tools .authoring-knowledge__tool-menu.is-picking { width: min(386px, var(--assistant-menu-width, 284px)); }
.authoring-knowledge__tools .authoring-knowledge__tool-menu button { min-height: 36px; padding: 7px 10px; gap: 9px; }
.authoring-knowledge__tools .authoring-knowledge__tool-menu button span { min-width: 0; flex: 1; text-align: start; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.assistant-reference-search { display: flex; gap: 4px; align-items: center; position: sticky; top: -6px; padding: 4px 2px; background: var(--surface-workbench-overlay, var(--surface-workbench-raised)); }
.assistant-reference-search small { padding-inline: 4px; color: var(--text-muted); }
.authoring-knowledge__tools .assistant-reference-search button { padding: 4px; width: 26px; min-height: 28px; }
.authoring-knowledge__tools .assistant-reference-search input { flex: 1; min-width: 0; margin: 0; }
.authoring-knowledge__tool-menu button:disabled { opacity: .45; cursor: default; }
.authoring-knowledge__send { display: grid; flex: none; width: var(--workspace-control-height, 36px); height: var(--workspace-control-height, 36px); margin-inline-start: 0; place-items: center; border: 0; border-radius: 50%; background: var(--workbench-action); color: var(--workbench-action-text); cursor: pointer; }
.authoring-knowledge__send:hover:not(:disabled) { background: var(--workbench-action-hover); color: var(--workbench-action-text); }
.authoring-knowledge__send:disabled { background: var(--nav-hover); color: var(--text-muted); cursor: default; }
.authoring-knowledge__send.is-cancel { background: var(--text-secondary); }
.authoring-knowledge button:focus-visible, .authoring-knowledge summary:focus-visible { outline: 2px solid var(--workbench-focus); outline-offset: 3px; }
.authoring-knowledge__context { display: flex; flex: 1 1 0; align-items: center; gap: 8px; min-width: 0; margin: 0 4px; color: var(--text-muted); font: 12px/1.5 var(--font-interface, var(--font-sans)); }
.authoring-knowledge__context button { display: inline-flex; flex: 0 1 auto; min-width: 0; align-items: center; gap: 6px; padding: 2px 0; border: 0; background: transparent; color: var(--text-secondary); font: inherit; cursor: pointer; }
.authoring-knowledge__context button span { overflow: hidden; max-width: min(380px, 100%); text-overflow: ellipsis; white-space: nowrap; }
.authoring-knowledge__context button > svg { flex: none; }
.authoring-knowledge__context > span { flex: none; }
.authoring-knowledge.is-expanded .authoring-knowledge__thread { padding-block: 24px 36px; }
.authoring-knowledge.is-expanded .authoring-knowledge__toolbar { min-height: 48px; padding-inline: var(--assistant-gutter); border-bottom: 0; }
.authoring-knowledge.is-expanded .authoring-knowledge__model strong { display: none; }
.authoring-knowledge.is-expanded .authoring-knowledge__composer { padding-block: 12px 16px; }
.authoring-knowledge.is-expanded { --assistant-reading-width: 900px; --assistant-gutter: max(32px, calc((100% - var(--assistant-reading-width)) / 2)); --assistant-input-padding: 16px 18px 12px; --assistant-input-radius: 24px; --assistant-input-min-height: 108px; --assistant-answer-size: 16px; --assistant-intro-size: clamp(28px, 2.8vw, 34px); }
.authoring-knowledge.is-expanded .authoring-knowledge__input-row textarea { font-size: 16px; }
.authoring-knowledge.is-expanded .authoring-knowledge__question-row { margin-bottom: 28px; }
.authoring-knowledge.is-expanded .authoring-knowledge__question { padding: 11px 18px; }
.authoring-knowledge.is-starting .authoring-knowledge__body { box-sizing: border-box; overflow-y: auto; justify-content: safe center; padding: 32px 18px 64px; }
.authoring-knowledge.is-expanded.is-starting { background: var(--surface-assistant); }
.authoring-knowledge.is-expanded.is-starting .authoring-knowledge__body { justify-content: flex-start; padding-top: clamp(56px, 18vh, 160px); }
.authoring-knowledge.is-expanded.is-starting .authoring-knowledge__body { padding: 40px 32px clamp(64px, 12vh, 110px); }
.authoring-knowledge__intro { width: 100%; max-width: var(--assistant-reading-width); flex: none; margin: 0 auto 32px; text-align: center; }
.authoring-knowledge__intro h3 { margin: 0; color: var(--archive-ink); font: 500 var(--assistant-intro-size, 21px)/1.45 var(--font-interface, var(--font-sans)); letter-spacing: -.025em; }
.authoring-knowledge.is-starting:not(.is-expanded) .authoring-knowledge__body { justify-content: flex-start; padding-inline: var(--assistant-gutter); padding-top: var(--assistant-start-offset, clamp(48px, 12vh, 120px)); }
.authoring-knowledge.is-starting:not(.is-expanded) .authoring-knowledge__intro { margin-bottom: 20px; }
.authoring-knowledge.is-starting:not(.is-expanded) .authoring-knowledge__intro h3 { line-height: 1.55; text-align: start; }
.authoring-knowledge.is-starting .authoring-knowledge__thread { width: 100%; max-width: var(--assistant-reading-width); flex: none; margin-inline: auto; padding: 0; overflow: visible; }
.authoring-knowledge.is-starting .authoring-knowledge__thread:empty { display: none; }
.authoring-knowledge.is-starting .authoring-knowledge__composer { width: 100%; max-width: var(--assistant-reading-width); margin-inline: auto; padding: 0; background: transparent; }
.authoring-knowledge.is-expanded.is-starting .authoring-knowledge__input-row { background: var(--surface-workbench-input); box-shadow: none; }
.authoring-knowledge__start-options { width: 100%; max-width: var(--assistant-reading-width); flex: none; margin: 22px auto 0; }
.authoring-knowledge__prompt-list { display: flex; justify-content: center; flex-wrap: wrap; gap: 8px; }
.authoring-knowledge__prompt-list button { display: inline-flex; min-height: var(--workspace-control-height, 36px); align-items: center; gap: 7px; padding: 7px 13px; border: 1px solid var(--hairline-soft); border-radius: 999px; background: transparent; color: var(--text-secondary); font: 13px/1.5 var(--font-interface, var(--font-sans)); cursor: pointer; }
.authoring-knowledge__prompt-list button:hover { background: var(--nav-hover); color: var(--text-primary); }
.authoring-knowledge.is-starting:not(.is-expanded) .authoring-knowledge__prompt-list { justify-content: flex-start; gap: 8px; }
.authoring-knowledge:not(.is-expanded) .authoring-knowledge__context > span { display: none; }
.authoring-knowledge:not(.is-expanded) .authoring-knowledge__purpose { position: static; }
.authoring-knowledge:not(.is-expanded) .authoring-knowledge__purpose-menu { inset-inline-end: 12px; max-width: calc(100% - 24px); }
@keyframes knowledge-pulse { to { opacity: .28; transform: scale(.72); } }
@media (pointer: coarse) {
  .authoring-knowledge__toolbar-actions > button { width: 44px; min-width: 44px; height: 44px; min-height: 44px; }
  .authoring-knowledge__search button, .authoring-knowledge__history button, .authoring-knowledge__toolbar-actions > button, .authoring-knowledge__tool-menu button, .authoring-knowledge__evidence-list button, .authoring-knowledge__context button, .authoring-knowledge__prompt-list button { min-height: 44px; }
  .authoring-knowledge__purpose summary { min-height: 44px; }
  .authoring-knowledge__send, .authoring-knowledge__tools summary { width: 44px; height: 44px; }
}
@media (max-width: 720px) {
  .authoring-knowledge__toolbar-actions > button { width: 44px; min-width: 44px; height: 44px; min-height: 44px; }
  .authoring-knowledge__search button, .authoring-knowledge__history button, .authoring-knowledge__toolbar-actions > button, .authoring-knowledge__tool-menu button, .authoring-knowledge__evidence-list button, .authoring-knowledge__context button, .authoring-knowledge__prompt-list button { min-height: 44px; }
  .authoring-knowledge__send, .authoring-knowledge__tools summary { width: 44px; height: 44px; }
  .authoring-knowledge__purpose summary { min-height: 44px; }
  .authoring-knowledge.is-expanded { --assistant-reading-width: 900px; --assistant-gutter: 16px; --assistant-input-padding: 14px 12px 10px; --assistant-input-radius: 22px; }
  .authoring-knowledge.is-expanded .authoring-knowledge__thread { padding-block: 16px 24px; }
  .authoring-knowledge.is-expanded .authoring-knowledge__toolbar { padding-inline: 16px; }
  .authoring-knowledge.is-expanded .authoring-knowledge__composer { padding: 10px 16px max(16px, env(safe-area-inset-bottom)); }
  .authoring-knowledge__composer-actions { flex-wrap: nowrap; gap: 3px; }
  .authoring-knowledge__context { order: -1; flex: 1 0 calc(100% - 8px); }
  .authoring-knowledge.is-expanded .authoring-knowledge__purpose, .authoring-knowledge:not(.is-expanded) .authoring-knowledge__purpose { position: static; flex: none; margin-inline-start: 0; }
  .authoring-knowledge__purpose summary { width: fit-content; max-width: 100%; }
  .authoring-knowledge .authoring-knowledge__purpose-menu { inset-inline-end: 12px; max-width: calc(100% - 24px); }
  .authoring-knowledge.is-expanded.is-starting .authoring-knowledge__body { padding: 32px 18px 48px; }
  .authoring-knowledge__intro { margin-bottom: 30px; }
  .authoring-knowledge__intro h3 { font-size: 28px; }
  .authoring-knowledge__context > span { display: none; }
  .authoring-knowledge__start-options { margin-top: 12px; }
}
@media (prefers-reduced-motion: no-preference) {
  .authoring-knowledge__send, .authoring-knowledge__purpose summary, .authoring-knowledge__tools summary, .authoring-knowledge__prompt-list button { transition: background-color 140ms ease, color 140ms ease; }
}
@media (forced-colors: active) {
  .authoring-knowledge__input-row, .authoring-knowledge__question, .authoring-knowledge__evidence-list button, .authoring-knowledge__tool-menu, .authoring-knowledge__history { border: 1px solid CanvasText; }
  .authoring-knowledge__send { border: 1px solid ButtonText; }
}
@media (prefers-reduced-motion: reduce) {
  .authoring-knowledge__thinking span { animation: none; }
}
.authoring-knowledge__process { display: grid; gap: 4px; margin: 0 0 12px; }
.authoring-knowledge__agent-detail { margin: 0; padding: 0; border: 0; background: transparent; color: var(--text-muted); font-size: 12px; }
.authoring-knowledge__agent-detail > summary { cursor: pointer; min-height: 26px; padding: 2px 0; display: flex; align-items: center; gap: 6px; line-height: 1.5; list-style: none; }
.authoring-knowledge__agent-detail[open] > summary > svg { transform: rotate(180deg); }
.authoring-knowledge__agent-detail summary::-webkit-details-marker { display: none; }
.authoring-knowledge__agent-detail summary:focus-visible { outline: 2px solid var(--workbench-focus); outline-offset: 2px; }
.authoring-knowledge__agent-detail > p { margin: 6px 0 10px 18px; padding-right: 8px; white-space: pre-wrap; max-height: 240px; overflow: auto; overflow-wrap: anywhere; font-size: 13px; line-height: 1.8; scrollbar-gutter: stable; }
@media (max-width: 720px) { .authoring-knowledge__agent-detail summary { min-height: 44px; } }
.authoring-knowledge__edit-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
.authoring-knowledge__agent-adopt { display: inline-flex; align-items: center; justify-content: center; gap: 6px; flex: 0 0 auto; max-width: 100%; min-height: 32px; padding: 5px 10px; border: 1px solid var(--hairline-soft); border-radius: 7px; background: var(--surface-workbench-input); color: var(--text-primary); font: 500 12px/20px var(--font-interface, var(--font-sans)); cursor: pointer; }
.authoring-knowledge__agent-adopt > svg { flex: 0 0 auto; }
.authoring-knowledge__agent-adopt > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.authoring-knowledge__agent-adopt.is-primary { border-color: transparent; background: var(--accent); color: var(--accent-text); }
.authoring-knowledge__agent-adopt.is-primary:hover:not(:disabled) { background: var(--accent-hover); color: var(--accent-text); }
.authoring-knowledge__agent-adopt.is-quiet { border-color: transparent; background: transparent; color: var(--text-secondary); }
.authoring-knowledge__agent-adopt:hover:not(:disabled) { background: var(--nav-hover, var(--surface-workbench-input)); color: var(--text-primary); }
.authoring-knowledge__agent-adopt:disabled { opacity: .45; cursor: default; }
.authoring-knowledge__agent-adopt:focus-visible { outline: 2px solid var(--workbench-focus); outline-offset: 2px; }
@media (max-width: 720px), (pointer: coarse) { .authoring-knowledge__agent-adopt { min-height: 44px; } }
.authoring-knowledge__input-row { position: relative; }
.authoring-knowledge__mentions { position: absolute; z-index: 9; left: 0; bottom: calc(100% + 6px); width: min(300px, 100%); max-height: 260px; overflow: auto; padding: 8px; border: 1px solid var(--hairline-soft); border-radius: var(--radius-popover); background: var(--surface-workbench-overlay); box-shadow: var(--shadow-workbench-float); }
.authoring-knowledge__mentions button { display: block; width: 100%; min-height: 36px; padding: 8px; border: 0; border-radius: 8px; background: transparent; color: var(--text-secondary); font: 13px/1.5 var(--font-interface, var(--font-sans)); text-align: start; cursor: pointer; }
.assistant-command-menu b { margin-inline-end: 6px; font-weight: 600; }
.assistant-command-menu small { display: block; margin-block-start: 2px; color: var(--text-secondary); }
.assistant-command-menu button[aria-disabled=true] { cursor: default; }
.authoring-knowledge__mentions button[aria-selected="true"], .assistant-command-menu button.is-command-active { background: var(--nav-selected); color: var(--text-primary); }
@media (max-width: 720px) { .authoring-knowledge__mentions button { min-height: 44px; } }
.authoring-knowledge__edit-state { display: flex; flex-wrap: wrap; gap: 4px 12px; margin: 8px 0 0; color: var(--text-secondary); font-size: 12px; }
.authoring-knowledge__message-actions { display: flex; justify-content: flex-start; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.authoring-knowledge__question .authoring-knowledge__message-actions { justify-content: flex-end; }
.authoring-knowledge__message-actions button { display: inline-flex; align-items: center; gap: 5px; min-height: 30px; padding: 4px 7px; border: 0; border-radius: 6px; background: transparent; color: var(--text-secondary); font: 12px/1.5 var(--font-interface, var(--font-sans)); cursor: pointer; }
.authoring-knowledge__message-actions button:hover, .authoring-knowledge__message-actions button:focus-visible { background: var(--surface-workbench-input); color: var(--text-primary); }
.authoring-knowledge__message-actions button:disabled { opacity: .45; cursor: default; }
.authoring-knowledge__edit-input:focus-visible { outline: 2px solid var(--workbench-focus); outline-offset: 3px; border-radius: 3px; }
.authoring-knowledge__tool-outcome { margin-inline-start: 8px; color: var(--text-secondary); font-size: 12px; overflow-wrap: anywhere; }
.authoring-knowledge__edit-trigger { flex: 0 0 32px; display: grid; place-items: center; width: 32px; height: 32px; margin: 0; padding: 0; border: 0; border-radius: 6px; background: transparent; color: var(--text-secondary); opacity: 0; pointer-events: none; cursor: pointer; }
.authoring-knowledge__question-row:hover .authoring-knowledge__edit-trigger, .authoring-knowledge__question-row:focus-within .authoring-knowledge__edit-trigger { opacity: 1; pointer-events: auto; }
.authoring-knowledge__edit-trigger:hover { background: var(--surface-workbench-input); color: var(--text-primary); }
.authoring-knowledge__edit-trigger:focus-visible { outline: 2px solid var(--workbench-focus); outline-offset: 2px; }
.authoring-knowledge__edit-trigger:disabled { cursor: default; }
.authoring-knowledge__question-row.is-editing { width: 100%; max-width: 100%; }
@media (hover: none), (pointer: coarse) { .authoring-knowledge__edit-trigger { opacity: 1; pointer-events: auto; width: 44px; height: 44px; flex-basis: 44px; } }
.authoring-knowledge__question:has(.authoring-knowledge__edit-input) { width: 100%; max-width: 100%; box-sizing: border-box; }
.authoring-knowledge__edit-input { width: 100%; min-height: 80px; box-sizing: border-box; border: 0; background: transparent; color: var(--text-primary); resize: none; font: 15px/1.7 var(--font-interface, var(--font-sans)); }

.authoring-knowledge.is-expanded .authoring-knowledge__history { inset: 48px 24px auto auto; width: min(340px, calc(100% - 48px)); box-sizing: border-box; padding: 10px; background: var(--surface-workbench-raised); }
.authoring-knowledge.is-expanded .authoring-knowledge__toolbar { border-bottom: 1px solid var(--hairline-soft); }
@media (max-width: 720px) { .authoring-knowledge.is-expanded .authoring-knowledge__history { right: 16px; width: calc(100% - 32px); } }
</style>

<style scoped>
.authoring-knowledge__toolbar-actions > button:has(>span) { display: inline-flex; align-items: center; white-space: nowrap; width: auto; gap: 6px; padding: 0 8px; font: 12px/1.5 var(--font-interface); }
.assistant-document-context { display: flex; align-items: baseline; gap: 8px; min-width: 0; margin: 0 4px 10px; color: var(--text-muted); font: 12px/1.5 var(--font-interface); }
.assistant-document-context button { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding: 0; border: 0; background: transparent; color: var(--text-secondary); font: inherit; cursor: pointer; }
.assistant-conversation-heading { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.authoring-knowledge__history .assistant-conversation-row { display: flex; align-items: center; gap: 6px; padding: 2px 0; border-radius: 7px; }
.authoring-knowledge__history .assistant-conversation-row.is-active { background: var(--nav-selected); }
.authoring-knowledge__history .assistant-conversation-select { display: flex; flex: 1; align-items: center; gap: 8px; min-width: 0; text-align: left; }
.assistant-conversation-select span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.authoring-knowledge__history .assistant-conversation-delete { display: grid; place-items: center; width: 32px; min-width: 32px; padding: 6px; }
.authoring-knowledge__history .assistant-conversation-delete:hover { color: var(--signal-danger); }
.authoring-knowledge__tool-menu input { min-width: 0; margin: 8px 0; padding: 8px; border: 1px solid var(--hairline-soft); border-radius: 6px; background: var(--surface-workbench-input); color: var(--text-primary); font: inherit; }
@media(max-width:720px) { .authoring-knowledge__history .assistant-conversation-delete { width: 44px; min-width: 44px; } }
</style>

<style scoped>
.assistant-tool-call { margin:2px 0 2px 18px; }
.assistant-tool-call > summary { display:flex; align-items:center; flex-wrap:wrap; gap:6px; min-height:26px; padding:2px 0; cursor:pointer; list-style:none; line-height:1.5; }
.assistant-tool-call[open] > summary > svg { transform:rotate(180deg); }
.assistant-tool-call > p { margin:4px 0 8px 18px; max-height:120px; overflow:auto; overflow-wrap:anywhere; white-space:pre-wrap; font-size:12px; line-height:1.7; }
@media (max-width:720px) { .assistant-tool-call > summary { min-height:44px; } }
.assistant-tool-call small { color:var(--text-muted); }
.assistant-tool-call pre { max-height:160px; overflow:auto; white-space:pre-wrap; overflow-wrap:anywhere; padding:8px; background:var(--surface-workbench-input); font:11px/1.5 var(--font-mono); }
</style>
