import { collectionRows } from "./editorial.js";
import { personnelChangeDetails } from "./personnel-audit.js";
// ===================== 用户管理路由 =====================
import { jsonResponse, errorResponse, parseBody } from "../utils.js";
import {
  withAuth,
  requireRole,
  canManageUser,
  getAccessLevel,
} from "../middleware.js";
import {
  executeIdempotentMutation,
  expectedRevision,
  revisionConflict,
} from "./editorial.js";

const ADMIN_ROLES = [
  "MaterialCollector",
  "DraftWriter",
  "Reviewer",
  "SupervisorGeneral",
  "DeputySupervisor",
  "Chairperson",
  "ExecutiveDeputyChair",
];
const DEFAULT_GRADE = "八上";
const VALID_GRADES = ["七上", "七下", "八上", "八下", "九上", "九下"];

async function getDefaultGrade(env) {
  try {
    const config = await env.DB.prepare(
      "SELECT config_value FROM system_config WHERE config_key = 'default_grade'",
    ).first();
    if (!config) return { value: DEFAULT_GRADE };
    if (!VALID_GRADES.includes(config.config_value)) {
      console.warn("Invalid default grade configuration");
      return { response: errorResponse("默认学期配置无效，请联系管理员", 503) };
    }
    return { value: config.config_value };
  } catch {
    console.warn("Unable to read default grade configuration");
    return { response: errorResponse("暂时无法读取默认学期，请稍后重试", 503) };
  }
}

/** GET /api/users —— 用户列表 */
export async function handleListUsers(request, env) {
  const auth = await withAuth(request, env);
  if (auth.error) return errorResponse(auth.error, auth.status);

  const roleErr = requireRole(auth.user, "SupervisorGeneral");
  if (roleErr) return errorResponse(roleErr.error, roleErr.status);

  const page = await collectionRows(
    env.DB,
    request,
    "SELECT id, username, role, access_level, roster_exam_no, revision, created_at, updated_at FROM users WHERE is_active=1 ORDER BY id ASC",
    [],
  );
  if (page.response) return page.response;
  const rows =
    auth.credentialType === "plugin"
      ? page.results.map(({ roster_exam_no, ...row }) => ({
          ...row,
          roster_verified: Boolean(roster_exam_no),
        }))
      : page.results;
  return page.respond(rows);
}

/** PUT /api/users/:id/role —— 修改用户角色 */
export async function handleUpdateUserRole(request, env, userId) {
  const auth = await withAuth(request, env);
  if (auth.error) {
    if (
      auth.recentRequired &&
      auth.recentUser &&
      !requireRole(auth.recentUser, "SupervisorGeneral")
    ) {
      const body = await parseBody(request.clone());
      const target = await env.DB.prepare(
        "SELECT id,role FROM users WHERE id=?",
      )
        .bind(userId)
        .first();
      if (
        body?.role === "user" &&
        Object.keys(body).length === 1 &&
        target &&
        target.role !== "user" &&
        canManageUser(auth.recentUser, target) &&
        canManageUser(auth.recentUser, { id: target.id, role: "user" })
      ) {
        return jsonResponse(
          {
            error: auth.error,
            code: "REAUTH_REQUIRED",
            purpose: "permission_change",
          },
          401,
        );
      }
    }
    return errorResponse(auth.error, auth.status);
  }

  const roleErr = requireRole(auth.user, "SupervisorGeneral");
  if (roleErr) return errorResponse(roleErr.error, roleErr.status);

  const target = await env.DB.prepare(
    "SELECT id, username, role, revision, roster_exam_no FROM users WHERE id = ?",
  )
    .bind(userId)
    .first();
  if (!target) return errorResponse("用户不存在", 404);

  // 检查管理权限
  if (!canManageUser(auth.user, target)) {
    return errorResponse("无权管理此用户", 403);
  }

  const body = await parseBody(request.clone());
  if (!body || !body.role) return errorResponse("请指定新角色", 400);
  if (!ADMIN_ROLES.includes(body.role) && body.role !== "user") {
    return errorResponse("无效的角色", 400);
  }

  // Leaders may assign any committee role; other supervisors stay below their tier.
  if (!canManageUser(auth.user, { id: target.id, role: body.role })) {
    return errorResponse("不能设置高于或等于自己的角色", 403);
  }
  if (Object.keys(body).some((key) => key !== "role"))
    return errorResponse("角色参数无效", 400);
  const expected = expectedRevision(request);
  if (expected.response) return expected.response;
  return executeIdempotentMutation(request, env, auth.user, async () => {
    if (expected.value !== Number(target.revision))
      return revisionConflict(target.revision);
    if (body.role === target.role) {
      const current = await env.DB.prepare(
        "SELECT revision, role FROM users WHERE id=?",
      )
        .bind(userId)
        .first();
      if (
        !current ||
        Number(current.revision) !== expected.value ||
        current.role !== body.role
      )
        return revisionConflict(current?.revision);
      return jsonResponse(
        {
          id: userId,
          message: "账号角色未发生变更",
          role: target.role,
          revision: expected.value,
          unchanged: true,
        },
        200,
        { "Cache-Control": "private, no-store" },
      );
    }
    const key = request.headers.get("Idempotency-Key");
    const restorationGuard = { sql: "", args: [] };
    if (body.role === "user" && auth.session) {
      const { user, session } = auth;
      restorationGuard.sql = ` AND EXISTS(SELECT 1 FROM auth_sessions s JOIN users u ON u.id=s.user_id WHERE s.id=? AND u.id=? AND u.is_active=1 AND u.deleted_at IS NULL AND s.session_epoch=u.session_epoch AND u.session_epoch=? AND u.role=? AND u.access_level=? AND u.roster_exam_no IS ? AND s.revoked_at IS NULL AND s.expires_at>CAST(strftime('%s','now') AS INTEGER) AND s.idle_expires_at>CAST(strftime('%s','now') AS INTEGER) AND s.assurance=? AND s.recent_auth_purpose='permission_change' AND s.recent_auth_at=? AND s.recent_auth_at>=CAST(strftime('%s','now') AS INTEGER)-300 AND s.recent_auth_assurance=? AND (?=0 OR u.role='user' OR (s.assurance='phishing_resistant' AND s.recent_auth_assurance='phishing_resistant')) AND ((s.assurance<>'single' AND s.recent_auth_assurance<>'single') OR NOT EXISTS(SELECT 1 FROM auth_totp WHERE user_id=u.id AND revoked_at IS NULL)))`;
      restorationGuard.args = [
        session.id,
        user.id,
        user.session_epoch,
        user.role,
        user.access_level,
        user.roster_exam_no ?? null,
        session.assurance,
        session.recentAuthAt,
        session.recentAuthAssurance,
        Number(env.AUTH_REQUIRE_STAFF_STRONG_AUTH === "true"),
      ];
    }
    const results = await env.DB.batch([
      env.DB.prepare(
        `UPDATE users SET role=?, revision=revision+1, last_mutation_token=?, updated_at=datetime('now')
        WHERE id=? AND role=? AND revision=?${restorationGuard.sql} RETURNING id`,
      ).bind(
        body.role,
        key,
        userId,
        target.role,
        expected.value,
        ...restorationGuard.args,
      ),
      env.DB.prepare(
        `INSERT INTO audit_logs (user_id, action, target_type, target_id, details)
        SELECT ?, 'change_role', 'user', ?, ?
        WHERE EXISTS (SELECT 1 FROM users WHERE id=? AND revision=? AND last_mutation_token=?)`,
      ).bind(
        auth.user.id,
        userId,
        personnelChangeDetails(
          auth.user,
          target,
          "role",
          target.role,
          body.role,
          expected.value,
        ),
        userId,
        expected.value + 1,
        key,
      ),
    ]);
    if (results[0]?.results?.length !== 1) {
      const latest = await env.DB.prepare(
        "SELECT revision FROM users WHERE id=?",
      )
        .bind(userId)
        .first();
      return revisionConflict(latest?.revision);
    }
    return jsonResponse(
      {
        id: userId,
        message: "账号角色已更新",
        role: body.role,
        revision: expected.value + 1,
      },
      200,
      { "Cache-Control": "private, no-store" },
    );
  });
}

/** DELETE /api/users/:id —— 删除用户 */
export async function handleDeleteUser(request, env, userId) {
  const auth = await withAuth(request, env);
  if (auth.error) return errorResponse(auth.error, auth.status);

  const roleErr = requireRole(auth.user, "SupervisorGeneral");
  if (roleErr) return errorResponse(roleErr.error, roleErr.status);

  const target = await env.DB.prepare(
    "SELECT id, role, roster_exam_no, revision FROM users WHERE id = ?",
  )
    .bind(userId)
    .first();
  if (!target) return errorResponse("用户不存在", 404);

  if (!canManageUser(auth.user, target)) {
    return errorResponse("无权删除此用户", 403);
  }
  if (target.roster_exam_no)
    return errorResponse("请先在名册安全表单撤销班级身份绑定", 409);
  const expected = expectedRevision(request);
  if (expected.response) return expected.response;
  return executeIdempotentMutation(request, env, auth.user, async () => {
    if (expected.value !== Number(target.revision))
      return revisionConflict(target.revision);
    const key = request.headers.get("Idempotency-Key");
    const results = await env.DB.batch([
      env.DB.prepare(
        `UPDATE users SET is_active=0, deleted_at=datetime('now'), revision=revision+1,
        last_mutation_token=?, updated_at=datetime('now')
        WHERE id=? AND role=? AND revision=? AND roster_exam_no IS NULL AND is_active=1 RETURNING id`,
      ).bind(key, userId, target.role, expected.value),
      env.DB.prepare(
        `INSERT INTO audit_logs (user_id, action, target_type, target_id, details)
        SELECT ?, 'delete_user', 'user', ?, '删除账号'
        WHERE EXISTS (SELECT 1 FROM users WHERE id=? AND revision=? AND last_mutation_token=?)`,
      ).bind(auth.user.id, userId, userId, expected.value + 1, key),
    ]);
    if (results[0]?.results?.length !== 1) {
      const latest = await env.DB.prepare(
        "SELECT revision FROM users WHERE id=?",
      )
        .bind(userId)
        .first();
      return revisionConflict(latest?.revision);
    }
    return jsonResponse(
      {
        message: "账号已停用",
        id: userId,
        deleted: true,
        revision: expected.value + 1,
      },
      200,
      { "Cache-Control": "private, no-store" },
    );
  });
}

/** GET /api/logs —— 操作日志（仅 Chairperson / ExecutiveDeputyChair） */
export async function handleListLogs(request, env) {
  const auth = await withAuth(request, env);
  if (auth.error) return errorResponse(auth.error, auth.status);

  if (requireRole(auth.user, "Chairperson")) {
    return errorResponse(
      "权限不足，仅主任委员和常务副主任委员可查看操作日志",
      403,
    );
  }

  const query = new URL(request.url).searchParams;
  const keyword = (query.get("q") ?? "").trim();
  const action = query.get("action") ?? "";
  if (
    query.getAll("q").length > 1 ||
    query.getAll("action").length > 1 ||
    keyword.length > 100 ||
    (action && !/^[a-zA-Z0-9_]{1,64}$/.test(action))
  )
    return errorResponse("日志筛选条件无效", 400);
  // Search metadata only: details may be redacted for plugin credentials.
  // instr treats wildcard characters literally rather than changing scope.
  const clauses = [];
  const binds = [];
  if (keyword) {
    clauses.push(
      "(instr(lower(COALESCE(u.username,'')),lower(?))>0 OR instr(lower(COALESCE(al.target_type,'')),lower(?))>0 OR instr(lower(al.action),lower(?))>0)",
    );
    binds.push(keyword, keyword, keyword);
  }
  if (action) {
    clauses.push("al.action=?");
    binds.push(action);
  }
  const sql =
    `SELECT al.*, u.username FROM audit_logs al
     LEFT JOIN users u ON al.user_id = u.id` +
    (clauses.length ? " WHERE " + clauses.join(" AND ") : "") +
    " ORDER BY al.created_at DESC, al.id DESC";
  const redact = (rows) =>
    auth.credentialType === "plugin"
      ? rows.map((row) => ({
          ...row,
          details: "原始审计详情仅在网站私有会话可见",
        }))
      : rows;
  if (query.has("page") || query.has("pageSize")) {
    if (query.has("limit") || query.has("offset"))
      return errorResponse("不得混用分页参数", 400);
    const page = await collectionRows(env.DB, request, sql, binds);
    return page.response ?? page.respond(redact(page.results));
  }
  const limit = query.get("limit") ?? "100";
  const offset = query.get("offset") ?? "0";
  if (
    query.getAll("limit").length > 1 ||
    query.getAll("offset").length > 1 ||
    !/^[1-9]\d*$/.test(limit) ||
    !/^(0|[1-9]\d*)$/.test(offset) ||
    !Number.isSafeInteger(Number(limit)) ||
    !Number.isSafeInteger(Number(offset))
  ) {
    return errorResponse("分页参数无效", 400);
  }
  const { results } = await env.DB.prepare(sql + " LIMIT ? OFFSET ?")
    .bind(...binds, Math.min(Number(limit), 500), Number(offset))
    .all();
  return jsonResponse(redact(results));
}

/** GET /api/config/public —— 获取访客需要的公开配置 */
export async function handleGetPublicConfig(request, env) {
  const grade = await getDefaultGrade(env);
  return grade.response ?? jsonResponse({ defaultGrade: grade.value });
}

/** GET /api/config —— 获取系统配置（Chairperson / ExecutiveDeputyChair） */
export async function handleGetConfig(request, env) {
  const auth = await withAuth(request, env);
  if (auth.error) return errorResponse(auth.error, auth.status);

  if (requireRole(auth.user, "Chairperson")) {
    return errorResponse("权限不足", 403);
  }

  const grade = await getDefaultGrade(env);
  if (grade.response) return grade.response;

  // 返回系统统计信息
  const userCount = await env.DB.prepare(
    "SELECT COUNT(*) as count FROM users",
  ).first();
  const recordCount = await env.DB.prepare(
    "SELECT COUNT(*) as count FROM records WHERE access_level <= ?",
  )
    .bind(getAccessLevel(auth.user))
    .first();
  const materialCount = await env.DB.prepare(
    "SELECT COUNT(*) as count FROM materials",
  ).first();
  const configRevision = await env.DB.prepare(
    `SELECT COUNT(*) AS revision FROM audit_logs
    WHERE target_type='config' AND action='update_config'`,
  ).first();

  return jsonResponse({
    users: userCount.count,
    records: recordCount.count,
    materials: materialCount.count,
    roles: ADMIN_ROLES,
    defaultGrade: grade.value,
    configRevision: Number(configRevision?.revision || 0),
  });
}

/** PUT /api/config —— 更新系统配置（Chairperson / ExecutiveDeputyChair） */
export async function handleUpdateConfig(request, env) {
  const auth = await withAuth(request, env);
  if (auth.error) return errorResponse(auth.error, auth.status);

  if (requireRole(auth.user, "Chairperson")) {
    return errorResponse("权限不足", 403);
  }

  const body = await parseBody(request);
  if (!body || !VALID_GRADES.includes(body.defaultGrade)) {
    return errorResponse("默认年级无效", 400);
  }

  const strict =
    auth.credentialType === "plugin" ||
    request.headers.has("Idempotency-Key") ||
    request.headers.has("If-Match");
  const expected = strict
    ? expectedRevision(request, true)
    : { value: undefined };
  if (expected.response) return expected.response;
  const current = await env.DB.prepare(
    `SELECT COUNT(*) AS revision FROM audit_logs
    WHERE target_type='config' AND action='update_config'`,
  ).first();
  const currentRevision = Number(current?.revision || 0);
  if (expected.value !== undefined && expected.value !== currentRevision)
    return revisionConflict(currentRevision);

  const statements =
    expected.value === undefined
      ? [
          env.DB.prepare(
            `INSERT INTO system_config (config_key, config_value, updated_at)
          VALUES ('default_grade', ?, datetime('now')) ON CONFLICT(config_key)
          DO UPDATE SET config_value=excluded.config_value, updated_at=datetime('now')`,
          ).bind(body.defaultGrade),
          env.DB.prepare(
            `INSERT INTO audit_logs (user_id, action, target_type, target_id, details)
          VALUES (?, 'update_config', 'config', NULL, ?)`,
          ).bind(auth.user.id, `将首页默认年级更新为 ${body.defaultGrade}`),
        ]
      : [
          env.DB.prepare(
            `INSERT INTO system_config (config_key, config_value, updated_at)
          SELECT 'default_grade', ?, datetime('now') WHERE (SELECT COUNT(*) FROM audit_logs
            WHERE target_type='config' AND action='update_config')=?
          ON CONFLICT(config_key) DO UPDATE SET config_value=excluded.config_value, updated_at=datetime('now')`,
          ).bind(body.defaultGrade, expected.value),
          env.DB.prepare(
            `INSERT INTO audit_logs (user_id, action, target_type, target_id, details)
          SELECT ?, 'update_config', 'config', NULL, ? WHERE changes()=1`,
          ).bind(auth.user.id, `将首页默认年级更新为 ${body.defaultGrade}`),
        ];
  const result = await env.DB.batch(statements);
  if (
    expected.value !== undefined &&
    Number(result[0]?.meta?.changes || 0) !== 1
  ) {
    const latest = await env.DB.prepare(
      `SELECT COUNT(*) AS revision FROM audit_logs
      WHERE target_type='config' AND action='update_config'`,
    ).first();
    return revisionConflict(latest?.revision);
  }

  return jsonResponse({
    message: "首页默认年级已更新",
    defaultGrade: body.defaultGrade,
    revision: currentRevision + 1,
  });
}

/** 路由分发 */
export async function handleUsersRoute(request, env, path) {
  const method = request.method;

  if (method === "GET" && path === "/api/config/public")
    return handleGetPublicConfig(request, env);
  if (method === "GET" && path === "/api/users")
    return handleListUsers(request, env);
  if (method === "GET" && path === "/api/logs")
    return handleListLogs(request, env);
  if (method === "GET" && path === "/api/config")
    return handleGetConfig(request, env);
  if (method === "PUT" && path === "/api/config") {
    const auth = await withAuth(request, env);
    if (auth.error) return errorResponse(auth.error, auth.status);
    if (
      auth.credentialType === "plugin" ||
      request.headers.has("Idempotency-Key") ||
      request.headers.has("If-Match")
    ) {
      return executeIdempotentMutation(request, env, auth.user, () =>
        handleUpdateConfig(request, env),
      );
    }
    return handleUpdateConfig(request, env);
  }

  const roleMatch = path.match(/^\/api\/users\/(\d+)\/role$/);
  if (roleMatch && method === "PUT") {
    return handleUpdateUserRole(request, env, parseInt(roleMatch[1]));
  }

  const idMatch = path.match(/^\/api\/users\/(\d+)$/);
  if (idMatch && method === "DELETE") {
    return handleDeleteUser(request, env, parseInt(idMatch[1]));
  }

  return errorResponse("路由不存在", 404);
}
