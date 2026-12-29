-- JWT 会话世代、登录限流桶，以及幂等日志失败态。
-- 执行方式: npx wrangler d1 execute 15class-history-db --file=./migration-auth-session-hardening.sql
-- 一次性迁移：执行前核对 session_epoch 未存在、editorial_mutations_new 未存在，并保留经核验的回滚点。
-- 不得直接重跑或通过忽略插入错误继续；须核对原表行数、内容、外键和最终表结构。

ALTER TABLE users ADD COLUMN session_epoch INTEGER NOT NULL DEFAULT 0 CHECK (session_epoch >= 0);

CREATE TABLE IF NOT EXISTS auth_rate_limits (
    bucket TEXT PRIMARY KEY NOT NULL,
    count INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_auth_rate_limits_expiry ON auth_rate_limits(expires_at);

CREATE TABLE editorial_mutations_new (
    actor_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    idempotency_key TEXT NOT NULL CHECK (length(idempotency_key) BETWEEN 16 AND 128),
    request_hash TEXT NOT NULL,
    owner_token TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('processing', 'completed', 'failed')),
    response_status INTEGER,
    response_body TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    completed_at TEXT,
    PRIMARY KEY(actor_user_id, idempotency_key),
    CHECK ((state = 'processing' AND response_status IS NULL AND response_body IS NULL) OR
           (state = 'completed' AND response_status BETWEEN 100 AND 599 AND response_body IS NOT NULL) OR
           (state = 'failed' AND response_status IS NULL AND response_body IS NULL))
);
INSERT INTO editorial_mutations_new
  (actor_user_id, idempotency_key, request_hash, owner_token, state, response_status, response_body, created_at, completed_at)
SELECT actor_user_id, idempotency_key, request_hash, owner_token, state, response_status, response_body, created_at, completed_at
FROM editorial_mutations;
DROP TABLE editorial_mutations;
ALTER TABLE editorial_mutations_new RENAME TO editorial_mutations;
CREATE INDEX IF NOT EXISTS idx_editorial_mutations_created ON editorial_mutations(created_at);
