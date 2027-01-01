import { listSecurityNotices } from "./security-notices.js";
import { takeAuthRate } from "../routes/auth.js";
import { requireRecentAuthentication } from "./session-policy.js";
import { verifyAccountPassword } from "./password-kdf.js";
import {
  createAuthTransaction,
  getAuthTransaction,
  consumeAuthTransaction,
} from "./transactions.js";
import { jsonResponse, errorResponse, parseBody } from "../utils.js";
import {
  centralSessionActive,
  readInteractiveSession,
  revokeInteractiveSession,
  revokeOtherSessions,
  clearCookie,
  sameOriginMutation,
  makeCookie,
  randomSecret,
  hashSecret,
} from "./session-store.js";
import {
  getAuthCapabilities,
  getAuthenticationPolicy,
  interactivePolicyPermits,
  completeVerifiedAuthentication,
} from "./session-policy.js";
export async function handleSessionRoutes(request, env, path) {
  const method = request.method;
  if (path === "/api/auth/capabilities" && method === "GET")
    return jsonResponse(await getAuthCapabilities(env, request));
  if (!(await centralSessionActive(env)))
    return errorResponse("统一会话尚未启用", 403);
  if (!sameOriginMutation(request)) return errorResponse("请求来源无效", 403);
  const auth = await readInteractiveSession(request, env);
  if (!auth || !(await interactivePolicyPermits(env, auth)))
    return errorResponse("请重新登录后办理", 401);
  const { user, session } = auth;
  if (path === "/api/auth/reauth/start" && method === "POST") {
    if (!(await takeAuthRate(env, "reauth-start", String(user.id), 12)))
      return errorResponse("近期认证请求过于频繁", 429);
    const body = await parseBody(request);
    if (
      ![
        "credential_change",
        "permission_change",
        "data_delete",
        "mcp_authorization",
        "publication",
      ].includes(body?.purpose)
    )
      return errorResponse("认证用途无效", 400);
    const policy = await getAuthenticationPolicy(env, user);
    const methods = policy.staffStrongRequired
      ? ["passkey"]
      : ["password", ...(policy.passkeyCount ? ["passkey"] : [])];
    const transaction = await createAuthTransaction(env, {
      userId: user.id,
      sessionId: session.id,
      purpose: "reauth",
      method: "password",
      metadata: { purpose: body.purpose },
    });
    return jsonResponse({ ...transaction, methods });
  }
  if (path === "/api/auth/reauth/verify" && method === "POST") {
    if (!(await takeAuthRate(env, "reauth-verify", String(user.id), 8)))
      return errorResponse("近期认证请求过于频繁", 429);
    const body = await parseBody(request);
    if (body?.method !== "password" || typeof body.proof !== "string")
      return errorResponse("认证方式无效", 400);
    const binding = {
      transactionId: body.transactionId,
      userId: user.id,
      sessionId: session.id,
      purpose: "reauth",
      method: "password",
    };
    const transaction = await getAuthTransaction(env, binding);
    const policy = await getAuthenticationPolicy(env, user);
    if (!transaction || policy.staffStrongRequired)
      return errorResponse("请使用符合当前安全策略的认证方式", 401);
    // A password challenge is single-attempt. Incorrect attempts require a new time-limited transaction.
    if (!(await consumeAuthTransaction(env, binding)))
      return errorResponse("认证请求已失效", 401);
    const row = await env.DB.prepare(
      "SELECT password_hash FROM users WHERE id=? AND is_active=1",
    )
      .bind(user.id)
      .first();
    if (!row) return errorResponse("身份确认失败", 401);
    const valid = await verifyAccountPassword(
      env,
      body.proof,
      row.password_hash,
    );
    if (valid === null)
      return errorResponse("密码验证暂不可用，请稍后重试", 503);
    if (!valid) return errorResponse("身份确认失败", 401);
    return completeVerifiedAuthentication(env, request, {
      userId: user.id,
      method: "password",
      verifiedAt: Math.floor(Date.now() / 1000),
      userVerified: false,
      purpose: "reauth",
      reauthPurpose: transaction.metadata.purpose,
    });
  }
  if (path === "/api/auth/security" && method === "GET") {
    const policy = await getAuthenticationPolicy(env, user);
    const [password, email, recovery] = await Promise.all([
      env.DB.prepare(
        "SELECT password_hash IS NOT NULL AS configured FROM users WHERE id=?",
      )
        .bind(user.id)
        .first(),
      env.DB.prepare(
        "SELECT verified_at,normalized_email FROM auth_emails WHERE user_id=?",
      )
        .bind(user.id)
        .first(),
      env.DB.prepare(
        "SELECT COUNT(*) AS count FROM auth_recovery_codes WHERE user_id=? AND consumed_at IS NULL",
      )
        .bind(user.id)
        .first(),
    ]);
    const masked = email?.normalized_email
      ? email.normalized_email.slice(0, 1) +
        "***@" +
        email.normalized_email.split("@")[1]
      : null;
    return jsonResponse({
      password: { configured: Boolean(password?.configured) },
      email: { masked, verified: Boolean(email?.verified_at) },
      mfa: {
        totpEnabled: policy.totpEnabled,
        passkeyCount: policy.passkeyCount,
        recoveryCodesRemaining: Number(recovery?.count || 0),
      },
      policy: {
        requiredMethods: policy.staffStrongRequired
          ? ["passkey"]
          : policy.totpEnabled
            ? ["totp"]
            : [],
        enrollmentRequired:
          policy.staffStrongRequired && policy.passkeyCount === 0,
      },
      session,
      available: await getAuthCapabilities(env, request),
    });
  }
  if (path === "/api/auth/trusted-devices" && method === "GET") {
    const time = Math.floor(Date.now() / 1000);
    // A registration's lifetime is independent of its associated session.
    const result = await env.DB.prepare(
      `SELECT d.id,d.created_at,d.expires_at,d.last_used_at,d.label,
        CASE WHEN s.revoked_at IS NULL AND s.expires_at>? AND s.idle_expires_at>? AND u.is_active=1 AND u.deleted_at IS NULL AND s.session_epoch=u.session_epoch THEN 1 ELSE 0 END AS session_active
        FROM auth_trusted_devices d JOIN auth_sessions s ON s.id=d.session_id JOIN users u ON u.id=s.user_id
        WHERE d.user_id=? AND s.user_id=? AND d.revoked_at IS NULL AND d.expires_at>?`,
    )
      .bind(time, time, user.id, user.id, time)
      .all();
    return jsonResponse({
      items: result.results.map((row) => ({
        id: row.id,
        name: row.label,
        createdAt: row.created_at,
        lastUsedAt: row.last_used_at,
        expiresAt: row.expires_at,
        sessionActive: Boolean(row.session_active),
      })),
    });
  }
  if (path === "/api/auth/trusted-devices" && method === "POST") {
    const recent = await requireRecentAuthentication(
      request,
      env,
      "credential_change",
    );
    if (recent.error || session.assurance === "single")
      return jsonResponse(
        {
          error: "可信设备登记需要近期多因素身份确认",
          code: "REAUTH_REQUIRED",
        },
        401,
      );
    const body = await parseBody(request);
    if (
      typeof body?.name !== "string" ||
      !body.name.trim() ||
      body.name.trim().length > 64
    )
      return errorResponse("设备名称无效", 400);
    const id = crypto.randomUUID(),
      secret = randomSecret(),
      time = Math.floor(Date.now() / 1000),
      age = 30 * 86400;
    await env.DB.prepare(
      "INSERT INTO auth_trusted_devices(id,user_id,session_id,secret_hash,label,created_at,expires_at) VALUES(?,?,?,?,?,?,?)",
    )
      .bind(
        id,
        user.id,
        session.id,
        await hashSecret(secret),
        body.name.trim(),
        time,
        time + age,
      )
      .run();
    return jsonResponse({ ok: true, id }, 201, {
      "Set-Cookie": makeCookie("__Host-history-trusted", secret, age),
    });
  }
  const device = path.match(/^\/api\/auth\/trusted-devices\/([a-f0-9-]{36})$/i);
  if (device && method === "DELETE") {
    const recent = await requireRecentAuthentication(
      request,
      env,
      "credential_change",
    );
    if (recent.error)
      return jsonResponse(
        { error: recent.error, code: recent.code },
        recent.status,
      );
    const result = await env.DB.prepare(
      "UPDATE auth_trusted_devices SET revoked_at=? WHERE user_id=? AND id=? AND revoked_at IS NULL",
    )
      .bind(Math.floor(Date.now() / 1000), user.id, device[1])
      .run();
    if (!result.meta.changes) return errorResponse("可信设备记录不存在", 404);
    return jsonResponse({ ok: true });
  }
  if (path === "/api/auth/sessions" && method === "GET") {
    const result = await env.DB.prepare(
      "SELECT id,methods,assurance,device_label,created_at,last_seen_at,expires_at FROM auth_sessions WHERE user_id=? AND session_epoch=? AND revoked_at IS NULL AND expires_at>? AND idle_expires_at>? ORDER BY last_seen_at DESC LIMIT 100",
    )
      .bind(
        user.id,
        user.session_epoch,
        Math.floor(Date.now() / 1000),
        Math.floor(Date.now() / 1000),
      )
      .all();
    return jsonResponse({
      items: result.results.map((row) => ({
        id: row.id,
        current: row.id === session.id,
        methods: JSON.parse(row.methods),
        assurance: row.assurance,
        deviceLabel: row.device_label,
        createdAt: row.created_at,
        lastSeenAt: row.last_seen_at,
        expiresAt: row.expires_at,
      })),
      legacySessionNotice: "迁移前的会话不在此清单中",
    });
  }
  if (path === "/api/auth/sessions/revoke-others" && method === "POST") {
    const revoked = await revokeOtherSessions(env, {
      userId: user.id,
      sessionId: session.id,
      sessionEpoch: user.session_epoch,
    });
    return jsonResponse({ ok: true, revoked });
  }
  if (
    (path === "/api/auth/sessions/logout" ||
      path === "/api/auth/revoke-session") &&
    method === "POST"
  ) {
    await revokeInteractiveSession(env, {
      userId: user.id,
      sessionId: session.id,
    });
    return jsonResponse({ ok: true, revoked: true }, 200, {
      "Set-Cookie": clearCookie(),
    });
  }
  const match = path.match(/^\/api\/auth\/sessions\/([a-f0-9-]{36})$/i);
  if (match && method === "DELETE") {
    if (
      !(await revokeInteractiveSession(env, {
        userId: user.id,
        sessionId: match[1],
      }))
    )
      return errorResponse("会话不存在或已注销", 404);
    return jsonResponse(
      { ok: true },
      200,
      match[1] === session.id ? { "Set-Cookie": clearCookie() } : {},
    );
  }
  if (path === "/api/auth/security-events" && method === "GET") {
    const result = await env.DB.prepare(
      "SELECT id,type,created_at FROM auth_security_events WHERE user_id=? ORDER BY created_at DESC,id DESC LIMIT 100",
    )
      .bind(user.id)
      .all();
    let notices = new Map();
    try {
      notices = new Map(
        (await listSecurityNotices(env, user.id)).map((notice) => [
          notice.eventId,
          notice.noticeStatus,
        ]),
      );
    } catch {
      // Read compatibility before additive migration.
    }
    return jsonResponse({
      items: result.results.map((row) => ({
        id: row.id,
        kind: row.type,
        ...(notices.has(row.id) ? { noticeStatus: notices.get(row.id) } : {}),
        createdAt: row.created_at,
        deviceLabel: null,
        result: "success",
      })),
      nextCursor: null,
    });
  }
  return errorResponse("功能尚未配置", 403);
}
