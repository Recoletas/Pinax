# 本地项目 MCP 工具表

清单由 `server/mcp/createMcpServer.js` 注册，参数以 `tools/list` 的 JSON Schema 为准。本表的项目参数指绝对路径 `projectPath` 或已登记的 `projectId`。同时提供时两者必须匹配。

| 任务 | 工具 | 输入与回读 |
|---|---|---|
| 定位项目 | `pinax_project_list`、`pinax_project_open`、`pinax_project_context` | 列书架、核对目录和 ID、读取章节与公开设定摘要 |
| 初始化 | `pinax_project_init` | `projectPath`，新项目还需 `name`。核对 `project` 和 `created` |
| 批量导入 | `pinax_project_import` | `sourcePath` 必填。默认预览。逐项查看未识别、合并和写入失败记录 |
| 导入单章 | `pinax_chapter_import` | 指定内容和源章号。写入文件及章序后核对 `chapterId` |
| 原稿定位 | `pinax_chapter_list`、`pinax_chapter_read` | 列表的 offset 按章，正文的 offset 按字符。保存版本号与返回的下一页位置 |
| 改稿 | `pinax_chapter_write` | 传回 `contentHash`、选章参数和完整新正文。用 `pinax_chapter_read` 加 `includeProposals` 列提案，加 `proposalId` 读取提案 |
| 核对 | `pinax_chapter_review_submit` | 用目标章节的 `contentHash` 和有原文证据的 `findings` 提交报告 |
| 大纲 | `pinax_outline_read` | 回读 `narrative/outline.json` 的节点与边 |
| 设定 | `pinax_worldbook_list`、`pinax_worldbook_read`、`pinax_worldbook_write` | 稳定对象 ID，类型为 entity、event 或 concept。写入正式内容时明确名称、类型和内容 |
| 规则 | `pinax_rule_write` | 按名称写入 `documents/rules/`，在项目上下文核对 |
| 项目检索 | `pinax_project_catalog` | status、sync、search、list、read。用 kind 区分 chapter 与 worldbook-entry |
| 资料索引 | `pinax_project_index`、`pinax_knowledge_search` | status 核对缓存，sync 编译。按用途选择 worldbook_search、kb_search、kb_read |
| 助手 | `pinax_agent_ask`、`pinax_expert_list`、`pinax_expert_invoke` | 查询专家与能力，按任务范围读取上下文。真实问答和专家调用可能消耗模型额度 |

桌面审稿进程的受限 MCP 使用独立工具契约，入口为 `electron/harness/reviewMcp.cjs`。
