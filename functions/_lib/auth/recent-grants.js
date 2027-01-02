// Optional, server-only, fixed-window proof for account metadata. This module
// never issues an interactive session or substitutes a proof for another purpose.
export const metadataScope = "account_metadata";
const seconds = () => Math.floor(Date.now() / 1000);
const enabledSQL = `EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_enabled' AND config_value='1') AND EXISTS(SELECT 1 FROM system_config WHERE config_key='auth_recent_verification_guard_version' AND config_value='1')`;
export async function recentGrantsEnabled(env) {
  const row = await env.DB.prepare(
    `SELECT CASE WHEN ${enabledSQL} THEN 1 ELSE 0 END AS enabled`,
  ).first();
  return row?.enabled === 1;
}
const liveSQL = `s.revoked_at IS NULL AND s.expires_at>? AND s.idle_expires_at>? AND u.is_active=1 AND u.deleted_at IS NULL AND u.session_epoch=s.session_epoch`;
const matchingSQL = `g.session_id=? AND g.user_id=? AND g.scope='account_metadata' AND g.generation=? AND g.session_epoch=? AND g.security_credential_version=? AND s.session_epoch=g.session_epoch AND u.security_credential_version=g.security_credential_version`;
const matching = (context) => [
  context.sessionId,
  context.userId,
  context.generation,
  context.epoch,
  context.version,
];
const join = `auth_recent_grants g JOIN auth_sessions s ON s.id=g.session_id AND s.user_id=g.user_id JOIN users u ON u.id=g.user_id`;
export async function captureRecentContext(env, userId, sessionId) {
  if (!(await recentGrantsEnabled(env))) return null;
  const at = seconds();
  await env.DB.prepare(
    `INSERT INTO auth_recent_grants(session_id,user_id,scope,session_epoch,security_credential_version) SELECT s.id,s.user_id,'account_metadata',s.session_epoch,u.security_credential_version FROM auth_sessions s JOIN users u ON s.user_id=u.id WHERE s.id=? AND u.id=? AND ${liveSQL} AND ${enabledSQL} ON CONFLICT(session_id,scope) DO NOTHING`,
  )
    .bind(sessionId, userId, at, at)
    .run();
  const row = await env.DB.prepare(
    `SELECT g.generation,g.session_epoch,g.security_credential_version FROM ${join} WHERE g.session_id=? AND g.user_id=? AND g.scope='account_metadata' AND s.session_epoch=g.session_epoch AND u.security_credential_version=g.security_credential_version AND ${liveSQL} AND ${enabledSQL}`,
  )
    .bind(sessionId, userId, at, at)
    .first();
  if (!row) return null;
  return {
    sessionId,
    userId,
    generation: row.generation,
    epoch: row.session_epoch,
    version: row.security_credential_version,
  };
}
export async function recentContextLive(env, context) {
  if (!context) return false;
  const at = seconds();
  return Boolean(
    await env.DB.prepare(
      `SELECT 1 AS valid FROM ${join} WHERE ${matchingSQL} AND ${liveSQL} AND ${enabledSQL}`,
    )
      .bind(...matching(context), at, at)
      .first(),
  );
}
export async function storeSeparateProof(
  env,
  context,
  { purpose, assurance, at },
) {
  if (!context) return false;
  return Boolean(
    await env.DB.prepare(
      `UPDATE auth_sessions SET recent_auth_at=?,recent_auth_purpose=?,recent_auth_assurance=? WHERE id=? AND user_id=? AND EXISTS(SELECT 1 FROM ${join} WHERE ${matchingSQL} AND ${liveSQL} AND ${enabledSQL}) RETURNING id`,
    )
      .bind(
        at,
        purpose,
        assurance,
        context.sessionId,
        context.userId,
        ...matching(context),
        at,
        at,
      )
      .first(),
  );
}
export async function issueMetadataGrant(
  env,
  context,
  { method, assurance, at },
) {
  if (!context) return false;
  // Existing active grants are immutable until expiry or explicit termination.
  const result = await env.DB.prepare(
    `UPDATE auth_recent_grants SET status='active',proof_method=?,proof_assurance=?,verified_at=?,expires_at=? WHERE session_id=? AND user_id=? AND scope='account_metadata' AND (status<>'active' OR expires_at<=?) AND EXISTS(SELECT 1 FROM ${join} WHERE ${matchingSQL} AND ${liveSQL} AND ${enabledSQL}) RETURNING session_id`,
  )
    .bind(
      method,
      assurance,
      at,
      at + 900,
      context.sessionId,
      context.userId,
      at,
      ...matching(context),
      at,
      at,
    )
    .first();
  if (result) return true;
  return Boolean(
    await env.DB.prepare(
      `SELECT 1 AS valid FROM ${join} WHERE ${matchingSQL} AND ${liveSQL} AND ${enabledSQL} AND g.status='active' AND g.verified_at<=? AND g.expires_at>?`,
    )
      .bind(...matching(context), at, at, at, at)
      .first(),
  );
}
function adequate(assurance, method, policy) {
  return (
    (!policy.staffStrongRequired || assurance === "phishing_resistant") &&
    (!policy.totpEnabled || assurance !== "single") &&
    !(
      method === "voluntary_passkey" &&
      (policy.staffStrongRequired || policy.totpScope === "global")
    )
  );
}
export async function readMetadataGrant(env, auth, policy) {
  if (!(await recentGrantsEnabled(env))) return null;
  const at = seconds();
  const row = await env.DB.prepare(
    `SELECT g.* FROM ${join} WHERE g.session_id=? AND g.user_id=? AND g.scope='account_metadata' AND s.session_epoch=g.session_epoch AND u.security_credential_version=g.security_credential_version AND ${liveSQL} AND ${enabledSQL}`,
  )
    .bind(auth.session.id, auth.user.id, at, at)
    .first();
  if (
    !row ||
    row.status !== "active" ||
    row.verified_at > at ||
    row.expires_at <= at ||
    !adequate(row.proof_assurance, row.proof_method, policy)
  )
    return null;
  return {
    sessionId: auth.session.id,
    userId: auth.user.id,
    generation: row.generation,
    epoch: row.session_epoch,
    version: row.security_credential_version,
  };
}
export async function recentVerificationStatus(env, auth, policy) {
  if (!(await recentGrantsEnabled(env))) return null;
  const at = seconds();
  const row = await env.DB.prepare(
    `SELECT g.status,g.verified_at,g.expires_at,g.proof_assurance,g.proof_method FROM ${join} WHERE g.session_id=? AND g.user_id=? AND g.scope='account_metadata' AND s.session_epoch=g.session_epoch AND u.security_credential_version=g.security_credential_version AND ${liveSQL} AND ${enabledSQL}`,
  )
    .bind(auth.session.id, auth.user.id, at, at)
    .first();
  let status = row?.status ?? "inactive";
  if (status === "active") {
    if (row.verified_at > at) status = "invalidated";
    else if (row.expires_at <= at) status = "expired";
    else if (!adequate(row.proof_assurance, row.proof_method, policy))
      status = "invalidated";
  }
  return {
    status,
    serverNow: at,
    verifiedAt: row?.verified_at ?? null,
    expiresAt: row?.expires_at ?? null,
    assurance: row?.proof_assurance ?? null,
    reusableScopeIds: status === "active" ? [metadataScope] : [],
  };
}
export async function terminateRecentGrant(env, auth) {
  const context = await captureRecentContext(
    env,
    auth.user.id,
    auth.session.id,
  );
  if (!context) return false;
  const at = seconds();
  const [ended] = await env.DB.batch([
    env.DB.prepare(
      `UPDATE auth_recent_grants SET generation=generation+1,status='terminated',proof_method=NULL,proof_assurance=NULL,verified_at=NULL,expires_at=NULL WHERE session_id=? AND user_id=? AND scope='account_metadata' AND EXISTS(SELECT 1 FROM ${join} WHERE ${matchingSQL} AND ${liveSQL} AND ${enabledSQL}) RETURNING session_id`,
    ).bind(context.sessionId, context.userId, ...matching(context), at, at),
    env.DB.prepare(
      `UPDATE auth_sessions SET recent_auth_at=NULL,recent_auth_purpose=NULL,recent_auth_assurance=NULL WHERE id=? AND user_id=? AND changes()=1`,
    ).bind(context.sessionId, context.userId),
  ]);
  return ended.results?.length === 1;
}
// Only the final metadata update consumes this predicate, never a high-risk route.
export function metadataRenameGuard(context, at) {
  return {
    // Request-side time remains a conservative check. D1 also evaluates its
    // own UTC time inside the final write statement, after any queue delay.
    sql: `EXISTS(SELECT 1 FROM ${join} WHERE ${matchingSQL} AND ${liveSQL} AND ${enabledSQL} AND g.status='active' AND g.verified_at<=? AND g.expires_at>? AND s.expires_at>unixepoch('now') AND s.idle_expires_at>unixepoch('now') AND g.verified_at<=unixepoch('now') AND g.expires_at>unixepoch('now'))`,
    values: [...matching(context), at, at, at, at],
  };
}

export function separateRenameGuard(context, at, assurance) {
  return {
    sql: `EXISTS(SELECT 1 FROM ${join} WHERE ${matchingSQL} AND ${liveSQL} AND ${enabledSQL} AND s.recent_auth_purpose='credential_change' AND s.recent_auth_at>=? AND s.recent_auth_assurance=?)`,
    values: [...matching(context), at, at, at - 300, assurance],
  };
}
