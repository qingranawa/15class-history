import {
  metadataScope,
  recentGrantsEnabled,
  recentContextLive,
  issueMetadataGrant,
  storeSeparateProof,
  recentVerificationStatus,
} from "./recent-grants.js";
import {
  totpAvailable,
  recoveryAvailable,
  getTotpPolicy,
  totpRecoveryAvailable,
  recoveryCodeCount,
} from "./factors.js";
import { emailOtpAvailable } from "./email.js";
import { availableSocialProviders } from "./social.js";
import { jsonResponse, errorResponse } from "../utils.js";
import {
  createInteractiveSession,
  readInteractiveSession,
  cookieValue,
  makeCookie,
  clearCookie,
  hashSecret,
  randomSecret,
  authPolicyEnforced,
  centralSessionActive,
  readAuthStageConfiguration,
  passkeyCredentialStage,
  sameOriginMutation,
} from "./session-store.js";
import {
  createAuthTransaction,
  consumeAuthTransaction,
} from "./transactions.js";
import { recordSecurityEvent } from "./security-events.js";
import { passwordKdfApproved } from "./password-kdf.js";
import { keyConfigured } from "./factor-primitives.js";
const now = () => Math.floor(Date.now() / 1000);
const pendingCookie = "__Host-history-auth-pending";
const enrollmentCookie = "__Host-history-auth-enrollment";
const validPurposes = new Set([
  "credential_change",
  "permission_change",
  "data_delete",
  "mcp_authorization",
  "publication",
]);
export { passwordKdfApproved };
export function validateNewPassword(password) {
  if (
    typeof password !== "string" ||
    Array.from(password).length < 15 ||
    Array.from(password).length > 128
  )
    return "密码长度应为15至128字符";
  if (
    new Set(password).size === 1 ||
    /^(?:1234567890)+$/i.test(password) ||
    /^(?:password)+$/i.test(password)
  )
    return "请选择不易猜测的新密码";
  return null;
}
// This gate is deliberately closed until a licensed, reviewed, local version is provisioned.
export async function passwordBlocklistReady(env) {
  const version = env.AUTH_PASSWORD_BLOCKLIST_VERSION;
  const sha = env.AUTH_PASSWORD_BLOCKLIST_SHA256;
  if (
    env.AUTH_PASSWORD_BLOCKLIST_APPROVED !== "true" ||
    typeof version !== "string" ||
    !version ||
    version.length > 128 ||
    !/^[a-f0-9]{64}$/.test(sha || "")
  )
    return false;
  try {
    const row = await env.DB.prepare(
      `SELECT b.entry_count,(SELECT count(*) FROM auth_password_blocklist_digests d WHERE d.version=b.version) AS actual_count FROM auth_password_blocklists b WHERE b.version=? AND b.source_sha256=? AND length(b.source)>0 AND length(b.license)>0 AND b.reviewed_at>0`,
    )
      .bind(version, sha)
      .first();
    return Boolean(
      row &&
      row.entry_count >= 1000 &&
      row.entry_count <= 100000 &&
      row.actual_count === row.entry_count,
    );
  } catch {
    return false;
  }
}
export async function checkNewPassword(env, password) {
  const invalid = validateNewPassword(password);
  if (invalid) return { status: 400, message: invalid };
  if (!passwordKdfApproved(env) || !(await passwordBlocklistReady(env)))
    return { status: 503, message: "统一认证的密码设置暂不可用" };
  // Compare the digest of the entire prospective secret locally. No password or digest leaves this service.
  try {
    const hit = await env.DB.prepare(
      "SELECT digest FROM auth_password_blocklist_digests WHERE version=? AND digest=?",
    )
      .bind(env.AUTH_PASSWORD_BLOCKLIST_VERSION, await hashSecret(password))
      .first();
    return hit
      ? { status: 400, message: "请选择未被常见或已泄露密码记录收录的新密码" }
      : null;
  } catch {
    return { status: 503, message: "统一认证的密码设置暂不可用" };
  }
}

async function policyFor(env, user) {
  const totpScope = await getTotpPolicy(env, user.id);
  const { table } = await passkeyCredentialStage(env);
  const passkeys = await env.DB.prepare(
    `SELECT COUNT(*) AS count FROM ${table} WHERE user_id=? AND revoked_at IS NULL`,
  )
    .bind(user.id)
    .first();
  return {
    totpEnabled: Boolean(totpScope),
    totpScope,
    passkeyCount: Number(passkeys?.count || 0),
    staffStrongRequired:
      env.AUTH_REQUIRE_STAFF_STRONG_AUTH === "true" && user.role !== "user",
  };
}
export async function canRevokeAuthenticationMethod(
  env,
  userId,
  method,
  remainingCount,
) {
  const user = await env.DB.prepare(
    "SELECT id,role FROM users WHERE id=? AND is_active=1 AND deleted_at IS NULL",
  )
    .bind(userId)
    .first();
  if (!user || !Number.isInteger(remainingCount) || remainingCount < 0)
    return false;
  const policy = await policyFor(env, user);
  return (
    method !== "passkey" ||
    (!policy.staffStrongRequired &&
      !(user.role !== "user" && policy.totpScope === "voluntary")) ||
    remainingCount > 0
  );
}
export async function getAuthCapabilities(env, request) {
  // A capability response is informational. All mutations still perform their
  // own independent, fresh checks; this snapshot never authorizes an action.
  const {
    passwordPolicy,
    recentVerificationAvailable,
    voluntaryPasskeys: voluntary,
    voluntaryTotp,
    passkey: phase,
  } = await readAuthStageConfiguration(env);
  const active = passwordPolicy || voluntary.active || voluntaryTotp.active;
  const voluntaryTotpAvailable = voluntaryTotp.active && keyConfigured(env);
  const blocklistReady = passwordPolicy && (await passwordBlocklistReady(env));
  const passkeyAvailable = phase.available;
  const passkeyRegistration = phase.enrollmentOpen;
  const origin = request ? new URL(request.url).origin : "";
  const turnstile = Boolean(
    env.AUTH_TURNSTILE_SECRET &&
    env.AUTH_TURNSTILE_HOSTNAMES &&
    env.AUTH_TURNSTILE_SITE_KEY,
  );
  return {
    unifiedAuth: active,
    recentVerificationAvailable: active && recentVerificationAvailable,
    passwordKdfApproved: passwordKdfApproved(env),
    passwordMinLength: passwordPolicy ? 15 : 6,
    passwordMaxLength: passwordPolicy ? 128 : null,
    passwordBlocklistReady: blocklistReady,
    passwordWriteEnabled:
      !passwordPolicy || (passwordKdfApproved(env) && blocklistReady),
    passkey:
      active && passkeyAvailable && origin === "https://history.qingran.vip",
    voluntaryPasskeys: phase.scope === "voluntary",
    passkeyRegistration:
      active && passkeyRegistration && origin === "https://history.qingran.vip",
    totp: (passwordPolicy && totpAvailable(env)) || voluntaryTotpAvailable,
    voluntaryTotp: !passwordPolicy && voluntaryTotp.active,
    totpRegistration:
      (passwordPolicy && totpAvailable(env)) ||
      (!passwordPolicy &&
        voluntaryTotpAvailable &&
        voluntaryTotp.enrollmentOpen),
    emailOtp: passwordPolicy && emailOtpAvailable(env) && turnstile,
    turnstile: {
      enabled: passwordPolicy && turnstile,
      loginRequired: env.AUTH_LOGIN_TURNSTILE_REQUIRED === "true",
      registerRequired: env.AUTH_REGISTER_TURNSTILE_REQUIRED === "true",
      ...(turnstile ? { siteKey: env.AUTH_TURNSTILE_SITE_KEY } : {}),
    },
    socialProviders: passwordPolicy ? availableSocialProviders(env) : [],
    recovery:
      (passwordPolicy && recoveryAvailable(env)) || voluntaryTotpAvailable,
  };
}
export async function getPendingAuthentication(env, request, transactionId) {
  if (!(await centralSessionActive(env)) || !sameOriginMutation(request))
    return null;
  const pending = cookieValue(request, pendingCookie);
  if (!pending || !/^[a-f0-9]{64}$/.test(pending)) return null;
  const row = await env.DB.prepare(
    `SELECT * FROM auth_transactions WHERE id=? AND method='factor' AND purpose IN ('login','reauth') AND expires_at>? AND consumed_at IS NULL`,
  )
    .bind(transactionId, now())
    .first();
  if (!row) return null;
  const metadata = JSON.parse(row.metadata);
  if (metadata.binding !== (await hashSecret(pending))) return null;
  return { ...row, metadata };
}
export async function getAuthenticationPolicy(env, user) {
  return policyFor(env, user);
}
export function sensitivePurpose(request) {
  const path = new URL(request.url).pathname;
  const method = request.method;
  if (
    (method === "PUT" && path === "/api/auth/password") ||
    (method === "POST" && path === "/api/auth/roster/unbind")
  )
    return "credential_change";
  if (method === "PUT" && /^\/api\/users\/\d+\/(role|access-level)$/.test(path))
    return "permission_change";
  if (
    method === "DELETE" &&
    /^\/api\/(users|records|record-versions|committee-history|characters)\/\d+$/.test(
      path,
    )
  )
    return "data_delete";
  if (
    (method === "POST" && path === "/api/plugin-credentials") ||
    (method === "POST" &&
      /^\/api\/mcp\/(device|public)\/(?!token|authorize|register|revoke)/.test(
        path,
      ))
  )
    return "mcp_authorization";
  return null;
}
export function hasRecentAuthentication(auth, purpose) {
  const session = auth?.session;
  return Boolean(
    session?.recentAuthAt &&
    session.recentAuthAt >= now() - 300 &&
    session.recentAuthPurpose === purpose,
  );
}
export async function requireRecentAuthentication(request, env, purpose) {
  const auth = await readInteractiveSession(request, env);
  if (!validPurposes.has(purpose) || !auth)
    return {
      error: "请通过网站重新认证",
      status: 401,
      code: "REAUTH_REQUIRED",
    };
  const { session } = auth;
  const recent =
    session.recentAuthAt &&
    session.recentAuthAt >= now() - 300 &&
    session.recentAuthPurpose === purpose;
  if (!(await interactivePolicyPermits(env, auth)))
    return {
      error: "此操作需要近期身份确认",
      status: 401,
      code: "REAUTH_REQUIRED",
    };
  const policy = await policyFor(env, auth.user);
  if (
    (policy.staffStrongRequired &&
      session.recentAuthAssurance !== "phishing_resistant") ||
    (policy.totpEnabled && session.recentAuthAssurance === "single")
  )
    return {
      error: "此操作需要近期身份确认",
      status: 401,
      code: "REAUTH_REQUIRED",
    };
  if (!recent)
    return {
      error: "此操作需要近期身份确认",
      status: 401,
      code: "REAUTH_REQUIRED",
    };
  return auth;
}
export async function readEnrollmentAuthentication(
  request,
  env,
  transactionId,
) {
  if (
    env.AUTH_STAFF_ENROLLMENT_ALLOWED !== "true" ||
    !sameOriginMutation(request) ||
    !transactionId
  )
    return null;
  const proof = cookieValue(request, enrollmentCookie);
  if (!proof || !/^[a-f0-9]{64}$/.test(proof)) return null;
  const row = await env.DB.prepare(
    `SELECT * FROM auth_transactions WHERE id=? AND purpose='enrollment' AND method='passkey' AND consumed_at IS NULL AND expires_at>?`,
  )
    .bind(transactionId, now())
    .first();
  if (!row) return null;
  const metadata = JSON.parse(row.metadata);
  if (metadata.binding !== (await hashSecret(proof))) return null;
  const user = await env.DB.prepare(
    "SELECT id,username,role,access_level,session_epoch,EXISTS(SELECT 1 FROM class_roster r WHERE r.exam_no=users.roster_exam_no AND r.bound_at IS NOT NULL AND r.revoked_at IS NULL) AS roster_verified FROM users WHERE id=? AND is_active=1 AND deleted_at IS NULL",
  )
    .bind(row.user_id)
    .first();
  if (!user || user.session_epoch !== metadata.epoch) return null;
  const policy = await policyFor(env, user);
  if (
    !policy.staffStrongRequired ||
    policy.passkeyCount !== 0 ||
    (policy.totpEnabled && !metadata.methods.includes("totp"))
  )
    return null;
  return { user, transaction: { ...row, metadata } };
}
export async function consumeEnrollmentAuthentication(
  request,
  env,
  transactionId,
) {
  const auth = await readEnrollmentAuthentication(request, env, transactionId);
  if (!auth) return false;
  const consumed = await consumeAuthTransaction(env, {
    transactionId,
    userId: auth.user.id,
    purpose: "enrollment",
    method: "passkey",
  });
  if (!consumed) return false;
  await recordSecurityEvent(env, {
    userId: auth.user.id,
    type: "enrollment_consumed",
    method: "passkey",
  });
  return true;
}
export function clearEnrollmentCookie() {
  return clearCookie(enrollmentCookie);
}
export async function completeVerifiedAuthentication(
  env,
  request,
  verifiedResult,
) {
  if (!(await centralSessionActive(env)) || !sameOriginMutation(request))
    return errorResponse("认证方式尚未启用", 403);
  const {
    userId,
    method,
    verifiedAt,
    userVerified,
    transactionId,
    purpose = "login",
    reauthPurpose,
    credentialId,
    credentialStage = "global",
    factorScope = "global",
    recentContext = null,
  } = verifiedResult;
  if (
    !Number.isInteger(userId) ||
    !Number.isInteger(verifiedAt) ||
    Math.abs(now() - verifiedAt) > 60
  )
    return errorResponse("身份确认已失效", 401);
  const user = await env.DB.prepare(
    "SELECT id,username,role,access_level,session_epoch,EXISTS(SELECT 1 FROM class_roster r WHERE r.exam_no=users.roster_exam_no AND r.bound_at IS NOT NULL AND r.revoked_at IS NULL) AS roster_verified FROM users WHERE id=? AND is_active=1 AND deleted_at IS NULL",
  )
    .bind(userId)
    .first();
  if (!user) return errorResponse("身份确认失败", 401);
  const policy = await policyFor(env, user);
  // Old purpose proofs stay independent and at five minutes. Once the
  // optional stage is enabled, all new reauth challenges bind their original
  // live generation; a pre-activation/terminated proof cannot reappear.
  const guardedReauth =
    purpose === "reauth" && (await recentGrantsEnabled(env));
  if (
    purpose === "reauth" &&
    (guardedReauth || recentContext || reauthPurpose === metadataScope)
  ) {
    if (
      !guardedReauth ||
      !recentContext ||
      recentContext.userId !== userId ||
      !(await recentContextLive(env, recentContext))
    )
      return errorResponse("认证请求已失效，请重新确认身份", 401);
  }
  const reauthPurposeAllowed =
    validPurposes.has(reauthPurpose) ||
    (guardedReauth && reauthPurpose === metadataScope);
  if (method === "passkey") {
    // A passkey proof must never result in single-assurance (password) recent confirmation.
    if (userVerified !== true)
      return errorResponse("请完成通行密钥本地身份确认", 401);
    const phase = await passkeyCredentialStage(env);
    if (
      phase.scope !== credentialStage ||
      (credentialStage === "voluntary" &&
        (!phase.available ||
          policy.staffStrongRequired ||
          policy.totpScope === "global")) ||
      !(await env.DB.prepare(
        `SELECT id FROM ${phase.table} WHERE id=? AND user_id=? AND revoked_at IS NULL`,
      )
        .bind(credentialId, userId)
        .first())
    )
      return errorResponse("通行密钥不可用", 401);
  }
  let assurance =
    method === "passkey" && userVerified ? "phishing_resistant" : "single";
  let methods = [
    method === "passkey" && credentialStage === "voluntary"
      ? "voluntary_passkey"
      : method,
  ];
  if (
    ![
      "password",
      "passkey",
      "totp",
      "email_otp",
      "social",
      "recovery_code",
    ].includes(method)
  )
    return errorResponse("认证方式无效", 401);
  if (method === "totp" || method === "recovery_code") {
    const pending = await getPendingAuthentication(env, request, transactionId);
    if (
      !pending ||
      pending.user_id !== userId ||
      pending.purpose !== purpose ||
      pending.metadata.epoch !== user.session_epoch ||
      (pending.metadata.factorScope ?? "global") !== factorScope ||
      policy.totpScope !== factorScope ||
      (purpose === "reauth" && pending.metadata.reauthPurpose !== reauthPurpose)
    )
      return errorResponse("认证请求已失效", 401);
    // Recovery is deliberately not treated as general sign-in pending an independently reviewed recovery policy.
    if (method === "recovery_code")
      return errorResponse("账户恢复需要独立身份核验", 403);
    if (purpose === "reauth") {
      const active = await readInteractiveSession(request, env);
      if (
        !active ||
        active.session.id !== pending.session_id ||
        active.user.id !== userId
      )
        return errorResponse("认证请求已失效", 401);
    }
    const accepted = await consumeAuthTransaction(env, {
      transactionId,
      userId,
      sessionId: pending.session_id,
      purpose,
      method: "factor",
    });
    if (!accepted) return errorResponse("认证请求已使用", 409);
    assurance = "multi";
    methods = [pending.metadata.primary, "totp"];
  }
  if (policy.totpEnabled && assurance === "single") {
    if (method !== "password")
      return errorResponse("请使用账户密码或已验证通行密钥登录", 401);
    const current =
      purpose === "reauth" ? await readInteractiveSession(request, env) : null;
    if (
      purpose === "reauth" &&
      (!current || current.user.id !== userId || !reauthPurposeAllowed)
    )
      return errorResponse("近期认证不满足安全要求", 401);
    if (!["reauth", "login"].includes(purpose))
      return errorResponse("认证用途无效", 400);
    const binding = randomSecret();
    const pending = await createAuthTransaction(env, {
      userId,
      purpose,
      sessionId: current?.session.id ?? null,
      method: "factor",
      metadata: {
        binding: await hashSecret(binding),
        primary: method,
        epoch: user.session_epoch,
        reauthPurpose: reauthPurpose ?? null,
        ...(recentContext ? { recentContext } : {}),
        factorScope: policy.totpScope,
      },
    });
    return jsonResponse(
      {
        status: "requires_factor",
        ...pending,
        methods: [
          "totp",
          ...(purpose === "login" &&
          user.role === "user" &&
          (await totpRecoveryAvailable(env, policy.totpScope)) &&
          (await recoveryCodeCount(env, userId, policy.totpScope)) > 0
            ? ["recovery_code"]
            : []),
        ],
      },
      200,
      { "Set-Cookie": makeCookie(pendingCookie, binding, 300) },
    );
  }
  if (
    purpose === "reauth" &&
    policy.staffStrongRequired &&
    assurance !== "phishing_resistant"
  )
    return jsonResponse(
      {
        error: "此账户需要已登记的抗钓鱼认证方式",
        code: "ENROLLMENT_REQUIRED",
      },
      403,
    );
  if (purpose === "reauth") {
    const auth = await readInteractiveSession(request, env);
    if (
      !auth ||
      auth.user.id !== user.id ||
      !reauthPurposeAllowed ||
      (policy.totpEnabled && assurance === "single") ||
      !["password", "passkey", "totp"].includes(method)
    )
      return errorResponse("近期认证不满足安全要求", 401);
    const at = now();
    if (guardedReauth) {
      if (
        recentContext.sessionId !== auth.session.id ||
        !(await interactivePolicyPermits(env, auth))
      )
        return errorResponse("认证请求已失效，请重新确认身份", 401);
      const proofMethod =
        method === "passkey" && credentialStage === "voluntary"
          ? "voluntary_passkey"
          : method === "totp" && factorScope === "voluntary"
            ? "voluntary_totp"
            : method;
      const stored =
        reauthPurpose === metadataScope
          ? await issueMetadataGrant(env, recentContext, {
              method: proofMethod,
              assurance,
              at,
            })
          : await storeSeparateProof(env, recentContext, {
              purpose: reauthPurpose,
              assurance,
              at,
            });
      if (!stored) return errorResponse("认证请求已失效，请重新确认身份", 401);
    } else {
      await env.DB.prepare(
        "UPDATE auth_sessions SET recent_auth_at=?,recent_auth_purpose=?,recent_auth_assurance=? WHERE id=? AND user_id=? AND revoked_at IS NULL",
      )
        .bind(at, reauthPurpose, assurance, auth.session.id, userId)
        .run();
    }
    await recordSecurityEvent(env, {
      userId,
      sessionId: auth.session.id,
      type: "reauthenticated",
      method,
    });
    if (reauthPurpose === metadataScope) {
      const state = await recentVerificationStatus(env, auth, policy);
      if (!state || state.status !== "active")
        return errorResponse("认证请求已失效，请重新确认身份", 401);
      return jsonResponse({
        ok: true,
        expiresAt: state.expiresAt,
        recentVerification: state,
      });
    }
    return jsonResponse({ ok: true, expiresAt: at + 300 });
  }
  if (purpose !== "login") return errorResponse("认证用途无效", 400);
  if (policy.staffStrongRequired && assurance !== "phishing_resistant") {
    if (
      policy.passkeyCount === 0 &&
      env.AUTH_STAFF_ENROLLMENT_ALLOWED === "true" &&
      (method === "password" || method === "totp")
    ) {
      const binding = randomSecret();
      const restricted = await createAuthTransaction(env, {
        userId,
        purpose: "enrollment",
        method: "passkey",
        metadata: {
          binding: await hashSecret(binding),
          epoch: user.session_epoch,
          methods,
        },
      });
      await recordSecurityEvent(env, {
        userId,
        type: "enrollment_started",
        method: "passkey",
      });
      const response = jsonResponse(
        { status: "requires_enrollment", ...restricted, methods: ["passkey"] },
        200,
        { "Set-Cookie": makeCookie(enrollmentCookie, binding, 300) },
      );
      response.headers.append("Set-Cookie", clearCookie(pendingCookie));
      return response;
    }
    return jsonResponse(
      {
        error: "此账户需要已登记的抗钓鱼认证方式",
        code: "ENROLLMENT_REQUIRED",
      },
      403,
    );
  }
  if (assurance === "single" && method === "passkey" && !userVerified)
    return errorResponse("请完成通行密钥本地身份确认", 401);
  const issued = await createInteractiveSession(env, request, {
    userId,
    sessionEpoch: user.session_epoch,
    methods,
    assurance,
  });
  const response = jsonResponse(
    {
      status: "authenticated",
      user: {
        id: user.id,
        username: user.username,
        role: user.role,
        accessLevel: user.roster_verified ? user.access_level : 0,
      },
      session: issued.session,
    },
    200,
    { "Set-Cookie": issued.cookie },
  );
  response.headers.append("Set-Cookie", clearCookie(pendingCookie));
  return response;
}
export async function legacyPolicyPermits(env, user, enforcement) {
  if (!(enforcement ?? (await centralSessionActive(env)))) return true;
  const policy = await policyFor(env, user);
  return !policy.totpEnabled && !policy.staffStrongRequired;
}
export async function interactivePolicyPermits(env, auth) {
  const policy = await policyFor(env, auth.user);
  if (
    auth.session.methods?.includes("voluntary_passkey") &&
    ((await authPolicyEnforced(env)) ||
      policy.staffStrongRequired ||
      policy.totpScope === "global")
  )
    return false;
  return (
    (!policy.staffStrongRequired ||
      auth.session.assurance === "phishing_resistant") &&
    (!policy.totpEnabled || auth.session.assurance !== "single")
  );
}
