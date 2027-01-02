import { recordSecurityEvent } from "./security-events.js";
export const SESSION_COOKIE = "__Host-history-session";
const seconds = () => Math.floor(Date.now() / 1000);
export const isUnifiedAuthEnabled = (env) =>
  env.AUTH_UNIFIED_ENABLED === "true";
const forcedAuthPolicy = (env) =>
  isUnifiedAuthEnabled(env) || env.AUTH_POLICY_ENFORCEMENT_ENABLED === "true";
export async function authPolicyEnforced(env, persistedMarker) {
  if (forcedAuthPolicy(env)) return true;
  if (persistedMarker !== undefined) return persistedMarker !== "0";
  const migrated = await env.DB.prepare(
    "SELECT config_value FROM system_config WHERE config_key=?",
  )
    .bind("auth_policy_migrated")
    .first();
  return (
    migrated !== null &&
    migrated.config_value !== undefined &&
    migrated.config_value !== "0"
  );
}
// The voluntary stage extends session lifecycle only, never the existing new-password policy.
// A durable started marker cannot be cleared by closing new credential enrollment.
export async function voluntaryPasskeyStage(env) {
  if (!env?.DB) return { active: false, enrollmentOpen: false };
  const row = await env.DB.prepare(
    `SELECT
    MAX(CASE WHEN config_key='auth_voluntary_passkeys_started' THEN config_value END) AS started,
    MAX(CASE WHEN config_key='auth_voluntary_passkeys_enrollment' THEN config_value END) AS enrollment,
    MAX(CASE WHEN config_key='auth_voluntary_passkeys_decision' THEN config_value END) AS decision
    FROM system_config WHERE config_key IN ('auth_voluntary_passkeys_started','auth_voluntary_passkeys_enrollment','auth_voluntary_passkeys_decision')`,
  ).first();
  const active = row?.started === "1";
  return {
    active,
    enrollmentOpen:
      active &&
      row?.enrollment === "open" &&
      typeof row?.decision === "string" &&
      row.decision.trim().length > 0,
  };
}
export async function voluntaryTotpStage(env) {
  if (!env?.DB) return { active: false, enrollmentOpen: false };
  const row = await env.DB.prepare(
    `SELECT
    MAX(CASE WHEN config_key='auth_voluntary_totp_started' THEN config_value END) AS started,
    MAX(CASE WHEN config_key='auth_voluntary_totp_enrollment' THEN config_value END) AS enrollment,
    MAX(CASE WHEN config_key='auth_voluntary_totp_decision' THEN config_value END) AS decision
    FROM system_config WHERE config_key IN ('auth_voluntary_totp_started','auth_voluntary_totp_enrollment','auth_voluntary_totp_decision')`,
  ).first();
  const active = row?.started === "1";
  return {
    active,
    enrollmentOpen:
      row?.started === "1" &&
      row?.enrollment === "open" &&
      typeof row?.decision === "string" &&
      row.decision.trim().length > 0,
  };
}
// Read a consistent configuration for one immediate decision. The result is
// never cached: callers with independent admission, final issuance or policy
// checks still read separately. Only configuration is read, not factor state.
const inactiveStage = () => ({ active: false, enrollmentOpen: false });
function stageFromConfig(started, enrollment, decision) {
  const active = started === "1";
  return {
    active,
    enrollmentOpen:
      active &&
      enrollment === "open" &&
      typeof decision === "string" &&
      decision.trim().length > 0,
  };
}
function selectPasskeyStage(env, full, voluntary) {
  if (!full && voluntary.active)
    return {
      scope: "voluntary",
      table: "auth_voluntary_passkeys",
      available: true,
      enrollmentOpen: voluntary.enrollmentOpen,
    };
  const available = env.AUTH_PASSKEY_ENABLED === "true";
  return {
    scope: "global",
    table: "auth_passkeys",
    available,
    enrollmentOpen: available,
  };
}
export async function readAuthStageConfiguration(env) {
  if (!env?.DB) {
    if (!forcedAuthPolicy(env))
      throw new Error("Authentication configuration unavailable");
    return {
      passwordPolicy: true,
      recentVerificationAvailable: false,
      voluntaryPasskeys: inactiveStage(),
      voluntaryTotp: inactiveStage(),
      passkey: selectPasskeyStage(env, true, inactiveStage()),
    };
  }
  const row = await env.DB.prepare(
    `SELECT
      COUNT(CASE WHEN config_key='auth_policy_migrated' THEN 1 END) AS migrated_count,
      MAX(CASE WHEN config_key='auth_policy_migrated' THEN config_value END) AS migrated_value,
      MAX(CASE WHEN config_key='auth_voluntary_passkeys_started' THEN config_value END) AS passkey_started,
      MAX(CASE WHEN config_key='auth_voluntary_passkeys_enrollment' THEN config_value END) AS passkey_enrollment,
      MAX(CASE WHEN config_key='auth_voluntary_passkeys_decision' THEN config_value END) AS passkey_decision,
      MAX(CASE WHEN config_key='auth_voluntary_totp_started' THEN config_value END) AS totp_started,
      MAX(CASE WHEN config_key='auth_voluntary_totp_enrollment' THEN config_value END) AS totp_enrollment,
      MAX(CASE WHEN config_key='auth_voluntary_totp_decision' THEN config_value END) AS totp_decision,
      MAX(CASE WHEN config_key='auth_recent_verification_enabled' THEN config_value END) AS recent_enabled,
      MAX(CASE WHEN config_key='auth_recent_verification_guard_version' THEN config_value END) AS recent_guard_version
      FROM system_config WHERE config_key IN ('auth_recent_verification_enabled','auth_recent_verification_guard_version','auth_policy_migrated','auth_voluntary_passkeys_started','auth_voluntary_passkeys_enrollment','auth_voluntary_passkeys_decision','auth_voluntary_totp_started','auth_voluntary_totp_enrollment','auth_voluntary_totp_decision')`,
  ).first();
  // An aggregate SELECT must return one row even on a pre-migration empty
  // configuration. An unavailable/malformed response is not an inactive policy.
  if (!row || ![0, 1].includes(row.migrated_count))
    throw new Error("Authentication configuration unavailable");
  const passwordPolicy =
    forcedAuthPolicy(env) ||
    (row.migrated_count === 1 && row.migrated_value !== "0");
  const voluntaryPasskeys = stageFromConfig(
    row.passkey_started,
    row.passkey_enrollment,
    row.passkey_decision,
  );
  const voluntaryTotp = stageFromConfig(
    row.totp_started,
    row.totp_enrollment,
    row.totp_decision,
  );
  return {
    passwordPolicy,
    recentVerificationAvailable:
      row.recent_enabled === "1" && row.recent_guard_version === "1",
    voluntaryPasskeys,
    voluntaryTotp,
    passkey: selectPasskeyStage(env, passwordPolicy, voluntaryPasskeys),
  };
}
export async function centralSessionActive(
  env,
  persistedMarker,
  voluntaryMarker,
  voluntaryTotpMarker,
) {
  if (
    forcedAuthPolicy(env) ||
    (persistedMarker !== undefined && persistedMarker !== "0")
  )
    return true;
  // JWT validation already supplies all three markers from the same user read.
  if (persistedMarker !== undefined && voluntaryMarker === "1") return true;
  if (
    persistedMarker !== undefined &&
    voluntaryMarker !== undefined &&
    voluntaryTotpMarker !== undefined
  )
    return voluntaryTotpMarker === "1";
  if (!env?.DB) {
    // Preserve behavior for older callers with supplied markers and no binding.
    if (await authPolicyEnforced(env, persistedMarker)) return true;
    return voluntaryMarker === "1" || voluntaryTotpMarker === "1";
  }
  const stage = await readAuthStageConfiguration(env);
  return (
    (persistedMarker === undefined && stage.passwordPolicy) ||
    (voluntaryMarker === undefined
      ? stage.voluntaryPasskeys.active
      : voluntaryMarker === "1") ||
    (voluntaryTotpMarker === undefined
      ? stage.voluntaryTotp.active
      : voluntaryTotpMarker === "1")
  );
}
// Full/global policy is authoritative. No voluntary credential is silently promoted to it.
export async function passkeyCredentialStage(env) {
  if (!env?.DB || forcedAuthPolicy(env))
    return selectPasskeyStage(env, true, inactiveStage());
  return (await readAuthStageConfiguration(env)).passkey;
}
export function sameOriginMutation(request) {
  if (["GET", "HEAD", "OPTIONS"].includes(request.method)) return true;
  return request.headers.get("Origin") === new URL(request.url).origin;
}
export function cookieValue(request, name) {
  const entries = (request.headers.get("Cookie") || "")
    .split(";")
    .map((x) => x.trim())
    .filter((x) => x.startsWith(name + "="));
  return entries.length === 1 ? entries[0].slice(name.length + 1) : null;
}
export const clearCookie = (name = SESSION_COOKIE) =>
  `${name}=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0`;
export const makeCookie = (name, token, maxAge) =>
  `${name}=${token}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`;
export function randomSecret() {
  return [...crypto.getRandomValues(new Uint8Array(32))]
    .map((x) => x.toString(16).padStart(2, "0"))
    .join("");
}
export async function hashSecret(token) {
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(token),
  );
  return [...new Uint8Array(hash)]
    .map((x) => x.toString(16).padStart(2, "0"))
    .join("");
}
// Browser-supplied information is informational, never a security factor.
// Do not retain a raw user agent, version, IP address or inferred geography.
export function sessionDeviceLabel(request) {
  const ua = request?.headers?.get("User-Agent") || "";
  if (!ua || ua.length > 512) return null;
  const os = /(?:iPhone|iPad|iPod)/i.test(ua)
    ? "iOS"
    : /Android/i.test(ua)
      ? "Android"
      : /CrOS/i.test(ua)
        ? "ChromeOS"
        : /Windows NT/i.test(ua)
          ? "Windows"
          : /Macintosh|Mac OS X/i.test(ua)
            ? "macOS"
            : /Linux/i.test(ua)
              ? "Linux"
              : null;
  const browser = /(?:Edg|EdgA|EdgiOS|Edge)\//i.test(ua)
    ? "Edge"
    : /(?:OPR|Opera|OPiOS)\//i.test(ua)
      ? "Opera"
      : /(?:Firefox|FxiOS)\//i.test(ua)
        ? "Firefox"
        : /(?:Chrome|CriOS)\//i.test(ua)
          ? "Chrome"
          : /Chromium\//i.test(ua)
            ? "Chromium"
            : /Version\/[^ ]+.*Safari\//i.test(ua)
              ? "Safari"
              : null;
  return [os, browser].filter(Boolean).join(" · ") || null;
}

const sessionModel = (row) => ({
  id: row.id,
  authenticatedAt: row.authenticated_at,
  expiresAt: row.expires_at,
  methods: JSON.parse(row.methods),
  assurance: row.assurance,
  recentAuthAt: row.recent_auth_at,
  recentAuthAssurance: row.recent_auth_assurance,
  recentAuthPurpose: row.recent_auth_purpose,
  deviceLabel: row.device_label,
  lastSeenAt: row.last_seen_at,
});

export async function createInteractiveSession(
  env,
  request,
  { userId, sessionEpoch, methods, assurance },
) {
  if (!(await centralSessionActive(env)) || !sameOriginMutation(request))
    throw new Error("Authentication unavailable");
  const id = crypto.randomUUID(),
    token = randomSecret(),
    tokenHash = await hashSecret(token),
    createdAt = seconds();
  const maxAge = 24 * 60 * 60,
    expiresAt = createdAt + maxAge,
    idleExpiresAt = createdAt + 60 * 60;
  const row = await env.DB.prepare(
    `INSERT INTO auth_sessions(id,user_id,token_hash,session_epoch,methods,assurance,authenticated_at,last_seen_at,expires_at,idle_expires_at,created_at,device_label) SELECT ?,id,?,session_epoch,?,?,?,?,?,?,?,? FROM users WHERE id=? AND session_epoch=? AND is_active=1 AND deleted_at IS NULL RETURNING *`,
  )
    .bind(
      id,
      tokenHash,
      JSON.stringify(methods),
      assurance,
      createdAt,
      createdAt,
      expiresAt,
      idleExpiresAt,
      createdAt,
      sessionDeviceLabel(request),
      userId,
      sessionEpoch,
    )
    .first();
  if (!row) throw new Error("Invalid authentication state");
  await recordSecurityEvent(env, {
    userId,
    type: "session_created",
    sessionId: id,
  });
  return {
    cookie: makeCookie(SESSION_COOKIE, token, maxAge),
    session: sessionModel(row),
  };
}
export async function readInteractiveSession(request, env) {
  if (!(await centralSessionActive(env)) || !sameOriginMutation(request))
    return null;
  const token = cookieValue(request, SESSION_COOKIE);
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  const time = seconds();
  const row = await env.DB.prepare(
    `SELECT s.*, u.username,u.role,u.access_level,u.roster_exam_no,u.is_active,EXISTS(SELECT 1 FROM class_roster r WHERE r.exam_no=u.roster_exam_no AND r.bound_at IS NOT NULL AND r.revoked_at IS NULL) AS roster_verified FROM auth_sessions s JOIN users u ON u.id=s.user_id WHERE token_hash=? AND s.revoked_at IS NULL AND s.expires_at>? AND s.idle_expires_at>? AND u.is_active=1 AND u.deleted_at IS NULL AND s.session_epoch=u.session_epoch`,
  )
    .bind(await hashSecret(token), time, time)
    .first();
  if (!row) return null;
  if (
    JSON.parse(row.methods).includes("voluntary_passkey") &&
    (await authPolicyEnforced(env))
  )
    return null;
  const expected = request.headers.get("X-Expected-Session");
  if (expected && expected !== row.id) return null;
  if (row.last_seen_at < time - 60)
    await env.DB.prepare(
      `UPDATE auth_sessions SET last_seen_at=?,idle_expires_at=MIN(expires_at,?) WHERE id=? AND revoked_at IS NULL AND last_seen_at<?`,
    )
      .bind(time, time + 60 * 60, row.id, time - 60)
      .run();
  return {
    user: {
      id: row.user_id,
      username: row.username,
      role: row.role,
      access_level: row.access_level,
      roster_exam_no: row.roster_exam_no,
      roster_verified: row.roster_verified,
      is_active: row.is_active,
      session_epoch: row.session_epoch,
    },
    session: sessionModel(row),
    credentialType: "interactive",
  };
}
export async function revokeInteractiveSession(env, { userId, sessionId }) {
  const row = await env.DB.prepare(
    `UPDATE auth_sessions SET revoked_at=? WHERE id=? AND user_id=? AND revoked_at IS NULL RETURNING id`,
  )
    .bind(seconds(), sessionId, userId)
    .first();
  if (!row) return false;
  await recordSecurityEvent(env, {
    userId,
    type: "session_revoked",
    sessionId,
  });
  return true;
}
export async function revokeOtherSessions(
  env,
  { userId, sessionId, sessionEpoch },
) {
  const at = seconds();
  if (!Number.isInteger(sessionEpoch)) return 0;
  const [current, user, others] = await env.DB.batch([
    env.DB.prepare(
      `UPDATE auth_sessions SET session_epoch=session_epoch+1 WHERE id=? AND user_id=? AND session_epoch=? AND revoked_at IS NULL AND expires_at>? AND idle_expires_at>? AND EXISTS(SELECT 1 FROM users WHERE id=? AND session_epoch=? AND is_active=1 AND deleted_at IS NULL)`,
    ).bind(sessionId, userId, sessionEpoch, at, at, userId, sessionEpoch),
    env.DB.prepare(
      `UPDATE users SET session_epoch=session_epoch+1 WHERE id=? AND session_epoch=? AND EXISTS(SELECT 1 FROM auth_sessions WHERE id=? AND user_id=? AND session_epoch=? AND revoked_at IS NULL)`,
    ).bind(userId, sessionEpoch, sessionId, userId, sessionEpoch + 1),
    env.DB.prepare(
      `UPDATE auth_sessions SET revoked_at=? WHERE user_id=? AND id<>? AND revoked_at IS NULL AND EXISTS(SELECT 1 FROM auth_sessions s JOIN users u ON s.user_id=u.id WHERE s.id=? AND s.user_id=? AND s.session_epoch=? AND u.session_epoch=s.session_epoch AND s.revoked_at IS NULL)`,
    ).bind(at, userId, sessionId, sessionId, userId, sessionEpoch + 1),
  ]);
  if (!current.meta.changes || !user.meta.changes)
    throw new Error("Authentication state changed");
  await recordSecurityEvent(env, {
    userId,
    type: "other_sessions_revoked",
    sessionId,
  });
  return Number(others.meta.changes);
}
