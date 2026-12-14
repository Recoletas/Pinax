---
name: project-bootstrap
description: Use when initializing, importing into, refactoring, or auditing a local Pinax project folder (.pinax/project.json), or when RAG (knowledge index) or SQLite catalog must be synced/corrected/rebuilt for such a project - provides the MCP-first project bootstrap workflow and the honest capability boundaries of the derived indexes
---

# project-bootstrap

适用本地 Data Kernel 项目和导入前的源目录。作者指定的原稿保持只读。使用隔离的目标目录验证导入。用户明确要求直接编辑工作区时，按其指定范围使用正式写入接口。

## 1. 定位

- 先确认目标绝对路径。已有工作区由 `.pinax/project.json` 与 `manuscript/order.json` 共同标识。书架用 `projectId` 和规范化路径标识项目。
- 有原稿但没有项目清单的目录作为导入源。不要在它上面调用初始化。已有清单损坏或布局不受支持时报告具体错误。
- 同一 ID 出现多份副本时使用明确的 `projectPath`。不要根据书名猜目录。公网和浏览器缓存书没有本机文件写入权限。

## 2. 只读盘点

```bash
node agent-skills/project-bootstrap/scripts/project-state.mjs "/absolute/project" --json
```

盘点复用当前项目契约和内存 SQLite 索引，报告章序、缺失文件、正式与非正式设定、断开的关系、规则、资料及知识缓存版本。磁盘数据库只列存在性与大小。需要数据库完整性结果时，在已获准打开的项目中执行 `project.integrity`。

## 3. 初始化与导入

1. `pinax_project_init` 创建空目标项目，或登记已有项目。未登记的项目也能用绝对路径读取。
2. 用 `pinax_project_import` 指定源目录 `sourcePath`，先看默认预览中的 `items`、`skipped`、`collapsed`。逐项确认文件类别和目标，尤其是同名、同章号和部分识别的目录。
3. 设定默认执行 `strict` 契约校验。在需要导入带 JSON 头的外部设定时，显式指定 `worldbookMode="wrap"` 并复核类别。包装后的对象状态为待确认。
4. 使用确认过的同一组选项和 `dryRun=false`。已存在且相同的目标可复用。只有任务明确要求替换时才用 `overwrite=true`。检查 `writeFailures`，对照 `written` 回读正文、规则和设定。
5. 编辑已有章节先读稳定 ID 与 `contentHash`。MCP 改稿写入提案，使用返回的 ID 查看。桌面端采纳和自动修改由各自授权的编辑流程处理。

## 4. 索引与核对

- 项目索引在打开时同步，`pinax_project_catalog` 提供查询和诊断。原稿、结构化文件和运行库各自独立。不要用目录同步替换运行库。
- 正式设定检索走 `object.search`。方法卡和资料检索用 `pinax_project_index` 核对版本，确需编译且有本地运行环境时执行 `sync`。
- 工具参数见 [MCP 工具表](references/mcp-tool-matrix.md)，索引来源见 [索引与运行库](references/rag-sqlite-boundaries.md)，协作约定见 [任务分工](references/hooks-and-subagents.md)。

## 5. 验收

对照目标路径、项目 ID、导入计数、关键文件内容或哈希、解析错误和跳过项。交付时说明实际写入范围和未核对项。按变更选用 `npm run smoke:mcp`、`npm run mcp:conformance`、`npm run data:conformance`。需要目录端到端验收时显式指定 `DAMENG_SOURCE` 与独立的 `PINAX_E2E_ROOT`，该脚本在后者保留验收项目与报告。
