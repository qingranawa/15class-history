import { generateSecret, generateURI, verify } from "otplib";
import { jsonResponse, parseBody } from "../utils.js";
import {
  completeVerifiedAuthentication,
  getPendingAuthentication,
  requireRecentAuthentication,
} from "./session-policy.js";
import {
  createAuthTransaction,
  getAuthTransaction,
  consumeAuthTransaction,
} from "./transactions.js";
import {
  sameOriginMutation,
  isUnifiedAuthEnabled,
  cookieValue,
  hashSecret,
} from "./session-store.js";
import { recordSecurityEvent } from "./security-events.js";
import {
  nowSeconds,
  randomHex,
  seal,
  open,
  digest,
  keyConfigured,
  takeFactorRate,
  failure,
} from "./factor-primitives.js";

const scope = "credential_change";
const pendingCookie = "__Host-history-auth-pending";
export const recoveryAvailable = (env) =>
  isUnifiedAuthEnabled(env) &&
  keyConfigured(env) &&
  env.AUTH_RECOVERY_REBIND_ENABLED === "true";
export const totpAvailable = (env) =>
  isUnifiedAuthEnabled(env) &&
  env.AUTH_TOTP_ENABLED === "true" &&
  keyConfigured(env);
const getTotp = (env, userId) =>
  env.DB.prepare(
    "SELECT * FROM auth_totp WHERE user_id=? AND revoked_at IS NULL",
  )
    .bind(userId)
    .first();
const invalid = () => failure("验证未通过", 401, "INVALID_FACTOR");
async function recent(request, env) {
  return requireRecentAuthentication(request, env, scope);
}
const recentFailure = (r) =>
  failure(r.error, r.status || 401, "REAUTH_REQUIRED");

async function recoverySet(env, userId, credential = null, returning = false) {
  const recoveryCodes = Array.from({ length: 10 }, () => randomHex(16));
  const expected = [];
  const statements = await Promise.all(
    recoveryCodes.map(async (code, index) => {
      const id = randomHex(16);
      const hash = await digest(env, "recovery:" + userId, code);
      if (returning) expected[index] = { id, user_id: userId, code_hash: hash };
      const sql = credential
        ? "INSERT INTO auth_recovery_codes(id,user_id,code_hash,created_at) SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM auth_totp WHERE user_id=? AND encrypted_secret=? AND revoked_at IS NULL)"
        : "INSERT INTO auth_recovery_codes(id,user_id,code_hash,created_at) VALUES (?,?,?,?)";
      return env.DB.prepare(
        sql + (returning ? " RETURNING id,user_id,code_hash" : ""),
      ).bind(
        id,
        userId,
        hash,
        nowSeconds(),
        ...(credential ? [userId, credential] : []),
      );
    }),
  );
  return { recoveryCodes, statements, expected };
}

async function setup(request, env) {
  if (!totpAvailable(env))
    return failure("动态验证码暂不可用", 403, "NOT_CONFIGURED");
  const auth = await recent(request, env);
  if (auth.error) return recentFailure(auth);
  if (await getTotp(env, auth.user.id))
    return failure("请先停用原动态验证码", 409, "ALREADY_ENABLED");
  const secret = generateSecret();
  const encrypted = await seal(env, "totp:" + auth.user.id, secret);
  const transaction = await createAuthTransaction(env, {
    userId: auth.user.id,
    sessionId: auth.session.id,
    purpose: "totp_setup",
    method: "totp",
    challenge: encrypted,
    expiresInSeconds: 300,
  });
  return jsonResponse({
    ...transaction,
    otpAuthUri: generateURI({
      issuer: "十五班史记",
      label: auth.user.username,
      secret,
    }),
    manualKey: secret,
  });
}

async function enable(request, env, body) {
  if (!totpAvailable(env))
    return failure("动态验证码暂不可用", 403, "NOT_CONFIGURED");
  const auth = await recent(request, env);
  if (auth.error) return recentFailure(auth);
  if (!(await takeFactorRate(env, "totp-enroll", String(auth.user.id), 8)))
    return failure("请稍后重试", 429, "RATE_LIMITED");
  const input = {
    transactionId: body?.transactionId,
    userId: auth.user.id,
    sessionId: auth.session.id,
    purpose: "totp_setup",
    method: "totp",
  };
  const transaction = await getAuthTransaction(env, input);
  if (!transaction || !/^\d{6}$/.test(body?.code || "")) return invalid();
  const secret = await open(env, "totp:" + auth.user.id, transaction.challenge);
  const verified = await verify({
    secret,
    token: body.code,
    epochTolerance: 30,
  });
  if (!verified.valid) return invalid();
  if (!(await consumeAuthTransaction(env, input))) return invalid();
  const set = await recoverySet(env, auth.user.id, transaction.challenge, true);
  // Only an inactive credential can be replaced. A duplicate setup must not
  // replace an already enabled authenticator or regenerate recovery codes.
  const inserted = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO auth_totp(user_id,encrypted_secret,key_version,enabled_at,last_verified_step,revoked_at) VALUES (?,?,'v1',?,?,NULL)
      ON CONFLICT(user_id) DO UPDATE SET encrypted_secret=excluded.encrypted_secret,key_version='v1',enabled_at=excluded.enabled_at,last_verified_step=excluded.last_verified_step,revoked_at=NULL WHERE auth_totp.revoked_at IS NOT NULL
      RETURNING user_id,encrypted_secret,key_version,last_verified_step`,
    ).bind(
      auth.user.id,
      transaction.challenge,
      nowSeconds(),
      verified.timeStep,
    ),
    env.DB.prepare(
      "DELETE FROM auth_recovery_codes WHERE user_id=? AND EXISTS(SELECT 1 FROM auth_totp WHERE user_id=? AND encrypted_secret=? AND revoked_at IS NULL)",
    ).bind(auth.user.id, auth.user.id, transaction.challenge),
    ...set.statements,
  ]);
  // D1 counts trigger writes in meta.changes. Only actual rows returned by
  // this constrained batch identify the newly enrolled credential and codes.
  const invalidResult = () =>
    failure("认证状态保存失败", 500, "TOTP_ENROLLMENT_RESULT_INVALID");
  if (!Array.isArray(inserted) || inserted.length !== 12)
    return invalidResult();
  const [credentialResult, deleted, ...codeResults] = inserted;
  if (
    !Array.isArray(credentialResult?.results) ||
    !Number.isInteger(deleted?.meta?.changes) ||
    deleted.meta.changes < 0 ||
    (deleted.results !== undefined &&
      deleted.results !== null &&
      (!Array.isArray(deleted.results) || deleted.results.length !== 0)) ||
    codeResults.some((result) => !Array.isArray(result?.results))
  )
    return invalidResult();
  if (credentialResult.results.length === 0) {
    if (
      deleted.meta.changes !== 0 ||
      codeResults.some((result) => result.results.length !== 0)
    )
      return invalidResult();
    return failure("动态验证码已启用", 409, "ALREADY_ENABLED");
  }
  const row = credentialResult.results[0];
  if (
    credentialResult.results.length !== 1 ||
    row?.user_id !== auth.user.id ||
    row.encrypted_secret !== transaction.challenge ||
    row.key_version !== "v1" ||
    row.last_verified_step !== verified.timeStep ||
    codeResults.some((result, index) => {
      const code = result.results[0];
      const expected = set.expected[index];
      return (
        result.results.length !== 1 ||
        code?.id !== expected.id ||
        code.user_id !== expected.user_id ||
        code.code_hash !== expected.code_hash
      );
    })
  )
    return invalidResult();
  await recordSecurityEvent(env, {
    userId: auth.user.id,
    type: "totp_enabled",
    sessionId: auth.session.id,
    method: "totp",
  });
  return jsonResponse({ ok: true, recoveryCodes: set.recoveryCodes });
}

async function verifyPending(request, env, body, method) {
  if (!keyConfigured(env))
    return failure("认证方式暂时不可用", 403, "NOT_CONFIGURED");
  if (typeof body?.transactionId !== "string") return invalid();
  const pending = await getPendingAuthentication(
    env,
    request,
    body.transactionId,
  );
  if (
    !pending ||
    !(await takeFactorRate(env, "mfa-verify", String(pending.user_id), 8))
  )
    return invalid();
  if (method === "recovery_code")
    return verifyRecovery(request, env, body, pending);
  if (method === "totp") {
    if (!/^\d{6}$/.test(body.code || "")) return invalid();
    const credential = await getTotp(env, pending.user_id);
    if (!credential) return invalid();
    const secret = await open(
      env,
      "totp:" + pending.user_id,
      credential.encrypted_secret,
    );
    const result = await verify({
      secret,
      token: body.code,
      epochTolerance: 30,
      afterTimeStep: credential.last_verified_step,
    });
    if (!result.valid) return invalid();
    const consumed = await env.DB.prepare(
      "UPDATE auth_totp SET last_verified_step=? WHERE user_id=? AND revoked_at IS NULL AND encrypted_secret=? AND last_verified_step<?",
    )
      .bind(
        result.timeStep,
        pending.user_id,
        credential.encrypted_secret,
        result.timeStep,
      )
      .run();
    if (Number(consumed.meta?.changes) !== 1) return invalid();
  }
  return completeVerifiedAuthentication(env, request, {
    userId: pending.user_id,
    method,
    verifiedAt: nowSeconds(),
    userVerified: false,
    transactionId: body.transactionId,
    purpose: pending.purpose,
    reauthPurpose: pending.metadata?.reauthPurpose,
  });
}

// This proof is intentionally not a session, and no route outside the
// dedicated TOTP recovery endpoint accepts it. It is bound to the original
// password-verified browser and current account epoch.
async function recoveryProof(request, env, id, purpose) {
  if (!recoveryAvailable(env) || typeof id !== "string") return null;
  const binding = cookieValue(request, pendingCookie);
  if (!binding || !/^[a-f0-9]{64}$/.test(binding)) return null;
  const row = await env.DB.prepare(
    "SELECT user_id FROM auth_transactions WHERE id=? AND purpose=? AND method='recovery_code' AND expires_at>? AND consumed_at IS NULL",
  )
    .bind(id, purpose, nowSeconds())
    .first();
  if (!row) return null;
  const input = {
    transactionId: id,
    userId: row.user_id,
    purpose,
    method: "recovery_code",
  };
  const tx = await getAuthTransaction(env, input);
  if (!tx || tx.metadata?.binding !== (await hashSecret(binding))) return null;
  const user = await env.DB.prepare(
    "SELECT id,username,session_epoch FROM users WHERE id=? AND role='user' AND is_active=1 AND deleted_at IS NULL",
  )
    .bind(row.user_id)
    .first();
  if (!user || user.session_epoch !== tx.metadata.epoch) return null;
  const old = await getTotp(env, user.id);
  if (!old || old.encrypted_secret !== tx.metadata.oldCredential) return null;
  return { tx, input, user, old };
}
async function verifyRecovery(request, env, body, pending) {
  if (
    !recoveryAvailable(env) ||
    pending.purpose !== "login" ||
    pending.metadata?.primary !== "password"
  )
    return failure("该账户无法在线恢复", 403, "RECOVERY_POLICY_REQUIRED");
  if (!/^[a-f0-9]{32}$/.test(body.code || "")) return invalid();
  const user = await env.DB.prepare(
    "SELECT id,session_epoch FROM users WHERE id=? AND role='user' AND is_active=1 AND deleted_at IS NULL",
  )
    .bind(pending.user_id)
    .first();
  const old = user && (await getTotp(env, user.id));
  if (!user || !old || pending.metadata.epoch !== user.session_epoch)
    return invalid();
  const hash = await digest(env, "recovery:" + user.id, body.code);
  const used = await env.DB.prepare(
    "UPDATE auth_recovery_codes SET consumed_at=? WHERE user_id=? AND code_hash=? AND consumed_at IS NULL AND EXISTS(SELECT 1 FROM auth_totp WHERE user_id=? AND encrypted_secret=? AND revoked_at IS NULL)",
  )
    .bind(nowSeconds(), user.id, hash, user.id, old.encrypted_secret)
    .run();
  if (Number(used.meta?.changes) !== 1) return invalid();
  if (
    !(await consumeAuthTransaction(env, {
      transactionId: body.transactionId,
      userId: user.id,
      purpose: pending.purpose,
      method: "factor",
      sessionId: pending.session_id ?? undefined,
    }))
  )
    return invalid();
  const proof = await createAuthTransaction(env, {
    userId: user.id,
    purpose: "totp_recovery",
    method: "recovery_code",
    metadata: {
      binding: pending.metadata.binding,
      epoch: user.session_epoch,
      oldCredential: old.encrypted_secret,
    },
    expiresInSeconds: 300,
  });
  await recordSecurityEvent(env, {
    userId: user.id,
    type: "recovery_code_used",
    method: "recovery_code",
  });
  return jsonResponse({
    status: "requires_enrollment",
    ...proof,
    methods: ["totp"],
  });
}

async function recoverySetup(request, env, body) {
  const proof = await recoveryProof(
    request,
    env,
    body?.transactionId,
    "totp_recovery",
  );
  if (!proof || !(await consumeAuthTransaction(env, proof.input)))
    return invalid();
  const secret = generateSecret();
  const transaction = await createAuthTransaction(env, {
    userId: proof.user.id,
    purpose: "totp_recovery_setup",
    method: "recovery_code",
    challenge: await seal(env, "totp:" + proof.user.id, secret),
    metadata: proof.tx.metadata,
    expiresInSeconds: 300,
  });
  return jsonResponse({
    ...transaction,
    otpAuthUri: generateURI({
      issuer: "十五班史记",
      label: proof.user.username,
      secret,
    }),
    manualKey: secret,
  });
}
async function recoveryEnable(request, env, body) {
  const proof = await recoveryProof(
    request,
    env,
    body?.transactionId,
    "totp_recovery_setup",
  );
  if (
    !proof ||
    !/^\d{6}$/.test(body?.code || "") ||
    !(await takeFactorRate(
      env,
      "totp-recovery-enroll",
      String(proof.user.id),
      8,
    ))
  )
    return invalid();
  const cipher = proof.tx.challenge;
  const secret = await open(env, "totp:" + proof.user.id, cipher);
  const verified = await verify({
    secret,
    token: body.code,
    epochTolerance: 30,
  });
  if (!verified.valid || !(await consumeAuthTransaction(env, proof.input)))
    return invalid();
  const set = await recoverySet(env, proof.user.id, cipher);
  const at = nowSeconds();
  const changed = await env.DB.batch([
    env.DB.prepare(
      `UPDATE auth_totp SET encrypted_secret=?,key_version='v1',enabled_at=?,last_verified_step=?
      WHERE user_id=? AND encrypted_secret=? AND revoked_at IS NULL AND EXISTS(SELECT 1 FROM users WHERE id=? AND role='user' AND is_active=1 AND deleted_at IS NULL AND session_epoch=?)`,
    ).bind(
      cipher,
      at,
      verified.timeStep,
      proof.user.id,
      proof.old.encrypted_secret,
      proof.user.id,
      proof.user.session_epoch,
    ),
    env.DB.prepare(
      "UPDATE users SET session_epoch=session_epoch+1 WHERE id=? AND role='user' AND session_epoch=? AND EXISTS(SELECT 1 FROM auth_totp WHERE user_id=? AND encrypted_secret=? AND revoked_at IS NULL)",
    ).bind(proof.user.id, proof.user.session_epoch, proof.user.id, cipher),
    env.DB.prepare(
      "DELETE FROM auth_recovery_codes WHERE user_id=? AND EXISTS(SELECT 1 FROM auth_totp WHERE user_id=? AND encrypted_secret=? AND revoked_at IS NULL)",
    ).bind(proof.user.id, proof.user.id, cipher),
    ...set.statements,
  ]);
  if (
    Number(changed[0].meta?.changes) !== 1 ||
    Number(changed[1].meta?.changes) !== 1
  )
    return invalid();
  await recordSecurityEvent(env, {
    userId: proof.user.id,
    type: "totp_recovered",
    method: "recovery_code",
  });
  return jsonResponse({
    ok: true,
    recoveryCodes: set.recoveryCodes,
    reloginRequired: true,
  });
}

async function revoke(request, env) {
  const auth = await recent(request, env);
  if (auth.error) return recentFailure(auth);
  // Staff must not disable their existing strong factor without a verified
  // alternative; the central policy remains authoritative for all login paths.
  const alternate =
    auth.user.role === "user" ||
    (auth.session.assurance === "phishing_resistant" &&
      (await env.DB.prepare(
        "SELECT id FROM auth_passkeys WHERE user_id=? AND revoked_at IS NULL LIMIT 1",
      )
        .bind(auth.user.id)
        .first()));
  if (!alternate)
    return failure(
      "职员认证方式变更需保留强认证方式",
      403,
      "STRONG_FACTOR_REQUIRED",
    );
  await env.DB.batch([
    env.DB.prepare(
      "UPDATE auth_totp SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL",
    ).bind(nowSeconds(), auth.user.id),
    env.DB.prepare(
      "UPDATE auth_recovery_codes SET consumed_at=? WHERE user_id=? AND consumed_at IS NULL",
    ).bind(nowSeconds(), auth.user.id),
  ]);
  await recordSecurityEvent(env, {
    userId: auth.user.id,
    type: "totp_disabled",
    sessionId: auth.session.id,
    method: "totp",
  });
  return jsonResponse({ ok: true });
}

async function regenerate(request, env) {
  const auth = await recent(request, env);
  if (auth.error) return recentFailure(auth);
  if (!keyConfigured(env) || !(await getTotp(env, auth.user.id)))
    return failure("动态验证码未启用", 409, "NOT_ENABLED");
  const set = await recoverySet(env, auth.user.id);
  await env.DB.batch([
    env.DB.prepare(
      "UPDATE auth_recovery_codes SET consumed_at=? WHERE user_id=? AND consumed_at IS NULL",
    ).bind(nowSeconds(), auth.user.id),
    ...set.statements,
  ]);
  await recordSecurityEvent(env, {
    userId: auth.user.id,
    type: "recovery_codes_regenerated",
    sessionId: auth.session.id,
    method: "recovery_code",
  });
  return jsonResponse({ recoveryCodes: set.recoveryCodes });
}

export async function handleAuthFactors(request, env, path) {
  if (!isUnifiedAuthEnabled(env) || !sameOriginMutation(request))
    return failure("来源验证失败", 403, "ORIGIN_REJECTED");
  if (path === "/api/auth/mfa/totp/setup" && request.method === "POST") {
    const body = await parseBody(request);
    return body?.transactionId
      ? recoverySetup(request, env, body)
      : setup(request, env);
  }
  if (path === "/api/auth/mfa/totp/enable" && request.method === "POST") {
    const body = await parseBody(request);
    return body?.recovery === true
      ? recoveryEnable(request, env, body)
      : enable(request, env, body);
  }
  if (path === "/api/auth/mfa/totp/verify" && request.method === "POST")
    return verifyPending(request, env, await parseBody(request), "totp");
  if (path === "/api/auth/mfa/recovery/verify" && request.method === "POST")
    return verifyPending(
      request,
      env,
      await parseBody(request),
      "recovery_code",
    );
  if (path === "/api/auth/mfa/recovery/regenerate" && request.method === "POST")
    return regenerate(request, env);
  if (path === "/api/auth/mfa/totp" && request.method === "DELETE")
    return revoke(request, env);
  return failure("未找到认证接口", 404, "NOT_FOUND");
}
