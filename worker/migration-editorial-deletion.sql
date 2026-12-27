-- Add nullable archival tombstones; existing rows remain live.
-- Apply once after existing revision migrations, never re-run against fresh schema.
ALTER TABLE committee_history ADD COLUMN deleted_at TEXT;
ALTER TABLE biographies ADD COLUMN deleted_at TEXT;
ALTER TABLE topics ADD COLUMN deleted_at TEXT;
ALTER TABLE commemorations ADD COLUMN deleted_at TEXT;
