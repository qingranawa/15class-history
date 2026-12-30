-- Independent, additive recruitment retention metadata; no historical record
-- body, decision, existing expiry, or applicant evidence is changed by migration.
-- Active application expires_at is a review-due reminder, not an automatic purge.
CREATE TABLE IF NOT EXISTS recruitment_retention_policy (
  application_id TEXT PRIMARY KEY REFERENCES recruitment_applications(application_id) ON DELETE CASCADE,
  period_seconds INTEGER NOT NULL CHECK(period_seconds BETWEEN 86400 AND 315360000),
  initial_review_due_at INTEGER NOT NULL
);
INSERT OR IGNORE INTO recruitment_retention_policy(application_id,period_seconds,initial_review_due_at)
SELECT application_id,MIN(315360000,MAX(86400,expires_at-created_at)),expires_at
FROM recruitment_applications;
CREATE TRIGGER IF NOT EXISTS recruitment_retention_on_intake
AFTER INSERT ON recruitment_applications
BEGIN
  INSERT OR IGNORE INTO recruitment_retention_policy(application_id,period_seconds,initial_review_due_at)
  VALUES(NEW.application_id,MIN(315360000,MAX(86400,NEW.expires_at-NEW.created_at)),NEW.expires_at);
END;
CREATE TRIGGER IF NOT EXISTS recruitment_retention_on_disposition
AFTER UPDATE OF status ON recruitment_applications
WHEN OLD.status<>NEW.status
BEGIN
  UPDATE recruitment_applications
  SET expires_at=CASE
    WHEN NEW.status IN ('accepted','rejected','withdrawn')
      AND OLD.status NOT IN ('accepted','rejected','withdrawn')
    THEN NEW.updated_at+(SELECT period_seconds FROM recruitment_retention_policy WHERE application_id=NEW.application_id)
    WHEN NEW.status NOT IN ('accepted','rejected','withdrawn')
      AND OLD.status IN ('accepted','rejected','withdrawn')
    THEN (SELECT initial_review_due_at FROM recruitment_retention_policy WHERE application_id=NEW.application_id)
    ELSE OLD.expires_at
  END
  WHERE application_id=NEW.application_id;
  UPDATE recruitment_guardian_grants
  SET retirement_at=(SELECT expires_at FROM recruitment_applications WHERE application_id=NEW.application_id)
  WHERE grant_id=NEW.guardian_grant_id;
END;
