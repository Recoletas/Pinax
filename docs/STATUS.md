# Status

<!-- 多 session 共享短期状态；长期历史见 docs/LOG.md，完整路线见 docs/PLAN.md。 -->

## 当前安排

2026-12-03 桌面助手权限与 Core 0.49.2 对齐。Codex 和 Antigravity 支持章节创建、改名、正文、大纲和设定提案，超范围修改可按次或按会话授权。[实现与验收](./plan/assistant-permission-and-capabilities-plan-20261203.md)

2026-12-03 主工作区已接入助手改稿范围检查、可定位的本地预检、摘要分轨、动作确认、当轮技法、文风档案与草稿会话。桌面尺寸浏览器和脚本化供应商验证记录见[助手工作流实施记录](./plan/inkos-assistant-workflow-plan-20261203.md#_4-主工作区实施记录)。Windows 安装包待更新。

服务端 StoryAgent 启动器默认读取 `server/storyagent.config.json`，配置示例同放 `server/`，可通过 `PINAX_ADAPTER_CONFIG` 指定路径。根目录 `adapters/` 已移除。[部署配置](./engineering/agent-runtime-deployment.md)

2026-12-03 主工作区接入 W3、W4、过期指纹、P3 及体验 E1–E6。宿主固定使用 Core 0.48.0（`dc87c05`）。改稿回执、章后结算、模型路由、小说开场、回传候选事实、配图缓存、分支重跑和互动故事导出的入口见[实施记录](./plan/inkos-remaining-roadmap-20261203.md)。验证使用隔离的浏览器和模拟供应商；Windows 安装包仍为原版本。

2026-12-03 InkOS 第一阶段 W1／W2 已接入主工作区。写作上下文可按本书短名召回未回收伏笔。「章回结算」支持带原句的伏笔提议与逐条采纳，采纳更新原台账。MCP、桌面正式核对和编辑器模型校对共用引文校验。固定 Core v0.47.0（`0b7969d`）。组合验证：verify:full 30 文件／290 例，独立 Core 86 例，MCP 协议 47 项，世界书结算 109 项，桌面助手上下文烟测及模拟模型浏览器提议／拒绝／采纳／刷新通过。当时未验收桌面运行器实机与真实模型调用。F 版开发环境的当前状态见下文。[剩余路线](./plan/inkos-remaining-roadmap-20261203.md)

书级长期意图与当前重点位于「项目资料」。运行日志可追查资料问答的检索决策以及桌面正文的原词命中。体验页现场栏读取当局场景、公开线索及资源账本，档案按需打开。回复候选按关联回合和快照切换。[第一批源码对照](./plan/inkos-borrowing-plan-20261201.md)

桌面版在「设置 → 模型 → 文本与助手」通过「导入与检测」添加本机或 WSL 的 Codex、Antigravity，首次读取的 CLI 模型目录按安装保存到本机，后续可在设置里手动刷新。API 配置和本地助手可分别勾选输入框菜单中的模型；隐藏当前项保留对话选模。桌面对话保存 Codex 线程或 Antigravity 会话的绑定。同一运行器切模型、切改稿权限可接着聊，穿插 API 问答时补发最近的新增对话。最近三个连接可热复用，空闲十分钟释放进程，下次提问恢复原生会话。首次连接或运行器明确报告会话失效时发送已有摘要和有界历史。长菜单支持搜索，选项支持方向键选择，沿用作品助手对话历史和停止操作。Codex 使用 app-server 线程，Antigravity 通过 ACP SDK 建立会话。权限菜单可选择只读、审阅修改或自动修改，正文工具按本轮授权章节提交替换，读稿和替换沿用文件版本与正文位置，同句重复时按命中位置区分，Pinax 核对后写回原稿。 桌面助手输入框输入 `/` 可选 `/compact`。Codex 与 Antigravity 用所选模型压缩较早对话，保留聊天记录和最近两轮，后续新建运行器线程时使用摘要。反重力自动修改从核对直接保存，同章更新保留稿面滚动位置；写入失败时才显示待采纳的差异。待采纳的正文修改在原段落显示，采纳后恢复普通正文，Ctrl+Z 撤销这次写入。正文差异用 jsdiff 计算，编辑事务的改动范围由 ProseMirror ChangeSet 跟踪。改动处悬浮或键盘聚焦时显示采纳勾和拒绝叉，由 Floating UI 定位，长新增文字就在原处滚动。原段 ID 变化时，按唯一原文或上下文重新定位。同一作品对话连续追问可复用连接。引用选段时以选段和问题为主，按来源章节和字符位置核对原文，随问附上每处选段前后的几段正文，位置失效时只使用唯一命中，冷启动最多补最近 2,400 字符历史。桌面本地助手按问题自行检索全书，可限定前文，按命中位置分页阅读当前章或其他章。章内同词多处出现时返回带行号和位置的候选片段，选段附来源 ID 和位置。普通问答按需读稿，正式章节核对保留全文读取凭据。设定独立刷新。正文提及悬停可看简介，点浮卡中的条目打开设定。桌面正文标点与普通文字共用字体和固定间距，组字期间沿用正文排版。正文自动联想默认关闭，菜单选择保存在本机；启用时通过文本模型补写，取光标前最多 720、后最多 240 个字符，保留跨段前文。每部作品的主区共用一个正文标签、一个人物与设定标签。旧布局恢复时优先保留当时正在看的标签，右侧仍可对照原文。桌面编辑器在「设置 → 写作 → 复制与粘贴」分别设置复制、粘贴方式，默认带格式复制、匹配当前位置粘贴。正文段首退格、段尾 Delete 均可跨写作单元接段，光标停在接合处。跨段选区可正常删除、剪切、输入覆盖及粘贴，沿用编辑器撤销。整章清空仍留历史快照。跨单元撤销恢复原稿段落分隔。选区右键可清除字符格式。正文粗体、斜体的末尾可用退格解除格式，开头可用 Delete；粘贴为纯文本的成对星号也支持这个操作。助手提问框关闭系统拼写检查。正文选区通过「在助手里引用」加入当前对话的右栏输入框，随提问发送。工具调用与运行器报告的本轮用量随回答保存；悬停用量可查看输入、缓存与输出明细。外部 MCP 送回的章节报告保存在作品的 `.pinax/reviews`，可从助手「对话」查看。

人物与设定的相关事实和人物见闻在设定工作区「场景与经历 → 本书世界模型」查看，按作品和条目 ID 关联。

| Owner/session | Worktree | Branch | Scope |
|---|---|---|---|
| Codex / 2026-11-06 分工前置收口 | 主工作区 + 独立 pinax-core + Pinix | `main` / `refactor/core-host-migration` | Core 0.16.0（e56a0bc）已抽取体验/跑团业务：共享运行时状态与动作、完整回合事务、会话/分支恢复、检定/骰点/回执、场景/资源/同伴、主持步骤、观察器及触发流程。gameStore只绑定共享运行时，原服务路径转发或注入Host端口。状态容器、浏览器存储/去抖、Web Locks、安全随机源、模型通道与页面事件留Host；保留原ID、存储键和版本，不迁作者数据。修复分支恢复误选失败回合快照；Pinix对齐旧场景上下文与不固定输出长度，保留原模型通道。本轮Web/Pinix verify:full均exit0（30文件290例 / 20文件200例），两端跑团315项与会话故障矩阵20项通过；Core85例、245模块Node独立导入、静态检查和隔离npm消费通过。两端真实浏览器验证离线生成/重试、冻结骰点、刷新恢复、失败分支隔离与取消落盘；Pinix mobile:check/build/sync通过。未做APK/真机或真实模型质量验收。本批体验/跑团已不再保留Host业务副本；SQLite派生目录已接Worker、本地HTTP与MCP显式检索/同步；六类Store及大纲边的Node文件参考Host已接，现有UI存储切换、原生适配和设备验收仍另列。Next未改，未推送/部署或重启用户服务。 |
| Codex / 2026-11-05 Core 分离接续 | 主工作区 | `main`（`af96502`） | 2026-11-06 推送前组合验证已通过：verify:full exit 0（30文件/290用例）、Core包消费通过。最新11-06分工基线已见上一行（0.9.0及共享修改/写入接口）；以下为11-05历史：Web 章节 composable/adapter、章节 Host 用例及离线 Catalog 已改为消费独立 `@pinax/core` v0.8.0，来源 `f7af2ad11db14ca95bdc7d433d8f92c9d93fcc31`；tarball/provenance 位于 `vendor/core`，npm 离线安装新增1包，package/lock 已更新。打包/消费脚本不再使用宿主副本；旧副本三处大纲校验 WIP 与历史用例保留待移交。后续顺序已写回现有计划：写入事务→共享Harness→三端适配→官方扩展合同。未修改独立仓库、Pinix/Next、助手交互或用户数据；未测试/构建/门禁、未主动刷新/重启/部署。 |
| Qoder / 2026-10-31 共享业务内核统一计划 | 主工作区 | `main` | 作者要求 Web / Pinix / Next 三端共用同一业务内核：已起草[统一计划](./plan/business-core-unification-plan-20261031.md)与[M0 盘点](./plan/business-core-inventory-20261031.md)；首个“章节 CRUD”纵切片已落 `packages/core/`（ChapterStore 端口、章节 domain/usecase、异步+同步 Service、内存 Store、8 条合同测试）＋ Web adapter `src/services/writing/chapterCoreStore.js`（7 条测试）＋ `useChapterCore` 页面接入；Authoring 的“新建章/保存当前章/双栏保存/删除章/切章读取校验”均已走 Core。`test:core` 8/8、Web 侧 7/7、`lint:core` 0；完整合同门禁 22/22 文件、215/215 用例（预算显式从 20/200 抬到 22/215），`architecture:check` 与 `npm run build` 均 exit 0，`lint:delta` 无新增 error（Authoring 有 1 条既有未用变量警告）。三端共享形态**已拍板：`@pinax/core` 作为独立仓库 + 独立 npm 包，三端引用打包产物**（不 monorepo、不 submodule；0.x exact pin、正式走私有 registry）——`core:smoke` 已用 `npm pack` tarball 在临时消费项目安装并跑 create/save/stale/read/remove，通过；README 已澄清「当前是章节切片、非完整 Core」「无依赖 = 平台无关、非零功能/零体积」。**Pinix 已接入 Core**：`package.json` 以 `file:` tarball 引用 `@pinax/core`，新增 `src/services/writing/chapterCoreStore.js`（`createNativeChapterStore`）＋ `chapterCoreStore.test.js`，`npm install --ignore-scripts` 后目标 `vitest run` 7/7、eslint 0；Pinix 的 Authoring 页面调用点尚未替换为 Core（与 Web 同为下一切片），Next 仍未加依赖，未迁移数据。**保存语义已上提**：Core 新增 `applyChapterPatch`/`CHAPTER_SIDECAR_KEYS`（`packages/core/src/domain/chapterPatch.js`，+6 合同测试，Web 预算显式抬到 23 文件/221 用例、`verify:contract` 221/221 exit 0、build+architecture:check exit 0）；Web 与 Pinix 的 store `update` 均改调它，两处重复规则收为一处。本地 `file:` 刷新陷阱已在 Core README 记账。Pinix 的 Authoring 页面调用点尚未替换为 Core（下一切片），Next 仍未加依赖，未迁移数据。**独立仓库已推送**：`@pinax/core` v0.1.0 在 `/home/livid/pinax-core`（main `955a807`+tag `v0.1.0`，19 文件，本机 `npm test 14/14`+`pack`+`smoke` 全绿）已推到**私有** `git@github.com:Recoletas/pinax-core`，`origin/main` 与本地同步。**SSH 转发已修**：`~/bin/ssh`（PATH 优先）原先对所有连接强推 `-p 2222`，把 `git@github.com` 等普通主机也拖到 github 不监听的 2222 → 超时（连 `~/.ssh/config` 里 amd-radeon 的 Port 34790 都被覆盖）。现改为**只有 amd-radeon/36.150.116.206 走 2222 隧道，其余透传真 `/usr/bin/ssh` 由 config 决定**。验证：`ssh -G github.com→port 22`、`ssh -T git@github.com` 直接认证（无 GSSAPI 挂起）、`git ls-remote`/`fetch` 对 pinax-core 与 Pinax 两仓均 OK，**不再需要 `GIT_SSH_COMMAND`**。原脚本备份在 `~/bin/ssh.bak.20261101`、`scp.bak.20261101`（amd-radeon 保持原 2222 行为；若它实为 34790，从 `TUNNEL_HOSTS` 删掉即可）。仍待办：`publishConfig`/发 npm 包、把 Pinax/Pinix 的 tarball 源切到独立仓库、`packages/core` 从主仓退役；`~/bin/ssh` 这个全局劫持建议按主机 scope（属用户文件，未擅自改）。内存参照适配器也已改用 `applyChapterPatch`。**Core 覆盖面**：已抽入 写作两级（书+章节）+ 世界书条目 + **大纲节点+边**（节点：`OutlineNodeStore`/`applyOutlineNodePatch`,乐观并发、update 白名单 title/intent/status/order、+11 测试；边：`OutlineEdgeStore` + 异步/同步 service,自环/缺端点判无效、按 (kind,from,to) 去重、+8 测试;新增码 `OUTLINE_NODE_*`/`DUPLICATE_OUTLINE_NODE`/`OUTLINE_EDGE_NOT_FOUND`/`DUPLICATE_OUTLINE_EDGE`）。大纲竖切片**已闭合**（节点+边+换父级/重排环检测：`planOutlineMove`/`isDescendantOrSelf` 纯函数 + `store.move`,禁移到自身/后代 `OUTLINE_CYCLE`、置根、设 order、乐观并发;新增码 `OUTLINE_CYCLE`）。笔记域+资料域已抽入（`NoteStore` + 异步/同步 service + `createMemoryNoteStore`,集中**字数口径**（CJK 单字+英文）与**标题回退**（正文首行前18字,空正文占位归 Host）两条真实规则;正文非空、改正文重算字数、新笔记插最前、source 归一、`NOTE_NOT_FOUND`/`DUPLICATE_NOTE`,无乐观并发、富字段保留）。独立仓库 bump **v0.8.0** 已推（`0c749c1..f7af2ad`,tag `v0.8.0`）。Web `verify:contract 30 文件/290 用例` exit 0、build exit 0、`lint:core` 0、standalone `npm test 83/83`、`test:core 83/83`。**仍未抽取**：边端点存在性跨表校验、资料图片/证据/合并建模、漫画、体验、记忆/事实账本、Agent/上下文/工具、跨端迁移;且 书/世界书/大纲/笔记/资料**尚未接进任何 Host**（仅 Core 侧新增）。 |
| Codex / 2026-11-05 正文新建可导入作品/文件 + 选中文字在助手里引用 | 主工作区 | `main`（`317f4e4`） | 2026-11-06 集中提交前已通过完整组合门禁及4条隔离浏览器旅程（书稿导入/章节导入/选区引用/备份恢复）；此前逐轮“未验证/未提交”为历史，不代表当前交付状态。真实供应商压缩恢复及所有真机场景仍未验收。 按作者两处指正做的两件事：**① 正文新建可导入作品/文件**——在项目目录的「新建」里补了「导入章节…」（右键菜单子菜单与顶部「+」下拉两处），与既有「导入资料…」同一套选文件与拆章逻辑（`importPipeline.js` 抽出 `collectFolderChapters`，不复制分类规则），出口换成「往当前作品加章节」（建章与写正文走 Core，不覆盖已有章节；资料文件不随章节导入）。**② 选中文字可「在助手里引用」**——编辑器选中后的浮动工具条（B/I/批注/素材/事实）新增该按钮：把选段钉成助手的一条引用（引擎记作「作者选定内容」，带出处与字符区间），助手面板随即打开，chip 显示「章节名·选段」，作者接着提问即可；只钉引用，不代替作者发问。两条都把页面侧逻辑收进 composable（`useManuscriptImport` / 引用组装在 `useAuthoringKnowledgeAssistant.quoteSelectionAsReference`），`Authoring.vue` 10,891/125 仍在架构预算内。验证：`scripts/local-import-check.mjs` 21 项全过、新增 `scripts/ci/chapter-import-smoke.mjs` 与 `scripts/ci/selection-quote-smoke.mjs` 两条浏览器旅程全绿（导入章节落进目录树与编辑器并刷新后仍在；选中 → 工具条出现「在助手里引用」→ 助手面板展开且引用 chip 出现）、既有 `ci:authoring-smoke` 导入书稿旅程 PASS（回归）、`verify:contract` 30 文件/290 用例 exit 0、`npm run build` exit 0、`architecture:check` exit 0、`lint:delta` 无新增 error。未提交：工作区里同时有另一会话的共享内核 WIP。 作者随后要求快速修复章节批选删除、目录标题同步、停止后输入框回填、正文修改强制推演及内联接受/拒绝禁用；代码已改，按作者明确要求未跑测试/门禁，等待现场验收。另补修稿面章号不可编辑与目录误剥离作者章号：整段标题可编辑，已有章号按原文显示，同样未跑门禁。作者又纠正复选框常驻：已改为显式多选模式才显示，普通点击仅打开章节，取消/Escape 退出；未验证。 审阅结束语义补正（源码未验证）：作者明确“保留现有，忽略剩余”是结束审阅，非隐藏或重新处理；整体成功后持久化reviewStatus=completed，保留回执历史并移出当前工作集，不再显示采纳/撤销/忽略清单。旧版已全部处理且含明确discarded的工作集按已结束解释，避免现场旧UI复活；新建议另建工作集。移除上一轮新增的忽略清单。未测试/门禁、未刷新/重启。 冲突出口已补源码（未验证）：待采纳条目可“对比处理”，显示当前内容与可编辑的保存版本，作者明确保存后以当前快照重检、替换所选字段并记录真实undo；也可“保留现有，忽略剩余”，仅拒绝pending、不撤销已成功内容。未操作作者数据，未跑测试/门禁、未刷新或重启。 采纳误报补修（源码未验证）：原文唯一精确匹配允许邻近文字变化，修正批内位置偏移；精确已落盘内容只更新处理状态、不冒领撤销；相同建议去重，按逻辑条目合并并默认折叠diff，采纳按条目隔离冲突后继续其他项。现场保留控制器时批量入口使用当前组件的操作计划。未跑测试/构建/门禁、未刷新或重启服务。 助手修改审阅本轮继续收口：当前会话工作集（不隐式并入旧会话），分类行直接显示采纳/撤销、展开后逐对象操作；撤销pending=拒绝，撤销adopted=还原，拒绝/撤销回执优先于旧副本与相同内容的新proposal，写入前再过滤已拒绝项。恢复日志逆向差异、跨会话待处理保留、权限偏好记忆仍在。真实运行日志确认失败任务曾自动压缩8次后仍超限；已将整份undo回执移出固定提示、模型只读决定元数据，自动恢复收缩保留尾部并继续同任务。8451已在11任务均无executionActive时更新至本地补丁，健康正常，17份任务文件与原配置哈希不变；3001/5173未重启，无主动刷新、测试/构建/lint/门禁、提交或推送。仅服务加载/保留情况已核对，分类交互、旧拒绝与模型恢复效果均未实测；未盲目回滚作者第一章正文。 |
| Codex / 2026-10-29 合入 PR #8（MCP 工具面 + 专家团 + project-bootstrap） | 主工作区 | `main`（PR #8 头 `be9d387`） | 贡献者（Qoder）按作者共识只做本地项目路线、只改 Agent 部分、不动前端，交付 19 个 MCP 工具（服务版本 0.5.0）：8 个只读工具 + 本机 `/mcp`（stdio 与 Streamable HTTP）、`pinax_agent_ask` 复用既有 advisor、专家注册表与 3 位内置专家、`pinax_chapter_write` 只写 `.pinax/proposals/`、填充与整目录导入（默认 dryRun）、RAG 状态/同步与只读检索，以及内置 skill `project-bootstrap`（只读状态卡 + RAG/SQLite 范式）。本轮由 Codex 集成：两路只读评审各报 3 项/1 项必须修并全部修复（写路径 realpath 包含性、`pinax_project_init` 空目录闸、只读工具不再触发镜像事务回滚、smoke 门禁区分 passed 与 skipped 不再「说谎」）。本机门禁：`verify:full` exit 0（20 文件/200 例、应用与文档构建通过）、`smoke:mcp` 142 passed / 2 skipped（跳过的两条是无知识内核的 RAG 建索引与检索命中）、`mcp:conformance` 40 项 0 失败、`mcp:dameng` 71 项 0 失败（**合成语料**，非《大梦》真稿）。本机未装知识内核、未配模型：RAG 真命中与回答质量仍未验证；未部署公网、未重启本地服务。提交 `b67331a` 已推送 main（`c2d1e5a..b67331a`），server-version 按分支模型快进同步到同一提交并推送（`34582be..b67331a`）；**生产机上的 nginx 配置未改**，`location /mcp { return 404; }` 要在下次部署时同步。 |
| Codex / 2026-10-25 集中提交 | 主工作区 | `main` | 10-21～24 助手原生会话、工具执行、候选保留/采用、设定同步及写作上下文/方法修复集中交付；完整门禁200/200、集成35/35、应用27.58s/文档7.69s，exit0。文学质量仍有反例，详见LOG；本轮不部署公网、不重启本地服务。 |
| Codex / 2026-10-20 集中发布 | 主工作区与隔离发布目录 | `main` → `server-version` | 作者已授权集中提交、推送及公网部署。verify:ci exit 0（20 文件/200 例、StoryAgent 30/30、应用/文档构建、两条浏览器旅程）；完整运行包已本机构建，交付 smoke 62 项通过。已提交并推送 main `0d54a1cb`，生产分支 `34582be5` 已推送并上线。前端/运行包本机构建上传；公网 health 新能力齐全、静态哈希一致、页面无异常。配置及 25 份任务日志哈希保持一致，旧代码和运行包有备份；本地用户服务未重启。作者随后要求把 server-version 合回 main，已无冲突整合生产启动器与 Nginx 配置；本轮 verify:full exit 0（20 文件/200 例、StoryAgent 30/30、应用和文档构建通过），随合并提交推送 main。 |
| Codex / 2026-10-20 漫画连续镜头与宣传片 | 主工作区 | `main` | 已本地修正当前镜头优先、局部/空镜上下文、分镜 direction 保留、普通与精修共用参考、本书及绑定设定库归属、晚到结果不覆盖新视觉规则；独立漫画页撑满宽度。verify:full exit 0（20 文件/200 例，StoryAgent 30/30，Vite 23.44s、文档 6.12s）。10 次真实图片请求含不合格尝试，选用手部特写/无人空镜/人物参考末格，第四格背影远景仍未完全遵守。已补拍并合成 v19，130.1 秒/4K，H3 首尾与音轨保留，完整解码 exit 0。亮暗/390 已看；用户服务未重启；本轮纳入作者授权的集中发布。 |

## 当前事实

F 版《铅青时分》的 68 章绑定到桌面「铅青时分／修订稿」原文件，打开章节会同步文件首行中明确的章标题。写作页打开章节会读取文件，保存时核对读取时的内容哈希并通过 SQLite 文件事务落盘。新建章节写入项目目录。应用保留写作侧栏数据、恢复稿和编辑器元数据。

目录根部的缩进式 TXT 用原换行建立段落，混合缩进时仍保持逐段显示。助手写回后沿用原稿段落解析，旧章节重新打开时更新编辑器中的段落结构。段距沿用写作页排版，标题仅在章节标题区显示。显示层保留原文件首行和未改段落的原始格式供写回。

首页顶部显示作品工作区，书内顶部只显示本书的内容标签。关闭最后一个标签保留作品目录，已用两本隔离测试作品验证恢复、切换和刷新，F 版复核真实作品。

本机 F 版写作工作台使用电脑布局。已从该版本源码移除移动目录抽屉、底部工具栏和上下堆叠相关分支，Windows 窗口最小宽度为 1080。

写作页的「当前落笔处」、目录底部「当前」和推演顶部共用编辑器位置。移到新文本块或切回「当前落笔处」时，详情按当前结果刷新。未定位正文时显示空状态，推演请求保留提交时的目标。 设定目录的「当前落笔处」和「全部」共用条目排版与选中样式。

三个入口共用正文定位。左下「当前」展开后把时间、人物和地点线索放在对应行，推演顶部使用同一组线索。右栏可按类型筛选，人物提供预览和完整设定入口，常驻约束独立列出。

- **Windows F 盘开发版（2026-12-14）**　当前 Windows 桌面「Pinax 开发版」指向本机 `%LOCALAPPDATA%/Pinax-Development/F版开发环境/PinaxLauncher.exe`，使用 Electron 42.9.3、`app/electron/main-built.mjs`、`preload.cjs` 及 5180 界面。前端目录为 `~/.local/share/pinax-f-desktop`。启动器指定《铅青时分》修订稿，通过 `.pinax/project.sqlite` 绑定原稿文件。桌面入口与 5180 资源已核对，测试使用隔离作品。

- **2026-11-24 小说世界模型（本地验证，Core 0.45.0 / `6d19e18`）**　世界书条目可按本章时点查看正反向关系、事件角色与人物见闻，地图可按故事日与作者记录截面筛选持续事件。作者可从历史记录建立试写分支，按人物继承当时的获知渠道、信念与稿面出处，预览段落依赖后单独采纳正式事实。备份可复核分叉来源、人物经历与采纳版本。[设计与验证](./engineering/novel-world-model.md) 跨章用稿约束可从范围内回看两端证据；AI 同伴在多人查询中须明确自己的身份。

- **2026-11-23 存储（本地 main）**　长篇按章保存，工作台共享已提交书架的只读快照。修改记录、事实和决定按视图分页，更正或撤回会核对卡片版本。SQLite 目录支持无变更零写入、中文短词索引和大纲局部更新。完整 ZIP 按清单比对本地归档和媒体。助手提交、崩溃恢复和本地化清理沿用写锁与归属核验。桌面摘要、文本保存及备份已用 Linux 临时项目验证。实测数据见[开发日志](./LOG.md)。

- **2026-11-23 地图**：默认地形底图增加山地河谷表达，调整海域、坡向与地名层次；河口线止于陆水公共边。
- **2026-11-22 写作地图**：已绑定地点可聚焦、查看正式场景与字面提及并回稿面。桌面和窄屏用隔离港区样稿验证回章选区。 默认地形图按连续高程绘制等高线与坡面阴影，按实际岸线距离着色海面，并把生成的支流接到干流曲线上。

- **2026-11-06 集中交付**：Core与Catalog `af96502`；工作台与助手 `317f4e4`。完整门禁exit0（30文件/290用例、应用/文档构建、lint delta无新增error、架构10899/124在10900/125内）；4条合成浏览器旅程通过、Core包消费通过、Catalog13项隔离检查通过。kit仓库缺失的2对桥同步记skip；未调用真实模型、未部署或重启现用服务。已随后续Core与开发工具提交推送；2026-11-07已组合部署，见发布基线。

- **发布基线（2026-11-07）**：应用`02a41a62`已推main及server-version并部署公网，Core0.16。前端/生产依赖/完整运行包均本地准备，服务器不构建；verify:ci30文件290例、运行包218项、双协议原生会话与公网浏览器检查通过。配置与既有26份任务日志哈希不变；公网本机能力仍关闭，Nginx补/mcp封锁。备份与回滚见[发布回执](./agent-runs/release-20261107.md)。
- **工作区**：项目混合目录、默认分类、中央资源标签、主/旁区、原可编辑双栏已接入。首页最近打开只列作品；打开正文展开目录，回首页保留显隐。扩展仅为可信内置视图注册，没有外部插件市场；本地新界面不再把内置工作台列为已安装扩展。
- **助手**：只读/审阅/自动修改及范围授权已接线；正文生成复用推演链，建议进入原文审阅；每份校验完成的候选即时保留，后续失败不抹掉完整稿，采用先等本地收尾及远端停止。编辑提问、重答、换参数留在原会话并保留最多 8 版；fork 始终另开对话。运行任务 ID 不等于会话 ID。需要作者决定时，结构化问题显示在对话中，候选保留且不自动采用，回答后原任务续接。原生Pi会话与自动/手动压缩已在本机启用；压缩不清空可见消息或另开任务。
- **本机 MCP**　0.7.0 提供 21 个工具。目录、导入、问答与知识检索经 `projectAccess.mjs` 访问 Data Kernel。按目录或登记的作品 ID 定位。章节提案携带原文哈希并写入运行库，可通过读取工具查阅。详见[读写接口](./engineering/project-file-stores.md)。
- **本机项目初始化**　`project-bootstrap` 覆盖作品目录、导入、检索和索引诊断。`agent-skills/project-bootstrap/scripts/project-state.mjs` 可只读检查清单、章序与文件状态。
- **设定**：中央标题与自由正文，属性按需展开；右栏同类、场景与经历、表格、关系和管理，关系图在右侧。底栏提供正文提及和名称插入。旧固定分区保留在创作基调。
- **资料与知识**　项目阅读页按需读取文档。设定查询使用内核名称、别名、正文索引与一跳公开关系。资料检索通过 Storyflow 知识运行器编译正式设定投影与允许的文档，详见[检索说明](./engineering/project-catalog.md)。
- **仍未解决**：公网已启用 HTTPS。旧 HTTP 书库可经 `/http-backup` 导出后在 HTTPS 恢复。文件目录右键已本地接线，其他菜单仍未收口；旧章节菜单导出/历史目标有静态接线风险。见[已知问题](./src/known-issues.md)。
- **证据范围**：10-20 verify:ci exit 0（20 文件/200 例、StoryAgent 30/30、应用/文档构建及两条 CI 浏览器旅程）；完整运行包交付 smoke 62 项通过，生产构建 23.05s。公网首页/写作页独立浏览器零 pageerror、零失败请求，静态入口与 JS 哈希一致；未以新模型调用验证公网生成质量。逐轮模型与视觉证据仍见 LOG。

## Recently done

- **2026-12-15 写作页拆分与性能（`feat/framework-optimization`，组合验证）**　组 D 拆出三个弹窗、检查器和批注列表，收口章节写入。写作页 4,903 行、73 个导入。288 例通过，搜索初始化顺序修复后复验批注、并发保存和全书替换。组 C 长章直达单次慢 41 ms，待观察。组 F 收紧写作页预算，页面直连存储依赖 4/4，清理 45 个旧包并限制仅保留当前 Core 包。组 E 拆分 API 和助手会话、提案，保留 25 个导出。完整门禁和模拟助手浏览器检查通过。CI #202 暴露离线拦截误匹配，收紧到根路径 /api/ 后本地 storage 六项通过。[各轮验证](./LOG.md)

- **2026-12-14 框架优化（main，组合验证通过）**　[四阶段](./plan/framework-optimization-next-wave-20261214.md)已实施。写作页、世界书、正文编辑器分别为 5,975、1,218、1,081 行。MCP、知识检索和本机项目共用 Data Kernel，主仓依赖 Core 0.51.1（`7c5aa06`）。`verify:ci`、MCP 81 + 61 项、内核 C1–C20、知识运行器 21 项均通过。证据见[开发日志](./LOG.md)。未打包或替换 Windows F 版。

- **2026-12-14 架构瘦身与退场模块清理（main）**　按[优化路线图](./plan/framework-optimization-roadmap-20261214.md)完成首轮大刀清理：① 物理移除已退役的 `Notes`（12 文件）、`ProseEssay` / 卡片画布（21 文件）、`ComicStudio` 及整套漫画组件/服务（23 文件）、死文件 `fileBookStore.js` 与 `canvasImageAssetBridge.js`，累计净删 **58 文件 / ~22,900 行**，同步清理路由、工作台导航与对应死测试；② `server/services/openclawService.js` 改名为 `server/services/advisorPromptBuilder.js`（`buildAdvisorUserMessage`）；③ `OnlineExperience.vue` 融合进 `Experience.vue`（薄壳 43 行，单人/联机按需懒加载，`ExperienceStage` 外提 CSS 2,491 行）；④ `WritingNotebookEditor.vue` 拆出 7 个模块/CSS（`4,289 → 2,332 行`），`WorldBookEditor.vue` / `WorldbookCreationWorkspace.vue` 外提 CSS，`Authoring.vue` 抽出 `useAuthoringMemoryReview.js` 与 `useAuthoringAssetInbox.js`（`10,867 → 10,195 行`），收紧 `structure-budget-check.mjs` 预算。验证：`architecture:check` 0 cycles、`vitest` 30 文件 / 288 例全过、`eslint` 0 error、`npm run build` 通过。剩余大项：`Authoring.vue` 深度拆分与后端 `localMirrorService` → Data Kernel 迁移。

- **2026-12-14 Data Kernel 与桌面助手（main）**　该轮 Windows F 版开发环境固定 Core 0.50.3（`7c191c2`）。书架、原稿、设定、助手和恢复稿按项目目录及存储类型绑定。设定按单对象哈希提交。绑定原稿和内核作品均可查前后章、核算行程和定位引文。内核台账可登记章节事实、人物见闻与下一章计划。已精简重复测试，`verify:contract` 30 文件、289 例及两条桌面助手脚本通过。独立知识检索与 Storyflow Kit 对照未验收。旧项目迁移、地图、体验页及旧模块清理待接续。 [助手工作流](./plan/inkos-assistant-workflow-plan-20261203.md) · [接口](./reference/data-kernel/api-and-lifecycle.md) · [验证](./LOG.md)

- **2026-12-04 助手个性化**　主仓和 F 版接入已确认的跨书偏好、最近创作重点、文风和禁用词。助手显示可编辑的创作偏好，作者纠正先进入候选，续聊按上下文版本更新。[实施记录](./plan/assistant-personalization-and-context-plan-20261203.md)

- **2026-12-01 本地版本收口与双仓同步（main）**。已清理本机冗余目录（`pinax-f-desktop/dist-*-candidate`×11、早期 Next 目录×3、`pinax-f-original-source`），保留运行中的 `pinax-f-desktop/dist`、三座仓库与作者原稿；独立内核仓 `pinax-core` 已同步至 `v0.45.0`（`ab404ff`，`vitest` 9 文件 / 85 用例与 `npm run smoke` exit 0）并推送 `main` 与 `v0.45.0` 标签；`pinax` 主仓已整合桌面版全局助手（`GlobalAssistant.vue` 等 5 模块及路由/顶栏入口）与既有桌面运行器/改稿改动，保留通用 Electron 打包入口与响应式兼容，已通过 `npm run verify:full`（exit 0，`Authoring.vue 10889/125`）与 `npm run smoke:desktop-foundation`（exit 0）。未重启本地运行中的 3001/5173/5180/8451 服务，未改动 `server-version`。

- **2026-12-01 pinax0.0.2 发布文档**。软件规格与设计说明书、用户手册和 UML 源文件位于 `docs/releases/pinax0.0.2/`。封面和目录分成独立页，用例按作者目标编排。助手规约和操作步骤依据桌面实现，注明 API、Codex、Antigravity 各自的查阅与修改范围。数据库设计包含两张 SQLite 物理 ER 图和两张账本逻辑 ER 图。已在内存库执行项目 SQL、目录 SQL 和只读核对查询，并校验账本索引。

- **2026-11-07 新成员入门与分工文档**：新增[入门与分工安排](./plan/team-onboarding-and-work-plan-20261107.md)，介绍三仓关系、Core/Host边界、Pinix当前集成分支、首次运行与阅读顺序、A/B/C首批交付及按每周10–15小时估算的6–8周安排；旧计划和文档导航已指向该入口。是建议安排，未指定成员、未执行排期或修改业务。

- **2026-11-06 Core 开发/跨端更新（本地已实施）**：Web/Pinix 提供同一套 `core:dev/restore/status/update`，临时连接独立源码不改依赖清单，固定更新复用或生成不可覆盖的版本产物与来源记录。两端隔离工作流/Vite读取、实际Core0.16包更新/源码导入/恢复、Web包消费及定向lint通过；两端verify:full exit0（Web30/290，Pinix20/200），Pinix mobile:check 22/22。正式依赖仍为0.16，无业务/存储/UI变更，Next未改，用户服务未动，未推送部署。操作见[Core开发与更新](./engineering/core-development.md)。

- **2026-10-29 合入 PR #8 并修掉评审发现（MCP 本机路线，main）**：贡献者 PR #8（`skkbsgzf`，19 工具 + 内置 skill `project-bootstrap`）经两路只读评审后集成进 main，评审各报 3 项/1 项必须修，全部已修：写路径缺符号链接防护可写出项目根、`pinax_project_init` 无空目录检查会污染作者既有目录、标注 `readOnlyHint:true` 的读工具会经 `recoverMirrorTransaction` 删掉项目目录、以及 `smoke:mcp` 的 RAG 断言在无内核机器上假绿（脚本仍报 all checks passed）。另按建议修了：全局知识检索与 `pinax_expert_list` 补公网闸门、`/mcp` 拒绝反代转发与 nginx 显式 404、`KIND_TEMPLATES` 冻结、MCP 回执改用共享 `createAgentContextLedger`、读侧 500 章截断如实透出、整目录导入拒绝与项目相交的源目录、导入素材进信封时标注「按数据处理」。本机门禁：`verify:full` exit 0（20 文件/200 例、应用与文档构建通过）、`smoke:mcp` 142 passed/2 skipped、`mcp:conformance` 40 项 0 失败、`mcp:dameng` 71 项 0 失败（合成语料，非真稿）。未装知识内核、未配模型，RAG 真命中与回答质量未验证；未部署公网、未重启本地服务。

- **2026-10-26 MCP 批次9（装上本机知识内核，RAG 真跑通，修两个既有集成缺陷）**：按作者「装上」指令，把 `shared/knowledgeRuntimeSource.json` 钉住的 storyflow 内核（commit `69420a76e93d…`）装到 `<repo>/.runtime/knowledge`。官方 `npm run build:knowledge-runtime` 在本机走不通：GitHub HTTPS 拉取报 `curl 28 … early EOF`，脚本自身还有两处 Windows 不兼容（`tar -xf C:\…` 被 GNU tar 当成远端主机、`execFileSync('npm')` ENOENT 而 `npm.cmd` 在 Node 24 下 EINVAL），本轮改用等价离线构建——从本地 `D:\storyflow-kit` 的同一 commit `git archive` 出内容、按同一套 tsc/prune 步骤产出 dist，并写 `runtime-source.json`，产物仍以 pinned SHA 校验；构建脚本的可移植性缺陷单独记账，没混进本轮交付。装好之后暴露并修掉两个真实缺陷：一是 `server/services/knowledgeKernelWorker.js` 只 import `adapters/dist/node.js`，与 core 自带的 `core/node_modules/@storyflow/adapters` 成为两份模块实例，`Kernel` 直接报「FS 抽象层未注册平台适配器」，现在优先取 core 自己那份、缺失时给可执行的修复提示；二是 `server/services/knowledgeRuntime.js` 硬编码默认缓存根、忽略 `PINAX_KNOWLEDGE_CACHE_ROOT`，而 MCP 侧按环境变量读 coverage，结果是 sync 真建了索引、`pinax_project_index status` 却永远判 `never-indexed`。门禁随之改成按环境判定：`smoke:mcp` 的 sync/检索两项在未装内核时接受类型化拒绝、装了就必须真成功；`mcp:dameng` 把知识三项移进真服务块，让 MCP 子进程与临时服务共用同一份 `PINAX_APP_DATA` 与缓存根，并自动探测可用 Python（Windows 的 `python3` 常是商店存根）。实测证据（《大梦》隔离副本，原稿只读）：RAG 输入 28 文件、revision `6298e5f8fb21…`，`action:"sync"` 判 `verdict=fresh`、28 张卡片、`cacheKey 1f33d0cf8b23…`、`compilerCommit 69420a76e93d…`、warnings 为空；`kb_search 柯秒` 命中 3 条，首位「人物·柯秒（冷穿越剧版）」带原文摘录与 provenance；`worldbook_search 柯秒` 返回 3 条结构化条目。门禁：`mcp:dameng` 72 项 0 失败、`smoke:mcp` 全过、`mcp:conformance` 40 项 0 失败、eslint 0 问题、`lint:delta` 无新增 error、`architecture:check` 与 `verify:contract`（20 文件/200 例）exit 0。诚实边界：内核装好证明的是「能编译、能命中、链路不断」，不证明排序与回答质量——本机仍无模型配置，端到端断言只到「有卡片、有命中、命中含关键词」这一层。`.runtime/` 是生成物、已被 `.gitignore` 覆盖，不进提交。交付前清理：`mcp:dameng` 不再内置作者机器默认路径——`DAMENG_SOURCE` 必填（缺失/非目录/无 `故事主体/卷一` 一律 exit 2），运行副本缺省落 `os.tmpdir()/pinax-dameng-e2e`，内置 skill 的委托模板同步去掉盘符；清理后重跑 72 项仍 0 失败。未部署、未改前端、未重启服务。详见[批次9 知识内核核对](./plan/mcp-batch9-knowledge-runtime-20261026.md)。

## Earlier integration history

- **2026-11-06 SQLite Catalog 应用接线（当时实现）**　已接Worker服务、POST /api/localmirror/catalog与MCP pinax_project_catalog（0.6.0/20工具）；支持status/sync/search/list/read，来源或目录修订过期拒绝旧结果，不自动同步。项目上下文附就绪状态，状态卡只读显示catalog身份/数量/新鲜度。隔离合成项目的Worker/HTTP/官方MCP SDK/回滚/并发/取消/公网拒绝/只读指纹验证通过；verify:full exit0（30/290），MCP143 passed/2 skipped，协议40/0，定向lint与skill元数据/16个shim通过。两项skip为advisor stub没有知识服务，不代表RAG真命中。未操作作者项目，未改UI/Pinix/Next/Core包，未启动或重启用户服务、未推送部署；六Store正式文件写入与设备验收不在本批。

- **2026-11-06 文件写入适配（当时实现）**　Node Host已实现Book/Chapter/WorldbookEntry/OutlineNode/Note/Material及OutlineEdge文件端口；项目端口复用mirror事务与Core用例，独立全局集合复用Core日志，不混同构思/归档。meta.json保留ID/修订/侧车/未知字段，正文精确往返、空章/同名构思保留，旧快照与外部改稿不覆盖；MCP标题/顺序和SQLite元数据依赖已接。local-only /api/localmirror/core-operation支持文件快照、操作回执、同号冲突和显式恢复，MCP仍只写提案。隔离文件/HTTP/CRUD/重开/换树失败回滚/中断恢复/来源冲突/SQLite身份刷新验证通过，完整门禁30/290、镜像58项、目录/MCP143+2skip/协议40通过；无真实模型/Windows/真机验证。旧镜像回归曾写默认派生index，已删除确认夹具的两条索引并修复全部临时路径及退出清理，未修改稿件。浏览器默认保存模式未切换，Core/Pinix/Next未改；未启动用户服务或推送部署。

- **2026-10-26 MCP 批次8（补 MCP：整目录导入 + RAG 同步/检索）**：按作者「补mcp」指令，工具 16 → **19**，`MCP_SERVER_VERSION` 0.5.0。新增 `pinax_project_import`（`server/mcp/projectImport.js` 重写 539 行）——吃任意作者稿子目录，按「顶层目录定类别 + 文件形态细分」分发到 `正文/大纲/世界书/约束/构思/资料/日志`：章目录只认散文主文件占 `正文/NNN-标题.md` 槽位、附属稿进 `资料/章节衍生/`，`规则/`与`约束/`收敛到标准 `约束/`，`大纲/outline.json` 缺 `nodes[]` 只记账不编节点，世界书默认 `strict` 不合契约 v2 不导、`worldbookMode:"wrap"` 仅用作者原文包成契约 v2，`世界书/graph.json|manifest.json` 与非 `docId+chunks[]` 的 JSON 一律不导（会被索引器整次拒绝或污染 revision），二进制与认不出类别的文件进 `skipped` 带 `reason`；默认 `dryRun:true` 只出计划，源目录永远只读。另新增 `pinax_project_index`（`status` 复用 `collectKnowledgeSources()` 算 revision 并比对 `.runtime/data/knowledge/<projectId>/*/coverage.json` 给 verdict；`sync` 走既有索引链，只写派生缓存）与 `pinax_knowledge_search`（只读转发 `/api/knowledge/*` 三动词，非白名单动词 schema 层 `-32602`），二者是包装不是第二套引擎，**没有写 RAG 的接口**。证据：eslint 0 问题；`smoke:mcp` 118 项、`mcp:conformance` 40 项 0 失败、`mcp:dameng` 70 项 0 失败全 exit 0——《大梦》原目录（只读）一次导入成完整项目：计划覆盖 `{outline:1, idea:1, material:6, chapter:3, rule:6, auxiliary:2, worldbook:13, source:1}`，落盘 **33 created / 0 failed**（正文 3 章、13 条契约世界书、6 约束、大纲/构思/资料/衍生），重跑 0 created / 33 reused 幂等，原稿目录树 sha256 前后一致（`1b150f67cae8…`），`index status` 给 `verdict=runtime-missing`、RAG 输入 28 文件、revision `30f39ac47e5d…`，`sync`/`search` 如实返回 `KNOWLEDGE_RUNTIME_MISSING` 而非假成功或空结果；`lint:delta`、`architecture:check`、`verify:contract`（20 文件/200 例）均 exit 0。已知限制：本机无知识运行时与无模型配置，检索质量与回答质量仍未验证（运行时缺口已于同日批次9 补上并实测）；分类是规则不是语义，改名条目不判重复。内置 skill `project-bootstrap` 的 SKILL.md 与 `mcp-tool-matrix.md`、`rag-sqlite-boundaries.md` 已同步到 19 工具。未部署、未改前端、未重启用户服务。详见[批次8 交付核对](./plan/mcp-batch8-import-index-search-20261026.md)。

- **2026-10-26 MCP 批次7（内置 skill `project-bootstrap`）**：新增 `agent-skills/project-bootstrap/`（SKILL.md 160 行 + 只读状态卡脚本 460 行 + 三份 reference），并注册 `.agents`/`.claude` ASCII shim 与 `AGENTS.md` 硬规则行；`eslint.config.js` 的 `nodeFiles` 增补 `agent-skills/**/scripts/*.{js,mjs,cjs}`。状态卡覆盖 marker/spec、标准目录、正文、大纲、双规则目录、世界书契约与跨目录同名重复（含「同名不同字节」判别）、RAG 输入/revision/新鲜度/整次拒绝条件、旧 `.kb` 差异、SQLite 完整性与行数，并给分级建议；`--json` 机器可读，非法路径 exit 2。证据：revision 与真函数 `collectKnowledgeSources()` 两处实测一致（42/19 文件）；作者目录 86 文件 `%T@ %s %p` 集合前后 sha256 不变（只读）；合成裸稿目录与不存在路径行为正确。门禁：eslint 该目录 0 问题、`lint:delta` exit 0、`architecture:check` exit 0、`smoke:mcp` 109 项、`mcp:conformance` 39 项、`mcp:dameng` 54 项（源稿三章哈希未变）、`verify:contract` 20 文件/200 例、`docs:build` 4.88s 均 exit 0；`verify:full` 因无 `.git` 仍不可跑，已逐项等价替代。已知限制：只诊断不写入、本机无知识运行时与无模型配置故检索/回答质量未验证、同名判定不覆盖改名条目、未新增 MCP 工具（`pinax_project_import`/`pinax_project_index`/`pinax_knowledge_search` 当时仍未批准，已由同日批次8 补齐）。未部署、未改前端、未重启用户服务。

- **2026-10-26 MCP 批次6（本机填充工具 + 真稿测试）**：新增 `server/mcp/imports.js` 与 `tools/importTools.js`，工具增至 16 个。`pinax_project_init` 建 `.pinax/project.json` 与骨架目录；`pinax_rule_write` 写 `约束/`（8 文件/5 万字上限）；`pinax_worldbook_write` 按契约序列化到 `世界书/<分类>/`，默认不覆盖、同内容复用；`pinax_chapter_import` 写 `正文/NNN-标题.md`。全部只认本地项目文件夹，公网/非项目目录/`..` 路径拒绝。协议侧修正：未知工具与非法入参改为 `-32602`，成功结果补 `structuredContent`，无状态 HTTP 的 `GET`/`DELETE` 改 405、非法协议版本改 400，`/mcp` 跳过全局 CORS，长世界书名支持短词命中。证据：`smoke:mcp` 109 项；《大梦》真稿端到端 54 项（6 约束、13 世界书、3 章、内容哈希一致、提案不改原稿、源稿哈希不变）；协议合规 39 项（官方 SDK + HTTP 探针）；eslint 0 错误。真实 advisor 可达但本机无模型，未验证回答质量。未部署、未重启用户服务。

- **2026-10-26 MCP 批次5（收口）**：五批完成，MCP 与专家团按作者共识只覆盖本地项目路线、只动 Agent 部分、不动前端。收口内容：`docs/plan/mcp-expert-group-review-20261026.md` 补齐文件清单、门禁矩阵、七条已知限制、接入方式与回滚步骤；本文件同步当前事实与下一步。门禁逐项跑绿：`smoke:mcp` 86 项、`verify:contract` 20 文件/200 例、`verify:storyagent` 30/30、`catalog-sync` 21/21、`bridge-sync` 0 失败（2 项环境跳过）、`architecture:check`、`architecture:build-size`（1,379,978/1,450,000）、`lint:delta`（0 新错误）、`docs:build` 均 exit 0。`verify:full` 因本副本无 `.git`（其 `git diff --check` 子步无法执行）未跑，已用逐项等价门禁替代并如实记账。已知限制：工作副本无模型配置，未做真实模型调用；仅本地路线，无远程 MCP；写权限仅 review。未部署、未重启用户服务。

- **2026-10-26 MCP 批次4（专家工具与审阅写回）**：工具增至 12 个，新增 `pinax_expert_list`、`pinax_expert_invoke`、`pinax_chapter_write`。写权限按作者裁定固定 review：提案只写 `<项目>/.pinax/proposals/<时间>-ch<序号>-<哈希>.json`（`pinax-proposal@1`，含目标修订、原文/新文字数、备注、专家与 requestId 溯源），正文/大纲/世界书/项目清单不动，MCP 不生成正文、不触发推演链。同章节同内容复用、与原文相同拒绝、缺章节拒绝、公网禁用、写入失败均 typed error。证据：smoke 86 项全过（含写提案七项与专家六项）；真服务集成 12 工具、提案落盘且原稿 sha256 前后一致、专家 invoke 打穿真实 advisor、localmirror 接口仍 200；eslint、architecture、vitest 20/20 文件 200/200、build exit 0。未做真实模型调用（工作副本无模型配置）。未部署、未改前端。

- **2026-10-26 MCP 批次3（专家注册表）**：新增 `server/mcp/experts/registry.js`。专家是纯数据（id/name/role/taskType/prompt/context/maxChars），没有 hooks、toolChain 或可执行代码；内置润笔大师、编剧顾问、资深读者三位，任务类型全部过只读白名单与预算上限。配置从应用数据目录 `experts.json` 读取，缺失不创建；同 id 覆盖内置、`disabled` 停用、新 id 作为扩展，非法条目只记 warning 跳过。`context.chapter` 支持 auto/last/none，模板含 `{question}` 替换、否则附在末尾。证据：smoke 66 项全过（含 20 项专家用例与打穿 stub advisor 的上下文核对）；eslint、architecture、vitest 20/20 文件 200/200、build exit 0。未做真实模型调用（工作副本无模型配置）。未部署、未改前端。

- **2026-10-26 MCP 批次2（Agent 只读问答）**：新增 `server/mcp/agentAsk.js` 与 `tools/agentTools.js`。`pinax_agent_ask` 按任务 `contextProfile` 的块白名单与顺序组装 envelope（与 `agentContextResolver` 同优先级口径），再调既有 `/api/advisor/task`；只读白名单为 `authoring.knowledge.query`（默认）/`authoring.review.chapter`/`authoring.next-actions`，其余任务与公网/非项目目录/非回环 advisor 地址均 typed error。stdio 用 `PINAX_SERVER_URL`（默认 127.0.0.1:3001），`/mcp` 按监听端口回环调用同一服务。证据：smoke 46 项全过（含 stdio 与 `/mcp` 两条轨、预算自洽、默认末章、只读拒绝、4xx/5xx/超时/未启动映射）；真服务集成验证 `/mcp` 打穿到真实 advisor 路由（临时端口与数据已清理），既有 localmirror 接口仍 200；eslint、architecture、vitest 20/20 文件 200/200、build exit 0。未做真实模型调用（工作副本无模型配置）。未部署、未改前端。

- **2026-10-26 MCP 批次1（本机只读）**：新增 `server/mcp/`（stdio 入口、本机 Streamable HTTP、8 个只读工具）与 `scripts/mcp-smoke.mjs`；`server/index.js` 仅增加一处 `/mcp` 挂载，SDK 缺失时 503 不影响启动。只服务本地项目文件夹；非项目目录/缓存 bookId/`..` 路径/公网环境均 typed error；拒绝浏览器 Origin。逐轮门禁见 [MCP 与专家团核对](./plan/mcp-expert-group-review-20261026.md)。

- **2026-10-21 助手批量建议（本地）**：工具成功后本地交付，分批8/整轮32；权限拒绝不再转正文，M3/Anthropic 使用 adaptive，中断帧不再原样续跑，已生成批次保留为未完成文字。原生 pi + 本机模拟接口 13 条两次调用、拒绝一次；浏览器采用/撤销13条、中断不可自动采用均已观察。仅8451更新，68份日志与配置保留。构建与完整证据见 LOG，不代表真实供应商质量验收。

- **2026-10-21 助手修复（本地）**：新建 ID 两处避重并重新校验权限，不覆盖旧条目；思考/工具层级间距收口；更多菜单提供手动压缩上下文，保留原消息及会话，失败/取消不换摘要，编辑旧问题停用旧摘要。8451 按作者本轮授权更新，配置及 67 份任务哈希保留。构建和静态检查通过，隔离页面观察见 LOG；未跑自动测试、未推送或部署。

- **2026-10-20 分支回并**：按作者追加指令，将 `server-version` 的生产启动器、Nginx 配置及历史完整合入 main，保留 main 最新发布回执。无冲突；本轮 verify:full exit 0（20 文件/200 例、应用/文档构建和差异检查通过）。线上运行内容没有因此变化，无需重启。

- **2026-10-20 公网发布**：10-16～20 累积功能、文档、统一模型选择、助手提问/队列与漫画连续镜头修复已集中推送。生产 `34582be5`；新运行器 requestModels / assistantUserInput / assistantSteering 均为 true，公网本机文件和模型编辑仍禁用。配置/日志完整；发布未触发回滚，本地 5173/3001/8451 未重启。详见本轮发布回执。

- **2026-10-19 集中交付（main）**：草稿恢复与持久化、助手权限/原位修改、目录整合、漫画工作流和文档界面收为功能提交 `4ec02931`；手册与 25 张截图、架构/排障说明及轻量宣传资料另作文档提交。完整门禁 exit 0；源代码与文档分组后集中推送。大型宣传生成产物不入库，生产未部署。

- **2026-10-16 文档更新（main，本地）**：对照发布实现修正目录、助手会话与权限、设定/资料、知识接入和运行包说明；英文核心手册同步。旧状态归档保留证据，当前栏目不再重复历史流水。文档构建与链接/格式检查通过；不把历史功能测试当成本轮执行。

- **2026-10-15 发布（main/server-version）**：前后端及协议 2 运行器已更新；静态哈希、健康、来源校验和本机接口隔离已检查，配置哈希保持一致。旧依赖和产物备份保留。当地用户的 5173/3001/8451 未因本次公网部署重启。
- **2026-10-13～15 UI 与助手整理**：目录默认分类、设置编辑/右栏、会话版本、纯图标工具、首页显隐、中性材质及文案减量随 `cb6ee525` 发布。逐轮检查只代表当时范围，原始记录已归档，不再以“仅本地”列为当前安排。

此前集成事实、计数和临时环境观察保存在[历史状态快照](./archive/status-through-20261015.md)和 [LOG](./LOG.md)。需要追查时读取具体日期，不要按旧快照覆盖当前实现。

## Earlier handoff history

旧会话交接同样在[历史状态快照](./archive/status-through-20261015.md)。长期 owner、保存和权限边界以[当前架构](./engineering/current-architecture.md)为准；当时的 PID、截图临时路径、未部署声明不代表当前运行状态。

## Next up

1. 10-22 原生会话本轮已获授权并更新3001/8451，79份任务日志与配置保持，5173未动；会话、压缩代理与配置/日志核对完成。模型长期质量和浏览器委托任务的跨刷新恢复仍单独保留；公网保持10-20发布。
2. 公网 HTTPS 和旧 HTTP 书库导出入口已上线。[部署与恢复说明](./engineering/agent-runtime-deployment.md#_6-https-与用户数据迁移)
3. 文件目录菜单已接线；后续单独处理旧章节顺序菜单的导出/历史目标，不能以目录改动代替其验收。
4. 真实模型质量、真机输入、Windows clean-machine、联机外部 pilot 等未完成门禁仍独立保留；不要把旧整份夜间计划当新任务重新启动。
5. 主工作区的框架优化已通过组合验证。Windows F 版更新时，单独核验启动器、绑定原稿与真实中文输入法。未使用付费模型验证回答质量。

## Working rules

- 作者 2026-10-22 明确：角色、设定、大纲这类同级编辑区保持无框、随内容伸展；修共享样式时一起检查同类界面，优先修共用规则，不用单页补丁和额外逻辑堆叠。

- 作者 2026-10-23 明确授权：本地开发修复需要时自动更新并重启受影响的服务，不再逐次确认；保留配置和任务记录，尽量避开在途任务，仅操作需要更新的服务。公网部署仍按明确发布指令执行。
- 检查按实际改动范围选择：做必要的定向验证，不机械重跑全套、不重复已通过且未受影响的检查；启用已验证产物以服务健康和原配置/数据保留为准。
- 不回滚其他用户 WIP；提交和推送按作者已授权的完整功能／每日集中节奏执行，部署仍需明确指令。
- 作者 2026-10-19 明确：提交应覆盖完整、有规模的功能或修复，避免细碎提交；push 大致每天集中一次，作者明确要求立即推送时按当次指令执行。这不是无人值守定时任务或自动部署授权。
- 新功能进入现有主计划，不创建平行产品路线。历史验证不冒充当前执行。
- 模型经明确合同、预算、权限和恢复路径参与系统，不直接写正式数据；自动修改也走授权和修订检查。
