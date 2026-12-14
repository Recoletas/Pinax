# 作品目录与身份

桌面工作区、本机 MCP 和知识检索通过同一份项目清单识别作品。打开目录时，`server/services/dataKernel/projectHost.mjs` 校验项目清单与章序。`projectId` 标识作品，`chapterId` 标识章节，改名与排序沿用原 ID。

## 文件归属

| 相对路径 | 用途 |
| --- | --- |
| `.pinax/project.json` | `schemaVersion: 1`、`projectId`、`name` 及作品元数据 |
| `manuscript/order.json` | `volumes` 和按阅读顺序排列的 `chapters`。每章登记 `chapterId`、`title`、`relativePath`，分卷时还包含 `volumeId` |
| `manuscript/` | 按章序绑定的正文原文件。题名取自章序，正文按绑定路径读取 |
| `objects/` | 世界对象以 Markdown 保存，顶层类型为 `entity`、`event`、`concept` |
| `narrative/` | 创作方向、大纲、场景、账本及按章节保存的批注等信息 |
| `documents/` | 作品资料。其中 `rules/` 下的 Markdown 供允许读取作者规则的任务使用 |
| `.pinax/index.db` | 可重建的文件元数据、检索、关系和引用索引 |
| `.pinax/runtime.db` | 快照、恢复稿、改稿提案、审阅记录、会话及操作回执。备份时必须保留 |

## 打开与定位

1. 在桌面书架选择作品目录，或向本机 MCP 传入 `projectPath`。空作品的章序可使用 `{"volumes":[],"chapters":[]}`。
2. `pinax_project_list` 汇总 `PINAX_KERNEL_PROJECT_ROOT` 和本机书架的内核项目。书架保存在 `PINAX_APP_DATA` 指向的目录，默认文件为 `~/.pinax/projects.json`。
3. 已登记的作品可按 `projectId` 访问。同 ID 有多份副本时，使用目录指定目标。若请求同时传入路径与 ID，两者必须一致。

带有旧项目标识、镜像事务标记或 `.pinax/project.sqlite` 的目录不满足内核布局。内核宿主返回 `PROJECT_LAYOUT_UNSUPPORTED`，打开操作不会转换这些文件。

[读写与版本](./project-file-stores.md) · [检索索引](./project-catalog.md) · [数据契约](../reference/data-kernel/storage-and-objects.md)
