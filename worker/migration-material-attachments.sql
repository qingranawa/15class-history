-- Independent controlled text attachments; not a shared rights/publication store.
CREATE TABLE IF NOT EXISTS material_attachments (
  material_id INTEGER PRIMARY KEY REFERENCES materials(id) ON DELETE CASCADE,
  sealed_name TEXT NOT NULL,
  sealed_content TEXT NOT NULL,
  byte_size INTEGER NOT NULL CHECK (byte_size BETWEEN 1 AND 131072),
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  policy_reference TEXT NOT NULL,
  retention_days INTEGER NOT NULL CHECK(retention_days BETWEEN 1 AND 3650),
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_material_attachments_expiry ON material_attachments(expires_at);
