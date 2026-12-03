import { errorResponse, jsonResponse, parseBody } from "../utils.js";
import { withAuth, requireRole } from "../middleware.js";
import { executeIdempotentMutation, expectedRevision, revisionConflict } from "./editorial.js";

const examPattern = /^04242515(?:0[1-9]|[1-5][0-9]|60)$/;

function supervisor(user) {
  return requireRole(user, "SupervisorGeneral");
}

function rosterJson(data, status = 200) {
  return jsonResponse(data, status, { "Cache-Control": "private, no-store" });
}

async function hashCredential(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

async function deriveCredential(secret, operationId, examNo) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`roster-activation-v1\n${operationId}\n${examNo}`));
  let binary = "";
  for (const byte of new Uint8Array(signature)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}

async function rosterMeta(env) {
  const state = await env.DB.prepare("SELECT revision FROM roster_state WHERE id=1").first();
  const count = await env.DB.prepare("SELECT COUNT(*) AS count FROM class_roster").first();
  return { revision: Number(state?.revision || 1), count: Number(count?.count || 0) };
}

async function importRoster(request, env, user) {
  const secret = typeof env.ROSTER_CREDENTIAL_SECRET === "string" ? env.ROSTER_CREDENTIAL_SECRET : "";
  if (new TextEncoder().encode(secret).length < 32) return errorResponse("名册安全交付未配置", 503);
  const revision = expectedRevision(request);
  if (revision.response) return revision.response;
  const body = await parseBody(request.clone());
  if (!body || Object.keys(body).some(key => key !== "entries") || !Array.isArray(body.entries) || body.entries.length < 1 || body.entries.length > 60) {
    return errorResponse("名册条目无效", 400);
  }
  const seen = new Set();
  const entries = [];
  for (const entry of body.entries) {
    if (!entry || Object.keys(entry).some(key => !["examNo", "legalName"].includes(key)) ||
        typeof entry.examNo !== "string" || !examPattern.test(entry.examNo) ||
        typeof entry.legalName !== "string" || !entry.legalName.trim() || entry.legalName.trim().length > 80 ||
        seen.has(entry.examNo)) return errorResponse("名册条目无效或考号重复", 400);
    seen.add(entry.examNo);
    entries.push({ examNo: entry.examNo, legalName: entry.legalName.trim() });
  }

  const mutation = await executeIdempotentMutation(request, env, user, async () => {
    const state = await env.DB.prepare("SELECT revision FROM roster_state WHERE id=1").first();
    if (!state || revision.value !== Number(state.revision)) return revisionConflict(state?.revision);
    const operationId = request.headers.get("Idempotency-Key");
    const writeToken = crypto.randomUUID();
    const statements = [env.DB.prepare(`UPDATE roster_state SET revision=revision+1, last_mutation_token=?
      WHERE id=1 AND revision=?`).bind(writeToken, revision.value)];
    for (const entry of entries) {
      const credential = await deriveCredential(secret, operationId, entry.examNo);
      const tokenHash = await hashCredential(credential);
      statements.push(env.DB.prepare(`INSERT INTO class_roster
        (exam_no, legal_name, activation_token_hash, activation_expires_at, activation_attempts,
         bound_at, revoked_at, revision, last_mutation_token, updated_at)
        SELECT ?, ?, ?, datetime('now', '+7 days'), 0, NULL, NULL, 1, ?, datetime('now')
        WHERE EXISTS (SELECT 1 FROM roster_state WHERE id=1 AND last_mutation_token=?)
        ON CONFLICT(exam_no) DO UPDATE SET legal_name=excluded.legal_name,
          activation_token_hash=excluded.activation_token_hash, activation_expires_at=excluded.activation_expires_at,
          activation_attempts=0, revoked_at=NULL, revision=class_roster.revision+1,
          last_mutation_token=excluded.last_mutation_token, updated_at=datetime('now')
        WHERE class_roster.bound_at IS NULL AND EXISTS
          (SELECT 1 FROM roster_state WHERE id=1 AND last_mutation_token=?)`)
        .bind(entry.examNo, entry.legalName, tokenHash, writeToken, writeToken, writeToken));
    }
    statements.push(env.DB.prepare(`INSERT INTO audit_logs (user_id, action, target_type, target_id, details)
      SELECT ?, 'roster_import', 'roster', NULL, '更新名册条目并准备私有激活交付'
      WHERE EXISTS (SELECT 1 FROM roster_state WHERE id=1 AND last_mutation_token=?)`)
      .bind(user.id, writeToken));
    const results = await env.DB.batch(statements);
    if (Number(results[0]?.meta?.changes || 0) !== 1) {
      const current = await env.DB.prepare("SELECT revision FROM roster_state WHERE id=1").first();
      return revisionConflict(current?.revision);
    }
    const issuedCount = results.slice(1, -1).filter(result => Number(result.meta?.changes || 0) === 1).length;
    return rosterJson({ issuedCount, skippedCount: entries.length - issuedCount, revision: revision.value + 1 });
  });

  if (!mutation.ok) return mutation;
  const result = await mutation.json().catch(() => null);
  if (!result || typeof result.issuedCount !== "number") return errorResponse("操作状态待核对", 409);
  const issued = [];
  for (const entry of entries) {
    const credential = await deriveCredential(secret, request.headers.get("Idempotency-Key"), entry.examNo);
    const tokenHash = await hashCredential(credential);
    const row = await env.DB.prepare(`SELECT exam_no, legal_name FROM class_roster
      WHERE exam_no=? AND activation_token_hash=? AND bound_at IS NULL AND revoked_at IS NULL
        AND activation_expires_at > datetime('now')`).bind(entry.examNo, tokenHash).first();
    if (row) issued.push({ examNo: row.exam_no, legalName: row.legal_name, activationCredential: credential });
  }
  return rosterJson({ issuedCount: result.issuedCount, skippedCount: result.skippedCount, revision: result.revision, issued });
}

async function revokeRoster(request, env, user, examNo) {
  const expected = expectedRevision(request);
  if (expected.response) return expected.response;
  const mutation = await executeIdempotentMutation(request, env, user, async () => {
    const current = await env.DB.prepare("SELECT revision FROM class_roster WHERE exam_no=?").bind(examNo).first();
    if (!current || Number(current.revision) !== expected.value) return revisionConflict(current?.revision);
    const state = await env.DB.prepare("SELECT revision FROM roster_state WHERE id=1").first();
    const writeToken = crypto.randomUUID();
    const results = await env.DB.batch([
      env.DB.prepare(`UPDATE roster_state SET revision=revision+1, last_mutation_token=?
        WHERE id=1 AND revision=?`).bind(writeToken, Number(state?.revision || 0)),
      env.DB.prepare(`UPDATE class_roster SET activation_token_hash=NULL, activation_expires_at=NULL,
        activation_attempts=5, bound_at=NULL, revoked_at=datetime('now'), revision=revision+1,
        last_mutation_token=?, updated_at=datetime('now')
        WHERE exam_no=? AND revision=? AND EXISTS
          (SELECT 1 FROM roster_state WHERE id=1 AND last_mutation_token=?)`)
        .bind(writeToken, examNo, expected.value, writeToken),
      env.DB.prepare(`UPDATE users SET roster_exam_no=NULL, access_level=0, revision=revision+1,
        last_mutation_token=?, updated_at=datetime('now') WHERE roster_exam_no=? AND EXISTS
          (SELECT 1 FROM roster_state WHERE id=1 AND last_mutation_token=?)`)
        .bind(writeToken, examNo, writeToken),
      env.DB.prepare(`INSERT INTO audit_logs (user_id, action, target_type, target_id, details)
        SELECT ?, 'roster_revoke', 'roster', NULL, '撤销班级身份绑定'
        WHERE EXISTS (SELECT 1 FROM class_roster WHERE exam_no=? AND revision=? AND last_mutation_token=?)`)
        .bind(user.id, examNo, expected.value + 1, writeToken),
    ]);
    if (Number(results[0]?.meta?.changes || 0) !== 1 || Number(results[1]?.meta?.changes || 0) !== 1) {
      const latest = await env.DB.prepare("SELECT revision FROM class_roster WHERE exam_no=?").bind(examNo).first();
      return revisionConflict(latest?.revision);
    }
    return rosterJson({ message: "身份绑定已撤销", revision: expected.value + 1 });
  });
  return mutation;
}

export async function handleRosterRoute(request, env, path) {
  const auth = await withAuth(request, env);
  if (auth.error) return errorResponse(auth.error, auth.status);
  const roleError = supervisor(auth.user);
  if (roleError) return errorResponse(roleError.error, roleError.status);

  if (request.method === "GET" && path === "/api/roster/meta") return rosterJson(await rosterMeta(env));
  if (request.method === "GET" && path === "/api/roster") {
    const { results } = await env.DB.prepare(`SELECT r.exam_no, r.legal_name, r.activation_attempts,
      r.bound_at, r.revoked_at, r.revision, u.username FROM class_roster r
      LEFT JOIN users u ON u.roster_exam_no = r.exam_no ORDER BY r.exam_no`).all();
    return rosterJson(results);
  }
  if (request.method === "POST" && path === "/api/roster") return importRoster(request, env, auth.user);
  const revokeMatch = path.match(/^\/api\/roster\/(04242515(?:0[1-9]|[1-5][0-9]|60))\/revoke$/);
  if (request.method === "POST" && revokeMatch) {
    const existing = await env.DB.prepare("SELECT revision FROM class_roster WHERE exam_no=?").bind(revokeMatch[1]).first();
    if (!existing) return errorResponse("名册条目不存在", 404);
    return revokeRoster(request, env, auth.user, revokeMatch[1]);
  }
  return errorResponse("路由不存在", 404);
}

export async function handleUpdateAccessLevel(request, env, userId) {
  const auth = await withAuth(request, env);
  if (auth.error) return errorResponse(auth.error, auth.status);
  const roleError = supervisor(auth.user);
  if (roleError) return errorResponse(roleError.error, roleError.status);
  const expected = expectedRevision(request);
  if (expected.response) return expected.response;
  const body = await parseBody(request.clone());
  const accessLevel = body?.accessLevel;
  if (Object.keys(body || {}).some(key => key !== "accessLevel") || !Number.isInteger(accessLevel) || accessLevel < 0 || accessLevel > 5) {
    return errorResponse("访问等级须为 0–5", 400);
  }
  const target = await env.DB.prepare("SELECT id, access_level, roster_exam_no, revision FROM users WHERE id=?").bind(userId).first();
  if (!target) return errorResponse("用户不存在", 404);
  if (accessLevel === 1 && !target.roster_exam_no) return errorResponse("Lv.1 需要先完成名册身份认证", 409);
  if (target.id === auth.user.id && accessLevel > Number(target.access_level || 0)) return errorResponse("不可自行提高访问等级", 403);
  const operation = await executeIdempotentMutation(request, env, auth.user, async () => {
    if (expected.value !== Number(target.revision)) return revisionConflict(target.revision);
    const key = request.headers.get("Idempotency-Key");
    const result = await env.DB.batch([
      env.DB.prepare(`UPDATE users SET access_level=?, revision=revision+1, last_mutation_token=?, updated_at=datetime('now')
        WHERE id=? AND revision=?`).bind(accessLevel, key, userId, expected.value),
      env.DB.prepare(`INSERT INTO audit_logs (user_id, action, target_type, target_id, details)
        SELECT ?, 'change_access_level', 'user', ?, '调整账号访问等级'
        WHERE EXISTS (SELECT 1 FROM users WHERE id=? AND revision=? AND last_mutation_token=?)`)
        .bind(auth.user.id, userId, userId, expected.value + 1, key),
    ]);
    if (Number(result[0]?.meta?.changes || 0) !== 1) {
      const latest = await env.DB.prepare("SELECT revision FROM users WHERE id=?").bind(userId).first();
      return revisionConflict(latest?.revision);
    }
    return rosterJson({ id: userId, message: "访问等级已更新", accessLevel, revision: expected.value + 1 });
  });
  return operation;
}
