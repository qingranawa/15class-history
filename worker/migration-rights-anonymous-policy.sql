-- Independent anonymous-report amendment. Existing case and guardian policy
-- bindings stay unchanged; only explicitly authorized new anonymous cases
-- gain an immutable additional policy approval receipt.
CREATE TABLE IF NOT EXISTS rights_case_anonymous_policies (
 case_id TEXT PRIMARY KEY REFERENCES rights_cases(case_id) ON DELETE CASCADE,
 base_policy_sha256 TEXT NOT NULL CHECK(length(base_policy_sha256)=64 AND base_policy_sha256 NOT GLOB '*[^0-9a-f]*'),
 approval_sha256 TEXT NOT NULL CHECK(length(approval_sha256)=64 AND approval_sha256 NOT GLOB '*[^0-9a-f]*'),
 notice_version TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TRIGGER IF NOT EXISTS rights_case_anonymous_policy_binding BEFORE INSERT ON rights_case_anonymous_policies
BEGIN
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM rights_cases c JOIN rights_ticket_meta m ON m.case_id=c.case_id WHERE c.case_id=NEW.case_id AND c.policy_sha256=NEW.base_policy_sha256 AND c.notice_version=NEW.notice_version AND c.type IN ('record_report','staff_report') AND c.applicant_user_id IS NULL AND m.supervision=1) THEN RAISE(ABORT,'invalid anonymous case policy binding') END;
END;
CREATE TRIGGER IF NOT EXISTS rights_case_anonymous_policy_immutable BEFORE UPDATE ON rights_case_anonymous_policies
BEGIN SELECT RAISE(ABORT,'immutable anonymous case policy binding'); END;
CREATE TRIGGER IF NOT EXISTS rights_case_anonymous_policy_no_detach BEFORE DELETE ON rights_case_anonymous_policies WHEN EXISTS(SELECT 1 FROM rights_cases WHERE case_id=OLD.case_id)
BEGIN SELECT RAISE(ABORT,'anonymous policy binding follows case lifetime'); END;
