// ===================== 认证路由 =====================
import { jsonResponse, errorResponse, parseBody, hashPassword, verifyPassword, signJWT } from "../utils.js";
import { withAuth, createAuditLog } from "../middleware.js";

export async function handleLogin(request, env) {
  const body = await parseBody(request);
  if (!body || !body.username || !body.password) {
    return errorResponse("请输入用户名和密码", 400);
  }

  const user = await env.DB.prepare(
    "SELECT id, username, password_hash, role, access_level, is_active FROM users WHERE username = ?"
  ).bind(body.username).first();

  if (!user || user.is_active === 0) return errorResponse("用户名或密码错误", 401);

  const valid = await verifyPassword(body.password, user.password_hash);
  if (!valid) return errorResponse("用户名或密码错误", 401);

  const token = await signJWT(
    { userId: user.id, username: user.username, role: user.role },
    env.JWT_SECRET
  );

  await createAuditLog(env.DB, user.id, "login");

  return jsonResponse({
    token,
    user: { id: user.id, username: user.username, role: user.role, accessLevel: user.access_level || 0 },
  });
}

export async function handleRegister(request, env) {
  const body = await parseBody(request);
  if (!body || !body.username || !body.password) {
    return errorResponse("用户名和密码为必填项", 400);
  }
  if (body.username.length < 2 || body.username.length > 50) {
    return errorResponse("用户名须在 2-50 个字符之间", 400);
  }
  if (body.password.length < 6) {
    return errorResponse("密码长度至少 6 位", 400);
  }
  // 禁止中文用户名
  if (/[一-鿿㐀-䶿]/.test(body.username)) {
    return errorResponse("账户名不能包含中文，请使用英文或拼音", 400);
  }

  // 检查是否已存在用户（首个注册用户自动成为 Chairperson）
  const { count } = await env.DB.prepare("SELECT COUNT(*) as count FROM users").first();
  const isFirstUser = count === 0;

  // 确定角色：首用户 → Chairperson，管理员操作 → 指定角色，自注册 → user
  let role = "user";
  let actorUser = null;
  if (isFirstUser) {
    role = "Chairperson";
  } else {
    const auth = await withAuth(request, env);
    if (!auth.error) {
      // 已登录的管理员可以指定角色
      const adminRoles = ["Chairperson", "ExecutiveDeputyChair", "SupervisorGeneral", "DeputySupervisor"];
      if (adminRoles.includes(auth.user.role)) {
        actorUser = auth.user;
        if (body.role && adminRoles.includes(body.role) && auth.user.role !== "Chairperson" && auth.user.role !== "ExecutiveDeputyChair") {
          return errorResponse("无权设置此角色", 403);
        }
        role = body.role || "user";
      }
    }
    // 无管理员 token → role 保持 'user'（自注册）
  }

  // 检查用户名唯一
  const existing = await env.DB.prepare("SELECT id FROM users WHERE username = ?").bind(body.username).first();
  if (existing) return errorResponse("用户名已被占用", 409);

  const passwordHash = await hashPassword(body.password);
  const result = await env.DB.prepare(
    "INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)"
  ).bind(body.username, passwordHash, role).run();

  if (actorUser) {
    await createAuditLog(env.DB, actorUser.id, "create_user", "user", result.meta.last_row_id, `创建用户 ${body.username} 角色 ${role}`);
  }

  return jsonResponse({
    id: result.meta.last_row_id,
    username: body.username,
    role,
    message: isFirstUser ? "首个管理员账户创建成功" : (actorUser ? "委员账号创建成功" : "注册成功，等待管理员分配权限"),
  }, 201);
}

/** PUT /api/auth/password —— 修改当前用户密码 */
export async function handleChangePassword(request, env) {
  const auth = await withAuth(request, env);
  if (auth.error) return errorResponse(auth.error, auth.status);

  const body = await parseBody(request);
  if (
    !body ||
    typeof body.currentPassword !== "string" ||
    typeof body.newPassword !== "string" ||
    !body.currentPassword ||
    !body.newPassword
  ) {
    return errorResponse("当前密码和新密码为必填项", 400);
  }
  if (body.newPassword.length < 6) {
    return errorResponse("新密码长度至少 6 位", 400);
  }
  if (body.currentPassword === body.newPassword) {
    return errorResponse("新密码不能与当前密码相同", 400);
  }

  const user = await env.DB.prepare(
    "SELECT password_hash FROM users WHERE id = ?"
  ).bind(auth.user.id).first();
  if (!user || !(await verifyPassword(body.currentPassword, user.password_hash))) {
    return errorResponse("当前密码错误", 401);
  }

  const passwordHash = await hashPassword(body.newPassword);
  await env.DB.prepare(
    "UPDATE users SET password_hash=?, updated_at=datetime('now') WHERE id=?"
  ).bind(passwordHash, auth.user.id).run();

  await createAuditLog(
    env.DB,
    auth.user.id,
    "change_password",
    "user",
    auth.user.id,
    "修改账户密码"
  );

  return jsonResponse({ message: "密码修改成功" });
}

export async function handleMe(request, env) {
  const auth = await withAuth(request, env);
  if (auth.error) return errorResponse(auth.error, auth.status);

  return jsonResponse({
    id: auth.user.id,
    username: auth.user.username,
    role: auth.user.role,
    accessLevel: auth.user.access_level || 0,
    rosterVerified: Boolean(auth.user.roster_exam_no),
  });
}

/** GET /api/auth/roster/identity —— 只返回当前登录者本人的已验证名册信息。 */
export async function handleGetRosterIdentity(request, env) {
  const auth = await withAuth(request, env);
  if (auth.error) return errorResponse(auth.error, auth.status);
  const row = auth.user.roster_exam_no
    ? await env.DB.prepare(`SELECT exam_no, legal_name FROM class_roster
        WHERE exam_no=? AND bound_at IS NOT NULL AND revoked_at IS NULL`)
      .bind(auth.user.roster_exam_no).first()
    : null;
  return jsonResponse({
    rosterVerified: Boolean(row),
    rosterIdentity: row ? { examNo: row.exam_no, legalName: row.legal_name } : null,
  }, 200, { "Cache-Control": "private, no-store" });
}

/** POST /api/auth/roster/activate —— 为当前账户绑定已签发的一次性名册身份。 */
export async function handleActivateRosterIdentity(request, env) {
  const auth = await withAuth(request, env);
  if (auth.error) return errorResponse(auth.error, auth.status);

  const body = await parseBody(request);
  const genericError = () => errorResponse("无法完成身份激活，请核对资料或联系管理员", 400);
  if (!body || Object.keys(body).some((key) =>
      !["examNo", "legalName", "activationCredential"].includes(key)) ||
      typeof body.examNo !== "string" || typeof body.legalName !== "string" ||
      typeof body.activationCredential !== "string") return genericError();

  const examNo = body.examNo.trim();
  const legalName = body.legalName.trim();
  const credential = body.activationCredential;
  if (!/^04242515(?:0[1-9]|[1-5][0-9]|60)$/.test(examNo) ||
      legalName.length < 1 || legalName.length > 80 ||
      credential.length < 24 || credential.length > 200) return genericError();

  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(credential));
  const tokenHash = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  const operationId = crypto.randomUUID();
  try {
    const results = await env.DB.batch([
      env.DB.prepare(`UPDATE roster_state SET revision=revision+1, last_mutation_token=?
        WHERE id=1 AND EXISTS (SELECT 1 FROM class_roster WHERE exam_no=? AND activation_attempts<5
          AND bound_at IS NULL AND revoked_at IS NULL
          AND (activation_expires_at IS NULL OR activation_expires_at>datetime('now')))`).bind(operationId, examNo),
      env.DB.prepare(`UPDATE users SET roster_exam_no=?,
          access_level=CASE WHEN COALESCE(access_level,0)<1 THEN 1 ELSE access_level END,
          revision=revision+1, last_mutation_token=?, updated_at=datetime('now')
        WHERE id=? AND is_active=1 AND roster_exam_no IS NULL AND EXISTS (
          SELECT 1 FROM class_roster r JOIN roster_state s ON s.id=1
          WHERE r.exam_no=? AND r.legal_name=? AND r.activation_token_hash=? AND r.activation_attempts<5
            AND r.bound_at IS NULL AND r.revoked_at IS NULL
            AND (r.activation_expires_at IS NULL OR r.activation_expires_at>datetime('now'))
            AND s.last_mutation_token=?)`)
        .bind(examNo, operationId, auth.user.id, examNo, legalName, tokenHash, operationId),
      env.DB.prepare(`UPDATE class_roster SET activation_token_hash=NULL, activation_expires_at=NULL,
          bound_at=datetime('now'), revision=revision+1, last_mutation_token=?, updated_at=datetime('now')
        WHERE exam_no=? AND activation_token_hash=? AND activation_attempts<5
          AND bound_at IS NULL AND revoked_at IS NULL
          AND EXISTS (SELECT 1 FROM users WHERE id=? AND roster_exam_no=? AND last_mutation_token=?)
          AND EXISTS (SELECT 1 FROM roster_state WHERE id=1 AND last_mutation_token=?)`)
        .bind(operationId, examNo, tokenHash, auth.user.id, examNo, operationId, operationId),
      env.DB.prepare(`UPDATE class_roster SET activation_attempts=MIN(activation_attempts+1,5),
          revision=revision+1, last_mutation_token=?, updated_at=datetime('now')
        WHERE exam_no=? AND bound_at IS NULL AND revoked_at IS NULL AND activation_attempts<5
          AND EXISTS (SELECT 1 FROM roster_state WHERE id=1 AND last_mutation_token=?)`)
        .bind(operationId, examNo, operationId),
      env.DB.prepare(`INSERT INTO audit_logs (user_id, action, target_type, target_id, details)
        SELECT ?, 'roster_activation', 'roster', NULL, '班级身份激活'
        WHERE EXISTS (SELECT 1 FROM users WHERE id=? AND roster_exam_no=? AND last_mutation_token=?)`)
        .bind(auth.user.id, auth.user.id, examNo, operationId),
    ]);
    const bound = Number(results?.[1]?.meta?.changes || 0) === 1 &&
      Number(results?.[2]?.meta?.changes || 0) === 1;
    if (!bound) return genericError();

    return jsonResponse({
      message: "身份激活成功",
      rosterVerified: true,
      rosterIdentity: { examNo, legalName },
    }, 200, { "Cache-Control": "private, no-store" });
  } catch {
    return genericError();
  }
}

/** POST /api/auth/activate —— 使用名册中的一次性凭据绑定班级身份。 */
export async function handleActivate(request, env) {
  const body = await parseBody(request);
  const genericError = () => errorResponse("无法完成身份激活，请核对资料或联系管理员", 400);
  if (!body || typeof body.examNo !== "string" || typeof body.legalName !== "string" ||
      typeof body.activationCredential !== "string" || typeof body.username !== "string" ||
      typeof body.password !== "string") return genericError();

  const examNo = body.examNo.trim();
  const legalName = body.legalName.trim();
  const username = body.username.trim();
  if (!/^04242515(?:0[1-9]|[1-5][0-9]|60)$/.test(examNo) || legalName.length < 1 || legalName.length > 80 ||
      username.length < 2 || username.length > 50 || /[一-鿿㐀-䶿]/.test(username) || body.password.length < 8 ||
      body.activationCredential.length < 24 || body.activationCredential.length > 200) return genericError();

  const encoder = new TextEncoder();
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(body.activationCredential));
  const tokenHash = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
  const passwordHash = await hashPassword(body.password);
  try {
    const operationId = crypto.randomUUID();
    const statements = [
      env.DB.prepare(`UPDATE roster_state SET revision=revision+1, last_mutation_token=? WHERE id=1 AND EXISTS
        (SELECT 1 FROM class_roster WHERE exam_no=? AND activation_attempts<5 AND bound_at IS NULL
          AND revoked_at IS NULL AND (activation_expires_at IS NULL OR activation_expires_at>datetime('now')))`)
        .bind(operationId, examNo),
      env.DB.prepare(`INSERT INTO users (username, password_hash, role, access_level, roster_exam_no)
        SELECT ?, ?, 'user', 1, r.exam_no FROM class_roster r
        WHERE r.exam_no = ? AND r.legal_name = ? AND r.activation_token_hash = ?
          AND r.activation_attempts < 5 AND r.bound_at IS NULL AND r.revoked_at IS NULL
          AND (r.activation_expires_at IS NULL OR r.activation_expires_at > datetime('now'))
          AND NOT EXISTS (SELECT 1 FROM users WHERE username = ? OR roster_exam_no = r.exam_no)
          AND EXISTS (SELECT 1 FROM roster_state WHERE id=1 AND last_mutation_token=?)`)
        .bind(username, passwordHash, examNo, legalName, tokenHash, username, operationId),
      env.DB.prepare(`UPDATE class_roster SET activation_token_hash = NULL, activation_expires_at = NULL,
        bound_at = datetime('now'), revision=revision+1, last_mutation_token=?, updated_at = datetime('now')
        WHERE exam_no = ? AND activation_token_hash = ? AND bound_at IS NULL
          AND EXISTS (SELECT 1 FROM users WHERE roster_exam_no = ? AND username = ?)
          AND EXISTS (SELECT 1 FROM roster_state WHERE id=1 AND last_mutation_token=?)`)
        .bind(operationId, examNo, tokenHash, examNo, username, operationId),
      env.DB.prepare(`UPDATE class_roster SET activation_attempts=MIN(activation_attempts+1,5),
        revision=revision+1, last_mutation_token=?, updated_at=datetime('now')
        WHERE exam_no=? AND bound_at IS NULL AND revoked_at IS NULL AND activation_attempts<5
          AND EXISTS (SELECT 1 FROM roster_state WHERE id=1 AND last_mutation_token=?)`)
        .bind(operationId, examNo, operationId),
      env.DB.prepare(`INSERT INTO audit_logs (user_id, action, target_type, target_id, details)
        SELECT id, 'roster_activation', 'roster', NULL, '班级身份激活'
        FROM users WHERE roster_exam_no=? AND EXISTS
          (SELECT 1 FROM class_roster WHERE exam_no=? AND bound_at IS NOT NULL AND last_mutation_token=?)`)
        .bind(examNo, examNo, operationId),
    ];
    const results = await env.DB.batch(statements);
    const created = Number(results?.[1]?.meta?.changes || 0) === 1;
    const consumed = Number(results?.[2]?.meta?.changes || 0) === 1;
    if (!created || !consumed) return genericError();
    const user = await env.DB.prepare("SELECT id, username, role, access_level FROM users WHERE roster_exam_no = ?")
      .bind(examNo).first();
    return jsonResponse({ message: "身份激活成功", user: { id: user.id, username: user.username, accessLevel: 1 } }, 201);
  } catch {
    return genericError();
  }
}
