export const narrativeRefsSchema = `
-- 叙事流到对象/章节的派生引用表（大纲、伏笔、事实、地图地点引用了哪些对象）
CREATE TABLE narrative_refs (
  source_kind TEXT NOT NULL CHECK (source_kind IN ('outline', 'scene', 'foreshadow', 'chapter-card', 'fact', 'map')),
  source_id TEXT NOT NULL,
  target_kind TEXT NOT NULL CHECK (target_kind IN ('object', 'chapter')),
  target_id TEXT NOT NULL,
  PRIMARY KEY (source_kind, source_id, target_kind, target_id)
);
`

export const indexSchema = `
CREATE TABLE schema_migrations (
  version INTEGER PRIMARY KEY,
  applied_at TEXT NOT NULL
);

CREATE TABLE project_files (
  relative_path TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('manuscript', 'object', 'narrative', 'document', 'studio')),
  mtime_ms INTEGER NOT NULL,
  byte_length INTEGER NOT NULL,
  content_hash TEXT NOT NULL,
  parse_error TEXT,                     -- 非空表示该单文件损坏，不连坐其他文件
  word_count INTEGER                    -- 章节字词数，按编辑器相同算法派生
);

CREATE TABLE objects (
  id TEXT PRIMARY KEY,
  relative_path TEXT NOT NULL UNIQUE REFERENCES project_files(relative_path) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('entity', 'event', 'concept')),
  title TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('canon', 'provisional', 'deprecated')),
  canonical_facts TEXT NOT NULL DEFAULT '',
  in_universe_notes TEXT NOT NULL DEFAULT '',
  open_questions TEXT NOT NULL DEFAULT '',
  author_notes TEXT NOT NULL DEFAULT '',
  raw_body TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);

CREATE TABLE object_aliases (
  object_id TEXT NOT NULL REFERENCES objects(id) ON DELETE CASCADE,
  alias TEXT NOT NULL,
  PRIMARY KEY (object_id, alias)
);

CREATE TABLE object_domains (
  object_id TEXT NOT NULL REFERENCES objects(id) ON DELETE CASCADE,
  domain TEXT NOT NULL,
  PRIMARY KEY (object_id, domain)
);

CREATE TABLE object_tags (
  object_id TEXT NOT NULL REFERENCES objects(id) ON DELETE CASCADE,
  tag TEXT NOT NULL,
  PRIMARY KEY (object_id, tag)
);

CREATE TABLE object_relations (
  source_id TEXT NOT NULL REFERENCES objects(id) ON DELETE CASCADE,
  relation_type TEXT NOT NULL,
  target_id TEXT NOT NULL,              -- 刻意不设外键：允许先引后建，由健康检查暴露悬空边
  period TEXT NOT NULL DEFAULT '',
  stance TEXT NOT NULL DEFAULT '',
  covert INTEGER NOT NULL DEFAULT 0,
  confidence TEXT NOT NULL DEFAULT 'established'
);

CREATE INDEX idx_object_relations_source ON object_relations(source_id);
CREATE INDEX idx_object_relations_target ON object_relations(target_id);

-- SQLite 内置 trigram 分词器（零外部依赖），原生支持中文子串检索；
-- 1~2 字符短查询由查询层自动回落至 title/aliases/raw_body LIKE。
CREATE VIRTUAL TABLE objects_fts USING fts5(
  object_id UNINDEXED,
  title,
  aliases,
  raw_body,
  tokenize = 'trigram'
);

${narrativeRefsSchema}

CREATE TABLE object_sources (
  relative_path TEXT PRIMARY KEY REFERENCES project_files(relative_path) ON DELETE CASCADE,
  object_id TEXT NOT NULL,
  payload TEXT NOT NULL
);
CREATE INDEX idx_object_sources_identity ON object_sources(object_id);
CREATE TABLE reference_sources (
  relative_path TEXT PRIMARY KEY REFERENCES project_files(relative_path) ON DELETE CASCADE,
  payload TEXT NOT NULL
);

CREATE TABLE index_configuration (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`
