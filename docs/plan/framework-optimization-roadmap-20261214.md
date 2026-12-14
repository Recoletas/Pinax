# Pinax 全面框架重构路线图（大刀阔斧版 · 2026-12-14）

> **核心判断**：Pinax 当前已膨胀至 **1,104 个源码文件 / 230,370 行代码**（仅 `src/services/` 就有 505 个文件 / 7.17 万行，`src/pages/Authoring.vue` 10,866 行，`server/` 2.23 万行）。
> 仅仅“给几个大文件拆点 composable”治标不治本。本方案按**第一性原理**做全面架构瘦身：**先砍重叠子系统与历史死代码，再统一数据与 Agent 内核，最后把前端巨石彻底重构为薄壳 + 自治域模块**。
> 总目标：**全仓净减 40%–50% 代码量（230k → ~120k 行），单页面 Vue 压到 ≤ 1,000 行，后端删掉所有双轨存储，Agent 收敛为唯一运行时**。

---

## 1. 全仓实盘规模诊断（病灶在哪）

| 层 / 子系统 | 文件数 | 代码行数 | 核心问题 |
|---|---:|---:|---|
| `src/pages/` | 15 | 29,599 | `Authoring.vue`（10,866）、`WorldBookEditor.vue`（4,949）、`Experience.vue`（3,511）、`ProseEssay.vue`（2,860）全是超级巨石 |
| `src/components/` | 239 | 74,948 | `WritingNotebookEditor.vue`（4,289）及大量历史双版本/实验面板并存 |
| `src/composables/` | 104 | 20,050 | 104 个碎片化 composable，跨页面共享状态靠顶层巨石互相传 ref |
| `src/services/` | **505** | **71,759** | `agents`（20,173 行，4 套并行 AI 链）、`world-map`（14,993 行）、`worldbook`（7,435 行）、`writing`（5,549 行）、`worldHistory`（2,813 行）、`collaboration`（1,626 行） |
| `server/` | 131 | 22,317 | Data Kernel 与旧 `localMirror` / `projectCatalogDb` / `fileBookStore` / `openclaw` / 旧 `advisor` 并存 |
| `electron/` + `shared/` | 103 | 10,670 | 仍有旧 `PROJECT_*` 平行 IPC 与过渡胶水 |
| **合计** | **1,104** | **230,370** | **核心症结：多套并行引擎 + 历史支线未隔离 + 巨石顶层调度** |

---

## 2. 六大刀阔斧架构手术（不再修修补补）

### 手术一：砍死代码与历史支线解耦（已拍板裁决，先做减法）
- **核心主干（强维护）**：写作工作台（Writing）、世界模型（World Objects + Map）、统一 AI 助手（Assistant）、Data Kernel。
- **直接物理删除（作者已拍板下线）**：
  - `openclaw`（`server/services/openclawService.js` 及关联路由/配置）；
  - `ProseEssay`（`src/pages/ProseEssay.vue`、`ProseEssay.scoped.css`、`src/services/canvas/`、`PROSE_*` 全部存储键与组件）；
  - `Notes`（`src/pages/Notes.vue`、`Notes.scoped.css`、`src/components/notes/`、`src/services/notes/` 及关联路由）；
  - `ComicStudio`（`src/pages/ComicStudio.vue`、漫画分镜专属组件与 `comicPageStore` / `STORYBOARD_*` 冗余存储）；
  - `src/services/experimental/` 与旧 `src/services/migration/` 一次性迁移器。
- **融合并彻底懒加载隔离**：
  - `OnlineExperience` 与 `Experience` 融合为唯一的独立异步域 `src/domains/experience/`（按需动态加载，与写作主干零同步耦合）；
  - `world-map`（14,993 行）作为 `world` 域下的独立异步 chunk，仅在打开地图时加载。

### 手术二：后端彻底单核化（`server/` 22,317 → ≤ 6,000 行）
- **全面终结双轨存储**：
  - 唯一真源 = 磁盘项目目录 + Data Kernel（`.pinax/index.db` + `.pinax/runtime.db`）；
  - 彻底物理删除：`localMirrorService.js`（1,165 行）、`localMirrorTransaction.js`、`routes/localMirror.js`、`projectCatalogDb.js`、`projectCatalogService.js`、`fileBookStore.js`、`fileProjectStores.js`、`fileCollectionStores.js`、`worldbookFileRepository.js`、`browserSourceArchiveStore.js`、`writingStorageCodec.js`、`assistantEditJournal.js`（浏览器侧旧 journal）以及 `electron/ipc` 全部旧 `PROJECT_*` 通道；
  - 浏览器 `localStorage` 强行收口到 **≤ 8 个纯 UI 偏好 key**，删掉 `workspacePort({ local, kernel })` 的 `local` 作品数据库分支（浏览器无项目时只显示引导/打开本地项目，不再维护第二套浏览器数据库）。
- **后端只留 4 个极简职责**：Data Kernel HTTP 薄壳、模型网关代理、本机 MCP 服务、本地媒体静态服务。

### 手术三：4 套 AI 助手引擎收敛为唯一一套（`agents` 20,173 → ≤ 8,000 行）
当前并存的 4 套重叠链路（Desktop Harness / StoryAgent-Pi / 旧 Advisor+OpenClaw+CapabilityRunner / 编辑器内联 Agent）统一收束为 **唯一的 3 层 Agent 架构**：
1. **Context Assembler（唯一上下文装配器）**：统一从 Data Kernel 拉取「跨书偏好 + 本书方向/文风 + 命中对象四层正文 + 章节原稿」，彻底废除各链路各拼各的 prompt。
2. **Runtime Adapter（薄运行时适配）**：`Desktop ACP (Antigravity)`、`Desktop Codex`、`Direct Model API` 三个薄适配器实现同一个 `sendTurn / compact / abort` 接口；直接删除 `openclawService.js`、重复的 `advisorAgentRunner`、`capabilityTaskRunner`、`structuredGenerationRunner`。
3. **Proposal & Receipt Engine（唯一提案交易层）**：审稿修复、正文改稿、新建章、改设定、改大纲全部走 `@pinax/core` 的统一提案事务 + 权限三态（`allow / ask / deny`）+ `runtime.db` 回执。

### 手术四：三大前端巨石彻底重构为「薄壳 ≤ 800 行 + 自治域模块」
不再满足于“10,866 行拆成 5,500 行”，直接按页面壳 ≤ 800 行重建：
- **`Authoring.vue`（10,866 → ≤ 800 行，import 125 → ≤ 20）**：
  - 顶层只做布局装配和唯一 `AuthoringSession` 状态容器；
  - 拆为 4 个自治子域：`ChapterTreeDomain`（左侧目录/卷章管理）、`ProseSurfaceDomain`（中央编辑面/双栏/批注）、`InspectorDomain`（右侧大纲/角色/设定/历史）、`AssistantDockDomain`（助手面板/审阅差异）。子域之间只通过显式事件/只读投影通信，禁止互改内部 ref。
- **`WorldBookEditor.vue`（4,949 → ≤ 800 行）**：
  - 废除旧酒馆多桶表单和手工同步代码，直接基于 Data Kernel 的 3 本体（`entity | event | concept`）+ 自定义 `domains` + 四层正文 + 派生关系图重写为极简工作台。
- **`WritingNotebookEditor.vue`（4,289 → ≤ 800 行）**：
  - 立即合入 `feat/framework-optimization`（`87db8d14`）并把剩余的命令菜单、IME/剪贴板、选区/历史、结构命令全部抽成零 Vue 耦合的 ProseMirror 引擎模块，Vue 组件只保留挂载壳与 CSS；所有装饰器（含 `assistantEditDecorations`）共用 `WeakMap<Doc>` 位置缓存与同块去重。

### 手术五：前端目录按「领域垂直切片」重组（消灭 505 个散装 Service）
把横切的 `src/services/`（505 文件）+ `src/composables/`（104 文件）+ `src/components/`（239 文件）逐步收拢为清晰的垂直领域包（`src/domains/`）：
```text
src/
├── kernel/          # 唯一 Data Kernel Client + 类型化错误 + 乐观并发
├── domains/
│   ├── writing/     # 编辑器引擎 + 写作工作台（组件 + 状态 + 命令内聚）
│   ├── world/       # 3 本体对象 + 四层编辑 + 图谱 + 懒加载地图
│   ├── assistant/   # 唯一助手会话 + 提案审阅 + 权限与偏好
│   └── experience/  # 独立懒加载互动体验域
└── shell/           # 应用外壳、主题、纯 UI 偏好（<= 8 个 localStorage key）
```
同步解散 `src/services/api.js`（1,348 行），按域归位。

### 手术六：硬架构门禁与性能指标（用机器锁死，不靠自觉）
在 `scripts/architecture/structure-budget-check.mjs` 和 ESLint 中直接落硬闸门：
- **单文件硬上限**：任意 `.vue` 页面 **≤ 1,000 行**，任意纯逻辑模块 **≤ 400 行**；
- **依赖方向硬禁止**：禁止页面直接读写 `localStorage` 存作品数据；禁止域之间跨内部文件互相 import（只允许走域根 `index.js`）；禁止零循环依赖反弹；
- **打包体积硬预算**：`Authoring` 主 chunk 从 **1.2 MB → ≤ 450 KB**，地图/PDF/mammoth/体验页全部独立异步 chunk；
- **全环境验收闭环**：修复 WSL 下 C20 浏览器探测，确保 `pinax-core test` + `verify:full`（`<= 30 文件 / <= 290 用例`）+ `data-kernel-conformance`（C1–C20）+ `mcp-conformance`（61 项）一键全绿。

---

## 3. 执行节奏（先收口，再按刀落）

| 阶段 | 核心动作 | 预期净效果 |
|---|---|---|
| **Wave 0（收口 + 砍支线）** | 推 `pinax-core v0.50.3`；提交当前 `main` 工作区；合入 `87db8d14` 并修 2 处微瑕；直接删除 `openclaw` / `ProseEssay` / `Notes` / `ComicStudio` | 基线干净、零分叉，立减 ~15k+ 行 |
| **Wave 1（断旧 + 融合体验）** | 地图切净 Kernel；`OnlineExperience` 融入 `Experience` 独立懒加载域；**物理删除**全部 `localMirror*` / `projectCatalogDb` / `fileBookStore` / 浏览器作品 DB 路径 | 后端 `22k → ≤ 6k` 行，彻底消灭双轨 |
| **Wave 2（合 AI）** | 4 套 Agent 链路收敛为唯一 `Context + RuntimeAdapter + Proposal` 三层 | `agents` `20k → ≤ 8k` 行 |
| **Wave 3（拆巨石）** | 重构 `WritingNotebookEditor`、`WorldBookEditor`、`Authoring.vue` 全部压到 **≤ 800 行**，前端按垂直域归位 | 主页面代码减 **85%+**，首屏包体积砍半 |
| **Wave 4（锁门禁）** | 收紧 ESLint 依赖护栏与架构预算上限，修通 WSL C20，全量门禁与桌面版同步发版 | 彻底锁死架构不反弹 |

---

## 4. 量化目标对比（大刀阔斧前后）

| 指标 | 当前实盘（Dec 14） | 重构完成后目标 |
|---|---:|---:|
| 全仓源码规模 | 1,104 文件 / **230,370 行** | **≤ 550 文件 / ≤ 120,000 行（净减 ~48%）** |
| `Authoring.vue` | 10,866 行 / 125 import | **≤ 800 行 / ≤ 20 import** |
| `WorldBookEditor.vue` | 4,949 行 | **≤ 800 行** |
| `WritingNotebookEditor.vue` | 4,289 行 | **≤ 800 行** |
| `server/` 后端代码 | 131 文件 / 22,317 行 | **≤ 35 文件 / ≤ 6,000 行** |
| `agents` 子系统 | 20,173 行（4 套并行链） | **≤ 8,000 行（唯一 3 层引擎）** |
| `Authoring` 打包体积 | 1,199 KB | **≤ 450 KB** |
| 作品数据 `localStorage` | 仍保留 `local` 模式双轨 | **0（彻底废除）** |
