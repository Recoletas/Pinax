# 项目目录与检索

目录和助手共用 `.pinax/index.db`。索引由 `server/services/dataKernel/index.mjs` 维护，表结构见 `indexSchema.mjs`。打开作品时按相对路径、修改时间与文件大小同步。单个文件的解析错误记录在 `parseErrors`，目标缺失的关系列入 `danglingRelations`。重建派生索引时保留 `.pinax/runtime.db`。

## 查询选择

| 任务 | 入口 | 范围 |
| --- | --- | --- |
| 查找正式设定 | `object.query`，指定 `canonSearch: true` | 标题、别名和正式事实 |
| 从关键词找关联设定 | `object.search` | 精确名称、别名、文本命中和一跳公开关系 |
| 查找正文原句 | `manuscript.search` | 按章序读原稿，返回匹配行、原文片段与无法读取的章节 |
| 查阅本机资料 | `pinax_project_index`、`pinax_knowledge_search` | 设定查询使用内核。资料检索另用 Storyflow 知识运行器编译正式设定投影及允许的项目文档 |

`objects_fts` 使用 SQLite FTS5 的 trigram 分词器。查询串至少三个字符时使用带引号的字面匹配。一至两个字符时在同一表中使用转义的 `LIKE`。正式设定检索还会按公开字段复核命中，避免仅凭作者备注召回条目。

## 查看目录

本机 MCP 工具 `pinax_project_catalog` 支持 `status`、`sync`、`list`、`read` 和 `search`。打开作品已经触发同步，前两项都返回本次诊断。列出和读取需指定 `kind`，可选 `chapter` 或 `worldbook-entry`。搜索默认查设定，指定 `chapter` 时查全书正文。

命令行可对已存在的作品目录运行以下操作。路径使用绝对路径。

```sh
node scripts/project-catalog.mjs status /path/to/project
node scripts/project-catalog.mjs sync /path/to/project
node scripts/project-catalog.mjs search /path/to/project 雾港
```

[项目布局](./pinax-project-spec.md) · [索引与语义](../reference/data-kernel/index-and-semantics.md)
