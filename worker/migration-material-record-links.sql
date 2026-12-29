-- Material provenance edges; never copy or change the underlying historical record.
CREATE TABLE IF NOT EXISTS material_record_links (
  material_id INTEGER NOT NULL REFERENCES materials(id) ON DELETE CASCADE,
  record_id INTEGER NOT NULL REFERENCES records(id) ON DELETE CASCADE,
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (material_id, record_id)
);
CREATE INDEX IF NOT EXISTS idx_material_record_links_record ON material_record_links(record_id);
