-- Additive independent ticket workflow, no historic case body changes.
CREATE TABLE IF NOT EXISTS rights_ticket_meta (
 case_id TEXT PRIMARY KEY REFERENCES rights_cases(case_id) ON DELETE CASCADE,
 supervision INTEGER NOT NULL DEFAULT 0 CHECK(supervision IN (0,1)),
 disposition TEXT CHECK(disposition IN ('completed','not_accepted')),
 conflict_ids TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(conflict_ids) AND json_type(conflict_ids)='array')
);
