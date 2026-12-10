-- Apply after migration-default-reading-version.sql.
-- Run only after checking the candidate records against the legacy source.
-- Repair records with NO reading versions, without touching any existing version.
-- No fallback in the public read path: version permissions remain authoritative.
INSERT INTO record_versions
  (record_id, name, body, notes, commentary, sort_order, access_level, status, is_original)
SELECT r.id, '原文', COALESCE(r.content, ''), COALESCE(r.notes, ''),
       COALESCE(r.honorific, ''), 0, r.access_level,
       CASE WHEN r.status = 'approved' THEN 'published' ELSE 'draft' END, 1
FROM records r
WHERE NOT EXISTS (SELECT 1 FROM record_versions v WHERE v.record_id = r.id)
  AND NOT EXISTS (SELECT 1 FROM record_default_versions d WHERE d.record_id = r.id)
  AND r.status IN ('approved', 'draft', 'pending_review', 'rejected')
  AND length(COALESCE(r.content, '')) > 0;

-- The existing original-version trigger initializes the default.
-- Re-running this statement is safe; existing versions/defaults are not overwritten.
