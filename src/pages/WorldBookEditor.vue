<template>
  <div class="worldbook-page">
    <SettingsWorkspaceHeader v-if="!workspaceProps.workspaceEmbedded">
      <SettingsContextBar
        v-model="selectedWorldbookId"
        :worldbooks-index="worldbooksIndex"
        :active-worldbook="activeWorldbook"
        :project-label="projectContextLabel"
        :project-locked="isProjectMode"
        :disabled="savingWorldbook || savingEntry || importing || groupWorking || maintenanceWorking || maintenanceApplying"
        :route-mismatch-notice="contextNotice"
        @change="onWorldbookChange"
      >
        <template #actions>
          <SettingsReturnToManuscript :worldbook-id="context?.worldbookId || ''" />
          <button
            v-if="!isProjectMode"
            class="editor-create-action"
            type="button"
            :aria-label="tr('新建世界书')"
            :title="tr('新建世界书')"
            @click="createWorldbook"
          >
            <WorkbenchIcon name="bookmark-plus" :size="15" />
            <span>{{ tr("新建世界书") }}</span>
          </button>
        </template>
      </SettingsContextBar>
    </SettingsWorkspaceHeader>

    <p v-if="workspaceNotice" class="entry-missing-strip" role="status">{{ workspaceNotice }} <button type="button" class="ghost-btn small" :disabled="workspaceBusy" @click="reloadEntryWorkspace">重新载入</button></p>
    <div v-if="requestedEntryMissing" class="entry-missing-strip" data-test="entry-missing" role="status">
      <p>{{ tr("要打开的条目已不存在，可能已被删除。目录仍可浏览；请从左侧目录重新选择。") }}</p>
    </div>

    <div class="editor-layout">
      <div v-if="contextLoading" class="editor-empty" role="status">{{ tr("正在打开这本书的条目…") }}</div>
      <div v-else-if="projectContextStatus === 'unbound'" class="editor-empty" data-test="entries-unbound">
        <p>{{ tr("这本书还没有关联世界书。") }}</p>
        <p>{{ tr("回写作工作台右栏「关联世界书」完成关联后，这里会打开它的条目。") }}</p>
      </div>
      <div v-else-if="projectContextStatus === 'missing-book'" class="editor-empty">
        <p>{{ tr("这本书已不存在。") }}</p>
      </div>
      <div v-else-if="loadError" class="editor-empty">
        <p>{{ tr(loadError) }}</p>
      </div>
      <section class="editor-main" v-else-if="activeWorldbook">
        <nav class="editor-tabs" :aria-label="tr('世界书编辑分区')">
          <button
            v-for="tab in editorTabs"
            :key="tab.key"
            :class="['editor-tab', { active: editorTab === tab.key }]"
            :data-test="`editor-tab-${tab.key}`"
            @click="editorTab = tab.key"
          >
            <WorkbenchIcon :name="tab.icon" :size="15" />
            {{ tr(tab.label) }}
          </button>
        </nav>

        <section v-if="editorTab === 'overview'" class="card">
          <UnifiedEntryBrowser :worldbook="activeWorldbook" @select="onBrowserSelect" @create-edge="onGraphCreateEdge" />
        </section>

        <section v-if="editorTab === 'base'" class="card">
          <div class="card-head">
            <h2>{{ tr("世界书基础设定") }}</h2>
          </div>
          <div class="worldbook-form">
            <label>
              {{ tr("名称") }}
              <input v-model.trim="worldbookForm.name" class="text-input" type="text" :placeholder="tr('世界书名称')" />
            </label>
            <label>
              {{ tr("作者") }}
              <input v-model.trim="worldbookForm.author" class="text-input" type="text" :placeholder="tr('作者（可选）')" />
            </label>
            <label class="full-width">
              {{ tr("世界设定描述") }}
              <textarea
                v-model.trim="worldbookForm.worldDescription"
                class="text-area"
                rows="4"
                :placeholder="tr('描述世界观的基本设定、背景故事、核心概念等。这是 AI 生成内容时必须遵循的基础设定。')"
              ></textarea>
            </label>
            <label class="full-width">
              {{ tr("写作风格") }}
              <textarea
                v-model.trim="worldbookForm.writingStyle"
                class="text-area"
                rows="3"
                :placeholder="tr('定义叙事风格、语言风格、情感基调等。例如：采用第三人称叙事，语言简洁有力，注重心理描写...')"
              ></textarea>
            </label>
            <label class="full-width">
              {{ tr("示例文本") }}
              <textarea
                v-model.trim="worldbookForm.examples"
                class="text-area"
                rows="4"
                :placeholder="tr('提供示例供 AI 参考，帮助理解预期的输出风格和格式。可以是优秀的叙事片段示例。')"
              ></textarea>
            </label>
            <label class="full-width">
              {{ tr("禁止内容") }}
              <textarea
                v-model.trim="worldbookForm.forbidden"
                class="text-area"
                rows="3"
                :placeholder="tr('定义 AI 不应该生成的内容类型、风格或元素。例如：避免过于现代的口语、不出现某些敏感话题...')"
              ></textarea>
            </label>
          </div>
          <div class="card-actions">
            <button class="ghost-btn" :disabled="styleBusy || !worldbookForm.examples.trim()" @click="describeSampleStyle">{{ styleBusy ? '分析中…' : '从示例提取文风' }}</button>
            <span v-if="styleMessage" role="status">{{ styleMessage }}</span>
            <button class="primary-btn" :disabled="savingWorldbook" @click="saveWorldbook">
              {{ tr(savingWorldbook ? '保存中...' : '保存世界书') }}
            </button>
            <button class="danger-btn" @click="deleteWorldbook">{{ tr("删除世界书") }}</button>
          </div>
        </section>

        <section v-if="editorTab === 'research'" class="card" data-test="worldbook-research-card">
          <div class="card-head">
            <h2>{{ tr("联网调研") }}</h2>
          </div>
          <WorldbookResearchPanel :worldbook="activeWorldbook" />
        </section>

        <section v-if="editorTab === 'transfer'" class="card">
          <div class="card-head split">
            <h2>{{ tr("导入导出") }}</h2>
            <div class="entry-tools">
              <input
                ref="importFileInputRef"
                class="hidden-file-input"
                type="file"
                accept=".json,application/json"
                @change="handleImportFileChange"
              />
              <button class="ghost-btn" :disabled="importing" @click="openImportFilePicker">
                {{ tr(importing ? '读取中...' : '导入 SillyTavern JSON') }}
              </button>
              <button class="ghost-btn" :disabled="exporting || !activeWorldbook?.id" @click="exportActiveWorldbook">
                {{ tr(exporting ? '导出中...' : '导出当前世界书') }}
              </button>
            </div>
          </div>

          <div v-if="importError" class="import-error">{{ displayStatus(importError) }}</div>
          <div v-if="transferMessage" class="import-success">{{ displayStatus(transferMessage) }}</div>

          <div v-if="importPreview" class="import-preview">
            <div class="import-preview-head">
              <strong>{{ importPreview.name }}</strong>
              <span>{{ importPreview.fileName }}</span>
            </div>

            <div class="import-meta-grid">
              <div class="meta-item">
                <span>{{ tr("条目数") }}</span>
                <strong>{{ importPreview.entryCount }}</strong>
              </div>
              <div class="meta-item">
                <span>{{ tr("分组数") }}</span>
                <strong>{{ importPreview.groupCount }}</strong>
              </div>
              <div class="meta-item">
                <span>{{ tr("作者") }}</span>
                <strong>{{ importPreview.author || tr('未知') }}</strong>
              </div>
            </div>

            <div v-if="importPreview.typeStats.length" class="import-type-list">
              <span v-for="stat in importPreview.typeStats" :key="stat.type" class="type-chip">
                {{ entryTypeLabel(stat.type) }} {{ stat.count }}
              </span>
            </div>

            <div v-if="importPreview.previewEntries.length" class="preview-entry-list">
              <div
                v-for="previewEntry in importPreview.previewEntries"
                :key="previewEntry.uid"
                class="preview-entry-item"
              >
                <span class="preview-entry-name">{{ previewEntry.name }}</span>
                <span class="preview-entry-meta">{{ entryTypeLabel(previewEntry.type) }} / {{ entryModeLabel(previewEntry.mode) }}</span>
              </div>
            </div>

            <div class="card-actions">
              <button class="primary-btn" :disabled="importing" @click="confirmImportFromPreview">
                {{ tr(importing ? '导入中...' : '确认导入为新世界书') }}
              </button>
              <button class="ghost-btn" @click="clearImportPreview">{{ tr("取消预览") }}</button>
            </div>
          </div>

          <div v-else class="empty-hint">
            {{ tr("导入前会先显示摘要预览，确认后再创建新世界书。") }}
          </div>
        </section>

        <section v-if="editorTab === 'groups'" class="card">
          <div class="card-head split">
            <h2>{{ tr("分组管理") }}</h2>
            <button class="ghost-btn small" :disabled="groupWorking" @click="pruneEmptyGroups">
              {{ tr("清理空分组") }}
            </button>
          </div>

          <div v-if="groupError" class="import-error">{{ displayStatus(groupError) }}</div>
          <div v-if="groupSuccess" class="import-success">{{ displayStatus(groupSuccess) }}</div>

          <div v-if="groupStats.length" class="group-overview">
            <div
              v-for="group in groupStats"
              :key="group.name"
              class="group-overview-item"
              :class="{ empty: group.entryCount === 0 }"
            >
              <span>{{ group.name }}</span>
              <strong>{{ tr('条目：{count}', { count: group.entryCount }) }}</strong>
            </div>
          </div>
          <div v-else class="empty-hint">{{ tr("当前没有分组，可先创建。") }}</div>

          <div class="group-manager-grid">
            <section class="group-manager-block">
              <h3>{{ tr("创建分组") }}</h3>
              <div class="group-form-row">
                <input
                  v-model.trim="groupDraftName"
                  class="text-input"
                  type="text"
                  list="worldbook-group-options"
                  :placeholder="tr('输入新分组名称')"
                />
                <button class="ghost-btn" :disabled="groupWorking" @click="createGroup">
                  {{ tr("创建") }}
                </button>
              </div>
            </section>

            <section class="group-manager-block" v-if="groupStats.length">
              <h3>{{ tr("重命名分组") }}</h3>
              <div class="group-form-row">
                <select v-model="groupRenameSource" class="select-input" :aria-label="tr('选择要重命名的分组')">
                  <option v-for="group in groupStats" :key="`rename-${group.name}`" :value="group.name">
                    {{ group.name }}
                  </option>
                </select>
                <input
                  v-model.trim="groupRenameTarget"
                  class="text-input"
                  type="text"
                  list="worldbook-group-options"
                  :placeholder="tr('新分组名称')"
                />
                <button class="ghost-btn" :disabled="groupWorking" @click="renameGroup">
                  {{ tr("重命名") }}
                </button>
              </div>
            </section>

            <section class="group-manager-block" v-if="groupStats.length">
              <h3>{{ tr("迁移条目") }}</h3>
              <div class="group-form-row">
                <select v-model="groupMoveSource" class="select-input" :aria-label="tr('选择要移动的分组')">
                  <option v-for="group in groupStats" :key="`move-${group.name}`" :value="group.name">
                    {{ group.name }}
                  </option>
                </select>
                <input
                  v-model.trim="groupMoveTarget"
                  class="text-input"
                  type="text"
                  list="worldbook-group-options"
                  :placeholder="tr('迁移到分组')"
                />
                <label class="checkbox-line inline">
                  <input v-model="groupDropSourceAfterMove" type="checkbox" />
                  <span>{{ tr("迁移后删除源分组") }}</span>
                </label>
                <button class="ghost-btn" :disabled="groupWorking" @click="migrateGroupEntries">
                  {{ tr("迁移") }}
                </button>
              </div>
            </section>

            <section class="group-manager-block danger" v-if="groupStats.length">
              <h3>{{ tr("删除分组") }}</h3>
              <div class="group-form-row">
                <select v-model="groupDeleteSource" class="select-input" :aria-label="tr('选择要删除的分组')">
                  <option v-for="group in groupStats" :key="`delete-${group.name}`" :value="group.name">
                    {{ group.name }}
                  </option>
                </select>
                <button class="danger-btn" :disabled="groupWorking" @click="deleteGroup">
                  {{ tr("删除并清空条目分组") }}
                </button>
              </div>
            </section>
          </div>

          <datalist id="worldbook-group-options">
            <option v-for="group in availableGroups" :key="`opt-${group}`" :value="group"></option>
          </datalist>
        </section>

        <section v-if="editorTab === 'settlement'" class="card settlement-card">
          <div class="card-head split">
            <div>
              <h2>{{ tr("章回结算") }}</h2>
              <p class="settlement-lede">{{ tr("选择章节，整理本章变化和下一章计划。逐项确认后保存。") }}</p>
            </div>
            <span v-if="settlementMessage" class="settlement-status" role="status">{{ displayStatus(settlementMessage) }}</span>
            <button type="button" class="ghost-btn small" :disabled="settlementBusy" @click="reloadLedger">{{ tr('重新载入台账') }}</button>
          </div>

          <div v-if="ledgerLoadError" class="import-error" role="alert">{{ ledgerLoadError }}</div>
          <div v-if="settlementError" class="import-error" role="alert">{{ displayStatus(settlementError) }}</div>

          <template v-if="settlementLedger">
          <div class="settlement-draft-gen">
            <label>
              {{ tr("章节标题") }}
              <select v-if="settlementLedger?.chapters" v-model="settlementDraft.chapterId" class="select-input" :disabled="settlementBusy" @change="selectSettlementChapter">
                <option value="">{{ tr('选择章节') }}</option>
                <option v-for="chapter in settlementLedger.chapters" :key="chapter.id" :value="chapter.id">{{ chapter.title }}</option>
              </select>
              <input v-else v-model.trim="settlementDraft.chapterTitle" class="text-input" type="text" :placeholder="tr('例如：第 3 章 盐夜')" />
            </label>
            <label class="full-width">
              {{ tr("本章正文或片段") }}
              <textarea
                ref="settlementSource"
                v-model="settlementDraft.sourceText"
                class="text-area"
                rows="4"
                :placeholder="tr('粘贴一轮生成或本章片段，点「生成结算草案」。')"
              ></textarea>
            </label>
            <div class="settlement-draft-actions">
              <button v-if="settlementDraft.chapterId" class="ghost-btn" :disabled="settlementBusy" @click="loadSettlementChapter">{{ tr('重新载入原文') }}</button>
              <button
                class="ghost-btn"
                :disabled="settlementBusy || !settlementDraft.sourceText.trim()"
                @click="generateSettlementDraft"
              >
                {{ tr("生成结算草案") }}
              </button>
              <button class="ghost-btn" :disabled="settlementBusy || foreshadowPending || !settlementDraft.chapterTitle.trim() || !settlementDraft.sourceText.trim()" @click="generateForeshadowProposals">
                {{ foreshadowPending ? tr('正在提议…') : tr('AI 本章结算') }}
              </button>
            </div>
          </div>

          <div v-if="foreshadowReview?.items.length" class="settlement-piece">
            <h3>{{ tr('待审结算变更') }}</h3>
            <article v-for="candidate in foreshadowReview.items" :key="candidate.key" class="settlement-character">
              <strong>{{ tr(foreshadowActionLabels[candidate.action]) }}<template v-if="candidate.after"> · {{ candidate.after.fid }}</template></strong>
              <p>{{ candidate.description }}</p>
              <p v-if="candidate.after?.dueBy">{{ tr('预计回收') }} {{ candidate.after.dueBy }}</p>
              <blockquote>{{ candidate.quote }}</blockquote>
              <div class="settlement-piece-actions">
                <button class="ghost-btn small" :disabled="settlementBusy" @click="dismissForeshadow(candidate)">{{ tr('拒绝') }}</button>
                <button class="primary-btn" :disabled="settlementBusy" @click="acceptForeshadow(candidate)">{{ tr('采纳') }}</button>
              </div>
            </article>
          </div>

          <div v-if="chapterFactError" class="import-error" role="alert">{{ chapterFactError }}</div>
          <section v-if="pendingChapterFacts.length" class="settlement-piece">
            <article v-for="fact in pendingChapterFacts" :key="fact.id" class="settlement-fact">
              <span class="settlement-hint">{{ tr(fact.status === 'candidate' ? '候选事实' : '待复核') }}</span>
              <strong>{{ fact.subject }} · {{ fact.predicate }} · {{ fact.object }}</strong>
              <blockquote>{{ fact.quote }}</blockquote>
              <div v-for="event in fact.sharedEvents" :key="event.id" class="settlement-hint">
                {{ settlementNames.get(event.objectId) || event.objectId }} · {{ tr(knowledgeChannels[event.channel] || knowledgeBeliefs[event.belief]) }}
                <template v-if="event.storyAt != null"> · {{ tr('故事时点') }} {{ event.storyAt }}</template>
              </div>
              <div class="settlement-piece-actions">
                <span v-if="fact.state !== 'current'" class="settlement-hint">{{ tr(factReviewLabels[fact.state]) }}</span>
                <button v-if="fact.status === 'candidate'" class="ghost-btn small" :disabled="settlementBusy" @click="resolveChapterFact(fact, 'dismiss')">{{ tr('忽略') }}</button>
                <button class="primary-btn" :disabled="settlementBusy" @click="resolveChapterFact(fact, fact.status === 'candidate' ? 'confirm' : 'reconfirm')">
                  {{ tr(fact.sharedEvents.length ? '确认原句及见闻' : !fact.evidence ? '用选中原文确认' : fact.state === 'recheck' ? '确认沿用原句' : '确认章节事实') }}
                </button>
              </div>
            </article>
          </section>
          <SettlementChapterRecords v-if="settlementLedger.chapters && settlementDraft.chapterId"
            :key="settlementDraft.chapterId" class="settlement-piece" :ledger="settlementLedger" :entries="entries"
            :chapter-id="settlementDraft.chapterId" :records="chapterReview.records" :busy="settlementBusy"
            :capture="captureSettlementSelection" :save="saveChapterRecord" />

          <details class="settlement-piece">
            <summary>{{ tr("章卡") }}<WorkbenchIcon name="chevron-down" :size="16" /></summary>
            <div class="settlement-grid">
              <label>
                {{ tr("一句话") }}
                <input v-model.trim="settlementDraft.card.summary" class="text-input" type="text" />
              </label>
              <label>
                {{ tr("梗点/钩子") }}
                <input v-model.trim="settlementDraft.card.hook" class="text-input" type="text" :placeholder="tr('钩型+梗点，一句话')" />
              </label>
              <label class="full-width">
                {{ tr("新名目（逗号分隔；成长阶/招式等先登记再进正文）") }}
                <input v-model.trim="settlementDraft.card.newTermsText" class="text-input" type="text" />
              </label>
            </div>
            <div class="settlement-piece-actions">
              <span class="settlement-hint">{{ tr("同名章节已结算过时再点写入不会重复追加。") }}</span>
              <button class="primary-btn" :disabled="settlementBusy || !settlementCardWriteReady" @click="writeChapterCard">
                {{ tr(settlementBusy ? '写入中...' : '写入章卡') }}
              </button>
            </div>
          </details>

          <details class="settlement-piece">
            <summary>{{ tr("下一章计划") }}<span v-if="handoffOutdated" class="settlement-hint">{{ tr('原文有改动，请核对计划') }}</span><WorkbenchIcon name="chevron-down" :size="16" /></summary>
            <label class="full-width">
              {{ tr("写给下一章的交接清单，每行一条，共 3 至 5 条") }}
              <textarea
                v-model="settlementDraft.handoffText"
                class="text-area"
                rows="4"
                :placeholder="tr('每行写一项准备在下一章推进的情节。')"
              ></textarea>
            </label>
            <div class="settlement-piece-actions">
              <span class="settlement-hint">
                {{ settlementHandoffItems.length }}/{{ settlementHandoffMax }} 条
                <template v-if="settlementHandoffItems.length > 0 && settlementHandoffItems.length < settlementHandoffMin">（{{ tr("至少填写 3 条") }}）</template>
              </span>
              <button class="primary-btn" :disabled="settlementBusy || !settlementHandoffWriteReady" @click="writeChapterHandoff">
                {{ tr(settlementBusy ? '写入中...' : handoffOutdated ? '确认并保存计划' : '保存计划') }}
              </button>
            </div>
          </details>

          <details class="settlement-piece">
            <summary>{{ tr("人物状态") }}<WorkbenchIcon name="chevron-down" :size="16" /></summary>
            <div v-if="!settlementDraft.characters.length" class="empty-hint">{{ tr("生成草案会带入正文提及的角色，也可在下方手动添加。") }}</div>
            <article v-for="(row, index) in settlementDraft.characters" :key="`char-${index}`" class="settlement-character" data-test="settlement-character">
              <div class="settlement-character-head">
                <select v-model="row.entryId" class="select-input" :aria-label="tr('选择人物条目')">
                  <option v-for="option in settlementCharacterOptions" :key="option.value" :value="option.value">
                    {{ option.label }}
                  </option>
                </select>
                <span v-if="row.written" class="settlement-written">{{ tr("已写入") }}</span>
                <button class="ghost-btn small" :disabled="settlementBusy" @click="removeCharacterRow(index)">{{ tr("移除") }}</button>
              </div>
              <div class="settlement-grid">
                <label>{{ tr("伤势") }} <input v-model.trim="row.deltas.injury" class="text-input" type="text" /></label>
                <label>{{ tr("财物") }} <input v-model.trim="row.deltas.money" class="text-input" type="text" /></label>
                <label>{{ tr("知情") }} <input v-model.trim="row.deltas.knowledge" class="text-input" type="text" /></label>
                <label>{{ tr("关系") }} <input v-model.trim="row.deltas.relations" class="text-input" type="text" /></label>
                <label>{{ tr("位置") }} <input v-model.trim="row.deltas.location" class="text-input" type="text" /></label>
                <label>{{ tr("备注（记入变动史）") }} <input v-model.trim="row.deltas.note" class="text-input" type="text" /></label>
              </div>
              <div class="settlement-piece-actions">
                <span class="settlement-hint">{{ tr("只改【当前状态】并追加【变动史】；背景/性格/外貌等静态段不动。") }}</span>
                <button
                  class="primary-btn"
                  :disabled="settlementBusy || !row.entryId || !settlementRowHasDelta(row)"
                  @click="writeCharacterRow(row)"
                >
                  {{ tr("写入人物状态") }}
                </button>
              </div>
            </article>
            <div class="settlement-add-row">
              <select class="select-input" value="" :aria-label="tr('添加人物行')" @change="addCharacterRow">
                <option value="">{{ tr("＋ 添加人物行…") }}</option>
                <option v-for="option in settlementCharacterOptions" :key="`add-${option.value}`" :value="option.value">
                  {{ option.label }}
                </option>
              </select>
            </div>
          </details>

          <details class="settlement-piece">
            <summary>{{ tr("伏笔变动") }}<WorkbenchIcon name="chevron-down" :size="16" /></summary>
            <div v-if="!settlementDraft.foreshadow.length" class="empty-hint">{{ tr("使用已有编号可更新同一条伏笔。") }}</div>
            <article v-for="(row, index) in settlementDraft.foreshadow" :key="`fb-${index}`" class="settlement-character">
              <div class="settlement-grid">
                <label>{{ tr("编号") }} <input v-model.trim="row.fid" class="text-input" type="text" :placeholder="tr('例如 F-012')" /></label>
                <label class="full-width">{{ tr("内容") }} <input v-model.trim="row.content" class="text-input" type="text" /></label>
                <label>{{ tr("埋点") }} <input v-model.trim="row.plantedAt" class="text-input" type="text" :placeholder="tr('章名/节点')" /></label>
                <label>{{ tr("预定回收") }} <input v-model.trim="row.dueBy" class="text-input" type="text" /></label>
                <label>
                  {{ tr("状态") }}
                  <select v-model="row.status" class="select-input">
                    <option v-for="status in settlementForeshadowStatuses" :key="status" :value="status">{{ status }}</option>
                  </select>
                </label>
              </div>
              <div class="settlement-piece-actions">
                <button class="ghost-btn small" :disabled="settlementBusy" @click="removeForeshadowRow(index)">{{ tr("移除") }}</button>
              </div>
            </article>
            <div class="settlement-piece-actions">
              <button class="ghost-btn small" :disabled="settlementBusy" @click="addForeshadowRow">{{ tr("＋ 添加伏笔行") }}</button>
              <button
                class="primary-btn"
                :disabled="settlementBusy || !settlementDraft.foreshadow.some((row) => row.fid.trim())"
                @click="writeForeshadowRows"
              >
                {{ tr(settlementBusy ? '写入中...' : '写入伏笔台账') }}
              </button>
            </div>
          </details>

          <details class="settlement-piece">
            <summary>{{ tr("新增设定") }}<WorkbenchIcon name="chevron-down" :size="16" /></summary>
            <div class="settlement-add-row">
              <input
                v-model.trim="settlementDraft.revealText"
                class="text-input"
                type="text"
                :placeholder="tr('本章确立的新设定事实，例如：盐引制度由潮盐行会垄断')"
                @keyup.enter="addReveal"
              />
              <button class="ghost-btn small" :disabled="!settlementDraft.revealText.trim()" @click="addReveal">{{ tr("＋ 登记揭示") }}</button>
            </div>
            <div v-if="!settlementDraft.reveals.length" class="empty-hint">{{ tr("采纳后将创建背景设定。") }}</div>
            <article v-for="(reveal, index) in settlementDraft.reveals" :key="`reveal-${index}`" class="settlement-character">
              <div class="settlement-grid">
                <label class="full-width">
                  {{ tr("揭示事实") }}
                  <input v-model.trim="reveal.text" class="text-input" type="text" />
                </label>
                <label>
                  {{ tr("条目名（可选）") }}
                  <input v-model.trim="reveal.name" class="text-input" type="text" :placeholder="tr('缺省用「世界揭示 N」')" />
                </label>
              </div>
              <div class="settlement-piece-actions">
                <span v-if="reveal.adopted" class="settlement-written">{{ tr("已采纳") }}</span>
                <button v-if="!reveal.adopted" class="primary-btn" :disabled="settlementBusy || !reveal.text.trim()" @click="adoptReveal(reveal)">
                  {{ tr("采纳为设定条目") }}
                </button>
                <button class="ghost-btn small" :disabled="settlementBusy" @click="removeReveal(index)">{{ tr("移除") }}</button>
              </div>
            </article>
          </details>

          <div class="settlement-views">
            <details class="settlement-piece view">
              <summary>{{ tr("章账（只读）") }}<WorkbenchIcon name="chevron-down" :size="16" /></summary>
              <pre class="settlement-ledger-view" data-test="chapter-ledger-view">{{ chapterLedgerText }}</pre>
            </details>
            <details class="settlement-piece view">
              <summary>{{ tr("伏笔台账（只读）") }}<WorkbenchIcon name="chevron-down" :size="16" /></summary>
              <pre class="settlement-ledger-view">{{ foreshadowLedgerText }}</pre>
            </details>
            <details class="settlement-piece view">
              <summary>{{ tr("底牌（作者专用 · 永不入正文）") }}<WorkbenchIcon name="chevron-down" :size="16" /></summary>
              <p class="settlement-hint">{{ tr("status:draft 且带底牌标记的条目被注入端显式排除，任何激活路径都不会进入正文上下文。") }}</p>
              <div v-if="covertEntries.length" class="settlement-covert-list">
                <article v-for="entry in covertEntries" :key="entry.id" class="settlement-covert" data-test="covert-card">
                  <header>
                    <strong>{{ entry.name }}</strong>
                    <span class="settlement-covert-badge">{{ tr("永不入正文") }}</span>
                  </header>
                  <p>{{ entry.content }}</p>
                </article>
              </div>
              <div v-else class="empty-hint">{{ tr("暂无底牌条目；项目文件的 世界书/底牌/暗线底牌.md 为作者专用登记处。") }}</div>
            </details>
          </div>
          </template>
        </section>

        <section v-if="editorTab === 'entries'" class="card entry-workspace-card">
          <div class="card-head split">
            <div><h2>{{ tr("条目管理") }}</h2></div>
            <div class="entry-tools">
              <input
                v-model.trim="entrySearch"
                class="search-input"
                :placeholder="tr('搜索条目...')"
                type="text"
                :aria-label="tr('搜索条目')"
              />
              <select v-model="entryTypeFilter" class="select-input" :aria-label="tr('按条目类型筛选')">
                <option value="all">{{ tr("全部类型") }}</option>
                <option v-for="type in entryTypes" :key="type.value" :value="type.value">
                  {{ tr(type.label) }}
                </option>
              </select>
              <select v-model="injectionModeFilter" class="select-input" :aria-label="tr('按注入模式筛选')">
                <option value="all">{{ tr("全部注入模式") }}</option>
                <option v-for="mode in injectionModes" :key="mode.value" :value="mode.value">
                  {{ tr(mode.label) }}
                </option>
              </select>
              <select v-model="entryGroupFilter" class="select-input" :aria-label="tr('按分组筛选')">
                <option value="all">{{ tr("全部分组") }}</option>
                <option value="__none">{{ tr("未分组") }}</option>
                <option v-for="group in availableGroups" :key="group" :value="group">
                  {{ group }}
                </option>
              </select>
              <button class="ghost-btn" :class="{ active: maintenanceOpen }" :aria-expanded="maintenanceOpen" @click="toggleMaintenance">
                <WorkbenchIcon name="assistant" :size="16" />
                {{ tr("AI 处理世界书") }}
              </button>
              <button class="ghost-btn" :class="{ active: migrationOpen }" :aria-expanded="migrationOpen" data-test="profile-migration-toggle" @click="toggleMigration">
                <WorkbenchIcon name="archive" :size="16" />
                {{ tr("档案迁移（预览）") }}
              </button>
              <button class="ghost-btn" @click="createEntry"><WorkbenchIcon name="plus" :size="16" />{{ tr("新增条目") }}</button>
            </div>
          </div>

          <section v-if="maintenanceOpen" class="worldbook-maintenance" aria-labelledby="worldbook-maintenance-title">
            <div class="maintenance-head">
              <div>
                <h3 id="worldbook-maintenance-title">{{ tr("用自然语言维护世界书") }}</h3>
                <p>{{ tr("模型只提出候选，确认后才会写入条目。") }}</p>
              </div>
            </div>
            <div class="maintenance-modes" role="tablist" :aria-label="tr('世界书处理模式')">
              <button
                v-for="mode in maintenanceModes"
                :key="mode.value"
                type="button"
                :class="['maintenance-mode', { active: maintenanceMode === mode.value }]"
                @click="maintenanceMode = mode.value"
              >
                <strong>{{ tr(mode.label) }}</strong>
                <span>{{ tr(mode.description) }}</span>
              </button>
            </div>
            <textarea
              v-model.trim="maintenanceBrief"
              class="text-area maintenance-brief"
              rows="3"
              :placeholder="tr(maintenancePlaceholder)"
              :disabled="maintenanceWorking"
            ></textarea>
            <div class="maintenance-actions">
              <span class="maintenance-scope">
                {{ maintenanceMode === 'audit'
                  ? tr('本地预筛 {count} 个审查目标', { count: maintenanceCandidateCount })
                  : maintenanceMode === 'refine'
                    ? tr('已选 {count} 条', { count: selectedEntryIds.length })
                    : tr('读取当前世界书相关条目') }}
              </span>
              <button
                type="button"
                class="primary-btn"
                :disabled="maintenanceWorking || !maintenanceCanRun"
                @click="runMaintenance"
              >
                {{ tr(maintenanceWorking ? '模型审阅中...' : maintenanceActionLabel) }}
              </button>
            </div>
            <div v-if="maintenanceError" class="maintenance-error" role="alert">{{ tr(maintenanceError) }}</div>
            <div v-if="maintenanceStale" class="maintenance-stale" role="status">
              {{ tr("世界书已在生成后发生变化，这批建议已过期。请重新运行审查，避免覆盖新的设定。") }}
            </div>
            <div v-if="maintenanceSummary || maintenanceCompleted" class="maintenance-summary">{{ maintenanceSummary || tr('已生成候选，请逐项审阅。') }}</div>
            <div v-if="maintenanceCandidates.length" class="maintenance-candidates">
              <article
                v-for="candidate in maintenanceCandidates"
                :key="candidate.id"
                :class="['maintenance-candidate', `is-${candidate.status}`]"
              >
                <div class="candidate-head">
                  <span class="candidate-action">{{ tr(maintenanceActionLabelFor(candidate.action)) }}</span>
                  <span :class="['candidate-confidence', `is-${candidate.confidence}`]">{{ candidate.confidence }}</span>
                  <span v-if="candidate.status === 'applied'" class="candidate-status">{{ tr("已采纳") }}</span>
                  <span v-else-if="candidate.status === 'ignored'" class="candidate-status">{{ tr("已忽略") }}</span>
                  <button
                    v-if="candidate.proposedEntry && candidate.status === 'pending'"
                    type="button"
                    class="ghost-btn small"
                    @click="toggleMaintenanceCandidateEdit(candidate)"
                  >
                    {{ tr(candidate.editing ? '收起编辑' : '编辑建议') }}
                  </button>
                </div>
                <p class="candidate-reason">{{ candidate.reason || tr('模型未提供额外说明。') }}</p>
                <div v-if="candidate.proposedEntry && !candidate.editing" class="candidate-proposal">
                  <strong>{{ candidate.proposedEntry.name }}</strong>
                  <span>{{ entryTypeLabel(candidate.proposedEntry.type) }} · {{ candidate.proposedEntry.group || tr('未分组') }}</span>
                  <p>{{ candidate.proposedEntry.content }}</p>
                </div>
                <div v-if="candidate.editor && candidate.editing" class="candidate-edit-form">
                  <input v-model.trim="candidate.editor.name" class="text-input" type="text" :placeholder="tr('条目名称')" />
                  <select v-model="candidate.editor.type" class="select-input">
                    <option v-for="type in entryTypes" :key="type.value" :value="type.value">{{ tr(type.label) }}</option>
                  </select>
                  <input v-model.trim="candidate.editor.keysText" class="text-input" type="text" :placeholder="tr('主触发词，逗号分隔')" />
                  <input v-model.trim="candidate.editor.keysSecondaryText" class="text-input" type="text" :placeholder="tr('次级触发词，逗号分隔')" />
                  <input v-model.trim="candidate.editor.group" class="text-input" type="text" :placeholder="tr('分组')" />
                  <textarea v-model.trim="candidate.editor.content" class="text-area" rows="5" :placeholder="tr('条目正文')"></textarea>
                </div>
                <div v-if="candidate.entryIds.length" class="candidate-links">
                {{ tr('涉及：{names}', { names: candidate.entryIds.map(entryName).join(uiLocale === 'en' ? ', ' : '、') }) }}
                </div>
                <div v-if="candidate.status === 'pending'" class="candidate-actions">
                  <button type="button" class="primary-btn small" :disabled="maintenanceApplying || maintenanceStale" @click="applyMaintenanceCandidate(candidate)">
                    {{ tr(candidate.action === 'ignore' || candidate.action === 'conflict' ? '标记已处理' : '采纳建议') }}
                  </button>
                  <button type="button" class="ghost-btn small" :disabled="maintenanceApplying" @click="ignoreMaintenanceCandidate(candidate)">{{ tr("忽略") }}</button>
                </div>
              </article>
            </div>
            <div v-else-if="maintenanceCompleted" class="maintenance-empty">{{ tr("没有需要处理的候选。") }}</div>
          </section>

          <!-- 档案迁移（预览）：扫描 profile 为空且正文带【标签】结构的条目；
               回填只写 profile 不改正文；重复条目只标记建议，不自动删除。 -->
          <section v-if="migrationOpen" class="worldbook-migration" aria-labelledby="worldbook-migration-title" data-test="profile-migration-panel">
            <div class="maintenance-head">
              <div>
                <h3 id="worldbook-migration-title">{{ tr("档案迁移（预览）") }}</h3>
                <p>{{ tr("回填只写档案字段，不改条目正文；模板必填缺失不阻塞，留给编辑器补。") }}</p>
              </div>
              <button type="button" class="ghost-btn small" :disabled="migrationWorking" @click="runMigrationScan">
                {{ tr(migrationWorking ? '扫描中...' : '重新扫描') }}
              </button>
            </div>
            <div v-if="migrationError" class="maintenance-error" role="alert">{{ tr(migrationError) }}</div>
            <template v-if="migrationScan">
              <h4 class="migration-subhead">{{ tr("待回填条目（{count}）", { count: migrationScan.needsMigration.length }) }}</h4>
              <p class="migration-hint">{{ tr("档案为空且正文含 3 个以上【标签】的条目；执行回填会把标签内容整理进档案字段。") }}</p>
              <ul v-if="migrationScan.needsMigration.length" class="migration-list">
                <li v-for="entry in migrationScan.needsMigration" :key="entry.id" class="migration-row">
                  <span class="entry-title">{{ entry.name || tr('未命名条目') }}</span>
                  <span class="entry-type">{{ entryTypeLabel(entry.type) }}</span>
                </li>
              </ul>
              <div v-else class="empty-hint">{{ tr("没有需要回填的条目。") }}</div>
              <div class="migration-actions">
                <button
                  type="button"
                  class="primary-btn"
                  data-test="profile-migration-apply"
                  :disabled="migrationApplying || migrationWorking || !migrationScan.needsMigration.length"
                  @click="applyMigrationBackfill"
                >
                  {{ tr(migrationApplying ? '回填中...' : '执行回填') }}
                </button>
              </div>
              <h4 class="migration-subhead">{{ tr("疑似重复（{count} 组）", { count: migrationScan.duplicates.length }) }}</h4>
              <p class="migration-hint">{{ tr("同名同类型的条目组；保留最早创建的一条，其余只建议标记，不自动删除。") }}</p>
              <ul v-if="migrationScan.duplicates.length" class="migration-list">
                <li v-for="group in migrationScan.duplicates" :key="group.keepId" class="migration-row">
                  <span class="migration-group">
                    <strong>{{ group.name }}</strong>
                    <span class="entry-type">{{ entryTypeLabel(group.type) }}</span>
                  </span>
                  <span class="migration-dupes">{{ duplicateGroupLabel(group) }}</span>
                </li>
              </ul>
              <div v-else class="empty-hint">{{ tr("没有发现同名同类型的重复条目。") }}</div>
              <div class="migration-actions">
                <button
                  type="button"
                  class="ghost-btn"
                  data-test="profile-migration-mark"
                  :disabled="migrationApplying || migrationWorking || !migrationScan.duplicates.length"
                  @click="markDuplicateEntries"
                >
                  {{ tr("按建议标记重复") }}
                </button>
              </div>
              <div v-if="migrationMessage" class="maintenance-summary" role="status">{{ migrationMessage }}</div>
            </template>
            <div v-else class="empty-hint">{{ tr("正在扫描当前世界书...") }}</div>
          </section>

          <div class="bulk-tools" v-if="selectedEntryIds.length">
            <span class="bulk-label">{{ tr('已选 {count} 条', { count: selectedEntryIds.length }) }}</span>
            <button class="ghost-btn small" @click="selectAllFilteredEntries">{{ tr("全选筛选结果") }}</button>
            <button class="ghost-btn small" @click="invertFilteredSelection">{{ tr("反选") }}</button>
            <button class="ghost-btn small" @click="clearEntrySelection">{{ tr("清空选择") }}</button>
            <select v-model="bulkModeTarget" class="select-input compact">
              <option v-for="mode in injectionModes" :key="mode.value" :value="mode.value">
                {{ tr(mode.label) }}
              </option>
            </select>
            <button class="ghost-btn small" :disabled="!selectedEntryIds.length" @click="applyBulkMode">
              {{ tr("批量改模式") }}
            </button>
            <input
              v-model.trim="bulkGroupValue"
              class="text-input compact"
              type="text"
              :placeholder="tr('批量分组')"
            />
            <button class="ghost-btn small" :disabled="!selectedEntryIds.length" @click="applyBulkGroup">
              {{ tr("批量改分组") }}
            </button>
            <button class="danger-btn small" :disabled="!selectedEntryIds.length" @click="bulkDeleteEntries">
              {{ tr("批量删除") }}
            </button>
          </div>

          <div class="entry-layout">
            <aside class="entry-list" :aria-label="tr('条目目录')">
              <div class="entry-directory-head"><span>{{ tr('条目：{count}', { count: filteredEntries.length }) }}</span><button v-if="filteredEntries.length" class="ghost-btn small" @click="selectAllFilteredEntries">{{ tr("全选") }}</button></div>
              <div
                v-for="entry in filteredEntries"
                :key="entry.id"
                :class="['entry-item', { active: entry.id === selectedEntryId }]"
                :data-entry-id="entry.id"
                @click="pickEntry(entry.id)"
              >
                <input
                  type="checkbox"
                  class="entry-checkbox"
                  :aria-label="tr('选择 {name}', { name: entry.name || tr('未命名条目') })"
                  :checked="isEntrySelected(entry.id)"
                  @click.stop
                  @change="toggleEntrySelection(entry.id, $event.target.checked)"
                />
                <button type="button" class="entry-main" :aria-current="entry.id === selectedEntryId ? 'true' : undefined" @click.stop="pickEntry(entry.id)">
                  <span class="entry-title">{{ entry.name || tr('未命名条目') }}</span>
                  <span class="entry-badges">
                    <span class="entry-type">{{ entryTypeLabel(entry.type) }}</span>
                    <span class="entry-mode">{{ entryModeLabel(entry.injection?.mode) }}</span>
                    <span v-if="entry.injection?.group" class="entry-group">{{ entry.injection.group }}</span>
                  </span>
                </button>
              </div>
              <div v-if="!filteredEntries.length" class="empty-hint">{{ tr("暂无匹配条目") }}</div>
            </aside>

            <div class="entry-editor" v-if="selectedEntry">
              <header class="entry-editor-heading"><div><h3>{{ selectedEntry.name || tr('未命名条目') }}</h3></div><button class="primary-btn" :disabled="savingEntry" @click="saveEntry">{{ tr(savingEntry ? '保存中...' : '保存条目') }}</button></header>
              <label>
                {{ tr("条目名称") }}
                <input v-model.trim="entryForm.name" class="text-input" type="text" :placeholder="tr('条目名称')" />
              </label>
              <label>
                {{ tr("条目类型") }}
                <input
                  v-model.trim="entryForm.type"
                  class="text-input"
                  type="text"
                  list="worldbook-entry-type-options"
                  :placeholder="tr('可建议或自由输入，如 角色 / 势力 / 种族')"
                />
                <datalist id="worldbook-entry-type-options">
                  <option v-for="typeValue in entryTypeSuggestions" :key="typeValue" :value="typeValue"></option>
                </datalist>
              </label>
              <label>
                {{ tr("触发词（逗号分隔）") }}
                <input
                  v-model.trim="entryForm.keys"
                  class="text-input"
                  type="text"
                  :placeholder="tr('例如：公爵领, 埃利奥诺')"
                />
              </label>
              <label>
                {{ tr("次级触发词（逗号分隔）") }}
                <input
                  v-model.trim="entryForm.keysSecondary"
                  class="text-input"
                  type="text"
                  :placeholder="tr('例如：边境领地')"
                />
              </label>

              <EntryMdEditor v-model="entryForm.content" />

              <!-- 角色声口老编辑器已退役：声口读写统一走档案 profile.speech（声口横切），
                   见下方「条目档案模板与关联」里的 EntryProfileEditor。 -->

              <details class="entry-advanced-panel" :open="entryAdvancedOpen" @toggle="onAdvancedToggle">
                <summary>{{ tr("条目档案模板与关联") }}<WorkbenchIcon name="chevron-down" :size="16" /></summary>
                <EntryProfileEditor
                  :entry="selectedEntry"
                  :content="entryForm.content"
                  :saving="savingEntry"
                  @save="applyProfileSave"
                />
                <EntryLinksEditor
                  ref="entryLinksEditorRef"
                  :entry="selectedEntry"
                  :entries="entries"
                  :content="entryForm.content"
                  :saving="savingEntry"
                  @save="applyLinksSave"
                />
              </details>

              <RelationEdgeDialog
                v-model:open="edgeDialogOpen"
                :from-name="edgeDialogFrom.name"
                :to-name="edgeDialogTo.name"
                @confirm="onEdgeDialogConfirm"
              />

              <details class="injection-panel">
                <summary>{{ tr("高级引用设置") }}<WorkbenchIcon name="chevron-down" :size="16" /></summary>
                <div class="injection-grid">
                  <label>
                    {{ tr("注入模式") }}
                    <select v-model="entryForm.injectionMode" class="select-input">
                      <option v-for="mode in injectionModes" :key="mode.value" :value="mode.value">
                        {{ tr(mode.label) }}
                      </option>
                    </select>
                  </label>
                  <label>
                    {{ tr("概率（0-100）") }}
                    <input v-model.number="entryForm.injectionProbability" class="text-input" type="number" min="0" max="100" />
                  </label>
                  <label>
                    {{ tr("深度") }}
                    <input v-model.number="entryForm.injectionDepth" class="text-input" type="number" min="1" />
                  </label>
                  <label>
                    {{ tr("冷却轮次") }}
                    <input v-model.number="entryForm.injectionCooldown" class="text-input" type="number" min="0" />
                  </label>
                  <label class="full-row">
                    {{ tr("分组") }}
                    <input v-model.trim="entryForm.injectionGroup" class="text-input" type="text" :placeholder="tr('例如：地理设定')" />
                  </label>
                  <label>
                    {{ tr("次级词判定") }}
                    <select v-model="entryForm.injectionSecondaryMode" class="select-input">
                      <option value="any">{{ tr("任一命中（any）") }}</option>
                      <option value="all">{{ tr("全部命中（all）") }}</option>
                    </select>
                  </label>
                  <label class="checkbox-line" :title="tr('拉丁文本要求词边界匹配（中文默认短语匹配）')">
                    <input v-model="entryForm.injectionWholeWord" type="checkbox" />
                    <span>{{ tr("整词匹配") }}</span>
                  </label>
                  <label class="checkbox-line" :title="tr('区分大小写（拉丁文本）')">
                    <input v-model="entryForm.injectionCaseSensitive" type="checkbox" />
                    <span>{{ tr("区分大小写") }}</span>
                  </label>
                </div>
                <label class="checkbox-line">
                  <input v-model="entryForm.excludeRecursion" type="checkbox" />
                  <span>{{ tr("排除递归注入") }}</span>
                </label>
                <div class="group-quick" v-if="availableGroups.length">
                  <span class="group-quick-label">{{ tr("常用分组") }}</span>
                  <div class="group-chip-list">
                    <button
                      v-for="group in availableGroups"
                      :key="group"
                      class="group-chip"
                      :class="{ active: entryForm.injectionGroup === group }"
                      @click.prevent="setEntryGroup(group)"
                    >
                      {{ group }}
                    </button>
                  </div>
                </div>
              </details>

              <div class="card-actions">
                <span class="entry-save-note">{{ tr("修改后点击「保存条目」生效") }}</span>
                <button class="danger-btn" @click="deleteEntry"><WorkbenchIcon name="trash" :size="15" />{{ tr("删除条目") }}</button>
              </div>
            </div>

            <div class="entry-editor empty" v-else>
              {{ tr("请选择一个条目进行编辑，或点击“新增条目”。") }}
            </div>
          </div>
        </section>

      </section>

      <section class="editor-main empty" v-else>
        {{ tr("尚无可编辑世界书，点击上方“新建世界书”开始。") }}
      </section>
    </div>
  </div>
  <DirectoryCreateDialog v-if="entryRequest" :request="entryRequest" @created="onEntryCreated" @close="entryRequest = null" />
</template>

<script setup>
import { useWorldbookAiAssist } from '../composables/useWorldbookAiAssist.js'
import { useWorldbookSettlement } from '../composables/useWorldbookSettlement.js'
import { useWorldbookEntryEditor } from '../composables/useWorldbookEntryEditor.js'
import DirectoryCreateDialog from '../components/workbench/DirectoryCreateDialog.vue'
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { tr, uiLocale } from '../i18n/index.js'
import { useRoute, useRouter, onBeforeRouteUpdate, onBeforeRouteLeave } from 'vue-router'
import { useWorldStore } from '../stores/worldStore'
import UnifiedEntryBrowser from '../components/worldbook/UnifiedEntryBrowser.vue'
import SettingsWorkspaceHeader from '../components/workbench/SettingsWorkspaceHeader.vue'
import SettingsContextBar from '../components/workbench/SettingsContextBar.vue'
import { useSettingsProjectContext } from '../composables/useSettingsProjectContext'
import SettingsReturnToManuscript from '../components/workbench/SettingsReturnToManuscript.vue'
import WorkbenchIcon from '../components/workbench/WorkbenchIcon.vue'
import EntryMdEditor from '../components/worldbook/EntryMdEditor.vue'
import EntryProfileEditor from '../components/worldbook/EntryProfileEditor.vue'
import EntryLinksEditor from '../components/worldbook/EntryLinksEditor.vue'
import RelationEdgeDialog from '../components/worldbook/RelationEdgeDialog.vue'
import WorldbookResearchPanel from '../components/worldbook/WorldbookResearchPanel.vue'
import SettlementChapterRecords from '../components/worldbook/SettlementChapterRecords.vue'
import { knowledgeChannels, knowledgeBeliefs } from '../services/worldbook/ledgerPerspective.js'

const workspaceProps = defineProps({ workspaceEmbedded: Boolean, workspaceActive: { type: Boolean, default: true } })
const route = useRoute()
const router = useRouter()
const worldStore = useWorldStore()

const savingWorldbook = ref(false)

const editorTab = ref('overview')
const editorTabs = [
  { key: 'overview', label: '总览', icon: 'layout' },
  { key: 'entries', label: '条目管理', icon: 'list' },
  { key: 'settlement', label: '章回结算', icon: 'history' },
  { key: 'base', label: '基础设定', icon: 'book' },
  { key: 'research', label: '联网调研', icon: 'compass' },
  { key: 'transfer', label: '导入导出', icon: 'download' },
  { key: 'groups', label: '分组管理', icon: 'archive' },
]

const selectedWorldbookId = ref('')
// 项目上下文（联动闭环 L3）：先解析正确的世界书，再处理 entryId 定位。
const { context, worldbook: activeWorldbook, loading: contextLoading, loadError, refresh: refreshProjectContext } = useSettingsProjectContext({ worldStore })
const isProjectMode = computed(() => context.value?.mode === 'project')
const projectContextLabel = computed(() => context.value?.book?.title || '')
const projectContextStatus = computed(() => context.value?.status || '')
const contextNotice = computed(() => (context.value?.status === 'route-mismatch' ? context.value.notice : ''))

const worldbookForm = reactive({
  name: '',
  author: '',
  worldDescription: '',
  writingStyle: '',
  examples: '',
  forbidden: ''
})

const savedWorldbookForm = ref('')
const workspaceNotice = ref('')

const {
  entrySearch, entryTypeFilter, injectionModeFilter, entryGroupFilter, selectedEntryId,
  selectedEntryIds, bulkModeTarget, bulkGroupValue, importPreview, importError,
  transferMessage, importing, exporting, groupDraftName, groupRenameSource, groupRenameTarget,
  groupMoveSource, groupMoveTarget, groupDeleteSource, groupDropSourceAfterMove, groupWorking,
  groupError, groupSuccess, savingEntry, migrationOpen, migrationScan, migrationWorking,
  migrationApplying, migrationMessage, migrationError, entryAdvancedOpen, onBrowserSelect,
  edgeDialogOpen, edgeDialogFrom, edgeDialogTo, onGraphCreateEdge, onEdgeDialogConfirm,
  requestedEntryMissing, entryForm, entryDirty, entryTypes, entryTypeSuggestions,
  injectionModes, entries, availableGroups, groupStats, filteredEntries, selectedEntry,
  splitKeywords, displayStatus, entryTypeLabel, entryModeLabel, entryName, entryRequest,
  onEntryCreated, createEntry, saveEntry, deleteEntry, applyProfileSave, applyLinksSave,
  onAdvancedToggle, pickEntry, isEntrySelected, toggleEntrySelection, selectAllFilteredEntries,
  invertFilteredSelection, clearEntrySelection, applyBulkMode, applyBulkGroup,
  bulkDeleteEntries, createGroup, renameGroup, migrateGroupEntries, deleteGroup,
  pruneEmptyGroups, setEntryGroup, toggleMigration, runMigrationScan, duplicateGroupLabel,
  applyMigrationBackfill, markDuplicateEntries, openImportFilePicker, handleImportFileChange,
  clearImportPreview, confirmImportFromPreview, exportActiveWorldbook
} = useWorldbookEntryEditor({
  worldStore, route, activeWorldbook, contextLoading, editorTab, workspaceNotice,
  onWorldbookChange
})

const {
  settlementBusy, settlementError, settlementMessage, settlementLedger, ledgerLoadError,
  chapterReview, chapterFactError, factReviewLabels, pendingChapterFacts, settlementNames,
  settlementDraft, settlementHandoffMin, settlementHandoffMax, settlementForeshadowStatuses,
  handoffOutdated, selectSettlementChapter, reloadLedger, loadSettlementChapter,
  captureSettlementSelection, saveChapterRecord, resolveChapterFact, foreshadowReview,
  foreshadowPending, foreshadowActionLabels, generateForeshadowProposals, dismissForeshadow,
  acceptForeshadow, settlementCharacterOptions, chapterLedgerText, foreshadowLedgerText,
  covertEntries, settlementHandoffItems, settlementCardWriteReady, settlementHandoffWriteReady,
  generateSettlementDraft, addCharacterRow, removeCharacterRow, settlementRowHasDelta,
  addForeshadowRow, removeForeshadowRow, addReveal, removeReveal, writeChapterCard,
  writeChapterHandoff, writeCharacterRow, writeForeshadowRows, adoptReveal
} = useWorldbookSettlement({
  worldStore, editorTab, activeWorldbook, context, entries, splitKeywords, entryTypeLabel
})

const {
  styleBusy, styleMessage, describeSampleStyle, maintenanceOpen, maintenanceMode,
  maintenanceBrief, maintenanceWorking, maintenanceApplying, maintenanceError,
  maintenanceSummary, maintenanceCandidates, maintenanceCompleted, maintenanceModes,
  maintenanceCandidateCount, maintenanceStale, maintenancePlaceholder, maintenanceActionLabel,
  maintenanceCanRun, toggleMaintenance, maintenanceActionLabelFor,
  toggleMaintenanceCandidateEdit, runMaintenance, applyMaintenanceCandidate,
  ignoreMaintenanceCandidate
} = useWorldbookAiAssist({
  worldStore, activeWorldbook, worldbookForm, entries, selectedEntryIds, splitKeywords
})

const worldbookDirty = computed(() => Boolean(savedWorldbookForm.value && JSON.stringify(worldbookForm) !== savedWorldbookForm.value))
const workspaceDirty = computed(() => worldbookDirty.value || entryDirty.value)
const workspaceBusy = computed(() => savingWorldbook.value || savingEntry.value || importing.value || groupWorking.value || maintenanceWorking.value || maintenanceApplying.value)
async function reloadEntryWorkspace() {
  if (workspaceBusy.value || !window.confirm(tr('重新载入会放弃当前未保存的修改，请先复制需要保留的输入。'))) return
  const id = selectedEntryId.value
  await refreshProjectContext()
  if (entries.value.some(entry => entry.id === id)) pickEntry(id)
  workspaceNotice.value = ''
}
function canCloseWorkspace() {
  if (workspaceBusy.value || contextLoading.value) return false
  if (maintenanceCandidates.value.some(candidate => candidate.status === 'pending')) { workspaceNotice.value = '还有待处理的条目建议，请先采用或忽略后关闭。'; return false }
  if (workspaceDirty.value) { workspaceNotice.value = '还有未保存的修改，请先保存后关闭条目页。'; return false }
  return true
}
defineExpose({ canCloseWorkspace, getWorkspaceTaskSummary: () => workspaceBusy.value ? { label: '条目处理中', icon: 'list' } : null })
if (!workspaceProps.workspaceEmbedded) {
  onBeforeRouteLeave(canCloseWorkspace)
  onBeforeRouteUpdate((to, from) => String(to.query.bookId || '') === String(from.query.bookId || '') && String(to.query.entryId || '') === String(from.query.entryId || '') || canCloseWorkspace())
}

const worldbooksIndex = computed(() => worldStore.worldbooksIndex || [])

watch(workspaceDirty, dirty => { if (!dirty) workspaceNotice.value = '' })

watch(activeWorldbook, (next, previous) => {
  selectedWorldbookId.value = next?.id || ''
  const sameWorldbook = next?.id && next.id === previous?.id
  if (!sameWorldbook || !worldbookDirty.value || savingWorldbook.value) syncWorldbookForm(next)
}, { immediate: true })

function syncWorldbookForm(worldbook) {
  worldbookForm.name = worldbook?.name || ''
  worldbookForm.author = worldbook?.author || ''
  worldbookForm.worldDescription = worldbook?.worldDescription || ''
  worldbookForm.writingStyle = worldbook?.writingStyle || ''
  worldbookForm.examples = worldbook?.examples || ''
  worldbookForm.forbidden = worldbook?.forbidden || ''
  savedWorldbookForm.value = JSON.stringify(worldbookForm)
}

let worldbookChangeSequence = 0
async function onWorldbookChange(worldbookId) {
  // 项目模式：世界书由书稿关联决定，不在这里静默换库。
  if (isProjectMode.value) return
  const ticket = ++worldbookChangeSequence
  const from = route.fullPath
  const loaded = await worldStore.setActiveWorldbook(worldbookId)
  if (ticket !== worldbookChangeSequence || route.fullPath !== from || route.query.bookId || String(loaded?.id || '') !== String(worldbookId)) return
  await router.replace({ name: route.name, query: { worldbookId: String(worldbookId) } })
}

async function createWorldbook() {
  const nextName = tr('世界书 {number}', { number: worldbooksIndex.value.length + 1 })
  const created = await worldStore.createWorldbook({ name: nextName })
  await worldStore.loadWorldbooksIndex()
  if (created?.id) {
    await onWorldbookChange(created.id)
  }
}

async function saveWorldbook() {
  if (!activeWorldbook.value?.id || !worldbookForm.name.trim()) return
  savingWorldbook.value = true
  try {
    await worldStore.updateWorldbook(activeWorldbook.value.id, {
      name: worldbookForm.name.trim(),
      author: worldbookForm.author.trim(),
      worldDescription: worldbookForm.worldDescription.trim(),
      writingStyle: worldbookForm.writingStyle.trim(),
      examples: worldbookForm.examples.trim(),
      forbidden: worldbookForm.forbidden.trim()
    })
    await worldStore.loadWorldbooksIndex()
    workspaceNotice.value = ''
  } catch (error) {
    workspaceNotice.value = error?.message || '世界书未能保存，当前输入仍保留。'
  } finally {
    savingWorldbook.value = false
  }
}

async function deleteWorldbook() {
  if (!activeWorldbook.value?.id) return
  const ok = window.confirm(tr('确认删除世界书「{name}」？', { name: activeWorldbook.value.name || tr('未命名') }))
  if (!ok) return

  await worldStore.deleteWorldbook(activeWorldbook.value.id)
  await worldStore.loadWorldbooksIndex()
  if (isProjectMode.value || route.query.worldbookId) {
    await refreshProjectContext()
  } else {
    await worldStore.ensureActiveWorldbook()
  }
}

/* ---------- 档案迁移（预览）：回填只写 profile；重复只标记，不自动删除 ---------- */

/* 章回结算 */

onMounted(async () => {
  try {
    await worldStore.loadWorldbooksIndex()
    if (!isProjectMode.value && !context.value?.worldbookId) await worldStore.ensureActiveWorldbook()
  } catch (error) {
    workspaceNotice.value = error.message
  }
})

</script>

<style scoped src="./WorldBookEditor.scoped.css"></style>
