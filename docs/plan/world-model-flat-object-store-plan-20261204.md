# Pinax 小说世界模型存储重构计划：Flat Semantic Object Store + Derived Index（2026-12-04）

> 决策原则：**不做旧格式迁移、不保留兼容层、直接替换**。
> 架构目标：彻底解耦 **Storage Plane（物理存储）**、**Semantic Plane（语义对象与关系）** 与 **Presentation Plane（多视图与检索）**，用扁平 Markdown 对象存储 + 纯派生 SQLite/FTS5 索引取代现有分裂的目录树与历史兼容代码。

---

## 1. 直接切掉的历史包袱（不做兼容）

以下旧结构在本计划中**直接删除**，不保留双轨读取、不写 fallback 转换器：

1. **删除按 `type` 硬分目录的两套物理树**：
   - 删除 `世界书/{设定,人物,势力,地理,编年,资料}/` 6 目录映射（[worldbookFileContract.js](../../../pinax-core/src/domain/worldbookFileContract.js) 的 `TYPE_TO_CAT`、`CAT_ORDER`）。
   - 删除桌面端 [projectManifest.mjs](../../electron/projects/projectManifest.mjs) 的 `reference/{characters,places,events,research}/` 4 目录分类。
2. **删除历史字段与兼容转义层**：
   - 删除 `LEGACY_RELATION_BUCKETS`（旧对象分组 `{locations, characters, events, placeIds, characterIds}`）、`keysSecondary`、`cat`、`storyflow-kit` 双层 `links/relations` 兼容拆合逻辑。
   - 删除静态派生的 `graph.json` 与 `index.json` 指针账本文件，统一由 SQLite 派生库即时查询。
3. **反防御性编程硬约束**：
   - **Validate Once & Fail Closed**：对象 Frontmatter 与关系 schema 只在 `pinax-core` 契约边界校验一次；缺失必填字段（`id / type / title / status`）、非法枚举、重复 `id` 直接报明确结构化错误，严禁静默填默认值或猜测回退。
   - **派生库绝不充当真源**：`.pinax/index.db` 删除后必须能从 `objects/*.md` 与 `documents/*` 100% 确定性重建；禁止只写数据库不写 Markdown。
   - **单向边真源**：关系只在源对象写一次，禁止在目标对象同步镜像写入反向边，彻底消除双向同步漂移。

---

## 2. 目标存储结构（Storage Plane）

目录树只承担物理资源归类，**不再承载任何世界观语义分类**：

```text
<project>/
├── manuscript/              # 章节原稿（.txt / .md）
├── objects/                 # 扁平语义对象（所有设定、概念、人物、势力、地点、事件、物品、规则）
│   ├── ether.md
│   ├── ether-engine.md
│   ├── steam-revolution.md
│   └── ...
├── documents/               # 长篇非原子参考文档（研究资料、世界内文献、长篇设定总纲）
├── assets/                  # 图片 / 音频 / 视频等二进制资源
└── .pinax/
    ├── project.json         # 项目清单（schemaVersion 升级）
    ├── index.db             # 纯派生 SQLite（含 FTS5 与关系边表，随时可删可重建）
    └── backups/             # 快照备份
```

### 文件命名与身份规则
- **对象身份**：唯一由 Frontmatter 里的稳定 `id` 决定（例如 `ether-engine` 或 `obj-7f3a9c`），所有 `relations[].target` 与正文引用一律绑定 `id`，**改标题、改类型、改领域永不碎链**。
- **文件名**：`objects/<readable-name>.md`（保留人类可读性，重名时追加 `id` 短后缀）。路径仅用于物理读写，绝不作为语义属性解析。
- **独立成文件原则**：有独立身份、需要被多处引用或独立演化的实体/概念才作为 `objects/*.md`；别称进 `aliases`，跨领域归属进 `domains`，自由检索词进 `tags`——**不按 keyword 建文件**。

---

## 3. 语义对象契约（Semantic Plane — `pinax-core` 单一真源）

在 `pinax-core/src/domain/worldObjectContract.js`（直接替换 `worldbookFileContract.js`）定义唯一契约：

```yaml
---
id: ether-engine
type: concept          # 受控集合：character | location | organization | faction | event | concept | artifact | rule | species
title: 以太引擎
status: canon          # canon | provisional | deprecated
aliases:
  - Ether Engine
  - Aether Motor
domains:               # 受控领域表：foundations | geography | history | civilization | culture | technology | economy | politics | narrative
  - technology
  - economy
tags:
  - industrial
  - energy
relations:             # 有向、有类型单向边（反向关系由 Indexer 自动派生）
  - type: powered_by
    target: ether
  - type: enabled
    target: steam-revolution
    period: 蒸汽革命初期
  - type: used_by
    target: empire
    stance: institutional
    covert: false
    confidence: established
updatedAt: 2026-12-04T09:15:00.000Z
---
```

### 正文知识分层（解决世界内认知与客观事实冲突）
正文采用标准二级标题分区（按需填写，不强制每篇写满，Parser 按二级标题切分供索引和 AI 精确消费）：

```markdown
# 以太引擎

## Canonical Facts
客观成立的世界事实（审稿一致性的硬依据）。

## In-universe Interpretations
世界内不同势力、学派或民间的解释与误读（不可当作客观定律）。

## Open Questions
尚未敲定、留待后续展开的空白。

## Author Notes
作者层面的设计意图与未揭示真相（AI 续写/角色视角严禁提前剧透）。
```

---

## 4. 派生索引层（Derived Index Plane — SQLite + FTS5）

在 [electron/projects/projectDatabase.mjs](../../electron/projects/projectDatabase.mjs) 中直接扩展纯派生表（服务端与桌面端共用同一份 schema 与索引器）：

```sql
CREATE TABLE objects (
  id TEXT PRIMARY KEY,
  relative_path TEXT NOT NULL UNIQUE,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL,
  content_hash TEXT NOT NULL,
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
  target_id TEXT NOT NULL,
  period TEXT NOT NULL DEFAULT '',
  stance TEXT NOT NULL DEFAULT '',
  covert INTEGER NOT NULL DEFAULT 0,
  confidence TEXT NOT NULL DEFAULT 'established'
);

CREATE INDEX idx_object_relations_source ON object_relations(source_id);
CREATE INDEX idx_object_relations_target ON object_relations(target_id);

CREATE VIRTUAL TABLE objects_fts USING fts5(
  object_id UNINDEXED,
  title,
  aliases,
  raw_body,
  tokenize = 'unicode61'
);
```

### 索引器职责
- **全量重建 `rebuildObjectIndex(root, db)`**：扫描 `objects/*.md`，用 `worldObjectContract` 校验并入库；遇到重复 `id` 或非法 Frontmatter 立即报错并返回精确文件路径。
- **增量同步 `syncObjectFile(root, db, relativePath)`**：单文件保存/删除时只更新对应对象行、标签/领域/关系表和 FTS5 行。
- **图谱与健康检查查询**：
  - 双向视图：`outbound`（`WHERE source_id = ?`）+ `inbound`（`WHERE target_id = ?`）即时合并；
  - 悬空引用检测：`SELECT source_id, relation_type, target_id FROM object_relations WHERE target_id NOT IN (SELECT id FROM objects)`，直接作为世界观健康告警展示。

---

## 5. 分期直接实施路线

### P0：`pinax-core` 新对象契约 + 物理目录切扁平
- 用 `worldObjectContract.js` 直接替换旧 `worldbookFileContract.js`（移除 `TYPE_TO_CAT`、`LEGACY_RELATION_BUCKETS`、kit 兼容层），实现严格的 Frontmatter 序列化/解析与正文 4 分区切分。
- 修改 [electron/projects/projectManifest.mjs](../../electron/projects/projectManifest.mjs)：目录列表直接改为 `['manuscript', 'objects', 'documents', 'assets/images', 'assets/audio', 'assets/video', 'assets/documents', '.pinax/backups', '.pinax/tmp']`。
- 更新 [electron/projects/projectService.mjs](../../electron/projects/projectService.mjs) 与 [server/services/localMirrorService.js](../../server/services/localMirrorService.js)：世界书对象读写统一落到 `objects/*.md`，移除 `世界书/` 子目录搬迁逻辑与 `graph.json`/`index.json` 写出。

### P1：SQLite + FTS5 派生索引器落地
- 在 [electron/projects/projectDatabase.mjs](../../electron/projects/projectDatabase.mjs) 与 [server/services/projectCatalogDb.js](../../server/services/projectCatalogDb.js) 落库上述 6 张派生表，复用同一套 `worldObjectIndexer.mjs` 模块。
- 提供统一查询接口：`queryObjects({ query, type, domain, tag, status })`、`getObjectWithGraph(id, { depth })`、`listDanglingRelations()`、`rebuildObjectIndex()`。
- `worldbookFileRepository.js` 与 `worldStore` 直接对接对象索引与文件读写，不再维护手写的内存多桶过滤映射。

### P2：呈现层多视图（Presentation Plane）与分层编辑器
- 世界观工作台不再按写死的文件夹树展示，改为基于派生索引的**可切换视图**：
  - 按 `domain` 分组视图（Foundations / Geography / History / Technology / Politics…）
  - 按 `type` 分组视图（人物 / 地点 / 势力 / 概念 / 事件 / 规则）
  - 按 `status` 过滤（`canon` / `provisional` / `deprecated`）与悬空引用检视
  - 关系图谱视图（由 `object_relations` 直接驱动，点击节点同时显示出边与自动派生的入边）
- 对象编辑器原生展示 `Canonical Facts / In-universe Interpretations / Open Questions / Author Notes` 分区及类型化关系选择器。

### P3：AI 助手与审稿引擎直连对象模型
- 升级 [electron/harness/reviewMcp.cjs](../../electron/harness/reviewMcp.cjs) 的 `find_settings`（及新增 `get_object_graph`）：
  - 直接查 `objects_fts` + `object_aliases` + 1 跳 `object_relations`（双向邻居），不再做全量字符串 `indexOf` 扫描。
  - 返回结果显式标注 `status` 与分层区块（`Canonical Facts` vs `In-universe Interpretations` vs `Author Notes`）。
- 审稿与续写提示词明确约束：
  - 仅 `status: canon` 的 `Canonical Facts` 作为一致性硬红线；
  - `In-universe Interpretations` 只代表特定群体认知，不得当作客观物理规则；
  - `Author Notes` 仅用于理解伏笔和方向，严禁在角色对白或正文里直接泄底。

---

## 6. 验收标准与测试策略

严格遵守测试预算（**总计 `<= 30` 个测试文件 / `<= 290` 个测试用例**），删除过时的旧 `TYPE_TO_CAT` / `LEGACY_RELATION_BUCKETS` 兼容测试，在同一测试文件内替换为新契约测试：

1. **契约与校验（`pinax-core`）**：
   - `objects/*.md` 序列化/反序列化往返无损，4 个正文知识分区切分准确；
   - 缺失 `id/type/title/status`、非法 `status`/`domain`、重复 `id` 全部 `fail closed` 显式报错。
2. **派生索引与重建（`electron` / `server`）**：
   - 删除 `.pinax/index.db` 后执行 `rebuildObjectIndex()`，能 100% 恢复 `objects / aliases / domains / tags / relations / objects_fts`；
   - 单向写入 `A --powered_by--> B` 后，查 `B` 自动返回入边 `powered_by <- A`；
   - 指向不存在 `target` 的关系能被 `listDanglingRelations()` 精确检出。
3. **AI 检索与分层隔离**：
   - 通过别名（`aliases`）或全文词检索能命中对象并返回 1 跳关联邻居；
   - 修改对象 `title` 或 `domains` 后，物理文件不因领域变动而搬家，其他对象通过 `id` 的关系引用保持 100% 有效。
