-- 扩展史事及阅读版本的访问等级，保留关联、默认版本和自增序列。
-- 在 D1 中作为一个迁移执行。先备份数据库并在隔离副本演练。
PRAGMA defer_foreign_keys=ON;
CREATE TABLE _record_edit_records AS SELECT * FROM records;
CREATE TABLE _record_edit_versions AS SELECT * FROM record_versions;
CREATE TABLE _record_edit_defaults AS SELECT * FROM record_default_versions;
CREATE TABLE _record_edit_relations AS SELECT * FROM record_relations;
CREATE TABLE _record_edit_topics AS SELECT * FROM topic_records;
CREATE TABLE _record_edit_comments AS SELECT * FROM comments;
CREATE TABLE _record_edit_sequences AS SELECT name, seq FROM sqlite_sequence
  WHERE name IN ('records', 'record_versions', 'record_relations', 'comments');

DROP TABLE comments;
DROP TABLE record_default_versions;
DROP TABLE record_versions;
DROP TABLE record_relations;
DROP TABLE topic_records;
DROP TABLE records;

CREATE TABLE records (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    grade TEXT NOT NULL,
    content TEXT,
    honorific TEXT,
    notes TEXT DEFAULT '',
    related_character_ids TEXT DEFAULT NULL,
    revision INTEGER NOT NULL DEFAULT 0,
    last_mutation_token TEXT,
    date TEXT DEFAULT '',
    type TEXT NOT NULL DEFAULT 'zhengshi' CHECK (type IN ('zhengshi', 'waishi', 'xishi')),
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pending_review', 'approved', 'rejected')),
    access_level INTEGER NOT NULL DEFAULT 0 CHECK (access_level BETWEEN 0 AND 6),
    author_id INTEGER NOT NULL REFERENCES users(id),
    reviewer_id INTEGER REFERENCES users(id),
    review_comment TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
INSERT INTO records (id,title,grade,content,honorific,notes,related_character_ids,revision,date,type,status,
  access_level,author_id,reviewer_id,review_comment,created_at,updated_at)
SELECT id,title,grade,content,honorific,notes,related_character_ids,revision,date,type,status,
  access_level,author_id,reviewer_id,review_comment,created_at,updated_at FROM _record_edit_records;
CREATE TRIGGER records_revision_after_update AFTER UPDATE ON records
WHEN NEW.revision = OLD.revision BEGIN
  UPDATE records SET revision = OLD.revision + 1 WHERE id = NEW.id;
END;

CREATE TABLE comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    record_id INTEGER NOT NULL REFERENCES records(id) ON DELETE CASCADE,
    author_id INTEGER NOT NULL REFERENCES users(id),
    author TEXT NOT NULL,
    content TEXT NOT NULL,
    created_at TEXT NOT NULL,
    client_key TEXT NOT NULL,
    deleted_at TEXT,
    UNIQUE(author_id, client_key)
);
INSERT INTO comments (id,record_id,author_id,author,content,created_at,client_key,deleted_at)
SELECT id,record_id,author_id,author,content,created_at,client_key,deleted_at
FROM _record_edit_comments;

CREATE TABLE record_versions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    record_id INTEGER NOT NULL REFERENCES records(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    commentary TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0,
    access_level INTEGER NOT NULL DEFAULT 0 CHECK (access_level BETWEEN 0 AND 6),
    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
    status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published', 'withdrawn')),
    is_original INTEGER NOT NULL DEFAULT 0 CHECK (is_original IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(record_id, name)
);
INSERT INTO record_versions (id,record_id,name,body,notes,commentary,sort_order,access_level,revision,status,
  is_original,created_at,updated_at)
SELECT id,record_id,name,body,notes,commentary,sort_order,access_level,revision,status,
  is_original,created_at,updated_at FROM _record_edit_versions;
CREATE TABLE record_default_versions (
    record_id INTEGER PRIMARY KEY REFERENCES records(id) ON DELETE CASCADE,
    version_id INTEGER NOT NULL REFERENCES record_versions(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
INSERT INTO record_default_versions (record_id,version_id,revision,updated_at)
SELECT record_id,version_id,revision,updated_at FROM _record_edit_defaults;
CREATE TRIGGER trg_record_versions_default_original AFTER INSERT ON record_versions WHEN NEW.is_original=1
BEGIN
    INSERT OR IGNORE INTO record_default_versions (record_id, version_id) VALUES (NEW.record_id, NEW.id);
END;
CREATE TABLE record_relations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_record_id INTEGER NOT NULL REFERENCES records(id) ON DELETE CASCADE,
    target_record_id INTEGER NOT NULL REFERENCES records(id) ON DELETE CASCADE,
    relation_type TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
    created_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    CHECK (source_record_id <> target_record_id),
    UNIQUE(source_record_id, target_record_id, relation_type)
);
INSERT INTO record_relations (id,source_record_id,target_record_id,relation_type,description,revision,created_by,created_at)
SELECT id,source_record_id,target_record_id,relation_type,description,revision,created_by,created_at FROM _record_edit_relations;
CREATE TABLE topic_records (
    topic_id INTEGER NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
    record_id INTEGER NOT NULL REFERENCES records(id) ON DELETE CASCADE,
    display_order INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(topic_id, record_id)
);
INSERT INTO topic_records (topic_id,record_id,display_order)
SELECT topic_id,record_id,display_order FROM _record_edit_topics;

CREATE INDEX idx_records_type ON records(type);
CREATE INDEX idx_records_grade ON records(grade);
CREATE INDEX idx_records_status ON records(status);
CREATE INDEX idx_records_author ON records(author_id);
CREATE INDEX idx_records_visibility ON records(status, access_level, date);
CREATE INDEX idx_comments_record ON comments(record_id, deleted_at, id);
-- An AUTOINCREMENT table with no surviving rows has no sqlite_sequence row after rebuild.
-- Reinsert the snapshotted row before taking the maximum so deleted IDs remain reserved.
INSERT INTO sqlite_sequence(name, seq)
SELECT saved.name, saved.seq FROM _record_edit_sequences saved
WHERE NOT EXISTS (
  SELECT 1 FROM sqlite_sequence current WHERE current.name=saved.name
);
UPDATE sqlite_sequence SET seq=MAX(seq, COALESCE(
  (SELECT s.seq FROM _record_edit_sequences s WHERE s.name=sqlite_sequence.name), 0))
  WHERE name IN ('records', 'record_versions', 'record_relations', 'comments');
DROP TABLE _record_edit_records;
DROP TABLE _record_edit_versions;
DROP TABLE _record_edit_defaults;
DROP TABLE _record_edit_relations;
DROP TABLE _record_edit_topics;
DROP TABLE _record_edit_comments;
DROP TABLE _record_edit_sequences;
