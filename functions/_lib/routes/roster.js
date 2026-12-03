import { errorResponse, jsonResponse, parseBody } from "../utils.js";
import { withAuth, requireRole, createAuditLog } from "../middleware.js";

function levelError(user) {
  return requireRole(user, "SupervisorGeneral");
}

function makeCredential() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}

async function hashCredential(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function handleRosterRoute(request, env, path) {
  const auth = await withAuth(request, env);
  if (auth.error) return errorResponse(auth.error, auth.status);
  const roleError = levelError(auth.user);
  if (roleError) return errorResponse(roleError.error, roleError.status);

  if (request.method === "GET" && path === "/api/roster") {
    const { results } = await env.DB.prepare(`SELECT r.exam_no, r.legal_name, r.activation_attempts,
      r.bound_at, r.revoked_at, u.username FROM class_roster r
      LEFT JOIN users u ON u.roster_exam_no = r.exam_no ORDER BY r.exam_no`).all();
    return jsonResponse(results);
  }

  if (request.method === "POST" && path === "/api/roster") {
    const body = await parseBody(request);
    if (!Array.isArray(body?.entries) || body.entries.length < 1 || body.entries.length > 60) {
      return errorResponse("名册条目无效", 400);
    }
    const seen = new Set();
    for (const entry of body.entries) {
      if (!entry || typeof entry.examNo !== "string" || !/^04242515(?:0[1-9]|[1-5][0-9]|60)$/.test(entry.examNo) ||
          typeof entry.legalName !== "string" || !entry.legalName.trim() || entry.legalName.trim().length > 80 ||
          seen.has(entry.examNo)) return errorResponse("名册条目无效或考号重复", 400);
      seen.add(entry.examNo);
    }

    const issued = [];
    const skipped = [];
    const prepared = [];
    for (const entry of body.entries) {
      const examNo = entry.examNo;
      const legalName = entry.legalName.trim();
      const existing = await env.DB.prepare("SELECT bound_at FROM class_roster WHERE exam_no = ?").bind(examNo).first();
      if (existing?.bound_at) {
        skipped.push(examNo);
        continue;
      }
      const credential = makeCredential();
      const credentialHash = await hashCredential(credential);
      prepared.push({ examNo, legalName, credential, statement: env.DB.prepare(`INSERT INTO class_roster
        (exam_no, legal_name, activation_token_hash, activation_expires_at, activation_attempts, bound_at, revoked_at, updated_at)
        VALUES (?, ?, ?, datetime('now', '+7 days'), 0, NULL, NULL, datetime('now'))
        ON CONFLICT(exam_no) DO UPDATE SET legal_name=excluded.legal_name,
          activation_token_hash=excluded.activation_token_hash, activation_expires_at=excluded.activation_expires_at,
          activation_attempts=0, revoked_at=NULL, updated_at=datetime('now')
        WHERE class_roster.bound_at IS NULL`).bind(examNo, legalName, credentialHash) });
    }
    if (prepared.length) {
      const results = await env.DB.batch(prepared.map(item => item.statement));
      for (const [index, item] of prepared.entries()) {
        if (Number(results[index]?.meta?.changes || 0) === 1) issued.push({ examNo: item.examNo, activationCredential: item.credential });
        else skipped.push(item.examNo);
      }
    }
    await createAuditLog(env.DB, auth.user.id, "roster_import", "roster", null,
      `录入/更新名册 ${issued.length} 条，跳过已绑定 ${skipped.length} 条`);
    return jsonResponse({ issued, skipped });
  }

  const revokeMatch = path.match(/^\/api\/roster\/(04242515(?:0[1-9]|[1-5][0-9]|60))\/revoke$/);
  if (request.method === "POST" && revokeMatch) {
    const examNo = revokeMatch[1];
    const roster = await env.DB.prepare("SELECT exam_no, bound_at FROM class_roster WHERE exam_no = ?").bind(examNo).first();
    if (!roster) return errorResponse("名册条目不存在", 404);
    await env.DB.batch([
      env.DB.prepare("UPDATE users SET roster_exam_no=NULL, access_level=0, updated_at=datetime('now') WHERE roster_exam_no=?").bind(examNo),
      env.DB.prepare(`UPDATE class_roster SET activation_token_hash=NULL, activation_expires_at=NULL,
        activation_attempts=5, bound_at=NULL, revoked_at=datetime('now'), updated_at=datetime('now') WHERE exam_no=?`).bind(examNo),
    ]);
    await createAuditLog(env.DB, auth.user.id, "roster_revoke", "roster", null, `撤销考号 ${examNo} 的身份绑定`);
    return jsonResponse({ message: "身份绑定已撤销" });
  }

  return errorResponse("路由不存在", 404);
}

export async function handleUpdateAccessLevel(request, env, userId) {
  const auth = await withAuth(request, env);
  if (auth.error) return errorResponse(auth.error, auth.status);
  const roleError = levelError(auth.user);
  if (roleError) return errorResponse(roleError.error, roleError.status);
  const body = await parseBody(request);
  const accessLevel = body?.accessLevel;
  if (!Number.isInteger(accessLevel) || accessLevel < 0 || accessLevel > 5) return errorResponse("访问等级须为 0–5", 400);
  const target = await env.DB.prepare("SELECT id, access_level, roster_exam_no FROM users WHERE id=?").bind(userId).first();
  if (!target) return errorResponse("用户不存在", 404);
  if (accessLevel === 1 && !target.roster_exam_no) return errorResponse("Lv.1 需要先完成名册身份认证", 409);
  if (target.id === auth.user.id && accessLevel > Number(target.access_level || 0)) return errorResponse("不可自行提高访问等级", 403);
  await env.DB.prepare("UPDATE users SET access_level=?, updated_at=datetime('now') WHERE id=?").bind(accessLevel, userId).run();
  await createAuditLog(env.DB, auth.user.id, "change_access_level", "user", userId,
    `访问等级 ${target.access_level} → ${accessLevel}`);
  return jsonResponse({ message: "访问等级已更新", accessLevel });
}
