# Open Questions

v0.2.0 的 5 项核心架构边界问题已全部定案并写回对应规格章节：
- `type` 锁定 3 元顶层本体（`entity | event | concept`），`domains` 支持项目清单自定义扩展 → 见 [storage-and-objects.md](storage-and-objects.md)。
- 正文 `[[...]]` 仅做跳转，不污染 `object_relations` → 见 [storage-and-objects.md](storage-and-objects.md) §2.3。
- 伏笔与章节事实独立存 `narrative/`，通过 `id` 引用 `objects/` 与 `manuscript/` → 见 [storage-and-objects.md](storage-and-objects.md) §3。
- SQLite FTS5 采用内置 `trigram` 分词器 + 短词 `LIKE` → 见 [index-and-semantics.md](index-and-semantics.md) §2。
- 外部编辑采用窗口聚焦 + 查询前 `mtime` 增量预检，不挂常驻 `fs.watch` → 见 [index-and-semantics.md](index-and-semantics.md) §3。

*(当前无未决阻塞问题。后续实现过程中如遇到新的语义边界分歧，按演进规则先登记于此，定案后同步更新规格与 Conformance。)*
