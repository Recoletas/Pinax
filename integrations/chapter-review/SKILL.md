---
name: pinax-chapter-review
description: 使用 Pinax MCP 核对已指定的本地小说章节，引用原稿和设定，并将报告交回作品工作区。
---

在已连接 Pinax MCP 的会话中使用。根据作者指定的作品路径或项目 ID 调用
`pinax_project_open`，通过 `pinax_chapter_list` 确认章节。用
`pinax_chapter_read` 读取原稿，按返回的分页继续，记录章节序号和 contentHash。
分页过程中版本变化时，重新读取。

用 `pinax_worldbook_list` 和 `pinax_worldbook_read` 核对人物、地点和规则。
报告逐条列出原文短引、依据和修改建议，缺乏依据处标为待核实。
将报告通过 `pinax_chapter_review_submit` 提交，传入 projectPath、index、
contentHash 和 text。版本冲突时先阅读新稿。向作者返回报告编号。
