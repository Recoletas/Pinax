# 代码库地图

> 目标是快速找到行为负责人，不在这里复述实现细节。

数据所有权、依赖方向、代码放置规则与渐进拆分顺序见
[当前架构与代码边界](https://github.com/Recoletas/Pinax/blob/main/docs/engineering/current-architecture.md)。

## 顶层

| 路径 | 角色 |
| --- | --- |
| `src/pages/` | 路由级页面和主要用户流程 |
| `src/components/` | 页面内组件和局部工作台 |
| `src/services/` | 业务服务、生成、地图引擎、导出和数据层 |
| `src/stores/` | Pinia 状态源 |
| `src/composables/` | 组合式状态和 UI 行为 |
| `src/__tests__/` | Vitest 测试 |
| `server/` | Express、WebSocket、服务端代理 |
| `shared/` | 前后端共享的任务、文档、候选和协作合同 |
| `electron/` | 桌面进程、项目存储、IPC和旧数据迁移 |
| `scripts/` | 浏览器旅程、离线评测、故障矩阵和发布检查 |
| `docs/` | 项目文档 |

## 当前主线路径

| 用户链路 | 主要入口 | 关键支撑 |
| --- | --- | --- |
| 统一创作 | `src/pages/Authoring.vue`, `src/components/writing/WritingNotebookEditor.vue` | `src/components/authoring/`, `src/services/agents/authoring/`, `src/services/writing/` |
| 进入世界 / 开始冒险 | `src/pages/Experience.vue`, `src/components/GamePanel.vue` | `src/composables/useAdvisor.js`, `src/services/generationService.js`, `src/services/memory/memorySync.js` |
| 世界书 / 设定 | `src/pages/WorldBookQuickImport.vue`, `src/pages/WorldBookEditor.vue`, `src/pages/StructuredSettings.vue` | `src/stores/worldStore.js`, `src/services/worldbook/worldbookContextBuilder.js`, `src/services/worldbook/settingFieldGeneration.js`, `src/services/worldbook/settingPanelSchema.js` |
| 素材与媒体 | `src/components/workbench/WorkspaceMediaView.vue` | `src/composables/useAuthoringAssetInbox.js`, `src/services/media/narrativeAssets.js`, `src/services/media/imageProviderService.js` |
| 视频 | `src/components/media/StoryboardVideoPanel.vue` | `src/services/media/videoJobService.js`, `src/services/media/storyboardVideoHistory.js` |

`/writing` 已由 router 重定向到 `/authoring`，旧 `Writing.vue` wrapper 已删除；`/opening` 重定向到 `/experience`。`/experience` 保留兼容，不能因入口收敛直接删除其会话和运行时。实际注册入口以 `src/router/index.js` 为准。

## 重点子系统

### 工作区与目录

| 职责 | 关键文件 |
| --- | --- |
| 外壳与内容组 | `src/layouts/AppShell.vue`、`src/components/workbench/WorkspaceContentGroups.vue` |
| 资源、布局与守卫 | `src/composables/useComposableWorkspace.js`、`src/services/workspace/workspaceViewContract.js` |
| 项目目录与偏好 | `src/components/workbench/ProjectDirectory.vue`、`src/services/workspace/projectDirectory.js`、`src/composables/useWorkspaceDirectory.js` |
| 内置扩展 | `src/services/workspace/workspaceExtensions.js` |
| 正文保存与返回 | `src/composables/useAuthoringPersistence.js`、`src/composables/useAuthoringWorkspaceNavigation.js` |
| 原可编辑双栏 | `src/components/authoring/AuthoringDualPane.vue` |

### 助手与设定工作台

| 职责 | 关键文件 |
| --- | --- |
| 助手界面与权限 | `src/components/authoring/AuthoringKnowledgeAssistant.vue`、`src/components/authoring/AuthoringAssistantPermissions.vue` |
| 助手宿主 | `src/composables/useAuthoringKnowledgeAssistant.js` |
| 对话持久化 | `src/services/agents/authoring/authoringAssistantConversationStore.js` |
| 设定正文与右栏 | `src/components/worldbook/WorldbookContentWorkspace.vue` |
| 设定视图适配 | `src/components/workbench/WorkspaceSettingsView.vue` |
| 正文提及与场景历史 | `src/components/worldbook/SettingUsagePanel.vue`、`src/components/worldbook/SettingContextPanel.vue` |
| 资料视图适配 | `src/components/workbench/WorkspaceSourcesView.vue` |
| 设定对象 | `src/services/worldbook/kernelWorldbook.js`、`shared/worldObjectView.js` |
| 作品绑定与资料 | `src/services/storage/workspaceBinding.js`、`src/services/writing/kernelBookMetadata.js`、`src/services/documents/kernelDocuments.js` |

### 地图引擎

路径：`src/services/world-map/`

| 区块 | 关键文件 |
| --- | --- |
| 生成编排 | `engine/generate.ts`, `engine/index.ts` |
| 高程图 / 模板 | `engine/heightmap.ts`, `engine/heightmap-templates.ts`, `engine/enforceTemplateContract.ts`, `engine/shape-metrics.ts` |
| 板块 / 地形 | `engine/tectonics.ts`, `engine/heightmap.ts`, `engine/tectonic-data.ts` |
| 海岸 / 河流 | `engine/coast.ts`, `engine/coastline.ts`, `engine/rivers.ts` |
| 聚落 / 国家 / 边界 | `engine/settlements.ts`, `engine/nations.ts`, `engine/borderlands.ts` |
| 渲染 | `engine/renderer.ts`, `engine/renderer-pipeline.ts`, `engine/style-presets.ts` |
| worker 桥 | `engine/worker.ts`, `engine/worker-bridge.ts` |

### 世界书 / 设定

| 职责 | 关键文件 |
| --- | --- |
| 世界书存储 | `src/stores/worldStore.js` |
| 上下文构建 | `src/services/worldbook/worldbookContextBuilder.js` |
| 快速导入 / 生成 | `src/services/worldbook/worldbookImportGeneration.js`, `src/services/worldbook/worldbookDraftAssets.js` |
| 结构化设定 | `src/services/worldbook/settingPanelSchema.js`, `src/services/worldbook/settingFieldGeneration.js`, `src/components/worldbook/` |

### 记忆 / 顾问 / 生成

| 职责 | 关键文件 |
| --- | --- |
| 记忆 | `src/services/memory/memorySync.js`, `src/services/memory/memoryCandidates.js`, `src/composables/useMem0.js` |
| 顾问 | `src/services/advisorTaskService.js`, `src/composables/useAdvisor.js` |
| 通用生成 | `src/services/generationService.js`, `src/services/generationRetry.js` |

写作页的构思、双栏、介入和观察分别由 `src/composables/useAuthoringExplorationDocs.js`、`src/composables/useAuthoringDualPane.js`、`src/composables/useAuthoringInterventionAndGhost.js`、`src/composables/useAuthoringObserverAndScene.js` 管理。编辑器的选区、剪贴板和写作块操作分别在 `useWritingEditorSelection`、`useWritingEditorClipboard`、`useWritingEditorUnits`。

### 素材与媒体

| 职责 | 关键文件 |
| --- | --- |
| 素材真源 | `src/services/media/narrativeAssets.js` |
| 图片 Provider / 配置 | `src/services/media/imageProviderService.js`, `src/services/media/imageProviderConfigStore.js` |
| 媒体资产 / Blob | `src/services/media/mediaAssetStore.js` |
| 素材图片桥接 / 迁移 | `src/services/media/narrativeImageAssetBridge.js` |
| 作品资产 | `server/services/dataKernel/dataKernel.mjs` |
| 本地项目宿主 | `server/services/dataKernel/projectHost.mjs`、`server/services/dataKernel/projectAccess.mjs` |
| 分镜状态 / 导出 | `src/services/media/storyboardStore.js`, `src/services/media/shotExporter.js` |

## 服务端

| 路径 | 角色 |
| --- | --- |
| `server/index.js` | Express 入口 |
| `server/routes/chat.js`、`server/services/kitModelGateway.js` | 普通文本请求进入统一任务面 |
| `server/routes/storyagent.js`、`server/services/storyAgentRuntime.js` | 助手代理与 loopback 运行器启动/复用 |
| `server/routes/knowledge.js`、`server/services/knowledgeRuntime.js` | 本机知识路由、项目索引与工作线程 |
| `scripts/build-storyagent-runtime.mjs`、`scripts/build-knowledge-runtime.mjs` | 两个独立运行包的本机构建 |
| `shared/storyagentRuntimeSource.json`、`shared/knowledgeRuntimeSource.json` | 固定上游源版本 |
| `server/` 其他模块 | WebSocket、顾问任务、外部通道 |

## 测试入口

| 路径 / 命令 | 用途 |
| --- | --- |
| `src/__tests__/` | 默认Vitest核心套件；其他平台脚本见package.json |
| `npm run test:run` | 核心回归；单独执行不包含构建和测试预算reporter |
| `npm run verify:full` | 核心测试预算（≤20文件/≤200用例）、双构建及diff检查 |
| `npm run build` | 生产构建 |
| `npm run docs:build` | 文档站构建 |

## 不放在这里

- 单文件内部的实现细节：直接在 IDE 跳转。
- 公开 API 说明：不维护。
- 计划 / 风险 / 验证状态：分别去 `PLAN.md`、`known-issues.md`、`test-status.md`。
