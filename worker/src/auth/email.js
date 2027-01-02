import { jsonResponse, parseBody } from "../utils.js";
import { createAccountPassword, passwordKdfApproved } from "./password-kdf.js";
import {
  completeVerifiedAuthentication,
  requireRecentAuthentication,
  checkNewPassword,
  passwordBlocklistReady,
} from "./session-policy.js";
import {
  createAuthTransaction,
  getAuthTransaction,
  consumeAuthTransaction,
} from "./transactions.js";
import {
  sameOriginMutation,
  isUnifiedAuthEnabled,
  voluntaryTotpStage,
} from "./session-store.js";
import { recordSecurityEvent } from "./security-events.js";
import {
  digest,
  keyConfigured,
  nowSeconds,
  takeFactorRate,
  failure,
} from "./factor-primitives.js";

const anonymousPurposes = new Set(["sign_in", "reset_password", "recover"]);
const signedPurposes = new Set([
  "verify",
  "change_old",
  "change_new",
  "confirm",
]);
const normalized = (value) =>
  typeof value === "string" &&
  value.length <= 254 &&
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())
    ? value.trim().toLowerCase()
    : null;
export function emailOtpAvailable(env) {
  return (
    env.AUTH_EMAIL_OTP_ENABLED === "true" &&
    env.AUTH_EMAIL_DELIVERY_APPROVED === "true" &&
    keyConfigured(env) &&
    /^[a-f0-9]{32}$/i.test(env.AUTH_EMAIL_ACCOUNT_ID || "") &&
    Boolean(env.AUTH_EMAIL_TOKEN) &&
    Boolean(normalized(env.AUTH_EMAIL_FROM)) &&
    Boolean(env.AUTH_TURNSTILE_SECRET) &&
    Boolean(env.AUTH_TURNSTILE_HOSTNAMES)
  );
}
export async function verifyHuman(env, request, token, action) {
  if (
    typeof token !== "string" ||
    !token ||
    token.length > 2048 ||
    !env.AUTH_TURNSTILE_SECRET
  )
    return false;
  const hosts = String(env.AUTH_TURNSTILE_HOSTNAMES || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (!hosts.length) return false;
  try {
    const response = await fetch(
      "https://challenges.cloudflare.com/turnstile/v0/siteverify",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          secret: env.AUTH_TURNSTILE_SECRET,
          response: token,
          remoteip: request.headers.get("CF-Connecting-IP") || undefined,
        }),
        signal: AbortSignal.timeout(10000),
      },
    );
    if (!response.ok) return false;
    const result = await response.json();
    return (
      result.success === true &&
      result.action === action &&
      hosts.includes(result.hostname) &&
      result.hostname === new URL(request.url).hostname
    );
  } catch {
    return false;
  }
}
function randomCode() {
  // Rejection sampling keeps the six-digit result evenly distributed.
  const bound = 4294000000;
  let n;
  do {
    n = crypto.getRandomValues(new Uint32Array(1))[0];
  } while (n >= bound);
  return String(n % 1000000).padStart(6, "0");
}
async function sendMail(env, email, code) {
  try {
    const response = await fetch(
      "https://api.cloudflare.com/client/v4/accounts/" +
        env.AUTH_EMAIL_ACCOUNT_ID +
        "/email/sending/send",
      {
        method: "POST",
        headers: {
          Authorization: "Bearer " + env.AUTH_EMAIL_TOKEN,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          to: email,
          from: env.AUTH_EMAIL_FROM,
          subject: "十五班史记 · 账户验证",
          text:
            "您的账户验证码：" + code + "。五分钟内有效。请勿向任何人透露。",
        }),
        signal: AbortSignal.timeout(10000),
      },
    );
    if (!response.ok) return false;
    const result = await response.json();
    return (
      result.success === true &&
      (result.result?.delivered?.includes(email) ||
        result.result?.queued?.includes(email))
    );
  } catch {
    return false;
  }
}
const invalid = () => failure("验证码无效或已过期", 401, "INVALID_FACTOR");
const notConfigured = () => failure("邮箱认证暂不可用", 403, "NOT_CONFIGURED");
const resetApproved = passwordKdfApproved;
const resetUnavailable = () =>
  failure("密码重置暂未开放", 403, "PASSWORD_KDF_NOT_APPROVED");
const blocklistUnavailable = () =>
  failure("密码重置暂未开放", 503, "PASSWORD_BLOCKLIST_NOT_READY");
async function userEmail(env, userId) {
  return env.DB.prepare(
    "SELECT normalized_email FROM auth_emails WHERE user_id=?",
  )
    .bind(userId)
    .first();
}
async function eligibleUser(env, email) {
  return env.DB.prepare(
    "SELECT u.id FROM auth_emails e JOIN users u ON u.id=e.user_id WHERE e.normalized_email=? AND u.is_active=1 AND u.deleted_at IS NULL",
  )
    .bind(email)
    .first();
}
async function recent(request, env) {
  return requireRecentAuthentication(request, env, "credential_change");
}
const recentFailure = (r) =>
  failure(r.error, r.status || 401, "REAUTH_REQUIRED");

async function begin(request, env, body, context) {
  if (!emailOtpAvailable(env)) return notConfigured();
  const purpose = body?.purpose;
  if (!anonymousPurposes.has(purpose) && !signedPurposes.has(purpose))
    return failure("无效验证用途");
  if (purpose === "reset_password") {
    if (!resetApproved(env)) return resetUnavailable();
    if (!(await passwordBlocklistReady(env))) return blocklistUnavailable();
  }
  // Recovery and reset are not exposed as an email-only downgrade.
  if (purpose === "recover")
    return failure(
      "请使用已配置的账户恢复方式",
      403,
      "RECOVERY_POLICY_REQUIRED",
    );
  if (
    !(await verifyHuman(env, request, body.turnstileToken, "auth_email_send"))
  )
    return failure("请完成人机验证", 403, "CAPTCHA_REQUIRED");
  if (typeof context?.waitUntil !== "function") return notConfigured();
  let oldEmail = null;
  let email = normalized(body.email),
    userId = null,
    sessionId = null;
  if (signedPurposes.has(purpose)) {
    const auth = await recent(request, env);
    if (auth.error) return recentFailure(auth);
    userId = auth.user.id;
    sessionId = auth.session.id;
    const existing = await userEmail(env, userId);
    if (purpose === "change_old" || purpose === "confirm")
      email = existing?.normalized_email || null;
    if (purpose === "verify" && existing)
      return failure("已有验证邮箱，请使用变更流程", 409, "ALREADY_VERIFIED");
    if (purpose === "change_new") {
      oldEmail = existing?.normalized_email || null;
      if (!existing) return failure("请先验证邮箱", 409, "EMAIL_REQUIRED");
      const oldProof = await getAuthTransaction(env, {
        transactionId: body.transactionId,
        userId,
        sessionId,
        purpose: "change_old",
        method: "email_otp",
      });
      const verified =
        oldProof &&
        (await env.DB.prepare(
          "SELECT verified_at FROM auth_email_challenges WHERE transaction_id=? AND verified_at IS NOT NULL AND expires_at>?",
        )
          .bind(body.transactionId, nowSeconds())
          .first());
      if (!verified || oldProof.metadata?.email !== existing.normalized_email)
        return invalid();
      if (
        !(await consumeAuthTransaction(env, {
          transactionId: body.transactionId,
          userId,
          sessionId,
          purpose: "change_old",
          method: "email_otp",
        }))
      )
        return invalid();
    }
    if (!email) return failure("请输入有效邮箱");
  } else {
    if (!email) return failure("请输入有效邮箱");
    userId = (await eligibleUser(env, email))?.id || null;
  }
  if (
    !(await takeFactorRate(env, "email-send", email, 3, 900)) ||
    !(await takeFactorRate(env, "email-send-global", "all", 100, 900))
  )
    return failure("请稍后重试", 429, "RATE_LIMITED");
  const transaction = await createAuthTransaction(env, {
    userId,
    sessionId,
    purpose,
    method: "email_otp",
    metadata: { email, oldEmail },
    expiresInSeconds: 300,
  });
  const code = randomCode();
  await env.DB.prepare(
    "INSERT INTO auth_email_challenges(transaction_id,purpose,keyed_code_digest,expires_at) VALUES (?,?,?,?)",
  )
    .bind(
      transaction.transactionId,
      purpose,
      await digest(env, "email:" + transaction.transactionId, code),
      nowSeconds() + 300,
    )
    .run();
  // Unrecognized sign-in addresses never receive a message. Response is
  // deliberately identical. Failed or uncertain delivery invalidates code.
  // Do not wait for a network send in the anonymous request path. A
  // trustworthy runtime context keeps delivery work alive after responding.
  context.waitUntil(
    (async () => {
      if (userId !== null && !(await sendMail(env, email, code))) {
        await env.DB.prepare(
          "UPDATE auth_email_challenges SET consumed_at=? WHERE transaction_id=?",
        )
          .bind(nowSeconds(), transaction.transactionId)
          .run();
      }
    })().catch(() => {}),
  );
  return jsonResponse({ ok: true, ...transaction });
}

async function lookup(env, transactionId) {
  if (typeof transactionId !== "string" || transactionId.length > 200)
    return null;
  return env.DB.prepare(
    "SELECT id,user_id,session_id,purpose,expires_at FROM auth_transactions WHERE id=? AND method='email_otp' AND consumed_at IS NULL AND expires_at>?",
  )
    .bind(transactionId, nowSeconds())
    .first();
}
async function verifyCode(request, env, body) {
  if (!emailOtpAvailable(env)) return notConfigured();
  const row = await lookup(env, body?.transactionId);
  if (!row || row.user_id === null || !/^\d{6}$/.test(body.code || ""))
    return invalid();
  if (row.purpose === "reset_password") {
    if (!resetApproved(env)) return resetUnavailable();
    if (!(await passwordBlocklistReady(env))) return blocklistUnavailable();
  }
  if (signedPurposes.has(row.purpose)) {
    const auth = await recent(request, env);
    if (
      auth.error ||
      auth.user.id !== row.user_id ||
      auth.session.id !== row.session_id
    )
      return invalid();
  }
  if (!(await takeFactorRate(env, "email-verify", String(row.user_id), 8)))
    return invalid();
  const hash = await digest(env, "email:" + row.id, body.code);
  const now = nowSeconds();
  const attempt = await env.DB.prepare(
    "UPDATE auth_email_challenges SET attempts=attempts+1 WHERE transaction_id=? AND consumed_at IS NULL AND expires_at>? AND attempts<5",
  )
    .bind(row.id, now)
    .run();
  if (Number(attempt.meta?.changes) !== 1) return invalid();
  const verified = await env.DB.prepare(
    "UPDATE auth_email_challenges SET consumed_at=?,verified_at=? WHERE transaction_id=? AND consumed_at IS NULL AND expires_at>? AND keyed_code_digest=?",
  )
    .bind(now, now, row.id, now, hash)
    .run();
  if (Number(verified.meta?.changes) !== 1) return invalid();
  if (row.purpose === "sign_in") {
    if (
      !(await consumeAuthTransaction(env, {
        transactionId: row.id,
        userId: row.user_id,
        purpose: "sign_in",
        method: "email_otp",
      }))
    )
      return invalid();
    return completeVerifiedAuthentication(env, request, {
      userId: row.user_id,
      method: "email_otp",
      verifiedAt: now,
      userVerified: false,
      transactionId: row.id,
      purpose: "login",
    });
  }
  return jsonResponse({
    ok: true,
    transactionId: row.id,
    expiresAt: row.expires_at,
  });
}
async function change(request, env, body) {
  if (!emailOtpAvailable(env)) return notConfigured();
  const auth = await recent(request, env);
  if (auth.error) return recentFailure(auth);
  const row = await lookup(env, body?.transactionId);
  if (
    !row ||
    row.user_id !== auth.user.id ||
    row.session_id !== auth.session.id ||
    !["verify", "change_new"].includes(row.purpose)
  )
    return invalid();
  const input = {
    transactionId: row.id,
    userId: row.user_id,
    sessionId: row.session_id,
    purpose: row.purpose,
    method: "email_otp",
  };
  const tx = await getAuthTransaction(env, input);
  const proof = await env.DB.prepare(
    "SELECT verified_at FROM auth_email_challenges WHERE transaction_id=? AND verified_at IS NOT NULL AND expires_at>?",
  )
    .bind(row.id, nowSeconds())
    .first();
  if (
    !tx ||
    !proof ||
    !normalized(tx.metadata?.email) ||
    !(await consumeAuthTransaction(env, input))
  )
    return invalid();
  const e = tx.metadata.email;
  const existing = await userEmail(env, auth.user.id);
  if (row.purpose === "verify" && existing)
    return failure("已有验证邮箱", 409, "ALREADY_VERIFIED");
  if (row.purpose === "change_new" && !existing) return invalid();
  try {
    const saved =
      row.purpose === "verify"
        ? await env.DB.prepare(
            "INSERT INTO auth_emails(user_id,normalized_email,verified_at) VALUES (?,?,?) ON CONFLICT(user_id) DO NOTHING RETURNING user_id",
          )
            .bind(auth.user.id, e, nowSeconds())
            .first()
        : await env.DB.prepare(
            "UPDATE auth_emails SET normalized_email=?,verified_at=? WHERE user_id=? AND normalized_email=? RETURNING user_id",
          )
            .bind(e, nowSeconds(), auth.user.id, tx.metadata.oldEmail)
            .first();
    if (saved?.user_id !== auth.user.id)
      return failure("邮箱已变更，请重新确认", 409, "EMAIL_CONFLICT");
  } catch {
    return failure("无法绑定该邮箱", 409, "EMAIL_UNAVAILABLE");
  }
  await recordSecurityEvent(env, {
    userId: auth.user.id,
    type: tx.purpose === "change_new" ? "email_changed" : "email_verified",
    sessionId: auth.session.id,
    method: "email_otp",
  });
  return jsonResponse({ ok: true });
}

async function resetPassword(request, env, body) {
  if (!emailOtpAvailable(env)) return notConfigured();
  if (!resetApproved(env)) return resetUnavailable();
  if (!(await passwordBlocklistReady(env))) return blocklistUnavailable();
  const row = await lookup(env, body?.transactionId);
  if (
    !row ||
    row.purpose !== "reset_password" ||
    row.user_id === null ||
    row.session_id !== null
  )
    return invalid();
  const invalidPassword = await checkNewPassword(env, body.newPassword);
  if (invalidPassword)
    return failure(
      invalidPassword.message,
      invalidPassword.status,
      invalidPassword.status === 503
        ? "PASSWORD_BLOCKLIST_NOT_READY"
        : "INVALID_PASSWORD",
    );
  const input = {
    transactionId: row.id,
    userId: row.user_id,
    purpose: "reset_password",
    method: "email_otp",
  };
  const tx = await getAuthTransaction(env, input);
  const proof = await env.DB.prepare(
    "SELECT verified_at FROM auth_email_challenges WHERE transaction_id=? AND verified_at IS NOT NULL AND expires_at>?",
  )
    .bind(row.id, nowSeconds())
    .first();
  if (
    !tx ||
    !proof ||
    !normalized(tx.metadata?.email) ||
    !(await consumeAuthTransaction(env, input))
  )
    return invalid();
  const hash = await createAccountPassword(env, body.newPassword, {
    modern: true,
  });
  if (hash === null)
    return failure(
      "密码设置暂不可用，请稍后重试",
      503,
      "PASSWORD_KDF_UNAVAILABLE",
    );
  // Email is only a low-guarantee recovery channel. No account with a
  // stronger registered authenticator or committee role can take this path.
  // Check the policy again in the write itself to avoid a concurrent change.
  const changed = await env.DB.prepare(
    `UPDATE users SET password_hash=?,session_epoch=session_epoch+1,updated_at=datetime('now')
    WHERE id=? AND role='user' AND is_active=1 AND deleted_at IS NULL
    AND EXISTS(SELECT 1 FROM auth_emails WHERE user_id=users.id AND normalized_email=?)
    AND NOT EXISTS(SELECT 1 FROM auth_totp WHERE user_id=users.id AND revoked_at IS NULL)
    ${(await voluntaryTotpStage(env)).active ? "AND NOT EXISTS(SELECT 1 FROM auth_voluntary_totp WHERE user_id=users.id AND revoked_at IS NULL)" : ""}
    AND NOT EXISTS(SELECT 1 FROM auth_passkeys WHERE user_id=users.id AND revoked_at IS NULL)
    AND NOT EXISTS(SELECT 1 FROM auth_voluntary_passkeys WHERE user_id=users.id AND revoked_at IS NULL)
    AND NOT EXISTS(SELECT 1 FROM auth_social_accounts WHERE user_id=users.id AND revoked_at IS NULL) RETURNING id`,
  )
    .bind(hash, row.user_id, tx.metadata.email)
    .first();
  if (changed?.id !== row.user_id)
    return failure("需要其他身份核验方式", 403, "RECOVERY_POLICY_REQUIRED");
  await recordSecurityEvent(env, {
    userId: row.user_id,
    type: "password_reset",
    method: "email_otp",
  });
  return jsonResponse({ ok: true });
}

export async function handleAuthEmail(request, env, path, context) {
  if (!isUnifiedAuthEnabled(env) || !sameOriginMutation(request))
    return failure("来源验证失败", 403, "ORIGIN_REJECTED");
  if (path === "/api/auth/email/send" && request.method === "POST")
    return begin(request, env, await parseBody(request), context);
  if (path === "/api/auth/email/verify" && request.method === "POST")
    return verifyCode(request, env, await parseBody(request));
  if (path === "/api/auth/email/change" && request.method === "POST")
    return change(request, env, await parseBody(request));
  if (path === "/api/auth/email/password-reset" && request.method === "POST")
    return resetPassword(request, env, await parseBody(request));
  return failure("未找到认证接口", 404, "NOT_FOUND");
}
