# 文档导航

这里是 Pinax 的工程文档入口。按需要选择使用指南、部署说明或开发资料。

使用手册讲当前界面怎么操作；工程文档讲数据、任务、内核边界和部署由谁负责。当前目录、桌面项目仓储、本机助手运行器（Codex / Antigravity）、小说世界模型（`@pinax/core v0.45.0`）与资料接入已按 2026-12-01 `pinax 0.0.2` 基线核对。历史计划和验收记录仍保留，不作为当前按钮或部署状态的说明。

| 我要做什么 | 从这里开始 |
| --- | --- |
| pinax 0.0.2 发布文档 | [软件规格与设计说明书（PDF）](<./releases/pinax0.0.2/pinax0.0.2 软件规格与设计说明书.pdf>) · [用户手册（PDF）](<./releases/pinax0.0.2/pinax0.0.2 用户手册.pdf>) · [UML 源文件](./releases/pinax0.0.2/uml/) |
| 使用 Pinax 写作 | [作者使用指南](./user-manual/README.md) · [快速开始](./user-manual/01-quickstart.md) · [常见问题](./user-manual/08-faq.md) |
| 自行部署或排障 | [README 的本地运行](../README.md#开发者本地运行) · [运行包发布](./engineering/agent-runtime-deployment.md) · [运维排障](./operations/troubleshooting.md) · [服务端配置示例](../server/.env.example) |
| 参与开发 | [贡献指南](../CONTRIBUTING.md) · [代码地图](./src/code-map.md) · [测试状态](./src/test-status.md) |
| 新成员入组与任务分工 | [Pinax / Pinix 入门与分工安排](./plan/team-onboarding-and-work-plan-20261107.md) |

面向作者的“帮助”应直接进入用户手册；`docs/src/` 继续承载架构、决策、验证和维护记录，不与作者手册重复维护正文。

## 当前工程入口

> 当前只维护一份产品级路线图。旧专题和 agent run 只作为研究、决策与验证证据。

| 文档 | 用途 |
| --- | --- |
| [PLAN.md](./PLAN.md) | 当前工程边界与执行模型 |
| [plan/pinax-integrated-product-roadmap.md](./plan/pinax-integrated-product-roadmap.md) | 当前唯一产品级路线图：设定、地理、历史、冒险、写作与视听输出 |
| [STATUS.md](./STATUS.md) | 当前 session 状态、下一步和最近验证 |
| [LOG.md](./LOG.md) | 近期用户可感知变化和文档定位调整 |
| [UI/UX 与故事试演计划](./plan/authoring-ux-and-story-play-plan-20260905.md) | 历史体验优化任务与验收依据；当前进度以 STATUS 为准 |
| [engineering/current-architecture.md](./engineering/current-architecture.md) | 工作区、唯一数据 owner、助手/推演、资料与知识链的现状 |
| [agent-runs/release-20261107.md](./agent-runs/release-20261107.md) | 最近公网生产发布的版本、检查与回滚证据 |
| [src/code-map.md](./src/code-map.md) | 代码 owning surface，找行为负责人 |
| [src/known-issues.md](./src/known-issues.md) | 当前风险、已知缺口和稳定限制 |
| [src/test-status.md](./src/test-status.md) | 完整验证命令、测试预算与浏览器/真实渠道边界 |

## 其他入口

| 文档 | 用途 |
| --- | --- |
| [src/index.md](./src/index.md) | 当前事实层的维护规则 |
| [src/decisions/](./src/decisions/) | 已接受决策记录（ADR） |
| [src/rfcs/](./src/rfcs/) | 仍需评审或保留上下文的设计草案 |
| [content-review/border-kingdom-review.md](./content-review/border-kingdom-review.md) | 旗舰世界内容 review |
| [demo/border-kingdom-adventure.md](./demo/border-kingdom-adventure.md) | 边境王国 demo case：手测执行稿、小说样例、分镜节点 |
| [content-review/border-kingdom-ui-reference.md](./content-review/border-kingdom-ui-reference.md) | 入口 UI 参考与信息优先级约束 |
| [engineering/development-standards.md](./engineering/development-standards.md) | 开发与 UI 基线 |
| [engineering/agent-orchestration-workflow.md](./engineering/agent-orchestration-workflow.md) | Codex / Claude 分工、worker 看板、上下文保护和验收规则 |
| [engineering/visual-alignment-workflow.md](./engineering/visual-alignment-workflow.md) | direct 标注、视觉切片、截图评分和前端视觉对齐流程 |
| [operations/troubleshooting.md](./operations/troubleshooting.md) | 运维与故障定位 |

## 本地文档站

```bash
npm run docs:dev
npm run docs:build
```

应用内手册由 Express 从 `docs/user-manual/` 提供，Vite 开发环境将该路径代理到后端；只启动前端时帮助资源可能加载失败。`manifest.json` 保持章节 ID 稳定，英文手册位于 `en/`，没有再维护一套 public 文字副本。

VitePress 源码位于 [src/](./src/)，入口页是 [src/index.md](./src/index.md)。不要提交 `.vitepress/cache/` 或 `.vitepress/dist/` 生成产物。

## 维护规则

- 产品优先级只在 `plan/pinax-integrated-product-roadmap.md` 里定。
- 当前代码事实和风险分别回填 `src/` 文档与 `src/known-issues.md`。
- 用户手册只描述当前可用事实，不把未实现能力写成既成事实。
- 创作工作台是当前作者入口；旧研究中的 `Writing.vue` 或旧工具名称只代表当时的实现，不用于推定当前 owner。
- 历史规格与研究保留原始语境；失效的当前入口应修正，不为了清理而改写历史验收事实。一次性调试脚本写入被忽略的 `tmp/`，不要与正式Gate脚本混放。
