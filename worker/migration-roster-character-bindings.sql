-- 不自动推断历史人物归属；迁移后由名册管理员核验。
CREATE TABLE IF NOT EXISTS roster_character_bindings (
    exam_no TEXT PRIMARY KEY REFERENCES class_roster(exam_no) ON DELETE CASCADE,
    character_id INTEGER NOT NULL UNIQUE REFERENCES characters(id),
    verified_by INTEGER NOT NULL REFERENCES users(id),
    verified_at TEXT NOT NULL DEFAULT (datetime('now'))
);
