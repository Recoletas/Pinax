# InkOS 借鉴剩余项实施计划与反防御性编程约束（2026-12-03）

> 基线：承接 [inkos-borrowing-plan-20261201.md](./inkos-borrowing-plan-20261201.md) 第一批已落地成果（`pinax0.0.2` / `@pinax/core v0.46.0`），面向剩余写作 P1 补强、P2/P3 与体验 E1～E6 制定可执行落地方案。
> 定位：Pinax 坚持「人写为主、AI 随时协作且可接手」，只吸收能增强**人机可控性、状态一致性与可追溯性**的设计，不跟进纯 AI 自动连载路线。

## 实施进度

- **W1 已接入**。写作上下文按本书已登记短名和中文词边界召回未回收伏笔。高级设定的「章回结算」支持基于章名和正文片段生成提议，带原句核对。采纳逐项更新同一份台账，拒绝只移出待审列表。Core 固定依赖更新到 `v0.47.0`。
- **W2 已接入**。MCP、桌面正式章节核对和编辑器的模型校对共用原句与 UTF-16 位置校验。正式核对用章节内容指纹绑定版本，编辑器用冻结选区和文档修订。编辑器显示被略过的模型意见数量。
- **W3、W4** 已接通修改回执、六类文本模型路由和章后结算。模型收到的修改回执只含状态、目标和变化量。一次 2,800 字替换的测试中，完整交付数据为 5,951 个字符，模型收到 207 个字符。
- **过期指纹、P3** 已接通前章内容、作者意图及事实账本修订核对。助手支持当轮技法，审稿支持 AI 腔检查，样文可以生成可编辑的文风描述，批量替换前可核对影响范围。
- **E1–E3** 已接通结构化世界回合、八级线索与事件原因、叙述变体及换输入重跑。独立 Core 的 30 回合交接用例验证唯一归属、一次自修、终止回滚及替代分支。
- **E4–E6** 已接通会话配图缓存、小说开场预览、进展回流候选和故事图检查及离线 HTML 导出。浏览器旅程同时验证作者采纳前正式事实数量为零、版本变化和撤回。
- 宿主固定依赖为 `@pinax/core 0.48.0`，独立仓库提交 `dc87c05`。验收入口为 `npm run verify:full`、`npm run smoke:worldbook-settlement`、`scripts/experience-roleplay-smoke.mjs` 和 `scripts/experience-world-bridge-smoke.mjs`。操作入口见[写作手册](../user-manual/05-writing.md)及[体验手册](../user-manual/02-experience.md)。

下表为实施前的差距清单。

---

## 0. 已落地基线与当前缺口总览

| 编号 | 项 | 当前状态（`b671a6e9` / Core `v0.46.0`） | 剩余真实缺口 |
|---|---|---|---|
| **P1-1** | 伏笔账本 | 已做只读上下文选入（`projectWritingContext.js`） | `clueMatches` 仅匹配 ≥4 字，漏 2～3 字中文关键名；缺 AI 提议埋点/推进/回收闭环 |
| **P1-2** | 作品意图与当前重点 | **已闭环**（800 字上限、优先级 100、纳入依赖哈希） | 无（保持稳定） |
| **P1-3** | 运行日志上下文溯源 | **已落地**（`agentRequestTrace.js` + `AuthoringRunLog.vue`） | 保持无密钥落盘，后续随 P2-1 接入结构化工具回执摘要 |
| **P1-4** | 带证据的审查意见 | **MCP 端已高质量落地**（`server/mcp/tools/reviewTools.js`） | 编辑器内置「检查文稿」与桌面纯文本审稿尚未复用同一逐句校验器 |
| **P2-1～P2-4** | 结构化回执 / 章后结算 / 过期指纹 / 模型路由 | **未动工** | 需按单一真源与最小变更面分批推进 |
| **E1** | 体验结构化世界状态 + 物品守恒 | **未动工**（体验侧最核心差距） | 自由模式仍靠启发式提取，缺少工具提变更 + Core 强校验 + 当轮自修 |
| **E2 / E3** | 现场栏 HUD / 同回合回复分支 | **轻量版已落地**（`experienceSceneView.js` / `experienceReplyVariants.js`） | E2 缺 8 级线索阶梯与事件因果摘要（依赖 E1）；E3 缺「只重写叙述不动状态」与引导选项强校验 |
| **E4 / E5 / E6** | 体验配图 / 小说↔可玩世界 / 互动影游 | **未动工** | E4/E5 依赖 E1；E6 为中期独立候选 |

---

## 1. 反防御性编程与工程纪律（硬约束）

本计划所有后续实现必须遵守以下 6 条红线，评审时任一条违规即打回：

1. **单一边界校验（Validate Once at the Boundary）**
   - 所有非可信输入（模型工具调用、IPC 载荷、外部文件、旧会话迁移）只在**唯一入口**（`@pinax/core` 用例边界、`electron/ipc`、`server/mcp`）做一次严格校验并转为规范结构。
   - 进入核心纯函数与下游 UI 投影后，直接信任规范数据结构；**严禁**在内部层层堆叠 `if (!x) return {}`、`a?.b?.c || fallback`、`Array.isArray(x) ? x : []` 式防御代码。
2. **禁止吞错与静默降级（No Silent Fallback）**
   - **严禁** `try { ... } catch { return [] / null }` 掩盖契约违约。
   - 校验失败必须返回显式类型化错误码（如 `ERR_ITEM_CONSERVATION_VIOLATION`、`ERR_CLUE_REGRESSION`、`ERR_REVIEW_EVIDENCE_REQUIRED`），由调用方显式决定：回传模型当轮自修、弹窗提示用户或中止事务。
3. **单一事实源，禁止双轨长期并存（Single Source of Truth）**
   - 新机制落地后，旧格式只允许在**一次性迁移/归一化入口**（如 `gameSessionNormalization.js`）处理，严禁在业务主链中写 `if (structuredState) ... else if (legacyLedger) ... else heuristicGuess()` 的多轨分支。
4. **共享校验，零复制（No Copy-Paste Validators）**
   - 相同规则（如原文逐句引用与 UTF-16 偏移/行号校验）必须抽入 `shared/` 或 `@pinax/core` 供多端复用，禁止在 MCP 与前端各写一套略有差异的校验逻辑。
5. **行为与不变量测试，严禁镜像实现**
   - 只测试状态不变量（物品守恒、线索不可倒退、过期哈希拒绝、失败回滚）与真实边界；严格遵守宿主 `≤ 30 文件 / ≤ 290 用例` 与 `Authoring.vue ≤ 10,900 行` 硬预算。
6. **AGPL-3.0 许可证隔离**
   - 严禁复制 InkOS 源码、提示词原文、`SKILL.md` 或测试样本；仅借鉴架构思路与校验规则形状，独立编写代码与提示词。

---

## 2. 阶段一：写作侧收口与高性价比增效（W1～W4）

### W1. 伏笔中文短词召回与提议闭环（补强 P1-1，S–M）
- **触及位置**：
  - `src/services/writing/projectWritingContext.js`
  - `@pinax/core/src/domain/settlementService.js`
- **具体做法**：
  1. **修复 `clueMatches` 短词盲区**：将当前 `[\p{L}\p{N}]{4,}` 改为「按标点/空白切分短语，同时提取 2～3 字中文实体词（优先命中本书世界书已登记的人名/地名/物件名）+ 4 字以上子串」；不做模糊打分玄学，只做确定性命中。
  2. **补齐伏笔提议写入闭环**：在 `settlementService.js` 规范伏笔条目字段（`id / status / plantedAt / dueBy / evidenceRef`）；AI 仅能提交结构化提议（`plant` / `advance` / `resolve`），进入既有候选审核流，引用不存在的 `foreshadowId` 直接返回类型化错误。
- **反防御约束**：不在 `projectWritingContext.js` 里对缺失 `worldbook` 做多级猜测回退；`parseForeshadowLedger` 只产出一种规范行结构。
- **验收**：2～3 字关键物件（如「钟楼」「钥匙」）能稳定召回对应未回收伏笔；AI 提交无效伏笔 ID 被明确拒绝；作者拒绝提议不在台账留痕。

### W2. 审查证据校验统一复用（补强 P1-4，S）
- **触及位置**：
  - 新增 `shared/reviewEvidenceValidator.mjs`（从 `server/mcp/tools/reviewTools.js` 抽取 `verifySource` / `verifyFinding`）
  - `server/mcp/tools/reviewTools.js`
  - `src/services/agents/authoring/authoringReviewSession.js`
- **具体做法**：
  - 把 `reviewTools.js` 已验证的逐句核对逻辑（`contentHash`、UTF-16 代理对边界、重复句强制 `offset`、行号计算）抽为共享纯函数。
  - 编辑器内置「检查文稿」的审稿意见在进入 `authoringReviewSession.js` 前经同一校验器过滤：无有效原句引用的意见直接丢弃并计数展示，不静默伪造定位。
- **验收**：同一份缺引用/越界偏移样本在 MCP 与编辑器内置审稿得到完全一致的接受/丢弃结果。

### W3. 结构化工具回执（P2-1，M）
- **触及位置**：
  - `@pinax/core/src/agent/carrierToolLoop.js`
  - `@pinax/core/src/narrative/generationToolContract.js`
  - `src/services/agents/storyagent/authoringIntegration.js`
- **具体做法**：
  - 定义唯一回执契约：`{ status, summary, artifacts: [{ id, revision }], changedRange, observations, error?: { code, recovery } }`。
  - 工具执行完成后不再把整章全文重复塞回模型上下文三遍；模型需要读全文时显式调用分页读章工具。
  - 接通 `agentRequestTrace.js`，在运行日志展示本轮工具回执摘要与状态，杜绝模型口头宣称“已修改”但实际无落盘。
- **反防御约束**：废除旧的“自由文本拼接回执”通路，不为旧文本格式保留运行时解析分支。
- **验收**：续写/改稿单轮工具往返字符数显著下降；模型虚报修改时界面依据回执显示未变更。

### W4. 按功能分配模型与章后结算（P2-4 + P2-2，M）
- **触及位置**：
  - 模型路由：`src/services/textProviderConfigStore.js`、`src/composables/useModelCatalog.js`、`src/components/settings/ModelSettings.vue`
  - 章后结算：`@pinax/core/src/domain/settlementService.js`、`src/composables/useAuthoringReviewWorkflow.js`
- **具体做法**：
  1. **模型路由（P2-4）**：新增按任务域的轻量路由表（`assistant`、`inline`、`rehearsal`、`review`、`settlement`、`utility`），未单独指定的域直接继承默认文本配置，请求发出时沿用既有快照冻结机制。
  2. **章后结算建议（P2-2）**：章节里程碑后可选触发「本章结算」，模型仅通过受限小工具产出统一变更集（记候选事实 / 失效旧事实 / 推进伏笔 / 写章摘），`@pinax/core` 纯函数校验 ID 存在性、无重复与不倒退后，一次性交作者逐条采纳/拒绝。
- **反防御约束**：路由表缺项只做一步显式默认继承（`routes[task] ?? defaultConfigId`），不做多级自动探测或静默切换供应商。
- **验收**：为「审稿」和「续写」配置不同模型后，运行日志可确认各自命中所配模型；章后结算拒绝项不写入正式账本。

---

## 3. 阶段二：体验侧核心重构（E1 → E2/E3 补全 → E4/E5）

> 前置原则：**先完成 E1（Core 结构化世界状态），再升级 E2/E3/E4/E5**，避免在旧启发式提取上继续打补丁。

### E1. 结构化世界状态与物品守恒（L，体验侧分水岭）
- **触及位置**：
  - `@pinax/core/src/experience/`（新增 `worldStateContract.js`、`worldStateValidator.js`；集成进 `experienceRuntime.js`、`experienceTurnCoordinator.js`、`gameSessionNormalization.js`）
- **数据模型（Core 单一真源）**：
  - `entities`：`character | place | item | clue | faction | rule | scene`
  - `edges`：`{ id, kind, fromId, toId, validFromTurn, validUntilTurn? }`（变更 = 失效旧边 + 新增新边，永不物理删除）
  - `slots`：`{ id, ownerId, kind: 'resource'|'stress'|'counter'|'flag', value, min?, max?, lastEventId }`
  - `events`：`{ id, turnId, actionType, summary, timeDelta? }`
- **回合写入协议与强校验**：
  - 模型在叙述同时调用结构化变更小工具提交本回合 `mutations[]` → `worldStateValidator.js` 纯函数校验：
    1. **端点存在**：所有引用实体 ID 必须存在；
    2. **持有合法**：不能持有自身，仅实体物品/证据可被持有；
    3. **物品守恒**：物品失去唯一持有者/位置边时，同批变更必须指定新持有者、新位置或显式标记 `consumed/destroyed/lost`，否则返回 `ERR_ITEM_CONSERVATION_VIOLATION`；
    4. **状态不倒退**：受单向约束的槽位/阶梯禁止回退（`ERR_STATE_REGRESSION`）。
  - **校验失败处理**：最多允许当轮将结构化错误码与修复提示回传模型自修 1 次；仍失败则拒绝写入并回滚到回合前快照，显式告知用户，**严禁静默丢弃校验错误或回落到正则启发式提取**。
  - **旧会话兼容**：仅在 `gameSessionNormalization.js` 保留只读查看旧会话的入口；新会话一律走结构化世界状态，且与 2d6 轻规则骰点冻结/回执共用同一真源。
- **验收**：30 回合脚本化跑团中物品全程守恒（无凭空增减）；故意注入违约变更能触发当轮自修或干净回滚；刷新、切分支、撤销后状态一致。

### E2 补全：线索 8 级单向阶梯与事件因果 HUD（M，依赖 E1）
- **触及位置**：`src/services/experience/experienceSceneView.js`、`src/components/experience/ExperienceSceneRail.vue`
- **具体做法**：
  - 在 E1 实体/槽位模型上启用线索 8 级单向阶梯（`unknown → hinted → witnessed → obtained → verified → leveraged → public → spent`），由 `worldStateValidator.js` 强制不可倒退。
  - `experienceSceneView.js` 直接读取 `slot.lastEventId → event.summary` 渲染「因为……」，移除当前硬编码的 4 种固定文案映射。

### E3 补全：「只重写叙述」与引导选项契约（S–M，依赖 E1）
- **触及位置**：`src/services/experience/experienceReplyVariants.js`、`@pinax/core/src/experience/dialogueOptions.js`、`gameBranchWorkflow.js`
- **具体做法**：
  - 同输入支持两种明确动作：**重写叙述**（冻结本回合 `postRuntimeSnapshot` 不变，仅生成新叙述变体）与**换输入重跑**（回退至 `preRuntimeSnapshot` 重演）。
  - 引导模式选项由 `dialogueOptions.js` 强校验数量、非空与去重；自由模式显式禁止输出选项列表。

### E4 / E5 / P3 / E6（后续按需排期）
- **E4 体验配图（M，依赖 E1）**：按会话开关（角色/物品/场景，默认关）拼装 E1 视觉事实块（当前持有物覆盖旧描述），以提示词哈希作缓存键，复用 `imageProviderService.js` 与 `mediaAssetStore.js`。
- **E5 小说 ↔ 可玩世界（M–L，依赖 E1）**：从本书世界书 + 事实账本（Dexie v12）+ 选定章节生成 E1 初始实体/关系/开场候选（作者确认后建会话）；会话产出以写作提议与账本候选回流，永不自动改写正式设定。
- **P3 轻量写作工具（S–M）**：`@技法名` 当轮生效（只给指导不扩权）、自写提示词的去 AI 味/文风描述、批量替换前的风险影响确认卡。
- **E6 互动影游（L，中期候选）**：故事图数据结构 + 有界状态空间可达性/虚假分支检查器 + 单文件 HTML 播放器，验证完静态检查后再考虑生成。

---

## 4. 建议执行顺序与验证门禁

1. **批次 A（写作收口，低风险高收益）**：`W1（伏笔短词与提议）` → `W2（共享审查证据校验）` → `W3（结构化工具回执）` → `W4（模型路由与章后结算）`。每项以 Core 单测 + 宿主 `npm run verify:full`（`≤30/290`）收口。
2. **批次 B（体验核心）**：在 `pinax-core` 独立仓库先行完成 `E1` 合同与 30 回合守恒烟测，发新版本 tarball 进 `vendor/core/`，再接宿主 `E2 / E3` 补全并跑 `scripts/experience-roleplay-smoke.mjs` 与 `verify:full`。
3. **批次 C（差异化扩展）**：`E5（小说 ↔ 可玩世界）` → `E4（体验配图）` → `P3` / `E6`。
