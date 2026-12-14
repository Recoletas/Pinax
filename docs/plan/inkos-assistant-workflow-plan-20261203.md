# 借鉴 InkOS 的助手工作流升级计划（2026-12-03）

> 基线：基于 `pinax0.0.2`（`b671a6e9`）与 `@pinax/core v0.48.0`（已落地作品方向、伏笔提议、共享证据校验 `shared/reviewEvidenceValidator.mjs`、结构化工具回执 `shared/editToolReceipt.js`、按功能模型路由与章后结算）。
> 范围：专项升级**写作助手工作流**（改稿意图合同、词汇疲劳预检与审稿一键修复、双轨上下文压缩、高风险动作确认卡、`@技法` 当轮加载、作者文风档案与惰性草稿会话）。
> 许可证红线：InkOS 为 AGPL-3.0，Pinax 为 PolyForm Noncommercial 1.0.0；仅借鉴工作流机制与数据结构形状，严禁复制其源码、提示词原文或 `SKILL.md`。

---

## 0. 现有基础设施缝隙盘点（先复用，不另起炉灶）

| 现有模块 | 已具备能力 | 本计划复用方式 |
|---|---|---|
| `shared/writingSkillMethodContract.js` | 已有 `METHOD_ROWS` 注册表、`WRITING_SKILL_CHECKER_IDS`、`fail closed` 校验与 `finding-rewrite` 任务类型 | 直接扩展 `@技法` 当轮绑定与 `local.fatigue` 纯本地检查器，**不建第二套技能注册表** |
| `shared/writingReviewContract.js` + `shared/reviewEvidenceValidator.mjs` | 已统一逐句原文校验、UTF-16 偏移/行号计算与空泛意见过滤（`WEAK_REVIEW_PATTERNS`） | 疲劳词扫描直接产出同结构 finding；审稿一键 `spot-fix` 直接消费已校验的 `sourceRefs` |
| `shared/editToolReceipt.js` + `assistantEditTransaction.js` | 已有结构化改稿回执、哈希/偏移核对与 `adoptionId` 撤销 | 改稿意图护栏与高风险动作确认卡直接挂载在事务提交前边界 |
| `useAuthoringKnowledgeAssistant.js` + `electron/harness/register.mjs` | 已有 `/compact` 摘要压缩与 ACP 会话恢复 | 升级为“聊天摘要与故事上下文双轨隔离”，不重写会话协议 |
| `useWorkspaceAssistantSessions.js` | 已有作品级会话列表管理 | 补齐惰性草稿会话，未发送首条消息不落盘 |

---

## 1. 反防御性编程硬约束（本计划强制执行）

1. **单一边界校验（Validate Once）**：改稿模式合同、疲劳词规则、动作风险分级与 `@技法` ID 只在 `shared/` 与 `@pinax/core` 边界各校验一次，未知 ID/非法模式一律 `fail closed` 报类型化错误，**严禁**内部静默回退到 `polish` 或自由文本模式。
2. **禁止吞错与伪造定位**：审稿一键 `spot-fix` 若原稿哈希已变或 `sourceRefs` 无法唯一锚定，必须显式提示“原文已变，请重新核对”，**严禁**模糊猜段落或静默跳过。
3. **单一真源、零复制**：不建第二套技能注册表、不建第二套审稿 finding 结构、不在前端与后端各写一套疲劳词统计；纯计算全部放 `shared/` 或 `@pinax/core`。
4. **权限零扩张（Guidance ≠ Permission）**：`@技法` 与文风档案只注入方法指导与风格约束，绝不绕过只读/审阅/自动修改权限闸门或章节白名单。
5. **诚实预算**：不突破宿主 `≤30 文件 / ≤290 用例` 与 `Authoring.vue ≤10,900 行 / ≤125 import` 硬预算；测试只验证合同不变量与越界拒绝。

---

## 2. 六项助手工作流详细方案（A1 ～ A6）

### A1. 改稿意图分级合同与范围护栏（M，最高优先级）
- **目标**：消除“让助手润色却被擅自改情节/整段重写”的高频痛点，把改稿请求明确分为 5 种意图合同。
- **契约定义**（新增 `shared/revisionModeContract.js`，或并入 `shared/writingReviewContract.js`）：
  | 模式 ID | 中文名 | 语义边界 | 宿主范围护栏（提交前纯计算） |
  |---|---|---|---|
  | `spot-fix` | 定点修复 | 仅修指定错漏/锚点句，不动周围句群 | 变更字符比超出阈值或跨出目标写作单元时标记 `scope-exceeded` 预警 |
  | `polish` | 表层润色 | 仅优化措辞与流畅度，严禁改情节与增删段落 | 禁止增删写作单元数量；单段删改比超阈值预警 |
  | `rewrite` | 段落重写 | 重写表达但严守既有事实与人物设定 | 必须绑定目标段落/选区，不允许无授权跨段扩散 |
  | `rework` | 结构重排 | 允许调整场景节奏、视角或删增事件 | 仅在显式选择时启用，默认走审阅差异，不静默直写 |
  | `anti-detect` | 去 AI 味 | 专清套话、高频疲劳词与机械转折 | 结合 A2 疲劳词命中锚点，优先输出局部替换 |
- **触及位置**：
  - `shared/revisionModeContract.js`（模式常量、护栏纯函数 `evaluateRevisionScope(mode, before, after)`）
  - `src/services/agents/storyagent/assistantEditTransaction.js`（在提案准备阶段附加 `scopeWarning`，不静默阻断作者显式确认，但自动修改模式遇到 `scope-exceeded` **必须降级为待采纳差异**！）
  - `src/components/authoring/AuthoringKnowledgeAssistant.vue` / `AuthoringGoalReview.vue`（改稿模式选择器，默认 `polish` / 从审稿意见进入默认 `spot-fix`）
- **验收**：`polish` 模式下构造增删段落的模型提案，自动修改被强制降级为待采纳差异并显示范围预警；未知模式 ID 直接 `fail closed`。

---

### A2. 纯代码词汇疲劳预检 +「审稿意见 → 一键 `spot-fix`」闭环（M）
- **目标**：把“发现问题”和“定点改稿”打通为一键闭环，并用零模型成本的本地分析先抓出高频 AI 套话与词汇疲劳。
- **做法**：
  1. **纯本地疲劳词检查器（`local.fatigue`）**：
     - 注册到 `shared/writingSkillMethodContract.js` 的 `WRITING_SKILL_CHECKER_IDS`。
     - 纯函数扫描当前章及近 N 章（默认前 3 章）的：① 高频重复副词/情绪词/套话短语（如连续数段重复出现的过渡词与情绪 cliché，词表独立原创编写，允许作者在作品资料里增删禁用词）；② 连续多段同构开头（如连续 3 段以同一主语/时间状语起句）。
     - 输出完全对齐 `shared/writingReviewContract.js` 的标准 finding（`issueType: 'repetition'`，`source: 'local'`，带精确 `offset` 与 `quote`，过 `verifyReviewSource` 校验）。
  2. **审稿意见一键 `spot-fix`**：
     - 在 `src/components/authoring/ChapterReviewHistory.vue`（MCP 核对报告）与 `src/components/authoring/AuthoringGoalReview.vue`（编辑器内置审稿）中，每条带有效 `sourceRefs` 的 finding 增加「定点修复」按钮。
     - 点击后校验当前章节 `contentHash`：一致则自动带入选段引用（精确 `offset` + `quote`）+ 意见内容 + 锁定 `spot-fix` 模式发给助手；哈希不一致则明确提示原文已变。
- **验收**：构造含高频重复套话的样章，无需配置任何模型即可本地检出带行号/偏移的 finding；点击「定点修复」后助手精确针对该 `offset` 产出行内 diff，原稿改动后点击被拒绝并提示过期。

---

### A3. 双轨上下文压缩隔离（S）
- **目标**：彻底杜绝 `/compact` 聊天摘要残留“已被修改的旧章正文”从而与当前最新原稿打架。
- **触及位置**：
  - `src/composables/useAuthoringKnowledgeAssistant.js`（`compactContext()`）
  - `electron/harness/register.mjs`（ACP / Codex 压缩提示与摘要检查点）
- **具体做法**：
  - 明确压缩边界：`/compact` 产出结构化三段式摘要——`【已达成共识与作者偏好】`、`【待跟进事项】`、`【提及但以当前原稿为准的章节清单】`，**禁止把旧章正文段落或旧设定原文抄进聊天摘要**。
  - 摘要检查点记录 `compactedAt` 与 `projectDirectionRevision`；后续每轮发问由 `projectWritingContext.js` 动态重装最新的 `authorIntent` / `currentFocus` / 本章伏笔与实时原稿引用，聊天摘要降级为“讨论元记忆”。
- **验收**：对话中引用第 1 章旧文并执行 `/compact`，随后修改第 1 章正文再追问，助手回答严格以修改后的最新正文为准，不被压缩摘要中的旧情节误导。

---

### A4. 对话与执行分离：高风险/推断动作确认卡（M）
- **目标**：将日常讨论与高影响作品变更彻底隔离，避免模型在普通问答中“顺手”触发整章/多对象修改。
- **风险矩阵**（新增 `shared/assistantActionRisk.js`）：
  | 风险级别 | 典型动作 | 用户显式触发 | 模型自行推断触发 |
  |---|---|---|---|
  | `read` | 查章、读章、查设定、查账本 | 直接执行 | 直接执行 |
  | `recoverable-write` | 单章审阅提案、单条伏笔/事实候选 | 走审阅/候选流 | **弹确认卡**（说明依据与目标） |
  | `high-impact-write` | 整书/多章批量替换、批量整理段落、批量采纳/删除设定或大纲 | **弹确认卡**（列出影响范围、条目数与可否撤销） | **禁止自动执行**，仅生成待确认动作卡 |
- **触及位置**：`shared/assistantActionRisk.js`、`src/components/authoring/AuthoringKnowledgeAssistant.vue`（对话内结构化动作确认卡组件）、`src/composables/useAuthoringSearchWorkflow.js`（整书替换前复用同一确认卡）。
- **验收**：整书替换或模型推断的多对象写动作必须经过确认卡才能提交；拒绝确认卡不产生任何磁盘或账本写入。

---

### A5. `@技法` 当轮动态加载（只给指导，不扩权）（S）
- **目标**：保持基础系统提示词精简，让作者按需在输入框用 `@技法名` 精确注入单轮写作/分析方法。
- **触及位置**：
  - `shared/writingSkillMethodContract.js`（复用现有 `METHOD_ROWS`，增补 `oneTurnOnly: true` 与 `grantsWritePermission: false` 契约断言）
  - `src/components/authoring/AuthoringKnowledgeAssistant.vue`（`@` 补全菜单增加「技法」分组）
  - `src/components/authoring/AuthoringRunLog.vue`（运行日志展示本轮激活的 `skillId@version`）
- **硬约束**：
  - `@技法` 仅绑定当前待发送草稿，消息发出后立即清空，**不自动延续到下一轮**；
  - 技法加载绝不改变当前会话的 `permission` 级别与授权章节列表。
- **验收**：输入 `@` 可选技法，发出后运行日志可见本轮 `skillId`，下一轮自动卸载；只读模式下挂 `@技法` 仍无法调用任何写工具。

---

### A6. 带原文证据的作者文风档案 + 惰性草稿会话（S–M）
- **作者文风档案（Style Profile with Evidence）**：
  - 存放于作品资料（与 `authorIntent` / `currentFocus` 同级，由 `projectWritingContext.js` 作为受保护上下文按需注入，上限 1,200 字符），包含：句长/节奏特征、叙事视角习惯、对白风格、作者自定义禁用词表，每条特征附 1～2 句来自作者自己前几章的真实短例句（经 `verifyReviewSource` 校验）。
  - 作者可随时手动编辑，或从已写章节一键生成**候选档案**经确认后保存；禁用词表同时直接喂给 A2 的 `local.fatigue` 检查器。
- **惰性草稿会话（Lazy Draft Session）**：
  - 在 `useWorkspaceAssistantSessions.js` 中，点击「新建对话」仅在内存创建 `draft` 态会话，不写入持久化存储与侧栏历史；直到用户发送第一条非空消息时才正式落盘并分配持久 ID。
- **验收**：连续点击「新建对话」后切走，历史对话列表不增加空会话；生成文风档案的每条例句都能溯源到原章，作者自定义禁用词立即被 A2 本地检查器命中。

---

## 3. 建议执行顺序与验证门禁

1. **第一批（立竿见影的改稿体验升级）**：`A1（改稿意图合同与护栏）` + `A2（纯代码疲劳词预检 + 审稿一键 spot-fix）` + `A3（/compact 双轨防污染）`。
2. **第二批（助手秩序与个性化）**：`A5（@技法当轮加载）` + `A6（带证据文风档案 + 惰性草稿会话）` + `A4（高风险/推断动作确认卡）`。
3. **统一验收门禁**：每批均须通过 `pinax-core` 合同单测（若有内核改动）+ 宿主 `npm run verify:full`（含 Vitest `≤30/290` 与 `Authoring.vue ≤10,900/125` 硬预算），且提交前自查无防御性冗余与无 InkOS 原文复制。

## 4. 主工作区实施记录

| 入口 | 实现与验收位置 |
|---|---|
| 助手权限 → 改稿方式 | 五种模式共用 `shared/revisionModeContract.js`。桌面和 API 提案核对选段、段落数和替换幅度，范围预警保留原文供审阅。 |
| 检查文稿 → 本地预检 | `shared/fatigueReview.js` 汇总前三章用词，对当前检查范围生成原句、行号和 UTF-16 偏移。内置审稿与桌面核对记录均可发送定点修复。API 单处修改遇到重句时复用已定位的正文事务。 |
| 对话 → /compact | `shared/assistantSummaryPolicy.js` 定义三节摘要并检查格式和显式选段引文。桌面和普通 API 摘要写入前端检查点，原生运行器将摘要存在自己的会话，前端记录压缩位置、时间和作品方向修订。 |
| 助手修改、整书替换 | `AuthoringActionConfirmation.vue` 显示影响范围和恢复方式。确认后再次检查提案内容及原有权限。 |
| 输入框 → @ → 本轮技法 | 从现有方法表选择，方法正文只在本轮请求组装，运行日志保留方法 ID 与版本。 |
| 项目资料 → 作者文风 | 可从本书前三章抽取带出处的候选，编辑后保存。使用例句前重验原文，禁用词进入本地预检。新建对话在首条消息发送时获得会话 ID。 |

桌面尺寸的隔离浏览器用合成作品验证了改稿菜单、技法选择、候选文风保存、本地预检及同章重复词的定点修复。运行器验证使用脚本化供应商，覆盖手动压缩、中止、服务重开与会话恢复。真实模型的改稿质量与 Windows 安装包另行验收。

## 5. 桌面项目的原稿查证与章回结算（2026-12-14）

- 参考 [InkOS](https://github.com/Narcooo/inkos/commit/21bc2d2) 的工作流，本书事实、人物见闻、下一章计划和创作偏好分别参与查证与写作。角色视角以明确登记的见闻为准。
- 桌面工具按本轮章稿版本读写引用，改稿提交重新核对实时原稿。绑定 TXT 原稿和内核作品均可从回答定位到原句。人物见闻和章末交接使用内核台账。重试恢复原轮引用，已提交的提案在断线时留待审阅。
- [操作说明](../user-manual/05-writing.md) · [查询与写回](../reference/data-kernel/api-and-lifecycle.md) · [章回结算数据](../reference/data-kernel/storage-and-objects.md)
- 入口测试见 `scripts/desktop-assistant-context-smoke.mjs`、`scripts/desktop-harness-session-smoke.mjs`、`scripts/desktop-kernel-assistant-smoke.mjs`。运行器使用协议测试程序，验收范围包括工具选择、引用、权限、回执和断线恢复。
