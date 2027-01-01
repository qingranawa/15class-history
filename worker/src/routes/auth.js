import { recordSecurityEvent } from "../auth/security-events.js";
import { verifyHuman } from "../auth/email.js";
// ===================== 认证路由 =====================
import {
  jsonResponse,
  errorResponse,
  parseBody,
  passwordHashNeedsUpgrade,
  signJWT,
} from "../utils.js";
import { withAuth, createAuditLog, canManageUser } from "../middleware.js";
import {
  createAccountPassword,
  verifyAccountPassword,
} from "../auth/password-kdf.js";

import {
  completeVerifiedAuthentication,
  checkNewPassword,
  passwordKdfApproved,
} from "../auth/session-policy.js";
import {
  authPolicyEnforced,
  createInteractiveSession,
} from "../auth/session-store.js";
const ASSIGNABLE_ROLES = [
  "user",
  "MaterialCollector",
  "DraftWriter",
  "Reviewer",
  "SupervisorGeneral",
  "DeputySupervisor",
  "Chairperson",
  "ExecutiveDeputyChair",
];

async function authBucket(kind, key) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`${kind}:${key}`),
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export async function takeAuthRate(env, kind, key, limit, windowSeconds = 600) {
  const now = Math.floor(Date.now() / 1000);
  const period = Math.floor(now / windowSeconds);
  const bucket = await authBucket(kind, `${key}:${period}`);
  const expires = now + windowSeconds * 2;
  await env.DB.prepare("DELETE FROM auth_rate_limits WHERE expires_at<=?")
    .bind(now)
    .run();
  const result = await env.DB.prepare(
    `INSERT INTO auth_rate_limits (bucket, count, expires_at) VALUES (?, 1, ?)
     ON CONFLICT(bucket) DO UPDATE SET count=count+1 WHERE count<?`,
  )
    .bind(bucket, expires, limit)
    .run();
  return Number(result.meta?.changes || 0) === 1;
}

export async function handleLogin(request, env) {
  const body = await parseBody(request);
  if (!body || !body.username || !body.password) {
    return errorResponse("请输入用户名和密码", 400);
  }

  if (
    env.AUTH_LOGIN_TURNSTILE_REQUIRED === "true" &&
    !(await verifyHuman(env, request, body.turnstileToken, "auth_login"))
  )
    return errorResponse("请完成人机验证", 403);
  const usernameKey = String(body.username).trim().toLowerCase();
  if (
    !(await takeAuthRate(env, "login-user", usernameKey, 8)) ||
    !(await takeAuthRate(env, "login-global", "all", 200))
  ) {
    return errorResponse("登录尝试过于频繁，请稍后再试", 429);
  }

  const user = await env.DB.prepare(
    "SELECT id, username, password_hash, role, access_level, is_active, session_epoch FROM users WHERE username = ?",
  )
    .bind(body.username)
    .first();

  if (!user || user.is_active === 0)
    return errorResponse("用户名或密码错误", 401);

  const valid = await verifyAccountPassword(
    env,
    body.password,
    user.password_hash,
  );
  if (valid === null) return errorResponse("密码验证暂不可用，请稍后重试", 503);
  if (!valid) return errorResponse("用户名或密码错误", 401);

  if (await authPolicyEnforced(env)) {
    if (
      passwordKdfApproved(env) &&
      passwordHashNeedsUpgrade(user.password_hash)
    ) {
      const upgraded = await createAccountPassword(env, body.password, {
        modern: true,
      });
      // Legacy verification already succeeded. A busy private service does
      // not invalidate it or disable central factor policy; retry migration later.
      if (upgraded !== null) {
        const result = await env.DB.prepare(
          "UPDATE users SET password_hash=? WHERE id=? AND password_hash=? AND session_epoch=? AND is_active=1",
        )
          .bind(upgraded, user.id, user.password_hash, user.session_epoch)
          .run();
        if (!result.meta.changes)
          return errorResponse("认证状态已变化，请重新登录", 409);
      }
    }
    return completeVerifiedAuthentication(env, request, {
      userId: user.id,
      method: "password",
      verifiedAt: Math.floor(Date.now() / 1000),
      userVerified: false,
      purpose: "login",
    });
  }
  const token = await signJWT(
    {
      userId: user.id,
      username: user.username,
      role: user.role,
      sessionEpoch: Number(user.session_epoch || 0),
    },
    env.JWT_SECRET,
  );

  await createAuditLog(env.DB, user.id, "login");

  return jsonResponse({
    token,
    user: {
      id: user.id,
      username: user.username,
      role: user.role,
      accessLevel: user.access_level || 0,
    },
  });
}

export async function handleRegister(request, env) {
  if (request.headers.get("Authorization")?.startsWith("Bearer hpc_")) {
    return errorResponse("插件凭证不能直接注册用户，请使用网站私有会话", 403);
  }
  const body = await parseBody(request);
  if (!body || !body.username || !body.password) {
    return errorResponse("用户名和密码为必填项", 400);
  }
  if (
    env.AUTH_REGISTER_TURNSTILE_REQUIRED === "true" &&
    !(await verifyHuman(env, request, body.turnstileToken, "auth_register"))
  )
    return errorResponse("请完成人机验证", 403);
  if (body.username.length < 2 || body.username.length > 50) {
    return errorResponse("用户名须在 2-50 个字符之间", 400);
  }
  const enforced = await authPolicyEnforced(env);
  if (enforced) {
    if (!passwordKdfApproved(env))
      return errorResponse("统一认证的密码设置暂不可用", 503);
    const invalid = await checkNewPassword(env, body.password);
    if (invalid) return errorResponse(invalid.message, invalid.status);
  }
  if (body.password.length < 6) {
    return errorResponse("密码长度至少 6 位", 400);
  }
  if (!(await takeAuthRate(env, "register-global", "all", 40))) {
    return errorResponse("注册过于频繁，请稍后再试", 429);
  }
  // 禁止中文用户名
  if (/[一-鿿㐀-䶿]/.test(body.username)) {
    return errorResponse("账户名不能包含中文，请使用英文或拼音", 400);
  }

  // 检查是否已存在用户（首个注册用户自动成为 Chairperson）
  const { count } = await env.DB.prepare(
    "SELECT COUNT(*) as count FROM users",
  ).first();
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
      const adminRoles = [
        "Chairperson",
        "ExecutiveDeputyChair",
        "SupervisorGeneral",
        "DeputySupervisor",
      ];
      if (adminRoles.includes(auth.user.role)) {
        actorUser = auth.user;
        role = body.role || "user";
        if (!ASSIGNABLE_ROLES.includes(role)) {
          return errorResponse("无效的角色", 400);
        }
        if (role !== "user" && !canManageUser(auth.user, { id: 0, role })) {
          return errorResponse("无权设置此角色", 403);
        }
      }
    }
    // 无管理员 token → role 保持 'user'（自注册）
  }

  // 检查用户名唯一
  const existing = await env.DB.prepare(
    "SELECT id FROM users WHERE username = ?",
  )
    .bind(body.username)
    .first();
  if (existing) return errorResponse("用户名已被占用", 409);

  const modern = enforced || (await authPolicyEnforced(env));
  if (modern && !enforced) {
    const invalid = await checkNewPassword(env, body.password);
    if (invalid) return errorResponse(invalid.message, invalid.status);
  }
  const passwordHash = await createAccountPassword(env, body.password, {
    modern,
  });
  if (passwordHash === null)
    return errorResponse("密码设置暂不可用，请稍后重试", 503);
  const result = await env.DB.prepare(
    "INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)",
  )
    .bind(body.username, passwordHash, role)
    .run();

  if (actorUser) {
    await createAuditLog(
      env.DB,
      actorUser.id,
      "create_user",
      "user",
      result.meta.last_row_id,
      `创建用户 ${body.username} 角色 ${role}`,
    );
  }

  return jsonResponse(
    {
      id: result.meta.last_row_id,
      username: body.username,
      role,
      message: isFirstUser
        ? "首个管理员账户创建成功"
        : actorUser
          ? "委员账号创建成功"
          : "注册成功，等待管理员分配权限",
    },
    201,
  );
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
  const enforced = await authPolicyEnforced(env);
  if (enforced) {
    if (!passwordKdfApproved(env))
      return errorResponse("统一认证的密码设置暂不可用", 503);
    const invalid = await checkNewPassword(env, body.newPassword);
    if (invalid) return errorResponse(invalid.message, invalid.status);
  }
  if (body.newPassword.length < 6) {
    return errorResponse("新密码长度至少 6 位", 400);
  }
  if (body.currentPassword === body.newPassword) {
    return errorResponse("新密码不能与当前密码相同", 400);
  }

  const user = await env.DB.prepare(
    "SELECT password_hash FROM users WHERE id = ?",
  )
    .bind(auth.user.id)
    .first();
  if (!user) return errorResponse("当前密码错误", 401);
  const valid = await verifyAccountPassword(
    env,
    body.currentPassword,
    user.password_hash,
  );
  if (valid === null) return errorResponse("密码验证暂不可用，请稍后重试", 503);
  if (!valid) return errorResponse("当前密码错误", 401);

  const modern =
    enforced ||
    // A verified versioned credential must never be rewritten as the legacy format.
    !passwordHashNeedsUpgrade(user.password_hash) ||
    (await authPolicyEnforced(env));
  if (modern && !enforced) {
    const invalid = await checkNewPassword(env, body.newPassword);
    if (invalid) return errorResponse(invalid.message, invalid.status);
  }
  const passwordHash = await createAccountPassword(env, body.newPassword, {
    modern,
  });
  if (passwordHash === null)
    return errorResponse("密码设置暂不可用，请稍后重试", 503);
  // Only the request that still holds the verified prior hash may change
  // it; return its exact new epoch atomically rather than reading a later one.
  const refreshed = await env.DB.prepare(
    "UPDATE users SET password_hash=?, session_epoch=session_epoch+1, updated_at=datetime('now') WHERE id=? AND password_hash=? RETURNING id,username,role,session_epoch",
  )
    .bind(passwordHash, auth.user.id, user.password_hash)
    .first();
  if (!refreshed) return errorResponse("密码已变更，请重新登录后核对。", 409);
  if (await authPolicyEnforced(env)) {
    try {
      await recordSecurityEvent(env, {
        userId: refreshed.id,
        type: "password_changed",
      });
    } catch {
      // Password mutation is already committed; do not report a false failure.
    }
  }
  if (
    (await authPolicyEnforced(env)) &&
    auth.credentialType === "interactive"
  ) {
    const issued = await createInteractiveSession(env, request, {
      userId: refreshed.id,
      sessionEpoch: refreshed.session_epoch,
      methods: auth.session.methods,
      assurance: auth.session.assurance,
    });
    await createAuditLog(
      env.DB,
      auth.user.id,
      "change_password",
      "user",
      auth.user.id,
      "修改账户密码",
    );
    return jsonResponse(
      { message: "密码修改成功", token: "cookie-session:" + issued.session.id },
      200,
      { "Set-Cookie": issued.cookie },
    );
  }
  const token = await signJWT(
    {
      userId: refreshed.id,
      username: refreshed.username,
      role: refreshed.role,
      sessionEpoch: Number(refreshed.session_epoch || 0),
    },
    env.JWT_SECRET,
  );

  await createAuditLog(
    env.DB,
    auth.user.id,
    "change_password",
    "user",
    auth.user.id,
    "修改账户密码",
  );

  return jsonResponse({ message: "密码修改成功", token });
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
    ? await env.DB.prepare(
        `SELECT exam_no, legal_name FROM class_roster
        WHERE exam_no=? AND bound_at IS NOT NULL AND revoked_at IS NULL`,
      )
        .bind(auth.user.roster_exam_no)
        .first()
    : null;
  return jsonResponse(
    {
      rosterVerified: Boolean(row),
      rosterIdentity: row
        ? { examNo: row.exam_no, legalName: row.legal_name }
        : null,
    },
    200,
    { "Cache-Control": "private, no-store" },
  );
}

/** POST /api/auth/roster/activate —— 以准确姓名和完整考号绑定本人名册身份。 */
export async function handleActivateRosterIdentity(request, env) {
  const auth = await withAuth(request, env);
  if (auth.error) return errorResponse(auth.error, auth.status);

  const body = await parseBody(request);
  const genericError = () =>
    errorResponse("无法完成身份激活，请核对资料或联系管理员", 400);
  if (
    !body ||
    Object.keys(body).some((key) => !["examNo", "legalName"].includes(key)) ||
    typeof body.examNo !== "string" ||
    typeof body.legalName !== "string"
  )
    return genericError();

  const examNo = body.examNo.trim();
  const legalName = body.legalName.trim();
  if (
    !/^04242515(?:0[1-9]|[1-5][0-9]|60)$/.test(examNo) ||
    legalName.length < 1 ||
    legalName.length > 80
  )
    return genericError();

  const operationId = crypto.randomUUID();
  try {
    const results = await env.DB.batch([
      env.DB.prepare(
        `UPDATE roster_state SET revision=revision+1, last_mutation_token=?
        WHERE id=1 AND EXISTS (SELECT 1 FROM class_roster WHERE exam_no=? AND activation_attempts<5
          AND bound_at IS NULL AND revoked_at IS NULL)`,
      ).bind(operationId, examNo),
      env.DB.prepare(
        `UPDATE users SET roster_exam_no=?,
          access_level=CASE WHEN COALESCE(access_level,0)<1 THEN 1 ELSE access_level END,
          revision=revision+1, last_mutation_token=?, updated_at=datetime('now')
        WHERE id=? AND is_active=1 AND roster_exam_no IS NULL AND EXISTS (
          SELECT 1 FROM class_roster r JOIN roster_state s ON s.id=1
          WHERE r.exam_no=? AND r.legal_name=? AND r.activation_attempts<5
            AND r.bound_at IS NULL AND r.revoked_at IS NULL
            AND s.last_mutation_token=?)`,
      ).bind(examNo, operationId, auth.user.id, examNo, legalName, operationId),
      env.DB.prepare(
        `UPDATE class_roster SET activation_token_hash=NULL, activation_expires_at=NULL,
          bound_at=datetime('now'), revision=revision+1, last_mutation_token=?, updated_at=datetime('now')
        WHERE exam_no=? AND activation_attempts<5
          AND bound_at IS NULL AND revoked_at IS NULL
          AND EXISTS (SELECT 1 FROM users WHERE id=? AND roster_exam_no=? AND last_mutation_token=?)
          AND EXISTS (SELECT 1 FROM roster_state WHERE id=1 AND last_mutation_token=?)`,
      ).bind(
        operationId,
        examNo,
        auth.user.id,
        examNo,
        operationId,
        operationId,
      ),
      env.DB.prepare(
        `UPDATE class_roster SET activation_attempts=MIN(activation_attempts+1,5),
          revision=revision+1, last_mutation_token=?, updated_at=datetime('now')
        WHERE exam_no=? AND bound_at IS NULL AND revoked_at IS NULL AND activation_attempts<5
          AND EXISTS (SELECT 1 FROM roster_state WHERE id=1 AND last_mutation_token=?)`,
      ).bind(operationId, examNo, operationId),
      env.DB.prepare(
        `INSERT INTO audit_logs (user_id, action, target_type, target_id, details)
        SELECT ?, 'roster_activation', 'roster', NULL, '班级身份激活'
        WHERE EXISTS (SELECT 1 FROM users WHERE id=? AND roster_exam_no=? AND last_mutation_token=?)`,
      ).bind(auth.user.id, auth.user.id, examNo, operationId),
    ]);
    const bound =
      Number(results?.[1]?.meta?.changes || 0) === 1 &&
      Number(results?.[2]?.meta?.changes || 0) === 1;
    if (!bound) return genericError();

    return jsonResponse(
      {
        message: "身份激活成功",
        rosterVerified: true,
        rosterIdentity: { examNo, legalName },
      },
      200,
      { "Cache-Control": "private, no-store" },
    );
  } catch {
    return genericError();
  }
}

/** POST /api/auth/activate —— 使用名册中的一次性凭据绑定班级身份。 */
export async function handleActivate(request, env) {
  const body = await parseBody(request);
  const genericError = () =>
    errorResponse("无法完成身份激活，请核对资料或联系管理员", 400);
  if (
    !body ||
    typeof body.examNo !== "string" ||
    typeof body.legalName !== "string" ||
    typeof body.activationCredential !== "string" ||
    typeof body.username !== "string" ||
    typeof body.password !== "string"
  )
    return genericError();

  const enforced = await authPolicyEnforced(env);
  if (enforced) {
    if (!passwordKdfApproved(env))
      return errorResponse("统一认证的密码设置暂不可用", 503);
    const invalid = await checkNewPassword(env, body.password);
    if (invalid) return errorResponse(invalid.message, invalid.status);
  }
  const examNo = body.examNo.trim();
  const legalName = body.legalName.trim();
  const username = body.username.trim();
  if (
    !/^04242515(?:0[1-9]|[1-5][0-9]|60)$/.test(examNo) ||
    legalName.length < 1 ||
    legalName.length > 80 ||
    username.length < 2 ||
    username.length > 50 ||
    /[一-鿿㐀-䶿]/.test(username) ||
    body.password.length < 8 ||
    body.activationCredential.length < 24 ||
    body.activationCredential.length > 200
  )
    return genericError();

  const encoder = new TextEncoder();
  const digest = await crypto.subtle.digest(
    "SHA-256",
    encoder.encode(body.activationCredential),
  );
  const tokenHash = [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  const modern = enforced || (await authPolicyEnforced(env));
  if (modern && !enforced) {
    const invalid = await checkNewPassword(env, body.password);
    if (invalid) return errorResponse(invalid.message, invalid.status);
  }
  const passwordHash = await createAccountPassword(env, body.password, {
    modern,
  });
  if (passwordHash === null)
    return errorResponse("密码设置暂不可用，请稍后重试", 503);
  try {
    const operationId = crypto.randomUUID();
    const statements = [
      env.DB.prepare(
        `UPDATE roster_state SET revision=revision+1, last_mutation_token=? WHERE id=1 AND EXISTS
        (SELECT 1 FROM class_roster WHERE exam_no=? AND activation_attempts<5 AND bound_at IS NULL
          AND revoked_at IS NULL AND (activation_expires_at IS NULL OR activation_expires_at>datetime('now')))`,
      ).bind(operationId, examNo),
      env.DB.prepare(
        `INSERT INTO users (username, password_hash, role, access_level, roster_exam_no)
        SELECT ?, ?, 'user', 1, r.exam_no FROM class_roster r
        WHERE r.exam_no = ? AND r.legal_name = ? AND r.activation_token_hash = ?
          AND r.activation_attempts < 5 AND r.bound_at IS NULL AND r.revoked_at IS NULL
          AND (r.activation_expires_at IS NULL OR r.activation_expires_at > datetime('now'))
          AND NOT EXISTS (SELECT 1 FROM users WHERE username = ? OR roster_exam_no = r.exam_no)
          AND EXISTS (SELECT 1 FROM roster_state WHERE id=1 AND last_mutation_token=?)`,
      ).bind(
        username,
        passwordHash,
        examNo,
        legalName,
        tokenHash,
        username,
        operationId,
      ),
      env.DB.prepare(
        `UPDATE class_roster SET activation_token_hash = NULL, activation_expires_at = NULL,
        bound_at = datetime('now'), revision=revision+1, last_mutation_token=?, updated_at = datetime('now')
        WHERE exam_no = ? AND activation_token_hash = ? AND bound_at IS NULL
          AND EXISTS (SELECT 1 FROM users WHERE roster_exam_no = ? AND username = ?)
          AND EXISTS (SELECT 1 FROM roster_state WHERE id=1 AND last_mutation_token=?)`,
      ).bind(operationId, examNo, tokenHash, examNo, username, operationId),
      env.DB.prepare(
        `UPDATE class_roster SET activation_attempts=MIN(activation_attempts+1,5),
        revision=revision+1, last_mutation_token=?, updated_at=datetime('now')
        WHERE exam_no=? AND bound_at IS NULL AND revoked_at IS NULL AND activation_attempts<5
          AND EXISTS (SELECT 1 FROM roster_state WHERE id=1 AND last_mutation_token=?)`,
      ).bind(operationId, examNo, operationId),
      env.DB.prepare(
        `INSERT INTO audit_logs (user_id, action, target_type, target_id, details)
        SELECT id, 'roster_activation', 'roster', NULL, '班级身份激活'
        FROM users WHERE roster_exam_no=? AND EXISTS
          (SELECT 1 FROM class_roster WHERE exam_no=? AND bound_at IS NOT NULL AND last_mutation_token=?)`,
      ).bind(examNo, examNo, operationId),
    ];
    const results = await env.DB.batch(statements);
    const created = Number(results?.[1]?.meta?.changes || 0) === 1;
    const consumed = Number(results?.[2]?.meta?.changes || 0) === 1;
    if (!created || !consumed) return genericError();
    const user = await env.DB.prepare(
      "SELECT id, username, role, access_level FROM users WHERE roster_exam_no = ?",
    )
      .bind(examNo)
      .first();
    return jsonResponse(
      {
        message: "身份激活成功",
        user: { id: user.id, username: user.username, accessLevel: 1 },
      },
      201,
    );
  } catch {
    return genericError();
  }
}
