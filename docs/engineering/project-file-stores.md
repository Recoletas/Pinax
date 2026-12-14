# 本机项目的读写接口

桌面 IPC 和本机 HTTP 使用 `server/services/dataKernel/projectHost.mjs`。MCP、目录工具和知识检索通过 `projectAccess.mjs` 解析项目，在单次请求内调用同一宿主。契约来自 `@pinax/core`，文件与 SQLite 实现在 `server/services/dataKernel/`。

| 作者动作 | 查询 | 提交 |
| --- | --- | --- |
| 修改书名、作者意图或章序 | `project.health`、`narrative.read`、`manuscript.list` | `project.update`，只传 改动的文件及对应版本 |
| 编辑章节 | `manuscript.read` | `manuscript.create`、`manuscript.save`、`manuscript.delete` |
| 编辑设定 | `object.directory`、`object.get` | `object.upsert`、`object.patch`、`object.delete` |
| 查阅或导入资料 | `document.list`、`document.read` | 导入工具调用 `document.save`，资料阅读页只读 |
| 桌面助手改稿 | 读取本轮授权范围内的目标和版本 | 宿主按权限提交 `assistant.commit` |

## 作品资料保存

`ProjectInfoPanel.vue` 打开时经 `loadWritingBookDetails` 读取项目清单和创作方向。保存时，`kernelBookMetadata.js` 将书名、简介、语言写入清单，将作者意图、当前重点与文风写入创作方向。并行编辑的章节内容留在正文编辑事务中。

命令携带项目 ID。修改已有文件使用读取时的 `contentHash` 作为 `expectedHash`，首次创建使用命令约定的空版本。发生 `CONFLICT` 时，保留作者当前输入，重新读取后再决定修改。提交成功且 `indexUpdated: false` 表示正文已经落盘，需单独刷新索引。

## MCP 改稿

`pinax_chapter_read` 返回章节 ID 和原文哈希。`pinax_chapter_write` 以该哈希提交整章提案，存入运行库。再次调用读取工具时用 `includeProposals` 查看列表，或用 `proposalId` 读取一份提案。提案与编辑器恢复稿分开保存，原稿内容保持原样。

[目录布局](./pinax-project-spec.md) · [宿主与接口契约](../reference/data-kernel/api-and-lifecycle.md)
