# 索引与运行库

| 数据 | 归属 | 核对办法 |
|---|---|---|
| 项目清单与章序 | `.pinax/project.json`、`manuscript/order.json` | 按 projectId 和 chapterId 定位，再核对相对路径 |
| 正文、设定、叙事、参考资料 | `manuscript/`、`objects/`、`narrative/`、`documents/` | 写入携带读取版本。发生冲突后重新读取，保留用户的并发修改 |
| 文字与关系索引 | `.pinax/index.db` | 打开项目同步文件变化，查询 parseErrors 和 danglingRelations。损坏文件按路径单独报告 |
| 会话、草稿、改稿提案、核对报告、快照与写入回执 | `.pinax/runtime.db` | 用 `project.integrity` 检查完整性与待恢复写入。随作品备份 |
| 知识卡 | `PINAX_KNOWLEDGE_CACHE_ROOT` 下按项目和编译版本隔离 | 比较输入 revision 和 coverage.indexRevision，读取资料卡带回检索时的版本 |

## 资料来源

`server/services/knowledgeProjectIndex.js` 的 `knowledgeInputs` 同时用于编译与盘点。输入包含正式设定的公开字段、文本资料和归档分块。作者私注、规划账本、构思、日志与大纲不作为公开事实。章节原文使用章节读取工具。

设定检索直接使用项目内核，能按别名和分类命中并展开已确认的一跳关系。需要资料卡时检查 `pinax_project_index` 的 verdict。runtime-missing 表示本机缺少知识运行环境，inputs-rejected 的具体原因在 inputs.error 中。stale 和 never-indexed 可在本机完成编译后用 fresh 与实际命中复核。

## 命令

```bash
node agent-skills/project-bootstrap/scripts/project-state.mjs "/absolute/project"
node scripts/project-catalog.mjs status "/absolute/project"
node scripts/project-catalog.mjs search "/absolute/project" "检索词"
```

首条在内存盘点。后两条经项目宿主打开工作区，会同步派生库、执行正常的运行库打开流程。仅做无写入审计时使用首条。
