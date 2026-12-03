-- Apply after migration-class-history-2.sql on an isolated backup first.
ALTER TABLE users ADD COLUMN revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1);
ALTER TABLE users ADD COLUMN last_mutation_token TEXT;
ALTER TABLE users ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1));
ALTER TABLE users ADD COLUMN deleted_at TEXT;

ALTER TABLE class_roster ADD COLUMN revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1);
ALTER TABLE class_roster ADD COLUMN last_mutation_token TEXT;

ALTER TABLE timeline_entries ADD COLUMN removed_at TEXT;

CREATE TABLE IF NOT EXISTS roster_state (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
    last_mutation_token TEXT
);
INSERT OR IGNORE INTO roster_state (id, revision) VALUES (1, 1);
