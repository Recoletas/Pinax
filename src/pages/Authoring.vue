<template>
  <div class="writing-page wall wt3-prototype" :class="{ 'is-zen': writingTypography.zen, 'is-assistant-full': assistantWorkspace.expanded.value }" @click="onGlobalClick">
    <button
      v-if="writingTypography.zen"
      class="wall__zen-exit"
      type="button"
      :title="tr(&quot;退出专注全屏（Esc）&quot;)"
      @click="toggleWritingZen"
    >{{ tr('退出全屏') }}</button>
    <div class="wall__cork" :inert="illustratorBlocking ? '' : undefined">
      <div id="authoring-editor-toolbar-host" class="authoring-editor-toolbar-host"></div>
      <div v-if="saveFeedbackVisible" class="wall__save-chip" :class="`is-${saveStatus}`" :aria-label="tr('保存状态')">
        <span class="wall__save-chip-state">{{ tr(stampStateText) }}</span>
      </div>
      <button
        ref="chapterDrawerTriggerRef"
        class="wall__chapter-trigger"
        type="button"
        :aria-expanded="chapterDrawerOpen.toString()"
        aria-controls="writing-chapter-shelf"
        @click.stop="directoryHost?.directoryDocked.value ? directoryHost.directory.setExpanded(true) : openChapterDrawer()"
      >
        <WorkbenchIcon name="panel-left" :size="15" />
        <span>{{ tr('章节目录') }}</span>
      </button>
      <button class="authoring-assistant-entry" type="button" data-test="assistant-workspace-entry" @pointerdown="beforeInspectorToolSelect('ai')" @click="assistantWorkspace.enter"><WorkbenchIcon name="assistant" :size="15" />{{ tr('助手') }}<span v-if="knowledgeAssistant.hasUnread?.value" class="authoring-assistant-entry__dot" :aria-label="tr('有未查看的回答')"></span></button>
      <div class="wall__tabs">
        <button
          ref="moreToolsTriggerRef"
          class="wall__tab wall__tab--more"
          type="button"
          :aria-expanded="moreMenuOpen.toString()"
          aria-haspopup="menu"
          :aria-label="tr(&quot;更多写作操作&quot;)"
          v-workbench-tooltip="tr('更多写作操作')"
          @pointerdown="freezeMobileToolSource"
          @click.stop="toggleMoreMenu($event)"
        >
          <WorkbenchIcon name="more" :size="16" />
        </button>
        <Teleport to="body">
          <!-- 工具条是 42px 单行 + overflow 裁切，absolute 菜单会被整体裁没（死按钮）；
               菜单固定定位到触发按钮下方，点击任意位置或 Esc 关闭。 -->
          <div v-if="moreMenuOpen" class="wall__more-menu is-fixed-menu" :style="moreMenuStyle" role="menu" :aria-label="tr(&quot;更多写作操作&quot;)" @click.stop>
            <div class="wall__more-tools" :aria-label="tr(&quot;写作工具&quot;)">
              <button type="button" role="menuitem" @pointerdown="freezeReviewSource" @click="moreAction(openReviewPanel)">{{ tr('校对') }}</button>
              <button type="button" role="menuitem" @pointerdown="freezeSearchSource" @click="moreAction(openSearchPanel)">{{ tr('查找') }}</button>
              <button type="button" role="menuitem" @click="moreAction(toggleQuickWords)">{{ tr('快捷词') }}</button>
              <button type="button" role="menuitem" @click="moreAction(openNameGenerator)">{{ tr('取名') }}</button>
              <button type="button" role="menuitem" @click="moreAction(() => selectInspectorTool('dual'))">{{ tr('双栏') }}</button>
              <button type="button" role="menuitem" data-test="mobile-illustrator-action" @click="openIllustratorFromMobileTools">{{ tr('生图') }}</button>
            </div>
            <button type="button" role="menuitem" data-test="more-reopen-first-run" @click="moreAction(reopenFirstRunGuidance)">{{ tr('继续创作指引') }}</button>
            <button type="button" role="menuitem" @click="moreAction(createNewBook)">{{ tr('新建书稿') }}</button>
            <button type="button" role="menuitem" :disabled="!selectedBookId" @click="moreAction(() => appSettings.openWorldModel(selectedBookId))">{{ tr('小说世界模型') }}</button>
            <button type="button" role="menuitem" data-test="more-backup-settings" @click="moreAction(openBackupSettings)">{{ tr('备份与恢复') }}</button>
            <button type="button" role="menuitem" @click="moreAction(exportCurrentChapterManuscript)" :disabled="!selectedChapterId">{{ tr('导出当前章节') }}</button>
            <button type="button" role="menuitem" @click="moreAction(exportCurrentBookManuscript)" :disabled="!selectedBookId">{{ tr('导出整本书') }}</button>
            <button type="button" role="menuitem" @click="moreAction(manuscriptImport.openBook)">{{ tr('导入 TXT / Markdown') }}</button>
            <button type="button" role="menuitem" @click="moreAction(exportChapterStoryboardDraft)" :disabled="!selectedChapterId">{{ tr('导出章节分镜') }}</button>
            <button type="button" role="menuitem" @click="moreAction(openAssetInbox)">{{ tr('素材收件箱') }}</button>
            <button type="button" role="menuitem" @click="moreAction(openMaterialsPage)">{{ tr('素材库') }}</button>
            <button type="button" role="menuitem" :aria-pressed="inlineSuggestionEnabled.toString()" @click="moreAction(toggleInlineSuggestion)">{{ inlineSuggestionEnabled ? tr('自动联想：开') : tr('自动联想：关') }}</button>
            <button type="button" role="menuitem" @click="moreAction(() => runDocumentBoundary(goToAdventure))">{{ tr('回到冒险') }}</button>
            <button type="button" role="menuitem" @click="moreAction(goBack)">{{ tr('返回首页') }}</button>
          </div>
        </Teleport>
        <Teleport to="body">
          <div
            v-if="shelfContextMenu.show"
            class="shelf-context-menu"
            :style="{ position: 'fixed', top: `${shelfContextMenu.y}px`, left: `${shelfContextMenu.x}px` }"
            role="menu"
            :aria-label="shelfContextMenu.kind === 'chapter' ? tr('章节操作') : tr('卷操作')"
            @click.stop
            @contextmenu.prevent.stop
          >
            <template v-if="shelfContextMenu.kind === 'chapter'">
              <button type="button" role="menuitem" @click="shelfMenuAction(id => runDocumentBoundary(selectChapter, id))">{{ tr('打开章节') }}</button>
              <button type="button" role="menuitem" @click="shelfMenuAction(openChapterInDual)">{{ tr('在双栏打开') }}</button>
              <button type="button" role="menuitem" @click="shelfMenuAction(renameChapterFromShelf)">{{ tr('重命名') }}</button>
              <button type="button" role="menuitem" @click="shelfMenuAction(() => exportCurrentChapterManuscript())">{{ tr('导出本章') }}</button>
              <button type="button" role="menuitem" @click="shelfMenuAction(() => selectInspectorTool('history'))">{{ tr('历史版本') }}</button>
              <div class="shelf-menu-divider"></div>
              <button type="button" role="menuitem" class="is-danger" @click="shelfMenuAction(deleteChapterFromShelf)">{{ tr('删除本章') }}</button>
            </template>
            <template v-else>
              <button type="button" role="menuitem" @click="shelfMenuAction(() => createNewChapter())">{{ tr('新建章节') }}</button>
              <button type="button" role="menuitem" @click="shelfMenuAction(() => exportCurrentBookManuscript())">{{ tr('导出整本书') }}</button>
            </template>
          </div>
        </Teleport>
        <button v-if="false" class="wall__tab wall__tab--mode" @click="toggleTheme" :title="isDark ? tr('切换亮色') : tr('切换暗色')" :aria-label="isDark ? tr('切换亮色') : tr('切换暗色')">
          <svg v-if="isDark" width="14" height="14" viewBox="0 0 14 14" fill="currentColor">
            <path d="M7 1v1.5M7 11.5V13M1 7h1.5M11.5 7H13M2.93 2.93l1.06 1.06M10.06 10.06l1.06 1.06M2.93 11.07l1.06-1.06M10.06 3.94l1.06-1.06"/>
          </svg>
          <svg v-else width="14" height="14" viewBox="0 0 14 14" fill="currentColor">
            <path d="M7 10a3 3 0 100-6 3 3 0 000 6zM7 0v1.5M7 12.5V14M0 7h1.5M12.5 7H14"/>
          </svg>
        </button>
      </div>
    </div>
    <!-- 保存失败/检测到恢复副本时的自救条:唯一自救位置,成功或丢弃后即退场。
         不抢焦点、不弹窗;正文输入保持可继续。 -->
    <div
      v-if="saveRescueVisible"
      class="wall__save-rescue"
      :class="saveStatus === 'error' ? 'is-error' : 'is-recovery'"
      data-test="save-rescue"
      role="status"
    >
      <span class="wall__save-rescue__text">{{ tr(saveRescueText) }}</span>
      <div class="wall__save-rescue__actions">
        <button v-if="saveStatus === 'error'" type="button" data-test="save-rescue-retry" @click="retrySaveFromRescue">{{ tr('重试保存') }}</button>
        <button v-if="saveStatus === 'error'" type="button" data-test="save-rescue-export" @click="exportUnsavedManuscriptFromRescue">{{ tr('导出当前正文') }}</button>
        <button v-if="writingRecoveryDraft" type="button" data-test="save-rescue-recovery" @click="openRecoveryFromRescue">{{ tr('查看恢复稿') }}</button>
      </div>
    </div>
    <button
      v-if="chapterDrawerOpen"
      class="wall__chapter-overlay"
      type="button"
      :aria-label="tr(&quot;关闭章节列表&quot;)"
      @click="closeChapterDrawer"
    ></button>
    <main ref="writingMainRef" class="wall__main" :inert="illustratorBlocking ? '' : undefined" :class="{ 'has-inspector': inspectorOpen, 'is-dual-inspector': inspectorOpen && inspectorDualColumn, 'has-sequential-inspector': inspectorOpen && activeInspectorTool === 'rehearsal' }">
      <Teleport :to="directoryHost?.directoryTarget.value || 'body'" :disabled="!directoryHost?.directoryDocked.value || !directoryHost?.directoryTarget.value">
      <aside
        id="writing-chapter-shelf"
        ref="chapterShelfRef"
        class="wall__shelf workspace-sidebar" v-show="!['search', 'extensions'].includes(directoryMode)"
        :class="{ 'is-mobile-open': chapterDrawerOpen }"
        :tabindex="chapterDrawerOpen ? -1 : undefined"
        :inert="!directoryHost?.directoryDocked.value && chapterShelfSheetMode && !chapterDrawerOpen ? '' : undefined"
        :aria-hidden="!directoryHost?.directoryDocked.value && chapterShelfSheetMode && !chapterDrawerOpen ? 'true' : undefined"
        :aria-label="tr(&quot;章节书架&quot;)"
      >
        <div class="wall__shelf-manuscript" :class="{ 'shows-project-tree': selectedBookId && directoryMode === 'files' }">
          <ProjectDirectory v-if="selectedBookId" v-show="directoryMode === 'files'" :book-id="String(selectedBookId)" :chapters="chapters" :ideas="wt3IdeaShelfDocs" :worldbook="boundWorldbook" :active-chapter-id="String(selectedChapterId || '')" :active-chapter-title="currentChapterTitle" :delete-chapters="deleteDirectoryChapters" :reorder-chapters="reorderDirectoryChapters" :active-idea-id="String(wt3ActiveDocId || '')" :before-open="prepareDirectoryOpen" :create-resource="createDirectoryResource" :refresh-worldbook="refreshDirectoryWorldbook" @manage-worldbook="openBindingSelect" @import-chapter="manuscriptImport.openChapters" />
          <div v-show="directoryMode === 'chapters' || !selectedBookId">
          <div class="authoring-chapter-search">
            <WorkbenchIcon name="search" :size="14" />
            <input v-model="chapterShelfQuery" type="search" :placeholder="tr(&quot;搜索章节&quot;)" :aria-label="tr(&quot;搜索章节&quot;)" />
          </div>
          <div class="authoring-chapter-create">
            <button class="is-primary control-primary" type="button" @click="createNewChapter" :disabled="!selectedBookId || pendingGhostAdoption || wt3ActiveDoc">{{ tr('新建章') }}</button>
            <button class="control-secondary" type="button" @click="createNewBook">{{ tr('新建书') }}</button>
          </div>
          <div v-if="selectedBookId" class="authoring-chapter-tree">
            <AuthoringIdeaShelf
              :docs="wt3IdeaShelfDocs"
              :catalog="authoringRunReferenceCatalog"
              :selected="reconciledAuthoringRunReferences"
              :active-doc-id="wt3ActiveDocId"
              :current-chapter-id="selectedChapterId || ''"
              :query="authoringRunReferenceQuery"
              :notice="authoringRunReferenceNotice"
              :legacy-note-count="wt3LegacyNoteCount"
              @create="wt3QuickCapture"
              @migrate="wt3MigrateLegacyNotes"
              @open="id => runDocumentBoundary(openExplorationDoc, id)"
              @open-dual="openExplorationInDual"
              @extract-preview="openNotesExtraction"
              @add="addAuthoringRunReference"
              @remove="removeAuthoringRunReference"
              @refresh="refreshAuthoringRunReference"
              @link-current="wt3LinkDocToCurrentChapter"
              @park="wt3SetDocStatus($event, 'parked')"
              @restore="wt3SetDocStatus($event, 'active')"
              @delete="wt3DeleteDoc"
              @open-full="openMaterialsPage"
              @update:query="authoringRunReferenceQuery = $event"
            />
            <AuthoringNotesExtractionPreview v-if="notesExtractionSource"
              :key="notesExtractionSource.id + ':' + notesExtractionSource.revision"
              :book-id="selectedBookId" :source="notesExtractionSource"
              :existing-entries="boundWorldbook?.entries || []"
              @close="notesExtractionSource = null" @saved="wt3RefreshDocs()" />
            <div class="authoring-chapter-group is-current" @contextmenu.prevent="openShelfContextMenu($event, 'volume')">
              <WorkbenchIcon name="folder" :size="14" />
              <span>{{ tr('第一卷') }}</span>
              <small>{{ tr('{length} 章', { length: chapters.length }) }}</small>
            </div>
            <div
              v-for="entry in visibleChapterEntries"
              :key="entry.chapter.id"
              class="authoring-chapter-row workspace-nav-item workspace-nav-item--tree"
              :class="{
                'is-active': selectedChapterId === entry.chapter.id,
                'is-dragging': dragIndex === entry.index,
                'is-drop-target': dropTargetIndex === entry.index && dropTargetIndex !== dragIndex
              }"
              draggable="true"
              role="button"
              tabindex="0"
              :aria-pressed="selectedChapterId === entry.chapter.id"
              @keydown.enter.prevent="runDocumentBoundary(selectChapter, entry.chapter.id)"
              @keydown.space.prevent="runDocumentBoundary(selectChapter, entry.chapter.id)"
              :aria-label="tr('{value0} · 拖拽排序', { value0: chapterRowLabel(entry.index, entry.chapter.title) })"
              :aria-grabbed="dragIndex === entry.index ? 'true' : 'false'"
              :aria-dropeffect="dropTargetIndex === entry.index ? 'move' : 'none'"
              @click="runDocumentBoundary(selectChapter, entry.chapter.id)"
              @contextmenu.prevent="openShelfContextMenu($event, 'chapter', entry)"
              @dragstart="onChapterDragStart($event, entry.index, selectedBookId)"
              @dragover.prevent="onChapterDragOver($event, entry.index, selectedBookId)"
              @dragleave="onChapterDragLeave(entry.index)"
              @drop="onChapterDrop($event, entry.index, selectedBookId)"
              @dragend="onChapterDragEnd"
            >
              <span class="authoring-chapter-row__title workspace-nav-label">
                <span class="authoring-chapter-row__ordinal">{{ chapterRowParts(entry.index, entry.chapter.title).ordinal }}</span>
                <span class="authoring-chapter-row__name">{{ chapterRowParts(entry.index, entry.chapter.title).name }}</span>
              </span>
              <span class="authoring-chapter-row__count workspace-nav-meta">{{ entry.wordCount.toLocaleString(uiLocale) }}</span>
            </div>
            <p v-if="!visibleChapterEntries.length" class="authoring-chapter-empty">{{ tr('没有匹配的章节') }}</p>
          </div>
          </div>
          <div v-if="selectedBookId && (directoryMode !== 'files' || bookWorldbookStatus.status !== 'bound' || bindingSelectOpen)" class="wall__binding-line" data-test="book-worldbook-binding">
            <template v-if="bindingSelectOpen">
              <select
                v-model="bindingDraftWorldbookId"
                class="wall__binding-select"
                :aria-label="tr(&quot;选择要绑定的世界书&quot;)"
              >
                <option value="">{{ tr('暂不绑定') }}</option>
                <option v-for="wb in worldStore.worldbooksIndex" :key="wb.id" :value="String(wb.id)">{{ wb.name || wb.id }}</option>
              </select>
              <button class="wall__shelf-pin-btn" type="button" data-test="confirm-binding" @click="confirmBindingSelect">{{ tr('确定') }}</button>
              <button class="wall__shelf-pin-btn" type="button" @click="bindingSelectOpen = false">{{ tr('取消') }}</button>
            </template>
            <template v-else>
              <button
                class="wall__binding-compact"
                type="button"
                data-test="bind-worldbook"
                :title="bookWorldbookStatus.status === 'bound' ? tr('当前世界书：{value0}，点击更换', { value0: boundWorldbook?.name || bookWorldbookStatus.worldbook?.name || bookWorldbookStatus.worldbookId }) : tr('关联世界书')"
                @click="openBindingSelect"
              >
                <WorkbenchIcon name="book" :size="13" />
                <span v-if="bookWorldbookStatus.status === 'bound'">{{ boundWorldbook?.name || bookWorldbookStatus.worldbook?.name || bookWorldbookStatus.worldbookId }}</span>
                <span v-else-if="bookWorldbookStatus.status === 'missing'" class="is-missing" data-test="worldbook-missing">{{ tr('世界书已缺失') }}</span>
                <span v-else>{{ tr('关联世界书') }}</span>
              </button>
            </template>
          </div>
        </div>
        <div class="wall__shelf-scene" :aria-label="tr(&quot;本章现场&quot;)">
          <AuthoringSceneRail
            :projection="sceneProjection" :scene-clues="authoringSceneClues"
            @open-detail="openSceneDetail"
            @advance-with="handleSceneAdvanceWith"
            @edit="handleSceneEditRequest"
            @bind-worldbook="openBindingSelect"
          />
        </div>

        <div class="wall__shelf-board" aria-hidden="true"></div>
      </aside>
      </Teleport>

      <section class="wall__dossier" :style="{ '--manuscript-measure': `calc(${writingTypography.fontSize}px * 40)` }" :data-active-pane="activeWritingPane === 'main' ? 'true' : 'false'" :aria-label="tr(&quot;章节正文卷宗&quot;)">
        <template v-if="!selectedBookId">
          <div class="wall__dossier-empty">
            <div class="wall__empty-copy">
              <span class="wall__empty-kicker">{{ tr('空白书稿') }}</span>
              <strong>{{ tr('尚未建立书稿') }}</strong>
            </div>
            <div class="wall__empty-actions">
              <button class="wall__pin-cta" type="button" @click="createNewBook">{{ tr('新建书稿') }}</button>
              <button class="wall__pin-link" type="button" data-test="empty-import-manuscript" @click="manuscriptImport.openBook">{{ tr('导入 TXT / Markdown') }}</button>
            </div>
          </div>
        </template>

        <template v-else-if="!selectedChapterId">
          <div class="wall__dossier-empty">
            <img class="wall__empty-mark" src="/pinax-icon-192.png" alt="" width="44" height="44" />
            <div class="wall__empty-copy">
              <strong>{{ chapters.length ? tr('请从目录选择章节') : tr('尚未建立章节') }}</strong>
              <span class="wall__empty-hint">{{ chapters.length ? tr('{book} · 共 {count} 章', { book: currentBook?.title || '', count: chapters.length }) : tr('从第一章开始，或导入已有书稿。') }}</span>
            </div>
            <div class="wall__empty-actions">
              <button v-if="chapters.length" class="wall__pin-cta" type="button" @click="selectChapter(chapters.at(-1).id)">{{ tr('继续写：{title}', { title: chapters.at(-1).title || tr('最新一章') }) }}</button>
              <button v-if="!chapters.length" class="wall__pin-cta" type="button" @click="createNewChapter">{{ tr('建立第一章') }}</button>
              <button v-else class="wall__pin-cta wall__pin-cta--quiet" type="button" @click="createNewChapter">{{ tr('新建章节') }}</button>
            </div>
          </div>
        </template>

        <template v-else>
          <div class="wall__dossier-body">
            <div v-if="assistantWorkspace.emptyBook.value && !wt3ActiveDocId" class="authoring-assistant-start"><button type="button" data-test="empty-start-assistant" @click="assistantWorkspace.enter">{{ tr('让助手帮我开始') }}</button><span>{{ tr('也可以直接在下面写作。') }}</span></div>
            <Teleport to="#authoring-editor-toolbar-host">
            <div class="editor-toolbar">
              <div class="toolbar-group">
                <button class="control-quiet tool-btn tool-btn--icon" type="button" :aria-label="tr('撤销')" :title="tr(&quot;撤销当前活动窗（Ctrl/Cmd+Z）&quot;)" :disabled="activeWritingMutationLocked || !activeNotebookCommandAvailability.undo" @click="undoNotebookEdit"><WorkbenchIcon name="undo" :size="16" /></button>
                <button class="control-quiet tool-btn tool-btn--icon" type="button" :aria-label="tr('重做')" :title="tr(&quot;重做当前活动窗（Ctrl/Cmd+Shift+Z）&quot;)" :disabled="activeWritingMutationLocked || !activeNotebookCommandAvailability.redo" @click="redoNotebookEdit"><WorkbenchIcon name="redo" :size="16" /></button>
              </div>
              <div class="toolbar-sep"></div>
              <div class="toolbar-group">
                <div class="toolbar-popover-anchor">
                <button class="control-quiet tool-btn" :class="{ active: showFontPanel }" type="button" :aria-expanded="showFontPanel.toString()" @click.stop="toggleFontPanel" :title="tr(&quot;正文排版设置&quot;)">{{ tr('排版') }}</button>
                <div class="font-panel" v-if="showFontPanel" :style="fontPanelStyle" @click.stop>
                  <div class="fp-row"><span class="fp-label">{{ tr('字体') }}</span>
                    <select class="fp-select" :value="writingTypography.fontKey" @change="writingTypography.setFontKey($event.target.value)">
                      <option v-for="option in writingFontOptions" :key="option.key" :value="option.key">{{ tr(option.label) }}</option>
                    </select>
                  </div>
                  <div class="fp-row"><span class="fp-label">{{ tr('大小') }}</span>
                    <div class="fp-size-btns">
                      <button class="fp-btn" @click="adjustFontSize(-1)" :title="tr(&quot;缩小&quot;)" :disabled="writingTypography.fontSize <= MIN_FONT_SIZE">A-</button>
                      <span class="fp-size-val">{{ editorFontSize }}</span>
                      <button class="fp-btn" @click="adjustFontSize(1)" :title="tr(&quot;放大&quot;)" :disabled="writingTypography.fontSize >= MAX_FONT_SIZE">A+</button>
                    </div>
                  </div>
                  <div class="fp-row"><span class="fp-label">{{ tr('行距') }}</span>
                    <select class="fp-select" :value="writingTypography.lineHeight" @change="writingTypography.setLineHeight($event.target.value)">
                      <option v-for="lh in [1.5, 1.7, 1.8, 1.9, 2.0, 2.2]" :key="lh" :value="lh">{{ lh }}</option>
                    </select>
                  </div>
                  <div class="fp-row"><span class="fp-label">{{ tr('首行') }}</span>
                    <button class="fp-btn fp-btn--text" type="button" :aria-pressed="writingTypography.firstLineIndent.toString()" @click="writingTypography.toggleFirstLineIndent()">
                      {{ writingTypography.firstLineIndent ? tr('缩进两字') : tr('不缩进') }}
                    </button>
                  </div>
                  <div class="fp-row"><span class="fp-label">{{ tr('段落') }}</span>
                    <button class="fp-btn fp-btn--text" type="button" data-test="normalize-paragraphs" :disabled="activeWritingMutationLocked" :title="tr(&quot;把每行一段的导入文本拆成独立段落，去掉行首全角空格和重复的章节标题；可撤销&quot;)" @click="normalizeCurrentParagraphs">{{ tr('整理段落') }}</button>
                  </div>
                  <div class="fp-row"><span class="fp-label">{{ tr('段距') }}</span>
                    <select class="fp-select" :value="writingTypography.paragraphGap" @change="writingTypography.setParagraphGap($event.target.value)">
                      <option :value="0.65">{{ tr('紧凑') }}</option>
                      <option :value="1.05">{{ tr('标准') }}</option>
                      <option :value="1.45">{{ tr('宽松') }}</option>
                    </select>
                  </div>
                  <div class="fp-row"><span class="fp-label">{{ tr('打字机') }}</span>
                    <button class="fp-btn fp-btn--text" type="button" :aria-pressed="writingTypography.typewriter.toString()" :title="tr(&quot;光标行保持屏幕中央（Ctrl/Cmd+Alt+T）&quot;)" @click="writingTypography.toggleTypewriter()">
                      {{ writingTypography.typewriter ? tr('开') : tr('关') }}
                    </button>
                  </div>
                  <div class="fp-row"><span class="fp-label">{{ tr('聚焦') }}</span>
                    <button class="fp-btn fp-btn--text" type="button" :aria-pressed="writingTypography.focusParagraph.toString()" :title="tr(&quot;淡化非当前段落（Ctrl/Cmd+Alt+F）&quot;)" @click="writingTypography.toggleFocusParagraph()">
                      {{ writingTypography.focusParagraph ? tr('开') : tr('关') }}
                    </button>
                  </div>
                </div>
                </div>
                <button class="control-quiet tool-btn" :class="{ active: showQuickWords }" type="button" :aria-expanded="showQuickWords.toString()" @click.stop="toggleQuickWords" :title="tr(&quot;管理写作快捷词&quot;)">{{ tr('快捷词') }}</button>
                <button class="control-quiet tool-btn" :class="{ active: showNameGen }" type="button" :aria-expanded="showNameGen.toString()" @click.stop="openNameGenerator" :title="tr(&quot;快速取名&quot;)">{{ tr('取名') }}</button>
                <button
                  ref="illustratorTriggerRef"
                  class="control-quiet tool-btn authoring-illustrator-trigger"
                  :class="{ active: illustratorOpen }"
                  type="button"
                  :aria-expanded="illustratorOpen.toString()"
                  :title="tr(&quot;根据当前选区或文本块生成插画&quot;)"
                  data-test="authoring-illustrator-trigger"
                  @pointerdown="freezeIllustratorSource"
                  @click.stop="openIllustrator"
                >{{ tr('生图') }}</button>
              </div>
              <div class="toolbar-sep"></div>
              <div class="toolbar-group">
                <button
                  class="control-quiet tool-btn"
                  :class="{ active: writingTypography.zen }"
                  :aria-pressed="writingTypography.zen.toString()"
                  type="button"
                  :title="tr(&quot;专注全屏：隐藏周边界面，Esc 退出（Ctrl/Cmd+Alt+Z）&quot;)"
                  @click="toggleWritingZen"
                >{{ tr('专注') }}</button>
              </div>
              <div class="toolbar-sep"></div>
              <div v-if="editorMode === 'markdown'" class="toolbar-group">
                <button
                  class="control-quiet tool-btn capture-selection-btn"
                  type="button"
                  :disabled="!canCaptureSelection"
                  :title="tr(&quot;把选中的文字收为素材&quot;)"
                  data-test="capture-selection"
                  @click="captureSelectionAsAsset"
                >{{ tr('收为素材') }}</button>
                <button
                  class="control-quiet tool-btn annotation-toolbar-btn"
                  :class="{ active: inspectorOpen && inspectorTab === 'comments' }"
                  type="button"
                  :disabled="!selectedText"
                  :title="tr(&quot;为选中文字添加批注&quot;)"
                  @click="openAnnotationInspector"
                >{{ tr('批注') }}<span v-if="openAnnotationCount" class="annotation-toolbar-count">{{ openAnnotationCount }}</span>
                </button>
              </div>
              <div v-if="editorMode === 'markdown'" class="toolbar-sep"></div>
              <div class="toolbar-group">
                <button
                  class="control-quiet tool-btn"
                  :class="{ active: reviewPanelOpen }"
                  type="button"
                  :title="tr(&quot;校对当前文稿&quot;)"
                  @pointerdown="freezeReviewSource"
                  @click.stop="openReviewPanel"
                >{{ tr('校对') }}</button>
                <button
                  class="control-quiet tool-btn"
                  :class="{ active: searchPanelOpen }"
                  type="button"
                  :title="tr(&quot;查找当前章、全书、构思或设定&quot;)"
                  @pointerdown="freezeSearchSource"
                  @click.stop="openSearchPanel"
                >{{ tr('查找') }}</button>
              </div>
              <div class="toolbar-spacer"></div>
            </div>
            </Teleport>

            <div class="wall__dossier-scroll">
            <header class="wall__dossier-head wall__chapter-head">
              <template v-if="wt3ActiveDoc">
                <span class="wt3-badge">{{ tr('构思') }}</span>
                <input :key="wt3ActiveDoc.id" class="wall__dossier-title wt3-doc-title" type="text"
                  :value="wt3ActiveDoc.title" :title="wt3ActiveDoc.title" :aria-label="tr('速记标题')"
                  @change="wt3RenameDoc(wt3ActiveDoc.id, $event.target)"
                  @keydown.enter.prevent="$event.target.blur()"
                  @keydown.esc.prevent="cancelExplorationTitleEdit($event)" />
                <button type="button" class="control-quiet tool-btn sm wt3-back-btn" @click="closeExplorationDoc">{{ tr('返回正文') }}</button>
              </template>
              <template v-else>
                <input ref="chapterTitleInput" v-model="editableChapterTitle" type="text" class="wall__dossier-title"
                  :disabled="historyInteractionLocked" :aria-disabled="historyInteractionLocked.toString()"
                  :title="currentChapterTitle"
                  :placeholder="tr('章节标题')" @input="onTitleChange" :aria-label="tr(&quot;章节标题&quot;)" />
              </template>
            </header>

            <AuthoringTransientNotice
              v-if="!inspectorOpen || activeInspectorTool !== 'dual'"
              :notice="authoringTaskNotice"
              @undo="undoAuthoringTask"
            />
            <AuthoringFirstRunPath
              v-if="firstRunGuideVisible"
              :stage="firstRunGuideStage"
              @advance="advanceFirstRunGuide"
              @dismiss="dismissFirstRunGuide"
            />
            <div v-if="assistantPanelProposals.length" class="writing-inspector__pending-proposals"><button v-for="proposal in assistantPanelProposals" :key="proposal.id" type="button" @click="knowledgeAssistant.reviewProposal(proposal.messageId)">{{ tr('查看修改建议') }} · {{ proposal.changes.find(change => change.kind === (activeInspectorTool === 'outline' ? 'outline' : 'worldbook'))?.label }}</button></div>
            <WritingNotebookEditor
              :key="notebookDocumentKey"
              ref="notebookEditorRef"
              :model-value="markdownContent"
              :document="writingDocument"
              :editable="!pendingGhostAdoption && !atomicHistoryBusy"
              :annotations="activeEditorAnnotations"
              :worldbook-mentions="writingWorldbookMentions"
              :worldbook-entries="boundWorldbook?.entries"
              :active-annotation-id="activeAnnotationId"
              :inline-suggestion="copilotSuggestion"
              :inline-suggestion-visible="copilotVisible"
              :inline-suggestion-generating="copilotGenerating"
              :inline-suggestion-requesting="copilotRequesting"
              :inline-suggestion-error="copilotError"
              :typewriter="writingTypography.typewriter"
              :focus-paragraph="writingTypography.focusParagraph"
              :block-composer-open="blockComposer.open || sceneCurationPreviewOpen || (interventionComposer.open && !interventionGhostInDual) || Boolean(adoptionImpact)"
              :block-composer-target="adoptionImpact?.target || (sceneCurationPreviewOpen ? sceneCurationTarget : (interventionComposer.open ? interventionDisplayTarget : blockComposer.target))"
              :intervention-enabled="!wt3ActiveDoc"
              :block-preview="blockPreview"
              :atomic-undo-available="hasGhostAdoptionUndoBoundary || hasStructureUndoBoundary || knowledgeAssistant.canUndoProposal.value"
              :atomic-redo-available="hasGhostAdoptionRedoBoundary || hasStructureRedoBoundary"
              :history-locked="historyInteractionLocked"
              block-menu-enabled
              :task-unit-id="reviewPanelOpen && reviewWorkflow.invocation.value?.pane === 'main' ? reviewWorkflow.invocation.value.unitId || '' : ''"
              :before-destructive-edit="protectMainDestructiveEdit"
              :assistant-review="notebookAssistantReview"
              @assistant-edit-action="actOnNotebookAssistantEdit"
              :interaction-owner="writingInteractionOwner"
              :data-document-role="wt3ActiveDoc ? 'exploration' : 'manuscript'"
              :class="{ 'has-writing-ghost': copilotVisible || blockPreview }"
              :style="notebookEditorStyle"
              @update:modelValue="onNotebookMarkdown"
              @update:document="onNotebookDocumentUpdate"
              @selection-change="onNotebookSelectionChange"
              @unit-transition="onNotebookUnitTransition"
              @annotation-click="handleInlineAnnotationClick"
              @worldbook-mention-click="openWorldbookMentionDetail"
              @writing-command="handleNotebookWritingCommand"
              @command-menu-change="onNotebookCommandMenuChange"
              @composition-change="onNotebookCompositionChange"
              @writing-paste="onWritingPaste"
              @editor-focus="activateMainPane"
              @editor-blur="writingAgentHost.notifyBlur()"
              @scroll-owner="handleNotebookScrollOwner"
              @open-block-composer="openBlockComposer"
              @open-intervention="openInterventionComposer"
              @accept-block-preview="acceptBlockPreview"
              @dismiss-block-preview="dismissBlockPreview"
              @accept-inline-suggestion="acceptWritingSuggestion"
              @dismiss-inline-suggestion="writingAgentHost.notifyDismiss()"
              @cycle-inline-suggestion="cycleCopilotSuggestion"
              @retry-inline-suggestion="retryCopilotSuggestion"
              @history-command="handleNotebookHistoryCommand"
              @ready="onNotebookReady"
              @input="onNotebookInput"
              :lang="currentBook?.manuscriptLanguage === 'mixed' ? undefined : currentBook?.manuscriptLanguage || undefined"
              @beforeinput.capture="onWritingBeforeInput"
              @context-menu="showContextMenu"
            />
            <div
              v-if="activeWritingPane === 'main' && writingInteractionOwner === 'quick-word' && quickWordSuggestions.length"
              class="authoring-quick-word-strip"
              role="listbox"
              :aria-label="tr(&quot;快捷词建议&quot;)"
              @click.stop
            >
              <span>{{ quickWordPrefix }}</span>
              <button
                v-for="(item, index) in quickWordSuggestions"
                :key="item.id"
                type="button"
                role="option"
                :aria-keyshortcuts="String(index + 1)"
                @mousedown.prevent
                @click="completeQuickWord(item)"
              ><kbd>{{ index + 1 }}</kbd>{{ item.text }}</button>
            </div>
            <Teleport v-if="sceneCurationPreviewOpen" to="#authoring-block-gap">
              <AuthoringSceneCurationPreview
                :draft="sceneCurationDraft"
                :baseline="sceneCurationBaseline"
                :character-candidates="curationCharacterCandidates"
                :location-candidates="curationLocationCandidates"
                :busy="sceneCurationBusy"
                :error="sceneCurationError"
              />
            </Teleport>
            <Teleport v-else-if="interventionComposer.open && interventionComposer.phase !== 'ghosts'" :to="rehearsalComposerHostRef || '#authoring-block-gap'">
              <AuthoringInterventionComposer
                :target="interventionComposer.target"
                :original-text="interventionComposer.originalText"
                :phase="interventionComposer.phase"
                :notice="interventionComposer.notice"
                :evidence-count="interventionComposer.evidenceCount"
                :impact-groups="interventionImpactGroups"
                :candidate-groups="interventionCandidateGroups"
                :rehearsal-directions="interventionRehearsalDirections"
                :rehearsal-selection="interventionComposer.rehearsalSelection"
                :candidate-review-pending-count="interventionCandidateReviewPendingCount"
                :collaboration-enabled="authoringCollaborationEnabled"
                :collaboration-ready="interventionRehearsalScopeResult.ok"
                :collaboration-active="authoringRehearsalActive"
                :collaboration-state="authoringRehearsalState.connectionState"
                @submit="prepareAuthoringIntervention"
                @review-candidate="reviewInterventionCandidate"
                @select-rehearsal="selectInterventionRehearsal"
                @rehearse="runInterventionRehearsal"
                @collaborate="startAuthoringRehearsalRoom"
                @open-collaboration="openAuthoringRehearsalInspector"
                @cancel="closeInterventionComposer"
              />
            </Teleport>
            <Teleport v-else-if="interventionComposer.open && interventionComposer.phase === 'ghosts' && !interventionGhostInDual" to="#authoring-block-gap">
              <AuthoringInterventionGhost
                :ghosts="interventionGhosts"
                :active-ghost-id="interventionComposer.activeGhostId"
                :retrying-ghost-id="interventionComposer.retryingGhostId"
                :adopting-ghost-id="interventionComposer.adoptingGhostId"
                :batch-count="interventionBatchGhosts.length"
                :batch-busy="interventionComposer.adoptingGhostId === 'all'"
                :persist-pending-ghost-id="interventionComposer.pendingAdoption?.ghostId || ''"
                :persist-error="interventionComposer.persistError"
                @select="selectInterventionGhost"
                @update="updateInterventionGhost"
                @retry="retryInterventionGhost"
                @discard="discardInterventionGhost"
                @adopt="adoptInterventionGhost"
                @adopt-all="adoptAllInterventionGhosts"
                @retry-persist="persistPendingInterventionAdoption"
                @close="closeInterventionComposer"
              />
            </Teleport>
            <Teleport v-else-if="blockComposer.open && !blockPreview && !sceneLaboratory.open" :to="rehearsalComposerHostRef || '#authoring-block-gap'">
              <AuthoringBlockComposer ref="blockComposerRef" :target="blockComposer.target" :empty-chapter="isEmptyChapter"
                :show-scene-context="activeInspectorTool !== 'rehearsal'" :projection="sceneProjection" :people="composerPeople" :generating="authoringTaskBusy"
                :failure="blockComposer.failure" :stale-result="blockComposer.staleResult"
                :initial-instruction="blockComposer.initialInstruction" :initial-draft="blockComposer.draft"
                :initial-actor-id="sceneActiveActorId"
                :initial-target-id="sceneDialogueTargetId"
                @submit="prepareRehearsalSceneReview({ target: $event.target, resume: () => { if (openInspectorTool('rehearsal')) return submitBlockTurn($event) } })" @cancel="closeWritingInspector" @stop="cancelAuthoringTask"
                @draft-change="blockComposer.draft = $event; blockComposer.initialInstruction = $event.instruction"
                @save-retained="blockWorkflow.saveRetainedAsExploration()"
                @retry-persist="handleRetryAuthoringPersist">
              </AuthoringBlockComposer>
            </Teleport>
            <Teleport v-if="blockPreview" to="#authoring-block-gap">
              <AuthoringBlockDraft
                ref="blockDraftRef"
                v-model="blockDraftText"
                :original-text="blockDraftOriginalText"
                :operation="blockPreview.operation"
                :has-derived-effects="Boolean(blockPreview?.hasDerivedEffects)"
                :locked="Boolean(pendingGhostAdoption)"
                :busy="blockAdoptionBusy"
                :failure="blockComposer.failure"
                :stale-result="blockComposer.staleResult"
                :boundary-hints="blockPreview.boundaryHints"
                :selected-direction="blockPreview.selectedDirectionReceipt"
                :session-fingerprint="blockPreview.candidate?.runSession?.manifest?.fingerprint || ''"
                :previous-draft="previousBlockDraftText"
                :if-branch="characterIfActive ? characterIfActiveBranch : ''"
                @switch-if="switchIfDraft"
                @retry-if="retryIfDraft"
                @accept="acceptBlockPreview"
                @dismiss="dismissBlockPreview"
                @restore="restoreBlockDraft"
                @save-as-exploration="saveBlockDraftAsExploration"
              />
            </Teleport>
            <div v-if="blockWorkflow.savedExploration.value?.projectId === selectedBookId" class="writing-inspector__pending-proposals" role="status">
              <button type="button" @click="runDocumentBoundary(openExplorationDoc, blockWorkflow.savedExploration.value.id)">{{ tr('已保存为构思') }} · {{ blockWorkflow.savedExploration.value.title }} →</button>
            </div>
            <div v-if="blockWorkflow.recoveryError.value" class="writing-inspector__pending-proposals" role="alert">
              {{ tr('无法读取推演草稿') }} · {{ blockWorkflow.recoveryError.value.message }}
            </div>
            <div v-else-if="blockWorkflow.recoverableDraft.value" class="writing-inspector__pending-proposals" role="status">
              <button type="button" @click="selectInspectorTool('rehearsal'); blockWorkflow.open()">{{ tr('有一份未写入正文的推演草稿') }} · {{ tr('查看') }} →</button>
            </div>
            <Teleport v-if="!blockPreview && adoptionImpact" to="#authoring-block-gap">
              <AuthoringAdoptionImpact :impact="adoptionImpact.projection" />
            </Teleport>
            <Teleport to="body">
              <div
                v-if="selectionActionsVisible && directoryHost.state.primaryVisible && !assistantWorkspace.expanded.value && !illustratorBlocking && !reviewPanelOpen && !searchPanelOpen"
                class="writing-selection-actions"
                :style="selectionToolbarStyle"
                role="toolbar"
                :aria-label="tr(&quot;选中文字操作&quot;)"
                @mousedown.prevent
                @click.stop
              >
                <button type="button" :title="tr(&quot;粗体（Ctrl/Cmd+B）&quot;)" :disabled="activeWritingMutationLocked || !activeNotebookCommandAvailability.editable" @click="toggleNotebookMark('bold')">
                  <strong>B</strong>
                </button>
                <button type="button" :title="tr(&quot;斜体（Ctrl/Cmd+I）&quot;)" :disabled="activeWritingMutationLocked || !activeNotebookCommandAvailability.editable" @click="toggleNotebookMark('italic')">
                  <em>I</em>
                </button>
                <button type="button" :title="tr(&quot;插入分隔线&quot;)" :disabled="historyInteractionLocked" @click="insertSeparator">
                  <WorkbenchIcon name="minus" :size="14" />
                </button>
                <span aria-hidden="true"></span>
                <button type="button" :title="tr(&quot;为选中文字添加批注&quot;)" @click="openAnnotationFromSelectionMenu">
                  <WorkbenchIcon name="message-square" :size="14" />
                  <span>{{ tr('批注') }}</span>
                </button>
                <span aria-hidden="true"></span>
                <button type="button" :title="tr(&quot;把选中文字收为素材&quot;)" @click="captureSelectionFromMenu">
                  <WorkbenchIcon name="bookmark-plus" :size="14" />
                  <span>{{ tr('素材') }}</span>
                </button>
                <span aria-hidden="true"></span>
                <button type="button" :title="tr(&quot;将选中文字提取为待确认的项目事实&quot;)" data-action="remember-selection" @click="rememberSelectionFromMenu">
                  <WorkbenchIcon name="sparkles" :size="14" />
                  <span>{{ tr('事实') }}</span>
                </button>
                <span aria-hidden="true"></span>
                <button type="button" :title="tr('把选中文字引用到助手')" data-action="quote-to-assistant" @click="quoteSelectionToAssistant">
                  <WorkbenchIcon name="quote" :size="14" />
                  <span>{{ tr('在助手里引用') }}</span>
                </button>
              </div>
            </Teleport>

            <Teleport to="body">
              <AuthoringQuickWords
                v-if="showQuickWords"
                :catalog="quickWordCatalog"
                :enabled-ids="quickWordEnabledIds"
                @close="showQuickWords = false"
                @toggle="toggleQuickWord"
                @insert="insertQuickWord"
                @click.stop
              />
            </Teleport>

            <Teleport to="body">
              <div v-if="showNameGen" class="quick-name-backdrop" @mousedown.self="closeNameGenerator">
                <section class="quick-name-workbench" :class="{ 'is-compact': nameCategory !== 'person' }" role="dialog" aria-modal="true" aria-labelledby="quick-name-title" @click.stop>
                  <header class="quick-name-head">
                    <div><h2 id="quick-name-title">{{ tr('快速取名') }}</h2><p>{{ tr('点名称只插入正文；建为条目需要单独确认。') }}</p></div>
                    <button type="button" class="quick-name-close" :aria-label="tr(&quot;关闭快速取名&quot;)" :disabled="nameEntityBusy" @click="closeNameGenerator">×</button>
                  </header>
                  <div class="quick-name-body">
                    <div class="quick-name-filters">
                      <div class="quick-name-filter quick-name-filter--category"><span>{{ tr('类型') }}</span><div role="group" :aria-label="tr(&quot;名称类型&quot;)"><button v-for="item in nameCategoryOptions" :key="item.value" type="button" :disabled="nameEntityBusy" :class="{ active: nameCategory === item.value }" @click="nameCategory = item.value; doGenerateName()">{{ tr(item.label) }}</button></div></div>
                      <template v-if="nameCategory === 'person'">
                        <div class="quick-name-filter"><span>{{ tr('语言') }}</span><div role="group" :aria-label="tr(&quot;名字语言&quot;)"><button v-for="item in nameLanguageOptions" :key="item.value" type="button" :disabled="nameEntityBusy" :class="{ active: nameStyle === item.value }" @click="nameStyle = item.value; doGenerateName()">{{ tr(item.label) }}</button></div></div>
                        <div class="quick-name-filter"><span>{{ tr('字数') }}</span><div role="group" :aria-label="tr(&quot;名字字数&quot;)"><button v-for="item in nameLengthOptions" :key="item.value" type="button" :disabled="nameEntityBusy" :class="{ active: nameLength === item.value }" @click="nameLength = item.value; doGenerateName()">{{ tr(item.label) }}</button></div></div>
                        <div class="quick-name-filter"><span>{{ tr('性别') }}</span><div role="group" :aria-label="tr(&quot;名字性别&quot;)"><button v-for="item in nameGenderOptions" :key="item.value" type="button" :disabled="nameEntityBusy" :class="{ active: nameGender === item.value }" @click="nameGender = item.value; doGenerateName()">{{ tr(item.label) }}</button></div></div>
                        <div v-if="nameStyle === 'chinese'" class="quick-name-filter quick-name-filter--surname"><label for="quick-name-surname">{{ tr('指定姓氏') }}</label><input id="quick-name-surname" v-model.trim="fixedSurname" maxlength="2" :placeholder="tr(&quot;可不填&quot;)" :disabled="nameEntityBusy" @input="doGenerateName" /></div>
                      </template>
                    </div>
                    <div class="quick-name-results" aria-live="polite">
                      <div v-for="item in generatedNames" :key="item.value" class="quick-name-result" :class="{ 'is-menu-open': activeNameEntityMenu === item.value }">
                        <button class="quick-name-result__insert" type="button" :aria-label="tr('插入{value0}', { value0: item.value })" @click="selectName(item)">
                          <strong>{{ item.value }}</strong>
                        </button>
                        <button
                          class="quick-name-result__more"
                          type="button"
                          :aria-label="tr('{value0}更多操作', { value0: item.value })"
                          :aria-expanded="(activeNameEntityMenu === item.value).toString()"
                          @click.stop="toggleNameEntityMenu(item)"
                        >···</button>
                        <div v-if="activeNameEntityMenu === item.value" class="quick-name-result__menu" role="menu" @click.stop>
                          <button type="button" role="menuitem" data-test="create-name-entity" :aria-label="tr('建为{value0}条目', { value0: activeNameCategoryLabel })" @click="requestNameEntityCreation(item)"><span aria-hidden="true">＋</span>{{ tr('建为{activeNameCategoryLabel}条目', { activeNameCategoryLabel: activeNameCategoryLabel }) }}</button>
                        </div>
                      </div>
                    </div>
                    <section v-if="pendingNameEntityCommand && nameEntityConflicts.length" class="quick-name-conflict" :aria-label="tr(&quot;同名条目处理&quot;)">
                      <div><strong>{{ tr('“{text}”已有同名条目', { text: pendingNameEntityCommand.selection.text }) }}</strong><span>{{ tr('请选择查看已有，或明确仍然新建。') }}</span></div>
                      <div class="quick-name-conflict__matches">
                        <button v-for="conflict in nameEntityConflicts" :key="conflict.entryId" type="button" @click="reuseNameEntityConflict(conflict)">{{ tr('查看已有 · {name}', { name: conflict.name }) }}</button>
                      </div>
                      <div class="quick-name-conflict__actions"><button type="button" @click="cancelNameEntityConflict">{{ tr('取消') }}</button><button type="button" class="is-primary" :disabled="nameEntityBusy" @click="confirmDuplicateNameEntity">{{ tr('仍然新建') }}</button></div>
                    </section>
                    <div v-if="nameEntityNotice" class="quick-name-notice" :class="`is-${nameEntityNoticeKind}`" role="status">
                      <span>{{ nameEntityNotice }}</span>
                      <button v-if="nameEntityNoticeKind === 'needs-binding'" type="button" @click="openNameWorldbookBinding">{{ tr('去关联') }}</button>
                      <button v-else-if="lastNameEntityReceipt" type="button" @click="openCreatedNameEntityEntry">{{ tr('查看条目') }}</button>
                    </div>
                  </div>
                  <footer class="quick-name-foot"><span>{{ nameEntityBusy ? tr('正在创建条目…') : tr('{value0} · {value1} 个候选', { value0: activeNameCategoryLabel, value1: generatedNames.length }) }}</span><button type="button" :disabled="nameEntityBusy" @click="doGenerateName">{{ tr('换一批') }}</button></footer>
                </section>
              </div>
            </Teleport>

            </div>

            <div class="dossier-footer">
              <template v-if="saveFeedbackVisible">
                <span class="dossier-footer-stat dossier-footer-stat--save" :class="`is-${saveStatus}`">{{ tr(stampStateText) }}</span>
                <span class="dossier-footer-stat-divider">·</span>
              </template>
              <span class="dossier-footer-stat" :title="tr('{value} 字符', { value: charCount.toLocaleString() })">{{ tr(writingTextMetrics(getEditorText(), currentBook?.manuscriptLanguage).unit === 'words' ? '词数：{count}' : '{count} 字', { count: wordCount.toLocaleString(uiLocale) }) }}</span>
              <span class="dossier-footer-stat-divider">·</span>
              <span class="dossier-footer-stat">{{ tr('修订 {revisionLabel}', { revisionLabel: revisionLabel }) }}</span>
            </div>
          </div>

          <div v-if="contextMenu.show" ref="contextMenuRef" class="context-menu" role="menu" :aria-label="tr(&quot;正文操作&quot;)" tabindex="-1" :style="{ top: contextMenu.y + 'px', left: contextMenu.x + 'px', maxHeight: contextMenu.maxHeight + 'px' }" @pointerdown.prevent @click.stop>
            <button class="ctx-item" role="menuitem" @click="ctxAction('undo')" :disabled="historyInteractionLocked || !contextMenu.availability.undo">{{ tr('撤销') }}</button>
            <button class="ctx-item" role="menuitem" @click="ctxAction('redo')" :disabled="historyInteractionLocked || !contextMenu.availability.redo">{{ tr('重做') }}</button>
            <div class="ctx-divider"></div>
            <button v-if="selectedBookId && forbiddenWordFromSelection(contextMenu.selectedText)" class="ctx-item" role="menuitem" @click="ctxAction('addForbiddenWord')">{{ tr('加入本书禁用词') }}</button>
            <button v-if="contextMenu.selectedText" class="ctx-item" role="menuitem" @click="ctxAction('clearMarks')" :disabled="historyInteractionLocked">{{ tr('清除字符格式') }}</button>
            <button class="ctx-item" role="menuitem" @click="ctxAction('cut')" :disabled="historyInteractionLocked || !contextMenu.availability.cut">{{ tr('剪切') }}</button>
            <button class="ctx-item" role="menuitem" @click="ctxAction('copy')" :disabled="!contextMenu.availability.copy">{{ tr('复制') }}</button>
            <button class="ctx-item" role="menuitem" @click="ctxAction('paste')" :disabled="historyInteractionLocked || !contextMenu.availability.paste" :title="contextMenu.availability.paste ? '' : tr('浏览器未授权读取剪贴板')">{{ tr('粘贴') }}</button>
            <button class="ctx-item" role="menuitem" @click="ctxAction('delete')" :disabled="historyInteractionLocked || !contextMenu.availability.deleteSelection">{{ tr('删除') }}</button>
            <div class="ctx-divider"></div>
            <button class="ctx-item" role="menuitem" @click="ctxAction('selectAll')" :disabled="!contextMenu.availability.selectAll">{{ tr('全选') }}</button>
            <div class="ctx-divider"></div>
            <button class="ctx-item" role="menuitem" @click="ctxAction('splitUnit')" :disabled="historyInteractionLocked || !contextMenu.availability.splitUnit">{{ tr('从此处分开') }}</button>
            <button class="ctx-item" role="menuitem" @click="ctxAction('mergePreviousUnit')" :disabled="historyInteractionLocked || !contextMenu.availability.mergePreviousUnit">{{ tr('与上一单元合并') }}</button>
            <button class="ctx-item" role="menuitem" @click="ctxAction('mergeNextUnit')" :disabled="historyInteractionLocked || !contextMenu.availability.mergeNextUnit">{{ tr('与下一单元合并') }}</button>
            <button class="ctx-item" role="menuitem" @click="ctxAction('reviewBlock')">{{ tr('审阅此块') }}</button>
            <button class="ctx-item" role="menuitem" @click="ctxAction('imageBlock')">{{ tr('从此处生图') }}</button>
            <button class="ctx-item" role="menuitem" @click="ctxAction('moveUnitUp')" :disabled="historyInteractionLocked || !contextMenu.availability.moveUnitUp">{{ tr('上移当前单元') }}</button>
            <button class="ctx-item" role="menuitem" @click="ctxAction('moveUnitDown')" :disabled="historyInteractionLocked || !contextMenu.availability.moveUnitDown">{{ tr('下移当前单元') }}</button>
          </div>
        </template>
      </section>

      <AuthoringDualPane
        v-if="inspectorOpen && (activeInspectorTool === 'dual' || (activeInspectorTool === 'ai' && knowledgeAssistantInvocation?.pane === 'dual'))"
        v-show="activeInspectorTool === 'dual'"
        ref="dualPaneRef"
        :book-id="selectedBookId"
        :chapters="chapters"
        :explorations="wt3IdeaShelfDocs"
        :outline-nodes="wt3OutlineNodes"
        :outline-edges="wt3OutlineEdges"
        :worldbook="boundWorldbook"
        :main-chapter-id="selectedChapterId || ''"
        :main-exploration-id="wt3ActiveDocId"
        :initial-chapter-id="dualTarget.kind === 'chapter' ? dualTarget.id : ''"
        :initial-exploration-id="dualTarget.kind === 'exploration' ? dualTarget.id : ''"
        :initial-outline-node-id="dualTarget.kind === 'outline' ? dualTarget.id : ''"
        :initial-worldbook-entry-id="dualTarget.kind === 'worldbook-entry' ? dualTarget.id : ''"
        :main-document="writingDocument"
        :main-markdown="markdownContent"
        :active="activeWritingPane === 'dual'"
        :read-chapter="readDualProjectChapter"
        :save-chapter="saveDualChapter"
        :save-exploration="saveDualExploration"
        :protect-destructive-edit="protectDualDestructiveEdit"
        :resolve-scene-projection="resolveDualSceneProjection"
        :editor-style="notebookEditorStyle"
        :quick-word-prefix="quickWordPrefix"
        :quick-word-suggestions="writingInteractionOwner === 'quick-word' ? quickWordSuggestions : []"
        :intervention-ghost-open="interventionGhostInDual"
        :intervention-ghost-target="interventionDisplayTarget"
        @close="closeWritingInspector"
        @activate="activateDualPane"
        @source-change="handleDualSourceChange"
        @document-change="dualQuickWordDocument = $event"
        @command-availability="handleDualCommandAvailability"
        @selection-change="dualNotebookSelection = $event"
        @composition-change="dualCompositionActive = $event"
        @quick-word-complete="completeQuickWord"
        @swap="swapDualChapter"
        @open-outline="openOutlineFromDual"
        @open-worldbook="openWorldbookFromDual"
      >
        <template v-if="authoringTaskNotice?.text" #notice>
          <AuthoringTransientNotice :notice="authoringTaskNotice" @undo="undoAuthoringTask" />
        </template>
      </AuthoringDualPane>
      <Teleport v-if="interventionComposer.open && interventionComposer.phase === 'ghosts' && interventionGhostInDual && interventionGhostTeleportReady" to="#authoring-dual-block-gap">
        <AuthoringInterventionGhost
          :ghosts="interventionGhosts"
          :active-ghost-id="interventionComposer.activeGhostId"
          :retrying-ghost-id="interventionComposer.retryingGhostId"
          :adopting-ghost-id="interventionComposer.adoptingGhostId"
          :batch-count="interventionBatchGhosts.length"
          :batch-busy="interventionComposer.adoptingGhostId === 'all'"
          :persist-pending-ghost-id="interventionComposer.pendingAdoption?.ghostId || ''"
          :persist-error="interventionComposer.persistError"
          @select="selectInterventionGhost"
          @update="updateInterventionGhost"
          @retry="retryInterventionGhost"
          @discard="discardInterventionGhost"
          @adopt="adoptInterventionGhost"
          @adopt-all="adoptAllInterventionGhosts"
          @retry-persist="persistPendingInterventionAdoption"
          @close="closeInterventionComposer"
        />
      </Teleport>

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
        ref="writingInspectorRef"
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
        <div ref="rehearsalComposerHostRef" v-show="activeInspectorTool === 'rehearsal' && ((blockComposer.open && !blockPreview && !sceneLaboratory.open) || (interventionComposer.open && interventionComposer.phase !== 'ghosts'))" class="writing-inspector__compose-host" />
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
          <AuthoringAssistantWorkspace ref="assistantRailRef" :chapter-id="wt3ActiveDoc ? undefined : String(selectedChapterId || '')" :assistant="knowledgeAssistant" :review-workflow="reviewWorkflow"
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

        <div v-else-if="activeInspectorTool === 'annotations' && inspectorTab === 'comments'" class="writing-inspector__body" data-authoring-inspector="annotations">
          <div class="writing-inspector__density">
            <button type="button" class="writing-review-trigger" :disabled="!selectedChapterId" @pointerdown="freezeReviewSource" @click="openReviewPanel">{{ tr('打开校对') }}</button>
          </div>

          <div
            ref="annotationLaneRef"
            class="writing-inspector__list"
            :style="annotationLaneStyle"
          >
            <article
              v-for="annotation in marginAnnotations"
              :key="annotation.id"
              class="writing-annotation"
              :class="[`is-${annotation.status}`, { 'is-active': activeAnnotationId === annotation.id }]"
              role="button"
              tabindex="0"
              :aria-label="`${getWritingAnnotationLabel(annotation)}：${annotation.body}`"
              :ref="(element) => setAnnotationNoteRef(element, annotation.id)"
              :style="getAnnotationNoteStyle(annotation)"
              @click="locateAnnotation(annotation)"
              @focus="activeAnnotationId = annotation.id"
              @keydown="handleAnnotationKeydown($event, annotation, marginAnnotations.indexOf(annotation))"
            >
              <header>
                <span>{{ annotation.reviewType ? `${annotation.reviewType} · ` : '' }}{{ getWritingAnnotationLabel(annotation) }}</span>
              </header>
              <template v-if="editingAnnotationId === annotation.id">
                <textarea
                  v-model="annotationEditDraft"
                  class="writing-annotation__edit"
                  rows="3"
                  :aria-label="tr(&quot;编辑批注&quot;)"
                  @click.stop
                  @keydown.meta.enter.prevent="saveAnnotationEdit(annotation)"
                  @keydown.ctrl.enter.prevent="saveAnnotationEdit(annotation)"
                  @keydown.esc.prevent="cancelAnnotationEdit"
                ></textarea>
                <div class="writing-annotation__edit-actions" @click.stop>
                  <button type="button" :disabled="!annotationEditDraft.trim()" @click="saveAnnotationEdit(annotation)">{{ tr('保存') }}</button>
                  <button type="button" @click="cancelAnnotationEdit">{{ tr('取消') }}</button>
                </div>
              </template>
              <p v-else>{{ annotation.body }}</p>
              <div v-if="getAnnotationSupplements(annotation).length" class="writing-annotation__supplements">
                <p v-for="item in getAnnotationSupplements(annotation)" :key="item.id"><span>{{ tr('补充') }}</span>{{ item.body }}</p>
              </div>
              <footer>
                <button type="button" @click.stop="startAnnotationEdit(annotation)" :aria-label="tr('编辑批注')" v-workbench-tooltip="tr('编辑批注')"><WorkbenchIcon name="pencil" :size="15" /></button>
                <button v-if="annotation.status !== 'orphaned'" type="button" @click.stop="startRewriteFromAnnotation(annotation)">{{ tr('按批注改写') }}</button>
                <button type="button" class="is-danger" @click.stop="deleteAnnotation(annotation)" :aria-label="tr('删除批注')" v-workbench-tooltip="tr('删除批注')"><WorkbenchIcon name="trash" :size="15" /></button>
              </footer>

              <section
                v-if="rewriteTarget?.annotationId === annotation.id"
                class="writing-annotation-rewrite"
                :aria-label="tr(&quot;按当前批注改写&quot;)"
                @click.stop
              >
                <textarea
                  v-model="rewriteInstruction"
                  class="writing-rewrite-panel__input"
                  rows="2"
                  :aria-label="tr(&quot;改写要求&quot;)"
                  @keydown.meta.enter.prevent="generateRewriteCandidates(rewriteTarget)"
                  @keydown.ctrl.enter.prevent="generateRewriteCandidates(rewriteTarget)"
                ></textarea>
                <div class="writing-rewrite-panel__actions">
                  <button type="button" :disabled="rewriteLoading || !rewriteTarget?.text" @click="generateRewriteCandidates(rewriteTarget)">
                    {{ rewriteLoading ? tr('生成中…') : rewriteCandidates.length ? tr('重新生成') : tr('生成改写') }}
                  </button>
                  <button v-if="rewriteLoading" type="button" class="is-quiet" @click="cancelRewriteGeneration">{{ tr('停止') }}</button>
                  <button v-if="rewriteError && !rewriteLoading" type="button" class="is-quiet" @click="retryRewriteCandidates">{{ tr('重试') }}</button>
                  <button type="button" class="is-quiet" @click="closeAnnotationRewrite">{{ tr('收起') }}</button>
                </div>
                <p v-if="rewriteError" class="writing-rewrite-panel__error" role="alert">{{ rewriteError }}</p>
                <div v-if="rewriteCandidates.length > 1" class="writing-annotation-rewrite__choices" :aria-label="tr(&quot;改写候选&quot;)">
                  <button
                    v-for="(candidate, candidateIndex) in rewriteCandidates"
                    :key="candidate.id"
                    type="button"
                    :class="{ active: selectedRewriteCandidateId === candidate.id }"
                    @click="selectedRewriteCandidateId = candidate.id"
                  >{{ candidateIndex + 1 }}</button>
                </div>
                <article v-if="selectedRewriteCandidate" class="writing-rewrite-candidate is-selected">
                  <p v-if="selectedRewriteCandidate.rationale">{{ selectedRewriteCandidate.rationale }}</p>
                  <div v-if="selectedRewriteCandidate.patches?.length" class="writing-rewrite-patches" :aria-label="tr(&quot;跨片段改写差异&quot;)">
                    <section v-for="(patch, patchIndex) in selectedRewriteCandidate.patches" :key="patch.nodeId" class="writing-rewrite-patch">
                      <small>{{ tr('片段 {value}', { value: patchIndex + 1 }) }}</small>
                      <div class="writing-rewrite-diff">
                        <div><small>{{ tr('原文') }}</small><span v-for="(part, index) in patch.diff?.before || []" :key="`before-${index}`" :class="`is-${part.type}`">{{ part.text }}</span></div>
                        <div><small>{{ tr('候选') }}</small><span v-for="(part, index) in patch.diff?.after || []" :key="`after-${index}`" :class="`is-${part.type}`">{{ part.text }}</span></div>
                      </div>
                    </section>
                  </div>
                  <div v-else class="writing-rewrite-diff" :aria-label="tr(&quot;改写差异&quot;)">
                    <div><small>{{ tr('原文') }}</small><span v-for="(part, index) in selectedRewriteCandidate.diff?.before || []" :key="`before-${index}`" :class="`is-${part.type}`">{{ part.text }}</span></div>
                    <div><small>{{ tr('候选') }}</small><span v-for="(part, index) in selectedRewriteCandidate.diff?.after || []" :key="`after-${index}`" :class="`is-${part.type}`">{{ part.text }}</span></div>
                  </div>
                  <footer>
                    <button type="button" :disabled="selectedRewriteCandidate.status !== 'ready'" @click="applyRewriteCandidate(selectedRewriteCandidate)">{{ selectedRewriteCandidate.patches?.length ? tr('整批采用') : tr('采用') }}</button>
                    <button type="button" class="is-quiet" @click="dismissRewriteCandidate(selectedRewriteCandidate)">{{ tr('忽略') }}</button>
                  </footer>
                </article>
              </section>
            </article>
            <form
              v-show="annotationComposerOpen"
              class="writing-annotation-composer"
              :ref="(element) => setAnnotationNoteRef(element, 'annotation-draft')"
              :style="annotationDraftAnchor ? getAnnotationNoteStyle(annotationDraftAnchor) : undefined"
              @submit.prevent="createAnnotationFromSelection"
            >
              <header>
                <span>{{ tr('新批注') }}</span>
                <button type="button" :title="tr(&quot;取消批注&quot;)" :aria-label="tr(&quot;取消批注&quot;)" @click="closeAnnotationComposer"><WorkbenchIcon name="close" :size="16" /></button>
              </header>
              <p>“{{ selectedText.slice(0, 72) }}{{ selectedText.length > 72 ? '…' : '' }}”</p>
              <textarea
                v-model="annotationDraft"
                rows="3"
                :placeholder="tr(&quot;写下批注或修改要求&quot;)"
                :aria-label="tr(&quot;批注内容&quot;)"
                @keydown.meta.enter.prevent="createAnnotationFromSelection"
                @keydown.ctrl.enter.prevent="createAnnotationFromSelection"
                @keydown.esc.prevent="closeAnnotationComposer"
              ></textarea>
              <footer>
                <button type="submit" :disabled="!canCreateAnnotation">{{ tr('添加') }}</button>
                <button type="button" @click="closeAnnotationComposer">{{ tr('取消') }}</button>
              </footer>
            </form>
            <div v-if="!marginAnnotations.length && !annotationComposerOpen" class="writing-inspector__empty">{{ tr('选中正文后即可添加边注。') }}</div>
          </div>
        </div>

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
    </main>

    <AuthoringIllustratorDrawer
      :open="illustratorOpen"
      v-model:minimized="illustratorMinimized"
      :storage-key="STORAGE_KEYS.PROSE_IMAGE_LIBRARY"
      :brief="illustratorBrief"
      :generation-brief="illustratorGenerationBrief"
      :freshness="illustratorFreshness"
      v-model:selected-scene-source-ids="illustratorSceneSourceIds"
      :reference-candidates="illustratorReferenceCandidates"
      :notice="illustratorNotice"
      @close="closeIllustrator"
      @save-to-material="handleIllustratorSaveMaterial"
      @insert-image="handleIllustratorInsertImage"
      @generation-start="handleIllustratorGenerationStart"
      @generation-complete="handleIllustratorGenerationComplete"
      @generation-error="handleIllustratorGenerationError"
      @generation-cancel="handleIllustratorGenerationCancel"
    />

    <AuthoringReviewPanel :explanation-language="reviewWorkflow.languagePolicy.value?.assistantLanguage" :content-language="reviewWorkflow.languagePolicy.value?.outputLanguage"
      :open="reviewPanelOpen && !reviewWorkflow.goalMode.value"
      :document-title="reviewDocumentTitle"
      :findings="reviewFindings"
      :busy="reviewLoading"
      :progress="{ completed: reviewCompletedBatches, total: reviewTotalBatches }"
      :error="reviewError"
      :status="reviewStatus"
      :attention-items="authoringVisibleExceptions"
      :undo-available="reviewUndoAvailable"
      @close="closeReviewPanel"
      @scan="runChapterReview"
      @cancel="cancelChapterReview"
      @jump="jumpToReviewFinding"
      @apply="applyReviewFinding"
      @ignore="ignoreReviewFinding"
      @apply-selected="applySelectedReviewFindings"
      @undo="undoReviewApplication"
      @resolve-attention="resolveAuthoringException"
    />

    <AuthoringSearchPanel
      :docked="directoryMode === 'search'" :target="directoryHost.directoryTarget.value" :open="searchPanelOpen"
      :query="searchQuery"
      :scope="searchScope"
      :findings="searchFindings"
      :total="searchTotal"
      :truncated="searchTruncated"
      :busy="searchBusy"
      :error="searchError"
      :notice="searchNotice"
      :current-chapter-label="searchCurrentChapterLabel"
      :active-finding-id="activeSearchFindingId"
      :replacement="searchReplacement"
      :replace-preview="searchReplacePreview"
      :replace-busy="searchReplaceBusy"
      :can-return="searchCanReturn"
      @close="closeSearchPanel(); directoryMode === 'search' && directoryHost.directory.setExpanded(false)"
      @update:query="updateSearchQuery"
      @update:scope="updateSearchScope"
      @update:replacement="updateSearchReplacement"
      @search="runProjectSearch"
      @open-result="directoryMode === 'search' ? openDirectoryFinding($event) : openSearchFinding($event)"
      @return-origin="returnFromSearch"
      @replace-one="replaceOneSearchFinding"
      @replace-all="replaceAllSearchFindings"
      @preview-replace="previewSearchReplaceAll"
      @confirm-replace="confirmSearchReplaceAll"
      @cancel-replace-preview="cancelSearchReplacePreview"
    />

    <Transition name="modal-fade">
      <div v-if="assetInboxOpen" class="asset-inbox-overlay" @click.self="closeAssetInbox">
        <Transition name="modal-scale" appear>
          <FolioSurface as="article" variant="paper" :decorated="true" class="asset-inbox-modal writing-asset-inbox">
            <header class="asset-inbox-modal-header">
              <div>
                <div class="asset-inbox-modal-kicker">{{ tr('写作素材') }}</div>
                <h3 class="asset-inbox-modal-title">{{ tr('素材收件箱') }}</h3>
              </div>
              <button class="modal-close asset-inbox-close" type="button" @click="closeAssetInbox" :aria-label="tr(&quot;关闭素材面板&quot;)">
                <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor">
                  <path d="M1 1l10 10M11 1L1 11" stroke="currentColor" stroke-width="1.5"/>
                </svg>
              </button>
            </header>

            <div class="asset-inbox-modal-toolbar">
              <div class="asset-inbox-toolbar-group">
                <span class="asset-inbox-modal-stat">{{ tr('{length} 条待处理', { length: inboxAssets.length }) }}</span>
                <span class="asset-inbox-modal-stat">{{ tr('已选 {length} 条', { length: selectedInboxAssetIds.length }) }}</span>
              </div>
              <div class="asset-inbox-toolbar-group">
                <select v-model="assetInboxScope" class="asset-inbox-filter" @change="refreshAssetInbox">
                  <option value="all">{{ tr('全部素材') }}</option>
                  <option value="current-book" :disabled="!selectedBookId">{{ tr('当前书') }}</option>
                  <option value="unbound">{{ tr('未绑定') }}</option>
                </select>
                <select v-model="assetInboxKind" class="asset-inbox-filter" @change="refreshAssetInbox">
                  <option value="">{{ tr('全部类型') }}</option>
                  <option v-for="kind in assetKindOptions" :key="kind.value" :value="kind.value">
                    {{ kind.label }} · {{ kind.explanation }}
                  </option>
                </select>
                <button class="quick-note-mini-btn" type="button" @click="refreshAssetInbox">{{ tr('刷新') }}</button>
              </div>
              <div class="asset-inbox-toolbar-group">
                <button class="quick-note-mini-btn" type="button" @click="selectAllInboxAssets">{{ tr('全选') }}</button>
                <button class="quick-note-mini-btn" type="button" @click="clearInboxAssetSelection">{{ tr('清空') }}</button>
                <button class="quick-note-mini-btn primary" type="button" :disabled="!selectedInboxAssetIds.length" @click="insertSelectedAssetsIntoChapter">{{ tr('插入正文') }}</button>
                <button class="quick-note-mini-btn" type="button" :disabled="!selectedInboxAssetIds.length" @click="addSelectedAssetsToChapterOutline">{{ tr('加入纲要') }}</button>
                <button class="quick-note-mini-btn" type="button" :disabled="!selectedInboxAssetIds.length" @click="acceptSelectedWorldbookDraftAssets">{{ tr('入世界书') }}</button>
                <button class="quick-note-mini-btn" type="button" :disabled="!selectedInboxAssetIds.length" @click="archiveSelectedAssets">{{ tr('归档') }}</button>
                <button class="quick-note-mini-btn" type="button" :disabled="!selectedInboxAssetIds.length" @click="rejectSelectedAssets">{{ tr('拒绝') }}</button>
              </div>
            </div>
            <div v-if="quickNoteStatus" class="asset-inbox-status">{{ quickNoteStatus }}</div>

            <div class="asset-inbox-modal-body">
              <div class="asset-inbox-list-panel">
                <button
                  v-for="asset in inboxAssets"
                  :key="asset.id"
                  type="button"
                  class="asset-inbox-row"
                  :class="{ active: assetInboxActiveId === asset.id }"
                  @click="focusInboxAsset(asset.id)"
                >
                  <input
                    class="quick-note-import-check"
                    type="checkbox"
                    :checked="selectedInboxAssetIds.includes(asset.id)"
                    @click.stop
                    @change="toggleInboxAssetSelection(asset.id)"
                  />
                  <div class="asset-inbox-row-copy">
                    <div class="asset-inbox-row-head">
                      <span class="asset-inbox-title">{{ asset.title || tr('未命名素材') }}</span>
                      <span class="asset-inbox-kind">{{ getAssetKindLabel(asset.kind) }}</span>
                    </div>
                    <div class="asset-inbox-source">{{ getAssetSourceDetail(asset.source) }}</div>
                    <div class="asset-inbox-kind-explanation">{{ getAssetKindExplanation(asset.kind) }}</div>
                    <p class="asset-inbox-preview">{{ asset.content }}</p>
                  </div>
                </button>
                <div v-if="!inboxAssets.length" class="asset-inbox-empty-state">{{ tr('当前没有待处理素材') }}</div>
              </div>

              <aside class="asset-inbox-detail-panel">
                <template v-if="activeInboxAsset">
                  <div class="asset-inbox-detail-kicker">{{ getAssetKindLabel(activeInboxAsset.kind) }}</div>
                  <div class="asset-inbox-detail-explanation">{{ getAssetKindExplanation(activeInboxAsset.kind) }}</div>
                  <h4 class="asset-inbox-detail-title">{{ activeInboxAsset.title || tr('未命名素材') }}</h4>
                  <div class="asset-inbox-detail-meta">{{ getAssetSourceDetail(activeInboxAsset.source) }}</div>
                  <div class="asset-inbox-detail-content">{{ activeInboxAsset.content }}</div>
                  <div class="asset-inbox-detail-actions">
                    <button class="quick-note-mini-btn primary" type="button" :title="assetActionHelpMap.insert" @click="insertAssetIntoChapter(activeInboxAsset)">{{ tr('插入正文') }}</button>
                    <button class="quick-note-mini-btn" type="button" :title="assetActionHelpMap.reference" @click="useAssetAsCopilotContext(activeInboxAsset)">{{ tr('续写参考') }}</button>
                    <button class="quick-note-mini-btn" type="button" :title="assetActionHelpMap.outline" @click="addAssetToChapterOutline(activeInboxAsset)">{{ tr('加入纲要') }}</button>
                    <button class="quick-note-mini-btn" type="button" :title="assetActionHelpMap.material" @click="saveAssetAsMaterial(activeInboxAsset)">{{ tr('转成素材') }}</button>
                    <button
                      v-if="canConvertAssetToWorldbookEntry(activeInboxAsset)"
                      class="quick-note-mini-btn"
                      type="button"
                      :title="assetActionHelpMap.worldbook"
                      @click="acceptWorldbookDraftAsset(activeInboxAsset)"
                    >{{ tr('入世界书') }}</button>
                    <button class="quick-note-mini-btn" type="button" :title="assetActionHelpMap.archive" @click="archiveAsset(activeInboxAsset)">{{ tr('归档') }}</button>
                    <button class="quick-note-mini-btn" type="button" :title="assetActionHelpMap.reject" @click="rejectAsset(activeInboxAsset)">{{ tr('拒绝') }}</button>
                  </div>
                  <div class="asset-action-help-grid">
                    <div v-for="item in assetActionHelpEntries" :key="item.key" class="asset-action-help-item">
                      <strong>{{ tr(item.label) }}</strong>
                      <span>{{ item.description }}</span>
                    </div>
                  </div>
                </template>
                <div v-else class="asset-inbox-empty-state">{{ tr('选择一条素材查看详情') }}</div>
              </aside>
            </div>
          </FolioSurface>
        </Transition>
      </div>
    </Transition>

    <Transition name="modal-fade">
      <div v-if="showNewBookModal" class="modal-overlay" @click.self="showNewBookModal = false">
        <Transition name="modal-scale" appear>
          <form class="modal" role="dialog" aria-modal="true" aria-labelledby="new-book-title" @submit.prevent="confirmCreateBook">
            <div class="modal-header">
              <h3 id="new-book-title">{{ tr('新建书稿') }}</h3>
              <button class="modal-close" type="button" :aria-label="tr(&quot;关闭新建书稿&quot;)" @click="showNewBookModal = false">
                <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor">
                  <path d="M1 1l10 10M11 1L1 11" stroke="currentColor" stroke-width="1.5"/>
                </svg>
              </button>
            </div>
            <div class="modal-body">
              <label class="input-label">{{ tr('书名') }}</label>
              <input
                v-model="newBookTitle"
                type="text"
                class="input"
                :placeholder="tr(&quot;输入书籍名称&quot;)"
                ref="newBookInput"
              />
              <fieldset class="authoring-new-book-start"><legend>{{ tr('如何开始') }}</legend><label><input v-model="assistantWorkspace.newBookWithAssistant.value" type="radio" :value="false" />{{ tr('直接写作') }}</label><label><input v-model="assistantWorkspace.newBookWithAssistant.value" type="radio" :value="true" />{{ tr('和助手构思') }}</label></fieldset>
              <p class="modal-hint">{{ tr('创建后会建立第一个章节，可以立即写正文。') }}</p>
              <details class="modal-options">
                <summary>{{ tr('可选：简介与世界书') }}</summary>
                <label class="input-label">{{ tr('简介') }}</label>
                <textarea
                  v-model="newBookDesc"
                  class="input textarea"
                  :placeholder="tr(&quot;一句话记下这本书想写什么&quot;)"
                ></textarea>
                <label class="input-label">{{ tr('世界书') }}</label>
                <select v-model="newBookWorldbookId" class="input" :aria-label="tr(&quot;新建书籍绑定世界书&quot;)">
                  <option value="">{{ tr('暂不绑定') }}</option>
                  <option v-for="wb in worldStore.worldbooksIndex" :key="wb.id" :value="String(wb.id)">{{ wb.name || wb.id }}</option>
                </select>
              </details>
            </div>
            <div class="modal-footer">
              <button class="btn" type="button" @click="showNewBookModal = false">{{ tr('取消') }}</button>
              <button class="btn-primary" type="submit" data-test="new-book-confirm" :disabled="!newBookTitle.trim() && !assistantWorkspace.newBookWithAssistant.value">{{ assistantWorkspace.newBookWithAssistant.value ? tr('创建并构思') : tr('创建并开始写') }}</button>
            </div>
          </form>
        </Transition>
      </div>
    </Transition>
    <AuthoringManuscriptImport
      v-if="showManuscriptImport"
      :target="manuscriptImportTarget"
      :target-title="currentBook?.title || ''"
      @close="manuscriptImport.close"
      @import="manuscriptImport.confirmBook"
      @import-chapters="manuscriptImport.confirmChapters"
    />
  </div>
</template>

<script setup>
import { useAuthoringObserverAndScene } from '../composables/useAuthoringObserverAndScene.js'
import { useAuthoringInterventionAndGhost } from '../composables/useAuthoringInterventionAndGhost.js'
import { useAuthoringDualPane } from '../composables/useAuthoringDualPane.js'
import { useAuthoringExplorationDocs, explorationKey } from '../composables/useAuthoringExplorationDocs.js'
import { chineseChapterNumber, writingChapterRowLabel, writingChapterRowParts } from '../services/writing/writingChapterLabels.js'
import { useManuscriptImport } from '../composables/useManuscriptImport.js'
import { tr, uiLocale } from '../i18n/index.js'
import { inferWritingLanguage } from '../../shared/writingLanguage.js'
import { countWritingText, writingTextMetrics } from '../../shared/writingTextMetrics.js'
import { ref, reactive, shallowRef, computed, watch, onMounted, onBeforeUnmount, nextTick, defineAsyncComponent } from 'vue'
import { clampWorkspaceMenuPosition } from '../services/workspace/workspacePopupPosition.js'
import { markdownToHtml, htmlToMarkdown, markdownToPlainText } from '../services/writing/writingHtmlConversion.js'
import { useRoute, useRouter } from 'vue-router'
import { readWorldbookSnapshot, useWorldStore } from '../stores/worldStore'
import { useWorkspaceTabsStore } from '../stores/workspaceTabsStore'
import { useWritingTypographyStore, WRITING_FONT_OPTIONS, MIN_FONT_SIZE, MAX_FONT_SIZE } from '../stores/writingTypographyStore'
import { useGameStore } from '../stores/gameStore'
import FolioSurface from '../components/folio/FolioSurface.vue'
import WorkbenchIcon from '../components/workbench/WorkbenchIcon.vue'
import { vWorkbenchTooltip } from '../components/workbench/workbenchTooltip.js'
import WritingNotebookEditor from '../components/writing/WritingNotebookEditor.vue'
import AuthoringSceneRail from '../components/authoring/AuthoringSceneRail.vue'
const AuthoringLivingStoryProjection = defineAsyncComponent(() => import('../components/authoring/AuthoringLivingStoryProjection.vue'))
const AuthoringSceneLaboratory = defineAsyncComponent(() => import('../components/authoring/AuthoringSceneLaboratory.vue'))
const AuthoringRehearsalPanel = defineAsyncComponent(() => import('../components/authoring/AuthoringRehearsalPanel.vue'))
const AuthoringSceneCurationPreview = defineAsyncComponent(() => import('../components/authoring/AuthoringSceneCurationPreview.vue'))
const AuthoringInterventionComposer = defineAsyncComponent(() => import('../components/authoring/AuthoringInterventionComposer.vue'))
const AuthoringInterventionGhost = defineAsyncComponent(() => import('../components/authoring/AuthoringInterventionGhost.vue'))
const AuthoringBlockComposer = defineAsyncComponent(() => import('../components/authoring/AuthoringBlockComposer.vue'))
const AuthoringBlockDraft = defineAsyncComponent(() => import('../components/authoring/AuthoringBlockDraft.vue'))
const AuthoringAdoptionImpact = defineAsyncComponent(() => import('../components/authoring/AuthoringAdoptionImpact.vue'))
import AuthoringWorkspaceToolRail from '../components/authoring/AuthoringWorkspaceToolRail.vue'
const AuthoringDualPane = defineAsyncComponent(() => import('../components/authoring/AuthoringDualPane.vue'))
const AuthoringQuickWords = defineAsyncComponent(() => import('../components/authoring/AuthoringQuickWords.vue'))
import { useAuthoringDirectory } from '../composables/useAuthoringDirectory.js'
const ProjectDirectory = defineAsyncComponent(() => import('../components/workbench/ProjectDirectory.vue'))
const { directoryHost, directoryMode, openDirectoryFinding, prepareDirectoryOpen, createDirectoryResource, refreshDirectoryWorldbook, reorderDirectoryChapters } = useAuthoringDirectory({
  hasPendingDraft: () => pendingGhostAdoption.value || blockPreview.value, getSearch: () => searchWorkflow,
  getChapters: () => chapters.value, setChapters: value => { chapters.value = value }, saveChapters: () => saveChapters(),
  bookId: () => selectedBookId.value, chapterId: () => selectedChapterId.value, ideaId: () => wt3ActiveDocId.value,
  saveIdea: () => wt3PersistActiveDoc(), saveChapter: () => saveCurrentChapter(), leaveIdea: () => wt3PersistBeforeLeaving(),
  createChapter: () => createNewChapter(), createIdea: () => wt3QuickCapture(), book: () => currentBook.value, refreshWorldbook: () => refreshBoundWorldbookAfterCharacterChange()
})
const AuthoringAssistantWorkspace = defineAsyncComponent(() => import('../components/authoring/AuthoringAssistantWorkspace.vue'))
import { useAuthoringAssistantWorkspace } from '../composables/useAuthoringAssistantWorkspace.js'
const AuthoringIllustratorDrawer = defineAsyncComponent(() => import('../components/authoring/AuthoringIllustratorDrawer.vue'))
const AuthoringReviewPanel = defineAsyncComponent(() => import('../components/authoring/AuthoringReviewPanel.vue'))
const AuthoringSearchPanel = defineAsyncComponent(() => import('../components/authoring/AuthoringSearchPanel.vue'))
const AuthoringIdeaShelf = defineAsyncComponent(() => import('../components/authoring/AuthoringIdeaShelf.vue'))
const AuthoringNotesExtractionPreview = defineAsyncComponent(() => import('../components/authoring/AuthoringNotesExtractionPreview.vue'))
const AuthoringInspectorDetail = defineAsyncComponent(() => import('../components/authoring/AuthoringInspectorDetail.vue'))
const AuthoringRehearsalScene = defineAsyncComponent(() => import('../components/authoring/AuthoringRehearsalScene.vue'))
const AuthoringOutlinePanel = defineAsyncComponent(() => import('../components/authoring/AuthoringOutlinePanel.vue'))
const AuthoringManuscriptImport = defineAsyncComponent(() => import('../components/authoring/AuthoringManuscriptImport.vue'))
const AuthoringFirstRunPath = defineAsyncComponent(() => import('../components/authoring/AuthoringFirstRunPath.vue'))
const AuthoringCharacterPanel = defineAsyncComponent(() => import('../components/authoring/AuthoringCharacterPanel.vue'))
const AuthoringWorldbookPanel = defineAsyncComponent(() => import('../components/authoring/AuthoringWorldbookPanel.vue'))
import { forbiddenWordFromSelection, saveBookPersonalization, buildWritingContextCandidates, readBookWritingDirection, readProjectWritingContext, readChapterWritingDirection, writingWorldbookSettings } from '../services/agents/context/writingContextReaders.js'
import { discoverCrossChapterContext } from '../services/agents/context/crossChapterContext.js'
import { buildManuscriptPositionIndex } from '../services/writing/manuscriptPositionIndex.js'
import { buildAuthoringReviewRewriteTarget, compareAuthoringReviewRewriteTarget, compareWritingRewriteTarget } from '../services/agents/authoring/authoringReviewRewriteTarget.js'
import { claimWritingGhostCandidate, createWritingGhostCandidate } from '../services/agents/authoring/writingGhostCandidate.js'
import { matchWorldbookEntries } from '../services/worldbook/worldbookContextBuilder.js'
import { buildAuthoringCaretContext } from '../services/authoring/authoringSettingContext.js'
import { buildWritingWorldbookMentions } from '../services/writing/writingWorldbookMentions.js'
import {
  buildAuthoringQuickWordCatalog,
  resolveAuthoringQuickWordPrefix,
  resolveAuthoringQuickWordSuggestions
} from '../services/authoring/authoringQuickWords.js'
import {
  buildAuthoringEntityEntry,
  createAuthoringEntityEntryCommand,
  createAuthoringEntitySelection,
  createAuthoringEntitySelectionReceipt,
  findAuthoringEntitySelectionConflicts
} from '../services/authoring/authoringEntitySelection.js'
import AuthoringTransientNotice from '../components/authoring/AuthoringTransientNotice.vue'
const AuthoringMemoryReview = defineAsyncComponent(() => import('../components/authoring/AuthoringMemoryReview.vue'))
const AuthoringHistoryPanel = defineAsyncComponent(() => import('../components/authoring/AuthoringHistoryPanel.vue'))
import { useAuthoringMemoryReview } from '../composables/useAuthoringMemoryReview.js'
import { useAuthoringAssetInbox } from '../composables/useAuthoringAssetInbox.js'
import {
  loadWritingBooks,
  publishWritingBooks,
  saveWritingBooksDurable,
  createWritingBookRecord
} from '../services/writing/writingBooksRepository.js'
import {
  ASSET_KINDS,
  getAssetKindExplanation,
  getAssetKindLabel,
  getAssetSourceDetail,
  listNarrativeAssets,
  sourceRefsToEvidenceRefs
} from '../services/media/narrativeAssets'
import { canConvertAssetToWorldbookEntry } from '../services/worldbook/worldbookDraftAssets'
import { normalizeChapterOutlineItems } from '../services/writing/chapterOutline'
import { generateAssistantNarrative } from '../services/agents/storyagent/assistantNarrativeGeneration.js'
import { buildDocumentRevision } from '../services/agents/authoring/authoringTextTransaction'
import { applyWritingAgentTransaction } from '../services/agents/writingAgentTransaction'
import {
  createAssetFromSelection,
  parseInsertBackQuery,
  parseSelectionBackJump,
  resolveInsertOffset,
  spliceTextAt
} from '../services/agents/authoring/writingSelectionCapture'
import { STORAGE_KEYS } from '../composables/useStorage'
import { canRunAgentTask } from '../services/agents/agentRuntimePolicy.js'
import {
  deleteWritingAnnotation,
  getWritingAnnotationLabel,
  normalizeWritingAnnotations,
  reconcileWritingAnnotations,
  resolveSelectionActionPosition,
  resolveWritingAnnotation
} from '../services/writing/writingAnnotations.js'
import { createWritingDocument, getChapterMarkdown, getWritingDocumentMarkdown, getWritingMarkdownPosition } from '../services/writing/writingDocumentSchema.js'
import { downloadTextFile } from '../utils/download.js'
import { buildWritingBlockHistoryEntries } from '../../shared/writingBlockHistoryContract.js'
import { fingerprintOutline } from '../services/writing/projectOutlineRepository.js'
import { projectExperienceSession } from '../services/agents/authoring/authoringSessionProjection.js'
import { buildChineseQuoteInsertion } from '../services/writing/writingChineseInput.js'
import {
  blocksPassiveInlineSuggestion
} from '../services/writing/writingInteractionPolicy.js'
import { generateWritingNames } from '../services/writing/writingNameGenerator.js'
import {
  normalizeBookWorldbookBinding,
  resolveBookWorldbookStatus,
  previewWorldbookRebind,
  bindUnboundSceneAnchors,
  detachSceneAnchorsFromWorldbook,
  createBoundWorldbookSync,
  buildChapterBoundaryPayload
} from '../services/agents/authoring/authoringProjectWorldbook.js'
import { normalizeSceneAnchors, sceneTimeLabel } from '../services/agents/authoring/authoringSceneAnchors.js'
import { normalizeAuthoringFailure } from '../services/agents/authoring/authoringExecutionResult.js'
import {
  useTheme, useWritingAgent, useInlineWritingAgentHost, useAuthoringReferenceSource,
  useAuthoringWorkspaceNavigation, useAuthoringPersistence, useEditorHistory,
  useAuthoringHistoryWorkflow, useAuthoringFirstRun, useSettingsPopup,
  useAuthoringReviewWorkflow, useAuthoringSearchWorkflow,
  applyAuthoringSearchEditorTransaction, useAuthoringRewriteWorkflow,
  useAuthoringAnnotationSession, useAuthoringAnnotationSelection, useAuthoringAnnotationLayout,
  useAuthoringBookActivation, useAuthoringEntryEdits, useChapterCore,
  useAuthoringKnowledgeAssistant, createAuthoringStoryAgent, useAuthoringIllustrator,
  useBodyScrollLock, useWritingDocument
} from '../composables/useAuthoringWorkspaceOwners.js'
const router = useRouter()
const route = useRoute()
const { isDark, toggleTheme } = useTheme()
const {
  clear: clearWritingDocument,
  document: writingDocument,
  getBlockAtPosition: getWritingBlockAtPosition,
  loadChapterDocument,
  readChapterSource,
  syncFromMarkdown,
  persistChapterDocument
} = useWritingDocument()
const worldStore = useWorldStore()
const gameStore = useGameStore()
// 工作台标签会话：页面只回报上下文（章、dirty、恢复锚点），不拥有标签状态。
const workspaceTabsStore = useWorkspaceTabsStore()
let workspaceNavigationController = null
function openProjectSettingsSurface(...args) {
  return workspaceNavigationController?.openProjectSettingsSurface(...args) || false
}
const copilotCursorPos = ref(0)
const books = ref([])
const selectedBookId = ref('')
const chapters = ref([])
const selectedChapterId = ref(null)
const currentChapterTitle = ref('')
const chapterTitleInput = ref(null)
// 绑定保存在 book.worldbookId；生成链只读 boundWorldbook，绝不回退到全局 active 世界书。
// 绑定世界书：时序安全同步（复验修复 2）——切书瞬间清空旧绑定，
// 加载窗口（syncing）内暂停下一拍提交，慢返回不覆盖更新的选择。
const {
  boundWorldbook,
  syncing: boundWorldbookSyncing,
  sync: syncBookWorldbook,
  ready: boundWorldbookSyncReady
} = createBoundWorldbookSync({
  loadWorldbookForProject: (id) => worldStore.loadWorldbookForProject(id)
})
const newBookWorldbookId = ref('')
// L5 跨页资料同步：同浏览器其他标签/设定页修改绑定世界书后，保守刷新。
// 只比较 revision，内容未变不动；变化时用当前 book.worldbookId 重新加载（自带令牌）。
async function refreshBoundWorldbookIfChanged({ notify = false } = {}) {
  const worldbookId = normalizeBookWorldbookBinding(currentBook.value)
  if (!worldbookId || boundWorldbookSyncing.value) return false
  const snapshot = readWorldbookSnapshot(worldbookId)
  if (!snapshot) return false
  const current = boundWorldbook.value
  if (current && String(current.id || '') === String(snapshot.id || '')
    && String(current.updatedAt || '') === String(snapshot.updatedAt || '')) return false
  const loaded = await syncBookWorldbook(currentBook.value, selectedBookId.value)
  if (loaded && notify) authoringTask.notify(tr('设定资料已更新：当前场与后续推演将使用新资料'))
  return Boolean(loaded)
}
function handleExternalWorldbookStorageChange(event) {
  const key = String(event?.key || '')
  if (key.startsWith('worldbook_') || key === 'writing_books') {
    refreshBoundWorldbookIfChanged({ notify: true })
  }
}
function handleAuthoringVisibilityRefresh() {
  if (document.visibilityState === 'visible') refreshBoundWorldbookIfChanged({ notify: true })
}
onMounted(() => {
  window.addEventListener('storage', handleExternalWorldbookStorageChange)
  document.addEventListener('visibilitychange', handleAuthoringVisibilityRefresh)
})
onBeforeUnmount(() => {
  window.removeEventListener('storage', handleExternalWorldbookStorageChange)
  document.removeEventListener('visibilitychange', handleAuthoringVisibilityRefresh)
})
const sceneAnchors = ref([])
const lastSceneAnchorUndoReceipt = shallowRef(null)
const currentBook = computed(() => books.value.find((item) => item.id === selectedBookId.value) || null)
const chapterCore = useChapterCore({ books, chapters, saveBooks: options => saveBooks(options) })
const editorContent = ref('')
const showNewBookModal = ref(false)
const showManuscriptImport = ref(false)
// 'book'：新建一本书；'chapters'：把选中的作品/文件导进当前作品当章节。
const manuscriptImportTarget = ref('book')
const manuscriptImportReturnFocus = shallowRef(null)
const newBookTitle = ref('')
const newBookLanguage = ref('')
const newBookDesc = ref('')
const newBookInput = ref(null)
const editorRef = ref(null)
const notebookEditorRef = ref(null)

// 排版面板“整理段落”：作者显式触发，单次可撤销事务；不自动改写任何章节。
function normalizeCurrentParagraphs() {
  const result = notebookEditorRef.value?.normalizeParagraphs?.({ title: currentChapterTitle.value })
  if (!result?.ok) { authoringTask.notify(tr('当前文稿暂不能整理段落')); return }
  if (!result.changed) { authoringTask.notify(tr('段落已经是整理好的格式')); return }
  const parts = []
  if (result.splitParagraphs) parts.push(tr('拆分 {count} 处多行段落', { count: result.splitParagraphs }))
  if (result.strippedIndents) parts.push(tr('去掉 {count} 处行首缩进', { count: result.strippedIndents }))
  if (result.removedTitle) parts.push(tr('移除重复标题'))
  authoringTask.notify(tr('已整理段落：{detail}；可撤销', { detail: parts.join('、') }))
}
const blockComposerRef = ref(null)
const writingMainRef = ref(null)
const writingInspectorRef = ref(null)
const notebookSelection = ref(null)
let notebookSelectionScrollTop = 0
const inspectorWorldbookEntryId = ref('')
const authoringPosition = computed(() => buildAuthoringCaretContext(
  writingDocument.value, notebookSelection.value, { sceneAnchors: wt3ActiveDoc.value ? [] : sceneAnchors.value }
))
const writingWorldbookMentions = computed(() => buildWritingWorldbookMentions(writingDocument.value, boundWorldbook.value))
const editorMode = ref('wysiwyg')
const markdownContent = ref('')

const explorations = useAuthoringExplorationDocs({
  books, chapters, selectedBookId, selectedChapterId, writingDocument, markdownContent, editorContent,
  loadChapterDocument, readChapterSource, syncMarkdownToEditor, resetAnnotationWorkspaceScope,
  notify: message => authoringTask.notify(message),
  dismissAuxiliary: () => authoringTask.dismissAuxiliary(),
  hasPendingAdoption: () => Boolean(pendingGhostAdoption.value),
  prepareSwitch(leaving) {
    if (blockPreview.value) {
      authoringTask.notify(tr('推演草稿尚未处理，请先采用或丢弃'))
      return false
    }
    writingAgentHost.cancelForScopeChange()
    if (blockComposer.open) {
      if (leaving) abandonBlockComposer({ restoreSelection: false })
      else closeBlockComposer()
    }
    return true
  },
  saveCurrentChapter,
  buildCurrentChapterObserverBoundary: () => buildCurrentChapterObserverBoundary(),
  dispatchChapterBoundary: boundary => dispatchChapterBoundary(boundary),
  readRecovery: key => authoringHistory.readRecovery(key),
  beforeSave: () => clearPendingDocumentSaveTimers(),
  afterSave(key, saved) {
    saveStatus.value = saved ? 'saved' : 'error'
    if (!saved) return
    cancelRecoveryDraftSchedule()
    authoringHistory.clearRecovery(key)
    workspaceTabsStore.updateContextByKey(`project:${selectedBookId.value}:authoring`, { dirty: false })
  },
  removeReference(docId) {
    const reference = reconciledAuthoringRunReferences.value
      .find(item => item.sourceKind === 'exploration-doc' && item.sourceId === docId)
    if (reference) removeAuthoringRunReference(reference.id)
  }
})
const {
  wt3ExplorationDocs, wt3OutlineNodes, wt3LegacyNoteCount, wt3ActiveDocId, wt3ActiveDoc,
  wt3OutlineEdges, wt3OutlineConflicts, wt3OutlineFilter, wt3Annotations, wt3IdeaShelfDocs,
  wt3RefreshDocs, wt3PersistActiveDoc, wt3PersistBeforeLeaving, openExplorationDoc,
  closeExplorationDoc, wt3QuickCapture, wt3RenameDoc, cancelExplorationTitleEdit,
  wt3MigrateLegacyNotes, wt3DeleteDoc, wt3SetDocStatus, wt3LinkDocToCurrentChapter,
  notesExtractionSource, openNotesExtraction, saveExplorationContent
} = explorations

const notebookHistoryEpoch = ref(0)
// ProseMirror history 必须以书 + 文档作用域为硬边界。切章或在正文/构思间切换时
// 重建 Notebook；否则旧章 undo step 会被映射到新文档并造成跨章串写。
const notebookDocumentKey = computed(() => `${selectedBookId.value || 'none'}:${wt3ActiveDocId.value ? `exploration:${wt3ActiveDocId.value}` : `chapter:${selectedChapterId.value || 'none'}`}:${notebookHistoryEpoch.value}`)
function fenceNotebookHistory() {
  notebookHistoryEpoch.value += 1
}
const activeEditorAnnotations = computed(() => (wt3ActiveDoc.value ? wt3Annotations.value : chapterAnnotations.value))
function activeAnnotationScopeKey() {
  const exploration = wt3ActiveDoc.value
  return exploration
    ? explorationKey(exploration.bookId || selectedBookId.value, exploration.id)
    : selectedChapterId.value
}
function reconcileActiveEditorAnnotations(document, previousDocument = null, transition = null) {
  const reconciled = reconcileWritingAnnotations(
    activeEditorAnnotations.value,
    document,
    activeAnnotationScopeKey(),
    previousDocument,
    transition
  )
  if (wt3ActiveDoc.value) wt3Annotations.value = reconciled
  else chapterAnnotations.value = reconciled
}
const chapterRowLabel = (index, title) => writingChapterRowLabel(index, title, uiLocale.value)
const chapterRowParts = (index, title) => writingChapterRowParts(index, title, uiLocale.value)
const editableChapterTitle = computed({
  get() {
    if (currentChapterTitle.value) return currentChapterTitle.value
    const index = chapters.value.findIndex(chapter => String(chapter.id) === String(selectedChapterId.value))
    return index < 0 ? '' : uiLocale.value === 'en' ? `Chapter ${index + 1}` : `第${chineseChapterNumber(index + 1)}章`
  },
  set(value) { currentChapterTitle.value = value }
})
const notebookEditorActive = computed(() => editorMode.value === 'wysiwyg')
// Scene projection is watched during setup, so this dependency must exist
// before the projection computed is declared below.
const activeWritingUnitId = computed(() => authoringPosition.value.unitId || null)
const notebookEditorStyle = computed(() => ({
  '--notebook-font-family': editorFont.value,
  // 引号/标点用的中文字体：去掉等宽西文字体，保证全角标点宽度。
  '--notebook-font-size': editorFontSize.value,
  '--notebook-line-height': String(writingTypography.lineHeight),
  '--notebook-font-weight': '400',
  '--notebook-font-style': 'normal',
  '--notebook-text-decoration': 'none',
  '--notebook-first-line-indent': writingTypography.firstLineIndent ? '2em' : '0',
  '--notebook-paragraph-gap': String(writingTypography.paragraphGap) + 'em'
}))
const selectedText = ref('')
const notebookCommandMenuOpen = ref(false)
const writingCompositionActive = ref(false)
const chapterAnnotations = ref([])
const authoringHistory = useAuthoringHistoryWorkflow({
  bookId: () => selectedBookId.value,
  chapterId: () => selectedChapterId.value,
  chapterTitle: () => currentChapterTitle.value,
  document: () => writingDocument.value,
  markdown: () => markdownContent.value,
  annotations: () => chapterAnnotations.value,
  persistCurrent: () => saveCurrentChapter({ automaticHistory: false }),
  historyVisible: () => activeInspectorTool.value === 'history',
  rejectMutation: () => rejectLockedNotebookMutation(),
  dualSource: () => dualPaneRef.value?.getActiveSource?.(),
  prepareDualClose: () => dualPaneRef.value?.prepareClose?.(),
  confirmRestore: () => typeof window === 'undefined' || window.confirm(tr('当前章节在此快照之后已有修改。恢复会先保存一个“恢复前”检查点，继续吗？')),
  findChapter: (chapterId) => chapters.value.find((item) => item.id === chapterId),
  persistChapters: () => saveChapters(),
  persistKernelSnapshot: payload => saveDualChapter({ ...payload, automaticHistory: false }),
  selectChapter: (chapterId) => selectChapter(chapterId, { reload: true }),
  reloadDual: (payload) => dualPaneRef.value?.reloadSearchSource?.(payload),
  markSaved: () => { saveStatus.value = 'saved' },
  unitByNode: (nodeId) => getWritingUnitByNodeId(nodeId),
  editorActive: () => notebookEditorActive.value,
  editor: () => notebookEditorRef.value,
  confirmDelete: (snapshot) => typeof window === 'undefined' || window.confirm(tr('删除「{value0}」？正文不会改变。', { value0: snapshot.label }))
})
const {
  snapshots: writingSnapshots,
  blockHistory: writingBlockHistory,
  recoveryDraft: writingRecoveryDraft,
  status: snapshotStatus,
  recordAutomatic: recordAutomaticHistoryAfterPersist,
  load: loadChapterSnapshots,
  formatTime: formatWritingSnapshotTime,
} = authoringHistory
const {
  getAnnotationSelectionContext,
  buildFullNodeAnnotationContext,
  getCurrentWritingNodeDescriptors
} = useAuthoringAnnotationSelection({
  hasDocument: () => Boolean(selectedChapterId.value),
  isNotebookActive: () => notebookEditorActive.value,
  getNotebookSelection: () => notebookSelection.value,
  getWritingNodeById: (nodeId) => getWritingNodeById(nodeId),
  getWritingUnitByNodeId: (nodeId) => getWritingUnitByNodeId(nodeId),
  findNotebookNodeRange: (nodeId) => notebookEditorRef.value?.findNodeRange?.(nodeId),
  getWritingDocument: () => writingDocument.value,
  getLiveSelection: () => readLiveWritingSelectionSnapshot(),
  getWritingBlockAtPosition: (position, markdown) => getWritingBlockAtPosition(position, markdown),
  getMarkdown: () => markdownContent.value
})
const {
  activeAnnotationId,
  editingAnnotationId,
  annotationEditDraft,
  annotationDraft,
  annotationComposerOpen,
  annotationComposerContext,
  marginAnnotations,
  openAnnotationCount,
  annotationDraftAnchor,
  canCreateAnnotation,
  getAnnotationSupplements,
  addAnnotation,
  closeAnnotationComposer,
  createAnnotationFromSelection,
  startAnnotationEdit,
  cancelAnnotationEdit,
  saveAnnotationEdit,
  deleteAnnotation,
  resetAnnotationSession
} = useAuthoringAnnotationSession({
  getAnnotations: () => activeEditorAnnotations.value,
  setAnnotations: (annotations) => {
    if (wt3ActiveDoc.value) wt3Annotations.value = annotations
    else chapterAnnotations.value = annotations
  },
  getSelectionContext: () => getAnnotationSelectionContext(),
  getScopeId: () => activeAnnotationScopeKey(),
  canCreateTarget: () => Boolean(
    selectedChapterId.value && selectedText.value.trim() && activeWritingBlock.value?.nodeId
  ),
  captureScroll: () => captureWritingScrollState(),
  restoreScroll: (snapshot) => restoreWritingScrollState(snapshot),
  openCommentsInspector: () => {
    openInspectorTool('annotations', { baseView: 'comments' })
  },
  setStatus: (message) => { quickNoteStatus.value = message },
  onChanged: () => onContentChange(),
  onBeforeDelete: (annotation) => {
    if (rewriteTarget.value?.annotationId === annotation.id) closeAnnotationRewrite()
  },
  clearDraftNoteRef: () => setAnnotationNoteRef(null, 'annotation-draft'),
  scheduleLayout: () => scheduleAnnotationLayout(),
  focusEditor: () => notebookEditorRef.value?.focus?.(),
  focusEditField: () => document.querySelector('.writing-annotation__edit')?.focus()
})
const {
  rewriteInstruction,
  rewriteTarget,
  rewriteCandidates,
  selectedRewriteCandidateId,
  rewriteLockedSegments,
  selectedRewriteCandidate,
  rewriteLoading,
  rewriteError,
  resetRewriteState,
  markRewriteCandidatesStale,
  generateRewriteCandidates,
  cancelRewriteGeneration,
  retryRewriteCandidates,
  applyRewriteCandidate,
  dismissRewriteCandidate
} = useAuthoringRewriteWorkflow({
  getManuscriptLanguage: () => currentBook.value?.manuscriptLanguage || '',
  getCurrentTarget: () => getCurrentRewriteTarget(),
  getCurrentComparison: (target) => target?.pane === 'dual' ? getDualRewriteComparison(target) : getCurrentRewriteComparison(target),
  getChapterId: (target) => target?.chapterId || target?.documentId || selectedChapterId.value,
  getEditorMode: () => editorMode.value,
  buildTaskContext: (options, target) => target?.pane === 'dual'
    ? { writingTask: { ...options }, selection: { text: target.text }, paragraph: { text: target.text }, contextWindow: target.text }
    : buildWritingTaskContext(options),
  commitCandidate: (candidate, target) => target?.pane === 'dual'
    ? commitDualRewriteCandidate(candidate, target)
    : commitRewriteCandidate(candidate, target),
  onCandidateApplied: ({ target }) => {
    if (!target?.annotationId) return
    if (wt3ActiveDoc.value) {
      wt3Annotations.value = deleteWritingAnnotation(wt3Annotations.value, target.annotationId)
    } else {
      chapterAnnotations.value = deleteWritingAnnotation(chapterAnnotations.value, target.annotationId)
    }
    activeAnnotationId.value = null
    onContentChange()
  },
  onAfterApplied: () => {
    scheduleAnnotationLayout()
    notebookEditorRef.value?.focus?.()
    syncCursorAndSelection()
  }
})
function resetAnnotationWorkspaceScope() {
  resetAnnotationSession()
  resetRewriteState()
  scheduleAnnotationLayout()
}
const sceneDetailNotice = ref('')
const reviewRewriteSavePending = ref(false)
const rehearsalComposerHostRef = ref(null)
const sceneInspectorMode = ref('current')

const panes = useAuthoringDualPane({
  chapters, selectedChapterId, sceneDetailNotice, writingDocument,
  discardSceneCurationDraft: () => discardSceneCurationDraft(),
  selectedBookId, wt3ActiveDoc, currentDocumentRevision, notebookEditorRef,
  currentChapterTitle, boundWorldbook, notebookSelection, markdownContent, activeWritingUnitId,
  cloneAuthoringRunValue, currentBook, getWritingSelectionSnapshot, writingCompositionActive,
  selectChapter, notebookEditorActive, wt3ActiveDocId, saveChapters, writingUiScale,
  wt3ExplorationDocs, wt3OutlineNodes, router, openProjectSettingsSurface, deleteChapter,
  editorContent, recordAutomaticHistoryAfterPersist, chapterCore,
  getIllustratorBrief: () => illustratorBrief.value,
  getSceneProjection: () => sceneProjection.value,
  refreshChapterForSelection: (bookId, chapterId) => refreshChapterForSelection(bookId, chapterId),
  notify: message => authoringTask.notify(message),
  saveExplorationContent
})
const {
  dualPaneRef, dualNotebookSelection, dualCompositionActive, inspectorOutlineNodeId,
  knowledgeAssistantInvocation, activeInspectorLabel, activeInspectorTool, activeWritingPane,
  clearInspectorReturnSurface, closeWritingInspector, freezeWritingSurfaceBeforeToolSelect,
  inspectorDetailState, inspectorDualColumn, inspectorOpen, inspectorPinned,
  inspectorTab, openInspectorTool, selectInspectorTool,
  captureCurrentWritingSurface, captureMainDocumentSource, captureActiveDocumentSource,
  captureActiveReviewSource, captureMainKnowledgeAssistantInvocation,
  captureCurrentIllustratorSource, captureLiveIllustratorSource, restoreMainWritingSurface,
  waitForWritingPaint, restoreMainWritingSurfaceWhenReady, dualSurfaceTargetMatches,
  activateMainPane, activateDualPane, handleDualCommandAvailability, handleDualSourceChange,
  swapDualChapter, emptyNotebookCommandAvailability, activeNotebookCommandAvailability,
  dragIndex, dropTargetIndex, chapterShelfQuery, visibleChapterEntries,
  onChapterDragStart, onChapterDragOver, onChapterDragLeave, onChapterDrop, onChapterDragEnd,
  dualQuickWordDocument, shelfContextMenu, openShelfContextMenu, closeShelfContextMenu,
  shelfMenuAction, openChapterInDual, openExplorationInDual, openOutlineInDual,
  openOutlineFromDual, openWorldbookFromDual, renameChapterFromShelf, deleteChapterFromShelf,
  readDualProjectChapter, saveDualChapter, captureWritingScrollState,
  restoreWritingScrollState, refreshNotebookCommandAvailability, dualTarget,
  saveDualExploration
} = panes

const inspectorCharacterEntryId = ref('')
const assistantRailRef = shallowRef(null)
const {
  annotationLaneRef,
  annotationLaneStyle,
  setAnnotationNoteRef,
  getAnnotationNoteStyle,
  refreshAnnotationLayout,
  scheduleAnnotationLayout,
  captureAnnotationLaneScroll,
  restoreAnnotationLaneScroll
} = useAuthoringAnnotationLayout({
  annotations: marginAnnotations,
  draftAnchor: annotationDraftAnchor,
  activeAnnotationId,
  inspectorOpen,
  inspectorTab,
  getDocumentRevision: () => writingDocument.value?.revision,
  getEditorRoot: () => notebookEditorRef.value?.getRootElement?.(),
  getWritingMain: () => writingMainRef.value,
  getAnchorMetrics: (annotation) => notebookEditorRef.value?.getAnnotationAnchorMetrics?.(annotation)
})
const illustratorTriggerRef = ref(null)
const illustratorController = useAuthoringIllustrator({
  isCompositionEvent: isWritingCompositionKey,
  compositionActive: () => writingCompositionActive.value || dualCompositionActive.value,
  draftBlocksOpen: () => blockComposer.open || blockPreview.value || pendingGhostAdoption.value,
  mobileToolsActive: () => chapterShelfSheetMode.value,
  notify: (message) => authoringTask.notify(message),
  captureSource: () => captureCurrentIllustratorSource(),
  captureLiveSource: () => captureLiveIllustratorSource(),
  captureSurface: () => captureCurrentWritingSurface(),
  prepareOpen: () => {
    showFontPanel.value = false
    showQuickWords.value = false
    showNameGen.value = false
    closeSearchPanel({ restore: false })
    closeReviewPanel({ restore: false })
    notebookCommandMenuOpen.value = false
    selectionActionsVisible.value = false
    contextMenu.value.show = false
  },
  closeMobileTools: () => { moreMenuOpen.value = false },
  projectId: () => selectedBookId.value,
  insertMediaReference: (payload, pane) => pane === 'dual'
    ? dualPaneRef.value?.insertMediaReference?.(payload)
    : notebookEditorRef.value?.insertMediaReference?.(payload),
  restoreSurface: async (surface) => {
    if (surface?.pane === 'dual' && dualSurfaceTargetMatches(surface)) {
      activeWritingPane.value = 'dual'
      if (await dualPaneRef.value?.restoreSurfaceState?.(surface)) return true
    }
    return surface?.pane === 'main' && restoreMainWritingSurface(surface)
  },
  focusFallback: () => (chapterShelfSheetMode.value ? moreToolsTriggerRef.value : illustratorTriggerRef.value)?.focus?.()
})
const {
  open: illustratorOpen,
  brief: illustratorBrief,
  selectedSceneSourceIds: illustratorSceneSourceIds,
  referenceCandidates: illustratorReferenceCandidates,
  notice: illustratorNotice,
  generationBrief: illustratorGenerationBrief,
  freshness: illustratorFreshness,
  minimized: illustratorMinimized,
  blocking: illustratorBlocking,
  freezeSource: freezeIllustratorSource,
  freezeMobileSource: freezeMobileToolSource,
  openIllustrator,
  openForCharacter: openIllustratorForCharacter,
  openFromMobileTools: openIllustratorFromMobileTools,
  releaseMobileSource: releaseIllustratorMobileSource,
  reconcileSource: reconcileIllustratorSource,
  closeAndRestore: closeIllustrator,
  saveMaterial: handleIllustratorSaveMaterial,
  insertImage: handleIllustratorInsertImage,
  generationStart: handleIllustratorGenerationStart,
  generationComplete: handleIllustratorGenerationComplete,
  generationError: handleIllustratorGenerationError,
  generationCancel: handleIllustratorGenerationCancel
} = illustratorController
async function refreshBoundWorldbookAfterCharacterChange() {
  if (!currentBook.value?.id) return null
  return syncBookWorldbook(currentBook.value, selectedBookId.value)
}
async function ensureBookWorldbookForAuthoring() {
  if (boundWorldbook.value?.id) return boundWorldbook.value
  const book = currentBook.value
  if (!book?.id) return null
  const created = await worldStore.createWorldbook({
    name: `${String(book.title || (book.manuscriptLanguage === 'en' ? 'Untitled manuscript' : '未命名书稿')).trim()} · ${book.manuscriptLanguage === 'en' ? 'Story Bible' : '资料库'}`,
    description: book.manuscriptLanguage === 'en' ? 'Characters and worldbuilding for this manuscript' : '随书稿建立的人物与设定资料库'
  })
  const binding = await bindSelectedBookWorldbook(created.id)
  if (!binding.ok) throw new Error(tr('资料库已建立，但未能关联到当前书稿'))
  return binding.worldbook || created
}
async function createAuthoringCharacter(payload) {
  try {
    const worldbook = await ensureBookWorldbookForAuthoring()
    if (!worldbook?.id) throw new Error(tr('请先打开一本书稿'))
    const entry = await worldStore.addEntry(worldbook.id, payload)
    await refreshBoundWorldbookAfterCharacterChange()
    inspectorCharacterEntryId.value = String(entry?.id || '')
    authoringTask.notify(tr('已新建角色「{value0}」', { value0: payload.name }))
  } catch (error) {
    authoringTask.notify(error?.message || tr('角色创建失败'))
  }
}
const {
  updateAuthoringCharacter, updateAuthoringSetting, removeAuthoringCharacter, removeAuthoringSetting
} = useAuthoringEntryEdits({
  worldStore, boundWorldbook, notify: message => authoringTask.notify(message)
})
async function selectNewSetting(entryId) {
  await refreshBoundWorldbookAfterCharacterChange()
  inspectorWorldbookEntryId.value = entryId
}
async function createAuthoringSetting(payload) {
  try {
    const worldbook = await ensureBookWorldbookForAuthoring()
    if (!worldbook?.id) throw new Error(tr('请先打开一本书稿'))
    const entry = await worldStore.addEntry(worldbook.id, payload)
    await selectNewSetting(entry.id)
    authoringTask.notify(tr('已新建设定「{value0}」', { value0: payload.name }))
  } catch (error) {
    authoringTask.notify(error?.message || tr('设定创建失败'))
  }
}
const editorHistory = useEditorHistory()
const contextMenuRef = ref(null)
const contextMenu = ref({
  show: false,
  x: 0,
  y: 0,
  maxHeight: 480,
  selectionBookmark: null,
  selectedText: '',
  documentRevision: '',
  availability: { ...emptyNotebookCommandAvailability }
})
const writingTypography = useWritingTypographyStore()
writingTypography.init()
const editorFont = computed(() => writingTypography.fontFamily)
const editorFontSize = computed(() => `${writingTypography.fontSize}px`)
const writingFontOptions = WRITING_FONT_OPTIONS
const searchWorkflow = createAuthoringSearchWorkflow()
const {
  open: searchPanelOpen,
  query: searchQuery,
  scope: searchScope,
  findings: searchFindings,
  total: searchTotal,
  truncated: searchTruncated,
  busy: searchBusy,
  error: searchError,
  notice: searchNotice,
  replacement: searchReplacement,
  replacePreview: searchReplacePreview,
  replaceBusy: searchReplaceBusy,
  activeFindingId: activeSearchFindingId,
  currentChapterLabel: searchCurrentChapterLabel,
  canReturn: searchCanReturn,
  freezeSource: freezeSearchSource,
  buildIndex: buildCurrentAuthoringSearchIndex,
  show: openSearchPanel,
  close: closeSearchPanel,
  run: runProjectSearch,
  updateQuery: updateSearchQuery,
  updateScope: updateSearchScope,
  updateReplacement: updateSearchReplacement,
  openFinding: openSearchFinding,
  returnToOrigin: returnFromSearch,
  replaceOne: replaceOneSearchFinding,
  replaceAll: replaceAllSearchFindings,
  previewReplaceAll: previewSearchReplaceAll,
  confirmReplaceAll: confirmSearchReplaceAll,
  cancelReplacePreview: cancelSearchReplacePreview
} = searchWorkflow
const showNameGen = ref(false)
const showQuickWords = ref(false)
const quickWordEnabledIds = ref([])
// 仅保存于当前页面会话；切回同一本书时保留最近顺序，不污染世界书或 localStorage。
const quickWordRecentIdsByBook = reactive(new Map())
const activeQuickWordSelection = computed(() => (
  activeWritingPane.value === 'dual' ? dualNotebookSelection.value : notebookSelection.value
))
const activeQuickWordDocument = computed(() => (
  activeWritingPane.value === 'dual' ? dualQuickWordDocument.value : writingDocument.value
))
const quickWordCatalog = computed(() => buildAuthoringQuickWordCatalog({
  worldbook: boundWorldbook.value,
  document: activeQuickWordDocument.value
}))
const activeQuickWordRecentIds = computed(() => (
  quickWordRecentIdsByBook.get(String(selectedBookId.value || '')) || []
))
const quickWordPrefix = computed(() => {
  if (writingCompositionActive.value || dualCompositionActive.value || !activeNotebookCommandAvailability.value.editable) return ''
  return resolveAuthoringQuickWordPrefix(activeQuickWordSelection.value, quickWordCatalog.value, quickWordEnabledIds.value)
})
const quickWordSuggestions = computed(() => resolveAuthoringQuickWordSuggestions({
  catalog: quickWordCatalog.value,
  enabledIds: quickWordEnabledIds.value,
  recentIds: activeQuickWordRecentIds.value,
  prefix: quickWordPrefix.value
}))
const nameStyle = ref('chinese')
const nameCategory = ref('person')
const nameLength = ref('three')
const nameGender = ref('neutral')
const fixedSurname = ref('')
const generatedNames = ref([])
const activeNameEntityMenu = ref('')
const pendingNameEntityCommand = shallowRef(null)
const nameEntityConflicts = ref([])
const nameEntityNotice = ref('')
const nameEntityNoticeKind = ref('')
const nameEntityBusy = ref(false)
const lastNameEntityReceipt = shallowRef(null)
const nameCategoryOptions = [{ value: 'person', label: '人物' }, { value: 'place', label: '地点' }, { value: 'organization', label: '组织' }, { value: 'ability', label: '功法/能力' }, { value: 'item', label: '道具' }]
const activeNameCategoryLabel = computed(() => nameCategoryOptions.find((item) => item.value === nameCategory.value)?.label || '人物')
const nameLanguageOptions = [{ value: 'chinese', label: '中文' }, { value: 'western', label: '西式' }, { value: 'japanese', label: '日式' }]
const nameLengthOptions = [{ value: 'two', label: '二字' }, { value: 'three', label: '三字' }, { value: 'multi', label: '多字' }]
const nameGenderOptions = [{ value: 'male', label: '男名' }, { value: 'female', label: '女名' }, { value: 'neutral', label: '中性' }]
const showFontPanel = ref(false)
// 应用级 zoom（设置页 UI 缩放）会让 CSS px ≠ 视觉 px：getBoundingClientRect
// 是视觉像素，而 fixed 定位的 top/left 按 zoom 后的 CSS 像素解析。
// 所有弹层定位统一先算视觉坐标、再除以缩放，否则会展开错位。
function writingUiScale() {
  const body = document.body
  const cssZoom = Number.parseFloat(window.getComputedStyle(body).zoom) || 1
  const transformedScale = body?.offsetWidth > 0
    ? body.getBoundingClientRect().width / body.offsetWidth
    : 1
  return Math.max(0.1, cssZoom !== 1 ? cssZoom : (transformedScale || 1))
}
const fontPanelStyle = ref({})
function toggleFontPanel(event) {
  showQuickWords.value = false
  showNameGen.value = false
  showFontPanel.value = !showFontPanel.value
  if (!showFontPanel.value) return
  const anchor = event?.currentTarget?.getBoundingClientRect?.()
  if (!anchor) return
  nextTick(() => {
    const scale = writingUiScale()
    const width = 330
    const leftVisual = Math.max(8, Math.min(anchor.left, window.innerWidth - width * scale - 8))
    fontPanelStyle.value = { position: 'fixed', top: `${Math.round((anchor.bottom + 4) / scale)}px`, left: `${Math.round(leftVisual / scale)}px`, width: `${width}px` }
  })
}
const moreMenuOpen = ref(false)
const moreMenuStyle = ref({})
function toggleMoreMenu(event) {
  moreMenuOpen.value = !moreMenuOpen.value
  if (!moreMenuOpen.value) return
  const anchor = event?.currentTarget?.getBoundingClientRect?.()
  if (!anchor) return
  const scale = writingUiScale()
  // 右缘对齐触发按钮；菜单宽度 164 CSS px。
  const rightVisual = Math.max(8, Math.min(window.innerWidth - anchor.right, window.innerWidth - 164 * scale - 8))
  moreMenuStyle.value = {
    position: 'fixed',
    top: `${Math.round((anchor.bottom + 6) / scale)}px`,
    right: `${Math.round(rightVisual / scale)}px`
  }
}
function closeMoreMenu({ restorePrepared = true } = {}) {
  const prepared = releaseIllustratorMobileSource()
  moreMenuOpen.value = false
  if (restorePrepared && prepared?.surface) {
    nextTick(async () => {
      if (prepared.surface.pane === 'dual' && dualSurfaceTargetMatches(prepared.surface)) {
        activeWritingPane.value = 'dual'
        if (await dualPaneRef.value?.restoreSurfaceState?.(prepared.surface)) return
      }
      if (prepared.surface.pane === 'main') restoreMainWritingSurface(prepared.surface)
    })
  }
}
function moreAction(action) {
  closeMoreMenu({ restorePrepared: false })
  action?.()
}
function toggleInlineSuggestion() {
  if (!setWritingAgentEnabled(!inlineSuggestionEnabled.value)) authoringTask.notify(tr('自动联想偏好未能保存到本机'))
}
const hasSelection = ref(false)
const selectionToolbarStyle = ref({ top: '100px', left: '100px' })
const selectionActionsVisible = ref(false)
const pendingBackJump = ref(null)
const pendingInsertBack = ref(null)
const canCaptureSelection = computed(() => Boolean(
  selectedChapterId.value
  && selectedText.value
  && String(selectedText.value).trim()
))
const quickNoteStatus = ref('')
const assetInboxOpen = ref(false)
const assetInboxActiveId = ref('')
const inboxAssets = ref([])
const assetInboxScope = ref('all')
const assetInboxKind = ref('')
const selectedInboxAssetIds = ref([])
const assetKindOptions = ASSET_KINDS
const assetActionHelpEntries = [
  { key: 'insert', label: '插入正文', description: '把素材内容追加到当前章节末尾。' },
  { key: 'reference', label: '续写参考', description: '将素材设为续写上下文，辅助内联建议。' },
  { key: 'outline', label: '加入纲要', description: '把素材转为章节纲要条目，参与分镜和续写。' },
  { key: 'material', label: '转成素材', description: '把收件箱素材同步到素材库便于后续复用。' },
  { key: 'worldbook', label: '入世界书', description: '将世界书草稿写入当前世界书条目。' },
  { key: 'archive', label: '归档', description: '将素材移出收件箱并保留记录。' },
  { key: 'reject', label: '拒绝', description: '将素材标记为拒绝，不再参与当前流程。' }
]
const assetActionHelpMap = Object.fromEntries(assetActionHelpEntries.map((item) => [item.key, item.description]))
// 显式续写参考:身份冻结/作用域绑定/请求前可用性收口在 referenceSource(A6)。
const referenceSource = useAuthoringReferenceSource()
// 所有进入模型上下文(context/manifest/知识 references)的路径必须经此读取:
// 作用域不匹配即 fail-closed 返回 null。UI 展示可读 referenceSource.reference。
function readCurrentCopilotReference() {
  return referenceSource.readForScope(activeDocumentSaveScopeKey())
}
function writeCurrentWritingRecoveryDraft() {
  // Persistence owns the recovery timer/write path; history only reads and adopts it.
  if (wt3ActiveDoc.value) {
    if (!writingDocument.value) return null
    const key = explorationKey(selectedBookId.value, wt3ActiveDoc.value.id)
    return authoringHistory.writeRecovery({
      chapterId: key, chapterTitle: wt3ActiveDoc.value.title, label: '未保存草稿', reason: 'crash-recovery',
      document: writingDocument.value, markdown: markdownContent.value, annotations: wt3Annotations.value
    })
  }
  if (!selectedChapterId.value || !writingDocument.value) return null
  return authoringHistory.writeRecovery({
    chapterId: selectedChapterId.value, chapterTitle: currentChapterTitle.value, label: '未保存草稿', reason: 'crash-recovery',
    document: writingDocument.value, markdown: markdownContent.value, annotations: chapterAnnotations.value
  })
}
const selectedBookWorldbookId = computed(() => normalizeBookWorldbookBinding(currentBook.value))
const chapterOutlineItems = ref([])

const bookWorldbookStatus = computed(() => resolveBookWorldbookStatus({
  book: currentBook.value,
  worldbooks: worldStore.worldbooksIndex
}))
const isEmptyChapter = computed(() => !String(markdownContent.value || '').trim())
const chapterShelfRef = ref(null)
const scenes = useAuthoringObserverAndScene({
  panes, explorations, router, writingDocument, gameStore, openProjectSettingsSurface,
  selectedBookId, chapters, selectedChapterId, boundWorldbook, sceneAnchors,
  lastSceneAnchorUndoReceipt, notebookEditorRef, writingMainRef, writingInspectorRef,
  notebookSelection, inspectorWorldbookEntryId, authoringPosition, activeWritingUnitId,
  sceneDetailNotice, captureAnnotationLaneScroll, restoreAnnotationLaneScroll,
  selectedBookWorldbookId, chapterOutlineItems, currentChapterDocumentText,
  currentDocumentRevision, bookWorldbookStatus, isEmptyChapter, chapterShelfRef,
  readLiveWritingSelectionSnapshot, saveCurrentChapter, openWorldbookMentionDetail,
  getIntervention: () => intervention,
  openMemoryReview: () => { memoryReviewOpen.value = true },
  openWorkspaceRoute: route => workspaceNavigationController.openWorkspaceRoute(route),
  cancelCopilot: () => writingAgentHost.cancelForToolTakeover(),
  readSelectionScrollTop: () => notebookSelectionScrollTop,
  activeDocumentSaveScopeKey: () => activeDocumentSaveScopeKey(),
  syncChapterOutlineToCurrentChapter: () => syncChapterOutlineToCurrentChapter()
})
const {
  sceneActiveActorId, sceneDialogueTargetId, sceneProjection, authoringSceneClues,
  sceneOverviewPresentNames, livingStoryProjection, resolveDualSceneProjection,
  handleSceneAdvanceWith, sceneDetailModel, locateLivingStoryBeat, openLivingStorySource,
  interveneFromLivingStory, openSceneDetail, closeSceneDetail, curationCharacterCandidates,
  curationLocationCandidates, curationCalendars, curationMissingCharacterIds,
  curationMissingLocationId, discardSceneCurationDraft, handleCurationDraftUpdate,
  handleCurationRestoreInheritance, handleCurationSearch, handleCurationUndo,
  sceneCurationBaseline, sceneCurationBusy, sceneCurationCanRestoreInheritance,
  sceneCurationCanUndo, sceneCurationDraft, sceneCurationError, sceneCurationPreviewOpen,
  sceneCurationTarget, activeSceneLaboratoryIntent, rehearsal, rehearsalMemoryWorkflow,
  sceneLaboratory, sceneLaboratoryAppendRequirement, sceneLaboratoryDirections,
  sceneLaboratoryPressure, selectSceneLaboratoryDirection, confirmSceneLaboratoryDirection,
  retrySceneLaboratoryDirections, scrollRehearsalBackToManuscript, locateRehearsalOrigin,
  openRehearsalIf, revealRehearsalDraft, rehearsalPreparing, rehearsalDrafting,
  rehearsalNotice, rehearsalOriginTitle, rehearsalDraftState, cancelRehearsalWorkflow,
  selectRehearsalTask, startRehearsal, writeRehearsalDraft, sceneRecognitionSuggestions,
  sceneRecognitionPending, scanCurrentSceneMentions, prepareRehearsalSceneReview,
  acceptSceneRecognitionSuggestion, saveSceneRecognitionReview, cancelSceneRecognitionReview,
  skipSceneRecognition, ifEntryOpen, ifEntryActor, openIfEntry, openSceneLaboratoryEvidence,
  openOrdinaryTurnFromSceneLaboratory, supplementSceneFromSceneLaboratory,
  handleSceneEditRequest, handleDetailSetActor, handleSceneRunIntent, handleDetailAdvanceWith,
  handleDetailAddToOutline, handleDetailConfirmEmergence, handleDetailDismissEmergence,
  handleDetailOpenEmergenceSource, handleDetailOpenFull, handleDetailOpenMap,
  authoringObserverWarning, refreshAuthoringObserverState, authoringVisibleExceptions,
  resolveAuthoringException, commitDirectAuthoringObservation, collectChangedWritingNodes,
  collectInvalidatedWritingUnits, rememberPendingObserverNodes, dispatchChapterBoundary,
  buildCurrentChapterObserverBoundary
} = scenes

const knowledgeAssistantRevisionSignal = computed(() => [
  selectedBookId.value,
  selectedChapterId.value,
  wt3ActiveDocId.value,
  currentBook.value?.updatedAt || '',
  writingDocument.value?.revision ?? '',
  wt3ExplorationDocs.value.map((doc) => `${doc.id}:${doc.revision}:${doc.updatedAt || ''}`).join(','),
  boundWorldbook.value?.updatedAt || '',
  fingerprintOutline(wt3OutlineNodes.value, wt3OutlineEdges.value),
  sceneProjection.value?.projectionFingerprint || ''
].join('|'))
const knowledgeAssistantTarget = computed(() => {
  const projectId = String(selectedBookId.value || '')
  const invocation = knowledgeAssistantInvocation.value
  if (invocation && String(invocation.projectId || '') === projectId) return invocation.target || null
  if (wt3ActiveDoc.value) return null
  const chapterId = String(selectedChapterId.value || '')
  if (!projectId || !chapterId) return null
  const unitId = String(activeWritingUnitId.value || '')
  const selection = notebookSelection.value || {}
  const nodeId = unitId && String(selection.unitId || '') === unitId
    ? String(selection.nodeId || '')
    : ''
  return {
    projectId,
    documentId: chapterId,
    chapterId,
    ...(unitId ? { unitId } : {}),
    ...(nodeId ? { nodeId } : {})
  }
})
function resolveKnowledgeAssistantLiveSource({ phase = 'prepare' } = {}) {
  const invocation = knowledgeAssistantInvocation.value
  if (!invocation || String(invocation.projectId || '') !== String(selectedBookId.value || '')) return null
  // 主栏仍停留在同一来源时，prepare 和 stale 对账都读取此刻内存稿；作者
  // 可以把助手固定在右侧后继续落笔。副栏在切到助手时会卸载并经自身
  // persist 边界落盘，所以 prepare 使用冻结稿，后续对账只读 repository。
  if (invocation.pane === 'main') {
    const current = captureMainKnowledgeAssistantInvocation()
    if (current
      && current.role === invocation.role
      && current.documentId === invocation.documentId
      && current.chapterId === invocation.chapterId) return cloneAuthoringRunValue(current.liveSource)
  }
  return phase === 'prepare' ? cloneAuthoringRunValue(invocation.liveSource) : null
}
const knowledgeAssistantSceneProjection = computed(() => knowledgeAssistantInvocation.value?.sceneProjection || sceneProjection.value)
const knowledgeAssistant = useAuthoringKnowledgeAssistant({
  projectId: selectedBookId,
  desktopContext: question => {
    if (wt3ActiveDoc.value || !selectedChapterId.value) return null
    if (pendingGhostAdoption.value || blockPreview.value || dualPaneRef.value?.prepareClose?.() === false || !persistPendingDocument(saveBooks)) throw new Error('请先保存当前章节，再向助手提问。')
    const target = { bookId: String(selectedBookId.value), chapterId: String(selectedChapterId.value), cursor: getWritingSelectionSnapshot().end }
    if (currentBook.value?.storage === 'data-kernel') return target
    return { ...target,
      writingDirection: readChapterWritingDirection(selectedBookId.value, boundWorldbook.value, selectedChapterId.value, markdownContent.value, target.cursor, question),
      settings: [...writingWorldbookSettings(boundWorldbook.value?.entries).map(({ id, name, aliases, content }) => ({ id: String(id), kind: 'worldbook', name, aliases, content })),
        ...(currentBook.value?.outlineNodes || []).map(node => ({ id: String(node.id), kind: 'outline', name: node.title, content: node.intent || '' }))] }
  },
  onReviewProposal: locateAssistantProposal,
  agentEngine: createAuthoringStoryAgent({ projectId: selectedBookId, readWorldbookSnapshot, getBook: () => readBookWritingDirection(currentBook.value),
    generateNarrative: args => generateAssistantNarrative(args, {
      readCurrent: () => ({ projectId: String(selectedBookId.value), chapterId: String(selectedChapterId.value), exploration: Boolean(wt3ActiveDoc.value), markdown: markdownContent.value, document: writingDocument.value, revision: currentDocumentRevision() }),
      resolveTarget: target => resolveBlockComposerTarget(target), readNarrative: () => getAuthoringNarrativeRun()
    }),
    getChapter: () => wt3ActiveDoc.value ? null : chapters.value.find(c => c.id === selectedChapterId.value), getWorldbook: () => boundWorldbook.value,
    getLiveDocument: () => writingDocument.value, getSelection: () => notebookSelection.value,
    getLiveText: () => wt3ActiveDoc.value ? '' : markdownContent.value, getNotes: () => wt3ExplorationDocs.value.map(doc => doc.id === wt3ActiveDocId.value ? { ...doc, content: markdownContent.value } : doc), getOutline: () => wt3OutlineNodes.value,
    persistCurrent: () => !pendingGhostAdoption.value && !blockPreview.value && dualPaneRef.value?.prepareClose?.() !== false && persistPendingDocument(saveBooks),
    protectChanges: (snapshots, id) => snapshots.every(snapshot => authoringHistory.recordProtection({ ...snapshot, reason: 'before-rewrite', operation: 'assistant-edit', transactionId: id }).ok),
    protectCurrent: (id, chapter) => authoringHistory.recordProtection({ chapterId: chapter.id, chapterTitle: chapter.title, reason: 'before-adoption', document: chapter.editorDocument || createWritingDocument(chapter.content), markdown: getChapterMarkdown(chapter), annotations: chapter.annotations || [], operation: 'append-storyagent', transactionId: id }),
    observeAdoption: ({ text, unitId, bookId, chapterId }) => commitDirectAuthoringObservation({ text, unitId, memoryProjectId: bookId, documentId: chapterId, chapterId, unitRevision: 0, sourceRefs: [`unit:${chapterId}:${unitId}`], sourceDocumentRevision: currentDocumentRevision() }),
    readBooks: loadWritingBooks, saveBooks: saveWritingBooksDurable,
    readDesktopAssistantChapter: (bookId, chapterId) => refreshChapterForSelection(bookId, chapterId),
    persistDesktopAssistantEdit: (...args) => persistDesktopAssistantEdit(...args),
    publishRepository: publishWritingBooks,
    publishWorldbook: (next) => { if (!next || String(currentBook.value?.worldbookId) === String(next.id)) { worldStore.publishPersistedWorldbook(next); boundWorldbook.value = next } },
    publishBooks: (next, chapterId, { preserveViewport = false } = {}) => {
      const sameChapter = preserveViewport && String(selectedChapterId.value) === chapterId && !wt3ActiveDoc.value
      const owner = notebookEditorRef.value?.getScrollElement?.()
      const scroll = sameChapter && owner ? captureWritingScrollState() : null
      acceptPageBooks(next)
      chapters.value = next.find(b => String(b.id) === String(selectedBookId.value)).chapters
      if (wt3ActiveDoc.value) return
      const chapter = chapters.value.find(c => c.id === chapterId)
      if (!chapter) return
      if (!selectedChapterId.value) selectedChapterId.value = chapterId
      currentChapterTitle.value = chapter.title || ''
      markdownContent.value = loadChapterDocument(chapter, '')
      editorContent.value = markdownToHtml(markdownContent.value)
      if (!sameChapter) fenceNotebookHistory()
      if (scroll) nextTick(() => {
        if (owner !== notebookEditorRef.value?.getScrollElement?.() || String(selectedChapterId.value) !== chapterId) return
        owner.scrollTop = scroll.top
        owner.scrollLeft = scroll.left
      })
    }
  }),
  target: knowledgeAssistantTarget,
  resolveLiveSource: resolveKnowledgeAssistantLiveSource,
  sceneProjection: knowledgeAssistantSceneProjection,
  revisionSignal: knowledgeAssistantRevisionSignal
})
const assistantPanelProposals = computed(() => knowledgeAssistant.pendingProposals.value.filter(proposal => proposal.changes.some(change => {
  if (activeInspectorTool.value === 'outline') return change.kind === 'outline'
  if (!['characters', 'worldbook'].includes(activeInspectorTool.value) || change.kind !== 'worldbook') return false
  const type = boundWorldbook.value?.entries?.find(entry => String(entry.id) === change.targetId)?.type || change.entryType
  return activeInspectorTool.value === (type === 'character' ? 'characters' : 'worldbook')
})))
const assistantPendingTools = computed(() => {
  const counts = {}
  for (const proposal of knowledgeAssistant.pendingProposals.value) for (const change of proposal.changes) {
    if (change.status && change.status !== 'pending') continue
    const type = boundWorldbook.value?.entries?.find(entry => String(entry.id) === change.targetId)?.type || change.entryType
    const tool = change.kind === 'chapter' ? 'ai' : change.kind === 'outline' ? 'outline' : type === 'character' ? 'characters' : 'worldbook'
    counts[tool] = (counts[tool] || 0) + 1
  }
  return counts
})
const notebookAssistantReview = computed(() => wt3ActiveDoc.value ? null : {
  chapterId: String(selectedChapterId.value || ''),
  proposals: knowledgeAssistant.pendingProposals.value,
  busy: knowledgeAssistant.busy.value || knowledgeAssistant.agentState.value.adoptionBusy || writingCompositionActive.value
})
async function actOnNotebookAssistantEdit({ action, changeId, messageId, chapterId }) {
  if (String(selectedChapterId.value) !== chapterId || wt3ActiveDoc.value || notebookAssistantReview.value?.busy) return
  if (!knowledgeAssistant.reviewProposal(messageId, { locate: false })) return
  if (!await knowledgeAssistant.actOnProposal({ action, changeIds: [changeId], kind: 'chapter', targetId: chapterId })) {
    authoringTask.notify(knowledgeAssistant.error.value || tr('此处修改暂时无法处理'))
  } else if (String(selectedChapterId.value) === chapterId) {
    await nextTick()
    notebookEditorRef.value?.focus?.({ scrollIntoView: false })
  }
}
async function locateAssistantProposal(change, proposalId) {
  if (!change) return
  if (assistantWorkspace.expanded.value) await assistantWorkspace.leave({ restore: false })
  if (change.kind === 'chapter') {
    if (!selectChapter(change.targetId)) return
    await nextTick()
    requestAnimationFrame(() => {
      if (String(selectedChapterId.value) === change.targetId) notebookEditorRef.value?.focusAssistantEdit?.(change.changeId, proposalId)
    })
  } else if (change.kind === 'outline') { inspectorOutlineNodeId.value = ''; openInspectorTool('outline'); nextTick(() => { inspectorOutlineNodeId.value = change.targetId }) }
  else {
    const entry = boundWorldbook.value?.entries?.find(item => String(item.id) === change.targetId)
    const character = (entry?.type || change.entryType) === 'character'
    if (character) inspectorCharacterEntryId.value = ''; else inspectorWorldbookEntryId.value = ''
    openInspectorTool(character ? 'characters' : 'worldbook')
    nextTick(() => { if (character) inspectorCharacterEntryId.value = change.targetId; else inspectorWorldbookEntryId.value = change.targetId })
  }
}
const assistantWorkspace = useAuthoringAssistantWorkspace({
  route, router, projectId: selectedBookId, chapterId: selectedChapterId, chapters, assistant: knowledgeAssistant,
  writingTypography, openInspector: openInspectorTool, inspectorOpen, activeInspectorTool, closeChapterDrawer,
  captureScroll: captureWritingScrollState, restoreScroll: restoreWritingScrollState,
  focusEditor: () => nextTick(() => notebookEditorRef.value?.focus?.({ scrollIntoView: false })),
  focusAssistantDraft: () => assistantRailRef.value?.focusDraft(), notify: message => authoringTask.notify(tr(message)),
  openEvidence: evidence => openAuthoringKnowledgeEvidence(evidence), createBook: createNewBook,
  openSources: () => openProjectSettingsSurface('sources'), openSettings: () => openProjectSettingsSurface('settings'), openSurface: surface => openProjectSettingsSurface(surface), getReviewWorkflow: () => reviewWorkflow, openIllustrator
})
const reviewWorkflow = useAuthoringReviewWorkflow({
  rewrite: {
    candidates: rewriteCandidates, lockedSegments: rewriteLockedSegments, loading: rewriteLoading, error: rewriteError, cancel: cancelRewriteGeneration,
    apply: applyRewriteCandidate, savePending: reviewRewriteSavePending,
    retrySave: () => {
      const saved = dualPaneRef.value?.prepareClose?.() !== false
      if (saved) reviewRewriteSavePending.value = false
      return saved
    },
    begin: async (finding, options) => {
      resetRewriteState(); reviewRewriteSavePending.value = false
      if (!await jumpToReviewFinding(finding)) return false
      await nextTick(); rewriteInstruction.value = finding.reason || finding.body || ''
      const target = reviewWorkflow.invocation.value?.pane === 'dual'
        ? buildDualReviewRewriteTarget(reviewWorkflow.invocation.value, finding)
        : { ...getCurrentRewriteTarget(), pane: 'main' }
      return generateRewriteCandidates(target, options)
    }
  },
  currentTitle: () => currentChapterTitle.value || '',
  captureSource: () => captureActiveReviewSource(),
  captureLiveSource: invocation => captureActiveReviewSource(invocation.pane),
  sceneProjection: () => sceneProjection.value || null,
  worldbookEntries: () => boundWorldbook.value?.entries || [],
  historyLocked: () => historyInteractionLocked.value,
  captureSurface: () => captureCurrentWritingSurface(),
  closeOtherPanel: () => closeSearchPanel({ restore: false }),
  hideTransientTools: () => {
    showQuickWords.value = false
    showNameGen.value = false
  },
  notify: (message) => authoringTask.notify(message),
  restoreSurface: (surface) => {
    if (surface.pane === 'dual') dualPaneRef.value?.restoreSurfaceState?.(surface)
    else restoreMainWritingSurface(surface)
  },
  navigateToFinding: async (invocation, target) => {
    if (invocation.pane === 'dual') {
      return Boolean(await dualPaneRef.value?.navigateSearchLocator?.({
        ...target, sourceKind: invocation.sourceKind, sourceId: invocation.documentId
      }))
    }
    if (invocation.documentRole === 'manuscript' && String(selectedChapterId.value) !== String(invocation.documentId)) {
      if (!selectChapter(invocation.documentId)) return false
      await nextTick()
    } else if (invocation.documentRole === 'exploration' && String(wt3ActiveDoc.value?.id || '') !== String(invocation.documentId)) {
      if (!openExplorationDoc(invocation.documentId)) return false
      await nextTick()
    }
    const selected = notebookEditorRef.value?.selectNodeRange?.(
      target.nodeId, target.startOffset, target.endNodeId || target.nodeId, target.endOffset
    )
    if (selected) notebookEditorRef.value?.focus?.()
    return Boolean(selected)
  },
  protectBatch: (invocation, live, transaction) => {
    if (invocation.documentRole !== 'manuscript' || transaction.patches.length <= 1) return true
    const protection = authoringHistory.recordProtection({
      chapterId: invocation.chapterId,
      chapterTitle: invocation.title,
      reason: 'before-rewrite',
      document: live.document,
      markdown: live.markdown,
      annotations: invocation.pane === 'main' ? chapterAnnotations.value : [],
      operation: 'proofing-batch',
      transactionId: transaction.receipt.id
    })
    if (protection.ok && String(invocation.chapterId) === String(selectedChapterId.value)) {
      writingSnapshots.value = authoringHistory.refreshSnapshots(invocation.chapterId)
    }
    return protection.ok
  },
  applyPatches: (invocation, patches) => {
    const changed = invocation.pane === 'dual'
      ? dualPaneRef.value?.replaceReviewRanges?.(patches)
      : notebookEditorRef.value?.replaceNodeRanges?.(patches, { origin: 'writing-agent' })
    return Boolean(changed)
  },
  undoPatches: (receipt) => receipt.pane === 'dual'
    ? dualPaneRef.value?.runCommand?.('undo')
    : notebookEditorRef.value?.undo?.(),
  reconcileSources: [writingDocument, dualQuickWordDocument, selectedChapterId, wt3ActiveDocId, boundWorldbook, sceneProjection]
})
const {
  loading: reviewLoading,
  error: reviewError,
  status: reviewStatus,
  completedBatches: reviewCompletedBatches,
  totalBatches: reviewTotalBatches,
  panelOpen: reviewPanelOpen,
  documentTitle: reviewDocumentTitle,
  findings: reviewFindings,
  undoAvailable: reviewUndoAvailable,
  freeze: freezeReviewWorkflow,
  open: openReviewPanel,
  close: closeReviewPanel,
  run: runChapterReview,
  cancel: cancelChapterReview,
  jump: jumpToReviewFinding,
  applyOne: applyReviewFinding,
  applySelected: applySelectedReviewFindings,
  ignore: ignoreReviewFinding,
  undo: undoReviewApplication
} = reviewWorkflow
function canRunInlineWritingAgent() {
  return !pendingGhostAdoption.value
    && !blockPreview.value
    && !blockComposer.open
    && !blocksPassiveInlineSuggestion(writingInteractionOwner.value)
}
const {
  enabled: copilotEnabled,
  setEnabled: setWritingAgentEnabled,
  generating: copilotGenerating,
  requesting: copilotRequesting,
  suggestion: copilotSuggestion,
  cycleSuggestion: cycleCopilotSuggestion,
  visible: copilotVisible,
  error: copilotError,
  onInput: writingAgentOnInput,
  manualTrigger: copilotManualTrigger,
  accept: writingAgentAccept,
  peek: writingAgentPeek,
  consume: writingAgentConsume,
  cancel: copilotCancel,
  suppress: suppressWritingAgent,
  finishComposition: finishWritingAgentComposition
} = useWritingAgent({
  debounceMs: (inputType) => inputType === 'cursor' ? 4200 : 2800,
  getContext: getWritingAgentPageContext,
  canStartSuggestion: canRunInlineWritingAgent,
  canPresentSuggestion: canRunInlineWritingAgent,
  onContextManifest: (manifest) => { lastCompiledContextManifest.value = manifest },
  getLiveContextDependencies: () => buildLiveContextDependencyRevisions(),
  onCandidateShown: (payload) => {
    // 请求完成与块推演打开可能同拍发生；块草稿一旦取得所有权，迟到的
    // inline 结果不得覆盖冻结的 narrative candidate。
    if (!canRunInlineWritingAgent()) return
    const next = createWritingGhostCandidate({
      kind: 'inline',
      text: payload.text,
      target: currentGhostTarget({
        ...(payload.nodeTarget || {}),
        caret: payload.cursorPos,
        documentRevision: payload.documentRevision ?? currentDocumentRevision()
      }),
      manifest: payload.manifest || lastCompiledContextManifest.value,
      runOutcome: payload.runOutcome
    })
    pendingWritingGhost.value = claimWritingGhostCandidate(pendingWritingGhost.value, next).pending
  },
  onCandidateDismissed: () => {
    if (pendingWritingGhost.value?.mode === 'inline') pendingWritingGhost.value = null
  },
  onCandidateAccepted: ({ remaining }) => {
    const current = pendingWritingGhost.value
    if (current?.mode !== 'inline') return
    if (!remaining) {
      pendingWritingGhost.value = null
      return
    }
    pendingWritingGhost.value = createWritingGhostCandidate({
      kind: 'inline',
      text: remaining,
      target: currentGhostTarget(),
      manifest: {
        fingerprint: current.manifestFingerprint,
        dependencies: current.dependencyRevisions
      },
      runOutcome: current.runOutcome,
      originRefs: current.originRefs
    })
  },
  getSnapshot: () => {
    const { cursorPos, target, book } = readWritingAgentSource()
    return {
      content: markdownContent.value,
      cursorPos,
      bookId: target.projectId,
      bookTitle: book?.title || '',
      chapterTitle: currentChapterTitle.value,
      documentRole: target.role,
      documentId: target.documentId,
      chapterId: target.chapterId,
      documentRevision: target.documentRevision,
      nodeTarget: getWritingBlockAtPosition(cursorPos, markdownContent.value),
      editorFocused: notebookEditorRef.value?.hasEditorFocus?.() !== false
    }
  }
})
const inlineSuggestionEnabled = copilotEnabled
function currentChapterDocumentText() {
  return String(markdownContent.value || '')
}
function activeDocumentRevisionKey() {
  return wt3ActiveDoc.value
    ? `exploration:${selectedBookId.value}:${wt3ActiveDoc.value.id}`
    : `chapter:${selectedChapterId.value || 'none'}`
}
function activeDocumentSourceRef() {
  return wt3ActiveDoc.value
    ? `exploration:${wt3ActiveDoc.value.id}`
    : `chapter:${selectedChapterId.value || 'none'}`
}
// Markdown 相同不代表编辑器状态相同：split/merge/move 会改变 writingUnit
// 拓扑，却可能一个字都不改。body 签名保留 unit/node 身份，供 PM 原子历史
// 对齐；上下文 revision 再叠加标题，供 AI stale 检查。标题编辑不产生 PM step，
// 因而绝不能让它把 Ghost/结构 sidecar 从正文 history 顶层“隐身”。
function writingDocumentBodyStateSignature(document = writingDocument.value) {
  const source = document && typeof document === 'object' ? document : null
  return JSON.stringify({
    historyRestoreEpoch: String(source?.meta?.historyRestoreEpoch || ''),
    markdown: source ? getWritingDocumentMarkdown(source) : currentChapterDocumentText(),
    units: (source?.content || []).map((unit) => ({
      id: String(unit?.attrs?.unitId || ''),
      kind: String(unit?.attrs?.kind || ''),
      sceneId: String(unit?.attrs?.sceneId || ''),
      nodes: (unit?.content || []).map((node) => ({
        id: String(node?.attrs?.nodeId || ''),
        type: String(node?.type || ''),
        kind: String(node?.attrs?.kind || '')
      }))
    }))
  })
}
function writingDocumentStateSignature(document = writingDocument.value) {
  return JSON.stringify({
    title: wt3ActiveDoc.value?.title || currentChapterTitle.value || '',
    body: writingDocumentBodyStateSignature(document)
  })
}
function documentStateRevision(document = writingDocument.value) {
  return buildDocumentRevision(activeDocumentRevisionKey(), writingDocumentStateSignature(document))
}
function currentDocumentRevision() {
  return documentStateRevision(writingDocument.value)
}
function documentBodyStateRevision(document = writingDocument.value) {
  return buildDocumentRevision(activeDocumentRevisionKey(), writingDocumentBodyStateSignature(document))
}
function currentDocumentBodyRevision() {
  return documentBodyStateRevision(writingDocument.value)
}
function cloneAuthoringRunValue(value) {
  if (value == null) return value
  return JSON.parse(JSON.stringify(value))
}
const firstRunCharacterCount = computed(() => (
  (boundWorldbook.value?.entries || []).filter((entry) => entry?.type === 'character').length
))
// 首次指引的唯一状态 owner 在 useAuthoringFirstRun;这里只喂真实产物并承接导航意图。
// 创建 run 不再结束指引:发起试演后提示按真实回应/试稿状态继续,归右栏同一位置。
const {
  stageIndex: firstRunStageIndex,
  stripVisible: firstRunStripVisible,
  panelHint: firstRunPanelHint,
  activate: activateFirstRun,
  dismiss: dismissFirstRunForBook,
  complete: completeFirstRun,
  reopen: reopenFirstRun
} = useAuthoringFirstRun({
  bookId: selectedBookId,
  artifacts: computed(() => ({
    hasManuscript: !isEmptyChapter.value,
    hasCharacters: firstRunCharacterCount.value > 0,
    hasPresentCast: (sceneProjection.value.presentCharacters || []).length > 0,
    rehearsalStarted: Boolean(rehearsal.run.value),
    hasResponse: rehearsal.steps.value.length > 0,
    hasDraft: rehearsalDraftState.value === 'same-route'
  }))
})
const firstRunGuideStage = firstRunStageIndex
const firstRunGuideVisible = computed(() => Boolean(
  firstRunStripVisible.value
  && selectedBookId.value
  && selectedChapterId.value
  && !wt3ActiveDoc.value
))

const intervention = useAuthoringInterventionAndGhost({
  project: {
    gameStore, books, currentBook, selectedBookId, chapters, selectedChapterId,
    currentChapterTitle, boundWorldbook, boundWorldbookSyncReady, bookWorldbookStatus,
    selectedBookWorldbookId, chapterOutlineItems
  },
  manuscript: {
    writingDocument, markdownContent, editorMode, editorContent, notebookEditorActive,
    notebookEditorRef, notebookSelection, copilotCursorPos, selectedText,
    currentChapterDocumentText, activeDocumentSourceRef, currentDocumentRevision,
    currentDocumentBodyRevision, documentStateRevision, documentBodyStateRevision,
    getWritingNodeText, getWritingNodeById, readLiveWritingSelectionSnapshot,
    getWritingSelectionSnapshot, getWritingParagraphSnapshot, syncMarkdownToEditor,
    isEmptyChapter
  },
  explorations,
  panes,
  history: {
    fenceNotebookHistory, authoringHistory, writingSnapshots, writingBlockHistory,
    markRewriteCandidatesStale, activeEditorAnnotations, activeAnnotationScopeKey,
    reconcileActiveEditorAnnotations, chapterAnnotations, scheduleAnnotationLayout
  },
  scenes,
  sources: {
    buildCurrentAuthoringSearchIndex, readCurrentCopilotReference,
    knowledgeAssistantRevisionSignal, knowledgeAssistant,
    buildCopilotAssetContext: asset => buildCopilotAssetContext(asset),
    selectedCopilotReferenceAssets: () => selectedCopilotReferenceAssets()
  },
  persistence: {
    cancelContentSave: () => cancelContentSave(),
    cancelTitleSave: () => cancelTitleSave(), saveCurrentChapter,
    acceptPageBooks: next => acceptPageBooks(next), reloadMainChapterAfterSearchReplace
  },
  firstRun: { firstRunStripVisible, firstRunPanelHint, completeFirstRun },
  forwardEditorHistoryKey: (event, commands) => workspaceNavigationController.forwardEditorHistoryKey(event, commands),
  sceneAnchors, lastSceneAnchorUndoReceipt, blockComposerRef, writingInspectorRef,
  inspectorWorldbookEntryId, cloneAuthoringRunValue,
  cancelCopilot: () => writingAgentHost.cancelForToolTakeover(),
  notifyHistory: action => writingAgentHost.notifyHistory(action)
})
const {
  pendingWritingGhost, pendingGhostAdoption, adoptionImpact, clearAdoptionImpact,
  atomicHistoryBusy, currentGhostTarget, hasGhostAdoptionUndoBoundary,
  hasGhostAdoptionRedoBoundary, hasStructureUndoBoundary, hasStructureRedoBoundary,
  invalidateNotebookAtomicHistory, clearNotebookAtomicRedoHistory, getAuthoringNarrativeRun,
  lastCompiledContextManifest, contextRunPinnedIds, contextRunExcludedIds,
  authoringRunReferenceQuery, authoringRunReferenceNotice, authoringRunReferenceCatalog,
  reconciledAuthoringRunReferences, addAuthoringRunReference, removeAuthoringRunReference,
  refreshAuthoringRunReference, blockWorkflow, blockPreview, blockDraftText,
  blockDraftOriginalText, previousBlockDraftText, blockComposer, composerFailure,
  blockAdoptionBusy, composerPeople, resolveBlockComposerTarget, openBlockComposer,
  closeBlockComposer, dismissBlockPreview, restoreBlockDraft, submitBlockTurn,
  acceptBlockPreview, handleRetryAuthoringPersist, saveBlockDraftAsExploration, authoringTask,
  authoringTaskBusy, authoringTaskNotice, characterIfExperiment, characterIfActive,
  characterIfBranches, characterIfActiveBranch, ifBusy, ifPlans, planIfBranch,
  selectIfDirection, switchIfDraft, retryIfDraft, writeIfBranchDraft,
  startCharacterIfExperiment, interventionComposer, interventionGhostTeleportReady,
  lastInterventionUmbrellaReceipt, interventionImpactGroups, interventionCandidateGroups,
  interventionCandidateReviewPendingCount, interventionRehearsalScopeResult,
  interventionRehearsalDirections, interventionGhosts, interventionBatchGhosts,
  interventionGhostInDual, interventionDisplayTarget, historyInteractionLocked,
  activeWritingMutationLocked, authoringCollaborationEnabled, RehearsalReviewSurface,
  authoringRehearsalState, authoringRehearsalBusy, authoringRehearsalError,
  authoringRehearsalActive, openAuthoringRehearsalInspector,
  closeAuthoringCollaborationInspector, startAuthoringRehearsalRoom,
  proposeAuthoringRehearsalDirection, voteAuthoringRehearsalProposal,
  generateAuthoringRehearsalProposal, promoteAuthoringRehearsalBranch,
  copyAuthoringRehearsalInvite, leaveAuthoringRehearsalRoom, prepareAuthoringIntervention,
  reviewInterventionCandidate, selectInterventionRehearsal, runInterventionRehearsal,
  updateInterventionGhost, retryInterventionGhost, discardInterventionGhost,
  openInterventionComposer, closeInterventionComposer, selectInterventionGhost,
  persistPendingInterventionAdoption, adoptInterventionGhost, adoptAllInterventionGhosts,
  abandonBlockComposer, cancelAuthoringTask, handleNotebookHistoryCommand, undoAuthoringTask,
  handleEditorHistoryKeyForward, buildWritingTaskContext, buildLiveContextDependencyRevisions,
  rejectLockedNotebookMutation, rejectActiveWritingMutation, undoNotebookEdit,
  redoNotebookEdit, onNotebookDocumentUpdate, onNotebookUnitTransition, blockDraftRef,
  isApplyingAtomicNotebookHistory
} = intervention

function clearFirstRunGuideQuery() {
  if (String(route.query.guide || '') !== 'first-run') return
  const query = { ...route.query }
  delete query.guide
  void router.replace({ name: 'authoring', query })
}
function dismissFirstRunGuide() {
  dismissFirstRunForBook()
  clearFirstRunGuideQuery()
}
function reopenFirstRunGuidance() {
  if (reopenFirstRun() !== 'need-book') return
  void router.push('/')
}
// 更多/帮助里的“备份与恢复”:AppShell 已挂载全局设置,直达存储分区。
const appSettings = useSettingsPopup()
function openBackupSettings() {
  appSettings.open('storage')
}
// 推演失败就地回程:打开模型连接检查,关闭设置后焦点回到“检查模型连接”,
// 草拟行动保持不动,可继续重试。
function openRehearsalConnectionSettings() {
  appSettings.open('ai')
}
function advanceFirstRunGuide(stage) {
  if (stage === 1) {
    notebookEditorRef.value?.focus?.({ scrollIntoView: false })
    return
  }
  if (stage === 2) {
    selectInspectorTool('characters')
    return
  }
  if (stage === 3) {
    if (!activeWritingUnitId.value) notebookEditorRef.value?.focus?.({ scrollIntoView: false })
    nextTick(() => handleSceneEditRequest({ axis: 'people' }))
    return
  }
  selectInspectorTool('rehearsal')
}
// query 与当前书哪个先就绪都激活一次;已关闭/已完成的书由 composable 拒绝。
watch([selectedBookId, () => String(route.query.guide || '')], ([bookIdValue, guide]) => {
  if (bookIdValue && guide === 'first-run') activateFirstRun(bookIdValue)
}, { immediate: true })
// —— 受控记忆投影：普通候选静默提示，异常才进审阅面板 ——
const {
  authoringMemoryNotice,
  memoryReviewOpen,
  authoringMemoryCandidates,
  rememberSelectionFromMenu,
  confirmAuthoringMemoryCandidate,
  rejectAuthoringMemoryCandidate,
  pinAuthoringMemoryCandidate,
  demoteAuthoringMemoryCandidate,
  supersedeAuthoringMemoryCandidate,
  mergeAuthoringMemoryCandidate,
  canJumpToMemorySource,
  jumpToMemorySource,
  openAuthoringKnowledgeEvidence,
  closeMemoryReview
} = useAuthoringMemoryReview({
  router,
  gameStore,
  books,
  selectedBookId,
  selectedChapterId,
  boundWorldbook,
  writingDocument,
  notebookEditorRef,
  notebookSelection,
  selectionActionsVisible,
  activeWritingPane,
  inspectorOpen,
  activeInspectorTool,
  inspectorOutlineNodeId,
  wt3OutlineNodes,
  directoryHost,
  authoringTask,
  knowledgeAssistant,
  activeDocumentSourceRef,
  currentDocumentRevision,
  findChapterAcrossBooks,
  openBook: bookId => openBook(bookId),
  openBookAtChapter,
  selectChapter,
  openExplorationDoc,
  openProjectSettingsSurface,
  openWorldbookMentionDetail,
  selectInspectorTool,
  clearInspectorReturnSurface,
  closeWritingInspector,
  clearAdoptionImpact,
  onBookChanged: () => {
    lastInterventionUmbrellaReceipt.value = null
    quickWordEnabledIds.value = []
    showQuickWords.value = false
  }
})
const writingAgentHost = useInlineWritingAgentHost({
  cursorRef: copilotCursorPos,
  compositionRef: writingCompositionActive,
  agent: {
    cancel: copilotCancel,
    suppress: suppressWritingAgent,
    finishComposition: finishWritingAgentComposition,
    onInput: writingAgentOnInput,
    consume: writingAgentConsume,
    visible: copilotVisible,
    requesting: copilotRequesting,
    enabled: copilotEnabled
  },
  readCursorSnapshot: readLiveWritingCursorSnapshot,
  buildAgentInput: buildPassiveAgentInput,
  readInteractionSignals: () => ({
    dualComposing: dualCompositionActive.value,
    modalOpen: showNewBookModal.value
      || assetInboxOpen.value
      || illustratorOpen.value
      || reviewPanelOpen.value
      || searchPanelOpen.value
      || showQuickWords.value
      || showNameGen.value
      || memoryReviewOpen.value
      || annotationComposerOpen.value
      || contextMenu.value.show,
    commandMenuOpen: notebookCommandMenuOpen.value,
    inspectorEditing: inspectorOpen.value
      && activeInspectorTool.value === 'rehearsal'
      && inspectorDetailState.value?.kind === 'scene-edit',
    blockPreviewOpen: Boolean(blockPreview.value),
    blockComposerOpen: blockComposer.open,
    quickWordActive: quickWordSuggestions.value.length > 0
  })
})
const writingInteractionOwner = writingAgentHost.interactionOwner
gameStore.setAuthoringMemoryAgentEnabled(canRunAgentTask())
const chapterDrawerOpen = ref(false)
const chapterShelfSheetMode = ref(false)
const chapterDrawerTriggerRef = ref(null)
const moreToolsTriggerRef = ref(null)
let chapterShelfViewportCleanup = null
const {
  activeDocumentSaveScopeKey, runDocumentBoundary, persistPendingDocument,
  cancelContentSave,
  cancelRecoveryDraftSchedule,
  cancelTitleSave,
  clearPendingDocumentSaveTimers,
  exportUnsavedManuscriptFromRescue,
  onContentChange,
  onTitleChange,
  openRecoveryFromRescue,
  retrySaveFromRescue,
  saveFeedbackVisible,
  saveRescueText,
  saveRescueVisible,
  saveStatus,
  stampStateText
} = useAuthoringPersistence({
  selectedBookId,
  selectedChapterId,
  activeDocument: wt3ActiveDoc,
  isNavigationBusy: to => assistantWorkspace.blocksNavigation(to),
  writingRecoveryDraft,
  pendingGhostAdoption,
  blockPreview,
  blockComposer,
  currentChapterTitle,
  canEditTitle: () => !historyInteractionLocked.value,
  syncFromEditor: syncFromCurrentEditor,
  persistChapter: (options) => saveCurrentChapter(options),
  persistActiveDocument: () => wt3PersistActiveDoc(),
  writeRecoveryDraft: () => writeCurrentWritingRecoveryDraft(),
  clearRecoveryDraft: (key) => authoringHistory.clearRecovery(key),
  getActiveRecoveryKey: () => wt3ActiveDoc.value
    ? explorationKey(selectedBookId.value, wt3ActiveDoc.value.id)
    : selectedChapterId.value,
  notify: (message) => authoringTask.notify(message),
  getEditorText,
  downloadText: downloadTextFile,
  formatRecoveryTime: formatWritingSnapshotTime,
  openHistory: () => selectInspectorTool('history'),
  buildOutgoingBoundary: buildCurrentChapterObserverBoundary,
  dispatchOutgoingBoundary: dispatchChapterBoundary,
  cancelCopilot: () => writingAgentHost.cancelForToolTakeover(),
  abandonBlockComposer,
  markExplorationDirty: () => {
    workspaceTabsStore.updateContextByKey(`project:${selectedBookId.value}:authoring`, { dirty: true })
  }
})
watch(() => activeDocumentSaveScopeKey(), (nextScope, previousScope) => {
  if (!previousScope || nextScope === previousScope) return
  referenceSource.clearIfScopeChanged(nextScope)
  writingAgentHost.cancelForScopeChange()
  contextMenu.value.show = false
  notebookSelection.value = null
  inspectorWorldbookEntryId.value = ''
  selectedText.value = ''
  hasSelection.value = false
  if (!pendingGhostAdoption.value && (blockComposer.open || blockPreview.value)) {
    abandonBlockComposer({ restoreSelection: false })
  }
})
watch([
  selectedBookId,
  selectedChapterId,
  wt3ActiveDocId,
  activeWritingPane,
  () => writingDocument.value?.revision,
  () => dualQuickWordDocument.value?.revision,
  () => sceneProjection.value?.projectionFingerprint,
  selectedBookWorldbookId,
  () => boundWorldbook.value?.updatedAt
], () => {
  if (illustratorBrief.value) reconcileIllustratorSource()
})
const shouldLockPageScroll = computed(() => {
  return assetInboxOpen.value || showNewBookModal.value || showManuscriptImport.value || illustratorBlocking.value
})
useBodyScrollLock(shouldLockPageScroll)
onMounted(() => {
  document.addEventListener('keydown', handleEditorHistoryKeyForward)
  const syncChapterShelfMode = () => {
    chapterShelfSheetMode.value = Boolean(window.matchMedia?.('(max-width: 720px)').matches)
  }
  syncChapterShelfMode()
  window.addEventListener('resize', syncChapterShelfMode)
  chapterShelfViewportCleanup = () => window.removeEventListener('resize', syncChapterShelfMode)
  pendingBackJump.value = parseSelectionBackJump(route.query)
  pendingInsertBack.value = parseInsertBackQuery(route.query)
  if (window.matchMedia?.('(max-width: 720px)').matches) {
    inspectorOpen.value = false
  }
  loadBooks()
  const startIntent = String(route.query.start || '')
  if (startIntent === 'import') manuscriptImport.openBook({ clearRouteIntent: true })
  else if (startIntent === 'new') createNewBook({ clearRouteIntent: true })
  void worldStore.loadWorldbooksIndex()
  refreshAssetInbox()
  projectLinkedLegacySession()
  refreshAuthoringObserverState()
  if (pendingBackJump.value) tryApplyPendingBackJump()
  if (pendingInsertBack.value) tryApplyPendingInsertBack()
  document.addEventListener('keydown', handleChapterDrawerKeydown)
  document.addEventListener('keydown', handleWritingInspectorKeydown)
  document.addEventListener('keydown', handleWritingFocusKeydown)
  document.addEventListener('keydown', handleContextMenuKeydown, true)
  document.addEventListener('pointerdown', dismissSelectionActions)
  window.addEventListener('resize', handleContextMenuViewportChange, { passive: true })
  window.addEventListener('scroll', handleWritingWorkspaceScroll, true)
  window.visualViewport?.addEventListener('resize', handleContextMenuViewportChange, { passive: true })
  window.visualViewport?.addEventListener('scroll', handleContextMenuViewportChange, { passive: true })
})
onBeforeUnmount(() => {
  chapterShelfViewportCleanup?.()
  document.removeEventListener('keydown', handleChapterDrawerKeydown)
  document.removeEventListener('keydown', handleWritingInspectorKeydown)
  document.removeEventListener('keydown', handleWritingFocusKeydown)
  document.removeEventListener('keydown', handleContextMenuKeydown, true)
  document.removeEventListener('keydown', handleEditorHistoryKeyForward)
  document.body.classList.remove('is-writing-zen')
  document.removeEventListener('pointerdown', dismissSelectionActions)
  window.removeEventListener('resize', handleContextMenuViewportChange)
  window.removeEventListener('scroll', handleWritingWorkspaceScroll, true)
  window.visualViewport?.removeEventListener('resize', handleContextMenuViewportChange)
  window.visualViewport?.removeEventListener('scroll', handleContextMenuViewportChange)
})
function openChapterDrawer() {
  chapterDrawerOpen.value = true
  nextTick(() => chapterShelfRef.value?.focus())
}
function closeChapterDrawer({ restoreFocus = true } = {}) {
  const wasOpen = chapterDrawerOpen.value
  chapterDrawerOpen.value = false
  if (restoreFocus && wasOpen) nextTick(() => chapterDrawerTriggerRef.value?.focus())
}
function isWritingCompositionKey(event) {
  return Boolean(event?.isComposing || event?.keyCode === 229 || writingCompositionActive.value || dualCompositionActive.value)
}
function handleChapterDrawerKeydown(event) {
  if (!workspaceNavigationController?.ownsKeyboard(event)) return
  if (event.defaultPrevented || isWritingCompositionKey(event)) return
  if (event.key !== 'Escape' || !chapterDrawerOpen.value) return
  event.preventDefault()
  closeChapterDrawer()
}
function handleWritingInspectorKeydown(event) {
  if (event.defaultPrevented || isWritingCompositionKey(event)) return
  if (event.key !== 'Escape' || !inspectorOpen.value) return
  if (!event.target?.closest?.('.writing-inspector')) return
  if (CSS.supports('selector(select:open)') && event.target.closest('select:open')) return
  event.preventDefault()
  // Escape 先关闭当前详情（回到批注），再次 Escape 才收起检查器。
  if (inspectorDetailState.value) {
    closeSceneDetail()
    return
  }
  closeWritingInspector()
}
const activeWritingBlock = computed(() => getWritingBlockAtPosition(copilotCursorPos.value, markdownContent.value))
const charCount = computed(() => getEditorText().length)
const wordCount = computed(() => countWritingText(getEditorText(), currentBook.value?.manuscriptLanguage))

const revisionLabel = computed(() => {
  const chapter = chapters.value.find((item) => item.id === selectedChapterId.value)
  const stamp = Date.parse(chapter?.updatedAt || chapter?.createdAt || '')
  if (!Number.isFinite(stamp)) return '--:--'
  return new Date(stamp).toLocaleString(uiLocale.value, { hour: '2-digit', minute: '2-digit' })
})
function goToAdventure() {
  if (pendingGhostAdoption.value) {
    authoringTask.notify(tr('推演正文尚未保存，请先重试保存或留在当前章节'))
    return false
  }
  const outgoingChapterBoundary = !wt3ActiveDoc.value
    ? buildCurrentChapterObserverBoundary()
    : null
  const saved = wt3ActiveDoc.value
    ? wt3PersistBeforeLeaving()?.ok === true
    : (!selectedChapterId.value || saveCurrentChapter())
  if (!saved) {
    authoringTask.notify(tr('文档保存失败，已留在创作页'))
    return false
  }
  if (outgoingChapterBoundary) dispatchChapterBoundary(outgoingChapterBoundary)
  const hasSession = gameStore.currentSessionId
    && gameStore.sessions.some(s => s.id === gameStore.currentSessionId)
  if (hasSession) {
    router.push({ name: 'experience' })
  } else {
    router.push({ name: 'opening' })
  }
  return true
}
// 打开带 sessionId 的旧体验会话链接时，把已提交的助手回合幂等投影进当前章节。
// 每个页面实例只跑一次；重复导入由 writing-unit 指纹去重兜底。
const projectedSessionIds = new Set()
function projectLinkedLegacySession() {
  const sessionId = String(route.query.sessionId || '')
  if (!sessionId || projectedSessionIds.has(sessionId)) return
  const session = gameStore.sessions.find((item) => item?.id === sessionId)
  if (!session) return
  projectedSessionIds.add(sessionId)
  const bookId = String(route.query.bookId || selectedBookId.value || books.value[0]?.id || '')
  const book = books.value.find((item) => item.id === bookId)
  const chapterId = String(route.query.chapterId || selectedChapterId.value || book?.chapters?.[0]?.id || '')
  if (!book || !chapterId) return
  const result = projectExperienceSession({
    session,
    books: books.value,
    bookId,
    chapterId,
    worldbookId: session.worldbookId || session.worldId || ''
    // 不传 confirmWorldbookBinding：绑定必须显式确认，绝不隐式改书的世界书。
  })
  if (!result.importedCount) return
  // 绑定提案（Task 7）：目标书未绑定且会话带世界书时，给 typed 提示，
  // 由用户通过书架上的“关联世界书”动作显式确认。
  if (result.bindingProposal) {
    authoringTask.notify(tr('来源会话使用世界书 {value0}；如需绑定请用左侧“关联世界书”', { value0: result.bindingProposal.worldbookId }))
  }
  books.value = result.books
  saveBooks()
  if (selectedChapterId.value === chapterId) selectChapter(chapterId, { reload: true })
}
function goBack() {
  if (pendingGhostAdoption.value) {
    authoringTask.notify(tr('推演正文尚未保存，请先重试保存或留在当前章节'))
    return false
  }
  const outgoingChapterBoundary = !wt3ActiveDoc.value
    ? buildCurrentChapterObserverBoundary()
    : null
  const saved = wt3ActiveDoc.value
    ? wt3PersistBeforeLeaving()?.ok === true
    : (!selectedChapterId.value || saveCurrentChapter())
  if (!saved) {
    authoringTask.notify(tr('文档保存失败，已留在创作页'))
    return false
  }
  if (outgoingChapterBoundary) dispatchChapterBoundary(outgoingChapterBoundary)
  router.push('/')
  return true
}
function readLiveWritingSelectionSnapshot() {
  if (notebookEditorActive.value && notebookSelection.value) {
    const selection = notebookSelection.value
    const selected = String(selection.text || '')
    const hasDirectRange = selection.markdownFrom != null && selection.markdownTo != null
    const directStart = Number(selection.markdownFrom)
    const directEnd = Number(selection.markdownTo)
    if (hasDirectRange && Number.isFinite(directStart) && Number.isFinite(directEnd)) {
      const textLength = markdownContent.value.length
      const start = Math.max(0, Math.min(textLength, Math.min(directStart, directEnd)))
      const end = Math.max(start, Math.min(textLength, Math.max(directStart, directEnd)))
      return {
        start,
        end,
        text: selected || markdownContent.value.slice(start, end),
        hasSelection: end > start,
        hasExplicitPosition: selection.hasExplicitPosition,
        unitId: selection.unitId || null,
        unitRevision: Number(selection.unitRevision || 0),
        nodeId: selection.nodeId || null,
        nodeRevision: Number(selection.nodeRevision || 0),
        cursorLocalOffset: Number(selection.cursorLocalOffset || 0),
        selectionLocalStart: Number(selection.selectionLocalStart ?? selection.cursorLocalOffset ?? 0),
        selectionLocalEnd: Number(selection.selectionLocalEnd ?? selection.cursorLocalOffset ?? 0),
        editorFrom: Number(selection.from || 1),
        editorTo: Number(selection.to || selection.from || 1)
      }
    }
    const beforeTail = String(selection.beforeText || '').slice(-160)
    const anchor = selected ? `${beforeTail}${selected}` : beforeTail
    const anchorIndex = anchor ? markdownContent.value.indexOf(anchor) : -1
    const start = selected && anchorIndex >= 0
      ? anchorIndex + beforeTail.length
      : selected ? markdownContent.value.indexOf(selected) : markdownContent.value.length
    const safeStart = start >= 0 ? start : markdownContent.value.length
    return {
      start: safeStart,
      end: selected ? safeStart + selected.length : safeStart,
      text: selected,
      hasSelection: Boolean(selected),
      hasExplicitPosition: selection.hasExplicitPosition,
      editorFrom: Number(selection.from || 1),
      editorTo: Number(selection.to || selection.from || 1)
    }
  }
  const editor = notebookEditorActive.value
    ? notebookEditorRef.value?.getRootElement?.()
    : editorRef.value
  const text = markdownContent.value || ''
  const fallbackStart = Math.max(0, Math.min(text.length, copilotCursorPos.value || 0))
  const rawStart = editor?.selectionStart ?? fallbackStart
  const rawEnd = editor?.selectionEnd ?? rawStart
  const start = Math.max(0, Math.min(text.length, Math.min(rawStart, rawEnd)))
  const end = Math.max(0, Math.min(text.length, Math.max(rawStart, rawEnd)))
  const selectionText = text.slice(start, end)
  return {
    start,
    end,
    text: selectionText,
    hasSelection: end > start
  }
}
function getWritingSelectionSnapshot() {
  return readLiveWritingSelectionSnapshot()
}
function getWritingParagraphSnapshot(position = null) {
  const text = markdownContent.value || ''
  const fallbackPosition = Math.max(0, Math.min(text.length, copilotCursorPos.value || 0))
  const anchor = Number.isFinite(Number(position)) ? Number(position) : fallbackPosition
  const cursor = Math.max(0, Math.min(text.length, anchor))
  const before = text.slice(0, cursor)
  const after = text.slice(cursor)
  const startBoundary = before.lastIndexOf('\n\n')
  const start = startBoundary === -1 ? 0 : startBoundary + 2
  const endBoundary = after.indexOf('\n\n')
  const end = endBoundary === -1 ? text.length : cursor + endBoundary
  const rawText = text.slice(start, end)
  const paragraphText = rawText.trim()
  return {
    start,
    end,
    text: paragraphText,
    rawText,
    hasParagraph: Boolean(paragraphText)
  }
}
function readCurrentEditorCursor(content) {
  if (notebookEditorActive.value && notebookSelection.value) {
    const snapshot = readLiveWritingSelectionSnapshot()
    return Number.isFinite(snapshot.end) ? snapshot.end : String(content || '').length
  }
  if (!editorRef.value) return String(content || '').length
  const start = Number(editorRef.value.selectionStart)
  if (!Number.isFinite(start)) return String(content || '').length
  return Math.max(0, Math.min(String(content || '').length, start))
}
const {
  activeInboxAsset,
  openAssetInbox,
  openInboxAssetFromInspector,
  openMaterialsPage,
  closeAssetInbox,
  refreshAssetInbox,
  toggleInboxAssetSelection,
  selectAllInboxAssets,
  clearInboxAssetSelection,
  focusInboxAsset,
  buildCopilotAssetContext,
  selectedCopilotReferenceAssets,
  clearCopilotReference,
  useAssetAsCopilotContext,
  syncChapterOutlineToCurrentChapter,
  addAssetToChapterOutline,
  addSelectedAssetsToChapterOutline,
  removeChapterOutlineItemFromChapter,
  addManualChapterOutlineItem,
  updateProjectOutlineFromInspector,
  updateChapterOutlineItem,
  moveChapterOutlineItem,
  insertChapterOutlineItem,
  insertAssetIntoChapter,
  saveAssetAsMaterial,
  acceptWorldbookDraftAsset,
  acceptSelectedWorldbookDraftAssets,
  insertSelectedAssetsIntoChapter,
  recordChapterAssetSources,
  exportCurrentChapterManuscript,
  exportCurrentBookManuscript,
  exportChapterStoryboardDraft,
  archiveAsset,
  archiveSelectedAssets,
  rejectAsset,
  rejectSelectedAssets
} = useAuthoringAssetInbox({
  books,
  chapters,
  selectedBookId,
  selectedChapterId,
  currentChapterTitle,
  boundWorldbook,
  worldStore,
  markdownContent,
  wordCount,
  chapterOutlineItems,
  wt3OutlineNodes,
  assetInboxOpen,
  assetInboxScope,
  assetInboxKind,
  assetInboxActiveId,
  inboxAssets,
  selectedInboxAssetIds,
  quickNoteStatus,
  pendingGhostAdoption,
  blockPreview,
  blockComposer,
  writingCompositionActive,
  referenceSource,
  writingAgentHost,
  editorRef,
  authoringTask,
  readCurrentCopilotReference,
  activeDocumentSaveScopeKey,
  syncCursorAndSelection,
  copilotEnabled,
  copilotManualTrigger,
  saveChapters,
  saveCurrentChapter,
  syncMarkdownToEditor,
  onContentChange,
  wt3RefreshDocs
})
// Compatibility for old material bookmarks: open the existing asset or the novel illustrator.
watch([() => route.query.tool, () => route.query.legacyAssetId, selectedBookId, selectedChapterId], async () => {
  const { tool, legacyAssetId, bookId } = route.query
  if ((!legacyAssetId && tool !== 'illustrator') || String(bookId) !== String(selectedBookId.value) || !selectedChapterId.value) return
  await nextTick()
  if (String(bookId) !== String(selectedBookId.value) || route.query.bookId !== bookId || route.query.legacyAssetId !== legacyAssetId || route.query.tool !== tool) return
  if (legacyAssetId) await directoryHost.openAt({ type: 'asset', bookId: String(bookId), id: String(legacyAssetId) }, 'main')
  else {
    directoryHost.showPrimary()
    // The routed chapter and its scene projection settle after the editor mounts.
    await nextTick()
    await waitForWritingPaint()
    await waitForWritingPaint()
    if (route.query.bookId !== bookId || route.query.tool !== tool) return
    activeWritingPane.value = 'main'
    openIllustrator()
  }
  if (route.query.bookId !== bookId || route.query.legacyAssetId !== legacyAssetId || route.query.tool !== tool) return
  const query = { ...route.query }; delete query.tool; delete query.legacyAssetId
  await router.replace({ name: 'authoring', query })
}, { flush: 'post' })

function getWritingAgentPageContext(invocationTarget = null) {
  const contextProjectId = String(invocationTarget?.projectId || selectedBookId.value || '')
  const contextChapterId = String(invocationTarget?.chapterId || selectedChapterId.value || '')
  const selectedBook = books.value.find((book) => String(book.id || '') === contextProjectId)
  const currentChapter = selectedBook?.chapters?.find((chapter) => String(chapter.id || '') === contextChapterId)
  const contextText = typeof invocationTarget?.documentText === 'string'
    ? invocationTarget.documentText
    : markdownContent.value
  const contextDocument = invocationTarget?.documentSnapshot || writingDocument.value
  const contextCursor = Math.max(0, Math.min(
    contextText.length,
    Number(invocationTarget?.caret ?? copilotCursorPos.value) || 0
  ))
  const liveNodeTarget = getWritingBlockAtPosition(contextCursor, contextText)
  const nodeTarget = invocationTarget
    ? {
        ...(liveNodeTarget || {}),
        unitId: invocationTarget.unitId || liveNodeTarget?.unitId || '',
        unitRevision: Number(invocationTarget.unitRevision ?? liveNodeTarget?.unitRevision ?? 0),
        nodeId: invocationTarget.nodeId || liveNodeTarget?.nodeId || '',
        nodeRevision: Number(invocationTarget.nodeRevision ?? liveNodeTarget?.nodeRevision ?? 0)
      }
    : liveNodeTarget
  const matchedWorldbookEntries = matchWorldbookEntries({
    worldbook: boundWorldbook.value,
    chatHistory: [{ role: 'user', content: contextText.slice(Math.max(0, contextCursor - 800), contextCursor) }],
    runtimeState: { currentScene: sceneProjection.value?.location?.name || '' },
    tokenBudget: 900,
    scanDepth: 1
  })?.matchedEntries || []
  const sceneEntryIds = new Set([
    sceneProjection.value?.location?.id,
    sceneProjection.value?.viewpointCharacter?.id,
    sceneProjection.value?.activeActor?.id,
    sceneProjection.value?.dialogueTarget?.id,
    sceneActiveActorId.value,
    sceneDialogueTargetId.value,
    ...(sceneProjection.value?.presentCharacters || []).map((person) => person?.id)
  ].map((id) => String(id || '')).filter(Boolean))
  const contextWorldbookEntries = new Map(matchedWorldbookEntries.map((entry) => [String(entry?.id || ''), entry]))
  for (const entry of boundWorldbook.value?.entries || []) {
    const entryId = String(entry?.id || '')
    if (!sceneEntryIds.has(entryId)) continue
    contextWorldbookEntries.set(entryId, {
      ...entry,
      ...(contextWorldbookEntries.get(entryId) || {}),
      matchReason: 'current-scene'
    })
  }
  // Phase 4：readers 产出候选（四轴+位置+表示），选择权归 WritingContextCompiler。
  const targetUnitId = nodeTarget?.unitId || notebookSelection.value?.unitId || ''
  const localContextCandidates = buildWritingContextCandidates({
    projectId: contextProjectId,
    chapterId: contextChapterId,
    targetUnitId,
    document: contextDocument,
    sceneProjection: sceneProjection.value,
    outlineNodes: wt3OutlineNodes.value,
    explorationDocuments: wt3ExplorationDocs.value,
    referenceAssets: selectedCopilotReferenceAssets(),
    matchedEntries: writingWorldbookSettings([...contextWorldbookEntries.values()])
  })
  const crossChapter = discoverCrossChapterContext({
    book: selectedBook,
    targetChapterId: contextChapterId,
    outlineNodes: wt3OutlineNodes.value,
    outlineEdges: wt3OutlineEdges.value
  })
  const projectContext = readProjectWritingContext(contextProjectId, boundWorldbook.value,
    invocationTarget?.documentRole === 'exploration' || wt3ActiveDoc.value ? '' : contextChapterId,
    contextText.slice(Math.max(0, contextCursor - 900), contextCursor + 200))
  const positionIndex = buildManuscriptPositionIndex(selectedBook)
  const contextDependencyRevisions = {
    ...projectContext.dependencyRevisions,
    'chapter-order': positionIndex.chapterOrderRevision,
    outline: fingerprintOutline(wt3OutlineNodes.value, wt3OutlineEdges.value)
  }
  return {
    content: contextText,
    cursorPos: contextCursor,
    bookId: contextProjectId || null,
    bookTitle: invocationTarget?.bookTitle ?? selectedBook?.title ?? '',
    chapterId: contextChapterId || null,
    chapterTitle: invocationTarget?.chapterTitle ?? currentChapterTitle.value,
    documentRole: invocationTarget?.documentRole || (wt3ActiveDoc.value ? 'exploration' : 'manuscript'),
    documentId: invocationTarget?.documentId || wt3ActiveDoc.value?.id || contextChapterId || null,
    documentRevision: invocationTarget?.documentRevision || currentDocumentRevision(),
    editorFocused: notebookEditorRef.value?.hasEditorFocus?.() !== false,
    nodeTarget,
    sourceRefs: sourceRefsToEvidenceRefs(currentChapter?.sourceRefs || []),
    outlineItems: chapterOutlineItems.value,
    referenceAsset: readCurrentCopilotReference(),
    inboxAssets: inboxAssets.value,
    selectedInboxIds: selectedInboxAssetIds.value,
    worldbook: boundWorldbook.value || null,
    contextCandidates: [...projectContext.candidates, ...localContextCandidates, ...crossChapter.candidates],
    contextCandidateReport: crossChapter.report,
    contextRunPinnedIds: contextRunPinnedIds.value,
    contextRunExcludedIds: contextRunExcludedIds.value,
    contextDependencyRevisions
  }
}
function recordDestructiveWritingProtection(payload = {}) {
  // Normal selection edits have editor undo. Reserve durable chapter snapshots
  // for replacing or clearing the whole draft so history quota cannot stop typing.
  if (payload.wholeDocument === false) return true
  const documentRole = payload.documentRole === 'exploration' ? 'exploration' : 'manuscript'
  const documentId = String(payload.documentId || payload.chapterId || '')
  const projectId = String(payload.projectId || selectedBookId.value || '')
  const document = payload.document
  if (!projectId || !documentId || !document) return false
  const snapshotKey = documentRole === 'exploration'
    ? explorationKey(projectId, documentId)
    : documentId
  const chapter = documentRole === 'manuscript'
    ? chapters.value.find((item) => String(item?.id || '') === documentId)
    : null
  const exploration = documentRole === 'exploration'
    ? wt3ExplorationDocs.value.find((item) => String(item?.id || '') === documentId)
    : null
  const result = authoringHistory.recordProtection({
    chapterId: snapshotKey,
    chapterTitle: String(payload.title || chapter?.title || exploration?.title || ''),
    label: tr('删除前 · 修订 {value0}', { value0: Number(document.revision || 0) }),
    reason: 'before-rewrite',
    document,
    markdown: String(payload.markdown ?? getWritingDocumentMarkdown(document)),
    annotations: Array.isArray(payload.annotations)
      ? payload.annotations
      : documentRole === 'manuscript' ? (chapter?.annotations || []) : (exploration?.annotations || []),
    operation: String(payload.operation || 'delete-selection'),
    transactionId: `delete-selection:${snapshotKey}:${Number(document.revision || 0)}`
  })
  if (!result.ok) {
    snapshotStatus.value = '无法保存删除前版本，本次删除已取消。'
    authoringTask.notify(tr('无法保存删除前版本，本次删除已取消'))
    return false
  }
  if (documentRole === 'manuscript' && documentId === String(selectedChapterId.value || '')) {
    writingSnapshots.value = authoringHistory.refreshSnapshots(documentId)
  }
  return true
}
function protectMainDestructiveEdit(payload = {}) {
  const exploration = wt3ActiveDoc.value
  return recordDestructiveWritingProtection({
    ...payload,
    pane: 'main',
    projectId: selectedBookId.value,
    documentRole: exploration ? 'exploration' : 'manuscript',
    documentId: String(exploration?.id || selectedChapterId.value || ''),
    chapterId: exploration ? '' : String(selectedChapterId.value || ''),
    title: String(exploration?.title || currentChapterTitle.value || ''),
    annotations: exploration ? wt3Annotations.value : chapterAnnotations.value
  })
}
function protectDualDestructiveEdit(payload = {}) {
  return recordDestructiveWritingProtection(payload)
}
function protectCurrentRewrite(candidate) {
  const exploration = wt3ActiveDoc.value
  const persisted = exploration
    ? wt3PersistActiveDoc()?.ok === true
    : saveCurrentChapter({ automaticHistory: false })
  if (!persisted) return false
  const documentId = String(exploration?.id || selectedChapterId.value || '')
  const snapshotKey = exploration
    ? explorationKey(selectedBookId.value, documentId)
    : documentId
  const protection = authoringHistory.recordProtection({
    chapterId: snapshotKey,
    chapterTitle: String(exploration?.title || currentChapterTitle.value || ''),
    reason: 'before-rewrite',
    document: writingDocument.value,
    markdown: getWritingDocumentMarkdown(writingDocument.value),
    annotations: exploration ? wt3Annotations.value : chapterAnnotations.value,
    operation: String(candidate?.kind || 'rewrite'),
    transactionId: String(candidate?.id || '')
  })
  if (protection.ok && !exploration) writingSnapshots.value = authoringHistory.refreshSnapshots(documentId)
  return protection.ok
}
// —— 书与世界书绑定（Task 2）——
const {
  loadBooks, acceptPageBooks, refreshChapterForSelection, persistDesktopAssistantEdit,
  saveBooks,
  activateBook,
  openBook,
  selectBook,
  consumeActivationBoundary
} = useAuthoringBookActivation({
  route,
  canSwitchProject: bookId => !assistantWorkspace.blocksNavigation({ query: { bookId } }),
  books,
  chapters,
  selectedBookId,
  selectedChapterId,
  pendingBackJump,
  pendingInsertBack,
  pendingGhostAdoption,
  blockPreview,
  activeExplorationDocument: wt3ActiveDoc,
  persistExplorationBeforeLeaving: wt3PersistBeforeLeaving,
  persistDualBeforeBookChange: () => dualPaneRef.value?.prepareClose?.(),
  buildOutgoingBoundary: () => buildChapterBoundaryPayload({
    previousChapterId: selectedChapterId.value,
    previousProjectId: selectedBookId.value,
    text: currentChapterDocumentText(),
    revision: currentDocumentRevision()
  }),
  saveCurrentChapter: () => saveStatus.value === 'saved' || saveCurrentChapter(),
  dispatchChapterBoundary,
  setAuthoringProjectId: (bookId) => gameStore.setAuthoringProjectId(bookId),
  synchronizeWorldbook: syncBookWorldbook,
  shouldRefreshAssetInbox: () => assetInboxScope.value === 'current-book',
  refreshAssetInbox,
  selectChapter,
  clearEditorDocument: () => {
    selectedChapterId.value = null
    currentChapterTitle.value = ''
    editorContent.value = ''
    markdownContent.value = ''
    clearWritingDocument()
    chapterOutlineItems.value = []
    chapterAnnotations.value = []
    resetAnnotationWorkspaceScope()
    clearCopilotReference({ silent: true })
  },
  cancelWritingAgent: () => writingAgentHost.cancelForScopeChange(),
  dismissAuxiliary: () => authoringTask.dismissAuxiliary(),
  clearPendingPersist: () => authoringTask.clearPendingPersist(),
  closeBlockComposer: () => {
    if (blockComposer.open) closeBlockComposer()
  },
  closeChapterDrawer,
  markSaved: () => { saveStatus.value = 'saved' },
  notify: (message) => authoringTask.notify(message)
})

const manuscriptImport = useManuscriptImport({
  show: showManuscriptImport, target: manuscriptImportTarget, returnFocus: manuscriptImportReturnFocus,
  books, chapters, chapterCore, currentBook, bookId: selectedBookId, author: authoringTask, route, router,
  selectBook, selectChapter, saveBooks, blocked: () => pendingGhostAdoption.value || Boolean(wt3ActiveDoc.value)
})
function quoteSelectionToAssistant() {
  const snapshot = getWritingSelectionSnapshot()
  const selection = {
    text: snapshot?.text || selectedText.value, sourceRef: activeDocumentSourceRef(), documentId: wt3ActiveDoc.value?.id || selectedChapterId.value || '',
    label: wt3ActiveDoc.value?.title || currentChapterTitle.value || tr('正文'),
    locator: snapshot?.hasSelection ? `${snapshot.start}-${snapshot.end}` : ''
  }
  hideSelectionActions()
  assistantWorkspace.quoteSelection(selection)
}
function selectChapter(chapterId, { reload = false } = {}) {
  if (pendingGhostAdoption.value) {
    authoringTask.notify(tr('推演正文尚未保存，请先重试保存或留在当前章节'))
    return false
  }
  if (blockPreview.value) {
    authoringTask.notify(tr('推演草稿尚未处理，请先采用或丢弃'))
    return false
  }
  const afterBookActivation = consumeActivationBoundary()
  if (!reload && !afterBookActivation && !wt3ActiveDoc.value && selectedChapterId.value === chapterId) {
    closeChapterDrawer()
    return true
  }
  const dual = dualPaneRef.value?.getActiveSource?.()
  if (!afterBookActivation && dual?.kind === 'chapter' && String(dual.id) === String(chapterId)
    && dualPaneRef.value.prepareClose() === false) return false
  const chapter = refreshChapterForSelection(selectedBookId.value, chapterId)
  if (!chapter || !chapterCore.readChapter(selectedBookId.value, chapterId).ok) return false
  if (wt3ActiveDoc.value && !wt3PersistBeforeLeaving()?.ok) return false
  if (blockComposer.open) closeBlockComposer()
  if (!afterBookActivation && selectedChapterId.value && selectedChapterId.value !== chapterId) {
    const outgoingBoundary = buildCurrentChapterObserverBoundary()
    if (saveStatus.value !== 'saved' && !saveCurrentChapter()) {
      authoringTask.notify(tr('当前章节保存失败，未切换章节'))
      return false
    }
    authoringHistory.closeBlockHistorySessions({ chapterId: selectedChapterId.value })
    dispatchChapterBoundary(outgoingBoundary)
  }
  cancelChapterReview()
  writingAgentHost.cancelForScopeChange()
  resetAnnotationWorkspaceScope()
  clearCopilotReference({ silent: true })
  authoringTask.clearPendingPersist()
  // 候选与正文事务一样绑定当前作用域：旧章节的下一步/涌现候选不得跨章插入。
  authoringTask.dismissAuxiliary()
  composerFailure.value = null
  selectedChapterId.value = chapterId
  currentChapterTitle.value = chapter.title || ''
  sceneAnchors.value = normalizeSceneAnchors(chapter.sceneAnchors)
  lastSceneAnchorUndoReceipt.value = null
  const { raw, format } = readChapterSource(chapter)
  const fallbackMarkdown = format === 'md' ? raw : htmlToMarkdown(raw)
  markdownContent.value = loadChapterDocument(chapter, fallbackMarkdown)
  editorContent.value = markdownToHtml(markdownContent.value)
  chapterOutlineItems.value = normalizeChapterOutlineItems(chapter.outlineItems || [])
  chapterAnnotations.value = reconcileWritingAnnotations(
    chapter.annotations,
    writingDocument.value,
    chapter.id
  )
  loadChapterSnapshots(chapter.id)
  editorHistory.clear()
  nextTick(() => {
    if (editorRef.value) editorRef.value.value = markdownContent.value
  })
  closeChapterDrawer()
  return true
}
function createNewBook({ clearRouteIntent = false } = {}) {
  if (clearRouteIntent) assistantWorkspace.startNewBook()
  showNewBookModal.value = true
  newBookTitle.value = ''
  newBookLanguage.value = uiLocale.value
  newBookDesc.value = ''
  newBookWorldbookId.value = ''
  void worldStore.loadWorldbooksIndex()
  nextTick(() => newBookInput.value?.focus())
  if (!clearRouteIntent || String(route.query.start || '') !== 'new') return
  const query = { ...route.query }
  delete query.start
  void router.replace({ name: 'authoring', query })
}
function confirmCreateBook() {
  if (!newBookTitle.value.trim() && !assistantWorkspace.newBookWithAssistant.value) return
  const createdAt = new Date().toISOString()
  const newBook = createWritingBookRecord({
    title: newBookTitle.value.trim() || tr('未命名作品'),
    description: newBookDesc.value.trim(),
    manuscriptLanguage: newBookLanguage.value,
    worldbookId: String(newBookWorldbookId.value || '')
  })
  newBook.chapters = [{
    id: `${Date.now()}-chapter-1`,
    title: newBookLanguage.value === 'en' ? 'Chapter 1' : '第一章',
    content: '',
    contentFormat: 'md',
    outlineItems: [],
    wordCount: 0,
    createdAt,
    updatedAt: createdAt
  }]
  const previousBooks = books.value
  books.value = [...books.value, newBook]
  if (!saveBooks()) {
    books.value = previousBooks
    authoringTask.notify(tr('书稿未能保存，请检查浏览器存储空间'))
    return
  }
  selectBook(newBook.id)
  showNewBookModal.value = false
  assistantWorkspace.afterCreateBook()
}
// 显式换绑当前书的世界书：有受影响锚点时先请求确认；
// 写入 book.worldbookId 后精确加载该世界书并刷新现场。
async function bindSelectedBookWorldbook(nextId, { confirmed = false } = {}) {
  const book = currentBook.value
  if (!book) return { ok: false, reason: 'no-book' }
  const bookId = String(book.id || '')
  const preview = previewWorldbookRebind({ book, nextWorldbookId: nextId })
  if (preview.requiresConfirmation && !confirmed) {
    return { ok: false, reason: 'confirmation-required', preview }
  }
  const bindingId = String(nextId || '')
  let preloadedWorldbook = null
  if (bindingId) {
    try {
      preloadedWorldbook = await worldStore.loadWorldbookForProject(bindingId)
    } catch {
      preloadedWorldbook = null
    }
    if (!preloadedWorldbook) return { ok: false, reason: 'missing-worldbook' }
  }
  // 选择器打开期间用户可能已切书；异步加载完成后不得改写另一书的绑定。
  if (String(currentBook.value?.id || '') !== bookId) return { ok: false, reason: 'stale' }
  const previousWorldbookId = book.worldbookId
  const previousChapters = book.chapters
  const migration = bindingId
    ? bindUnboundSceneAnchors({ chapters: book.chapters, nextWorldbookId: bindingId })
    : detachSceneAnchorsFromWorldbook({ chapters: book.chapters })
  book.worldbookId = bindingId
  book.chapters = migration.chapters
  if (String(book.id) === String(selectedBookId.value)) chapters.value = book.chapters
  if (saveBooks() === false) {
    book.worldbookId = previousWorldbookId
    book.chapters = previousChapters
    if (String(book.id) === String(selectedBookId.value)) chapters.value = previousChapters
    return { ok: false, reason: 'persist' }
  }
  if ((migration.migratedAnchorCount || migration.clearedReferenceCount) && String(book.id) === String(selectedBookId.value)) {
    const chapter = chapters.value.find((item) => String(item.id) === String(selectedChapterId.value))
    sceneAnchors.value = normalizeSceneAnchors(chapter?.sceneAnchors)
  }
  const synchronized = await syncBookWorldbook(book, book.id)
  const loaded = synchronized || (String(selectedBookId.value || '') === bookId ? preloadedWorldbook : null)
  if (!synchronized && loaded && String(selectedBookId.value || '') === bookId) boundWorldbook.value = loaded
  refreshAuthoringObserverState()
  return {
    ok: Boolean(loaded || !bindingId.trim()),
    worldbook: loaded,
    migratedAnchorCount: migration.migratedAnchorCount || 0,
    clearedReferenceCount: migration.clearedReferenceCount || 0
  }
}
// 绑定选择的内联交互（一行文字 + 文字动作，无卡片）。
const bindingSelectOpen = ref(false)
const bindingDraftWorldbookId = ref('')
async function openBindingSelect() {
  void worldStore.loadWorldbooksIndex()
  bindingDraftWorldbookId.value = selectedBookWorldbookId.value
  bindingSelectOpen.value = true
  if (directoryHost?.directoryDocked.value) directoryHost.directory.setExpanded(true)
  else if (chapterShelfSheetMode.value) { closeWritingInspector({ restoreSurface: false, preserveSceneDraft: true }); openChapterDrawer() }
  await nextTick()
  if (bindingSelectOpen.value) chapterShelfRef.value?.querySelector('.wall__binding-select')?.focus()
}
async function confirmBindingSelect() {
  const nextId = String(bindingDraftWorldbookId.value || '')
  let result = await bindSelectedBookWorldbook(nextId)
  if (result.reason === 'confirmation-required') {
    const confirmed = window.confirm(nextId
      ? tr('换绑世界书将使 {value0} 个旧现场需要重新确认，继续？', { value0: result.preview.affectedAnchorCount })
      : tr('解除关联将保留时间，但移除 {value0} 个现场中的人物与地点引用，继续？', { value0: result.preview.affectedAnchorCount }))
    if (!confirmed) return
    result = await bindSelectedBookWorldbook(nextId, { confirmed: true })
  }
  if (!result.ok) {
    authoringTask.notify(result.reason === 'stale'
      ? tr('书稿已切换，本次关联未写入')
      : nextId ? tr('世界书不可用，已保留原关联') : tr('解除关联失败，已保留原关联'))
    return
  }
  bindingSelectOpen.value = false
}
async function createNewChapter() {
  if (!selectedBookId.value || pendingGhostAdoption.value || wt3ActiveDoc.value) return false
  const created = await chapterCore.createChapter(selectedBookId.value)
  if (!created.ok) {
    authoringTask.notify(tr('新章节保存失败，请检查存储空间'))
    return false
  }
  return selectChapter(created.value.id)
}
async function deleteDirectoryChapters(ids) {
  if (!prepareDirectoryOpen()) return false
  const ordered = [...ids.filter(id => String(id) !== String(selectedChapterId.value)), ...ids.filter(id => String(id) === String(selectedChapterId.value))]
  for (const id of ordered) if (!deleteChapter(id)) return false
  return true
}
function deleteChapter(chapterId) {
  if (pendingGhostAdoption.value || wt3ActiveDoc.value) return false
  const chapter = chapters.value.find((item) => String(item.id) === String(chapterId))
  if (!chapter) return false
  const removed = chapterCore.removeChapter({
    bookId: selectedBookId.value,
    chapterId,
    expectedRevision: chapterCore.revisionOf(chapter)
  })
  if (!removed) {
    authoringTask.notify(tr('删除章节失败，正文未变更'))
    return false
  }
  authoringHistory.removeChapter(chapterId)
  if (selectedChapterId.value === chapterId) {
    selectedChapterId.value = null
    if (chapters.value[0]) selectChapter(chapters.value[0].id)
    else {
      currentChapterTitle.value = ''
      editorContent.value = ''
      markdownContent.value = ''
      clearWritingDocument()
      chapterOutlineItems.value = []
      loadChapterSnapshots(null)
    }
  }
  return true
}
function saveChapters() {
  const book = books.value.find(b => b.id === selectedBookId.value)
  if (book) {
    book.chapters = chapters.value
    book.updatedAt = new Date().toISOString()
    return saveBooks()
  }
  return false
}

function saveCurrentChapter({ preservePageOutline = false, automaticHistory = true } = {}) {
  clearPendingDocumentSaveTimers()
  // Phase 1 防御：探索文档激活期间正文保存管线必须离场；
  // 正常离开路径已由 wt3PersistBeforeLeaving 先清 handle 并恢复章内容。
  if (wt3ActiveDoc.value) return false
  if (!selectedChapterId.value) return false
  const chapter = chapters.value.find(c => c.id === selectedChapterId.value)
  if (!chapter) return false
  const chapterBeforeSave = {
    revision: chapter.revision,
    title: chapter.title,
    editorDocument: chapter.editorDocument,
    editorDocumentSchemaVersion: chapter.editorDocumentSchemaVersion,
    content: chapter.content,
    contentFormat: chapter.contentFormat,
    outlineItems: chapter.outlineItems,
    annotations: chapter.annotations,
    sceneAnchors: chapter.sceneAnchors,
    wordCount: chapter.wordCount,
    updatedAt: chapter.updatedAt
  }
  const expectedRevision = chapterCore.revisionOf(chapter)
  // 页面保存中会重建 editorDocument；先钉住 Core 的并发基准，避免冲突判断失效。
  chapter.revision = expectedRevision
  const book = books.value.find((item) => item.id === selectedBookId.value)
  const previousBookUpdatedAt = book?.updatedAt
  const previousDocument = chapter.editorDocument || null
  chapter.title = currentChapterTitle.value
  syncFromCurrentEditor()
  const nextDocument = persistChapterDocument(chapter, markdownContent.value)
  chapter.outlineItems = normalizeChapterOutlineItems(chapterOutlineItems.value)
  chapterAnnotations.value = reconcileWritingAnnotations(
    chapterAnnotations.value,
    writingDocument.value,
    chapter.id
  )
  chapter.annotations = normalizeWritingAnnotations(chapterAnnotations.value, chapter.id)
  // 锚点随章节数据一起持久化（Task 4）。
  chapter.sceneAnchors = normalizeSceneAnchors(sceneAnchors.value)
  chapter.wordCount = wordCount.value
  chapter.updatedAt = new Date().toISOString()
  const saved = chapterCore.saveChapter({
    bookId: selectedBookId.value,
    chapter,
    expectedRevision,
    preservePageOutline
  })
  if (!saved) {
    Object.assign(chapter, chapterBeforeSave)
    if (book) book.updatedAt = previousBookUpdatedAt
    saveStatus.value = 'error'
    writeCurrentWritingRecoveryDraft()
    return false
  }
  if (saved) rememberPendingObserverNodes(
    chapter.id,
    collectChangedWritingNodes(previousDocument, nextDocument)
  )
  if (saved && previousDocument) {
    const invalidatedUnitIds = collectInvalidatedWritingUnits(previousDocument, nextDocument)
    if (invalidatedUnitIds.length) {
      void gameStore.handleAuthoringProseUndo({
        sourceRefs: invalidatedUnitIds.map((unitId) => `unit:${unitId}`),
        revision: currentDocumentRevision(),
        reason: 'prose-source-removed'
      }).catch(() => {
        authoringObserverWarning.value = normalizeAuthoringFailure({
          phase: 'observer',
          code: 'AUTHORING_OBSERVER_INVALIDATION_FAILED',
          message: tr('正文已保存，旧记忆来源将在稍后刷新'),
          retryable: true
        })
      })
    }
  }
  if (automaticHistory && previousDocument) {
    recordAutomaticHistoryAfterPersist({
      chapterId: chapter.id,
      chapterTitle: chapter.title,
      previousDocument,
      previousMarkdown: chapterBeforeSave.content,
      persistedDocument: nextDocument,
      persistedMarkdown: chapter.content,
      annotations: chapter.annotations
    })
  }
  if (saved && previousDocument) {
    const historyEntries = buildWritingBlockHistoryEntries({
      chapterId: chapter.id,
      chapterTitle: chapter.title,
      previousDocument,
      nextDocument,
      source: 'manual-save'
    })
    if (historyEntries.length) {
      authoringHistory.appendBlockEntries(historyEntries)
      writingBlockHistory.value = authoringHistory.refreshBlockHistory(chapter.id)
    }
  }
  cancelRecoveryDraftSchedule()
  authoringHistory.clearRecovery(chapter.id)
  writingRecoveryDraft.value = null
  saveStatus.value = 'saved'
  return true
}
// 插入分隔线
function insertSeparator() {
  if (activeWritingPane.value === 'dual') {
    if (rejectActiveWritingMutation()) return
    dualPaneRef.value?.runCommand?.('insertDivider')
    return
  }
  if (rejectLockedNotebookMutation()) return
  if (notebookEditorActive.value && notebookEditorRef.value) {
    notebookEditorRef.value.insertDivider()
    return
  }
  const editor = editorRef.value
  if (!editor) return
  const start = editor.selectionStart ?? markdownContent.value.length
  const end = editor.selectionEnd ?? markdownContent.value.length
  const sepText = '—— · ——\n\n'
  markdownContent.value = markdownContent.value.slice(0, start) + sepText + markdownContent.value.slice(end)
  nextTick(() => {
    editor.focus()
    const pos = start + sepText.length
    editor.setSelectionRange(pos, pos)
  })
  syncMarkdownToEditor()
  onContentChange()
}
const generatedNameBatches = new Map()
function currentNameBatchKey() {
  if (nameCategory.value !== 'person') return nameCategory.value
  return [nameCategory.value, nameStyle.value, nameLength.value, nameGender.value, fixedSurname.value.trim()].join(':')
}
function doGenerateName() {
  if (nameEntityBusy.value) return
  activeNameEntityMenu.value = ''
  pendingNameEntityCommand.value = null
  nameEntityConflicts.value = []
  nameEntityNotice.value = ''
  nameEntityNoticeKind.value = ''
  lastNameEntityReceipt.value = null
  const batchKey = currentNameBatchKey()
  const recentBatches = generatedNameBatches.get(batchKey) || []
  const recentValues = [...generatedNameBatches.values()].flat(2)
  const existingNames = (boundWorldbook.value?.entries || []).flatMap((entry) => [entry.name, ...(entry.keys || [])]).filter(Boolean)
  let values = generateWritingNames({
    category: nameCategory.value,
    language: nameStyle.value,
    length: nameLength.value,
    gender: nameGender.value,
    surname: fixedSurname.value,
    exclude: [...recentValues, ...existingNames],
    count: 12
  })
  // 当前分类空间用尽后只清除此筛选组合，不影响其他类型最近十批。
  if (!values.length) {
    generatedNameBatches.delete(batchKey)
    values = generateWritingNames({
      category: nameCategory.value,
      language: nameStyle.value,
      length: nameLength.value,
      gender: nameGender.value,
      surname: fixedSurname.value,
      exclude: existingNames,
      count: 12
    })
  }
  generatedNameBatches.set(batchKey, [...recentBatches, values].slice(-10))
  generatedNames.value = values.map((value) => ({
    value,
    note: ''
  }))
}
function openNameGenerator() {
  showFontPanel.value = false
  closeSearchPanel({ restore: false })
  closeReviewPanel({ restore: false })
  showQuickWords.value = false
  showNameGen.value = true
  doGenerateName()
}
function toggleQuickWords() {
  showFontPanel.value = false
  closeSearchPanel({ restore: false })
  closeReviewPanel({ restore: false })
  showNameGen.value = false
  showQuickWords.value = !showQuickWords.value
}
function toggleQuickWord(id) {
  const key = String(id || '')
  if (!quickWordCatalog.value.some((item) => item.id === key)) return false
  quickWordEnabledIds.value = quickWordEnabledIds.value.includes(key)
    ? quickWordEnabledIds.value.filter((item) => item !== key)
    : [...quickWordEnabledIds.value, key]
  return true
}
function insertQuickWord(value) {
  const insertion = String(value || '')
  if (!insertion || writingCompositionActive.value || dualCompositionActive.value) return false
  if (rejectActiveWritingMutation()) return false
  if (activeWritingPane.value === 'dual') return Boolean(dualPaneRef.value?.runCommand?.('insertText', insertion))
  if (!notebookEditorActive.value || !notebookEditorRef.value) return false
  return Boolean(notebookEditorRef.value.insertText(insertion))
}
function recordQuickWordUse(item) {
  const id = String(item?.id || '')
  const bookId = String(selectedBookId.value || '')
  if (!id || !bookId) return
  const current = quickWordRecentIdsByBook.get(bookId) || []
  quickWordRecentIdsByBook.set(bookId, [id, ...current.filter((candidate) => candidate !== id)].slice(0, 24))
}
function completeQuickWord(item) {
  const value = String(item?.text || '')
  const prefix = quickWordPrefix.value
  if (!prefix || !value.startsWith(prefix)) return false
  const inserted = insertQuickWord(value.slice(prefix.length))
  if (inserted) recordQuickWordUse(item)
  return inserted
}
function closeNameGenerator({ force = false } = {}) {
  if (nameEntityBusy.value && !force) return
  showNameGen.value = false
  activeNameEntityMenu.value = ''
  pendingNameEntityCommand.value = null
  nameEntityConflicts.value = []
  nameEntityNotice.value = ''
  nameEntityNoticeKind.value = ''
}
function nameEntityCategoryLabel(category) {
  return nameCategoryOptions.find((item) => item.value === category)?.label || '设定'
}
function createNameEntitySelection(item) {
  const value = typeof item === 'object' ? item?.value : item
  const rationale = typeof item === 'object' ? item?.note : ''
  return createAuthoringEntitySelection({
    text: value,
    category: nameCategory.value,
    projectId: selectedBookId.value,
    rationale
  })
}
function insertNameEntitySelection(selection) {
  if (!selection || String(selection.projectId || '') !== String(selectedBookId.value || '')) return false
  if (activeWritingPane.value === 'dual') {
    if (rejectActiveWritingMutation()) return false
    if (!dualPaneRef.value?.runCommand?.('insertText', selection.text)) return false
    closeNameGenerator({ force: true })
    generatedNames.value = []
    return true
  }
  if (rejectLockedNotebookMutation()) return false
  if (notebookEditorActive.value && notebookEditorRef.value) {
    if (!notebookEditorRef.value.insertText(selection.text)) return false
    closeNameGenerator({ force: true })
    generatedNames.value = []
    return true
  }
  const editor = editorRef.value
  if (!editor) return false
  const name = selection.text
  const start = editor.selectionStart ?? markdownContent.value.length
  const end = editor.selectionEnd ?? markdownContent.value.length
  markdownContent.value = markdownContent.value.slice(0, start) + name + markdownContent.value.slice(end)
  nextTick(() => {
    editor.focus()
    const pos = start + name.length
    editor.setSelectionRange(pos, pos)
  })
  syncMarkdownToEditor()
  onContentChange()
  closeNameGenerator({ force: true })
  generatedNames.value = []
  return true
}
function selectName(item) {
  return insertNameEntitySelection(createNameEntitySelection(item))
}
function toggleNameEntityMenu(item) {
  if (nameEntityBusy.value) return
  const key = String(item?.value || '')
  activeNameEntityMenu.value = activeNameEntityMenu.value === key ? '' : key
  pendingNameEntityCommand.value = null
  nameEntityConflicts.value = []
  nameEntityNotice.value = ''
  nameEntityNoticeKind.value = ''
  lastNameEntityReceipt.value = null
}
function currentNameEntityTarget() {
  const projectId = String(selectedBookId.value || '')
  const worldbookId = String(selectedBookWorldbookId.value || '')
  if (
    !projectId
    || !worldbookId
    || boundWorldbookSyncing.value
    || !boundWorldbookSyncReady()
    || bookWorldbookStatus.value.status !== 'bound'
    || String(currentBook.value?.id || '') !== projectId
    || String(boundWorldbook.value?.id || '') !== worldbookId
  ) return null
  return { projectId, worldbookId, book: currentBook.value, worldbook: boundWorldbook.value }
}
async function requestNameEntityCreation(item) {
  if (nameEntityBusy.value) return false
  const selection = createNameEntitySelection(item)
  const target = currentNameEntityTarget()
  if (!selection || !target) {
    activeNameEntityMenu.value = ''
    nameEntityNoticeKind.value = 'needs-binding'
    nameEntityNotice.value = boundWorldbookSyncing.value ? tr('正在读取当前书的世界书，请稍后再试') : tr('请先为当前书关联世界书')
    return false
  }
  const command = createAuthoringEntityEntryCommand(selection, target)
  if (!command) {
    nameEntityNoticeKind.value = 'error'
    nameEntityNotice.value = tr('当前书或世界书已经变化，请重新选择名称')
    return false
  }
  const conflicts = findAuthoringEntitySelectionConflicts(selection, target.worldbook)
  if (conflicts.length) {
    activeNameEntityMenu.value = ''
    pendingNameEntityCommand.value = command
    nameEntityConflicts.value = conflicts
    nameEntityNotice.value = ''
    nameEntityNoticeKind.value = ''
    nextTick(() => document.querySelector('.quick-name-conflict')?.scrollIntoView({ block: 'nearest' }))
    return false
  }
  return persistNameEntityCommand(command)
}
async function persistNameEntityCommand(command) {
  if (nameEntityBusy.value || command?.kind !== 'create-worldbook-entry') return false
  const target = currentNameEntityTarget()
  if (!target || target.projectId !== command.projectId || target.worldbookId !== command.worldbookId) {
    nameEntityNoticeKind.value = 'error'
    nameEntityNotice.value = tr('当前书或世界书已经变化，本次没有写入')
    return false
  }
  if (!command.allowDuplicate) {
    const liveConflicts = findAuthoringEntitySelectionConflicts(command.selection, target.worldbook)
    if (liveConflicts.length) {
      pendingNameEntityCommand.value = command
      nameEntityConflicts.value = liveConflicts
      nextTick(() => document.querySelector('.quick-name-conflict')?.scrollIntoView({ block: 'nearest' }))
      return false
    }
  }
  const entryDraft = buildAuthoringEntityEntry(command)
  if (!entryDraft) return false
  nameEntityBusy.value = true
  nameEntityNotice.value = ''
  nameEntityNoticeKind.value = ''
  let entry = null
  let recovered = false
  try {
    entry = await worldStore.addEntry(command.worldbookId, entryDraft)
  } catch (error) {
    // 条目正文写成功、索引保存失败时 addEntry 会抛错。按一次性 selection ID
    // 从持久化快照对账，避免作者重试造成第二个同名条目。
    const snapshot = readWorldbookSnapshot(command.worldbookId)
    entry = (snapshot?.entries || []).find((candidate) => (
      String(candidate?.metadata?.authoringSelectionId || '') === String(command.selection.id)
    )) || null
    recovered = Boolean(entry)
    if (!entry) {
      nameEntityNoticeKind.value = 'error'
      nameEntityNotice.value = error?.message || tr('世界书条目创建失败，请稍后重试')
      nameEntityBusy.value = false
      return false
    }
  }
  const receipt = createAuthoringEntitySelectionReceipt(command, { entry })
  lastNameEntityReceipt.value = receipt
  pendingNameEntityCommand.value = null
  nameEntityConflicts.value = []
  activeNameEntityMenu.value = ''
  const stillCurrent = (
    String(selectedBookId.value || '') === command.projectId
    && String(selectedBookWorldbookId.value || '') === command.worldbookId
    && String(currentBook.value?.id || '') === command.projectId
  )
  let refreshed = false
  if (stillCurrent) {
    try {
      const synced = await syncBookWorldbook(currentBook.value, selectedBookId.value)
      refreshed = Boolean((synced?.entries || []).some((candidate) => String(candidate?.id || '') === String(entry.id)))
    } catch {
      refreshed = false
    }
  }
  nameEntityNoticeKind.value = 'success'
  nameEntityNotice.value = refreshed
    ? tr('已建为{value0}条目{value1}', { value0: nameEntityCategoryLabel(command.selection.entityKind), value1: recovered ? '，写入已恢复' : '' })
    : tr('条目已创建，将在重新打开世界书后显示')
  nameEntityBusy.value = false
  return true
}
function cancelNameEntityConflict() {
  pendingNameEntityCommand.value = null
  nameEntityConflicts.value = []
}
function confirmDuplicateNameEntity() {
  const pending = pendingNameEntityCommand.value
  if (!pending) return false
  const command = createAuthoringEntityEntryCommand(pending.selection, {
    projectId: pending.projectId,
    worldbookId: pending.worldbookId,
    allowDuplicate: true
  })
  return persistNameEntityCommand(command)
}
function reuseNameEntityConflict(conflict) {
  const command = pendingNameEntityCommand.value
  if (!command || !conflict?.entryId) return false
  lastNameEntityReceipt.value = createAuthoringEntitySelectionReceipt(command, {
    entry: { id: conflict.entryId },
    reused: true
  })
  closeNameGenerator({ force: true })
  nextTick(() => openWorldbookMentionDetail(conflict.entryId))
  return true
}
function openCreatedNameEntityEntry() {
  const entryId = lastNameEntityReceipt.value?.entryId
  if (!entryId) return
  closeNameGenerator({ force: true })
  nextTick(() => openWorldbookMentionDetail(entryId))
}
function openNameWorldbookBinding() {
  closeNameGenerator({ force: true })
  nextTick(openBindingSelect)
}
function adjustFontSize(delta) {
  writingTypography.adjustFontSize(delta)
  onContentChange()
}
function toggleNotebookMark(mark) {
  if (rejectActiveWritingMutation()) return
  if (activeWritingPane.value === 'dual') {
    dualPaneRef.value?.runCommand?.('toggleMark', mark)
    return
  }
  if (!notebookEditorRef.value?.toggleMark?.(mark)) return
  nextTick(refreshNotebookCommandAvailability)
}
// 沉浸三件套（P0c）：打字机滚动 / 段落聚焦 / 专注全屏。
// Zen 态联动 AppShell 全局 chrome（body 级类，离开页面时清理）。
watch(() => writingTypography.zen, (zen) => {
  document.body.classList.toggle('is-writing-zen', Boolean(zen))
}, { immediate: true })
function toggleWritingZen() {
  writingTypography.toggleZen()
}
function handleQuickWordDigitKey(event) {
  if (
    event.repeat
    || event.ctrlKey
    || event.metaKey
    || event.altKey
    || event.shiftKey
    || event.getModifierState?.('AltGraph')
    || writingInteractionOwner.value !== 'quick-word'
    || activeQuickWordSelection.value?.empty !== true
    || !/^[1-6]$/.test(String(event.key || ''))
  ) return false
  const editor = event.target?.closest?.('.ProseMirror')
  if (!editor) return false
  const targetsDualPane = Boolean(editor.closest('[data-test="authoring-dual-pane"]'))
  if (targetsDualPane !== (activeWritingPane.value === 'dual')) return false
  const item = quickWordSuggestions.value[Number(event.key) - 1]
  if (!item || !completeQuickWord(item)) return false
  event.preventDefault()
  return true
}
// Zen 下隐藏顶栏/书架/检查器；Esc 或快捷键退出。
function handleWritingFocusKeydown(event) {
  if (!workspaceNavigationController?.ownsKeyboard(event)) return
  if (event.defaultPrevented || isWritingCompositionKey(event)) return
  if (handleQuickWordDigitKey(event)) return
  if (event.key === 'Escape') {
    if (moreMenuOpen.value || showFontPanel.value || showQuickWords.value || showNameGen.value || shelfContextMenu.value.show) {
      event.preventDefault()
      closeMoreMenu()
      showFontPanel.value = false
      showQuickWords.value = false
      showNameGen.value = false
      closeShelfContextMenu()
      return
    }
    if (writingTypography.zen) {
      event.preventDefault()
      writingTypography.toggleZen()
      return
    }
  }
  if (
    event.repeat
    || event.getModifierState?.('AltGraph')
    || !(event.ctrlKey || event.metaKey)
    || !event.altKey
  ) return
  const key = event.key.toLowerCase()
  if (key === 't') {
    event.preventDefault()
    writingTypography.toggleTypewriter()
  } else if (key === 'f') {
    event.preventDefault()
    writingTypography.toggleFocusParagraph()
  } else if (key === 'z') {
    event.preventDefault()
    toggleWritingZen()
  }
}
function captureSelectionAsAsset() {
  if (!canCaptureSelection.value) return
  const snapshot = getWritingSelectionSnapshot()
  if (!snapshot.hasSelection || !selectedChapterId.value) return
  const result = createAssetFromSelection({
    chapterId: selectedChapterId.value,
    content: snapshot.text,
    offset: snapshot.start,
    length: snapshot.end - snapshot.start,
    snippet: snapshot.text,
    projectId: selectedBookId.value || null
  })
  if (!result.ok) {
    quickNoteStatus.value = result.message || '收为素材失败'
    return
  }
  quickNoteStatus.value = '已收为素材'
  assetInboxScope.value = 'current-book'
  assetInboxKind.value = ''
  assetInboxActiveId.value = result.assetId
  openAssetInbox()
}
function applyBackJumpToTextarea(jump) {
  if (notebookEditorActive.value && notebookEditorRef.value) {
    const offset = Math.max(0, Number(jump.offset) || 0)
    const length = Math.max(0, Number(jump.length) || 0)
    const selected = String(markdownContent.value || '').slice(offset, offset + length)
    notebookEditorRef.value.focus()
    if (selected) notebookEditorRef.value.selectText(selected)
    selectedText.value = selected
    syncCursorAndSelection()
    return
  }
  const ta = editorRef.value
  if (!ta) return
  const text = String(ta.value || markdownContent.value || '')
  if (!text) return
  const maxOffset = text.length
  const start = Math.max(0, Math.min(maxOffset, Number(jump.offset) || 0))
  const length = Math.max(0, Number(jump.length) || 0)
  const end = Math.max(start, Math.min(maxOffset, start + length))
  ta.focus()
  try {
    ta.setSelectionRange(start, end)
  } catch {
    return
  }
  const lineHeight = 28
  const targetLine = text.slice(0, start).split('\n').length
  if (typeof ta.scrollTop === 'number') {
    ta.scrollTop = Math.max(0, (targetLine - 3) * lineHeight)
  }
  selectedText.value = text.slice(start, end)
  syncCursorAndSelection()
}
// 一次性 query（selector/insert/session）消费后清空，但保留 bookId/chapterId
// canonical 定位——工作台标签与刷新/深链都依赖这两个键。
function clearTransientQuery() {
  const nextQuery = { ...route.query }
  if (selectedBookId.value) nextQuery.bookId = String(selectedBookId.value)
  if (selectedChapterId.value) nextQuery.chapterId = String(selectedChapterId.value)
  router.replace({ query: nextQuery })
}
function tryApplyPendingBackJump() {
  const jump = pendingBackJump.value
  if (!jump) return
  const chapter = chapters.value.find((item) => item.id === jump.chapterId)
  if (!chapter) {
    pendingBackJump.value = null
    return
  }
  if (selectedChapterId.value !== jump.chapterId) {
    selectChapter(jump.chapterId)
    nextTick(() => nextTick(() => {
      applyBackJumpToTextarea(jump)
      pendingBackJump.value = null
      clearTransientQuery()
    }))
    return
  }
  nextTick(() => {
    applyBackJumpToTextarea(jump)
    pendingBackJump.value = null
    clearTransientQuery()
  })
}
watch(
  () => chapters.value.length,
  () => {
    if (pendingBackJump.value) tryApplyPendingBackJump()
    if (pendingInsertBack.value) tryApplyPendingInsertBack()
  }
)
// Look up a chapter across every book in localStorage so the insert-back
// query can target a chapter that lives outside the currently selected book
// (the user may have left Writing on book B, opened Notes, then jumped back
// to a chapter in book A).
function findChapterAcrossBooks(chapterId) {
  const cid = String(chapterId || '').trim()
  if (!cid) return null
  for (const book of books.value) {
    const chapter = (Array.isArray(book.chapters) ? book.chapters : [])
      .find((c) => c && c.id === cid)
    if (chapter) return { book, chapter }
  }
  return null
}
// Switch the active book to the one containing the given chapter. Used by
// insert-back when the target chapter is not in the currently selected book.
// Mirrors openBook's behavior (saves the current chapter first) but jumps to
// the specified chapter instead of always opening the first one.
function openBookAtChapter(bookId, chapterId) {
  const book = activateBook(bookId)
  if (!book) return false
  chapters.value = book.chapters || []
  if (chapters.value.some((c) => c.id === chapterId)) {
    if (!selectChapter(chapterId)) return false
  } else if (chapters.value.length > 0) {
    if (!selectChapter(chapters.value[0].id)) return false
  }
  return true
}
// Workspace navigation owns URL ↔ selection sync and volatile return state.
// The page retains the actual book/chapter/editor actions passed into it.
workspaceNavigationController = useAuthoringWorkspaceNavigation({
  chapterTitleInput,
  readWorldbook: () => boundWorldbook.value, canInsertSettingName: () => !authoringTaskBusy.value && !writingCompositionActive.value && !knowledgeAssistant.busy.value && !knowledgeAssistant.agentState.value.adoptionBusy,
  router,
  route,
  workspaceTabsStore,
  books,
  chapters,
  selectedBookId,
  selectedChapterId,
  selectedWorldbookId: selectedBookWorldbookId,
  activeWritingUnitId,
  writingDocument,
  notebookEditorRef,
  saveStatus,
  pendingBackJump,
  pendingInsertBack,
  selectBook,
  selectChapter,
  openBookAtChapter, activeDocument: wt3ActiveDoc, openExplorationDocument: openExplorationDoc, notify: message => authoringTask.notify(tr(message)),
  getDocumentRevision: currentDocumentRevision,
  captureScrollState: captureWritingScrollState,
  restoreScrollState: restoreWritingScrollState
})
// W1 (2026-06-27) editor source round-trip: handle ?chapterId=...&insertAssetId=...
// fired by Notes.vue's `insertAssetBackToSource`. Loads the asset, finds the
// chapter (potentially across books), inserts the asset's content at the
// asset's original selectorOffset (or appends at chapter end as fallback),
// saves the chapter, then clears the URL query to prevent re-insertion on
// reload. Silently no-ops if the chapter or asset can't be found.
function performInsertAtChapter(chapter, asset) {
  const content = String(asset?.content || '').trim()
  if (!content) {
    quickNoteStatus.value = '素材内容为空,已取消插入'
    return false
  }
  const currentText = String(markdownContent.value || '')
  const offset = resolveInsertOffset({ chapterText: currentText, asset })
  // If appending at the end and the chapter isn't empty, sandwich the asset
  // with blank lines so the inserted prose reads as a fresh paragraph.
  const needsSeparator = offset === currentText.length && currentText.length > 0
    && !/\n\n$/.test(currentText)
  const insertion = (needsSeparator ? '\n\n' : '') + content + (needsSeparator ? '\n' : '')
  const result = spliceTextAt(currentText, insertion, offset)
  markdownContent.value = result.text
  recordChapterAssetSources([asset], chapter)
  syncMarkdownToEditor()
  onContentChange()
  if (!saveCurrentChapter()) {
    quickNoteStatus.value = '素材已插入稿面但保存失败，请先重试保存'
    return false
  }
  if (editorRef.value) {
    nextTick(() => {
      const ta = editorRef.value
      if (!ta) return
      ta.focus()
      try {
        ta.setSelectionRange(result.insertStart, result.insertEnd)
      } catch {
        // detached node — skip selection highlight, content is still saved
      }
      const lineHeight = 28
      const targetLine = result.text.slice(0, result.insertStart).split('\n').length
      if (typeof ta.scrollTop === 'number') {
        ta.scrollTop = Math.max(0, (targetLine - 3) * lineHeight)
      }
      selectedText.value = result.text.slice(result.insertStart, result.insertEnd)
      syncCursorAndSelection()
    })
  }
  const where = offset === currentText.length ? tr('章节末尾') : tr('偏移 {value0}', { value0: offset })
  quickNoteStatus.value = `已插入素材 · ${asset.title || '未命名'} (${where})`
  return true
}
function tryApplyPendingInsertBack() {
  const ins = pendingInsertBack.value
  if (!ins) return
  const found = findChapterAcrossBooks(ins.chapterId)
  if (!found) {
    // Silently ignore — spec: missing chapter is a no-op, not an error.
    pendingInsertBack.value = null
    clearTransientQuery()
    return
  }
  const { book, chapter } = found
  // Load the asset by id regardless of status; listNarrativeAssets with
  // status=null returns all assets (no status filter applied).
  const asset = listNarrativeAssets({ status: null })
    .find((a) => a && a.id === ins.insertAssetId)
  if (!asset) {
    pendingInsertBack.value = null
    clearTransientQuery()
    quickNoteStatus.value = '素材已被删除,已取消插入'
    return
  }
  const run = () => {
    nextTick(() => nextTick(() => {
      const ok = performInsertAtChapter(chapter, asset)
      pendingInsertBack.value = null
      clearTransientQuery()
      return ok
    }))
  }
  if (selectedBookId.value !== book.id) {
    openBookAtChapter(book.id, chapter.id)
    run()
    return
  }
  if (selectedChapterId.value !== chapter.id) {
    selectChapter(chapter.id)
    run()
    return
  }
  run()
}
function onWritingCompositionEnd() {
  writingAgentHost.notifyCompositionEnd()
}
function onWritingBeforeInput(event) {
  // Teleport 的推演草稿/输入区实际挂在编辑器 widget 内，beforeinput 会沿
  // Editor 根的 capture 监听器经过。中文引号转换只能接管 ProseMirror 正文，
  // 否则在草稿输入引号会 preventDefault 后写进 canonical 正文。
  const eventTarget = event?.target instanceof Element ? event.target : null
  if (!eventTarget?.closest('.ProseMirror') || eventTarget.closest('#authoring-block-gap')) return
  if (['historyUndo', 'historyRedo'].includes(event?.inputType)) {
    const redo = event.inputType === 'historyRedo'
    const ownsHistory = historyInteractionLocked.value
      || (redo
        ? hasGhostAdoptionRedoBoundary.value || hasStructureRedoBoundary.value
        : hasGhostAdoptionUndoBoundary.value || hasStructureUndoBoundary.value)
    if (ownsHistory) {
      event.preventDefault()
      handleNotebookHistoryCommand(redo ? 'redo' : 'undo')
    }
    return
  }
  if (currentBook.value?.manuscriptLanguage === 'en' || (!currentBook.value?.manuscriptLanguage && inferWritingLanguage(getEditorText()) === 'en')) return
  const editor = notebookEditorRef.value
  const selection = editor?.getSelection?.()
  const insertion = buildChineseQuoteInsertion({
    data: event?.data,
    selectedText: selection?.text,
    previousText: selection?.previousText,
    nextText: selection?.nextText,
    from: selection?.from,
    // Safari/iOS 的 final beforeinput 可能已报 isComposing=false，但编辑器
    // 仍处于 compositionend 的 DOMObserver settling 窗口。父层 owner 必须
    // 继续让行，避免智能引号与 IME 最终事务重复写入。
    composing: event?.isComposing || writingCompositionActive.value,
    inputType: event?.inputType
  })
  if (!insertion || !editor) return
  event.preventDefault()
  if (insertion.text && !editor.insertPlainText(insertion.text)) return
  editor.setSelection(insertion.caret, insertion.caret)
}
function onWritingPaste() {
  writingAgentHost.notifyPaste()
}
function handleNotebookScrollOwner(event = {}) {
  // 光标越过视口边缘时浏览器会自动跟随滚动；这仍属于 cursor dwell，
  // 不能把刚排入的联想取消。只有 wheel/touch/滚动条这类显式浏览动作才暂停。
  if (event.source === 'user') writingAgentHost.notifyUserScroll()
}
function onNotebookCompositionChange(active, meta = {}) {
  if (active) {
    writingAgentHost.notifyCompositionStart()
    return
  }
  if (meta?.reason) {
    writingAgentHost.notifyCompositionAborted(meta.reason)
    return
  }
  onWritingCompositionEnd()
}
function onNotebookCommandMenuChange(open) {
  notebookCommandMenuOpen.value = Boolean(open)
  writingAgentHost.notifyCommandMenu(open)
}
// 行内助手的主来源窄接口:落笔处身份(ghost target)、书与光标只在此读一次,
// 调度 payload 与请求快照(getSnapshot)共用,不再各自读 markdownContent/target。
function readWritingAgentSource(cursorPos = copilotCursorPos.value) {
  const target = currentGhostTarget({ caret: cursorPos })
  const book = books.value.find((item) => String(item.id) === String(target.projectId))
  return { cursorPos, target, book }
}
function buildPassiveAgentInput(cursorPos) {
  const { target, book } = readWritingAgentSource(cursorPos)
  const currentNodeText = notebookEditorActive.value
    ? String(notebookSelection.value?.currentNodeText || '')
    : getWritingParagraphSnapshot(cursorPos).text
  return {
    content: markdownContent.value,
    cursorPos,
    bookId: target.projectId,
    bookTitle: book?.title || '',
    chapterTitle: currentChapterTitle.value,
    documentRole: target.role,
    documentId: target.documentId,
    chapterId: target.chapterId,
    documentRevision: target.documentRevision,
    unitId: target.unitId,
    unitRevision: target.unitRevision,
    nodeId: target.nodeId,
    nodeRevision: target.nodeRevision,
    editorFocused: notebookEditorRef.value?.hasEditorFocus?.() !== false,
    hasSelection: Boolean(selectedText.value),
    currentNodeEmpty: !currentNodeText.trim()
  }
}
function readLiveWritingCursorSnapshot() {
  if (notebookEditorActive.value) {
    const snapshot = readLiveWritingSelectionSnapshot()
    return { end: snapshot.end, text: snapshot.text }
  }
  const editor = editorRef.value
  if (!editor || typeof editor.selectionStart !== 'number') {
    return { end: copilotCursorPos.value, text: selectedText.value }
  }
  const text = markdownContent.value || ''
  const selectionStart = Math.max(0, Math.min(text.length, Math.min(editor.selectionStart, editor.selectionEnd ?? editor.selectionStart)))
  const selectionEnd = Math.max(0, Math.min(text.length, Math.max(editor.selectionStart, editor.selectionEnd ?? editor.selectionStart)))
  const nextCursor = Math.max(0, Math.min(text.length, editor.selectionStart))
  return {
    end: nextCursor,
    text: selectionEnd > selectionStart ? text.slice(selectionStart, selectionEnd) : ''
  }
}
// 光标同步与工具栏选区状态的页面耦合点;调度/取消决策不再进页面。
function syncCursorAndSelection(options = {}) {
  const snapshot = writingAgentHost.syncCursor(options)
  selectedText.value = snapshot.text
  return snapshot
}
function acceptWritingSuggestion(mode = 'all') {
  if (notebookEditorActive.value && notebookEditorRef.value) {
    const inserted = writingAgentPeek(mode)
    if (!inserted) return
    // inline 采纳会成为新的 history 顶层事务；此前长推演/authoring 回执
    // 从此不再能安全地驱动 scene/outline 回滚。两个接缝由现有原子历史
    // owner 在此显式执行,插入→信任 consume→不符回退的顺序契约在
    // host.commitAdoption 内保持。
    const outcome = writingAgentHost.commitAdoption(mode, inserted, {
      editor: notebookEditorRef.value,
      beforeInsert: () => {
        clearNotebookAtomicRedoHistory()
        authoringTask.invalidateReceipt()
      },
      onAdopted: () => {
      },
      afterSync: () => {
        syncCursorAndSelection()
      }
    })
    if (outcome === 'uncertain') {
      authoringTask.notify(tr('采纳结果未确认，请检查正文；可用撤销核对'))
    }
    return
  }
  const editor = editorRef.value
  if (editor) {
    syncCursorAndSelection()
  }
  const result = writingAgentAccept(
    markdownContent.value,
    copilotCursorPos.value,
    mode
  )
  if (!result) return
  markdownContent.value = result.content
  if (editor) {
    editor.value = result.content
    editorHistory.push(editor)
  }
  syncMarkdownToEditor()
  onContentChange()
  nextTick(() => {
    if (notebookEditorActive.value && notebookEditorRef.value) {
      notebookEditorRef.value.focus()
      syncCursorAndSelection()
      return
    }
    if (editorRef.value) {
      editorRef.value.setSelectionRange(result.newCursorPos, result.newCursorPos)
      editorRef.value.focus()
      syncCursorAndSelection()
    }
  })
}
function retryCopilotSuggestion() {
  syncCursorAndSelection()
  if (copilotManualTrigger() === false) return
  nextTick(() => {
    if (notebookEditorActive.value) notebookEditorRef.value?.focus()
    else editorRef.value?.focus()
  })
}
function onNotebookReady() {
  scheduleAnnotationLayout()
  nextTick(refreshNotebookCommandAvailability)
}
function clampContextMenuPosition() {
  const placement = clampWorkspaceMenuPosition(contextMenuRef.value, contextMenu.value)
  if (placement) Object.assign(contextMenu.value, placement)
}

function handleContextMenuViewportChange() {
  if (contextMenu.value.show) nextTick(clampContextMenuPosition)
}
function contextMenuKeyboardItems() {
  return Array.from(contextMenuRef.value?.querySelectorAll?.('.ctx-item:not(:disabled)') || [])
}
function focusContextMenuItem(index = 0) {
  const items = contextMenuKeyboardItems()
  if (!items.length) {
    contextMenuRef.value?.focus?.({ preventScroll: true })
    return false
  }
  const safeIndex = (index + items.length) % items.length
  items[safeIndex]?.focus?.({ preventScroll: true })
  return true
}
function closeContextMenuFromKeyboard() {
  if (!contextMenu.value.show) return
  const snapshot = { ...contextMenu.value }
  contextMenu.value.show = false
  // 同步恢复：nextTick 恢复有一个“焦点在 BODY”的空窗期，journey/用户
  // 在这个窗口内快照或按键都会丢失焦点。restoreContextMenuTarget 内部
  // 的 restoreSelectionBookmark → view.focus() 已经是同步操作。
  if (!restoreContextMenuTarget(snapshot)) return
  notebookEditorRef.value?.focus?.({ scrollIntoView: false })
}
function handleContextMenuKeydown(event) {
  if (!workspaceNavigationController?.ownsKeyboard(event)) return
  if (!contextMenu.value.show || isWritingCompositionKey(event)) return
  const items = contextMenuKeyboardItems()
  const currentIndex = items.indexOf(document.activeElement)
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    closeContextMenuFromKeyboard()
    return
  }
  if (['ArrowDown', 'ArrowUp', 'Home', 'End', 'Tab'].includes(event.key)) {
    event.preventDefault()
    event.stopPropagation()
    if (!items.length) return
    if (event.key === 'Home') return void focusContextMenuItem(0)
    if (event.key === 'End') return void focusContextMenuItem(items.length - 1)
    const direction = event.key === 'ArrowUp' || (event.key === 'Tab' && event.shiftKey) ? -1 : 1
    focusContextMenuItem((currentIndex < 0 ? (direction > 0 ? -1 : 0) : currentIndex) + direction)
    return
  }
  // 菜单显示时键盘 owner 必须是菜单。即使浏览器/测试环境没有及时把
  // focus 移到按钮，也不能让 Backspace、正文字符或 Ctrl/Cmd+Z 穿透到
  // 仍保存着旧 selection 的 ProseMirror。
  if (!contextMenuRef.value?.contains?.(event.target)) {
    event.preventDefault()
    event.stopPropagation()
    focusContextMenuItem(0)
    return
  }
  const commandKey = (event.ctrlKey || event.metaKey) && ['z', 'y', 'x', 'v'].includes(event.key.toLowerCase())
  if (commandKey || ['Backspace', 'Delete'].includes(event.key)) {
    event.preventDefault()
    event.stopPropagation()
  }
}
async function readClipboardContent() {
  if (writingTypography.pasteWithFormatting && navigator.clipboard.read) {
    const items = await navigator.clipboard.read()
    for (const item of items) {
      if (item.types.includes('text/html')) return { html: await (await item.getType('text/html')).text() }
    }
  }
  return { text: await navigator.clipboard.readText() }
}
function restoreContextMenuTarget(snapshot, { requireCurrentDocument = true, scrollIntoView = false } = {}) {
  const revisionStale = requireCurrentDocument
    && String(snapshot?.documentRevision || '') !== String(currentDocumentRevision())
  if (revisionStale) {
    notebookEditorRef.value?.focus?.({ scrollIntoView: false })
    authoringTask.notify(tr('正文已变化，请在目标位置重新打开菜单'))
    return false
  }
  if (!snapshot?.selectionBookmark) {
    // 无选区书签时至少归还焦点，不能让 Esc 关菜单后焦点留在浮层/BODY 上。
    notebookEditorRef.value?.focus?.({ scrollIntoView: false })
    return true
  }
  const restored = notebookEditorRef.value?.restoreSelectionBookmark?.(snapshot.selectionBookmark, { scrollIntoView })
  if (!restored) {
    // 书签 resolve 失败（文档结构变了）也归还焦点。
    notebookEditorRef.value?.focus?.({ scrollIntoView: false })
    authoringTask.notify(tr('原选区已失效，请重新选择后操作'))
    return false
  }
  return true
}
function restoreEditorAfterContextMenu(snapshot) {
  const restored = restoreContextMenuTarget(snapshot, { scrollIntoView: false })
  nextTick(() => notebookEditorRef.value?.focus?.({ scrollIntoView: false }))
  return restored
}
function showContextMenu(e, meta = {}) {
  if (editorMode.value !== 'wysiwyg' || !notebookEditorRef.value) return
  writingAgentHost.notifyContextMenuOpen()
  notebookEditorRef.value.closeCommandMenu?.()
  notebookCommandMenuOpen.value = false
  const selection = notebookEditorRef.value.getSelection?.() || {}
  selectedText.value = String(selection.text || '')
  const availability = refreshNotebookCommandAvailability()
  const body = document.body
  const cssZoom = Number.parseFloat(window.getComputedStyle(body).zoom) || 1
  const transformedScale = body?.offsetWidth > 0
    ? body.getBoundingClientRect().width / body.offsetWidth
    : 1
  const scale = Math.max(0.1, cssZoom !== 1 ? cssZoom : (transformedScale || 1))
  const keyboardAnchor = meta?.keyboardTriggered ? meta.anchorRect : null
  const anchorX = Number(keyboardAnchor?.left ?? e.clientX ?? 0)
  const anchorY = Number(keyboardAnchor?.bottom ?? e.clientY ?? 0)
  contextMenu.value = {
    show: true,
    x: Math.round(anchorX / scale),
    y: Math.round(anchorY / scale),
    anchorX,
    anchorY,
    maxHeight: 480,
    selectionBookmark: notebookEditorRef.value.captureSelectionBookmark?.() || null,
    selectedText: String(selection.text || ''),
    documentRevision: currentDocumentRevision(),
    availability: { ...availability }
  }
  notebookEditorRef.value.blur?.()
  nextTick(() => {
    clampContextMenuPosition()
    focusContextMenuItem(0)
  })
}
async function ctxAction(action) {
  if (editorMode.value !== 'wysiwyg' || !notebookEditorRef.value) return false
  const snapshot = { ...contextMenu.value }
  contextMenu.value.show = false
  const mutatesDocument = ['undo', 'redo', 'delete', 'clearMarks', 'cut', 'paste', 'splitUnit', 'mergePreviousUnit', 'mergeNextUnit', 'moveUnitUp', 'moveUnitDown'].includes(action)
  if (mutatesDocument && rejectLockedNotebookMutation()) {
    restoreEditorAfterContextMenu(snapshot)
    return false
  }
  if (action === 'addForbiddenWord') { const word = forbiddenWordFromSelection(snapshot.selectedText); const saved = word && (await saveBookPersonalization(String(selectedBookId.value), { addWord: word })).ok; authoringTask.notify(tr(saved ? '已加入本书禁用词' : '禁用词未保存')); restoreEditorAfterContextMenu(snapshot); return saved }
  const availabilityKey = action === 'delete' ? 'deleteSelection' : action
  if (
    ['cut', 'copy', 'paste', 'delete'].includes(action)
    && !snapshot.availability?.[availabilityKey]
  ) {
    restoreEditorAfterContextMenu(snapshot)
    return false
  }
  try {
    if (action === 'copy' || action === 'cut') {
      if (!restoreContextMenuTarget(snapshot)) return false
      if (!document.execCommand?.('copy')) {
        const content = notebookEditorRef.value.selectionClipboardContent()
        if (!content) return false
        if (content.html && navigator.clipboard.write && globalThis.ClipboardItem) {
          await navigator.clipboard.write([new ClipboardItem({ 'text/plain': new Blob([content.text], { type: 'text/plain' }), 'text/html': new Blob([content.html], { type: 'text/html' }) })])
        } else await navigator.clipboard.writeText(content.text)
        if (action === 'cut' && !restoreContextMenuTarget(snapshot)) return false
      }
      return action === 'copy' || Boolean(notebookEditorRef.value.deleteSelection?.())
    }
    if (action === 'paste') {
      if (globalThis.pinaxDesktop?.pasteIntoEditor) {
        if (!restoreContextMenuTarget(snapshot)) return false
        return await globalThis.pinaxDesktop.pasteIntoEditor()
      }
      const content = await readClipboardContent()
      if (!restoreContextMenuTarget(snapshot)) return false
      return Boolean(notebookEditorRef.value.pasteClipboardContent?.(content))
    }
  } catch {
    authoringTask.notify(action === 'paste'
      ? tr('浏览器未允许读取剪贴板，请使用系统粘贴快捷键')
      : tr('复制到剪贴板失败，请使用系统快捷键'))
    restoreEditorAfterContextMenu(snapshot)
    return false
  }
  if (action === 'undo') return undoNotebookEdit()
  if (action === 'redo') return redoNotebookEdit()
  if (action === 'selectAll') return Boolean(notebookEditorRef.value.selectAll?.())
  if (!restoreContextMenuTarget(snapshot)) return false
  if (action === 'reviewBlock') { freezeReviewSource(); openReviewPanel({ goalMode: true }); return openInspectorTool('ai') }
  if (action === 'imageBlock') return openIllustrator()
  if (action === 'clearMarks') return Boolean(notebookEditorRef.value.clearMarks?.())
  if (action === 'delete') return Boolean(notebookEditorRef.value.deleteSelection?.())
  if (action === 'splitUnit') return Boolean(notebookEditorRef.value.splitWritingUnit?.())
  if (action === 'mergePreviousUnit') return Boolean(notebookEditorRef.value.mergeWritingUnit?.('previous'))
  if (action === 'mergeNextUnit') return Boolean(notebookEditorRef.value.mergeWritingUnit?.('next'))
  if (action === 'moveUnitUp') return Boolean(notebookEditorRef.value.moveWritingUnit?.('up'))
  if (action === 'moveUnitDown') return Boolean(notebookEditorRef.value.moveWritingUnit?.('down'))
  return false
}
function getEditorText() {
  return markdownToPlainText(markdownContent.value || '')
}
function onNotebookMarkdown(markdown) {
  markdownContent.value = String(markdown || '')
  editorContent.value = markdownToHtml(markdownContent.value)
  onContentChange()
}
function onNotebookSelectionChange(selection) {
  const transactionOwned = writingAgentHost.isAdoptionInFlight() || isApplyingAtomicNotebookHistory()
  notebookSelection.value = selection
  if (!transactionOwned && !blockAdoptionBusy.value) clearAdoptionImpact()
  if (!transactionOwned && !authoringTaskBusy.value && !sceneLaboratory.open && !interventionComposer.open) {
    const target = blockComposer.target
    const movedFromUnsubmittedComposer = blockComposer.open && !blockPreview.value && target && selection?.unitId && (
      String(selection.unitId) !== String(target.unitId)
      || String(selection.nodeId) !== String(target.nodeId)
      || Number(selection.cursorLocalOffset) !== Number(target.cursorLocalOffset)
    )
    if (movedFromUnsubmittedComposer && !blockComposer.staleResult) abandonBlockComposer({ restoreSelection: false })
    else blockWorkflow.followSelection(selection)
  }
  if (inspectorOpen.value && activeInspectorTool.value === 'ai' && activeWritingPane.value === 'main') {
    const currentInvocation = captureMainKnowledgeAssistantInvocation()
    if (currentInvocation) knowledgeAssistantInvocation.value = currentInvocation
  }
  notebookSelectionScrollTop = document.querySelector('.wall__dossier-scroll')?.scrollTop || 0
  const hasSelectionText = Boolean(selection?.text)
  const selectionSnapshot = writingAgentHost.handleSelectionMoved({ transactionOwned, hasSelectionText })
  selectedText.value = selectionSnapshot.text
  hasSelection.value = hasSelectionText
  refreshNotebookCommandAvailability()
  writingAgentHost.scheduleCursorDwell({ transactionOwned, hasSelectionText, snapshot: selectionSnapshot })
  positionSelectionActions(selection)
  if (annotationComposerOpen.value && selection?.text) {
    annotationComposerContext.value = getAnnotationSelectionContext()
    scheduleAnnotationLayout()
  }
  const selectedNodeId = selection?.nodeId
  if (!inspectorPinned.value && selectedNodeId) {
    activeAnnotationId.value = activeEditorAnnotations.value.find((annotation) => (
      annotation.target?.nodeId === selectedNodeId && annotation.status === 'open'
    ))?.id || null
  }
}
function positionSelectionActions(selection) {
  // 画师是覆盖整个写作工作台的 modal owner。编辑器在失焦和图片加载时
  // 仍可能补发 selectionchange；这些迟到事件不能让正文浮条穿透到画师上层。
  if (illustratorBlocking.value || !directoryHost.state.primaryVisible || assistantWorkspace.expanded.value) {
    hideSelectionActions()
    return
  }
  if (selection?.text?.trim() && selection.cursorRect) {
    const rect = selection.cursorRect
    if (rect.bottom <= rect.top || rect.bottom < 0 || rect.top > window.innerHeight || rect.right < 0 || rect.left > window.innerWidth) {
      hideSelectionActions()
      return
    }
    selectionActionsVisible.value = true
    // 浮条宽度随按钮集合变化（B/I/分隔线加入后远超旧估宽）；
    // 先渲染再实测 offsetWidth/Height，交给 resolver 按缩放做视口钳制。
    nextTick(() => {
      if (illustratorBlocking.value || !directoryHost.state.primaryVisible || assistantWorkspace.expanded.value) {
        hideSelectionActions()
        return
      }
      const bar = document.querySelector('.writing-selection-actions')
      const bodyZoom = writingUiScale()
      const measuredWidth = Math.max(166, Number(bar?.offsetWidth) || 340)
      const measuredHeight = Math.max(34, Number(bar?.offsetHeight) || 36)
      const manuscriptRect = writingMainRef.value?.querySelector?.('.wall__dossier')?.getBoundingClientRect?.()
      const position = resolveSelectionActionPosition(rect, {
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        width: measuredWidth,
        height: measuredHeight,
        scale: bodyZoom,
        containerLeft: manuscriptRect?.left,
        containerRight: manuscriptRect?.right,
        containerTop: manuscriptRect?.top,
        containerBottom: manuscriptRect?.bottom
      })
      if (position) {
        selectionToolbarStyle.value = {
          top: `${position.top}px`,
          left: `${position.left}px`
        }
        selectionActionsVisible.value = true
      }
    })
  } else {
    hideSelectionActions()
  }
}
function handleWritingWorkspaceScroll(event) {
  const scrollTarget = event?.target instanceof Element ? event.target : null
  if (scrollTarget && contextMenuRef.value?.contains?.(scrollTarget)) return
  // fixed 菜单绑定的是打开瞬间的 bookmark；视口滚动后继续悬浮会伪装成
  // 当前屏幕目标，实际却修改已离屏旧段。任何 owner 滚动都先关闭它。
  if (contextMenu.value.show) contextMenu.value.show = false
  positionSelectionActions(notebookEditorRef.value?.getSelection?.())
  scheduleAnnotationLayout()
}
function hideSelectionActions() {
  selectionActionsVisible.value = false
}
function dismissSelectionActions(event) {
  const target = event.target instanceof Element ? event.target : null
  // U03：搜索面板内的点击（含关闭）不视为"放弃选区"——面板关闭后如果
  // 定位产生的文字选区仍在编辑器内，浮条应恢复可操作。
  if (target?.closest('.writing-selection-actions, .writing-notebook-editor__surface, [data-test="authoring-search-panel"]')) return
  hideSelectionActions()
}
function openAnnotationFromSelectionMenu() {
  hideSelectionActions()
  openAnnotationInspector()
}
function captureSelectionFromMenu() {
  hideSelectionActions()
  captureSelectionAsAsset()
}

const quickAiRewriteInstructions = {
  'ai-rewrite-previous': '改写上一段，保持事实、视角和人物语气不变，改善句式、节奏与上下文衔接。',
  'ai-expand-previous': '扩写上一段，补足必要动作、感官和因果信息，不添加无依据的新设定，不重复已有描写。',
  'ai-shorten-previous': '精简上一段，删除重复解释、弱信息和拖沓动作，保留关键事实、人物语气与必要意象。'
}
async function handleNotebookWritingCommand(command = {}) {
  if (command.id === 'ai-continue') {
    openBlockComposer({ ...notebookSelection.value, ...command })
    return
  }
  if (command.id === 'ai-review-chapter') {
    freezeReviewSource()
    openReviewPanel()
    return
  }
  const instruction = quickAiRewriteInstructions[command.id]
  const previousNode = command.previousNode
  const previousNodeId = previousNode?.nodeId
  if (!instruction || !previousNodeId || !String(previousNode.text || '').trim()) {
    quickNoteStatus.value = '上一段没有可交给 AI 修改的正文。'
    return
  }
  const target = getNodeRewriteTarget(previousNodeId)
  if (!target?.text?.trim()) {
    quickNoteStatus.value = '无法定位上一段，请把光标放回正文后重试。'
    return
  }
  resetRewriteState()
  const context = buildFullNodeAnnotationContext(target)
  const annotation = addAnnotation({
    context,
    body: instruction,
    kind: 'comment'
  })
  if (!annotation) return
  if (!openInspectorTool('annotations', { baseView: 'comments' })) return
  rewriteInstruction.value = instruction
  rewriteTarget.value = { ...target, annotationId: annotation.id }
  onContentChange()
  await nextTick()
  scheduleAnnotationLayout()
  await generateRewriteCandidates(rewriteTarget.value)
}
function openAnnotationInspector() {
  const context = getAnnotationSelectionContext()
  const scrollState = captureWritingScrollState()
  if (!openInspectorTool('annotations', { baseView: 'comments' })) return
  if (!selectedText.value.trim() || !context) {
    quickNoteStatus.value = '先选中需要批注的文字'
    return
  }
  annotationComposerContext.value = context
  annotationComposerOpen.value = true
  activeAnnotationId.value = null
  nextTick(() => requestAnimationFrame(() => {
    refreshAnnotationLayout()
    scheduleAnnotationLayout()
    document.querySelector('.writing-annotation-composer textarea')?.focus({ preventScroll: true })
    restoreWritingScrollState(scrollState)
  }))
}
function handleInlineAnnotationClick(annotationId) {
  const annotation = activeEditorAnnotations.value.find((item) => item.id === annotationId)
  if (annotation) locateAnnotation(annotation)
}
function openWorldbookMentionDetail(entryId) {
  if (!entryId) return
  inspectorWorldbookEntryId.value = ''
  if (!openInspectorTool('worldbook')) return
  const scope = activeDocumentSaveScopeKey()
  nextTick(() => {
    if (activeDocumentSaveScopeKey() === scope) inspectorWorldbookEntryId.value = String(entryId)
  })
}
function getWritingNodeText(node) {
  return (node?.content || []).map((item) => item?.text || '').join('')
}
function getWritingNodeById(nodeId) {
  if (!nodeId) return null
  return (writingDocument.value?.content || [])
    .flatMap((unit) => unit?.content || [])
    .find((node) => node?.attrs?.nodeId === nodeId) || null
}
function getWritingUnitByNodeId(nodeId) {
  return (writingDocument.value?.content || [])
    .find((unit) => (unit.content || []).some((node) => node?.attrs?.nodeId === nodeId)) || null
}
function buildRewriteSelectionNodes(startNodeId, endNodeId, selection) {
  const descriptors = getCurrentWritingNodeDescriptors()
  const startIndex = descriptors.findIndex((node) => node.nodeId === startNodeId)
  const endIndex = descriptors.findIndex((node) => node.nodeId === endNodeId)
  if (startIndex < 0 || endIndex < startIndex) return []
  const notebook = notebookEditorActive.value && notebookSelection.value === selection
  const startEditorNode = notebookEditorRef.value?.findNodeRange?.(startNodeId)
  const endEditorNode = notebookEditorRef.value?.findNodeRange?.(endNodeId)
  const first = descriptors[startIndex]
  const last = descriptors[endIndex]
  const startOffset = notebook
    ? Math.max(0, Number(selection.from || startEditorNode?.from || 0) - Number(startEditorNode?.from || 0))
    : Math.max(0, Number(selection.start || 0) - first.start)
  const endOffset = notebook
    ? Math.max(0, Number(selection.to || endEditorNode?.from || 0) - Number(endEditorNode?.from || 0))
    : Math.max(0, Number(selection.end || 0) - last.start)
  return descriptors.slice(startIndex, endIndex + 1).map((node, index, selectedNodes) => {
    const isFirst = index === 0
    const isLast = index === selectedNodes.length - 1
    const localStart = isFirst ? Math.min(startOffset, node.text.length) : 0
    const localEnd = isLast ? Math.min(endOffset, node.text.length) : node.text.length
    const targetRange = {
      start: node.start + localStart,
      end: node.start + Math.max(localStart, localEnd)
    }
    let editorRange = null
    if (notebook) {
      const editorNode = notebookEditorRef.value?.findNodeRange?.(node.nodeId)
      if (editorNode) {
        editorRange = {
          from: isFirst ? editorNode.from + localStart : editorNode.from,
          to: isLast ? editorNode.from + Math.max(localStart, localEnd) : editorNode.to
        }
      }
    }
    return {
      unitId: node.unitId,
      unitRevision: Number(node.unitRevision || 0),
      nodeId: node.nodeId,
      nodeRevision: Number(node.nodeRevision || 0),
      text: node.text.slice(localStart, localEnd),
      baseText: node.text.slice(localStart, localEnd),
      range: targetRange,
      editorRange,
      startOffset: localStart,
      endOffset: localEnd
    }
  })
}
function getCurrentRewriteTarget() {
  if (!selectedChapterId.value) return null
  const selection = readLiveWritingSelectionSnapshot()
  const block = getWritingBlockAtPosition(selection.start, markdownContent.value)
  if (!block?.nodeId) return null
  if (selection.hasSelection && selection.text.trim()) {
    const notebookRange = notebookEditorActive.value ? notebookSelection.value : null
    const startNodeId = notebookRange?.startNodeId || selection.nodeId || block.nodeId
    const endNodeId = notebookRange?.endNodeId || getWritingBlockAtPosition(Math.max(selection.start, selection.end - 1), markdownContent.value)?.nodeId || startNodeId
    if (startNodeId && endNodeId && startNodeId !== endNodeId) {
      const nodes = buildRewriteSelectionNodes(startNodeId, endNodeId, notebookRange || selection)
      if (nodes.length > 1) {
        return {
          kind: 'multi-selection',
          chapterId: selectedChapterId.value,
          unitId: nodes[0].unitId,
          unitRevision: nodes[0].unitRevision,
          nodeId: startNodeId,
          nodeIds: nodes.map((item) => item.nodeId),
          text: selection.text,
          nodes,
          range: { start: nodes[0].range.start, end: nodes[nodes.length - 1].range.end },
          editorRange: null,
          documentRevision: Number(writingDocument.value?.revision || 0)
        }
      }
    }
    const editorNode = startNodeId === endNodeId
      ? notebookEditorRef.value?.findNodeRange?.(startNodeId)
      : null
    const startOffset = editorNode && Number.isFinite(Number(selection.editorFrom))
      ? Math.max(0, Number(selection.editorFrom) - Number(editorNode.from || 0))
      : null
    const endOffset = editorNode && Number.isFinite(Number(selection.editorTo))
      ? Math.max(startOffset || 0, Number(selection.editorTo) - Number(editorNode.from || 0))
      : null
    return {
      kind: 'selection',
      chapterId: selectedChapterId.value,
      unitId: selection.unitId || block.unitId,
      unitRevision: Number(selection.unitRevision ?? block.unitRevision ?? 0),
      nodeId: startNodeId,
      nodeRevision: Number(selection.nodeRevision ?? block.nodeRevision ?? 0),
      text: selection.text,
      range: { start: selection.start, end: selection.end },
      editorRange: Number.isFinite(Number(selection.editorFrom)) && Number.isFinite(Number(selection.editorTo))
        ? { from: Number(selection.editorFrom), to: Number(selection.editorTo) }
        : null,
      startOffset,
      endOffset,
      documentRevision: Number(writingDocument.value?.revision || 0)
    }
  }
  return {
    kind: 'block',
    chapterId: selectedChapterId.value,
    unitId: block.unitId,
    unitRevision: Number(block.unitRevision || 0),
    nodeId: block.nodeId,
    nodeRevision: Number(block.nodeRevision || 0),
    text: block.text,
    range: { start: block.start, end: block.end },
    editorRange: null,
    documentRevision: currentDocumentRevision()
  }
}
function getNodeRewriteTarget(nodeId) {
  if (!selectedChapterId.value || !nodeId) return null
  const node = getCurrentWritingNodeDescriptors().find((item) => item.nodeId === nodeId)
  if (!node) return null
  return {
    kind: 'block',
    chapterId: selectedChapterId.value,
    unitId: node.unitId,
    unitRevision: Number(node.unitRevision || 0),
    nodeId: node.nodeId,
    nodeRevision: Number(node.nodeRevision || 0),
    text: node.text,
    range: { start: node.start, end: node.end },
    editorRange: null,
    documentRevision: Number(writingDocument.value?.revision || 0)
  }
}
function getRewriteTargetFromAnnotation(annotation) {
  if (!annotation || !selectedChapterId.value) return null
  const resolved = resolveWritingAnnotation(annotation, writingDocument.value)
  if (!resolved || resolved.status === 'orphaned') return null
  const startNodeId = resolved.range?.start?.nodeId || resolved.target?.nodeId
  const endNodeId = resolved.range?.end?.nodeId || startNodeId
  if (!startNodeId || startNodeId !== endNodeId) return null
  const node = getWritingNodeById(startNodeId)
  const unit = getWritingUnitByNodeId(startNodeId)
  const nodeText = getWritingNodeText(node)
  const rawStart = resolved.range?.start?.offset ?? resolved.selector?.start
  const rawEnd = resolved.range?.end?.offset ?? resolved.selector?.end
  if (!Number.isFinite(Number(rawStart)) || !Number.isFinite(Number(rawEnd))) return null
  const startOffset = Math.max(0, Math.min(nodeText.length, Number(rawStart)))
  const endOffset = Math.max(startOffset, Math.min(nodeText.length, Number(rawEnd)))
  if (startOffset === 0 && endOffset === nodeText.length) {
    return getNodeRewriteTarget(startNodeId)
  }
  const start = getWritingMarkdownPosition(writingDocument.value, startNodeId, startOffset)
  const end = getWritingMarkdownPosition(writingDocument.value, startNodeId, endOffset)
  const editorNode = notebookEditorRef.value?.findNodeRange?.(startNodeId)
  return {
    kind: 'selection',
    chapterId: selectedChapterId.value,
    unitId: unit?.attrs?.unitId || resolved.target?.unitId || null,
    unitRevision: Number(unit?.attrs?.unitRevision ?? resolved.target?.unitRevision ?? 0),
    nodeId: startNodeId,
    nodeRevision: Number(node?.attrs?.nodeRevision ?? 0),
    text: nodeText.slice(startOffset, endOffset),
    range: Number.isFinite(start) && Number.isFinite(end)
      ? { start, end }
      : null,
    editorRange: editorNode
      ? { from: editorNode.from + startOffset, to: editorNode.from + endOffset }
      : null,
    startOffset,
    endOffset,
    documentRevision: Number(writingDocument.value?.revision || 0)
  }
}
function getCurrentRewriteComparison(targetOverride = null) {
  const target = targetOverride || rewriteTarget.value
  return compareWritingRewriteTarget({ document: writingDocument.value, target, chapterId: selectedChapterId.value, markdown: markdownContent.value })
}
function buildDualReviewRewriteTarget(invocation, finding) {
  const source = dualPaneRef.value?.captureReviewSource?.()
  if (!source || String(source.documentId) !== String(invocation?.documentId)) return null
  return buildAuthoringReviewRewriteTarget(source, finding)
}
function getDualRewriteComparison(target) {
  const source = dualPaneRef.value?.captureReviewSource?.()
  return compareAuthoringReviewRewriteTarget(source, target)
}
function commitDualRewriteCandidate(candidate, target) {
  if (dualPaneRef.value?.prepareClose?.() === false) return { ok: false, message: tr('副栏原文保存失败，尚未采用候选。') }
  const source = dualPaneRef.value?.captureReviewSource?.()
  if (!source || String(source.documentId) !== String(target.documentId)) return { ok: false, stale: true, message: tr('副栏原文已经变化，请重新审稿。') }
  if (!recordDestructiveWritingProtection({ ...source, operation: 'review-rewrite', transactionId: candidate.id })) {
    return { ok: false, message: tr('无法保存改写前版本，正文没有变化。') }
  }
  const patches = candidate.patches || [{
    nodeId: target.nodeId,
    range: { startOffset: target.startOffset, endOffset: target.endOffset },
    baseText: target.text,
    replacement: candidate.text
  }]
  if (dualPaneRef.value?.replaceReviewRanges?.(patches) !== true) return { ok: false, stale: true, message: tr('副栏没有接受这次修改，请重新审稿。') }
  reviewRewriteSavePending.value = dualPaneRef.value?.prepareClose?.() === false
  if (reviewRewriteSavePending.value) authoringTask.notify(tr('改写已进入副栏，但保存失败；请在审稿结果中重试保存'))
  return { ok: true }
}
function commitRewriteCandidate(candidate, target) {
  if (rejectLockedNotebookMutation()) return { ok: false, silent: true }
  if (!protectCurrentRewrite(candidate)) {
    return { ok: false, message: tr('无法保存改写前版本，正文没有变化。') }
  }
  const before = markdownContent.value
  let applied = false
  if (notebookEditorActive.value && candidate.kind === 'multi-selection') {
    applied = Boolean(notebookEditorRef.value?.replaceNodeRanges?.(candidate.patches, { origin: 'writing-agent' }))
  } else if (notebookEditorActive.value && candidate.kind === 'selection' && target?.editorRange) {
    applied = Boolean(notebookEditorRef.value?.replaceTextRange?.(
      target.editorRange.from,
      target.editorRange.to,
      candidate.text,
      { origin: 'writing-agent' }
    ))
  } else if (notebookEditorActive.value && candidate.kind === 'block') {
    applied = Boolean(notebookEditorRef.value?.replaceNodeText?.(candidate.nodeId, candidate.text, { origin: 'writing-agent' }))
  } else {
    const actions = candidate.patches
      ? candidate.patches.map((patch) => ({
        type: 'text-patch',
        range: patch.targetRange,
        content: patch.replacement,
        baseText: patch.baseText
      }))
      : [{
        type: 'text-patch',
        range: candidate.targetRange,
        content: candidate.text,
        baseText: candidate.baseText
      }]
    if (actions.some((action) => !action.range)) {
      return { ok: false, message: tr('候选缺少可应用的正文范围，请重新生成。') }
    }
    const transactionDocumentId = wt3ActiveDoc.value?.id || selectedChapterId.value
    const transaction = applyWritingAgentTransaction(before, actions, {
      resultId: candidate.id,
      chapterId: transactionDocumentId,
      cursorBefore: readCurrentEditorCursor(before)
    })
    if (!transaction.ok) {
      return {
        ok: false,
        stale: true,
        reason: transaction.reason,
        message: tr('正文已变化，候选没有应用。')
      }
    }
    markdownContent.value = transaction.content
    syncMarkdownToEditor()
    onContentChange()
    applied = true
  }
  return applied
    ? { ok: true }
    : { ok: false, message: tr('编辑器没有接受这次改写，请重新生成。') }
}
function freezeReviewSource() {
  freezeReviewWorkflow(captureActiveReviewSource(), captureCurrentWritingSurface())
}
function selectRailTool(tool, fromReference = false) {
  if (tool === 'history') return appSettings.open('memory')
  if (!fromReference && tool !== 'dual' && inspectorOpen.value && activeInspectorTool.value === tool) {
    return closeWritingInspector()
  }
  if (fromReference && inspectorOpen.value && activeInspectorTool.value === tool) return
  selectInspectorTool(tool)
}
function beforeInspectorToolSelect(tool) {
  if (tool === 'ai') freezeReviewSource()
  freezeWritingSurfaceBeforeToolSelect(tool)
}
function captureAuthoringSearchLiveSources() {
  const sources = [captureMainDocumentSource(), dualPaneRef.value?.captureSearchSource?.()]
    .filter((source) => source?.document && String(source.projectId || '') === String(selectedBookId.value || ''))
    .map((source) => ({
      ...source,
      // Search 的 source revision 已包含 canonical document 全量签名；这里用
      // schema revision 与 repository 口径对齐，避免同一已落盘文稿被误判为
      // 两个 divergent owner。
      documentRevision: Number(source.document?.revision || 0),
      documentSchemaRevision: Number(source.document?.revision || 0)
    }))
  return sources
}
async function selectMainSearchTarget(finding) {
  const target = finding?.target || {}
  if (target.sourceKind === 'manuscript') {
    if (String(selectedChapterId.value || '') !== String(target.chapterId || '')) {
      if (!selectChapter(target.chapterId)) return false
      await nextTick()
    }
  } else if (target.sourceKind === 'exploration') {
    if (String(wt3ActiveDoc.value?.id || '') !== String(target.documentId || '')) {
      if (!openExplorationDoc(target.documentId)) return false
      await nextTick()
    }
    if (target.field === 'title') return true
  } else {
    return false
  }
  if (!target.nodeId) return true
  const selected = notebookEditorRef.value?.selectNodeRange?.(
    target.nodeId,
    target.startOffset,
    target.nodeId,
    target.endOffset
  )
  if (selected) notebookEditorRef.value?.focus?.()
  return Boolean(selected)
}
function persistSearchEditorsBeforeReplace(setError) {
  if (historyInteractionLocked.value || writingCompositionActive.value || dualCompositionActive.value) {
    setError('正文正在输入或提交，请完成当前操作后再替换。')
    return false
  }
  if (!wt3ActiveDoc.value && selectedChapterId.value && !saveCurrentChapter()) {
    setError('当前章节保存失败，替换没有执行。')
    return false
  }
  if (dualPaneRef.value?.prepareClose?.() === false) {
    setError('副窗正文保存失败，替换没有执行。')
    return false
  }
  return true
}
function createSearchProtectionSnapshots(plan, book, index) {
  for (const chapterPlan of plan.chapters || []) {
    const chapter = (book.chapters || []).find((item) => String(item?.id || '') === String(chapterPlan.chapterId || ''))
    const source = index?.manuscripts?.find((item) => String(item?.chapterId || '') === String(chapterPlan.chapterId || ''))
    if (!chapter || !source?.document) return false
    const protection = authoringHistory.recordProtection({
      chapterId: chapter.id,
      chapterTitle: chapter.title,
      reason: 'before-rewrite',
      document: source.document,
      markdown: getWritingDocumentMarkdown(source.document),
      annotations: chapter.annotations || [],
      operation: plan.scope === 'manuscript' ? 'replace-all-book' : 'replace-all-chapter',
      transactionId: plan.id
    })
    if (!protection.ok) return false
  }
  return true
}
function reloadMainChapterAfterSearchReplace(chapter, preserveHistory = false) {
  if (!chapter || wt3ActiveDoc.value) return
  currentChapterTitle.value = chapter.title || ''
  const { raw, format } = readChapterSource(chapter)
  const fallbackMarkdown = format === 'md' ? raw : htmlToMarkdown(raw)
  markdownContent.value = loadChapterDocument(chapter, fallbackMarkdown)
  editorContent.value = markdownToHtml(markdownContent.value)
  chapterOutlineItems.value = normalizeChapterOutlineItems(chapter.outlineItems || [])
  chapterAnnotations.value = reconcileWritingAnnotations(chapter.annotations, writingDocument.value, chapter.id)
  sceneAnchors.value = normalizeSceneAnchors(chapter.sceneAnchors)
  loadChapterSnapshots(chapter.id)
  if (!preserveHistory) fenceNotebookHistory()
}
function afterSearchReplace({ plan, applied, latestBook, nextBooks }) {
  for (const chapterReceipt of applied.receipt.chapters || []) {
    const beforeChapter = (latestBook.chapters || []).find((item) => String(item.id) === String(chapterReceipt.chapterId))
    const afterChapter = (applied.nextBook.chapters || []).find((item) => String(item.id) === String(chapterReceipt.chapterId))
    if (!beforeChapter?.editorDocument || !afterChapter?.editorDocument) continue
    const entries = buildWritingBlockHistoryEntries({
      chapterId: chapterReceipt.chapterId,
      chapterTitle: afterChapter.title,
      previousDocument: beforeChapter.editorDocument,
      nextDocument: afterChapter.editorDocument,
      source: 'search-replace'
    })
    if (entries.length) authoringHistory.appendBlockEntries(entries)
    rememberPendingObserverNodes(chapterReceipt.chapterId, (chapterReceipt.changedNodes || []).map((node) => ({
      nodeId: node.nodeId,
      text: node.afterText,
      unitId: node.unitId,
      unitRevision: Number(afterChapter.editorDocument.content.find((unit) => unit?.attrs?.unitId === node.unitId)?.attrs?.unitRevision || 0)
    })))
  }
  acceptPageBooks(nextBooks)
  const nextBook = books.value.find((book) => String(book.id) === String(selectedBookId.value))
  chapters.value = nextBook?.chapters || []
  const editorHistory = applyAuthoringSearchEditorTransaction({ plan, activePane: activeWritingPane.value, mainChapterId: selectedChapterId.value, mainEditor: wt3ActiveDoc.value ? null : notebookEditorRef.value, dualPane: dualPaneRef.value })
  if (!wt3ActiveDoc.value) {
    reloadMainChapterAfterSearchReplace(chapters.value.find((chapter) => String(chapter.id) === String(selectedChapterId.value)), editorHistory.main)
  }
  const dualSource = dualPaneRef.value?.getActiveSource?.()
  if (dualSource?.kind === 'chapter') {
    const dualChapter = chapters.value.find((chapter) => String(chapter.id) === String(dualSource.id))
    if (dualChapter?.editorDocument) {
      dualPaneRef.value?.reloadSearchSource?.({
        sourceKind: 'chapter',
        sourceId: dualChapter.id,
        title: dualChapter.title,
        document: dualChapter.editorDocument,
        markdown: dualChapter.content, preserveHistory: editorHistory.dual
      })
    }
  }
  writingBlockHistory.value = selectedChapterId.value ? authoringHistory.refreshBlockHistory(selectedChapterId.value) : []
  writingSnapshots.value = selectedChapterId.value ? authoringHistory.refreshSnapshots(selectedChapterId.value) : []
  void gameStore.handleAuthoringProseUndo({
    sourceRefs: applied.receipt.affectedUnitRefs || [],
    revision: currentDocumentRevision(),
    reason: 'search-replace'
  }).catch(() => {})
}
async function restoreSearchSurface(surface) {
  if (surface?.pane === 'dual') return Boolean(await dualPaneRef.value?.restoreSurfaceState?.(surface))
  let previousEditor = null
  if (surface?.sourceKind === 'chapter' && String(selectedChapterId.value || '') !== String(surface.sourceId || '')) {
    previousEditor = notebookEditorRef.value
    if (!selectChapter(surface.sourceId)) return false
  } else if (surface?.sourceKind === 'exploration' && String(wt3ActiveDoc.value?.id || '') !== String(surface.sourceId || '')) {
    previousEditor = notebookEditorRef.value
    if (!openExplorationDoc(surface.sourceId)) return false
  }
  return restoreMainWritingSurfaceWhenReady(surface, { previousEditor })
}
function createAuthoringSearchWorkflow() {
  return useAuthoringSearchWorkflow({
    getSelectedBookId: () => selectedBookId.value,
    getSelectedChapterId: () => selectedChapterId.value,
    getCurrentBook: () => currentBook.value,
    getChapters: () => chapters.value,
    getCurrentChapterTitle: () => currentChapterTitle.value,
    getExplorations: () => wt3ExplorationDocs.value,
    getWorldbook: () => boundWorldbook.value,
    getDualSource: () => activeWritingPane.value === 'dual' ? dualPaneRef.value?.getActiveSource?.() : null,
    captureActiveSource: () => captureActiveDocumentSource(),
    captureMainSource: () => captureMainDocumentSource(),
    captureSurface: () => captureCurrentWritingSurface(),
    captureLiveSources: () => captureAuthoringSearchLiveSources(),
    beforeOpen: () => {
      closeReviewPanel({ restore: false })
      showQuickWords.value = false
      showNameGen.value = false
    },
    notify: (message) => authoringTask.notify(message),
    openWorldbookEntry: (entryId) => directoryMode.value === 'search'
      ? directoryHost.openAt({ type: 'settings-editor', bookId: String(selectedBookId.value), worldbookId: String(boundWorldbook.value?.id || ''), entryId, focusEntry: true, entryRequestId: crypto.randomUUID() }, 'main')
      : openWorldbookMentionDetail(entryId),
    selectTarget: (finding) => selectMainSearchTarget(finding),
    restoreSurface: (surface) => restoreSearchSurface(surface),
    restoreSelectionActions: () => {
      const selection = window.getSelection()
      const editor = document.querySelector('.writing-notebook-editor__surface .ProseMirror')
      if (selection?.rangeCount && editor?.contains(selection.anchorNode) && !selection.isCollapsed) {
        positionSelectionActions(notebookEditorRef.value?.getSelection?.())
      }
    },
    persistEditorsBeforeReplace: (setError) => persistSearchEditorsBeforeReplace(setError),
    createProtectionSnapshots: (plan, book, index) => createSearchProtectionSnapshots(plan, book, index),
    loadBooks: () => loadWritingBooks(),
    saveBooks: (nextBooks) => saveWritingBooksDurable(nextBooks).ok,
    afterReplace: (result) => afterSearchReplace(result)
  })
}
function startRewriteFromAnnotation(annotation) {
  if (!annotation || annotation.status === 'orphaned') return
  const anchoredTarget = getRewriteTargetFromAnnotation(annotation)
  resetRewriteState()
  locateAnnotation(annotation)
  nextTick(() => nextTick(() => {
    const target = anchoredTarget || getCurrentRewriteTarget()
    if (!target?.text?.trim()) {
      rewriteError.value = tr('这条批注已无法定位到可改写正文。')
      rewriteTarget.value = { annotationId: annotation.id, text: '' }
      return
    }
    rewriteTarget.value = { ...target, annotationId: annotation.id }
    rewriteInstruction.value = annotation.body
    scheduleAnnotationLayout()
  }))
}
function closeAnnotationRewrite() {
  resetRewriteState()
  scheduleAnnotationLayout()
}
function locateAnnotation(annotation, { tab = 'comments' } = {}) {
  if (!annotation) return
  closeAnnotationComposer({ restoreFocus: false })
  activeAnnotationId.value = annotation.id
  if (!openInspectorTool('annotations', { baseView: tab })) return
  if (annotation.status === 'orphaned') return
  const exact = annotation.selector?.exact
  const range = annotation.range
  if (!exact && !range?.exact) return
  nextTick(() => {
    let selected = range
      ? notebookEditorRef.value?.selectNodeRange?.(
          range.start.nodeId,
          range.start.offset,
          range.end.nodeId,
          range.end.offset
        )
      : notebookEditorRef.value?.selectText?.(exact, 0, annotation.target?.nodeId)
    if (!selected && range && editorRef.value) {
      const startExact = range.startSelector?.exact || exact
      const endExact = range.endSelector?.exact || startExact
      const start = markdownContent.value.indexOf(startExact)
      const endStart = start >= 0 ? markdownContent.value.indexOf(endExact, start + startExact.length) : -1
      if (start >= 0 && endStart >= start) {
        editorRef.value.focus()
        editorRef.value.setSelectionRange(start, endStart + endExact.length)
        selected = true
      }
    }
    if (!selected) return
    selectedText.value = range?.exact || exact
    hasSelection.value = true
    notebookEditorRef.value?.focus?.()
  })
}
function handleAnnotationKeydown(event, annotation, index) {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    locateAnnotation(annotation)
    return
  }
  const annotations = marginAnnotations.value
  if (!annotations.length) return
  let nextIndex = index
  if (event.key === 'ArrowDown') nextIndex = Math.min(annotations.length - 1, index + 1)
  else if (event.key === 'ArrowUp') nextIndex = Math.max(0, index - 1)
  else if (event.key === 'Home') nextIndex = 0
  else if (event.key === 'End') nextIndex = annotations.length - 1
  if (nextIndex === index) return
  event.preventDefault()
  Array.from(event.currentTarget?.parentElement?.querySelectorAll('.writing-annotation') || [])[nextIndex]?.focus()
  activeAnnotationId.value = annotations[nextIndex].id
}
function onNotebookInput(payload = {}) {
  // Ghost 采纳窗口内只同步光标，避免清候选/失效回执导致 Tab 采纳回滚。
  if (isApplyingAtomicNotebookHistory() || writingAgentHost.isAdoptionInFlight()) { syncCursorAndSelection(); return }
  syncCursorAndSelection()
  if (payload.inputType !== 'writing-agent') {
    // 新的 forward 编辑丢弃 redo branch；普通 history undo/redo 保留 Ghost redo ledger。
    if (!['historyUndo', 'historyRedo'].includes(payload.inputType)) clearNotebookAtomicRedoHistory()
    authoringTask.invalidateReceipt()
  }
  writingAgentHost.notifyEditorInput(payload)
}
function syncMarkdownToEditor({ fenceHistory = true } = {}) {
  editorContent.value = markdownToHtml(markdownContent.value || '')
  if (!notebookEditorActive.value) return
  writingDocument.value = syncFromMarkdown(markdownContent.value || '')
  if (fenceHistory) {
    // replace-all 外部同步不与既有 ProseMirror steps 共用 history，以当前结果为新基线。
    invalidateNotebookAtomicHistory(); authoringTask.invalidateReceipt(); fenceNotebookHistory()
  }
}
function syncFromCurrentEditor() {
  if (notebookEditorActive.value || editorMode.value === 'markdown') editorContent.value = markdownToHtml(markdownContent.value || '')
}
function onGlobalClick() {
  contextMenu.value.show = false; showFontPanel.value = false; showQuickWords.value = false
  showNameGen.value = false; moreMenuOpen.value = false; closeShelfContextMenu(); hasSelection.value = false
}
</script>

<style scoped src="./Writing.scoped.css"></style>
<style src="./Writing.global.css"></style>
<style src="./Authoring.block-native.css"></style>
<style src="./Authoring.assistant.css"></style>
