// ===================== 认证中间件 =====================
import { verifyJWT, hasMinRole, ROLE_LEVELS } from "./utils.js";
import {
  readInteractiveSession,
  cookieValue,
  SESSION_COOKIE,
  centralSessionActive,
} from "./auth/session-store.js";
import {
  legacyPolicyPermits,
  sensitivePurpose,
  requireRecentAuthentication,
  interactivePolicyPermits,
} from "./auth/session-policy.js";

/** 从请求中提取 Bearer token */
function extractToken(request) {
  const auth = request.headers.get("Authorization");
  if (!auth || !auth.startsWith("Bearer ")) return null;
  return auth.slice(7);
}

/** 将 MCP 限定凭据映射到单一 API 权限；未列出的操作一律拒绝。 */
export function pluginScope(request) {
  const path = new URL(request.url).pathname;
  const method = request.method;
  if (
    (path === "/api/rights/admin/cases" ||
      /^\/api\/rights\/admin\/cases\/QR-[a-f0-9]{32}$/.test(path)) &&
    method === "GET"
  )
    return "rights:read";
  if (
    /^\/api\/rights\/admin\/cases\/QR-[a-f0-9]{32}\/action$/.test(path) &&
    method === "PUT"
  )
    return "rights:review";
  if (path === "/api/recruitment/admin/config" && method === "GET")
    return "recruitment:read";
  if (path === "/api/recruitment/admin/config" && method === "PUT")
    return "recruitment:configure";
  if (
    method === "GET" &&
    /^\/api\/recruitment\/admin\/applications(?:\/APP-[a-f0-9-]{36})?$/i.test(
      path,
    )
  )
    return "recruitment:read";
  if (
    method === "PUT" &&
    /^\/api\/recruitment\/admin\/applications\/APP-[a-f0-9-]{36}\/review$/i.test(
      path,
    )
  )
    return "recruitment:review";
  if (path === "/api/roster/meta" && method === "GET") return "roster:read";
  if (path === "/api/roster/summary" && method === "GET") return "roster:read";
  if (path === "/api/auth/me" && method === "GET") return "identity:read";
  if (path === "/api/records" && method === "GET") return "records:read";
  if (path === "/api/records" && method === "POST") return "records:create";
  if (/^\/api\/records\/\d+$/.test(path) && method === "PUT")
    return "records:update";
  if (/^\/api\/records\/\d+$/.test(path) && method === "DELETE")
    return "records:delete";
  if (/^\/api\/records\/\d+\/submit-review$/.test(path) && method === "POST")
    return "records:submit";
  if (/^\/api\/records\/\d+\/review$/.test(path) && method === "POST")
    return "records:review";
  if (path === "/api/records/access-level" && method === "PUT")
    return "records:update";
  if (path === "/api/characters" && method === "GET") return "characters:read";
  if (path === "/api/characters" && method === "POST")
    return "characters:create";
  if (/^\/api\/characters\/\d+$/.test(path) && method === "PUT")
    return "characters:update";
  if (/^\/api\/characters\/\d+$/.test(path) && method === "DELETE")
    return "characters:delete";
  if (path === "/api/materials" && method === "GET") return "materials:read";
  if (path === "/api/materials" && method === "POST") return "materials:create";
  if (/^\/api\/materials\/\d+$/.test(path) && method === "PUT")
    return "materials:update";
  if (/^\/api\/materials\/\d+$/.test(path) && method === "DELETE")
    return "materials:delete";
  if (/^\/api\/materials\/\d+\/decision$/.test(path) && method === "PUT")
    return "materials:decision";
  if (path === "/api/users" && method === "GET") return "users:read";
  if (/^\/api\/users\/\d+\/role$/.test(path) && method === "PUT")
    return "users:role";
  if (/^\/api\/users\/\d+\/access-level$/.test(path) && method === "PUT")
    return "users:role";
  if (/^\/api\/users\/\d+$/.test(path) && method === "DELETE")
    return "users:delete";
  if (
    method === "GET" &&
    /^\/api\/(?:committee-history(?:\/\d+)?|biographies(?:\/me|\/\d+\/revisions)?|topics|timeline|commemorations(?:\/today)?|records\/\d+\/(?:versions|relations)|record-versions\/\d+)$/.test(
      path,
    )
  )
    return "editorial:read";
  if (
    method === "POST" &&
    (/^\/api\/(?:committee-history|biographies\/me|topics|timeline|commemorations)$/.test(
      path,
    ) ||
      /^\/api\/records\/\d+\/(?:versions|relations)$/.test(path))
  )
    return "editorial:create";
  if (
    (method === "PUT" &&
      /^\/api\/(?:committee-history|biographies|topics|commemorations)\/\d+$/.test(
        path,
      )) ||
    (method === "POST" && /^\/api\/commemorations\/\d+$/.test(path)) ||
    (method === "PUT" &&
      /^\/api\/(?:record-versions\/\d+|records\/\d+\/default-version)$/.test(
        path,
      ))
  )
    return "editorial:update";
  if (
    method === "DELETE" &&
    /^\/api\/(?:record-versions|relations|timeline|committee-history|biographies|topics|commemorations)\/\d+$/.test(
      path,
    )
  )
    return "editorial:delete";
  if (path === "/api/logs" && method === "GET") return "audit:read";
  if (path === "/api/config" && method === "GET") return "config:read";
  if (path === "/api/config" && method === "PUT") return "config:update";
  return null;
}

const COMPATIBLE_PLUGIN_SCOPES = {
  "editorial:read": ["editorial:read", "records:read"],
  "editorial:create": ["editorial:create", "records:create"],
  "editorial:update": ["editorial:update", "records:update"],
  "editorial:delete": ["editorial:delete", "records:delete"],
  "roster:read": ["roster:read", "users:read"],
  "roster:write": ["roster:write", "users:role"],
};

/** 认证中间件：验证 JWT 并将 user 附加到 request */
export async function withAuth(request, env) {
  const token = extractToken(request);
  if (cookieValue(request, SESSION_COOKIE) && !token?.startsWith("hpc_")) {
    const auth = await readInteractiveSession(request, env);
    if (!auth) return { error: "认证已失效，请重新登录", status: 401 };
    if (!(await interactivePolicyPermits(env, auth)))
      return { error: "请使用已启用的认证方式重新登录", status: 401 };
    const purpose = sensitivePurpose(request);
    if (
      purpose &&
      (await requireRecentAuthentication(request, env, purpose)).error
    ) {
      // Only the existing role-restoration handler consumes this internal
      // context to offer a recoverable confirmation, never as authorization.
      if (
        (purpose === "permission_change" &&
          /^\/api\/users\/\d+\/role$/.test(new URL(request.url).pathname)) ||
        (purpose === "data_delete" &&
          request.method === "DELETE" &&
          /^\/api\/records\/\d+$/.test(new URL(request.url).pathname))
      )
        return {
          error: "此操作需要近期身份确认",
          status: 401,
          recentRequired: true,
          recentUser: auth.user,
          code: "REAUTH_REQUIRED",
          purpose,
        };
      return {
        error: "此操作需要近期身份确认",
        status: 401,
        code: "REAUTH_REQUIRED",
        purpose,
      };
    }
    return auth;
  }
  if (!token) return { error: "未提供认证令牌", status: 401 };

  if (token.startsWith("hpc_")) {
    if (!/^hpc_[0-9a-f]{64}$/.test(token))
      return { error: "插件凭证无效", status: 401 };
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(token),
    );
    const tokenHash = [...new Uint8Array(digest)]
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
    const credential = await env.DB.prepare(
      `SELECT user_id, scopes, expires_at, revoked_at
      FROM plugin_credentials WHERE token_hash=?`,
    )
      .bind(tokenHash)
      .first();
    if (
      !credential ||
      credential.revoked_at != null ||
      credential.expires_at <= Math.floor(Date.now() / 1000)
    ) {
      return { error: "插件凭证已失效", status: 401 };
    }
    const requiredScope = pluginScope(request);
    let scopes;
    try {
      scopes = JSON.parse(credential.scopes);
    } catch {
      return { error: "插件凭证无效", status: 401 };
    }
    const acceptedScopes = COMPATIBLE_PLUGIN_SCOPES[requiredScope] || [
      requiredScope,
    ];
    if (
      !requiredScope ||
      !Array.isArray(scopes) ||
      !acceptedScopes.some((scope) => scopes.includes(scope))
    ) {
      return { error: "插件凭证权限不足", status: 403 };
    }
    const user = await env.DB.prepare(
      `SELECT id, username, role, access_level, roster_exam_no, is_active, session_epoch, EXISTS(SELECT 1 FROM class_roster r WHERE r.exam_no=users.roster_exam_no AND r.bound_at IS NOT NULL AND r.revoked_at IS NULL) AS roster_verified
      FROM users WHERE id=?`,
    )
      .bind(credential.user_id)
      .first();
    if (!user || user.is_active === 0)
      return { error: "用户不存在或已停用", status: 401 };
    return { user, credentialType: "plugin" };
  }

  const payload = await verifyJWT(token, env.JWT_SECRET);
  if (!payload) return { error: "认证已过期或无效，请重新登录", status: 401 };

  const sessionDigest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(token),
  );
  const sessionHash = [...new Uint8Array(sessionDigest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  const revoked = await env.DB.prepare(
    "SELECT token_hash FROM revoked_session_tokens WHERE token_hash=?",
  )
    .bind(sessionHash)
    .first();
  if (revoked) return { error: "认证已撤销，请重新登录", status: 401 };

  // 查询用户最新信息（确保角色是最新的）
  const user = await env.DB.prepare(
    "SELECT id, username, role, access_level, roster_exam_no, is_active, session_epoch, EXISTS(SELECT 1 FROM class_roster r WHERE r.exam_no=users.roster_exam_no AND r.bound_at IS NOT NULL AND r.revoked_at IS NULL) AS roster_verified, COALESCE((SELECT config_value FROM system_config WHERE config_key = 'auth_policy_migrated'), '0') AS auth_policy_marker, COALESCE((SELECT config_value FROM system_config WHERE config_key = 'auth_voluntary_passkeys_started'), '0') AS voluntary_passkey_marker, COALESCE((SELECT config_value FROM system_config WHERE config_key='auth_voluntary_totp_started'),'0') AS voluntary_totp_marker FROM users WHERE id = ?",
  )
    .bind(payload.userId)
    .first();

  if (!user || user.is_active === 0)
    return { error: "用户不存在或已停用", status: 401 };

  const tokenEpoch = Number.isInteger(payload.sessionEpoch)
    ? payload.sessionEpoch
    : 0;
  const userEpoch = Number.isInteger(user.session_epoch)
    ? user.session_epoch
    : 0;
  if (tokenEpoch !== userEpoch)
    return { error: "认证已失效，请重新登录", status: 401 };

  const {
    auth_policy_marker: marker,
    voluntary_passkey_marker: voluntary,
    voluntary_totp_marker: voluntaryTotp,
    ...identity
  } = user;
  const enforcement = await centralSessionActive(
    env,
    marker,
    voluntary,
    voluntaryTotp,
  );
  if (enforcement && sensitivePurpose(request))
    return { error: "请重新登录后确认身份", status: 401 };
  if (!(await legacyPolicyPermits(env, identity, enforcement)))
    return { error: "请使用已启用的认证方式重新登录", status: 401 };
  return { user: identity };
}

/** 角色检查：返回错误或 null（表示通过） */
export function requireRole(user, ...roles) {
  for (const role of roles) {
    if (hasMinRole(user.role, role)) return null;
  }
  return { error: "权限不足，无法执行此操作", status: 403 };
}

/** 检查是否可管理目标用户（处理特殊权限规则） */
export function canManageUser(actor, target) {
  if (!actor || !target) return false;
  if (target.id != null && target.id === actor.id) return false;
  // 仅主任可管理同级领导；常务副主任不得管理或任命主任。
  if (actor.role === "Chairperson") return true;
  if (actor.role === "ExecutiveDeputyChair")
    return target.role !== "Chairperson";
  const actorLevel = ROLE_LEVELS[actor.role] || 0;
  const targetLevel = ROLE_LEVELS[target.role] || 0;

  // 不能管理同级或更高级
  if (targetLevel >= actorLevel) return false;

  // DeputySupervisor 不能管理 SupervisorGeneral
  if (actor.role === "DeputySupervisor" && target.role === "SupervisorGeneral")
    return false;

  // ExecutiveDeputyChair 不能管理 Chairperson
  if (actor.role === "ExecutiveDeputyChair" && target.role === "Chairperson")
    return false;

  return true;
}

/** 审计日志 */
export async function createAuditLog(
  db,
  userId,
  action,
  targetType = null,
  targetId = null,
  details = null,
) {
  await db
    .prepare(
      "INSERT INTO audit_logs (user_id, action, target_type, target_id, details) VALUES (?, ?, ?, ?, ?)",
    )
    .bind(userId, action, targetType, targetId, details)
    .run();
}

/** 读取等级字段时限定在有效域；异常值按公开级别处理，避免越界授权。 */
export function getAccessLevel(user) {
  // Committee leadership is an independent authorization dimension. Leaders
  // can access all member content for management without changing the stored
  // class access level or requiring a roster binding.
  if (hasMinRole(user?.role, "Chairperson")) return 5;
  // Stored member clearance is not an independent identity proof.
  if (user?.roster_verified !== true && user?.roster_verified !== 1) return 0;
  return Number.isInteger(user?.access_level) &&
    user.access_level >= 0 &&
    user.access_level <= 5
    ? user.access_level
    : 0;
}

/** 内容访问等级与管理角色分离；等级 0 为公开，等级 1–5 向下继承。 */
export function canReadLevel(user, requiredLevel = 0) {
  const level = getAccessLevel(user);
  return (
    Number.isInteger(level) &&
    level >= 0 &&
    level <= 5 &&
    Number.isInteger(requiredLevel) &&
    requiredLevel >= 0 &&
    requiredLevel <= 5 &&
    level >= requiredLevel
  );
}

export function requireAccessLevel(user, requiredLevel) {
  return canReadLevel(user, requiredLevel)
    ? null
    : { error: "权限不足，无法访问此内容", status: 403 };
}

// 仅在明确的史事管理请求中使用委员会权限，普通阅读仍遵守内容等级。
export function getRecordAccessLevel(user, request) {
  if (
    user &&
    request.headers.get("X-Record-Management") === "true" &&
    !requireRole(user, "SupervisorGeneral")
  )
    return 6;
  return getAccessLevel(user);
}

export function requireRecordAccessLevel(user, level, request) {
  const allowed = getRecordAccessLevel(user, request);
  return Number.isInteger(level) && level >= 0 && level <= allowed
    ? null
    : { error: "权限不足，无法访问此内容", status: 403 };
}
