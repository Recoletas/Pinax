# Pinax 从零到 0.0.2 的真实演进历程与可复现提示词流

> **数据来源**：`Pinax` 主仓（696 commits，2026-04-28 ～ 2026-12-03）与独立内核仓 `pinax-core`（20 commits，`v0.1.0` ～ `v0.46.0`）真实 Git 提交历史。
> **文档用途**：1）以真实提交里程碑证明系统的渐进式工程演化；2）提供一套精简、结构化、无冗余的 8 阶段提示词流，按序执行即可从零复现 `Pinax 0.0.2` 完整系统。

---

## 第一部分：基于 Git 提交历史的真实演进进度（8 个月 / 696 Commits）

| 月份 | 提交数 | 核心演进主题 | 代表 Commit（真实 SHA） |
|---|---:|---|---|
| **2026-04** | 4 | 最小对话与入口原型 | `ee085184` (`framework0.1`) → `c1f946fa` (`chatok`) → `9685ec56` (`main_entry`) |
| **2026-05** | 51 | 上下文管理、写作页、笔记/散文/插图雏形与记忆分支 | `7d897ecf` (`context`) → `036db2d0` (`write0.1`) → `b70777c6` (`note`) → `c7c9632a` (`picture`) → `cb18c94b` (`branch_mem0`) |
| **2026-06** | 168 | 结构化世界设定、Voronoi/板块驱动世界地图引擎、性能剖析与安全加固 | `78b8f313` (structured settings) → `f8751e3e` (voronoi map) → `78d081ff` (PerfCollector) → `6010060d` (DOMPurify 安全清理) → `4e8eca1d` (azgaar 板块高程) |
| **2026-07** | 38 | 实时联机跑团房间、视频任务网关、漫画分镜连贯性与顾问生命周期 | `0c6bcab9` (online room) → `f0d52c78` (video gateway) → `271c764d` (advisor lifecycle) → `4ffb37c9` (MiniMax video) |
| **2026-08** | 123 | 首版内测基线、全页应用内手册、统一模型配置、跑团回合事务与分支模型（R0–R4） | `1dea67b3` (内测基线) → `5b7c1223` (全页文档) → `ddf64567` (turn transaction & branch) → `517db888` (worldbook activation) |
| **2026-09** | 107 | 统一创作工作台（`Authoring`）、离线知识读模型、定向剧情推演与 Web Beta 闭环 | `bb889c81` (unified authoring) → `6b7a0175` (offline knowledge) → `949f817b` (directed rehearsal) → `c1434d10` (web beta) |
| **2026-10** | 181 | 混合目录与中央标签页、StoryAgent 原生会话/排队/澄清流、本机项目 MCP（19 工具）与 RAG | `7272ff8f` (tabs & directory) → `13785848` (unified model menu) → `51afedfc` (queue & steer) → `0a9487dc` (本机 MCP 19 工具) → `b67331a9` (安全评审修复) |
| **2026-11** | 19 (+17 core) | **架构大重构**：抽取跨端纯业务内核 `@pinax/core`（`v0.1.0`→`v0.45.0`）、SQLite 目录 FTS5 索引、双轴小说世界模型（Dexie v12 / Backup v24）、Windows Electron 桌面版 `0.0.1` | `955a807`～`e56a0bc` (`pinax-core` 抽取) → `af965024` / `75d95170` (SQLite catalog) → `fdc7fa12` (`pinax0.0.1`) |
| **2026-12** | 5 (+3 core) | 本机/WSL Codex & Antigravity 自动检测、ACP 会话恢复与 `/compact`、jsdiff/ProseMirror 行内审阅、全局助手、借鉴 InkOS（意图/伏笔/运行日志溯源/MCP 逐句核对/体验现场栏）、`pinax0.0.2` 发布 | `388f6bea` (desktop harness & GlobalAssistant) → `e86e274a` (InkOS 借鉴 + Core `v0.46.0`) → `b671a6e9` (`pinax0.0.2`) |

---

## 第二部分：完整精简、可复现的 8 阶段提示词流（Prompt Chain）

> **使用说明**：以下 8 条提示词按真实架构依赖顺序编排，每一阶段在前一阶段通过验收后执行。全局通用工程铁律在 Prompt 1 一次申明，后续阶段直接复用。

---

### Prompt 1：工程骨架、本地写作工作台与全局约束
> **对应演进**：2026-04 ～ 05、2026-09 ～ 10（`AppShell` / `Authoring` / 混合目录 / 中央标签页）

```text
请使用 Vue 3 + Vite + Express 从零搭建本地优先的长篇小说创作工作台 Pinax（前端 src/，本地服务 server/，共享契约 shared/）。

核心能力：
1. 工作台外壳（AppShell）：左侧混合项目目录（默认分组：正文、构思、设定、资料、素材，支持拖拽排序与章节顺序视图分离）、中央资源标签页（每部作品共用一个正文标签和一个设定标签）、右侧按需工具栏。
2. 正文写作编辑器（ProseMirror）：支持逻辑「写作单元（Writing Unit，含稳定 unitId 与内容指纹）」、整本 TXT/Markdown 导入与单章追加导入、跨段编辑与撤销、专注全屏（Esc 退出）、选区浮条（批注/收集素材/引用）及章节历史快照。
3. 基础数据持久化在浏览器本地，写作、排版、查找与备份完全不依赖 AI 或账号。

全局工程约束（贯穿所有后续阶段）：
- 外部输入只在唯一边界校验并归一化，内部纯函数不堆叠防御性空判或 try/catch 吞错。
- 严格控制核心单测预算与页面体积，不写只镜像实现的无意义测试。

验收：能新建/导入一部多章作品、编辑保存刷新不丢失、调整目录不破坏章节导出顺序，Vitest 与 Vite 构建通过。
```

---

### Prompt 2：世界书设定、参考资料归档与程序化世界地图
> **对应演进**：2026-06、2026-10（`worldStore` / `Worldbook` / `WorldMapPage` / 来源归档）

```text
在现有工作台上增加「世界书设定」「参考资料归档」与「程序化世界地图」三个模块：

1. 世界书设定：支持人物、地点、势力、规则条目；中央自由正文 + 属性按需展开，右栏提供同类条目、关系图与正文提及悬停预览（点击浮卡直达设定）。
2. 参考资料归档（IndexedDB）：支持导入 TXT / Markdown / PDF / DOCX，本地提取文本（扫描版 PDF 显式标记需要 OCR），原文归档与提取出的设定分开保存，支持关键词检索并溯源到原段。
3. 世界地图引擎（Web Worker）：基于 Voronoi 网格与板块驱动高程生成地形底图（等高线、坡面阴影、海岸线与河流水系），支持将地图节点与世界书「地点」条目绑定并反向跳回正文字面提及。

验收：导入资料可检索命中原文；正文悬停匹配词条可预览并打开设定；地图生成不阻塞主线程且已绑定地点可聚焦回稿。
```

---

### Prompt 3：叙事写作助手、受控推演与统一模型配置
> **对应演进**：2026-07 ～ 10（`AuthoringKnowledgeAssistant` / `authoringNarrativeRun` / 模型目录）

```text
在工作台接入可选的 AI 写作助手、剧情推演与统一模型管理（写作本体仍保持离线可用）：

1. 模型设置（设置 → 模型）：按「文本与助手 / 图片 / 视频」分类管理 API 供应商配置，密钥仅存本机/浏览器且绝不进入作品备份；每次请求冻结当前模型与权限快照。
2. 写作助手（右栏 + 顶栏全局助手页面 GlobalAssistant，共用作品会话）：
   - 支持 @ 引用章节/设定、正文选区「在助手里引用」（携带来源章节与字符区间）、排队追问、编辑重答与「另开对话（fork）」。
   - 权限分三档：只读 / 审阅修改 / 自动修改；审阅模式下所有改稿先产出提案，绝不绕过作者直接覆盖正文。
3. 剧情推演（Rehearsal）：同步当前光标所在段落的时间/人物/地点线索，流式生成候选并即时保留，后续失败不抹除已校验候选。

验收：未配模型时写作正常；配置模型后可按权限审阅采纳或撤销改稿，停止生成不丢失已保留候选。
```

---

### Prompt 4：视听扩展与可控剧情体验（跑团 / 联机）
> **对应演进**：2026-07 ～ 08（`ComicStudio` / `ProseEssay` / `Experience` / `OnlineExperience`）

```text
围绕同一部作品与绑定世界书，增加三个可选扩展工作面（不作为写作前置步骤）：

1. 素材与媒体库（IndexedDB 二进制存储）：收纳正文摘录、导入图像与生图候选；迟到的异步生图结果不覆盖新请求。
2. 漫画与视频分镜（ComicStudio / ProseEssay）：以章节为来源拆分画格或视频镜头、编排对白并绑定独立图片/视频模型渠道；单格失败保留既有结构。
3. 剧情体验与联机（Experience）：实现回合事务、2d6 轻规则检定（骰点冻结、重试不重掷）、分支快照与失败分支隔离，支持通过邀请码进入实时联机房间。

验收：跑团刷新后可完整恢复会话与冻结骰点；漫画/分镜保存后可重开编辑；各扩展严格按作品 ID 隔离。
```

---

### Prompt 5：抽取跨端纯业务内核 `@pinax/core` 与本地 SQLite 全文目录索引
> **对应演进**：2026-10 ～ 11（`pinax-core` `v0.1.0`→`v0.16.0` / `server/services/projectCatalog` / `server/mcp`）

```text
进行架构解耦，将平台无关的纯业务逻辑抽离为独立 npm 包 `@pinax/core`（不依赖 DOM / Electron / Pinia），并通过离线 tarball（vendor/core/）供多端消费，同时补齐本机项目索引与外部 MCP：

1. `@pinax/core` 纯业务内核：抽离 Book / Chapter / Worldbook / Outline（含环检测 OUTLINE_CYCLE）/ Note / Material 领域用例、Agent 提案与事务日志、资料解析、媒体/漫画/分镜与跑团运行时；宿主通过 Port 接口注入存储与随机源。
2. 本地 SQLite 项目目录索引（server/services/projectCatalog）：在项目 `.pinax/project.sqlite` 中以 `catalog_*` 命名空间建立源文件、条目、FTS5（trigram）触发器、中文 1～2 字短词索引（`catalog_short_fts` + `catalog_short_pending`）以及大纲端点/边表（禁自环）。
3. 本机通用项目 MCP（server/mcp，公网强制禁用）：提供本地项目只读检索、整目录导入（默认 dryRun）与受限写提案（仅写 `.pinax/proposals/`，realpath 防符号链接逃逸）。

验收：`@pinax/core` 在纯 Node 环境下独立通过全部合同单测与打包消费烟测；源文件修改重同步后 FTS5 与中文短词命中同步更新。
```

---

### Prompt 6：双轴小说世界模型账本与完整工作区备份
> **对应演进**：2026-11（`@pinax/core v0.45.0` / Dexie v12 / Backup v24）

```text
在 `@pinax/core` 与浏览器 IndexedDB（`pinax-memory-history`，Dexie v12）中实现「双轴小说世界模型账本」与可校验全量备份：

1. 双轴事实账本：区分故事时间轴（validInterval）与作者记录轴（recordedSeq）；支持 worldClaims（命题）、factVersions（经 supersedes 构成更正链）、evidenceSnapshots（原文锚点）、knowledgeEvents（人物获知渠道与时点，可独立于正式事实存在）、disclosures（读者揭示）与 claimUses（用稿依赖反查）。
2. 试写分支（WorldFork）：从指定正史 recordedSeq 截面分叉并继承当时的事实与人物认知；分支与正史按 scopeKey 严格隔离，支持预览段落依赖后单独采纳回正史；地图可按地点、故事日与记录截面筛选正式事件并回跳原文。
3. 完整工作区 ZIP 备份（workspaceBackupBundle，账本格式 v24 落盘 `ledger/fact-ledger.json`）：导出清单附 SHA-256，恢复前在隔离库预检并展示变更范围，失败自动回滚不覆盖活库。

验收：未确认人物听闻不出现在正式事实查询；事实 v1→v2 更正可精确定位受影响稿段；ZIP 隔离恢复后清单哈希、命题 ID 与原文出处全一致。
```

---

### Prompt 7：Windows Electron 桌面宿主、原子文件事务与本机/WSL 运行器
> **对应演进**：2026-11 ～ 12（`electron/` / `pinax0.0.1` → `pinax0.0.2`）

```text
将应用封装为安全的 Windows Electron 桌面版（electron/），实现磁盘原稿单一事实源与本机/WSL AI 运行器接入：

1. 沙箱与安全守卫：启用 app.enableSandbox()、contextIsolation、webSecurity；拦截非可信导航与新窗口；所有 IPC（project.* 异步 invoke + project.manuscript 同步 sendSync）核验 mainFrame 信任源；失败响应经 BLOCKED_DETAIL_KEYS 过滤敏感正文与密钥。
2. 原稿绑定与 SQLite v3 原子写入（electron/projects/）：磁盘 `.txt/.md` 为单一事实源，`.pinax/project.sqlite`（迁移 001～003）保存条目修订、SHA-256 与待提交部分索引；保存走「校验 expectedRevision → 同目录暂存 → 原子替换 → 更新 SQLite」，异常中断由 recoverInterruptedWrites() 自动修复或报 repairCases。
3. 本机/WSL 运行器自动检测与受限写回（electron/harness/）：
   - 动态自动检测本机与 WSL 中的 Codex（app-server JSON-RPC，固定只读）与 Antigravity（ACP SDK，持久绑定 sessionId 优先 session/resume，支持 `/compact` 摘要压缩），绝不硬编码个人本机路径。
   - 挂载 4 工具审阅内置 MCP（search_chapters / read_chapter / find_settings / submit_chapter_edits）：写提案须持本轮 edit-grant.json 且受章节白名单、1～20 处、长度上限与防区间重叠约束，仅写 edit-proposal.json（saved:false）。
   - 稿面用 jsdiff + ProseMirror ChangeSet + Floating UI 渲染行内差异与采纳/拒绝按钮，自动修改核对哈希直写并支持按 adoptionId `Ctrl+Z` 批量撤销。

验收：外部改稿触发 DESKTOP_STALE_REVISION；模拟写入中断重启仅推进修订一次；重复原句按 offset 精确替换目标一处并可 Ctrl+Z 完整还原。
```

---

### Prompt 8：上下文可控性增强（借鉴 InkOS 思路）与发布收口
> **对应演进**：2026-12（`e86e274a` / `@pinax/core v0.46.0` / `pinax0.0.2`）

```text
在保持“人写为主、AI 受控协作”定位的前提下，补强写作上下文可控性、审稿证据校验与体验现场状态，并完成发布收口：

1. 作品创作方向与伏笔上下文：在「项目资料」保存长期意图（authorIntent）与当前重点（currentFocus，各 ≤800 字），作为最高优先级受保护上下文注入并纳入推演依赖哈希；按埋点、预计回收章与邻文匹配选入本章相关未回收伏笔。
2. 运行日志溯源（agentRequestTrace）：记录每次请求各上下文块的字符数、截断前后长度、丢弃原因及检索命中依据，不含密钥且不阻塞主请求。
3. 逐句核对的章节审查报告（pinax_chapter_review_submit）：强校验 contentHash、逐字原文引用、UTF-16 边界与重复句绝对 offset，丢弃无有效证据的意见并回传 accepted/discarded 计数。
4. 体验页轻量重构：将状态栏精简为由当前状态推导的「当前现场」侧栏，并基于已提交 turnRecords 支持同回合多分支回复切换。
5. 发布门禁与自动化构建：通过完整 verify:full（StoryAgent / Vitest 预算 / lint / Vite 构建 / 架构预算 / 文档构建）与 desktop-foundation-smoke，配置 GitHub Actions 打包 Windows x64 ZIP 与 SHA-256 校验文件发布 Release。

验收：改动创作方向或伏笔后旧推演标为过期；缺引用的审稿意见被拒绝；verify:full 与桌面基础烟测全部 exit 0。
```
