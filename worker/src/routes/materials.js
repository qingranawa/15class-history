// ===================== 素材资料路由 =====================
import {
  handleMaterialAttachment,
  purgeExpiredMaterialAttachments,
} from "./material-attachments.js";
import { jsonResponse, errorResponse, parseBody } from "../utils.js";
import {
  withAuth,
  requireRole,
  getRecordAccessLevel,
  requireRecordAccessLevel,
} from "../middleware.js";
import {
  collectionRows,
  executeIdempotentMutation,
  expectedRevision,
  revisionConflict,
} from "./editorial.js";

function validAttachment(value, type) {
  if (value == null || value === "") return type === "text";
  if (typeof value !== "string" || value.length > 4096) return false;
  try {
    const url = new URL(value);
    return (
      ["http:", "https:"].includes(url.protocol) &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

async function materialRevision(db, materialId) {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS revision FROM audit_logs WHERE target_type='material' AND target_id=?
    AND action IN ('create_material','update_material','update_material_decision','delete_material','link_material_record','unlink_material_record','attach_material_file','detach_material_file')`,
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
      AND l.action IN ('create_material','update_material','update_material_decision','delete_material','link_material_record','unlink_material_record','attach_material_file','detach_material_file')) AS revision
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

/** POST /api/materials —— 登记素材（正文及外部附件链接；任何登录用户均可投稿） */
export async function handleCreateMaterial(request, env) {
  const auth = await withAuth(request, env);
  if (auth.error) return errorResponse(auth.error, auth.status);

  const body = await parseBody(request);
  if (!body || !body.title) return errorResponse("素材标题为必填项", 400);

  const materialType = body.materialType || "text";
  if (!["text", "image", "file"].includes(materialType)) {
    return errorResponse("素材类型无效", 400);
  }

  if (!validAttachment(body.fileUrl, materialType))
    return errorResponse("附件须为有效且无凭据的 HTTP 或 HTTPS 链接", 400);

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
    ).bind(auth.user.id, "登记素材及外部附件链接"),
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
  if (
    (body.fileUrl !== undefined || body.materialType !== undefined) &&
    !validAttachment(fileUrl, materialType)
  )
    return errorResponse("附件须为有效且无凭据的 HTTP 或 HTTPS 链接", 400);
  if (!["submitted", "organized", "in_use", "archived"].includes(status))
    return errorResponse("素材状态无效", 400);
  if (status !== existing.status && !isEditor)
    return errorResponse("只有执书委员及以上可以调整素材整理状态", 403);

  const updated = await env.DB.batch([
    env.DB.prepare(
      `UPDATE materials SET title=?, content=?, material_type=?, file_url=?, status=?, updated_at=datetime('now')
      WHERE id=? AND (SELECT COUNT(*) FROM audit_logs WHERE target_type='material' AND target_id=?
        AND action IN ('create_material','update_material','update_material_decision','delete_material','link_material_record','unlink_material_record','attach_material_file','detach_material_file'))=?`,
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
        AND action IN ('create_material','update_material','update_material_decision','delete_material','link_material_record','unlink_material_record','attach_material_file','detach_material_file'))=?`,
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
      AND action IN ('create_material','update_material','update_material_decision','delete_material','link_material_record','unlink_material_record','attach_material_file','detach_material_file'))=?`,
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

// Provenance is a private editorial relationship. It does not copy a
// submission into an approved record, change a decision, or grant access.
function recordLinkAllowed(user, record, request) {
  return (
    !!record &&
    !requireRecordAccessLevel(user, Number(record.access_level), request) &&
    (!requireRole(user, "SupervisorGeneral") ||
      (user.role === "DraftWriter" &&
        Number(record.author_id) === Number(user.id) &&
        ["draft", "rejected"].includes(record.status)))
  );
}

async function materialRecordContext(request, env, materialId, recordId) {
  const auth = await withAuth(request, env);
  if (auth.error) return { response: errorResponse(auth.error, auth.status) };
  // This private workbench is not exposed as a new plugin/MCP capability.
  if (
    auth.credentialType === "plugin" ||
    requireRole(auth.user, "DraftWriter") ||
    (requireRole(auth.user, "SupervisorGeneral") &&
      auth.user.role !== "DraftWriter")
  )
    return { response: errorResponse("无权管理素材关联", 403) };
  const material = await env.DB.prepare(
    "SELECT id, decision, status FROM materials WHERE id=?",
  )
    .bind(materialId)
    .first();
  if (!material) return { response: errorResponse("素材不存在", 404) };
  const record =
    recordId == null
      ? null
      : await env.DB.prepare(
          "SELECT id,title,status,author_id,access_level,revision FROM records WHERE id=?",
        )
          .bind(recordId)
          .first();
  if (recordId != null && !recordLinkAllowed(auth.user, record, request))
    return { response: errorResponse("史事不存在或不可编辑", 404) };
  return { user: auth.user, material, record };
}

async function handleMaterialRecordLinks(request, env, materialId, recordId) {
  const context = await materialRecordContext(
    request,
    env,
    materialId,
    recordId,
  );
  if (context.response) return context.response;
  const { user, material, record } = context;
  if (request.method === "GET") {
    const level = getRecordAccessLevel(user, request);
    const ownsOnly = !!requireRole(user, "SupervisorGeneral");
    const access =
      "r.access_level<=?" +
      (ownsOnly
        ? " AND r.author_id=? AND r.status IN ('draft','rejected')"
        : "");
    const binds = ownsOnly ? [level, user.id] : [level];
    const linked = await env.DB.prepare(
      `SELECT r.id,r.title,r.revision,r.status FROM material_record_links l JOIN records r ON r.id=l.record_id
      WHERE l.material_id=? AND ${access} ORDER BY r.id`,
    )
      .bind(materialId, ...binds)
      .all();
    const url = new URL(request.url);
    const term = (url.searchParams.get("q") || "").trim().slice(0, 100);
    const page = Math.max(
      1,
      Math.min(
        100000,
        Number.parseInt(url.searchParams.get("page") || "1", 10) || 1,
      ),
    );
    const where = `${access} AND (instr(r.title,?)>0 OR CAST(r.id AS TEXT)=? OR ?='') AND NOT EXISTS (SELECT 1 FROM material_record_links l WHERE l.material_id=? AND l.record_id=r.id)`;
    const values = [...binds, term, term, term, materialId];
    const count = await env.DB.prepare(
      `SELECT COUNT(*) AS total FROM records r WHERE ${where}`,
    )
      .bind(...values)
      .first();
    const choices = await env.DB.prepare(
      `SELECT r.id,r.title,r.revision,r.status FROM records r WHERE ${where} ORDER BY r.id DESC LIMIT 20 OFFSET ?`,
    )
      .bind(...values, (page - 1) * 20)
      .all();
    return jsonResponse({
      items: linked.results,
      choices: choices.results,
      total: Number(count.total),
      page,
      page_size: 20,
      revision: await materialRevision(env.DB, materialId),
    });
  }
  // Authorize before replay and verify the two source revisions within D1's
  // atomic batch, including actual actor membership and role/access fields.
  return executeIdempotentMutation(request, env, user, async () => {
    const expected = expectedRevision(request);
    if (expected.response) return expected.response;
    const body = await parseBody(request);
    if (
      !body ||
      !Number.isSafeInteger(body.record_revision) ||
      body.record_revision < 0
    )
      return errorResponse("必须提供史事修订号", 400);
    if (Number(record.revision) !== body.record_revision)
      return errorResponse("史事已发生变化", 409);
    const revision = await materialRevision(env.DB, materialId);
    if (revision !== expected.value) return revisionConflict(revision);
    if (request.method === "PUT" && material.decision !== "accepted")
      return errorResponse("仅已采纳素材可关联史事", 409);
    const exists = await env.DB.prepare(
      "SELECT 1 FROM material_record_links WHERE material_id=? AND record_id=?",
    )
      .bind(materialId, recordId)
      .first();
    if (
      (request.method === "PUT" && exists) ||
      (request.method === "DELETE" && !exists)
    )
      return errorResponse("关联状态已变化，请重新读取", 409);
    const guard = `EXISTS(SELECT 1 FROM materials m WHERE m.id=? ${request.method === "PUT" ? "AND m.decision='accepted'" : ""} AND
      (SELECT COUNT(*) FROM audit_logs WHERE target_type='material' AND target_id=m.id AND action IN ('create_material','update_material','update_material_decision','delete_material','link_material_record','unlink_material_record','attach_material_file','detach_material_file'))=?)
      AND EXISTS(SELECT 1 FROM records r WHERE r.id=? AND r.revision=? AND r.author_id IS ? AND r.status=? AND r.access_level=?)
      AND EXISTS(SELECT 1 FROM users u WHERE u.id=? AND u.is_active=1 AND u.role=? AND u.access_level=? AND u.roster_exam_no IS ?)`;
    const args = [
      materialId,
      revision,
      recordId,
      body.record_revision,
      record.author_id,
      record.status,
      record.access_level,
      user.id,
      user.role,
      user.access_level,
      user.roster_exam_no ?? null,
    ];
    const create = request.method === "PUT";
    const sql = create
      ? `INSERT OR IGNORE INTO material_record_links(material_id,record_id,created_by) SELECT ?,?,? WHERE ${guard}`
      : `DELETE FROM material_record_links WHERE material_id=? AND record_id=? AND ${guard}`;
    const changes = await env.DB.batch([
      env.DB.prepare(sql).bind(
        ...(create ? [materialId, recordId, user.id] : [materialId, recordId]),
        ...args,
      ),
      env.DB.prepare(
        "INSERT INTO audit_logs(user_id,action,target_type,target_id,details) SELECT ?,?,'material',?,? WHERE changes()=1",
      ).bind(
        user.id,
        create ? "link_material_record" : "unlink_material_record",
        materialId,
        `史事 #${recordId}`,
      ),
    ]);
    if (Number(changes[1]?.meta?.changes || 0) !== 1)
      return revisionConflict(await materialRevision(env.DB, materialId));
    return jsonResponse({
      material_id: materialId,
      record_id: recordId,
      linked: create,
      revision: revision + 1,
    });
  });
}

/** 路由分发 */
async function dispatchMaterialsRoute(request, env, path) {
  const method = request.method;
  if (method === "POST" && path === "/api/materials/attachments/purge-expired")
    return purgeExpiredMaterialAttachments(request, env);
  const attachment = path.match(
    /^\/api\/materials\/(\d+)\/attachment(?:\/(content))?$/,
  );
  if (
    attachment &&
    (method === "GET" ||
      (!attachment[2] && ["POST", "DELETE"].includes(method)))
  ) {
    const id = Number(attachment[1]);
    if (!Number.isSafeInteger(id) || id < 1)
      return errorResponse("无效标识", 400);
    return handleMaterialAttachment(request, env, id, !!attachment[2]);
  }
  const links = path.match(/^\/api\/materials\/(\d+)\/records(?:\/(\d+))?$/);
  if (
    links &&
    ((method === "GET" && !links[2]) ||
      (["PUT", "DELETE"].includes(method) && links[2]))
  ) {
    const materialId = Number(links[1]),
      recordId = links[2] ? Number(links[2]) : null;
    if (
      !Number.isSafeInteger(materialId) ||
      materialId < 1 ||
      (recordId != null && (!Number.isSafeInteger(recordId) || recordId < 1))
    )
      return errorResponse("无效标识", 400);
    return handleMaterialRecordLinks(request, env, materialId, recordId);
  }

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
  const attachmentMutation =
    ["POST", "DELETE"].includes(method) &&
    /^\/api\/materials\/\d+\/attachment$/.test(path);
  if (attachmentMutation) {
    const auth = await withAuth(request, env);
    if (auth.error) return errorResponse(auth.error, auth.status);
    if (auth.credentialType === "plugin")
      return errorResponse("请在网站内办理附件", 403);
    if (!request.headers.has("Idempotency-Key"))
      return errorResponse("需要幂等键", 400);
    if (method === "POST") {
      const reader = request.clone().body?.getReader();
      let size = 0;
      if (reader) {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > 180000) {
            void reader.cancel();
            return errorResponse("附件超出限额", 413);
          }
        }
      }
    }
  }
  const mutating =
    attachmentMutation ||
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
