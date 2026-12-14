# API & Cutover

## 1. 统一读写边界（Query / Command）

目标是让写作、设定、地图、体验页与助手共用同一组 Query / Command 接口。新格式作品的桌面写作、设定、书架与助手已接入。地图、体验页和旧格式项目仍有独立存储调用。

### 1.1 只读查询（Queries — 按需观测）

| Query | 作用 |
|---|---|
| `project.open(root)` / `project.health()` | 打开项目、执行增量漂移同步、返回 `parseErrors` 与 `danglingRelations` 诊断 |
| `manuscript.list()` / `manuscript.read(chapterId)` | 读取章目排序与单章正文（附 `contentHash` 与原稿布局元信息） |
| `document.list` / `document.read` | 读取项目文档目录和按 ID 选择的文档 |
| `object.search` | 按名称、别名、正式事实检索，并按范围扩展一跳公开关系 |
| `object.query({ q, type, domain, tag, status, limit })` | 走 `objects_fts`（`trigram` / 短词 `LIKE`）与结构化过滤 |
| `object.get(id, { graphDepth })` | 返回单对象四层正文 + 派生 `outbound / inbound` 关系 + `narrative_refs` 反链 |
| `narrative.read(kind)` | 按需读取 `direction` / `outline` / `scenes` / `ledger` |
| `assistant.findSettings` | 按正式名称、别名和事实检索本书设定 |
| `assistant.continuity` | `facts` 读取截至指定章节的已确认事实，`knowledge` 读取指定人物见闻，`impact` 查改动涉及的记录和关联章节 |
| `assistant.checkTime` | 用出发、截止和可选耗时原句计算可用时间及余量 |
| `author.readPreferences()` | 读取 `~/.pinax/author/preferences.md`（跨书作者偏好与全局禁用词） |
| `runtime.listSnapshots(chapterId)` / `runtime.listReviews(chapterId)` | 读取 `.pinax/runtime.db` 中的审计与保护点 |

### 1.2 原子写命令（Commands — 乐观并发 + 事务回执）

| Command | 并发守卫与行为 |
|---|---|
| `manuscript.save({ chapterId, text, expectedHash })` | 校验哈希 → 原子落盘 → 写保护快照到 `runtime.db` → 增量更新 `index.db` |
| `manuscript.create({ title, text, afterChapterId? })` | 创建新章文件（自动沿用本书 `indentedTxt` 格式）→ 原子更新 `order.json` |
| `document.save({ id, text, expectedHash })` | 保存 `documents/` 下的 TXT、Markdown 或 JSON，首次写入用空版本 |
| `object.upsert({ object, expectedHash? })` | `pinax-core` 边界一次校验（Fail Closed）→ 原子写 `objects/*.md` → 同步 `index.db` |
| `object.delete({ id, expectedHash })` | 删除对象文件 → 清理 `index.db`（引用它的边自动转入悬空诊断列表，不静默篡改他人文件） |
| `narrative.save({ kind, data, expectedHash })` | 校验并原子更新 `narrative/*.json` → 同步 `narrative_refs` |
| `index.rebuild()` | 删除并 100% 重建 `.pinax/index.db` |

### 1.3 双薄壳转发（零重复逻辑）
- **Electron 桌面端**：`electron/ipc/registerProjectHandlers.mjs` 直接把 IPC 通道转发到共享 Data Kernel 实例。
- **Express 后端**：`server/routes/kernel.js` 直接把 HTTP 请求转发到本机服务进程内的 Data Kernel 宿主。

### 1.4 桌面项目的绑定与提交

桌面窗口启动时未绑定作品。主进程返回项目标识、目录和存储类型后，窗口按该描述绑定作品、设定和助手仓储。`data-kernel` 使用内核，`desktop` 用于已有的 SQLite 项目。缺失存储类型时拒绝打开。关闭或换书后旧绑定失效，即使两份项目的 ID 和文件哈希相同也不能跨目录合并。未绑定时可打开书架，作品写入返回 `PROJECT_CLOSED`，旧实例写入返回 `PROJECT_CHANGED`。读取失败显示原始错误，禁止改用浏览器数据。

设定创建须给出名称、正文和明确类型。分类通过 Core 的 `WORLD_ENTRY_TYPES` 映射到 `entity | event | concept`。编辑和删除携带原始对象的 `expectedHash`，由内核判定冲突。改动其他条目不影响本次提交。

从助手打开项目资料时，`project.health` 和 `narrative.read` 读取清单与创作方向。表单只提交修改过的字段。书名与简介使用打开面板时的清单哈希，作者意图、当前重点和文风使用该次读取的方向文件哈希。关闭后再打开可查看外部修改，编辑区的章节保持原样。无改动返回 `changed: false`，不发布新修订号。不支持的字段返回 `UNSUPPORTED_BOOK_CHANGE` 及字段名。内核失败保留错误码、消息和详情。已提交的结果保留 `indexUpdated`。

桌面工具在 Windows 使用命名管道，在 WSL 使用 Unix 域套接字，经子进程标准输入输出转发请求。工作进程可复用通道，查阅授权由每轮独立的 `turnId` 限定。取消后拒绝晚到的请求，关闭工作进程时释放通道。

---

## 2. 项目存储接口现状

| 范围 | 实现 |
|---|---|
| 项目读写 | `projectHost.mjs` 管理打开的目录。MCP、目录和知识检索经 `projectAccess.mjs` 访问同一内核实现 |
| 目录与全文 | `.pinax/index.db` 随打开项目同步。独立目录服务、文件镜像与对应 HTTP 路由已移除 |
| 编辑器 | `workspaceBinding.js` 在打开时确定工作区。设定条目通过 `worldStore` 的写入接口提交，清单与方向分别核对版本 |
| 文档与知识 | `kernelDocuments.js` 读取原始资料。知识编译只接收正式设定投影及符合条件的项目文档 |

## 3. 分阶段实施

1. **契约与内核**。Core 提供三种对象本体和四层正文契约，文件及 SQLite 事务由 Node 内核实现。
2. **宿主**。Electron IPC、本机 Express、项目 MCP、目录及知识检索已接入。文件镜像与独立目录存储已退役。
3. **前端**。内核作品的书架、正文、设定、资料和助手已接入。浏览器独立模式、地图与体验仍有后续工作。C20 验证的是隔离内核链路。
4. **助手与审稿**。设定召回、章节检索、审稿和提案按作品读取。审稿和普通创作任务按各自的权限选择可见内容。

### Stage 1 文件与接口约定

- 项目清单使用 `schemaVersion: 1`。章序文件采用 `{ volumes: [{ id, title }], chapters: [{ chapterId, relativePath, title, volumeId? }] }`，章节数组的顺序即阅读顺序。
- `outline.json` 使用 `{ nodes, edges? }`，`scenes.json` 使用 `{ scenes }`，`ledger.json` 使用 `{ foreshadow, facts }`。节点、场景和账本条目有稳定 `id`。对象和章节引用使用 `objectId / objectIds` 和 `chapterId / chapterIds`。编辑既有叙事文件需带哈希，新建用 `expectedHash: null`。
- 作者偏好读写使用 `author.readPreferences()` 和 `author.savePreferences({ text, expectedHash })`。全局写入不进入项目运行库。兼容校验链以前置期工程用例为准。
- C20 使用隔离浏览器经 Express 的实际 Query / Command 接口完成读写，检查 localStorage。现有页面迁移及浏览器历史数据收口在 Stage 3 验收。

- 代码入口为 `server/services/dataKernel/dataKernel.mjs` 的 `openDataKernel(projectRoot)`，调用 `query(name, input)` 或 `command(name, input)` 得到结果对象。接入方负责限制项目根目录和用户权限，实例退出时调用 `close()`。
- 章节保护快照和待发布意图先写入运行库。重启时按修改前后的哈希识别已完成的原子替换。若外部内容已变化，保留外部编辑，部分提交的意图在健康状态中报告。提交后的派生更新结果在回执中通过 `indexUpdated` 表示。若返回 `WRITE_PENDING`，可用 `runtime.readReceipt({ id })` 查询原意图状态。

### Stage 2 宿主接口

- Electron 主进程通过 `pinaxDesktop.kernel.open()` 打开系统目录选择器。启动时也可用 `--pinax-kernel-project=<绝对路径>` 指定作品。打开后通过 `pinaxDesktop.kernel.query(request)` 和 `pinaxDesktop.kernel.command(request)` 访问，关闭窗口时释放连接。
- 本机 Express 提供 `POST /api/kernel/query` 和 `POST /api/kernel/command`。服务端通过 `PINAX_KERNEL_PROJECT_ROOT` 选择作品目录。开发前端经代理访问时，可用 `PINAX_KERNEL_LOCAL_ORIGIN` 精确授权其来源。生产公网配置禁用此接口。
- 两端使用请求体 `{ operation, input?, projectId? }`，命令必须携带与作品清单一致的 `projectId`。同一文件的写入仍需该命令规定的 `expectedHash`。
- 内核服务以 `.pinax/project.json` 和 `manuscript/order.json` 识别项目。旧镜像标记、未完成的镜像事务或 `.pinax/project.sqlite` 需先完成旧数据迁移。章序内容损坏会进入健康诊断，其他对象仍可查询。
- 桌面原有 SQLite 工作区由对应的桌面仓储打开。内核宿主拒绝混合目录，切换工作区不更改存储格式。

### 本机 MCP 入口

- `pinax_project_list` 汇总环境变量 `PINAX_KERNEL_PROJECT_ROOT` 和桌面书架登记的内核作品。可传 `projectPath` 直接选择目录。同一 ID 对应多个目录时须明确选择目录。
- `pinax_chapter_write` 根据 `pinax_chapter_read` 返回的 `contentHash` 保存运行库提案。通过 `includeProposals` 列出提案或以 `proposalId` 读取整稿。原文仍由编辑器及授权的桌面事务提交。
- `pinax_project_catalog` 支持按章序与稳定 ID 读取，检索正文时指定 `kind: "chapter"`。设定查询无需启动独立知识运行器。
- 正文工具按 `manuscript/order.json` 的顺序返回 `chapterId`。分页位置来自原稿字符串，`contentHash` 来自文件字节。章节读取上限为 2 MiB。
- 目录查询复用 `.pinax/index.db`。设定可按类型、领域、名称和别名查询。字面搜索覆盖正式设定的标题、别名和正式事实。正文仍按稳定 ID 分页读取。
- `pinax_agent_ask` 复用现有任务上下文预算，可按章节 ID 读取原稿。设定块只纳入命中的正式事实。普通只读问答可读作者偏好和作品创作方向。
- `pinax_chapter_review_submit` 校验意见原句与该版本全文后写入 `.pinax/runtime.db`。桌面核对历史按章节读取同一份报告。本机 MCP 没有直接写入原稿的权限。独立知识索引的目录导入与 RAG 检索尚未接入新格式。

### 桌面写作入口

- 桌面「打开项目」和 `--pinax-project=<目录>` 识别内核格式。作品目录按 `manuscript/order.json` 显示，编辑器打开时从绑定路径读取原稿。当前作品的编辑投影放在窗口内存，正文保存、草稿和快照走内核。
- `manuscript.create` 支持调用端传入稳定 `chapterId`。`manuscript.save` 可同时更新题名，改名时传入 `title` 和 `expectedTitle`。`manuscript.delete` 同时检查正文哈希及原题名，保存删除前的稿件快照。
- 草稿与手动快照写入 `.pinax/runtime.db`。原稿变化由内核自动保留更新前版本。重新读取和写入沿用纯文本换行格式。
- 章内大纲、批注和场景锚点按章节保存。作品级设置、大纲与助手批量改稿分别经过 `project.update` 和 `assistant.commit`。页面核对历史、片段历史、抽取队列与生成稿恢复记录由项目运行库保存。

### 桌面助手读写约定

- 桌面宿主按回合绑定作品、章序和章节 ID，工具进程只接收本轮的读取权限。Data Kernel 作品经 `manuscript.read`、`manuscript.search` 和 `assistant.findSettings` 查证。已有 `.pinax/project.sqlite` 的作品由桌面项目服务按书籍与章节绑定读取原稿。两种作品共用章节检索、行程核算与引文定位。保存时核对原文件哈希，选区和替换位置按换行归一化后的文字计算。
- 同一轮读取章序和已读章稿时共用本轮版本。新一轮重新读取。`search_chapters` 以 `anchorChapterId` 或当前章为界，`previous` 和 `following` 均排除基准章。`read_reference` 仅能列举和读取本轮选择的章节、设定、资料及附件。同一回合按章节与偏移去重，最多显示 8 条来源，依次优先列出直接依据、不同检索词、不同章节。
- 仅有原生台账的作品提供 `check_continuity`，通过 `assistant.continuity` 查询。`chapterId` 限定章序，`actorId` 和可选的 `storyAt` 限定角色与时点。回复区分已核实的结果、待复核的 `recheck` 和无法比较的 `omissions`。原稿改动后，即使原句仍唯一也先由作者确认。正式核对排除计划和大纲，创作比较须明确要求。
- `check_story_time` 的 `departure`、`deadline`、`duration` 分别给出章节与引文，重复原句需附位置。结果 `fits` 表示可赶上，`late` 表示时间不足，`possible` 表示只有最短耗时且时间允许，`insufficient` 表示依据不足。只有原稿明确次日才跨日计算。
- 设定检索匹配正式名称、别名与正式事实。可沿明确公开且已确立的关系双向展开一跳，关系两端均须为正式对象。作者笔记、疑问、世界内说法、隐秘边和已废弃条目不进入检索回复。创作问答可另查大纲，单独标明身份。正式核对不带入大纲、作者偏好或作品创作方向。
- 正式报告按原稿版本核对原句，桌面和本机 MCP 共享 `runtime.appendReview` 与 `runtime.listReviews`，按章 ID 取历史，哈希不符显示原稿已更新。会话、输入草稿、运行器续聊绑定通过 `runtime.readSession` / `runtime.saveSession` 分开保存。更新会话须携带上次读取的内容哈希，新建传 null。
- `assistant.commit` 接受本轮改稿回执、上一版回执哈希和按章节合并的变更。写前一次核对所有目标版本，按文件保存保护快照，正文、章序和回执共用恢复意图。拒绝建议只更新回执。通过 `runtime.readEditReceipt` 获取已处理建议，撤销也须校验当前原稿及回执版本。
- 提案提交和实际写回均核对当前原稿。运行器在提交提案后中断，宿主保留提案供手动审阅。缺少有效提案时，模型的完成声明不能生成保存回执。

### 设定与作品资料的桌面投影

- `object.directory` 只投影已确立对象的名称、类别、别名、标签、正式事实与属性。设定详情再用 `object.get` 读取四个分区。修改现有对象可提交 `object.patch({ id, expectedHash, fields })`，仅变更明确给出的字段，保留未编辑的章节、属性和关系。
- 桌面项目资料读写清单和 `direction.json`，大纲读写 `outline.json`。章目中的原始路径和卷归属仅由章序维护。多域保存通过 `project.update` 一次检查各自版本，写入一份可恢复意图。单个叙事文件损坏不阻止正常章稿打开，拒绝覆盖损坏的文件。

作者的设定工作区通过 `object.directory({ scope: 'nonCanonical' })` 单独取待定与废弃的条目，合并只发生在作者目录内。四分区编辑草稿按作品、条目和面板标识保存在运行库。切换分区不改变正文层级，条目再次保存时仍核对源文件哈希。会话与审稿仅使用公开读取接口，`object.get({ id, publicOnly: true })` 返回可见关系及正式事实，不返回作者专用正文。

### 桌面项目生命周期

- `project.listRecent()` 读取本机项目登记表。返回的每项包含 `key`、书名、目录、项目身份、打开时间、打开模式与是否正在使用。书架合并当前作品与其他项目的登记信息，展示列表时不打开其他项目或读取正文。
- `project.reopen({ key })` 根据登记记录定位目录，重新核对项目格式和清单身份，沿用上次的读写模式。目录不存在、换了作品或无法打开时保持原工作区。普通「打开项目」仍可选择新位置。启动参数中的目录优先。
- `project.forget({ key, expectedHash })` 只移除非当前项目的登记记录。确认登记表版本后原子写回，项目文件和备份保持原状。登记表损坏时书架报告异常，仍可手动选择目录。

- 桌面「新建项目」只接受作者选择的空目录。依次建立首章、章序和项目清单。新项目使用稳定的作品 ID 与章节 ID，首章题名为「第一章」。打开已有目录按布局选择读写入口。创建失败时保留前一个活动项目和目标目录中原有的文件。
- 新项目的项目桥接沿用 `project.listText` / `readText` / `writeText`。读取绑定的原稿返回 `itemId`、相对路径、内容哈希、标题及字节数。写入只接受相同章节 ID、绑定路径与 `expectedHash`，不能用整数修订号代替。项目完整性检查报告清单、索引错误、缺失章节、待恢复写入和运行库检查结果。
- `project.createBackup` 仅由受信任桌面宿主发起，备份目录必须在项目外。复制六个创作目录、项目清单与 SQLite 在线快照，校验每个文件的 SHA-256 和运行库完整性。未决写入、源文件变化、符号链接或运行库变更均中止发布。备份可直接作为项目目录打开，重建派生索引。备份不包含配置、全局偏好与索引库。

### 工作台入口

桌面书架的「新建作品」选择空目录建书，「打开项目」直接使用所选项目文件。「导入书稿」保留拆章预览，在作者确认并选择空目录后，按预览顺序创建独立的新项目。打开项目不会导入、复制或改写原稿。新格式项目在「设置 → 备份与恢复」通过项目桥创建完整的项目目录备份，可在书架打开备份目录并继续编辑。备份只包含当前文件版本，未保存的正文不会代替原稿。

`asset.list({ kind })` 与 `asset.save({ kind, items, expectedHash })` 读写预定义的目录。原始内容由 `asset.readBinary`、`asset.putBinary`、`asset.deleteBinary` 和 `asset.listBinary` 管理。调用端只传媒体标识、版本、MIME 与内容，文件路径由内核计算。写入后先核对内容再发布绑定，删除只允许操作当前版本。媒体目录损坏时拒绝覆盖。

桌面编辑器在 `manuscript.list/read` 显式传入 `includeNotes: true` 才取得章内资料及 `notesHash`。助手查询与正式审稿默认不读取章内资料。写入 `notes` 时必须同时提交 `expectedNotesHash` 与原稿的 `expectedHash`，首次写入资料的期望值为 null。正文、标题、章序和章内资料可通过同一个写入事务提交。仅改资料不重写正文或产生正文快照。删章时核对资料版本并一并删除，禁止通过撤销助手新建章删除后来添加的批注。资料损坏单独报告，仍可阅读和修改原稿。

作者在项目中确认已有的跨书偏好候选后，内核将该条写入全局 `author/preferences.md`。候选、确认与撤回历史留在来源项目。仅导入项目或记忆历史不会更改用户的偏好。每条自动追加的偏好带一个不含书名和正文的 Markdown 注释标识。撤回只移除与来源及内容都相符的那一条，手写内容和已自行编辑的条目保留。编辑与助手读取传 `format: 'editor'`，不显示标识。直接保存编辑稿须带读取时的文件摘要。本书禁用词和创作重点仍由 `narrative/direction.json` 持有。
