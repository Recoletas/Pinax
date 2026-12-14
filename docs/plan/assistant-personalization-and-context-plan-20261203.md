# Pinax 助手个性化记忆、偏好与上下文注入优化方案（2026-12-03）

## 1. 背景与现状诊断

目前 Pinax 主仓已具备「作者长期意图（`authorIntent`）」「当前创作重点（`currentFocus`）」「文风档案（`styleProfile`）」与「全局作者偏好记忆（`global-author`）」等底层字段，但实际使用桌面端写作助手时，用户仍明显感觉“不够智能、不够懂我”。经源码核对，存在 **4 个核心断层**：

1. **桌面运行副本未同步最新上下文链路**
   - `/home/livid/pinax` 主仓已在 [src/services/agents/context/projectWritingContextReaders.js](../../src/services/agents/context/projectWritingContextReaders.js) 与 [src/pages/Authoring.vue](../../src/pages/Authoring.vue) 接入 `readChapterWritingDirection()`，但当前运行在 `5180` 端口的 `/home/livid/.local/share/pinax-f-desktop/` 仍停留在旧版 `Authoring.vue`，没有 `projectWritingContextReaders.js`，导致发给桌面端 [electron/harness/register.mjs](../../electron/harness/register.mjs) 的 `writingDirection` 长期为空。
2. **全局「作者偏好」记忆（`global-author`）未接进桌面端助手**
   - 作者在 [MemoryHistoryWorkspace.vue](../../src/components/authoring/MemoryHistoryWorkspace.vue) 与 [AuthoringMemoryReview.vue](../../src/components/authoring/AuthoringMemoryReview.vue) 中确认沉淀的 `global-author` / `author-preference` 记忆，并未被 `readChapterWritingDirection()` 读取。
   - 桌面端 [electron/harness/reviewContext.mjs](../../electron/harness/reviewContext.mjs) 仅收到单本书的 `authorIntent` / `currentFocus` 与近邻伏笔，完全丢失作者跨书的稳定习惯与雷区。
3. **文风档案（`styleProfile`）触发门槛过死，日常对话大概率失效**
   - **关键词门禁过窄**：[projectWritingContextReaders.js](../../src/services/agents/context/projectWritingContextReaders.js) 依赖 `wantsStyleGuidance(question)`（[authorStyleProfile.js](../../src/services/writing/authorStyleProfile.js)）正则命中“写/改/润色/文风/节奏…”才注入；用户自然口语提问（如“这段太散了”“这里情绪不够”“帮我顺一下”）或直接点评选段时，文风档案直接缺席。
   - **强制例句过滤导致纯文字偏好被静默丢弃**：[authorStyleProfile.js](../../src/services/writing/authorStyleProfile.js) 的 `formatStyleProfile()` 中，若某项文风未绑定可逐字校验的本书例句（`!quote`），该条目直接被跳过不输出——作者只写了“少用形容词堆砌、对白克制”反而完全不生效。
4. **纯静态手工填表，缺少“边用边学”的反馈闭环**
   - 当前 `authorIntent`、`currentFocus`、`styleProfile` 全部依赖作者手动打开表单填写和维护。
   - 作者在日常对话里反复纠正助手（如“别写这么满”“不要替角色总结心理”“禁用‘不禁/微微一笑’”）或拒绝某类改稿后，系统不会自动提炼偏好候选，也无法在工作区轻量化更新「最近重点」。

---

## 2. 核心设计原则

1. **记忆分层清晰、优先级明确**：
   - **当轮显式要求** > **本书最近重点（`currentFocus`）** > **本书文风与长期意图（`styleProfile` + `authorIntent`）** > **跨书作者偏好（`global-author`）**。
   - 下层只提供默认风格与护栏，绝不覆盖作者本轮明确提出的新要求。
2. **注入轻而稳，不做全量提示词轰炸**：
   - 控制总上下文预算（如 `writingDirection` 上限维持 `<= 2800` 字符），按「核心偏好 + 当前重点 + 禁用词 + 命中的近期伏笔」紧凑拼装，避免长 prompt 稀释模型注意力。
3. **偏好可编辑、可追溯、绝不静默篡改**：
   - 从对话或拒稿中提炼的新偏好，一律以**轻量候选条**呈现给作者一键确认（采纳 / 忽略），不悄悄往隐藏 prompt 里塞不可控文本。
4. **桌面端与 Web/内置助手单一真源**：
   - 统一由 `projectWritingContext.js` + `projectWritingContextReaders.js` 装配上下文，桌面端 `register.mjs` / `reviewContext.mjs` 与内置助手吃完全同一份结构化上下文，消除双轨漂移。

---

## 3. 目标上下文装配结构（统一注入给助手）

每次发起写作问答、选段点评或改稿时，由 `readChapterWritingDirection()` 按固定优先级拼出精简块（无内容项自动省略，不占 token）：

```text
【作者长期偏好（跨书）】
- （来自已确认的 global-author / author-preference 记忆，最多 5 条，<= 350 字）

【本书长期意图】
- （book.authorIntent）

【最近创作重点】
- （book.currentFocus）

【本书文风与禁忌】
- 句长与节奏：...（有例句则附例句，无例句照常生效）
- 叙事视角：...
- 对白风格：...
- 禁用词 / 避雷词：...

【本章相关伏笔 / 近期线索】
- （按当前章节与光标附近实体命中的未回收伏笔）
```

---

## 4. 分期实施方案

### P0：先同步桌面运行副本 + 接通「全局作者偏好」与「文风无例句放行」
**目标**：立刻让桌面端助手吃上作者偏好、最近重点、文风与禁用词，解决“明明填了却像没生效”。

- **同步桌面运行副本**
  - 将 `/home/livid/pinax` 主仓已验证的上下文读取与桌面端改动同步到 `/home/livid/.local/share/pinax-f-desktop` 并重新 `vite build`，确认 `writingDirection` 实际送达 `electron/harness/register.mjs`。
- **放开 `authorStyleProfile.js` 两道死门槛**
  - [src/services/writing/authorStyleProfile.js](../../src/services/writing/authorStyleProfile.js)：
    - `formatStyleProfile()` 在 `strict = false`（常规注入）时，**有描述无例句照常输出**（`label + '：' + profile[key]`），有例句则追加 `　例：quote`；仅在显式要求核对例句时做严格校验。
    - `readChapterWritingDirection()` 默认对**所有写作/点评/选段/改稿对话**注入精简文风与禁用词（不再仅靠 `wantsStyleGuidance` 几个关键词门禁），仅在纯设定查询/纯资料检索等明确非写作类任务时按需省略。
- **接入 `global-author` 作者偏好记忆**
  - [src/services/agents/context/projectWritingContextReaders.js](../../src/services/agents/context/projectWritingContextReaders.js)：读取已确认的 `global-author` 偏好条（最多 5 条、按更新时间/权重排序、总长受控），并入 `formatProjectWritingContext()` 的顶部块。
  - [electron/harness/reviewContext.mjs](../../electron/harness/reviewContext.mjs)：明确提示模型“遵循【作者长期偏好】【本书文风与禁忌】【最近创作重点】，但当轮作者显式指令优先级最高”。

### P1：把「最近重点 / 作者偏好」入口搬到助手手边（零摩擦更新）
**目标**：作者不用跳出写作流去翻深层设置页，随时能看见并改掉助手当前“记住的重点”。

- **助手顶部/上下文条展示生效中的个性摘要**
  - 在助手面板顶部增加可折叠的轻量标签（例如：`偏好 3 条 · 最近重点已设 · 禁用词 8 个`），悬停/点击即可直接编辑 `currentFocus`（最近重点）、增删禁用词或快速跳转全局偏好。
  - **可见性优先**：作者一眼就能确认“助手这一轮到底带着哪些偏好和重点在干活”，不再盲猜。
- **支持自然语言快捷更新（走确认卡）**
  - 当作者在聊天里直接说“记住：以后不要替人物总结内心戏”或“接下来三章重点写主角和工会的暗中博弈”时，助手在回复底部挂出一条轻量确认卡：「加入作者偏好（跨书）」或「更新本书最近重点」，点一下即持久化，下轮立即生效。

### P2：从“拒稿与纠正”中自动沉淀偏好候选（越用越懂你）
**目标**：把被动填表升级为“用着用着自动长出你的专属写作习惯”。

- **复用现有记忆候选流（`AuthoringMemoryReview.vue`）**
  - 当作者在对话中明确纠正助手表达习惯，或连续多次拒绝包含同类套话/写法的改稿建议时，由低成本提炼规则/模型生成 `kind: 'author-preference'` 候选（带触发依据与来源会话），放入既有记忆审阅队列等待作者一键确认或忽略。
  - 严格遵守边界：只从**作者显式纠正或明确采纳/拒绝的反馈**提炼，绝不从未采纳的 AI 草稿反推作者偏好。
- **禁用词一键收录**
  - 在行内审阅差异或正文中，支持把高频 AI 套话一键加入本书 `styleProfile.forbiddenWords`（或全局偏好），后续改稿与本地疲劳词检查直接联动生效。

### P3：会话级「实时工作记忆」与「静态设定」分层协同
**目标**：避免长会话越聊越忘、或压缩后丢失作者刚敲定的方向。

- 与 [inkos-assistant-workflow-plan-20261203.md](./inkos-assistant-workflow-plan-20261203.md) 的 A3（双轨上下文压缩）联动：
  - `/compact` 时只把「本轮达成的写作共识与临时约束」压入会话元记忆；
  - 长期偏好（`global-author`）、本书方向（`authorIntent` / `currentFocus`）与文风档案（`styleProfile`）每轮动态读取最新真源，不固化进旧压缩文本，修改后下一轮立刻生效。
- 在桌面端 `reviewContext.mjs` 中记录 `writingDirectionVersion`：只有偏好/重点/文风真正变化时才在续聊提示中注入更新块，未变化时保持原生会话缓存命中（与 [desktop-harness-session-reuse-plan-20261203.md](./desktop-harness-session-reuse-plan-20261203.md) 协同，不破坏 prompt cache）。

---

## 5. 验收标准与测试策略

严格遵守仓库测试预算（**总计 `<= 30` 个测试文件 / `<= 290` 个测试用例**），**不新建测试文件**，回归断言合并入既有测试：

1. **单元测试（并入 `src/__tests__/memoryCandidates.test.js` / `src/__tests__/integration.test.js`）**：
   - 验证 `formatStyleProfile(book, false)` 在未绑例句时仍正常输出纯文字文风描述与禁用词；`strict = true` 时保持原有校验。
   - 验证 `readChapterWritingDirection()` 在普通口语提问（不含“润色/文风”关键词）下仍携带文风档案与已确认的 `global-author` 作者偏好，且超长时按预算截断不溢出。
   - 验证 `writingDirection` 变更后，`reviewContext.mjs` 在同会话续聊时能感知版本变化并注入最新偏好与重点。
2. **桌面端实测验收**：
   - 在桌面端填一条「最近重点」和一条「作者偏好」（不绑例句），直接发口语提问“把刚才那段顺一下” → 助手明显按偏好与重点改稿，且能在助手顶部上下文条看到当前生效的偏好与重点摘要。
   - 聊天里纠正一次写作习惯 → 底部出现轻量确认卡，点确认后写入偏好，开新会话依然生效。


## 6. 实施记录

- 助手每轮读取已确认的跨书偏好、最近重点、本书长期意图、文风与相关伏笔。统一上下文预算为 2,800 字符，跨书偏好最多五条。文风例句可选，有绑定时重新核对原文。
- 助手顶部「创作偏好」可编辑最近重点和禁用词。正文选短语后右键可收录到本书禁用词，校对的本地疲劳词检查沿用该词表。
- 明确纠正与「记住」请求使用既有偏好候选队列。两轮中明确拒绝新增了同一常见套话的改稿时，可在记忆候选看到建议及来源。对话中可确认或忽略偏好和最近重点。
- 桌面原生续聊按上下文内容指纹更新。压缩保留会话共识与临时约束，内置运行器在压缩输入中去掉动态装配的创作上下文。


组合验证中，`npm run verify:full` 退出码 0，30 个测试文件、290 个用例。桌面上下文和 Codex / Antigravity 会话生命周期烟测通过，StoryAgent 交付脚本 218 项通过。

隔离 F 版书稿连接真实 Codex，核对「把刚才那段顺一下」携带跨书偏好、重点、无例句文风和禁用词。模型在建议中处理了当前重点。确认偏好后，新对话的运行器请求包含该偏好。模拟改稿另行确认两次拒绝只产生一条候选，模拟回答验证自然语言更新最近重点，并从项目资料保存无例句文风。检查了 F 版助手的展开区和确认卡。已同步 5180 渲染构建和 Windows 启动器主进程文件，本机 API 模型和任务列表在切换前后核对一致。
