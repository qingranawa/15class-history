import {
  metadataScope,
  recentGrantsEnabled,
  recentVerificationStatus,
  terminateRecentGrant,
} from "./recent-grants.js";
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
  passkeyCredentialStage,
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
// Only already-completed events have a successful result. A request to
// enroll is pending, and unknown event types are recorded without a verdict.
const completedSecurityEvents = new Set([
  "session_created",
  "session_revoked",
  "other_sessions_revoked",
  "reauthenticated",
  "enrollment_consumed",
  "password_changed",
  "password_reset",
  "passkey_registered",
  "passkey_renamed",
  "passkey_revoked",
  "totp_enabled",
  "totp_disabled",
  "totp_recovered",
  "recovery_code_used",
  "recovery_codes_regenerated",
  "email_changed",
  "email_verified",
  "social_linked",
  "social_unlinked",
]);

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
      ].includes(body?.purpose) &&
      !(body?.purpose === metadataScope && (await recentGrantsEnabled(env)))
    )
      return errorResponse("认证用途无效", 400);
    const policy = await getAuthenticationPolicy(env, user);
    // A passkey ceremony is available only on its approved relying-party origin.
    // Do not present a method the existing server verification route cannot use.
    const passkeyAvailable =
      policy.passkeyCount > 0 &&
      new URL(request.url).origin === "https://history.qingran.vip" &&
      (await passkeyCredentialStage(env)).available;
    const methods = policy.staffStrongRequired
      ? passkeyAvailable
        ? ["passkey"]
        : []
      : ["password", ...(passkeyAvailable ? ["passkey"] : [])];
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
      recentContext: transaction.metadata.recentContext ?? null,
    });
  }
  if (path === "/api/auth/recent-verification" && method === "GET") {
    const state = await recentVerificationStatus(
      env,
      auth,
      await getAuthenticationPolicy(env, user),
    );
    return jsonResponse({
      available: Boolean(state),
      recentVerification: state,
    });
  }
  if (path === "/api/auth/recent-verification/end" && method === "POST") {
    if (!(await terminateRecentGrant(env, auth)))
      return errorResponse("未能确认已结束，请重试", 409);
    return jsonResponse({
      ok: true,
      recentVerification: await recentVerificationStatus(
        env,
        auth,
        await getAuthenticationPolicy(env, user),
      ),
    });
  }
  if (path === "/api/auth/security" && method === "GET") {
    // The interactive session and its policy have already been validated above.
    // These independent display reads do not authorize a new operation.
    const policyRead = getAuthenticationPolicy(env, user);
    const [policy, display, available] = await Promise.all([
      policyRead,
      policyRead.then((policy) => {
        // The fresh display policy chooses exactly one recovery table. Do not
        // read either table when the account has no enabled authenticator.
        const recoveryTable =
          policy.totpScope === "voluntary"
            ? "auth_voluntary_recovery_codes"
            : policy.totpScope === "global"
              ? "auth_recovery_codes"
              : null;
        return env.DB.prepare(
          `WITH subject(user_id) AS (VALUES(?))
           SELECT u.password_hash IS NOT NULL AS configured,
             e.verified_at,e.normalized_email,
             ${recoveryTable ? `(SELECT COUNT(*) FROM ${recoveryTable} r WHERE r.user_id=subject.user_id AND r.consumed_at IS NULL)` : "0"} AS recovery
           FROM subject LEFT JOIN users u ON u.id=subject.user_id
             LEFT JOIN auth_emails e ON e.user_id=subject.user_id`,
        )
          .bind(user.id)
          .first();
      }),
      getAuthCapabilities(env, request),
    ]);
    const masked = display?.normalized_email
      ? display.normalized_email.slice(0, 1) +
        "***@" +
        display.normalized_email.split("@")[1]
      : null;
    return jsonResponse({
      password: { configured: Boolean(display?.configured) },
      email: { masked, verified: Boolean(display?.verified_at) },
      mfa: {
        totpEnabled: policy.totpEnabled,
        passkeyCount: policy.passkeyCount,
        recoveryCodesRemaining: Number(display?.recovery || 0),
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
      available,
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
    // A single-factor sign-in session cannot become a trusted-device
    // registration by repeating recent confirmation. Ask for a fresh strong
    // login instead of presenting an impossible reauthentication loop.
    if (session.assurance === "single")
      return jsonResponse(
        {
          error: "请使用已登记的强认证方式重新登录后登记可信设备",
          code: "STRONG_SESSION_REQUIRED",
        },
        403,
      );
    if (recent.error)
      return jsonResponse(
        {
          error: recent.error,
          code: recent.code,
          purpose: "credential_change",
        },
        recent.status || 401,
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
        {
          error: recent.error,
          code: recent.code,
          purpose: "credential_change",
        },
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
    const params = new URL(request.url).searchParams;
    const limit = params.has("limit") ? Number(params.get("limit")) : 20;
    const cursor = params.get("cursor");
    const bound = cursor?.match(/^(\d{1,12}):([a-f0-9-]{36})$/i);
    if (
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 100 ||
      (cursor !== null && (!bound || !Number.isSafeInteger(Number(bound[1]))))
    )
      return errorResponse("安全活动分页参数无效", 400);
    const values = [user.id];
    if (bound) values.push(Number(bound[1]), Number(bound[1]), bound[2]);
    values.push(limit + 1);
    // Only the owner's events and their own associated session metadata.
    // An absent or historical session label remains unknown, never inferred.
    const [result, notices] = await Promise.all([
      env.DB.prepare(
        `SELECT e.id,e.type,e.method,e.created_at,s.device_label,s.methods
         FROM auth_security_events e
         LEFT JOIN auth_sessions s ON s.id=e.session_id AND s.user_id=e.user_id
         WHERE e.user_id=? ${bound ? "AND (e.created_at<? OR (e.created_at=? AND e.id<?))" : ""}
         ORDER BY e.created_at DESC,e.id DESC LIMIT ?`,
      )
        .bind(...values)
        .all(),
      listSecurityNotices(env, user.id)
        .then(
          (rows) =>
            new Map(
              rows.map((notice) => [notice.eventId, notice.noticeStatus]),
            ),
        )
        // Read compatibility before additive migration.
        .catch(() => new Map()),
    ]);
    const rows = result.results.slice(0, limit);
    const last = rows.at(-1);
    return jsonResponse({
      items: rows.map((row) => {
        let methods = [];
        if (row.type === "session_created" && row.methods) {
          try {
            const saved = JSON.parse(row.methods);
            if (Array.isArray(saved))
              methods = saved.filter((value) => typeof value === "string");
          } catch {
            // Historical or malformed metadata is not reliable.
          }
        }
        return {
          id: row.id,
          kind: row.type,
          method: typeof row.method === "string" ? row.method : null,
          methods,
          ...(notices.has(row.id) ? { noticeStatus: notices.get(row.id) } : {}),
          createdAt: row.created_at,
          deviceLabel: row.device_label ?? null,
          result:
            row.type === "enrollment_started"
              ? "pending"
              : completedSecurityEvents.has(row.type)
                ? "success"
                : "recorded",
        };
      }),
      nextCursor:
        result.results.length > limit && last
          ? last.created_at + ":" + last.id
          : null,
    });
  }
  return errorResponse("功能尚未配置", 403);
}
