# Index & Semantics

## 1. 双库职责分离（`.pinax/index.db` vs `.pinax/runtime.db`）

项目 `.pinax/` 下严格拆为两张 SQLite 库（均启用 WAL、`foreign_keys = ON`、`busy_timeout = 5000`）：

| 数据库 | 性质 | 删除后果 | 存放内容 |
|---|---|---|---|
| **`.pinax/index.db`** | **100% 纯派生索引** | **零数据损失**，调用 `rebuildIndex()` 从磁盘真源确定性重建 | 文件哈希与解析状态、`objects`、别名、领域、标签、关系边、`objects_fts`（`trigram`）、叙事引用索引 |
| **`.pinax/runtime.db`** | **项目运行态与审计库** | 丢失历史快照与会话记录（不影响创作真源） | 章节保护快照、审稿运行记录、改稿回执与撤销日志、本项目 AI 会话、待审记忆候选 |

`index.db` 的 `user_version` 为 3。打开版本 1 或 2 的索引时，在单个事务内重建 `narrative_refs` 的来源类型约束并复制现有引用，加入 `chapter-card`。该迁移只触及派生索引。

核心不变量：
1. **文件先于索引**：写命令先完成磁盘原子提交，再同步更新 `index.db`；若索引更新中断，下次查询前的漂移检测自动补齐。
2. **禁止反向依赖**：磁盘真源文件永远不依赖 `index.db` 或 `runtime.db` 才能被人类或外部工具完整阅读。

---

## 2. 纯派生索引 Schema（`.pinax/index.db`）

```sql
CREATE TABLE schema_migrations (
  version INTEGER PRIMARY KEY,
  applied_at TEXT NOT NULL
);

CREATE TABLE project_files (
  relative_path TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('manuscript', 'object', 'narrative', 'document', 'studio')),
  mtime_ms INTEGER NOT NULL,
  byte_length INTEGER NOT NULL,
  content_hash TEXT NOT NULL,
  parse_error TEXT,                     -- 非空表示该单文件损坏，不连坐其他文件
  word_count INTEGER                    -- 章节字词数，按编辑器相同算法派生
);

CREATE TABLE objects (
  id TEXT PRIMARY KEY,
  relative_path TEXT NOT NULL UNIQUE REFERENCES project_files(relative_path) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('entity', 'event', 'concept')),
  title TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('canon', 'provisional', 'deprecated')),
  canonical_facts TEXT NOT NULL DEFAULT '',
  in_universe_notes TEXT NOT NULL DEFAULT '',
  open_questions TEXT NOT NULL DEFAULT '',
  author_notes TEXT NOT NULL DEFAULT '',
  raw_body TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);

CREATE TABLE object_aliases (
  object_id TEXT NOT NULL REFERENCES objects(id) ON DELETE CASCADE,
  alias TEXT NOT NULL,
  PRIMARY KEY (object_id, alias)
);

CREATE TABLE object_domains (
  object_id TEXT NOT NULL REFERENCES objects(id) ON DELETE CASCADE,
  domain TEXT NOT NULL,
  PRIMARY KEY (object_id, domain)
);

CREATE TABLE object_tags (
  object_id TEXT NOT NULL REFERENCES objects(id) ON DELETE CASCADE,
  tag TEXT NOT NULL,
  PRIMARY KEY (object_id, tag)
);

CREATE TABLE object_relations (
  source_id TEXT NOT NULL REFERENCES objects(id) ON DELETE CASCADE,
  relation_type TEXT NOT NULL,
  target_id TEXT NOT NULL,              -- 刻意不设外键：允许先引后建，由健康检查暴露悬空边
  period TEXT NOT NULL DEFAULT '',
  stance TEXT NOT NULL DEFAULT '',
  covert INTEGER NOT NULL DEFAULT 0,
  confidence TEXT NOT NULL DEFAULT 'established'
);

CREATE INDEX idx_object_relations_source ON object_relations(source_id);
CREATE INDEX idx_object_relations_target ON object_relations(target_id);

-- SQLite 内置 trigram 分词器（零外部依赖），原生支持中文子串检索；
-- 1~2 字符短查询由查询层自动回落至 title/aliases/raw_body LIKE。
CREATE VIRTUAL TABLE objects_fts USING fts5(
  object_id UNINDEXED,
  title,
  aliases,
  raw_body,
  tokenize = 'trigram'
);

-- 叙事流到对象/章节的派生引用表（大纲、伏笔、事实、地图地点引用了哪些对象）
CREATE TABLE narrative_refs (
  source_kind TEXT NOT NULL CHECK (source_kind IN ('outline', 'scene', 'foreshadow', 'chapter-card', 'fact', 'map')),
  source_id TEXT NOT NULL,
  target_kind TEXT NOT NULL CHECK (target_kind IN ('object', 'chapter')),
  target_id TEXT NOT NULL,
  PRIMARY KEY (source_kind, source_id, target_kind, target_id)
);
```

---

## 3. 外部编辑同步语义（`mtime` 增量漂移检测）

不挂常驻 `fs.watch`（避免 Windows / WSL 跨文件系统丢事件与风暴）。
同步触发点固定为两处：
1. **窗口重新聚焦（window focus）**；
2. **显式读/搜查询前的轻量预检**（受短节流窗口保护，例如 `500ms` 内不重复扫描目录）。

预检流程：
- 遍历 `objects/`、`manuscript/`、`narrative/`、`documents/` 的 `stat.mtimeMs` 与 `stat.size`；
- 仅对新增、删除或 `mtimeMs/size` 变化的文件重算哈希并增量更新 `index.db`；
- 未变化文件零读取、零重解析。

---

## 4. 局部错误隔离与图语义

1. **单文件损坏不连坐**：`objects/broken.md` 校验失败时，仅在该行的 `project_files.parse_error` 记录精确错误码与原因，不写入 `objects` 表；其余所有正常对象照常可查可改。健康检查接口必须显式暴露所有 `parse_error IS NOT NULL` 的文件。
2. **重复 `id` 双边拒绝**：若两个文件声明相同 `id`，二者均标 `DUPLICATE_OBJECT_ID`，绝不“后扫覆盖先扫”。
3. **单向边真源 + 反向派生**：查询对象 `X` 时，自动返回 `outbound`（`source_id = X`）与 `inbound`（`target_id = X`），以及 `narrative_refs` 中的“被哪些大纲/伏笔/地图引用”。
4. **环安全**：关系图允许任意环；N 跳展开必须维护 `visited` 集合且限制 `maxDepth <= 3`。
5. **悬空边可观测**：`listDanglingRelations()` 返回所有 `target_id NOT IN (SELECT id FROM objects)` 的边。

---

## 5. 消费者边界（Consumers）

- **编辑器与世界观 UI**：按需调用 Query 接口渲染多视图（按 `domain` / `type` / `status` / `tag` / 关系图谱 / 健康诊断），写操作统一走带 `expectedHash` 的 Command。
- **桌面端 / MCP AI 助手**：检索统一走 `objects_fts`（`trigram`）+ `aliases` + 1 跳双向图展开；同时注入 `~/.pinax/author/preferences.md`（全局作者偏好）与 `narrative/direction.json`（本书意图/最近重点/文风）。
- **审稿与一致性引擎**：硬事实红线**只取 `status = 'canon'` 的 `canonical_facts`**；`provisional` 仅作温和提醒，`deprecated` 排除，`in_universe_notes` 与 `author_notes` 严格隔离不混用。

### 5.1 助手运行态

`assistant_sessions` 保存各类会话记录，`assistant_edit_receipts` 保存已提交的改稿决定。两者的并发版本为载荷 JSON 字节的 SHA-256。`assistant_edit_intents` 仅在有待发布的命令时存放对应回执，命令和回执同事务转为已提交，拒绝时同时清除待发布回执。新建、删除与改名共用一份章序变更。保护快照按被改动的章节逐个保存。

### 章节统计与记忆历史

索引版本 2 增加 `project_files.word_count`。从版本 1 升级时仅重新读取未统计的章稿。书架按章节读取索引中的字词数和修改时间，无需载入全书正文。未载入和空章节通过内容哈希与派生统计区分。

本书记忆候选通过 `runtime.readMemory` 与 `runtime.saveMemory` 读写。候选集按版本核对，当前记录、修订历史在同一个 SQLite 事务提交。修订 ID 不可覆盖，撤回导入只删除该批导入的记录。历史记录只供作者追溯，检索助手只可使用已确认且在作用域内的候选。作者偏好单独使用 `author/preferences.md`。

章内片段的连续编辑会话、结构化记忆提取队列和生成中断的恢复稿由 `runtime.readSession` / `runtime.saveSession` 按项目分开保存。会话标识依次使用 `block-history`、`extraction-jobs` 与 `generated-<文档标识摘要>`，不与聊天和面板草稿共用记录。写入携带本次读取的摘要。提取任务只接收本书的来源，提取结果缓存仅留在当前页面内存中，切书即失效。
