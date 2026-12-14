# Conformance Examples

每条用例定义固定输入、观测动作与唯一预期结果。实现必须全部通过，严禁以静默回退绕过失败。

## 1. 语义对象契约（Fail Closed）

| # | 输入 | 观测动作 | 预期结果 |
|---|---|---|---|
| C1 | 合法 `objects/ether-engine.md`（`type: entity`，含 `aliases/domains/tags/relations` 与 4 个正文分区） | 解析后再序列化 | 字段与正文四分区无损往返；`canonical_facts`、`in_universe_notes`、`open_questions`、`author_notes` 精确分离 |
| C2 | 缺失 `status` 或 `id` 的对象文件 | 解析对象 | 返回 `INVALID_OBJECT_SCHEMA`，指明缺失字段，不自动补默认值 |
| C3 | `type: faction` 或 `type: rule`（不在 `entity \| event \| concept` 内） | 解析对象 | 返回 `INVALID_OBJECT_SCHEMA` |
| C4 | `domains: [unknown-domain]`（未在默认 7 领域且未在 `project.json` 自定义声明） | 校验对象 | 返回 `INVALID_OBJECT_SCHEMA`；在 `project.json` 声明该领域后校验通过 |
| C5 | `relations: [{ type: 'Bad-Type', target: 'ether' }]` | 解析对象 | 返回 `INVALID_OBJECT_SCHEMA` |
| C6 | `objects/a.md` 与 `objects/b.md` 声明相同 `id: ether` | 重建索引 | 两个文件均标记 `DUPLICATE_OBJECT_ID`，`objects` 表不随机覆盖保留其一 |

## 2. 身份、改名、路径解耦与图语义

| # | 输入 | 观测动作 | 预期结果 |
|---|---|---|---|
| C7 | `ether-engine` 声明 `powered_by -> ether`；随后修改 `ether` 的 `title` 与 `domains` | 查询两对象与物理路径 | 物理文件不因 `domains` 变化搬家；引用保持有效；`listDanglingRelations()` 为空 |
| C8 | 仅在 `ether-engine.md` 写单向边 `powered_by -> ether` | `object.get('ether', { graphDepth: 1 })` | `inbound` 自动派生 `{ sourceId: 'ether-engine', relationType: 'powered_by' }` |
| C9 | 正文含 `[[ether]]` 但 Frontmatter 无 `relations` | 查询 `object_relations` | `object_relations` 不包含该正文提及边（正文链接仅做跳转） |
| C10 | `a -> b` 且 `b -> a`（构成环） | `object.get('a', { graphDepth: 3 })` | 正常终止，返回去重后的节点与边，不死循环 |

## 3. 局部错误隔离、重建与外部修改同步

| # | 输入 | 观测动作 | 预期结果 |
|---|---|---|---|
| C11 | 项目含 2 个合法对象与 1 个损坏文件 `broken.md` | `index.rebuild()` 后查合法对象与 `project.health()` | 合法对象正常可查可改；`project.health()` 精确报告 `broken.md` 的 `parse_error`，不连坐整本书 |
| C12 | `ether-engine.md` 引用尚不存在的 `target: alchemy` | 保存并查 `listDanglingRelations()` | 保存成功；返回 `{ sourceId: 'ether-engine', targetId: 'alchemy' }` |
| C13 | 删除 `.pinax/index.db` 后执行 `index.rebuild()` | 对比重建前后所有索引表与检索结果 | 100% 等价恢复；且 `.pinax/runtime.db` 里的历史快照与 AI 会话完好无损 |
| C14 | 外部编辑器修改 `objects/ether.md` 后触发 `mtime` 预检 | 查询 `ether` | 仅重解析被改的 `ether.md`，未改文件零重读；新内容立刻可检索 |

## 4. 并发写安全、中文检索与边界隔离

| # | 输入 | 观测动作 | 预期结果 |
|---|---|---|---|
| C15 | 持旧 `expectedHash` 提交 `object.upsert` 或 `manuscript.save` | 执行写命令 | 返回 `CONFLICT`，磁盘文件不被覆盖 |
| C16 | 路径参数为 `../outside.md` 或指向根外的符号链接 | 任意读写 | 返回 `PATH_ESCAPE_DENIED` |
| C17 | `objects/book.md` 标题为“《铅青册子》”，别名 `['Lead-Blue Notebook']` | 分别用 `"铅青册"`（3 字中文子串）、`"铅青"`（2 字短词）、`"Lead-Blue"` 检索 | 三次查询均命中该对象（`trigram` + 短词 `LIKE`） |
| C18 | `narrative/ledger.json` 中某条伏笔引用 `objectId: 'ether'` | `object.get('ether')` | `narrative_refs` 返回该伏笔反向引用；`objects/` 目录不被伏笔条目污染 |
| C19 | `ether.md` 的 `status: provisional` 或内容位于 `## In-universe Interpretations` / `## Author Notes` | 审稿引擎拉取客观事实约束 | 不将其视为 `canon` 硬事实；`Author Notes` 单独标为禁止泄底 |
| C20 | 完成章节保存、对象创建、大纲修改与偏好保存后检查浏览器 `localStorage` | 枚举 `localStorage` 所有 key | 仅含纯 UI 偏好（≤ 8 项），不含任何章节正文、世界观对象、大纲或快照数据 |

## 5. 执行

运行 `npm run data:conformance`。脚本在临时目录创建独立项目与用户目录，使用本机 SQLite 和 Playwright Chromium。首次运行可用 `npx playwright install chromium` 准备浏览器。C15 同时核对两进程竞写以及写入原稿、章序文件中途退出后的回执恢复。C20 通过隔离浏览器和环回测试入口访问真实内核，应用页面的同项验收在 Stage 3 执行。

C20 从 Chromium 调用实际 Express 路由，再通过 Electron IPC 处理器读取和修改同一章，校验原稿字节、旧哈希冲突、项目访问边界、失败切换后当前项目仍可用，以及章序单文件损坏时可继续查询设定。IPC 用例使用测试窗口与目录选择器。

桌面普通写作 IPC 补测打开工程、章目、改名冲突、原稿创建与删除、草稿和快照的运行库持久化。

桌面助手扩展验收沿用 C13、C15、C19 与 C20。删除索引重开后核对会话、输入草稿、改稿回执和报告。两章一起修改时使第二章过期，验证第一章及回执均未写入。按别名查一跳节点，排除隐秘关系、争议关系、非正式端点及非事实段落。用隔离项目验证前文检索、核对报告过期标记、采纳与撤销不会写入作品缓存。

C7 校验局部修改设定后其余三个知识分区与单向关系仍保留。C15 校验作品资料、大纲和章序的跨文件版本冲突。C20 复查设定投影和项目资料读写没有新增作品缓存键。

C20 同时经桌面项目 IPC 在空目录建书并检查首章及稳定 ID，确认非空目录不被覆盖，旧修订号、过期哈希及错绑路径不能写入。检查备份排除索引和用户偏好，重新打开备份后可恢复会话、原稿与资产，目标在项目内或源含符号链接时不得发布。有未恢复命令时禁止备份。

桌面助手端到端回归使用 `npm run smoke:desktop-kernel-assistant`。运行器由脚本模拟，MCP 工具、内核、存储及渲染层的写入使用真实实现。

桌面补充验收在两个 ID 与内容相同的目录间切换，检查旧页面和旧草稿无法写入新目录。元数据用例区分未改动、字段不支持、内容损坏与并发冲突，核对磁盘内容、错误详情、发布次数及浏览器写入记录。旧面板不能覆盖新版清单，可以独立修改版本未变的创作方向。设定用例覆盖缺失或非法类型、旧版本提交及其他条目的并发修改。Windows 原生管道和 WSL 转发须分别验收并发请求、取消与通道释放。

C14 核对旧派生索引升级、字词数增量更新和未变章稿不重读。C13、C15 核对删除索引后候选与历史可恢复，跨窗口的过期版本写入被拒，历史冲突时当前候选不被替换。

C20 以多章导入再打开，核对清单、章序、换行与正文。无效章节不能产生半本书。工作台展示的两章字词数、备份入口和作者编辑分区另由隔离的 Windows 窗口核对。

C16 验证媒体 ID 不参与路径拼接，损坏或越界的媒体绑定、跨书目录写入被拒。媒体回归核对内容去重、旧版本冲突、删除最后一处引用、索引重建与重开后的读回。

C13、C15 和桌面回归同时检查章内资料的双版本校验、场景反向引用、重开后的定位、纯批注保存不改原文件、损坏隔离与删章。普通章稿读取和助手审稿均不返回批注。

跨书偏好回归以两个共享隔离用户目录的项目，检查候选确认前不进入全局文件、确认后跨书可读、撤回保留手写规则、过期编辑不得覆盖，以及项目重点与禁用词不跨书。

C20 的桌面补充回归检查多书切换时标签、最近位置和目录状态按项目隔离，存储键数量不随切换次数增加，旧工作区的导航选择不会被覆盖。

C20 还验证本机书架登记。新建、打开、重启后通过登记键恢复原路径，原稿和备份可以分别定位。同一目录换成其他项目时禁止误开。移除记录须校验登记表版本，不能删原稿。损坏的登记表单独报告并保留，手动打开项目不受影响。

原稿末尾没有换行、带单个换行和带多个空行三种情况，核对改写末段后文件的结尾以及另起空段的结果。共享编辑器契约在正文节点变更时保留原有分隔符。助手改稿与撤销按新文本再次解析，沿用未变节点的身份。

桌面路径对记忆提取任务、生成恢复稿、片段历史分别写入与重开，核对任务去重、项目归属、旧版本冲突及删除。将延迟任务入队后再检查存储，作品片段不得写入 UI 偏好。
