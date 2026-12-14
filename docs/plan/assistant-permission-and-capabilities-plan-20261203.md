# Pinax 助手权限模型与桌面端写能力重构计划（2026-12-03）

## 1. 背景与现状诊断

当前 Pinax 助手的「自动修改（`auto`）」与实际能执行的写操作之间存在明显割裂：用户明明在 [AuthoringAssistantPermissions.vue](../../src/components/authoring/AuthoringAssistantPermissions.vue) 开启了「全书自动修改」，但在桌面端依然无法新建章节、改章名、改大纲或改角色/世界书设定；而在「当前章节」模式下，助手一旦提出跨章或新建章建议，系统不是弹出确认，而是直接抛错废掉整轮改动。

经源码排查，阻塞来自 4 层硬限制：

1. **桌面端 MCP 仅暴露单一改稿工具**
   - [electron/harness/reviewMcp.cjs](../../electron/harness/reviewMcp.cjs) 仅提供 3 个只读工具（`search_chapters`、`read_chapter`、`find_settings`）和 1 个写工具 `submit_chapter_edits`。
   - `submit_chapter_edits` 强制要求 `chapterId + before + after` 且逐字匹配已有原稿，仅能产出 `operation: 'replace' | 'delete'`，无法表达新建章节（`create`）、改标题（`title`）、大纲（`outline`）或设定（`worldbook`）。
2. **主进程与前端交易层硬编码拦截**
   - [electron/harness/register.mjs](../../electron/harness/register.mjs) 仅在 `runtime.name === 'agy'` 时下发写权限（Codex 运行时被直接排除），且校验写死了 `kind === 'chapter' && field === 'content' && ['replace', 'delete']`。
   - [src/services/agents/storyagent/assistantEditTransaction.js](../../src/services/agents/storyagent/assistantEditTransaction.js) 的 `prepareLocatedDesktopEdits` 同样拒绝非正文替换/删除的改动。
3. **桌面端落盘桥接未接入“新建文件”分支**
   - [src/composables/useAuthoringBookActivation.js](../../src/composables/useAuthoringBookActivation.js) 的 `persistDesktopAssistantEdit()` 每次写入都先按 `chapterId` 读取已有 `.txt`，未对接 [electron/projects/projectService.mjs](../../electron/projects/projectService.mjs) 底层已具备的新建原稿能力。
4. **权限判定只有“放行 / 抛错”二态，缺少“请求同意”降级**
   - [pinax-core/src/agent/assistantPermission.js](../../../pinax-core/src/agent/assistantPermission.js) 中，`change.kind === 'chapter'` 仅检查 `policy.scope === 'book' || policy.chapterIds.includes(change.targetId)`；在默认的 `scope: 'current'` 下，新建章节的 `targetId` 不在 `chapterIds` 中，会被 `assertAssistantPermission` 直接 `throw` 拒绝。
   - 前端 [src/composables/useAuthoringKnowledgeAssistant.js](../../src/composables/useAuthoringKnowledgeAssistant.js) 其实已预留 `proposal.actionConfirmation` 与 `proposal.scopeWarning` 降级钩子，但桌面端和权限校验层未打通。

---

## 2. 核心设计原则

1. **能力与权限解耦**：工具按“写作助手应有的业务能力”统一暴露，不再靠隐藏工具或前端 `chapterOnly` 掩盖缺失。
2. **三态权限评估（`allow` / `ask` / `deny`）**：
   - `allow`：授权范围内且非高风险 → `auto` 直接落盘并保留一键撤销，`review` 走常规审阅。
   - `ask`：超出当前范围（如 `scope=current` 时跨章修改、新建章节、修改设定/大纲）或高风险动作（大段删除/整章重写）→ **不抛错、不丢弃改动**，自动降级为「请求同意」确认卡。
   - `deny`：仅用于非法越界（跨书 `bookId` 不匹配、路径逃逸、会话已吊销、只读打开的本地项目文件夹）。
3. **单源规则沉淀在 `pinax-core`**：权限三态判定与风险分级统一写在 `pinax-core/src/agent/assistantPermission.js`，桌面端主进程与前端共用同一套判断，杜绝前后端规则漂移。
4. **可回滚与最小改动**：每次自动落盘或经确认放行的改动都保留回执与撤销能力（含新建文件的回滚删除）。

---

## 3. 目标权限矩阵与交互

| 当前模式 | 授权范围内常规改动（改稿 / 新建章 / 改章名 / 改大纲 / 改设定） | 超出当前范围（如 `current` 下跨章或新建章） | 高风险动作（删章 / 删除超阈值正文 / 覆盖整章） |
|---|---|---|---|
| **自动修改 (`auto`)** | **`allow`**：直接落盘生效，消息附带「已自动应用 · 撤销」 | **`ask`**：降级为「请求同意」确认卡，保留完整改动内容 | **`ask`**：强制弹确认卡，标注影响范围与行数 |
| **审阅修改 (`review`)** | 常规审阅卡片（采纳 / 拒绝） | 审阅卡片 + 顶部标明“超出当前范围，需确认放行” | 审阅卡片 + 高风险提示 |
| **只读 (`read`)** | 不自动写；若用户明确指令改稿，返回可点击的「临时允许本次修改 / 切到审阅」引导 | 同左 | 同左 |

### 确认卡（`ask`）上的 3 个操作
- **同意本次**：单次签发针对该 `proposal.id` 的一次性放行票据，立即落盘并更新视图。
- **允许本会话此类操作**（快捷扩权）：例如“本会话允许新建章节”或“本会话切换为全书范围”，同步更新当前会话 `agentPermission` 并执行本次改动。
- **拒绝**：仅丢弃该项改动，不影响同轮中已在授权范围内的其他改动。

---

## 4. 分期实施方案

### P0：权限三态模型 + 超范围降级为「请求同意」确认卡
**目标**：彻底消灭“助手辛苦写完改稿却被权限直接报错丢弃”的体验。

- **`pinax-core/src/agent/assistantPermission.js`**
  - 新增 `evaluateAssistantPermission(policy, changes, bookId)`，返回 `{ decision: 'allow' | 'ask' | 'deny', allowed, needsApproval, denied, reasons, suggestedGrant }`：
    - `bookId` 不匹配 / 策略已吊销或过期 → `deny`。
    - `change.kind === 'chapter' && change.operation === 'create'`：`scope === 'book'` 时为 `allow`；`scope === 'current' | 'selected'` 时为 `ask`（原因：`create-chapter-outside-scope`，建议扩权：`scope: 'book'`）。
    - 跨章修改（`targetId` 不在 `chapterIds`）或设定/大纲未勾选 → `ask`（而不是直接 `throw`）。
    - 高风险判定（单次删除字符占比过高或 `operation === 'delete'` 清空整章）→ `ask`。
  - 保留 `assertAssistantPermission` 仅用于最终落盘前的硬边界检查（支持传入单次 `approvedProposalId` 放行已确认的 `ask` 项）。
- **前端 `useAuthoringKnowledgeAssistant.js` + `authoringIntegration.js`**
  - 准备提案时调用 `evaluateAssistantPermission`：若结果含 `needsApproval`，把 `proposal.actionConfirmation` 与 `proposal.approvalPrompt` 写入消息，阻止自动落盘但完整保留提案。
  - 在提案卡片上提供「同意本次」「允许本会话此类操作」「拒绝」按钮；点击「同意本次」时带单次确认标记调用 `applyProposal`，点击「允许本会话此类操作」时先合并 `suggestedGrant` 再应用。

### P1：桌面端打通「新建章节 + 改章名」与 `.txt` 落盘闭环
**目标**：桌面端开启自动修改或审阅修改后，助手可以直接创建新章节并同步写入本地项目文件夹。

- **`electron/harness/reviewMcp.cjs`**
  - 新增 `create_chapter` 工具：参数 `{ title, content, afterChapterId?, reason? }`，校验标题非空、正文长度上限，生成 `kind: 'chapter', operation: 'create', field: 'content', title, after: content` 写入 `edit-proposal.json`。
  - 新增 `rename_chapter` 工具（或扩展 `submit_chapter_edits`）：支持 `field: 'title', operation: 'replace'`。
  - `edit-grant.json` 携带完整能力上下文（`mode`、`scope`、`chapterIds`、`canCreateChapter`），不再因 `scope=current` 阻断 `create_chapter` 提交，交由三态模型决定直接落盘还是弹确认卡。
- **`electron/harness/register.mjs` & `src/services/agents/storyagent/assistantEditTransaction.js`**
  - 放开 `operation === 'create'` 和 `field === 'title'` 的桌面提案校验；对 `create` 项跳过旧文件 `offset/hash` 比对，改为校验目标标题合法性与项目可写态。
  - `register.mjs` 不再直接 `assertAssistantPermission` 抛错拦截 `ask` 项，而是仅拦截 `deny` 项，将 `ask` 标记透传给前端确认卡。
- **`src/composables/useAuthoringBookActivation.js`**
  - `persistDesktopAssistantEdit` 按操作类型分流：
    - `operation === 'create'`：调用 `desktopManuscript({ action: 'create', bookId, chapterId, title, text })` 生成新 `.txt` 并绑定 `manuscriptFiles`；若后续步骤失败或用户撤销，支持回滚删除刚创建且未被手动修改的新文件。
    - `field === 'title'`：更新章节标题与 `desktopSourceLayout.headingLine`（如原稿首行带章标题则同步更新首行）。

### P2：桌面端补齐「大纲 + 角色/世界书设定」写工具 & 放开 Codex
**目标**：桌面端能力与 Web/内置助手完全拉齐，移除 `chapterOnly` 阉割提示。

- **`electron/harness/reviewMcp.cjs` & `reviewContext.mjs`**
  - 补齐 `submit_worldbook_edits`（新增/修改角色、地点、规则等设定条目）与 `submit_outline_edits`（新增/修改章纲节点）。
  - 系统提示词（[reviewContext.mjs](../../electron/harness/reviewContext.mjs)）按当前模式动态告知可用写工具，引导助手“能直接改就直接提交结构化改动，需要确认的由 Pinax 向作者弹窗”。
- **`electron/harness/register.mjs`**
  - 移除第 198 行 `runtime.name === 'agy'` 硬编码限制，使 Codex 运行时在 `read-write` 模式下同样具备完整的提案与自动修改能力。
- **`src/components/authoring/AuthoringAssistantPermissions.vue`**
  - 桌面端解除 `chapterOnly` 文案降级，在「自定义」中清晰展示正文范围、新建章节、设定/大纲的开关与当前会话已放行的临时权限。

### P3：高风险护栏、审计回执与同步
**目标**：确保全自动模式下可观测、可回滚、不误伤原稿。

- **撤销闭环**：对 `auto` 直接落盘的每一轮改动，在助手消息底部展示清晰回执（改了哪几章、新建了哪一章、改了哪些设定）+ 一键「撤销本轮」。
- **单换行缩进 TXT 兼容**：新建章节落盘时自动检测当前书稿的主流格式（如全角缩进单换行 `indentedTxt` vs 标准空行 Markdown），新文件自动沿用本书既有段落格式，避免新旧章节排版风格割裂。
- **桌面运行副本同步**：修改完成后同步验证 `pinax-core`、主仓 `pinax` 与本地桌面运行目录的一致性。

---

## 5. 验收标准与测试策略

严格遵守仓库测试预算（**总计 `<= 30` 个测试文件 / `<= 290` 个测试用例**），**不新建测试文件**，回归断言合并入既有测试：

1. **`pinax-core` 合同测试**：验证 `evaluateAssistantPermission` 的三态判定（`auto + book` 放行 `create`、`auto + current` 对 `create`/跨章返回 `ask`、`bookId` 不匹配返回 `deny`、高风险删除返回 `ask`）。
2. **`src/__tests__/integration.test.js`**：
   - 验证桌面端 `create_chapter` 提案在 `auto + book` 下自动落盘新 `.txt` 且可一键撤销；
   - 验证在 `auto + current` 下不抛错，而是生成 `actionConfirmation` 确认卡，用户点「同意本次」后落盘成功，点「允许本会话此类操作」后升级权限并落盘。
3. **手工端到端验证**：
   - 桌面端分别使用 Antigravity 与 Codex 运行时：
     - 开启「全书自动修改」→ 让助手新建一章并写 3 段正文 → 本地目录生成对应 `.txt`、左侧章节列表立即出现、中间工作区排版正常、点「撤销」可干净回退；
     - 切到「当前章节 + 自动修改」→ 让助手新建章节或修改前文伏笔 → 弹出「请求同意」确认卡（含「同意本次 / 允许本会话 / 拒绝」），不再直接报错。

## 6. 实施与验收记录

Core 0.49.2 在提案准备和最终采用时判定权限。创建权限可以单独授予，跨章请求可以只追加提案涉及的章节。桌面运行器提交候选改动，宿主负责核对原稿和写盘。已创建文件的撤销同时核对作品、创建提案、文件版本和内容摘要。

在隔离作品中，用 F 版构建的助手页面连接实际 CLI、MCP 和 SQLite 项目服务。两种运行器分别验证全书自动修改与当前章节确认，共四次创建三段正文。当前章节模式下分别点击「同意本次」与「允许本会话此类操作」，确认前目录中只有原章节。四次均检查目录和 TXT，并通过界面撤销、核对文件移除。测试通过本地桥接调用主进程处理函数，未操作作者日常使用的窗口。
