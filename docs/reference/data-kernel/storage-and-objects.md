# Storage & Objects

## 1. 全量数据归属总表（彻底终结多源分裂）

| 归属层 | 物理位置 | 存放内容 | 真源性质 |
|---|---|---|---|
| **作品创作真源** | `<project>/manuscript/` | 章节原稿（`.txt` / `.md`）与 `order.json`（卷/章排序、章 ID 绑定） | 唯一真源 |
| **世界观语义对象** | `<project>/objects/` | 扁平 `*.md`（`entity` / `event` / `concept`），不按领域分目录 | 唯一真源 |
| **叙事流结构数据** | `<project>/narrative/` | `direction.json`（意图/最近重点/文风）、`outline.json`、`scenes.json`、`ledger.json`（伏笔与章节事实）、`explorations/*.md` | 唯一真源 |
| **长参考文档** | `<project>/documents/` | 长篇世界内文献、历史总纲、研究资料（非原子对象） | 唯一真源 |
| **衍生创作工作台** | `<project>/studio/` | 按需生成：`map.json`（世界地图）、`storyboard.json`（分镜）、`prose.json`（散文卡片） | 唯一真源 |
| **二进制媒体** | `<project>/assets/` | `images/`、`audio/`、`video/`、`documents/`（内容哈希寻址，绝不进 `localStorage`） | 唯一真源 |
| **项目清单** | `<project>/.pinax/project.json` | `schemaVersion`、`projectId`、`name`、项目自定义 `domains[]`、时间戳 | 唯一真源 |
| **纯派生索引** | `<project>/.pinax/index.db` | SQLite + FTS5（`trigram`）+ 关系边表 + 引用表 | **纯派生，删除可 100% 重建** |
| **项目运行态与审计** | `<project>/.pinax/runtime.db` | 版本保护快照、审稿历史、改稿回执/撤销日志、本项目 AI 对话与记忆候选 | 项目运行态真源 |
| **用户跨书全局真源** | `~/.pinax/` | `author/preferences.md`（跨书作者偏好与全局禁用词）、`config/providers.json`、`projects.json` | 全局真源 |
| **客户端 UI 偏好** | 浏览器 `localStorage` | **仅限纯 UI 状态**：主题、写作字体/字号/行高/缩进、侧栏折叠、当前打开标签页（≤ 8 个 key） | 可丢弃 UI 偏好 |

路径安全规则：
- 所有项目内相对路径均以 `/` 分隔，禁止绝对路径、禁止 `..` 逃逸、禁止符号链接指向项目根之外。
- 物理文件名仅用于可读性与定位，**绝不承载任何领域、类型或章节顺序语义**。

---

## 2. 语义对象（`objects/*.md`）

每个文件定义且仅定义一个语义对象。核心原则：**不可变身份（`id`）与可变载荷（`title` / 属性 / 正文）彻底分离**。

### 2.1 三元顶层本体（`type`）

内核只锁死 3 个完全互斥（MECE）的顶层类型，绝不引入重叠的同义枚举（如“组织 vs 势力”“概念 vs 规则”）：

| `type` | 中文 | 本质维度 | 涵盖对象 |
|---|---|---|---|
| `entity` | 实体 | **具体存在**（空间 / 载体） | 人物、组织/势力、家族、国家、地点、建筑、物品、器物 |
| `event` | 事件 | **时间发生**（时间轴） | 历史变故、时代、战役、关键剧情节点 |
| `concept` | 概念 | **抽象规律**（规则 / 思想） | 底层物理/超自然法则、体系、制度、术语、思想、物种分类 |

细粒度分类（如“人物 / 地点 / 组织 / 物品”或“秘密结社 / 学术机构”）一律通过 `domains` 与 `tags` 表达，由上层 UI 视图按标签/领域筛选呈现。

### 2.2 Frontmatter 强契约

UTF-8 无 BOM、LF（`\n`）换行、YAML Frontmatter（`---` 包裹）：

| 字段 | 必填 | 类型 | 规则 |
|---|---|---|---|
| `id` | 是 | `string` | 不可变稳定标识，匹配 `^[a-z0-9][a-z0-9_-]{1,63}$`，全项目唯一。 |
| `type` | 是 | `enum` | `entity` \| `event` \| `concept` |
| `title` | 是 | `string` | 非空展示名（`1..120` 字符）；改名不影响 `id` 与引用。 |
| `status` | 是 | `enum` | `canon`（正式确立） \| `provisional`（暂定） \| `deprecated`（已废弃保留记录） |
| `updatedAt` | 是 | `string` | ISO-8601 UTC 时间戳。 |
| `aliases` | 否 | `string[]` | 同义词、别称、外文名；去重非空；不单独建文件。 |
| `domains` | 否 | `string[]` | 必须属于本项目允许的领域集（默认 7 项：`foundations` / `geography` / `history` / `society` / `culture` / `technology` / `economy`，外加 `project.json` 声明的项目自定义领域）。 |
| `tags` | 否 | `string[]` | 自由多维分类标签（如 `人物`、`地点`、`秘密结社`）；去重非空。 |
| `relations` | 否 | `Relation[]` | 有向、有类型单向边列表（见 §2.3）。 |
| `profile` | 否 | `object` | 轻量单层键值属性（仅标量或字符串数组，不嵌套深层对象）。 |

### 2.3 有向关系边（`Relation`）

```yaml
relations:
  - type: powered_by
    target: ether
    period: 蒸汽革命初期       # 可选：生效时代/阶段
    stance: institutional     # 可选：立场/性质
    covert: false             # 可选：是否隐秘关系，默认 false
    confidence: established   # 可选：established | rumored | disputed，默认 established
```

- `type`：非空蛇形标识（`^[a-z][a-z0-9_]{1,47}$`）。
- `target`：目标对象的稳定 `id`（禁止写 `title` 或路径）。
- **单向真源**：仅在源对象声明一次；禁止在目标对象镜像写入反向边。
- **正文 `[[...]]` 边界**：正文内的 `[[id]]` 或 `[[title]]` 仅用于编辑器跳转，**不写入 `object_relations`**，避免污染正式关系图。

### 2.4 正文四层知识分区

正文二级标题按以下 4 个保留节名切分（按需填写，未出现的节视为空串）：

| 节名 | 语义 | 消费硬边界 |
|---|---|---|
| `## Canonical Facts` | 客观成立的世界硬事实 | 一致性审稿的唯一硬依据（仅 `status: canon` 生效） |
| `## In-universe Interpretations` | 世界内势力、学派、人物的认知与误读 | 仅代表特定视角，严禁当作客观规律 |
| `## Open Questions` | 尚未敲定、待展开的空白 | 供构思与助手提问，不作定论 |
| `## Author Notes` | 作者意图、藏线真相、叙事禁区 | 仅供理解方向，严禁在角色对白或正文里泄底 |

---

## 3. 叙事流（`narrative/`）与原稿（`manuscript/`）

1. **`manuscript/`**：
   - `order.json` 维护卷/章树与 `{ chapterId, relativePath, title }` 绑定，彻底取代基于文件名排序的脆弱猜测。
   - 章节文本保持作者原始排版（支持单换行全角缩进 `indentedTxt` 与普通 Markdown），不在保存时私自改写段落分隔。
2. **`narrative/`**：
   - `direction.json`：`{ authorIntent, currentFocus, styleProfile: { rhythm, viewpoint, dialogue, forbiddenWords, examples } }`（文风允许纯文字描述，不强制绑定例句）。
   - `outline.json` / `scenes.json` / `ledger.json`：大纲节点、场景时间线、伏笔与章节结算事实，一律通过 `chapterId` 和 `objectId` 引用原稿与世界观对象，不复制对象全文。

---

## 4. 原子写入与乐观并发

1. 所有磁盘写操作均走 `.pinax/tmp/<uuid>` + `fsync` + `rename` 原子替换。
2. 修改已有文件必须校验 `expectedHash`（或 `expectedRevision`）；磁盘已被外部编辑器修改时立即返回 `CONFLICT`，绝不静默覆盖。

### 本机项目登记表

`~/.pinax/projects.json` 采用 `{ schemaVersion: 1, projects: [...] }`。每条记录只含 `projectId`、`name`、`directory`、`storage`、`mode` 与 `lastOpenedAt`。打开成功后登记，按目录去重。同一作品的独立备份使用不同目录，分别展示。选择键由项目 ID、目录与存储格式派生。它不包含任何原稿、设定或会话，项目备份也不携带该表。

### 桌面设定目录

目录按标签将实体投影为人物、地点、组织或物品。事件与概念使用各自本体。编辑器分组、属性模板及常驻注入分别用标签 `分组:<名称>`、`模板:<标识>`、`常驻` 表示。非编辑字段及自定义标签原样保留。属性表的值对应 `profile` 的键值。目录仅含两端已确立的公开关系，写回公开关系时保留其余关系，反向关系由索引推导。

### 媒体与创作素材

- `assets/media.json` 保存媒体元数据。二进制绑定登记在 `assets/binaries.json`，由稳定媒体 ID 指向按 MIME 类别及 SHA-256 唯一确定的内容文件。相同内容复用文件。删除一条绑定时，仍有其他引用的文件保留。
- `studio/assets.json` 保存本书的创作素材，`studio/illustrations.json` 和 `studio/poetry-images.json` 保存图片库引用。目录条目不含二进制。导入书稿时选中的资料原文件写入 `documents/`，按导入次序添加序号，避免同名覆盖。

### 章内编辑资料

#### 章回结算

`narrative/ledger.json` 通过 `narrative.save` 和 `expectedHash` 整体提交。章摘、事实、撤回和见闻各自保存原句。每条依据含稳定的 `chapterId`、文件字节摘要 `sourceRevision`、统一换行后按 UTF-16 计的 `offset` 及 `quote`。写前逐章校验变更的依据。

| 集合 | 记录与规则 |
|---|---|
| `chapterCards` | 每章一张。可保存 `summary` 与 `summaryEvidence`、`hook`、`newTerms`。下一章计划 `handoff` 为 3 至 5 项，`handoffRevision` 绑定制定计划时的本章版本。 |
| `foreshadow` | 按稳定编号维护埋设、推进和回收，关联原文。生成时按章节范围、回收目标和当前片段筛选未收线索。 |
| `facts` | `kind = chapter-fact` 记录主体、谓词、对象及依据。`candidate` 待确认，`confirmed` 可查证，`retired` 随 `retraction` 保留撤回依据。`objectIds` 关联正式设定。 |
| `facts[].knowledge` | 单条见闻引用自己的章节和原句。`objectId` 指向人物。`known` 记录 `channel`，`belief` 记录态度，按 `storyAt` 与 `storyClock` 回放。角色出现在正文或关联设定中不会产生知情记录。 |

事实与见闻的原章节、版本、位置、引文全部一致，且修订后原句仍唯一，作者可一次复核。来源不同的见闻须单独确认。改写事实内容须重新登记见闻。

#### 章节编辑与导航

`narrative/chapters/<chapterId>.json` 保存该章的 `annotations`、`outlineItems` 和 `sceneAnchors`。版本 1 记录 `chapterId`、原稿字节摘要 `manuscriptHash` 以及标识写作单元和段落的 `units`，不保存第二份章稿。单元定位仅在原稿摘要一致、节点结构相符时恢复。场景内的人物、地点、视角引用参与反向索引。条目与全书大纲、正式事实分开管理。

新格式项目的目录面板宽度与折叠、视图位置、标签和最近访问位置合存于 `pinax-layouts:v1`，按 `projectId` 隔离，最多保留最近 20 个项目的导航状态。桌面在还原工作台前确定项目范围，布局中不写入正文、批注、助手消息或待办草稿。
