-- Apply after migration-class-history-2.sql and migration-roster-management-safety.sql.
-- Each existing record keeps its original version as the explicit initial default.
CREATE TABLE IF NOT EXISTS record_default_versions (
    record_id INTEGER PRIMARY KEY REFERENCES records(id) ON DELETE CASCADE,
    version_id INTEGER NOT NULL REFERENCES record_versions(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT OR IGNORE INTO record_default_versions (record_id, version_id)
SELECT record_id, id FROM record_versions WHERE is_original=1;

CREATE TRIGGER IF NOT EXISTS trg_record_versions_default_original
AFTER INSERT ON record_versions WHEN NEW.is_original=1
BEGIN
    INSERT OR IGNORE INTO record_default_versions (record_id, version_id) VALUES (NEW.record_id, NEW.id);
END;
