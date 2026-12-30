-- Independent dedicated-form metadata; old case types, payloads and audit are unchanged.
CREATE TABLE IF NOT EXISTS rights_case_forms (
 case_id TEXT PRIMARY KEY REFERENCES rights_cases(case_id) ON DELETE CASCADE,
 form_kind TEXT NOT NULL CHECK(form_kind IN ('access','objection','correction','anonymize','restrict','delete','review','withdraw-consent')),
 person_id INTEGER REFERENCES characters(id) ON DELETE SET NULL,
 related_case_id TEXT REFERENCES rights_cases(case_id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_rights_case_forms_kind ON rights_case_forms(form_kind,case_id);
