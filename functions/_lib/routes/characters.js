// ===================== 人物档案路由 =====================
import { jsonResponse, errorResponse, parseBody } from "../utils.js";
import { withAuth, requireRole, requireAccessLevel } from "../middleware.js";
import {
  collectionRows,
  executeIdempotentMutation,
  expectedRevision,
  revisionConflict,
} from "./editorial.js";

async function characterRevision(db, charId) {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS revision FROM audit_logs
    WHERE target_type='character' AND target_id=? AND action IN ('create_character','update_character','delete_character')`,
    )
    .bind(charId)
    .first();
  return Number(row?.revision || 0);
}

async function characterIsReferenced(db, charId) {
  return db
    .prepare(
      `SELECT 1 FROM roster_character_bindings WHERE character_id=?
    UNION ALL SELECT 1 FROM biographies WHERE character_id=?
    UNION ALL SELECT 1 FROM records r, json_each(CASE WHEN json_valid(r.related_character_ids)
      THEN r.related_character_ids ELSE '[]' END) person WHERE person.value=?
    UNION ALL SELECT 1 FROM committee_history c, json_each(CASE WHEN json_valid(c.related_character_ids)
      THEN c.related_character_ids ELSE '[]' END) person WHERE person.value=? LIMIT 1`,
    )
    .bind(charId, charId, charId, charId)
    .first();
}

/** GET /api/characters */
export async function handleListCharacters(request, env) {
  const query = new URL(request.url).searchParams;
  const keyword = query.get("keyword") || "";
  if (query.getAll("keyword").length > 1 || keyword.length > 200)
    return errorResponse("关键词无效", 400);
  const filter = keyword
    ? `WHERE instr(lower(c.name),lower(?))>0 OR EXISTS (
    SELECT 1 FROM json_each(CASE WHEN json_valid(c.nicknames) THEN c.nicknames ELSE '[]' END) n
    WHERE n.type='text' AND instr(lower(n.value),lower(?))>0)`
    : "";
  const page = await collectionRows(
    env.DB,
    request,
    `SELECT c.*, COALESCE(revisions.revision, 0) AS revision
     FROM characters c LEFT JOIN (
       SELECT target_id, COUNT(*) AS revision FROM audit_logs
       WHERE target_type='character' AND action IN ('create_character','update_character','delete_character')
       GROUP BY target_id
     ) revisions ON revisions.target_id=c.id
     ${filter} ORDER BY c.name ASC, c.id ASC`,
    keyword ? [keyword, keyword] : [],
  );
  if (page.response) return page.response;
  // 解析 nicknames JSON 字段
  const parsed = page.results.map((c) => ({
    ...c,
    nicknames: safeParseJSON(c.nicknames, []),
    firstAge: c.first_age, // DB 字段名映射
  }));
  return page.respond(parsed);
}

/** POST /api/characters */
export async function handleCreateCharacter(request, env) {
  const auth = await withAuth(request, env);
  if (auth.error) return errorResponse(auth.error, auth.status);

  const roleErr = requireRole(auth.user, "DraftWriter");
  if (roleErr) return errorResponse(roleErr.error, roleErr.status);

  const body = await parseBody(request);
  if (!body || !body.name) return errorResponse("人物名称为必填项", 400);

  const nicknames = JSON.stringify(body.nicknames || []);
  const result = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO characters (name, nicknames, gender, first_age, traits, description)
      VALUES (?, ?, ?, ?, ?, ?)`,
    ).bind(
      body.name,
      nicknames,
      body.gender || "",
      body.firstAge || "",
      body.traits || "",
      body.desc || "",
    ),
    env.DB.prepare(
      `INSERT INTO audit_logs (user_id, action, target_type, target_id, details)
      VALUES (?, 'create_character', 'character', last_insert_rowid(), ?)`,
    ).bind(auth.user.id, `创建人物「${body.name}」`),
  ]);

  return jsonResponse(
    { id: result[0].meta.last_row_id, message: "人物创建成功", revision: 1 },
    201,
  );
}

/** PUT /api/characters/:id */
export async function handleUpdateCharacter(request, env, charId) {
  const auth = await withAuth(request, env);
  if (auth.error) return errorResponse(auth.error, auth.status);

  const roleErr = requireRole(auth.user, "DraftWriter");
  if (roleErr) return errorResponse(roleErr.error, roleErr.status);

  const existing = await env.DB.prepare("SELECT * FROM characters WHERE id = ?")
    .bind(charId)
    .first();
  if (!existing) return errorResponse("人物不存在", 404);
  const revision = await characterRevision(env.DB, charId);
  const expected = expectedRevision(request, true);
  if (
    expected.response &&
    (auth.credentialType === "plugin" || request.headers.has("Idempotency-Key"))
  )
    return expected.response;
  if (expected.value !== undefined && expected.value !== revision)
    return revisionConflict(revision);

  const body = await parseBody(request);
  if (!body) return errorResponse("请求体无效", 400);

  const name = body.name !== undefined ? body.name : existing.name;
  if (name !== existing.name) {
    if (requireAccessLevel(auth.user, 5))
      return errorResponse("修改人物姓名需要 Lv.5 访问等级", 403);
    const bound = await env.DB.prepare(
      "SELECT 1 FROM roster_character_bindings WHERE character_id=? LIMIT 1",
    )
      .bind(charId)
      .first();
    if (bound)
      return errorResponse("人物已通过名册核验，请先解除关联再修改姓名", 409);
  }
  const nicknames = JSON.stringify(
    body.nicknames !== undefined
      ? body.nicknames
      : safeParseJSON(existing.nicknames, []),
  );
  const gender = body.gender !== undefined ? body.gender : existing.gender;
  const firstAge =
    body.firstAge !== undefined ? body.firstAge : existing.first_age;
  const traits = body.traits !== undefined ? body.traits : existing.traits;
  const desc = body.desc !== undefined ? body.desc : existing.description;

  const update = await env.DB.batch([
    env.DB.prepare(
      `UPDATE characters SET name=?, nicknames=?, gender=?, first_age=?, traits=?, description=?, updated_at=datetime('now')
      WHERE id=? AND (SELECT COUNT(*) FROM audit_logs WHERE target_type='character' AND target_id=?
        AND action IN ('create_character','update_character','delete_character'))=?
        AND (name=? OR NOT EXISTS (SELECT 1 FROM roster_character_bindings WHERE character_id=?))`,
    ).bind(
      name,
      nicknames,
      gender,
      firstAge,
      traits,
      desc,
      charId,
      charId,
      expected.value ?? revision,
      name,
      charId,
    ),
    env.DB.prepare(
      `INSERT INTO audit_logs (user_id, action, target_type, target_id, details)
      SELECT ?, 'update_character', 'character', ?, ? WHERE changes()=1`,
    ).bind(auth.user.id, charId, `更新人物「${name}」`),
  ]);
  if (Number(update[1]?.meta?.changes || 0) !== 1) {
    const latest = await characterRevision(env.DB, charId);
    return revisionConflict(latest);
  }

  return jsonResponse({
    message: "人物更新成功",
    revision: (expected.value ?? revision) + 1,
  });
}

/** DELETE /api/characters/:id */
export async function handleDeleteCharacter(request, env, charId) {
  const auth = await withAuth(request, env);
  if (auth.error) return errorResponse(auth.error, auth.status);

  const roleErr = requireRole(auth.user, "SupervisorGeneral");
  if (roleErr) return errorResponse(roleErr.error, roleErr.status);
  if (requireAccessLevel(auth.user, 5))
    return errorResponse("删除人物需要 Lv.5 访问等级", 403);

  const existing = await env.DB.prepare(
    "SELECT name FROM characters WHERE id = ?",
  )
    .bind(charId)
    .first();
  if (!existing) return errorResponse("人物不存在", 404);
  const revision = await characterRevision(env.DB, charId);
  const expected = expectedRevision(request, true);
  if (
    expected.response &&
    (auth.credentialType === "plugin" || request.headers.has("Idempotency-Key"))
  )
    return expected.response;
  if (expected.value !== undefined && expected.value !== revision)
    return revisionConflict(revision);
  const referenced = await characterIsReferenced(env.DB, charId);
  if (referenced)
    return errorResponse(
      "人物仍关联名册、列传、史事或委员会史；请先解除相关关联再删除",
      409,
    );

  const deleted = await env.DB.batch([
    env.DB.prepare(
      `DELETE FROM characters WHERE id=? AND (SELECT COUNT(*) FROM audit_logs WHERE target_type='character' AND target_id=?
      AND action IN ('create_character','update_character','delete_character'))=?
      AND NOT EXISTS (SELECT 1 FROM roster_character_bindings WHERE character_id=?)
      AND NOT EXISTS (SELECT 1 FROM biographies WHERE character_id=?)
      AND NOT EXISTS (SELECT 1 FROM records r, json_each(CASE WHEN json_valid(r.related_character_ids)
        THEN r.related_character_ids ELSE '[]' END) person WHERE person.value=?)
      AND NOT EXISTS (SELECT 1 FROM committee_history c, json_each(CASE WHEN json_valid(c.related_character_ids)
        THEN c.related_character_ids ELSE '[]' END) person WHERE person.value=?)`,
    ).bind(
      charId,
      charId,
      expected.value ?? revision,
      charId,
      charId,
      charId,
      charId,
    ),
    env.DB.prepare(
      `INSERT INTO audit_logs (user_id, action, target_type, target_id, details)
      SELECT ?, 'delete_character', 'character', ?, ? WHERE changes()=1`,
    ).bind(auth.user.id, charId, `删除人物「${existing.name}」`),
  ]);
  if (Number(deleted[1]?.meta?.changes || 0) !== 1) {
    const latest = await env.DB.prepare("SELECT id FROM characters WHERE id=?")
      .bind(charId)
      .first();
    if (!latest) return errorResponse("人物不存在", 404);
    if (await characterIsReferenced(env.DB, charId))
      return errorResponse(
        "人物仍关联名册、列传、史事或委员会史；请先解除相关关联再删除",
        409,
      );
    return revisionConflict(await characterRevision(env.DB, charId));
  }

  return jsonResponse({ message: "人物删除成功" });
}

function safeParseJSON(str, fallback) {
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}

/** 路由分发 */
async function dispatchCharactersRoute(request, env, path) {
  const method = request.method;

  if (method === "GET" && path === "/api/characters") {
    return handleListCharacters(request, env);
  }
  if (method === "POST" && path === "/api/characters") {
    return handleCreateCharacter(request, env);
  }

  const idMatch = path.match(/^\/api\/characters\/(\d+)$/);
  if (idMatch) {
    const charId = parseInt(idMatch[1]);
    if (method === "PUT") return handleUpdateCharacter(request, env, charId);
    if (method === "DELETE") return handleDeleteCharacter(request, env, charId);
  }

  return errorResponse("路由不存在", 404);
}

export async function handleCharactersRoute(request, env, path) {
  const method = request.method;
  const mutating =
    (method === "POST" && path === "/api/characters") ||
    ((method === "PUT" || method === "DELETE") &&
      /^\/api\/characters\/\d+$/.test(path));
  if (!mutating) return dispatchCharactersRoute(request, env, path);
  const auth = await withAuth(request, env);
  if (auth.error) return errorResponse(auth.error, auth.status);
  if (
    auth.credentialType !== "plugin" &&
    !request.headers.has("Idempotency-Key") &&
    !request.headers.has("If-Match")
  ) {
    return dispatchCharactersRoute(request, env, path);
  }
  return executeIdempotentMutation(request, env, auth.user, () =>
    dispatchCharactersRoute(request, env, path),
  );
}
