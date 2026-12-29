// ===================== 素材资料路由 =====================
import { jsonResponse, errorResponse, parseBody } from "../utils.js";
import { withAuth, requireRole } from "../middleware.js";
import {
  collectionRows,
  executeIdempotentMutation,
  expectedRevision,
  revisionConflict,
} from "./editorial.js";

async function materialRevision(db, materialId) {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS revision FROM audit_logs WHERE target_type='material' AND target_id=?
    AND action IN ('create_material','update_material','update_material_decision','delete_material')`,
    )
    .bind(materialId)
    .first();
  return Number(row?.revision || 0);
}

/** GET /api/materials —— 查询素材列表 */
export async function handleListMaterials(request, env) {
  const auth = await withAuth(request, env);
  if (auth.error) return errorResponse(auth.error, auth.status);

  const url = new URL(request.url);
  const status = url.searchParams.get("status");
  const mineOnly = url.searchParams.get("mine") === "1";

  let sql = `SELECT m.*, u.username as submitter_name,
    (SELECT COUNT(*) FROM audit_logs l WHERE l.target_type='material' AND l.target_id=m.id
      AND l.action IN ('create_material','update_material','update_material_decision','delete_material')) AS revision
    FROM materials m LEFT JOIN users u ON m.submitter_id = u.id WHERE 1=1`;
  const binds = [];

  // 执书委员及以上可看全部投稿；其余登录用户只看自己的。
  if (mineOnly || requireRole(auth.user, "MaterialCollector")) {
    sql += " AND m.submitter_id = ?";
    binds.push(auth.user.id);
  }

  if (status) {
    sql += " AND m.status = ?";
    binds.push(status);
  }

  sql += " ORDER BY m.created_at DESC, m.id DESC";

  const page = await collectionRows(env.DB, request, sql, binds);
  return page.response ?? page.respond();
}

/** POST /api/materials —— 上传素材（任何登录用户均可投稿） */
export async function handleCreateMaterial(request, env) {
  const auth = await withAuth(request, env);
  if (auth.error) return errorResponse(auth.error, auth.status);

  const body = await parseBody(request);
  if (!body || !body.title) return errorResponse("素材标题为必填项", 400);

  const materialType = body.materialType || "text";
  if (!["text", "image", "file"].includes(materialType)) {
    return errorResponse("素材类型无效", 400);
  }

  const result = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO materials (title, content, material_type, file_url, submitter_id)
      VALUES (?, ?, ?, ?, ?)`,
    ).bind(
      body.title,
      body.content || "",
      materialType,
      body.fileUrl || null,
      auth.user.id,
    ),
    env.DB.prepare(
      `INSERT INTO audit_logs (user_id, action, target_type, target_id, details)
      VALUES (?, 'create_material', 'material', last_insert_rowid(), ?)`,
    ).bind(auth.user.id, `上传素材「${body.title}」`),
  ]);

  return jsonResponse(
    { id: result[0].meta.last_row_id, message: "投稿成功", revision: 1 },
    201,
  );
}

/** PUT /api/materials/:id —— 修改素材（提交者本人或管理员） */
export async function handleUpdateMaterial(request, env, matId) {
  const auth = await withAuth(request, env);
  if (auth.error) return errorResponse(auth.error, auth.status);

  const existing = await env.DB.prepare("SELECT * FROM materials WHERE id = ?")
    .bind(matId)
    .first();
  if (!existing) return errorResponse("素材不存在", 404);
  const revision = await materialRevision(env.DB, matId);
  const expected = expectedRevision(request);
  if (
    expected.response &&
    (auth.credentialType === "plugin" || request.headers.has("Idempotency-Key"))
  )
    return expected.response;
  if (expected.value !== undefined && expected.value !== revision)
    return revisionConflict(revision);

  // 本人可改自己的，执书委员+可改所有
  const isOwner = existing.submitter_id === auth.user.id;
  const isEditor = !requireRole(auth.user, "MaterialCollector");
  if (!isOwner && !isEditor) {
    return errorResponse("只能修改自己提交的素材", 403);
  }

  const body = await parseBody(request);
  if (!body) return errorResponse("请求体无效", 400);

  const title = body.title !== undefined ? body.title : existing.title;
  const content = body.content !== undefined ? body.content : existing.content;
  const materialType =
    body.materialType !== undefined
      ? body.materialType
      : existing.material_type;
  const fileUrl = body.fileUrl !== undefined ? body.fileUrl : existing.file_url;
  const status = body.status !== undefined ? body.status : existing.status;
  if (!["text", "image", "file"].includes(materialType))
    return errorResponse("素材类型无效", 400);
  if (!["submitted", "organized", "in_use", "archived"].includes(status))
    return errorResponse("素材状态无效", 400);
  if (status !== existing.status && !isEditor)
    return errorResponse("只有执书委员及以上可以调整素材整理状态", 403);

  const updated = await env.DB.batch([
    env.DB.prepare(
      `UPDATE materials SET title=?, content=?, material_type=?, file_url=?, status=?, updated_at=datetime('now')
      WHERE id=? AND (SELECT COUNT(*) FROM audit_logs WHERE target_type='material' AND target_id=?
        AND action IN ('create_material','update_material','update_material_decision','delete_material'))=?`,
    ).bind(
      title,
      content,
      materialType,
      fileUrl,
      status,
      matId,
      matId,
      expected.value ?? revision,
    ),
    env.DB.prepare(
      `INSERT INTO audit_logs (user_id, action, target_type, target_id, details)
      SELECT ?, 'update_material', 'material', ?, ? WHERE changes()=1`,
    ).bind(auth.user.id, matId, `修改素材「${title}」`),
  ]);
  if (Number(updated[1]?.meta?.changes || 0) !== 1)
    return revisionConflict(await materialRevision(env.DB, matId));

  return jsonResponse({
    message: "素材修改成功",
    revision: (expected.value ?? revision) + 1,
  });
}

/** PUT /api/materials/:id/decision —— 标记投稿采纳结果 */
export async function handleUpdateMaterialDecision(request, env, matId) {
  const auth = await withAuth(request, env);
  if (auth.error) return errorResponse(auth.error, auth.status);

  const roleErr = requireRole(auth.user, "MaterialCollector");
  if (roleErr) return errorResponse(roleErr.error, roleErr.status);

  const existing = await env.DB.prepare(
    "SELECT id, title FROM materials WHERE id = ?",
  )
    .bind(matId)
    .first();
  if (!existing) return errorResponse("素材不存在", 404);
  const revision = await materialRevision(env.DB, matId);
  const expected = expectedRevision(request);
  if (
    expected.response &&
    (auth.credentialType === "plugin" || request.headers.has("Idempotency-Key"))
  )
    return expected.response;
  if (expected.value !== undefined && expected.value !== revision)
    return revisionConflict(revision);

  const body = await parseBody(request);
  const decision = body?.decision;
  if (!["accepted", "rejected"].includes(decision)) {
    return errorResponse("采纳结果无效", 400);
  }

  const decisionLabel = decision === "accepted" ? "采纳" : "未采纳";
  const updated = await env.DB.batch([
    env.DB.prepare(
      `UPDATE materials SET decision=?, decision_by=?, decision_at=datetime('now'), updated_at=datetime('now')
      WHERE id=? AND (SELECT COUNT(*) FROM audit_logs WHERE target_type='material' AND target_id=?
        AND action IN ('create_material','update_material','update_material_decision','delete_material'))=?`,
    ).bind(decision, auth.user.id, matId, matId, expected.value ?? revision),
    env.DB.prepare(
      `INSERT INTO audit_logs (user_id, action, target_type, target_id, details)
      SELECT ?, 'update_material_decision', 'material', ?, ? WHERE changes()=1`,
    ).bind(
      auth.user.id,
      matId,
      `将素材「${existing.title}」标记为${decisionLabel}`,
    ),
  ]);
  if (Number(updated[1]?.meta?.changes || 0) !== 1)
    return revisionConflict(await materialRevision(env.DB, matId));

  return jsonResponse({
    message: `投稿已标记为${decisionLabel}`,
    decision,
    revision: (expected.value ?? revision) + 1,
  });
}

/** DELETE /api/materials/:id —— 删除素材 */
export async function handleDeleteMaterial(request, env, matId) {
  const auth = await withAuth(request, env);
  if (auth.error) return errorResponse(auth.error, auth.status);

  const existing = await env.DB.prepare("SELECT * FROM materials WHERE id = ?")
    .bind(matId)
    .first();
  if (!existing) return errorResponse("素材不存在", 404);
  const revision = await materialRevision(env.DB, matId);
  const expected = expectedRevision(request);
  if (
    expected.response &&
    (auth.credentialType === "plugin" || request.headers.has("Idempotency-Key"))
  )
    return expected.response;
  if (expected.value !== undefined && expected.value !== revision)
    return revisionConflict(revision);

  // 执书委员只能删除自己的；DraftWriter 不可删除；管理员可删除任何
  const isOwner = existing.submitter_id === auth.user.id;
  const isAdmin = !requireRole(auth.user, "SupervisorGeneral");

  if (!isOwner && !isAdmin) {
    return errorResponse("无权删除此素材", 403);
  }
  if (auth.user.role === "DraftWriter") {
    return errorResponse("执笔委员不可删除素材", 403);
  }

  const deleted = await env.DB.batch([
    env.DB.prepare(
      `DELETE FROM materials WHERE id=? AND (SELECT COUNT(*) FROM audit_logs WHERE target_type='material' AND target_id=?
      AND action IN ('create_material','update_material','update_material_decision','delete_material'))=?`,
    ).bind(matId, matId, expected.value ?? revision),
    env.DB.prepare(
      `INSERT INTO audit_logs (user_id, action, target_type, target_id, details)
      SELECT ?, 'delete_material', 'material', ?, ? WHERE changes()=1`,
    ).bind(auth.user.id, matId, `删除素材「${existing.title}」`),
  ]);
  if (Number(deleted[1]?.meta?.changes || 0) !== 1) {
    const current = await env.DB.prepare("SELECT id FROM materials WHERE id=?")
      .bind(matId)
      .first();
    if (!current) return errorResponse("素材不存在", 404);
    return revisionConflict(await materialRevision(env.DB, matId));
  }

  return jsonResponse({ message: "素材删除成功" });
}

/** 路由分发 */
async function dispatchMaterialsRoute(request, env, path) {
  const method = request.method;

  if (method === "GET" && path === "/api/materials") {
    return handleListMaterials(request, env);
  }
  if (method === "POST" && path === "/api/materials") {
    return handleCreateMaterial(request, env);
  }

  const decisionMatch = path.match(/^\/api\/materials\/(\d+)\/decision$/);
  if (decisionMatch && method === "PUT") {
    return handleUpdateMaterialDecision(
      request,
      env,
      parseInt(decisionMatch[1]),
    );
  }

  const idMatch = path.match(/^\/api\/materials\/(\d+)$/);
  if (idMatch) {
    const matId = parseInt(idMatch[1]);
    if (method === "PUT") return handleUpdateMaterial(request, env, matId);
    if (method === "DELETE") return handleDeleteMaterial(request, env, matId);
  }

  return errorResponse("路由不存在", 404);
}

export async function handleMaterialsRoute(request, env, path) {
  const method = request.method;
  const mutating =
    (method === "POST" && path === "/api/materials") ||
    ((method === "PUT" || method === "DELETE") &&
      /^\/api\/materials\/\d+$/.test(path)) ||
    (method === "PUT" && /^\/api\/materials\/\d+\/decision$/.test(path));
  if (!mutating) return dispatchMaterialsRoute(request, env, path);
  const auth = await withAuth(request, env);
  if (auth.error) return errorResponse(auth.error, auth.status);
  if (
    auth.credentialType !== "plugin" &&
    !request.headers.has("Idempotency-Key") &&
    !request.headers.has("If-Match")
  ) {
    return dispatchMaterialsRoute(request, env, path);
  }
  return executeIdempotentMutation(request, env, auth.user, () =>
    dispatchMaterialsRoute(request, env, path),
  );
}
