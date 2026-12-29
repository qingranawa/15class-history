
-- Additive workflow extension. Never rewrite or delete historical application rows.
CREATE TABLE IF NOT EXISTS recruitment_application_workflow (
 application_id TEXT PRIMARY KEY REFERENCES recruitment_applications(application_id) ON DELETE CASCADE,
 owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
 assigned_to INTEGER REFERENCES users(id) ON DELETE SET NULL,
 workflow_status TEXT NOT NULL DEFAULT 'pending' CHECK(workflow_status IN ('pending','reviewing','supplement','contact','accepted','rejected','withdrawn')),
 private_cipher TEXT,
 updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_recruitment_workflow_owner ON recruitment_application_workflow(owner_id,application_id);
CREATE INDEX IF NOT EXISTS idx_recruitment_workflow_status ON recruitment_application_workflow(workflow_status,application_id);
CREATE TABLE IF NOT EXISTS recruitment_workflow_messages (
 id TEXT PRIMARY KEY,
 application_id TEXT NOT NULL REFERENCES recruitment_applications(application_id) ON DELETE CASCADE,
 kind TEXT NOT NULL CHECK(kind IN ('feedback','supplement_request','supplement','contact','decision')),
 cipher TEXT NOT NULL,
 created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_recruitment_workflow_messages ON recruitment_workflow_messages(application_id,created_at,id);
CREATE TABLE IF NOT EXISTS recruitment_workflow_mutations (
 application_id TEXT NOT NULL REFERENCES recruitment_applications(application_id) ON DELETE CASCADE,
 actor_key TEXT NOT NULL, key_hash TEXT NOT NULL, request_hash TEXT NOT NULL,
 created_at INTEGER NOT NULL,
 PRIMARY KEY(application_id,actor_key,key_hash)
);
-- Legacy review and verified guardian-withdrawal paths retain one authoritative
-- status; withdrawn applications lose all encrypted personal fields/messages.
CREATE TRIGGER IF NOT EXISTS recruitment_workflow_sync_status
AFTER UPDATE OF status ON recruitment_applications
WHEN OLD.status<>NEW.status
BEGIN
 UPDATE recruitment_application_workflow SET workflow_status=NEW.status,updated_at=NEW.updated_at,
 private_cipher=CASE WHEN NEW.status='withdrawn' THEN NULL ELSE private_cipher END
 WHERE application_id=NEW.application_id;
 DELETE FROM recruitment_workflow_messages WHERE application_id=NEW.application_id AND NEW.status='withdrawn';
END;
-- Project owner explicitly approved the initial four application roles. Apply
-- once, preserve later role closures and every approved descriptive field.
CREATE TABLE IF NOT EXISTS recruitment_workflow_migration_state (
 name TEXT PRIMARY KEY
);
CREATE TRIGGER IF NOT EXISTS recruitment_workflow_initialize_roles
AFTER INSERT ON recruitment_workflow_migration_state
WHEN NEW.name='initial-four-recruiting-roles-v1'
BEGIN
 -- Abort the marker insertion itself if existing configuration is malformed.
 SELECT CASE WHEN NOT EXISTS (
   SELECT 1 FROM recruitment_config c WHERE c.id=1 AND CASE
   WHEN c.roles_json IS NULL OR trim(c.roles_json)='' THEN 1
   WHEN NOT json_valid(c.roles_json) THEN 0
   WHEN json_type(c.roles_json)<>'array' THEN 0
   WHEN json_array_length(c.roles_json)=0 THEN 1
   WHEN json_array_length(c.roles_json)<>4 THEN 0
   ELSE
    (SELECT COUNT(DISTINCT json_extract(value,'$.id'))=4 FROM json_each(c.roles_json))
    AND NOT EXISTS(SELECT 1 FROM json_each(c.roles_json) AS r WHERE CASE
      WHEN r.type<>'object' THEN 1
      WHEN COALESCE(json_extract(r.value,'$.id'),'') NOT IN ('collector','writer','reviewer','publicity') THEN 1
      WHEN COALESCE(json_extract(r.value,'$.name'),'')<>CASE json_extract(r.value,'$.id') WHEN 'collector' THEN '执书委员' WHEN 'writer' THEN '执笔委员' WHEN 'reviewer' THEN '审定委员' WHEN 'publicity' THEN '宣传委员' END THEN 1
      WHEN COALESCE(json_extract(r.value,'$.status'),'') NOT IN ('recruiting','paused','closed','pending') THEN 1
      WHEN COALESCE(json_type(r.value,'$.description'),'')<>'text' OR length(trim(json_extract(r.value,'$.description')))<1 OR length(json_extract(r.value,'$.description'))>400 THEN 1
      WHEN COALESCE(json_type(r.value,'$.collaboration'),'')<>'text' OR length(json_extract(r.value,'$.collaboration'))>300 THEN 1
      WHEN COALESCE(json_type(r.value,'$.workload'),'') NOT IN ('text','null') OR length(json_extract(r.value,'$.workload'))>100 THEN 1
      WHEN COALESCE(json_type(r.value,'$.duties'),'')<>'array' OR COALESCE(json_type(r.value,'$.requirements'),'')<>'array' THEN 1
      WHEN json_array_length(r.value,'$.duties')>8 OR json_array_length(r.value,'$.requirements')>8 THEN 1
      WHEN EXISTS(SELECT 1 FROM json_each(r.value,'$.duties') WHERE type<>'text' OR length(trim(value))<1 OR length(value)>200) OR EXISTS(SELECT 1 FROM json_each(r.value,'$.requirements') WHERE type<>'text' OR length(trim(value))<1 OR length(value)>200) THEN 1
      WHEN EXISTS(SELECT 1 FROM json_each(r.value) WHERE key NOT IN ('id','name','description','duties','requirements','collaboration','workload','status')) THEN 1
      ELSE 0 END)
   END
 ) THEN RAISE(ABORT,'invalid existing recruitment roles configuration') END;
 UPDATE recruitment_config
 SET roles_json=CASE
   WHEN roles_json IS NULL OR trim(roles_json)='' THEN '[{"id":"collector","name":"执书委员","description":"整理用户投稿，管理编纂素材。","duties":["整理投稿及编纂素材"],"requirements":[],"collaboration":"具体职责及任免依现行制度与委员会决定（宪章第二十二至二十五条）。","workload":null,"status":"recruiting"},{"id":"writer","name":"执笔委员","description":"编写史事稿件，整理史料并提交审核。","duties":["整理史料、撰写稿件并提交审核"],"requirements":[],"collaboration":"具体职责及任免依现行制度与委员会决定（宪章第二十二至二十五条）。","workload":null,"status":"recruiting"},{"id":"reviewer","name":"审定委员","description":"核查稿件，审查事实及内容质量。","duties":["核查稿件事实及内容质量"],"requirements":[],"collaboration":"具体职责及任免依现行制度与委员会决定（宪章第二十二至二十五条）。","workload":null,"status":"recruiting"},{"id":"publicity","name":"宣传委员","description":"班史宣传与班级文化交流（宪章所列职务）。","duties":["开展班史宣传及文化交流"],"requirements":[],"collaboration":"具体职责及任免依现行制度与委员会决定（宪章第二十二至二十五条）。","workload":null,"status":"recruiting"}]'
   WHEN json_array_length(roles_json)=0 THEN '[{"id":"collector","name":"执书委员","description":"整理用户投稿，管理编纂素材。","duties":["整理投稿及编纂素材"],"requirements":[],"collaboration":"具体职责及任免依现行制度与委员会决定（宪章第二十二至二十五条）。","workload":null,"status":"recruiting"},{"id":"writer","name":"执笔委员","description":"编写史事稿件，整理史料并提交审核。","duties":["整理史料、撰写稿件并提交审核"],"requirements":[],"collaboration":"具体职责及任免依现行制度与委员会决定（宪章第二十二至二十五条）。","workload":null,"status":"recruiting"},{"id":"reviewer","name":"审定委员","description":"核查稿件，审查事实及内容质量。","duties":["核查稿件事实及内容质量"],"requirements":[],"collaboration":"具体职责及任免依现行制度与委员会决定（宪章第二十二至二十五条）。","workload":null,"status":"recruiting"},{"id":"publicity","name":"宣传委员","description":"班史宣传与班级文化交流（宪章所列职务）。","duties":["开展班史宣传及文化交流"],"requirements":[],"collaboration":"具体职责及任免依现行制度与委员会决定（宪章第二十二至二十五条）。","workload":null,"status":"recruiting"}]'
   ELSE (SELECT json_group_array(json(json_set(value,'$.status','recruiting'))) FROM json_each(recruitment_config.roles_json))
   END,
   revision=revision+1,updated_at=datetime('now')
 WHERE id=1;
END;
INSERT OR IGNORE INTO recruitment_workflow_migration_state(name) VALUES ('initial-four-recruiting-roles-v1');
