# 桌面助手（Antigravity / Codex）会话复用与生命周期优化计划（2026-12-03）

> 问题来源：当前 `electron/harness/` 接入 Antigravity（ACP）与 Codex（`app-server`）时频繁新建原生会话，导致冷启动慢、上下文割裂与孤儿会话目录堆积。
> 参考规范：Agent Client Protocol（ACP `session/resume` / `session/load` / `session/set_model` / `session/cancel`）与 Codex `app-server`（`thread/resume` / `turn/interrupt`）。

---

## 0. 源码级根因清单

| # | 根因 | 源码位置 | 后果 |
|---|---|---|---|
| 1 | Codex `thread/start` 硬编码 `ephemeral: true` 且未接 `thread/resume`；`durable` 仅对 `agy` 开启 | `electron/harness/codexSession.mjs:82`<br>`electron/harness/register.mjs:148,155` | Codex 跨重启/切换/超 8,000 字必开新线程，永不持久化恢复 |
| 2 | `identity` 哈希包含易变参数 `input.model` 与 `chapterEditsAllowed` | `electron/harness/register.mjs:145-146` | 同对话内切权限（只读↔审阅）或换模型直接换哈希目录，强开全新会话 |
| 3 | 全进程仅一个单槽 `let warm` | `electron/harness/register.mjs:44,119,304` | 切对话、跑 `/compact` 或「检查文稿」立即 `release()` 杀掉主会话进程 |
| 4 | `readNativeSession` 要求 `saved.messageId === input.previousMessageId` 严格相等 | `electron/harness/register.mjs:21` | 中途插一轮 API 问答、点停止或单轮报错后直接报废原 `nativeSessionId` |
| 5 | `abort` 与单轮业务失败直接 `close()` 并删除临时目录 | `electron/harness/register.mjs:106,273,304` | 用户点「停止」或模型空回复即销毁健康子进程 |
| 6 | 每次重建均 `mkdtemp('pinax-review-')` 落盘新 `tools.cjs` | `electron/harness/register.mjs:158-169` | 每次重连换 MCP 路径，拖慢冷启动并残留临时目录 |

---

## 1. 反防御性编程与安全边界硬约束

1. **权限与会话彻底解耦、但每轮权限绝不放松**
   - 移出 `identity` 的 `chapterEditsAllowed` 改为**每轮动态注入**（`acpReadPermission` 读取当前轮次的 `turn.chapterEditsAllowed`，且 `reviewMcp.cjs` 继续强制核对当轮一次性 `edit-grant.json` 并在 `finally` 中删除）。
   - 只读轮次绝不签发 `edit-grant.json`，Codex 桌面连接继续保持只读工具集，**严禁**因复用进程导致跨轮次权限泄漏。
2. **单一错误边界，禁止吞错与静默重开**
   - `session/resume` / `thread/resume` 仅在运行器明确返回「会话/线程不存在或已失效」错误码/错误语义时回退到 `session/new` / `thread/start` + 有界历史投影；
   - 认证失败、额度耗尽、Active Writer 锁冲突等非缺失类错误必须直接向上抛出，**严禁**吞错后偷偷开新会话掩盖故障。
3. **显式观测，拒绝黑盒**
   - 返回结果明确透出 `{ sessionState: 'warm-reused' | 'resumed' | 'created', nativeSessionId }` 供运行日志与回归测试断言，禁止模糊布尔掩盖真实行为。

---

## 2. 五项改造任务（S1 ～ S5）

### S1. 解耦 `identity`，支持同会话动态换模型与切权限（S）
- **触及位置**：`electron/harness/register.mjs`、`electron/harness/runReview.mjs`、`electron/harness/codexSession.mjs`
- **做法**：
  1. `identity` 收敛为稳定业务身份：`[active.directory, active.projectId, input.bookId, input.sessionId, runtime.id, runtime.binary]`，**移除 `input.model` 与 `chapterEditsAllowed`**。
  2. **动态切模型**：
     - Antigravity：在 `antigravitySession` 暴露 `setModel(model)`，热复用时若 `model !== currentModel`，直接调 `session/set_model`（并校验 `availableModels`），不重启进程。
     - Codex：在 `codexSession.prompt(text, progress, { model })` 中，通过 `turn/start` 透传本轮 `model`（若 `model` 变化），不重开线程。
  3. **动态切权限**：
     - Antigravity `session/new` / `session/resume` 始终挂载含 `submit_chapter_edits` 声明的 `reviewMcp.cjs`，但 `acpReadPermission` 改为读取**本轮 `turn.chapterEditsAllowed`**；同时 `edit-grant.json` 仅在 `chapterEditsAllowed === true` 时为本轮写入并在 `finally` 删除。
- **验收**：同一对话先「只读」提问，再切「审阅修改」要求改稿，再切另一个模型追问——三轮均命中 `sessionState === 'warm-reused'` 且 `nativeSessionId` 不变；只读轮次调用 `submit_chapter_edits` 仍被 `acpReadPermission` 与缺失 `edit-grant.json` 双重拒绝。

### S2. Codex 接入持久线程与 `thread/resume`（M）
- **触及位置**：`electron/harness/codexSession.mjs`、`electron/harness/register.mjs`
- **做法**：
  1. `codexSession.start(previousThreadId, { ephemeral = false })`：
     - 作品对话传 `ephemeral: false`；仅 `/compact` 临时摘要传 `ephemeral: true`。
     - 若存在 `previousThreadId`，先调 `request('thread/resume', { threadId: previousThreadId, cwd: directory, sandbox: 'read-only', approvalPolicy: 'never', ...(model ? { model } : {}) })`；
     - 仅在明确返回「线程不存在/已归档」时回退 `thread/start` 并返回 `{ resumed: false, nativeSessionId: thread.id }`；成功则返回 `{ resumed: true, nativeSessionId: thread.id }`。
  2. `register.mjs` 中 `durable` 条件放宽为 `['agy', 'codex'].includes(runtime.name) && question && input.sessionId && input.requestId`，Codex 与 Antigravity 共用同一套 `assistant-sessions/<hash>.json` 持久化绑定与 `sessionLocation` 稳定工作目录。
  3. 移除 [register.mjs:155](file:///home/livid/pinax/electron/harness/register.mjs#L155) 针对非 `durable` 选段累计 `contextChars < 8000` 强杀进程的临时特判（长上下文统一交 `/compact` 管理）。
- **验收**：Codex 完成一轮问答后退出桌面应用或释放热池，重新打开同对话追问，日志确认命中 `thread/resume` 且 `sessionState === 'resumed'`、复用同一 `threadId`。

### S3. 小容量 LRU 热连接池与短任务隔离（M）
- **触及位置**：`electron/harness/register.mjs`
- **做法**：
  1. 将单槽 `let warm` 替换为 `const warmPool = new Map()`（key 为 `poolKey = JSON.stringify([event.sender.id, identity, contextCompactedAt])`），上限 `MAX_WARM_SESSIONS = 3`，配空闲回收定时器（`IDLE_TTL_MS = 10 * 60 * 1000`），超限时按 LRU 顺序优雅 `close()` 最久未用连接。
  2. **短任务隔离**：`action === 'compact'` 与无 `question` 的一次性章节核对报告，使用**局部变量临时会话**（`try { ... } finally { await closeTemp() }`），**绝不驱逐 `warmPool` 中的主对话连接**。
  3. 仅在窗口销毁（`event.sender.once('destroyed')`）或应用退出（`before-quit`）时批量清理归属该窗口的连接。
- **验收**：在对话 A 与对话 B 之间交替提问，均命中热复用；在对话 A 执行 `/compact` 后切回对话 B，对话 B 热连接仍在；空闲超时或退出应用后子进程与临时句柄归零。

### S4. 协议级 Turn 取消，保留健康进程（S）
- **触及位置**：`electron/harness/runReview.mjs`、`electron/harness/codexSession.mjs`、`electron/harness/register.mjs`
- **做法**：
  1. 为两个协议会话实现 `cancelTurn()`：
     - Antigravity：发送 ACP `session/cancel` 通知（`{ sessionId }`）；
     - Codex：若当前 `turn.id` 已分配，发送 `turn/interrupt` 请求（`{ threadId, turnId: turn.id }`）。
  2. `register.mjs` 中用户触发 `cancel` 时先调 `session.cancelTurn()` 并设宽限超时（例如 3,000 ms）；仅在宽限超时未结束或进程本身 `!session.alive` 时才调用 `session.close()` 强杀。
  3. `finally` 块中，只要 `session.alive` 且非窗口销毁/作品切换，即便本轮因用户取消、空回复或校验失败退出，也**保留健康进程在 `warmPool` 中**，仅清理本轮 `edit-grant.json` 与 `edit-proposal.json`。
- **验收**：生成中途点击「停止」，本轮立即中止且子进程保持存活；紧接着发下一句追问，直接命中 `warm-reused` 无需冷启动。

### S5. 固定 `reviewMcp.cjs` 路径与增量接续（S–M）
- **触及位置**：`electron/harness/register.mjs`、`electron/harness/reviewMcp.cjs`
- **做法**：
  1. 将 `reviewMcp.cjs` 固定写入 `join(app.getPath('userData'), 'harness', 'reviewMcp.cjs')`（按内容 SHA-256 仅在版本变化时覆写），通过环境变量 `PINAX_REVIEW_STATE_DIR` 传入各会话专属状态目录（放 `book.json`、`edit-grant.json`、`edit-proposal.json`），不再每次 `mkdtemp` 写脚本。
  2. 放宽 `readNativeSession` 接续条件：持久化记录除 `messageId` 外，同时记录对话所属 `sessionId` 与 `checkpoint`；当 `checkpoint` 匹配但中途穿插了 API 回复（`previousMessageId !== saved.messageId`）时，若渲染端传来 `deltaConversation`（仅包含自 `saved.messageId` 之后的新增消息），仍可复用/恢复原 `nativeSessionId` 并在本轮提示前附上增量消息；仅在编辑/重答导致历史分叉或 `/compact` 更新了 `checkpoint` 时才开启新原生会话。
- **验收**：同对话先问 Antigravity，中间用 API 问一轮，再切回 Antigravity 追问——仍复用原 `nativeSessionId` 且只补充中间那一轮 API 问答，不重新冷启动。

---

## 3. 建议实施顺序与验证矩阵

- **推荐顺序**：`S1（解耦 identity）` → `S3（热池与短任务隔离）` → `S4（协议级取消）` → `S2（Codex thread/resume）` → `S5（固定 MCP 路径与增量接续）`。
- **验收用例（需落入隔离回归脚本 + `npm run verify:full`）**：
  1. **权限与模型热切换**：同对话「只读 → 审阅修改 → 换模型」，三轮 `sessionState === 'warm-reused'` 且 `nativeSessionId` 恒定；只读轮次改稿工具被拒。
  2. **Codex 跨进程恢复**：重启/清空热池后追问，确认走 `thread/resume` 且 `sessionState === 'resumed'`。
  3. **多对话与 `/compact` 隔离**：A/B 两对话切换 + `/compact` 互不驱逐；退出时无残留子进程。
  4. **取消保活**：中途点停止发 `session/cancel` / `turn/interrupt`，下一轮直接热复用。
  5. **中途穿插 API**：Antigravity → API → Antigravity，复用原会话并仅补发增量消息。

## 实施与验证入口

S1～S5 已接入桌面助手 IPC。每个成功的问答回合在请求记录中保存 `sessionState` 和 `nativeSessionId`。热池按窗口、作品对话、运行器和压缩检查点区分连接。ACP 的改稿授权在发出本轮提示前签发，回答结束后收回。Codex 线程绑定同时保存累计用量，用于恢复后的单轮统计。

- `node scripts/desktop-harness-session-smoke.mjs` 在 Linux/WSL 启动两个本地协议测试程序，经过实际 IPC 处理函数、ACP SDK 和 Codex JSON-RPC 适配器，验证模型和权限切换、取消、热池淘汰、恢复、增量历史、分叉及进程清理。
- `node scripts/desktop-assistant-context-smoke.mjs` 通过 MCP stdio 验证当前章、跨章读稿和每轮改稿授权。
- `npm run verify:full` 执行仓库组合检查。
