# Pinax 下一轮框架优化执行计划（给 GPT / Codex 推进）

> **组合验证通过（2026-12-14，main）**　四个阶段已实施。`Authoring.vue` 5,975 行，`WorldBookEditor.vue` 1,218 行，`WritingNotebookEditor.vue` 1,081 行。第三阶段使用仓库实际提供的 `server/services/dataKernel/` 和 `@pinax/core` 契约。验证记录见[开发日志](../LOG.md)。下文记录执行前基线和拆分目标。

- **日期**：2026-12-14
- **前置基线**：已完成首轮退役模块物理删减（58 文件 / ~22,900 行：`Notes` / `ProseEssay` / `ComicStudio` 全套组件与服务 / `fileBookStore.js` / `canvasImageAssetBridge.js`）、`openclawService.js → advisorPromptBuilder.js`、`OnlineExperience` 融合进 `Experience.vue`（43 行薄壳）、`WritingNotebookEditor.vue` 减负（4,289 → 2,332 行）、`WorldBookEditor.vue` / `WorldbookCreationWorkspace.vue` 外提 CSS、`Authoring.vue` 抽出 `useAuthoringMemoryReview.js` 与 `useAuthoringAssetInbox.js`（10,867 → 10,194 行）。
- **当前门禁基线**：
  - `npm run architecture:check`：`Authoring.vue 10194/122`（上限 `10250/122`）、`Experience.vue 43/4`（上限 `100/6`）、`0 cycles`、`page repository/storage imports: 18`
  - `npx vitest run`：**30 / 30 文件，288 / 288 用例**（硬预算 `<= 30 文件 / <= 290 用例`）
  - `npm run build`：通过（~17.5s）
- **总路线参照**：[framework-optimization-roadmap-20261214.md](./framework-optimization-roadmap-20261214.md)

---

## 执行铁律（必须遵守）

1. **零防御性编程、零旧兼容垫片**：直接替换或物理删除，不保留只为“万一有旧数据/旧调用方”而存在的 fallback、bridge 或双写开关。
2. **每完成一个 Slice 立刻验证**：`npm run architecture:check` + 定向 `npx eslint` + `npx vitest run` + `npm run build`，全部 exit 0 再进入下一个 Slice；不要把 5 个 Slice 堆到最后一起炸。
3. **不涨测试预算**：Vitest 保持 `<= 30 文件 / <= 290 用例`，不新增只镜像实现的测试；删模块同步删对应死断言。
4. **严禁触碰作者原稿目录**（如 `铅青时分/修订稿`）与 `LOCAL.md`。
5. **每拆完一刀同步收紧** [structure-budget-check.mjs](../../scripts/architecture/structure-budget-check.mjs) 的 `limits`，防止反弹。

---

## 推进顺序（4 个独立 Slice，按性价比排序）

| 顺序 | Slice | 目标 | 预计收益 | 风险 |
|---|---|---|---|---|
| **S1** | 工作台残余契约彻底清尾 | 清掉 `comic-editor` / `director-editor` / `pinax.comics` / `pinax.director` / `prose-essay` / `comics` 字符串残留 | 消除所有失效工作台视图/目录/快捷键入口 | 低 |
| **S2** | `Authoring.vue` 核心业务域拆分（4 刀） | 把 `Authoring.vue` 从 `10,194 行 / 122 imports` 压到 **`<= 6,500 行 / <= 90 imports`** | 显著降低主写作页心智与耦合度 | 中 |
| **S3** | 后端旧存储层切 Data Kernel 并物理删除 | 迁走 `localMirrorService` / `projectCatalogDb` / `worldbookFileRepository` 的剩余调用点并整批删除（**~3,210 行**） | 彻底消灭前后端双套文件系统与目录实现 | 中高 |
| **S4** | `WorldBookEditor.vue` 与 `WritingNotebookEditor.vue` 二次瘦身 | `WorldBookEditor.vue` `3,008 → <= 1,500 行`；`WritingNotebookEditor.vue` `2,332 → <= 1,500 行` | 全部核心编辑器页面进入可维护区间 | 中 |

---

## Slice 1：工作台残余契约彻底清尾（建议先做，15–20 分钟）

上一轮为避让并行测试，故意保留了工作台契约层里的 `comic-editor` / `director-editor` / `prose-essay` / `comics` 枚举。现在测试空闲，一次性清干净：

### 需清理的精确文件与位置
1. [src/services/workspace/workspaceViewContract.js](../../src/services/workspace/workspaceViewContract.js)
   - `WORKSPACE_MODULE_ROUTES` 移除 `'comic-editor': 'comics'` 与 `'director-editor': 'prose-essay'`。
   - `normalizeWorkspaceResource` / `workspaceResourceKey` 移除 `'comic'` 类型（保留 `'video'` 如分镜视频面板仍在使用，否则同步确认）。
2. [src/services/workspace/workspaceExtensions.js](../../src/services/workspace/workspaceExtensions.js)
   - 移除 `pinax.comics`（L55）与 `pinax.director`（L56；若 `video` 视图仍被 `WorkspaceMediaView.vue` 的 `StoryboardVideoPanel` 使用，可仅保留 `video` 视图在核心媒体扩展下，删掉 `director-editor`）。
3. [src/services/workspace/workspaceTabContract.js](../../src/services/workspace/workspaceTabContract.js)
   - `PROJECT_SURFACE_ROUTE_NAMES` 移除 `canvas: 'prose-essay'`、`comics: 'comics'`。
   - `SURFACE_LABELS` 移除 `canvas`、`comics`。
4. [src/services/workspace/projectDirectory.js](../../src/services/workspace/projectDirectory.js)
   - `DEFAULT_FOLDERS` 移除 `{ id: 'comics', name: '漫画', ... }`（L10）及 `defaultFoldersVersion === 1` 的补漫画文件夹分支（L59）。
5. [src/services/workspace/workspaceRecentHistory.js](../../src/services/workspace/workspaceRecentHistory.js)
   - 移除 L61 的 `kind === 'comic-page'` 分支。
6. [src/composables/useWorkspaceHost.js](../../src/composables/useWorkspaceHost.js)
   - `moduleNavigation`（L47）与 `primaryTitle`（L53）移除 `'comics'` 和 `'prose-essay'`。
7. [src/layouts/AppShell.vue](../../src/layouts/AppShell.vue)（L77）、[src/components/workbench/ProjectDirectory.vue](../../src/components/workbench/ProjectDirectory.vue)（L119）、[src/components/workbench/WorkspaceTabs.vue](../../src/components/workbench/WorkspaceTabs.vue)（L29）
   - 移除 `comic-editor` / `director-editor` / `comics` 映射。
8. [src/__tests__/uiControlContract.test.js](../../src/__tests__/uiControlContract.test.js)（L89、L379、L382、L501–L506）
   - 将测试里用作通用模块句柄的 `'comic-editor'` / `'pinax.comics'` 替换为现存模块（如 `'map-editor'` / `'materials-editor'` / `'pinax.materials'`）。

### 验收标准
- `grep -rn -E "comic-editor|director-editor|pinax\.comics|pinax\.director|'prose-essay'|'comics'" src/` 返回空（`DocsPage.vue` 静态文档映射可一并删掉 `'09-comics'` 与 `'06-storyboard'` 如无对应文档）。
- `npx vitest run src/__tests__/uiControlContract.test.js` 全过；`npm run build` 通过。

---

## Slice 2：`Authoring.vue` 核心业务域拆分（4 个高内聚 Composable）

当前 `src/pages/Authoring.vue` 为 **10,194 行 / 122 imports**（`<template>` 1,525 行，`<script setup>` 8,665 行）。不要按“工具函数杂烩”拆，严格按**状态所有权（Owner）**分 4 刀：

### 第 1 刀：`useAuthoringExplorationDocs.js`（预计 -350 行）
- **抽离范围**：当前 `Authoring.vue` 的探索稿 / 构思文档与大纲迁移逻辑（约 L1940–L2280）：
  - `wt3EnsureOutlineMigrated`、`wt3RefreshDocs`、`wt3PersistActiveDoc`、`wt3PersistBeforeLeaving`
  - `openExplorationDoc`、`closeExplorationDoc`、`wt3QuickCapture`、`wt3RenameDoc`、`cancelExplorationTitleEdit`、`wt3MigrateLegacyNotes`、`wt3DeleteDoc`、`wt3SetDocStatus`、`wt3LinkDocToCurrentChapter`
- **收益**：`authoringDocumentRepository.js` 的页级直连可从 `Authoring.vue` 彻底移出（`page repository/storage imports` 再减 1）。

### 第 2 刀：`useAuthoringDualPane.js`（预计 -450 行）
- **抽离范围**：双栏对照、副栏章节/构思/大纲/设定跳转、书架章节拖拽排序与上下文菜单（约 L2845–L3350 & L8515–L8590）：
  - `mainWritingSurfaceMatches`、`restoreMainWritingSurface`、`restoreMainWritingSurfaceWhenReady`、`dualSurfaceTargetMatches`、`restoreWritingSurfaceAfterInspector`
  - `activateMainPane`、`activateDualPane`、`handleDualCommandAvailability`、`handleDualSourceChange`、`swapDualChapter`、`dualSharesMainDocument`
  - `openChapterInDual`、`openExplorationInDual`、`openOutlineInDual`、`openOutlineFromDual`、`openWorldbookFromDual`、`readDualProjectChapter`、`saveDualChapter`、`saveDualExploration`
  - 章节拖拽（`reorderChapter`、`onChapterDrag*`）与书架右键菜单（`openShelfContextMenu`、`clampShelfContextMenu`、`closeShelfContextMenu`、`shelfMenuAction`、`renameChapterFromShelf`、`deleteChapterFromShelf`）。

### 第 3 刀：`useAuthoringInterventionAndGhost.js`（预计 -900 行）
- **抽离范围**：Ghost 采纳/撤销/重做、结构迁移原子历史、介入（Intervention）Composer 与 Umbrella 撤销（约 L4435–L4565、L5595–L6185、L6775–L7160）：
  - `clearAdoptionImpact`、`showAdoptionImpact`、`currentGhostTarget`、`ghostReceiptMatchesCurrentScope`、`currentDocumentContainsGhostUnit`、`invalidateNotebookAtomicHistory`、`clearNotebookAtomicRedoHistory`、`pushNotebookAtomicUndoReceipt`
  - `openInterventionComposer`、`closeInterventionComposer`、`selectInterventionGhost`、`adoptInterventionGhost`、`adoptAllInterventionGhosts`、`undoInterventionUmbrella`、`protectInterventionUmbrella`、`reloadInterventionBookSurfaces`、`recordInterventionBlockHistory`、`abandonBlockComposer`
  - `undoGhostAdoption`、`redoGhostAdoption`、`undoStructureTransition`、`redoStructureTransition`、`handleNotebookHistoryCommand`、`undoAuthoringTask`、`handleEditorHistoryKeyForward`。

### 第 4 刀：`useAuthoringObserverAndScene.js`（预计 -650 行）
- **抽离范围**：场景投影、场景详情动作、涌现候选（Emergence）、Living Story 定位与写作观察者（Observer）增量队列（约 L3385–L3960、L4220–L4435、L6370–L6445、L8590–L8740）：
  - `resolveMainSceneProjection`、`resolveDualSceneProjection`、`resolveSceneDetailModel`、`handleSceneAdvanceWith`、`handleSceneEditRequest`、`handleSceneRunIntent`
  - `handleDetailConfirmEmergence`、`handleDetailDismissEmergence`、`handleDetailEmergenceOutline`、`handleDetailOpenEmergenceSource`、`handleDetailOpenFull`、`handleDetailOpenMap`
  - `locateLivingStoryBeat`、`openLivingStorySource`、`interveneFromLivingStory`
  - `refreshAuthoringObserverState`、`currentAuthoringObserverTarget`、`acknowledgePendingObserverUnit`、`commitDirectAuthoringObservation`、`collectChangedWritingNodes`、`collectInvalidatedWritingUnits`、`trimToChangedSlice`、`rememberPendingObserverNodes`、`listPendingObserverDeltas`。

### 验收标准
- 每抽完 1 刀立即跑 `eslint` + `architecture:check` + `vitest run` + `npm run build`。
- 4 刀完成后 `Authoring.vue` 压至 **`<= 7,800 行`（理想 `<= 6,800 行`）**，同步把 [structure-budget-check.mjs](../../scripts/architecture/structure-budget-check.mjs) 上限收紧到实测值 + 50 行。

---

## Slice 3：后端旧存储层切 Data Kernel 并物理删除（~3,210 行）

### 当前真实调用面（2026-12-14 实测）
以下旧文件目前仍在线，**不能直接裸删**，必须先迁调用点再删文件：

| 旧文件 | 行数 | 当前真实调用方 |
|---|---|---|
| `server/services/localMirrorService.js` | 1,165 | `server/mcp/{agentAsk,experts/registry,imports,knowledgeIndex,localProjects,projectImport}.js`、`server/routes/{knowledge,localMirror}.js`、`server/services/{fileProjectCommands,fileProjectStores}.js` |
| `server/services/localMirrorTransaction.js` | 293 | `server/services/{localMirrorService,fileProjectCommands,fileProjectStores}.js`、`scripts/data-kernel-conformance.mjs` |
| `server/routes/localMirror.js` | 287 | `server/index.js` |
| `server/services/projectCatalogDb.js` | 287 | `server/services/projectCatalog/worker.js` |
| `server/services/projectCatalogService.js` + `worker.js` | 124 | `server/mcp/tools/{projectTools,catalogTools}.js`、`server/routes/localMirror.js` |
| `server/services/{fileProjectCommands,fileProjectStores}.js` | 153 | `server/routes/localMirror.js` |
| `src/services/worldbook/worldbookFileRepository.js` | 444 | `src/stores/worldStore.js`、`src/services/localization/localizationService.js` |
| `src/services/localMirrorService.js` + `localMirrorSettings.js` | 459 | `src/main.js`、`LocalizationCenter.vue`、`LocalProjectPanel.vue`、`ProjectInfoPanel.vue`、`documentReader.js`、`outlineView.js`、`authoringNarrativeRun.js`、`authoringIntegration.js` |

### 迁移步骤（先后端再前端，避免半吊子双写）
1. **步骤 3A（MCP + Knowledge 切 Data Kernel）**：
   - 检查 `server/mcp/*` 与 `server/routes/knowledge.js` 到底只用了 `localMirrorService` 的哪几个函数（主要是 `resolveProjectRoot`、`readProjectManifest`、`parseWorldbookEntryFile`、章节/世界书只读枚举）。
   - 用 `@pinax/core/data-kernel`（`openProject` / `listObjects` / `readObject` / `searchIndex`）直接替换 `server/mcp/tools/{projectTools,catalogTools}.js`、`server/mcp/{localProjects,imports,projectImport,knowledgeIndex,agentAsk}.js`、`server/routes/knowledge.js`。
   - 替换完成后物理删除 `server/services/projectCatalogDb.js`、`server/services/projectCatalogService.js`、`server/services/projectCatalog/worker.js`。
2. **步骤 3B（前端本地项目绑定切 Data Kernel + 删 `/api/localmirror`）**：
   - 将 `worldStore.js`、`documentReader.js`、`outlineView.js`、`LocalizationCenter.vue`、`LocalProjectPanel.vue`、`ProjectInfoPanel.vue` 中对 `worldbookFileRepository.js` / `src/services/localMirrorService.js` 的调用统一改走已有的 `kernelBookMetadata.js` / `kernelWorldbook.js` / `desktopProjectBridge.js` 端口。
   - 从 `server/index.js` 移除 `createLocalMirrorRouter`。
   - 物理删除：`server/routes/localMirror.js`、`server/services/localMirrorService.js`、`server/services/localMirrorTransaction.js`、`server/services/fileProjectCommands.js`、`server/services/fileProjectStores.js`、`src/services/worldbook/worldbookFileRepository.js`、`src/services/localMirrorService.js`、`src/services/localMirrorSettings.js` 及对应的废弃 smoke 脚本（`local-mirror-check.mjs`、`project-catalog-smoke.mjs`、`worldbook-dualwrite-smoke.mjs`、`file-project-stores-smoke.mjs`、`pr6-data-boundaries-smoke.mjs`）。

### 验收标准
- `node scripts/data-kernel-conformance.mjs`（C1–C19 在 WSL 全过；若跑 Windows Edge 含 C20）
- `npm run smoke:mcp` 与 `npm run mcp:conformance` 通过
- `npx vitest run`（`<= 30 / <= 290`）与 `npm run build` 全过
- `grep -rn "localMirror\|projectCatalogDb\|worldbookFileRepository" src/ server/` 返回空

---

## Slice 4：`WorldBookEditor.vue` & `WritingNotebookEditor.vue` 二次瘦身

1. **`src/pages/WorldBookEditor.vue`**（当前 `3,008 行`：模板 991 行 + 脚本 2,013 行）：
   - 抽出 `useWorldbookEntryEditor.js`（条目表单编辑、批量操作、分组管理、导入/导出 JSON）
   - 抽出 `useWorldbookAiAssist.js`（世界书 AI 扩写/润色/模板生成）
   - 目标：`WorldBookEditor.vue` 降至 **`<= 1,500 行`**。
2. **`src/components/writing/WritingNotebookEditor.vue`**（当前 `2,332 行`）：
   - 抽出 `useWritingEditorSelection.js`（选区/坐标/块定位/滚动还原）与 `useWritingEditorClipboard.js`（复制/粘贴模式与纯文本/富文本序列化）
   - 目标：`WritingNotebookEditor.vue` 降至 **`<= 1,500 行`**。
3. **收尾更新**：
   - 把 `WorldBookEditor.vue` 和 `WritingNotebookEditor.vue` 加入 [structure-budget-check.mjs](../../scripts/architecture/structure-budget-check.mjs) 预算守护。
   - 更新 [docs/STATUS.md](../STATUS.md)（按 `docs-status-handoff` 规范，实事求是记录已验证项与未验证项）。

---

## 给 GPT 的直接开干指令模板

> 按 `docs/plan/framework-optimization-next-wave-20261214.md` 顺序推进，先从 **Slice 1** 开始，每完成一个 Slice 跑完 `npm run architecture:check`、`npx eslint`、`npx vitest run`、`npm run build` 并收紧 `structure-budget-check.mjs` 预算，再进入下一个 Slice。严禁引入防御性编程和旧兼容垫片，不触碰作者原稿目录，Vitest 保持 `<= 30 文件 / <= 290 用例`。
