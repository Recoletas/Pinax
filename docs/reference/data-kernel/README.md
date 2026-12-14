# Pinax Data Kernel Reference

**v0.2.0**

Pinax Data Kernel 是 Pinax 全项目唯一的后端数据架构规格。它覆盖小说原稿、世界观语义对象、叙事流（大纲/场景/伏笔/事实账本）、衍生工作台（地图/分镜）、二进制媒体、项目运行态审计以及跨书作者偏好。

2026-12-14 实施范围。桌面内核作品、本机 HTTP、项目 MCP 和知识检索共用 `server/services/dataKernel/`。Core 负责契约。内核作品的操作不会同时写入浏览器书架。独立浏览器工作区、地图、体验及桌面旧格式迁移仍有各自的数据路径。

## 1. 单向四层架构（唯一内核，双薄壳入口）

```text
Storage Plane        <project-root>/          （唯一创作真源：人类可读、可 Git 管理）
                     ├── manuscript/ · objects/ · narrative/ · documents/ · studio/ · assets/
                     └── .pinax/project.json
                     ~/.pinax/                （用户跨书全局真源：作者偏好、模型配置、项目注册表）
       │
       ▼
Contract Plane       @pinax/core              （纯函数、零 IO：解析、序列化、边界一次校验、Fail Closed）
       │
       ▼
Kernel Plane         Pinax Data Kernel        （唯一 Node/SQLite 实现，供 Electron 与 Express 共用）
                     ├── .pinax/index.db      （纯派生 SQLite + FTS5 trigram，删除可 100% 重建）
                     ├── .pinax/runtime.db    （项目运行态与审计：快照、审稿、改稿回执、AI 会话）
                     └── Query / Command API  （按需只读查询 + 乐观并发原子写命令）
       │
       ├──► Electron IPC 薄壳（桌面端直连）
       └──► Express HTTP 薄壳（Web/局域网模式复用同一内核，不再另写第二套存储）
       │
       ▼
Consumer Plane       写作编辑器 · 世界观多视图 · 地图/分镜 · 文字冒险 · 审稿引擎 · 桌面 MCP 助手
                     （browser localStorage 仅允许存 ≤ 8 项纯 UI 偏好，严禁存作品数据）
```

## 2. 规格章节

1. [Storage & Objects](storage-and-objects.md) — 完整数据归属总表（项目目录 / `.pinax/` / `~/.pinax/` / `localStorage`）、扁平 `objects/` 3 顶层本体（`entity | event | concept`）、正文四层知识分区与叙事流落盘。
2. [Index & Semantics](index-and-semantics.md) — `.pinax/index.db`（纯派生可删重建）与 `.pinax/runtime.db`（运行态审计）双库边界、`trigram` 中文全文检索、`mtime` 增量同步、单向关系与局部错误隔离。
3. [API & Cutover](api-and-lifecycle.md) — 统一 Query / Command 读写边界、乐观并发、存储接口现状与分阶段替换路径。
4. [Conformance](conformance.md) — 20 条可执行验收用例（C1～C20）。
5. [Open Questions](open-questions.md) — 后续演进中的未决问题登记表（v0.2 基础问题已全部定案）。

## 3. 演进红线

1. **规格先行**：修改任何存储结构、校验规则或读写语义前，先更新本规格与 Conformance，再改代码。
2. **Validate Once, Fail Closed**：非法输入在内核边界直接返回类型化错误，禁止静默填默认值或回退旧格式。
3. **单一真源、零双写**：严禁把作品数据再写一份进浏览器 `localStorage`，严禁在 Electron 与 Express 之间复制第二套存储逻辑。
