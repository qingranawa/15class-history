import { errorResponse, jsonResponse, parseBody } from "../utils.js";
import {
  governancePath,
  handleGovernance,
  governanceMutation,
} from "./governance.js";
import {
  withAuth,
  requireRole,
  requireAccessLevel,
  createAuditLog,
  getAccessLevel,
  getRecordAccessLevel,
  requireRecordAccessLevel,
} from "../middleware.js";

const MANAGE_ROLE = "DraftWriter";
const DELETION_TARGETS = {
  "committee-history": [
    "committee_history",
    "committee_history",
    "delete_committee_history",
  ],
  biographies: ["biographies", "biography", "delete_biography"],
  topics: ["topics", "topic", "delete_topic"],
  commemorations: ["commemorations", "commemoration", "delete_commemoration"],
};

function deletionTarget(path) {
  const match = path.match(
    /^\/api\/(committee-history|biographies|topics|commemorations)\/(\d+)$/,
  );
  if (!match || !Number.isSafeInteger(Number(match[2])) || Number(match[2]) < 1)
    return null;
  return {
    key: match[1],
    id: Number(match[2]),
    fields: DELETION_TARGETS[match[1]],
  };
}

async function authorizeDeletion(env, user, target) {
  const [table] = target.fields;
  const row = await env.DB.prepare(
    `SELECT ${target.key === "committee-history" ? "*" : "id, access_level, revision, deleted_at" + (target.key === "biographies" ? ", owner_user_id" : "")} FROM ${table} WHERE id=?`,
  )
    .bind(target.id)
    .first();
  if (!row || requireAccessLevel(user, Number(row.access_level)))
    return mutationError("内容不存在或不可访问", 404);
  const owner =
    target.key === "biographies" &&
    Number(row.owner_user_id) === Number(user.id);
  if (owner) {
    if (!user.roster_exam_no || levelOf(user) < 1)
      return mutationError("班级身份未激活", 403);
    const binding = await env.DB.prepare(
      `SELECT 1 FROM users u JOIN class_roster r ON r.exam_no=u.roster_exam_no
      WHERE u.id=? AND u.is_active=1 AND u.access_level>=1 AND r.bound_at IS NOT NULL AND r.revoked_at IS NULL`,
    )
      .bind(user.id)
      .first();
    if (!binding) return mutationError("班级身份未激活", 403);
  } else {
    const error = requireRole(user, "SupervisorGeneral");
    if (error) return mutationError(error.error, error.status);
  }
  return { user, row, owner };
}

async function deleteEditorial(request, env, target) {
  const auth = await withAuth(request, env);
  if (auth.error) return errorResponse(auth.error, auth.status);
  const allowed = await authorizeDeletion(env, auth.user, target);
  if (allowed.response) return allowed.response;
  const { user, row, owner } = allowed;
  const [table, type, action] = target.fields;
  const expected = expectedRevision(request);
  if (expected.response) return expected.response;
  if (row.deleted_at !== null) return errorResponse("内容不存在", 404);
  if (expected.value !== Number(row.revision))
    return revisionConflict(row.revision);
  const governance =
    target.key === "committee-history" &&
    ["published", "withdrawn"].includes(row.status)
      ? await governanceMutation(
          request,
          env,
          auth,
          "committee-history",
          row,
          "delete",
          (await parseBody(request)) || {},
        )
      : null;
  if (governance?.response) return governance.response;
  // Keep archive and historical revisions. In the same atomic D1 batch check
  // the revision and actor's actual current role/level/binding before effects.
  const actorGuard = `EXISTS (SELECT 1 FROM users u WHERE u.id=? AND u.is_active=1 AND u.role=? AND u.access_level=? AND u.roster_exam_no IS ?
    ${owner ? "AND EXISTS (SELECT 1 FROM class_roster r WHERE r.exam_no=u.roster_exam_no AND r.bound_at IS NOT NULL AND r.revoked_at IS NULL)" : ""})`;
  const guard = `EXISTS (SELECT 1 FROM ${table} WHERE id=? AND revision=? AND deleted_at IS NULL AND access_level<=? AND ${actorGuard})${governance ? " AND " + governance.sql : ""}`;
  const gate = [
    target.id,
    expected.value,
    levelOf(user),
    user.id,
    user.role,
    user.access_level,
    user.roster_exam_no ?? null,
    ...(governance?.args || []),
  ];
  const batch = governance ? [governance.statement] : [];
  if (target.key === "committee-history") {
    batch.push(
      env.DB.prepare(
        `UPDATE timeline_entries SET removed_at=datetime('now'), revision=revision+1
      WHERE source_type='committee_history' AND source_id=? AND removed_at IS NULL AND ${guard}`,
      ).bind(target.id, ...gate),
    );
  }
  if (target.key === "topics") {
    batch.push(
      env.DB.prepare(
        `INSERT INTO audit_logs(user_id, action, target_type, target_id, details)
      SELECT ?, 'remove_deleted_topic_from_commemoration', 'commemoration', c.id, '删除专题后清理纪念日关联'
      FROM commemorations c WHERE c.deleted_at IS NULL AND json_valid(c.related_topic_ids)
      AND EXISTS (SELECT 1 FROM json_each(c.related_topic_ids) WHERE value=?) AND ${guard}`,
      ).bind(user.id, target.id, ...gate),
    );
    batch.push(
      env.DB.prepare(
        `UPDATE commemorations SET related_topic_ids=(SELECT json_group_array(value) FROM json_each(related_topic_ids) WHERE value<>?),
      revision=revision+1, updated_at=datetime('now') WHERE deleted_at IS NULL AND json_valid(related_topic_ids)
      AND EXISTS (SELECT 1 FROM json_each(related_topic_ids) WHERE value=?) AND ${guard}`,
      ).bind(target.id, target.id, ...gate),
    );
    // Keep topic_records as archival edges; no deleted topic is visible.
  }
  const updateIndex = batch.length;
  batch.push(
    env.DB.prepare(
      `UPDATE ${table} SET deleted_at=datetime('now'), revision=revision+1, updated_at=datetime('now')
    WHERE id=? AND revision=? AND deleted_at IS NULL AND access_level<=? AND ${actorGuard}${governance ? " AND " + governance.sql : ""}`,
    ).bind(...gate),
  );
  batch.push(
    env.DB.prepare(
      `INSERT INTO audit_logs(user_id, action, target_type, target_id, details)
    SELECT ?, ?, ?, ?, ? WHERE changes()=1`,
    ).bind(
      user.id,
      action,
      type,
      target.id,
      governance
        ? "依治理事项 " + governance.id + " 归档；非个人信息擦除"
        : "删除内容并归档历史",
    ),
  );
  if (type === "committee_history")
    batch.push(
      env.DB.prepare(
        "UPDATE editorial_governance SET status='stale',changes_json=NULL,reason='原目标已归档',decision_reference=NULL,revision=revision+1 WHERE changes()=1 AND target_type='committee_history' AND target_id=? AND status IN ('pending','approved')",
      ).bind(target.id),
    );
  const results = await env.DB.batch(batch);
  if (Number(results[updateIndex]?.meta?.changes || 0) !== 1) {
    return errorResponse("权限或内容修订已变更，请重新读取", 409);
  }
  return jsonResponse({
    id: target.id,
    revision: expected.value + 1,
    deleted: true,
  });
}

function pagination(request) {
  const query = new URL(request.url).searchParams;
  if (!query.has("page") && !query.has("pageSize")) return null;
  const page = query.get("page") ?? "1";
  const size = query.get("pageSize") ?? "50";
  if (
    query.getAll("page").length > 1 ||
    query.getAll("pageSize").length > 1 ||
    !/^[1-9]\d*$/.test(page) ||
    !/^[1-9]\d*$/.test(size) ||
    !Number.isSafeInteger(Number(page)) ||
    Number(size) > 100 ||
    !Number.isSafeInteger((Number(page) - 1) * Number(size))
  ) {
    return {
      response: errorResponse(
        "分页参数无效（page 为正整数，pageSize 为 1–100）",
        400,
      ),
    };
  }
  return {
    page: Number(page),
    pageSize: Number(size),
    offset: (Number(page) - 1) * Number(size),
  };
}

export async function collectionRows(
  db,
  request,
  sql,
  binds,
  legacyLimit = null,
) {
  const paging = pagination(request);
  if (paging?.response) return paging;
  if (!paging) {
    const { results } = await db
      .prepare(sql + (legacyLimit ? ` LIMIT ${legacyLimit}` : ""))
      .bind(...binds)
      .all();
    return { results, respond: (items = results) => jsonResponse(items) };
  }
  // One consistent database read transaction; count and page share predicates.
  const values = await db.batch([
    db
      .prepare(`SELECT COUNT(*) AS total FROM (${sql}) AS permitted_rows`)
      .bind(...binds),
    db
      .prepare(sql + " LIMIT ? OFFSET ?")
      .bind(...binds, paging.pageSize, paging.offset),
  ]);
  const total = Number(values[0].results[0].total);
  const results = values[1].results;
  return {
    results,
    respond: (items = results) =>
      jsonResponse({
        items,
        page: paging.page,
        pageSize: paging.pageSize,
        total,
        hasMore: paging.offset + results.length < total,
      }),
  };
}

function hasManageRole(user) {
  return !requireRole(user, MANAGE_ROLE);
}

function levelOf(user) {
  return getAccessLevel(user);
}

function parseIdList(value, max = 500) {
  if (value === undefined) return { value: undefined };
  if (
    !Array.isArray(value) ||
    value.length > max ||
    value.some((id) => !Number.isSafeInteger(id) || id < 1)
  ) {
    return { error: "关联 ID 列表无效" };
  }
  return { value: [...new Set(value)] };
}

function checkedLevel(value, fallback = 0, max = 5) {
  const level = value === undefined ? fallback : Number(value);
  return Number.isInteger(level) && level >= 0 && level <= max
    ? { value: level }
    : { error: `访问等级须为 0–${max}` };
}

// Audience expansion uses the same management role in every editorial section.
// Formal publication and archival governance remain separate and unchanged.
function levelChangeError(
  user,
  oldLevel,
  newLevel,
  request = null,
  recordVersion = false,
) {
  if (Number(oldLevel) === Number(newLevel)) return null;
  if (
    Number(newLevel) < Number(oldLevel) &&
    requireRole(user, "SupervisorGeneral")
  )
    return errorResponse("仅总监制及以上可降低访问等级", 403);
  if (
    recordVersion
      ? requireRecordAccessLevel(user, newLevel, request)
      : requireAccessLevel(user, newLevel)
  )
    return errorResponse("不得设置超出本人授权的访问等级", 403);
  return null;
}
function levelChangeGuard(
  user,
  oldLevel,
  newLevel,
  request = null,
  recordVersion = false,
) {
  if (Number(oldLevel) === Number(newLevel)) return { sql: "", args: [] };
  const requiredLevel = Math.max(Number(oldLevel), Number(newLevel));
  const special = recordVersion && getRecordAccessLevel(user, request) === 6;
  return {
    sql: ` AND EXISTS (SELECT 1 FROM users actor WHERE actor.id=? AND actor.is_active=1 AND actor.session_epoch=? AND actor.role=? AND actor.access_level=? AND actor.roster_exam_no IS ?
    AND (?=0 OR actor.role IN ('SupervisorGeneral','DeputySupervisor','Chairperson','ExecutiveDeputyChair'))
    AND (?=0 OR ?=1 OR actor.role IN ('Chairperson','ExecutiveDeputyChair') OR (actor.access_level>=? AND EXISTS(SELECT 1 FROM class_roster r WHERE r.exam_no=actor.roster_exam_no AND r.bound_at IS NOT NULL AND r.revoked_at IS NULL))))`,
    args: [
      user.id,
      user.session_epoch ?? 0,
      user.role,
      Number(user.access_level || 0),
      user.roster_exam_no ?? null,
      Number(newLevel) < Number(oldLevel) ? 1 : 0,
      requiredLevel,
      special ? 1 : 0,
      requiredLevel,
    ],
  };
}

function validDate(value) {
  if (value === undefined || value === null || value === "") return true;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return false;
  const date = new Date(`${value}T00:00:00Z`);
  return (
    !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}

function isEditorialMutation(method, path) {
  if (method === "DELETE" && deletionTarget(path)) return true;
  return (
    (method === "POST" &&
      /^\/api\/(?:committee-history|topics|timeline|commemorations)$/.test(
        path,
      )) ||
    (method === "POST" &&
      /^\/api\/(?:biographies\/me|records\/\d+\/(?:versions|relations))$/.test(
        path,
      )) ||
    (method === "PUT" &&
      /^\/api\/(?:committee-history|topics|biographies|commemorations)\/\d+$/.test(
        path,
      )) ||
    (method === "POST" && /^\/api\/commemorations\/\d+$/.test(path)) ||
    ((method === "PUT" || method === "DELETE") &&
      /^\/api\/(?:record-versions|relations)\/\d+$/.test(path)) ||
    (method === "PUT" && /^\/api\/records\/\d+\/default-version$/.test(path)) ||
    (method === "DELETE" && /^\/api\/timeline\/\d+$/.test(path))
  );
}

function mutationError(message, status) {
  return { response: errorResponse(message, status) };
}

async function authorizeEditorialMutation(request, env, path) {
  const auth = await withAuth(request, env);
  if (auth.error) return mutationError(auth.error, auth.status);
  const user = auth.user;
  const method = request.method;
  const managerError = () => {
    const error = requireRole(user, MANAGE_ROLE);
    return error ? errorResponse(error.error, error.status) : null;
  };
  const body = await request
    .clone()
    .json()
    .catch(() => null);
  let match;
  if (method === "DELETE" && deletionTarget(path))
    return authorizeDeletion(env, user, deletionTarget(path));

  if (path === "/api/biographies/me" && method === "POST") {
    if (!user.roster_exam_no || levelOf(user) < 1)
      return mutationError("仅完成班级身份认证的用户可维护本人列传", 403);
    return { user };
  }
  if ((match = path.match(/^\/api\/biographies\/(\d+)$/)) && method === "PUT") {
    const id = Number(match[1]);
    const row = await env.DB.prepare(
      "SELECT owner_user_id, access_level FROM biographies WHERE id=? AND deleted_at IS NULL",
    )
      .bind(id)
      .first();
    if (!row) return mutationError("列传不存在", 404);
    const owner = Number(row.owner_user_id) === Number(user.id);
    if (!owner && !hasManageRole(user))
      return mutationError("无权修改此列传", 403);
    if (owner && (!user.roster_exam_no || levelOf(user) < 1))
      return mutationError("班级身份未激活", 403);
    if (requireAccessLevel(user, Number(row.access_level || 0)))
      return mutationError("列传当前不可访问", 403);
    if (body?.accessLevel !== undefined) {
      const access = checkedLevel(body.accessLevel, row.access_level);
      if (access.error) return mutationError(access.error, 400);
      if (owner && access.value !== Number(row.access_level))
        return mutationError("仅委员会可调整列传访问等级", 403);
      const error = levelChangeError(user, row.access_level, access.value);
      if (error) return { response: error };
    }
    return { user };
  }
  if (
    (match = path.match(/^\/api\/records\/(\d+)\/(versions|relations)$/)) &&
    method === "POST"
  ) {
    const role = managerError();
    if (role) return { response: role };
    const source = await readRecord(env.DB, Number(match[1]), user, request);
    if (!source) return mutationError("史事不存在", 404);
    if (!canEditRecordContent(user, source))
      return mutationError("无权修改此史事", 403);
    if (
      match[2] === "relations" &&
      Number.isSafeInteger(body?.targetRecordId)
    ) {
      const target = await readRecord(
        env.DB,
        body.targetRecordId,
        user,
        request,
      );
      if (!target) return mutationError("目标史事不存在或不可访问", 404);
    }
    return { user };
  }
  if (
    (match = path.match(/^\/api\/records\/(\d+)\/default-version$/)) &&
    method === "PUT"
  ) {
    const role = managerError();
    if (role) return { response: role };
    const parent = await readRecord(env.DB, Number(match[1]), user, request);
    if (!parent) return mutationError("史事不存在或不可访问", 404);
    if (!canEditRecordContent(user, parent))
      return mutationError("无权修改此史事", 403);
    const targetId = Number(body?.versionId);
    const targetRevision = Number(body?.versionRevision);
    if (
      !Number.isSafeInteger(targetId) ||
      targetId < 1 ||
      !Number.isSafeInteger(targetRevision) ||
      targetRevision < 1
    ) {
      return mutationError("默认版本信息无效", 400);
    }
    const version = await env.DB.prepare(
      `SELECT v.id FROM record_versions v JOIN records r ON r.id=v.record_id
      WHERE v.id=? AND v.record_id=? AND v.access_level>=r.access_level AND v.access_level<=?
        AND r.access_level<=? AND v.status='published'`,
    )
      .bind(
        targetId,
        Number(match[1]),
        getRecordAccessLevel(user, request),
        getRecordAccessLevel(user, request),
      )
      .first();
    if (!version) return mutationError("阅读版本不存在或当前不可设为默认", 404);
    return { user };
  }
  if (
    (match = path.match(/^\/api\/record-versions\/(\d+)$/)) &&
    (method === "PUT" || method === "DELETE")
  ) {
    const role = managerError();
    if (role) return { response: role };
    const version = await env.DB.prepare(
      "SELECT record_id, access_level FROM record_versions WHERE id=?",
    )
      .bind(Number(match[1]))
      .first();
    if (!version) return mutationError("阅读版本不存在", 404);
    const parent = await readRecord(
      env.DB,
      Number(version.record_id),
      user,
      request,
    );
    if (
      !parent ||
      requireRecordAccessLevel(user, Number(version.access_level || 0), request)
    )
      return mutationError("阅读版本当前不可访问", 404);
    if (!canEditRecordContent(user, parent))
      return mutationError("无权修改此史事", 403);
    if (method === "PUT" && body?.accessLevel !== undefined) {
      const access = checkedLevel(body.accessLevel, version.access_level, 6);
      if (access.error) return mutationError(access.error, 400);
      const error = levelChangeError(
        user,
        version.access_level,
        access.value,
        request,
        true,
      );
      if (error) return { response: error };
    }
    return { user };
  }
  if (
    (match = path.match(/^\/api\/relations\/(\d+)$/)) &&
    (method === "DELETE" || method === "PUT")
  ) {
    const role = managerError();
    if (role) return { response: role };
    const relation = await env.DB.prepare(
      "SELECT source_record_id, target_record_id FROM record_relations WHERE id=?",
    )
      .bind(Number(match[1]))
      .first();
    if (!relation) return mutationError("关联不存在", 404);
    const source = await readRecord(
      env.DB,
      Number(relation.source_record_id),
      user,
      request,
    );
    const target = await readRecord(
      env.DB,
      Number(relation.target_record_id),
      user,
      request,
    );
    if (!source || !target) return mutationError("关联不存在", 404);
    if (
      !canEditRecordContent(user, source) &&
      !canEditRecordContent(user, target)
    )
      return mutationError("无权修改此史事", 403);
    return { user };
  }
  if (path === "/api/timeline" && method === "POST") {
    const role = managerError();
    if (role) return { response: role };
    if (body?.sourceType === "record" && Number.isSafeInteger(body.sourceId)) {
      if (!(await readRecord(env.DB, body.sourceId, user, request)))
        return mutationError("年表来源不存在或不可访问", 404);
    } else if (
      body?.sourceType === "committee_history" &&
      Number.isSafeInteger(body.sourceId)
    ) {
      const source = await env.DB.prepare(
        "SELECT access_level FROM committee_history WHERE id=? AND deleted_at IS NULL",
      )
        .bind(body.sourceId)
        .first();
      if (!source || requireAccessLevel(user, Number(source.access_level || 0)))
        return mutationError("年表来源不存在或不可访问", 404);
    }
    return { user };
  }
  if ((match = path.match(/^\/api\/timeline\/(\d+)$/)) && method === "DELETE") {
    const role = managerError();
    if (role) return { response: role };
    const entry = await env.DB.prepare(
      "SELECT source_type, source_id FROM timeline_entries WHERE id=?",
    )
      .bind(Number(match[1]))
      .first();
    if (!entry) return mutationError("年表条目不存在", 404);
    if (entry.source_type === "record") {
      if (!(await readRecord(env.DB, Number(entry.source_id), user, request)))
        return mutationError("年表来源不存在或不可访问", 404);
    } else if (entry.source_type === "committee_history") {
      const source = await env.DB.prepare(
        "SELECT access_level FROM committee_history WHERE id=? AND deleted_at IS NULL",
      )
        .bind(Number(entry.source_id))
        .first();
      if (!source || requireAccessLevel(user, Number(source.access_level || 0)))
        return mutationError("年表来源不存在或不可访问", 404);
    } else return mutationError("年表来源类型无效", 404);
    return { user };
  }
  if (
    (match = path.match(
      /^\/api\/(committee-history|topics|commemorations)(?:\/(\d+))?$/,
    )) &&
    (method === "POST" || method === "PUT")
  ) {
    const role = managerError();
    if (role) return { response: role };
    if (match[2]) {
      const table = {
        "committee-history": "committee_history",
        topics: "topics",
        commemorations: "commemorations",
      }[match[1]];
      const row = await env.DB.prepare(
        `SELECT access_level FROM ${table} WHERE id=? AND deleted_at IS NULL`,
      )
        .bind(Number(match[2]))
        .first();
      if (!row || requireAccessLevel(user, Number(row.access_level || 0)))
        return mutationError("内容当前不可访问", 404);
      if (body?.accessLevel !== undefined) {
        const access = checkedLevel(body.accessLevel, row.access_level);
        if (access.error) return mutationError(access.error, 400);
        const error = levelChangeError(user, row.access_level, access.value);
        if (error) return { response: error };
      }
    } else if (body?.accessLevel !== undefined) {
      const access = checkedLevel(body.accessLevel, 0);
      if (access.error) return mutationError(access.error, 400);
      const error = levelChangeError(user, 0, access.value);
      if (error) return { response: error };
    }
    return { user };
  }
  return mutationError("编纂写入范围不支持", 404);
}

async function mutationHash(request) {
  const rawBody = await request.clone().text();
  const scope = `${request.method}\n${new URL(request.url).pathname}${new URL(request.url).search}\n${request.headers.get("If-Match") || ""}\n${rawBody}`;
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(scope),
  );
  return [...new Uint8Array(digest)]
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("");
}

function mutationResponse(body, status, replayed = false) {
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "private, no-store",
      ...(replayed ? { "Idempotency-Replayed": "true" } : {}),
    },
  });
}

export async function executeIdempotentMutation(request, env, user, execute) {
  const key = request.headers.get("Idempotency-Key") || "";
  if (!/^[A-Za-z0-9._~-]{16,128}$/.test(key))
    return errorResponse(
      "需要有效的 Idempotency-Key（16–128 个安全字符）",
      428,
    );
  const requestHash = await mutationHash(request);
  const ownerToken = crypto.randomUUID();
  const insert = await env.DB.prepare(
    `INSERT INTO editorial_mutations
    (actor_user_id, idempotency_key, request_hash, owner_token, state)
    VALUES (?, ?, ?, ?, 'processing') ON CONFLICT(actor_user_id, idempotency_key) DO NOTHING`,
  )
    .bind(user.id, key, requestHash, ownerToken)
    .run();

  if (Number(insert.meta?.changes || 0) !== 1) {
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const saved = await env.DB.prepare(
        `SELECT request_hash, owner_token, state, response_status, response_body, created_at
        FROM editorial_mutations WHERE actor_user_id=? AND idempotency_key=?`,
      )
        .bind(user.id, key)
        .first();
      if (!saved)
        return errorResponse("无法确认操作状态，请重新读取后核对", 409);
      if (saved.request_hash !== requestHash)
        return errorResponse("Idempotency-Key 已用于不同请求", 409);
      if (saved.state === "completed") {
        // A compact receipt proves the request completed, not that its original
        // response is available. Never replay a summary as a successful payload.
        let compact = false;
        try {
          compact =
            JSON.parse(saved.response_body)?.__idempotencyReceipt ===
            "response-not-retained";
        } catch {
          /* normal raw response */
        }
        if (compact)
          return errorResponse(
            "操作已完成，但原响应未保留；请重新读取目标内容核对，不要重复提交",
            409,
          );
        return mutationResponse(
          saved.response_body,
          saved.response_status,
          true,
        );
      }
      const createdAt = Date.parse(
        String(saved.created_at || "").replace(" ", "T") + "Z",
      );
      const stale =
        saved.state === "failed" ||
        (saved.state === "processing" &&
          Number.isFinite(createdAt) &&
          Date.now() - createdAt > 120000);
      if (stale) {
        // The callback and its receipt are not a single transaction. A timeout
        // or 5xx cannot prove the callback made no business changes. Retain the
        // owner's claim so an in-flight call can still complete; fail closed
        // until a fresh read establishes the outcome.
        return errorResponse(
          "操作结果尚待核对；请重新读取目标内容，确认未成功前不要再次提交",
          409,
        );
      }
      if (attempt < 9) await new Promise((resolve) => setTimeout(resolve, 20));
    }
    return errorResponse("相同操作仍在处理中；请核对状态后再试", 409);
  }

  const markFailed = () =>
    env.DB.prepare(
      `UPDATE editorial_mutations SET state='failed', completed_at=datetime('now')
       WHERE actor_user_id=? AND idempotency_key=? AND owner_token=? AND state='processing'`,
    )
      .bind(user.id, key, ownerToken)
      .run();

  let response;
  try {
    response = await execute();
  } catch (error) {
    await markFailed();
    throw error;
  }
  if (response.status >= 500) {
    await markFailed();
    return response;
  }
  const responseBody = await response.clone().text();
  const storedBody =
    responseBody.length > 65536
      ? JSON.stringify({
          __idempotencyReceipt: "response-not-retained",
          status: response.status,
          bytes: responseBody.length,
        })
      : responseBody;
  const completed = await env.DB.prepare(
    `UPDATE editorial_mutations SET state='completed', response_status=?,
    response_body=?, completed_at=datetime('now') WHERE actor_user_id=? AND idempotency_key=?
      AND owner_token=? AND state='processing'`,
  )
    .bind(response.status, storedBody, user.id, key, ownerToken)
    .run();
  if (Number(completed.meta?.changes || 0) !== 1)
    return errorResponse("操作状态待核对，请重新读取目标内容", 409);
  return response;
}

export function expectedRevision(request, allowZero = false) {
  const value = request.headers.get("If-Match");
  if (value === null)
    return { response: errorResponse("更新必须携带 If-Match 修订号", 428) };
  const match = value
    .trim()
    .match(allowZero ? /^\"(0|[1-9]\d*)\"$/ : /^\"([1-9]\d*)\"$/);
  if (!match || !Number.isSafeInteger(Number(match[1])))
    return { response: errorResponse("If-Match 修订号无效", 400) };
  return { value: Number(match[1]) };
}

export function revisionConflict(current) {
  return jsonResponse(
    {
      error: "内容已被其他操作修改，请重新读取后再保存",
      currentRevision: Number(current || 0),
    },
    409,
  );
}

async function databaseRevisionConflict(db, table, id) {
  const current = await db
    .prepare(`SELECT revision FROM ${table} WHERE id=?`)
    .bind(id)
    .first();
  return revisionConflict(current?.revision);
}

async function readRecord(db, id, user, request) {
  const record = await db
    .prepare(
      "SELECT id, author_id, access_level, status, title, date FROM records WHERE id=?",
    )
    .bind(id)
    .first();
  if (
    !record ||
    requireRecordAccessLevel(user, Number(record.access_level || 0), request) ||
    (!hasManageRole(user) && record.status !== "approved")
  )
    return null;
  return record;
}

function canEditRecordContent(user, record) {
  return (
    !!record &&
    (!requireRole(user, "SupervisorGeneral") ||
      (user.role === "DraftWriter" &&
        record.author_id === user.id &&
        ["draft", "rejected"].includes(record.status)))
  );
}

async function readableRecordIds(
  db,
  values,
  level,
  includeDrafts = false,
  requireAll = false,
) {
  const ids = parseIdList(values);
  if (ids.error) return ids;
  if (ids.value === undefined || !ids.value.length)
    return { value: ids.value || [] };
  const { results } = await db
    .prepare(
      `SELECT id FROM records WHERE id IN (SELECT value FROM json_each(?))
    AND access_level <= ? ${includeDrafts ? "" : "AND status='approved'"}`,
    )
    .bind(JSON.stringify(ids.value), level)
    .all();
  if (requireAll && results.length !== ids.value.length)
    return { error: "关联史事不存在或当前不可访问" };
  const readableIds = new Set(results.map((record) => record.id));
  return { value: ids.value.filter((id) => readableIds.has(id)) };
}

async function mergeRecordIds(db, submitted, existing, level, includeDrafts) {
  const old = parseIdList(safeJson(existing));
  if (old.error) return old;
  if (submitted === undefined) return old;
  const next = await readableRecordIds(
    db,
    submitted,
    level,
    includeDrafts,
    true,
  );
  if (next.error) return next;
  const visible = await readableRecordIds(db, old.value, level, includeDrafts);
  const visibleSet = new Set(visible.value);
  const merged = [
    ...next.value,
    ...old.value.filter((id) => !visibleSet.has(id)),
  ];
  if (merged.length > 500) return { error: "关联数量超过上限" };
  return { value: merged };
}

async function filterRecordIdLists(
  db,
  rows,
  column,
  level,
  includeDrafts = false,
) {
  const parsedLists = rows.map((row) => parseIdList(safeJson(row[column])));
  const ids = [
    ...new Set(parsedLists.flatMap((list) => (list.error ? [] : list.value))),
  ];
  const readable = new Set();
  for (let offset = 0; offset < ids.length; offset += 400) {
    const chunk = ids.slice(offset, offset + 400);
    const { results } = await db
      .prepare(
        `SELECT id FROM records WHERE id IN (SELECT value FROM json_each(?))
      AND access_level<=? ${includeDrafts ? "" : "AND status='approved'"}`,
      )
      .bind(JSON.stringify(chunk), level)
      .all();
    for (const record of results) readable.add(record.id);
  }
  rows.forEach((row, index) => {
    const parsed = parsedLists[index];
    row[column] = parsed.error
      ? []
      : parsed.value.filter((id) => readable.has(id));
  });
}

async function filterPublishedTopicIdLists(db, rows, column, level) {
  const parsedLists = rows.map((row) => parseIdList(safeJson(row[column])));
  const ids = [
    ...new Set(parsedLists.flatMap((list) => (list.error ? [] : list.value))),
  ];
  const readable = new Set();
  for (let offset = 0; offset < ids.length; offset += 400) {
    const chunk = ids.slice(offset, offset + 400);
    const { results } = await db
      .prepare(
        `SELECT id FROM topics WHERE id IN (SELECT value FROM json_each(?))
      AND access_level<=? AND status='published' AND deleted_at IS NULL`,
      )
      .bind(JSON.stringify(chunk), level)
      .all();
    for (const topic of results) readable.add(topic.id);
  }
  rows.forEach((row, index) => {
    const parsed = parsedLists[index];
    row[column] = parsed.error
      ? []
      : parsed.value.filter((id) => readable.has(id));
  });
}

async function committeeHistoryRoute(request, env, path) {
  const auth = await withAuth(request, env);
  const user = auth.error ? { access_level: 0, role: "user" } : auth.user;
  const manager = hasManageRole(user);
  const level = levelOf(user);
  const idMatch = path.match(/^\/api\/committee-history\/(\d+)$/);

  if (request.method === "GET" && path === "/api/committee-history") {
    const sql = `SELECT id,title,body,event_date,notes,commentary,related_character_ids,related_record_ids,access_level,revision,status,author_id,created_at,updated_at FROM committee_history WHERE deleted_at IS NULL AND access_level <= ? ${manager ? "" : "AND status='published'"}
      ORDER BY event_date DESC, id DESC`;
    const page = await collectionRows(env.DB, request, sql, [level]);
    if (page.response) return page.response;
    const { results } = page;
    await filterRecordIdLists(
      env.DB,
      results,
      "related_record_ids",
      level,
      manager,
    );
    return page.respond();
  }

  if (request.method === "GET" && idMatch) {
    const row = await env.DB.prepare(
      `SELECT id,title,body,event_date,notes,commentary,related_character_ids,related_record_ids,access_level,revision,status,author_id,created_at,updated_at FROM committee_history WHERE id=? AND deleted_at IS NULL AND access_level <= ?
      ${manager ? "" : "AND status='published'"}`,
    )
      .bind(Number(idMatch[1]), level)
      .first();
    if (!row) return errorResponse("内容不存在", 404);
    const related = await readableRecordIds(
      env.DB,
      safeJson(row.related_record_ids),
      level,
      manager,
    );
    row.related_record_ids = related.value || [];
    return jsonResponse(row);
  }

  if (request.method === "POST" && path === "/api/committee-history") {
    if (auth.error) return errorResponse(auth.error, auth.status);
    const roleError = requireRole(auth.user, MANAGE_ROLE);
    if (roleError) return errorResponse(roleError.error, roleError.status);
    const body = await parseBody(request);
    if (
      !body ||
      typeof body.title !== "string" ||
      !body.title.trim() ||
      body.title.length > 200
    )
      return errorResponse("标题无效", 400);
    const access = checkedLevel(body.accessLevel, 0);
    if (access.error) return errorResponse(access.error, 400);
    const related = await readableRecordIds(
      env.DB,
      body.relatedRecordIds,
      level,
      true,
      true,
    );
    const characters = parseIdList(body.relatedCharacterIds);
    if (related.error || characters.error)
      return errorResponse(related.error || characters.error, 400);
    const status = body.status || "draft";
    if (status !== "draft")
      return errorResponse("委员会史须先创建草稿，经独立审定后发布", 409);
    const result = await env.DB.prepare(
      `INSERT INTO committee_history
      (title, body, event_date, notes, commentary, related_character_ids, related_record_ids, access_level, status, author_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        body.title.trim(),
        body.body || "",
        body.eventDate || "",
        body.notes || "",
        body.commentary || "",
        JSON.stringify(characters.value || []),
        JSON.stringify(related.value || []),
        access.value,
        status,
        auth.user.id,
      )
      .run();
    await createAuditLog(
      env.DB,
      auth.user.id,
      "create_committee_history",
      "committee_history",
      result.meta.last_row_id,
      "创建委员会史",
    );
    return jsonResponse(
      {
        id: result.meta.last_row_id,
        revision: 1,
        status,
        accessLevel: access.value,
      },
      201,
    );
  }

  if (request.method === "PUT" && idMatch) {
    if (auth.error) return errorResponse(auth.error, auth.status);
    const roleError = requireRole(auth.user, MANAGE_ROLE);
    if (roleError) return errorResponse(roleError.error, roleError.status);
    const id = Number(idMatch[1]);
    const old = await env.DB.prepare(
      "SELECT * FROM committee_history WHERE id=?",
    )
      .bind(id)
      .first();
    if (!old || old.deleted_at !== null)
      return errorResponse("内容不存在", 404);
    if (requireAccessLevel(auth.user, Number(old.access_level || 0)))
      return errorResponse("内容当前不可访问", 404);
    const body = await parseBody(request);
    if (!body) return errorResponse("请求体无效", 400);
    const access = checkedLevel(body.accessLevel, old.access_level);
    if (access.error) return errorResponse(access.error, 400);
    const visibilityError = levelChangeError(
      auth.user,
      old.access_level,
      access.value,
    );
    if (visibilityError) return visibilityError;
    const visibilityGuard = levelChangeGuard(
      auth.user,
      old.access_level,
      access.value,
    );
    const related = await mergeRecordIds(
      env.DB,
      body.relatedRecordIds,
      old.related_record_ids,
      level,
      true,
    );
    const characters = parseIdList(
      body.relatedCharacterIds === undefined
        ? safeJson(old.related_character_ids)
        : body.relatedCharacterIds,
    );
    if (related.error || characters.error)
      return errorResponse(related.error || characters.error, 400);
    const status = body.status === undefined ? old.status : body.status;
    if (!["draft", "published", "withdrawn"].includes(status))
      return errorResponse("发布状态无效", 400);
    const expected = expectedRevision(request);
    if (expected.response) return expected.response;
    if (expected.value !== Number(old.revision))
      return revisionConflict(old.revision);
    const publish = old.status !== "published" && status === "published";
    const revise =
      !publish &&
      ["published", "withdrawn"].includes(old.status) &&
      (Number(access.value) < Number(old.access_level || 0) ||
        status !== old.status ||
        (body.title !== undefined && body.title !== old.title) ||
        (body.body !== undefined && body.body !== old.body) ||
        (body.eventDate !== undefined && body.eventDate !== old.event_date) ||
        (body.notes !== undefined && body.notes !== old.notes) ||
        (body.commentary !== undefined && body.commentary !== old.commentary) ||
        (body.relatedCharacterIds !== undefined &&
          JSON.stringify(characters.value || []) !==
            old.related_character_ids) ||
        (body.relatedRecordIds !== undefined &&
          JSON.stringify(related.value || []) !== old.related_record_ids));
    const governance =
      publish || revise
        ? await governanceMutation(
            request,
            env,
            auth,
            "committee-history",
            old,
            publish ? "publish" : "revise",
            body,
          )
        : null;
    if (governance?.response) return governance.response;
    const update = env.DB.prepare(
      `UPDATE committee_history SET title=?, body=?, event_date=?, notes=?, commentary=?,
      related_character_ids=?, related_record_ids=?, access_level=?, status=?, revision=revision+1,
      updated_at=datetime('now') WHERE id=? AND revision=? AND deleted_at IS NULL${governance ? " AND " + governance.sql : ""}${visibilityGuard.sql}`,
    ).bind(
      body.title ?? old.title,
      body.body ?? old.body,
      body.eventDate ?? old.event_date,
      body.notes ?? old.notes,
      body.commentary ?? old.commentary,
      JSON.stringify(characters.value || []),
      JSON.stringify(related.value || []),
      access.value,
      status,
      id,
      expected.value,
      ...(governance?.args || []),
      ...visibilityGuard.args,
    );
    const statements = governance
      ? [
          governance.statement,
          update,
          env.DB.prepare(
            "INSERT INTO audit_logs(user_id,action,target_type,target_id,details) SELECT ?,?,'committee_history',?,? WHERE changes()=1",
          ).bind(
            auth.user.id,
            publish ? "publish_committee_history" : "update_committee_history",
            id,
            "依治理事项 " + governance.id + " 执行",
          ),
        ]
      : [update];
    statements.push(
      env.DB.prepare(
        "UPDATE editorial_governance SET status='stale',changes_json=NULL,reason='原目标修订已经变化',decision_reference=NULL,revision=revision+1 WHERE changes()=1 AND target_type='committee_history' AND target_id=? AND status IN ('pending','approved')",
      ).bind(id),
    );
    const out = await env.DB.batch(statements);
    const result = out[governance ? 1 : 0];
    if (Number(result.meta?.changes || 0) !== 1) {
      const current = await env.DB.prepare(
        "SELECT revision FROM committee_history WHERE id=?",
      )
        .bind(id)
        .first();
      return revisionConflict(current?.revision);
    }
    if (!governance)
      await createAuditLog(
        env.DB,
        auth.user.id,
        access.value !== old.access_level
          ? "change_access_level"
          : "update_committee_history",
        "committee_history",
        id,
        access.value !== old.access_level
          ? `访问等级 ${old.access_level} → ${access.value}`
          : "更新委员会史",
      );
    return jsonResponse({
      id,
      revision: expected.value + 1,
      status,
      accessLevel: access.value,
      ...(governance ? { governance_id: governance.id } : {}),
    });
  }
  return errorResponse("路由不存在", 404);
}

// Internal reader representation; the ordinary versions endpoint is unchanged.
export async function readPublishedRecordReader(
  request,
  env,
  recordId,
  titleOnly = false,
) {
  const url = new URL(request.url);
  url.pathname = `/api/records/${recordId}/versions`;
  url.search = "";
  return recordRelatedRoute(
    new Request(url, request),
    env,
    url.pathname,
    true,
    titleOnly,
  );
}

async function recordRelatedRoute(
  request,
  env,
  path,
  reader = false,
  titleOnly = false,
) {
  const auth = await withAuth(request, env);
  const user = auth.error ? { access_level: 0, role: "user" } : auth.user;
  const versionMatch = path.match(/^\/api\/records\/(\d+)\/versions$/);
  const defaultVersionMatch = path.match(
    /^\/api\/records\/(\d+)\/default-version$/,
  );
  const relationMatch = path.match(/^\/api\/records\/(\d+)\/relations$/);
  const versionIdMatch = path.match(/^\/api\/record-versions\/(\d+)$/);
  const relationIdMatch = path.match(/^\/api\/relations\/(\d+)$/);

  if (versionMatch) {
    const recordId = Number(versionMatch[1]);
    const parent = await readRecord(env.DB, recordId, user, request);
    if (!parent) return errorResponse("史事不存在", 404);
    if (request.method === "GET") {
      const reviewer = !requireRole(user, "Reviewer");
      const owner = !auth.error && parent.author_id === user.id;
      if (parent.status !== "approved" && !reviewer && !owner)
        return errorResponse("史事不存在", 404);
      if (reader && titleOnly) {
        // The same two fresh read gates and final published-version visibility
        // predicate as the reader, without retrieving full versions or text.
        const level = getRecordAccessLevel(user, request);
        const row = await env.DB.prepare(
          `SELECT r.id, r.title AS reader_title, r.status, r.access_level
          FROM records r WHERE r.id=? AND r.status='approved' AND r.access_level<=?
          AND EXISTS (SELECT 1 FROM record_versions v WHERE v.record_id=r.id
            AND v.status='published' AND v.access_level>=r.access_level AND v.access_level<=?)`,
        )
          .bind(recordId, level, level)
          .first();
        if (!row) return errorResponse("史事暂不可访问", 404);
        return jsonResponse({
          kind: "reader-title",
          id: row.id,
          title: row.reader_title,
          status: row.status,
          access_level: row.access_level,
        });
      }
      const sql = `SELECT v.id, v.record_id, v.name, v.body, v.notes, v.commentary, v.sort_order,
        v.access_level, v.revision, v.status, v.is_original,
        CASE WHEN v.id=d.version_id THEN 1 ELSE 0 END AS is_default,
        ${reviewer || owner ? "d.revision" : "NULL"} AS default_revision
        ${reader ? ", r.id AS reader_id, r.title AS reader_title, r.date AS reader_date, r.grade AS reader_grade, r.type AS reader_type, r.status AS reader_status, r.access_level AS reader_level, r.related_character_ids AS reader_characters" : ""}
        FROM record_versions v JOIN records r ON r.id=v.record_id
        LEFT JOIN record_default_versions d ON d.record_id=v.record_id
        WHERE v.record_id=? AND r.access_level<=? AND v.access_level>=r.access_level AND v.access_level<=?
        AND (?=1 OR r.author_id=? OR (r.status='approved' AND v.status='published'))
        ${reader ? "AND r.status='approved' AND v.status='published'" : ""} ORDER BY v.sort_order, v.id`;
      const page = await collectionRows(env.DB, request, sql, [
        recordId,
        getRecordAccessLevel(user, request),
        getRecordAccessLevel(user, request),
        reviewer ? 1 : 0,
        auth.error ? null : user.id,
      ]);
      if (!reader) return page.response ?? page.respond();
      if (page.response) return page.response;
      const first = page.results[0];
      if (!first) return errorResponse("史事暂不可访问", 404);
      // All public-reader fields come from the same final SQL snapshot.
      // Do not expose editorial metadata, revision keys or unpublished text.
      return jsonResponse({
        record: {
          id: first.reader_id,
          title: first.reader_title,
          date: first.reader_date,
          grade: first.reader_grade,
          type: first.reader_type,
          status: first.reader_status,
          access_level: first.reader_level,
          related_character_ids: first.reader_characters,
        },
        versions: page.results.map((version) => ({
          id: version.id,
          name: version.name,
          record_id: version.record_id,
          status: version.status,
          access_level: version.access_level,
          is_default: version.is_default,
          body: version.body,
          notes: version.notes,
          commentary: version.commentary,
        })),
      });
    }
    if (request.method === "POST") {
      if (auth.error) return errorResponse(auth.error, auth.status);
      const roleError = requireRole(auth.user, MANAGE_ROLE);
      if (roleError) return errorResponse(roleError.error, roleError.status);
      const body = await parseBody(request);
      if (
        !body ||
        typeof body.name !== "string" ||
        !body.name.trim() ||
        body.name.length > 100
      )
        return errorResponse("版本名称无效", 400);
      const access = checkedLevel(
        body.accessLevel,
        parent.access_level || 0,
        6,
      );
      if (access.error || access.value < (parent.access_level || 0))
        return errorResponse("子版本不得比母史事更公开", 400);
      if (requireRecordAccessLevel(auth.user, access.value, request))
        return errorResponse("无权设置访问等级", 403);
      const status = body.status || "draft";
      if (status !== "draft")
        return errorResponse("新阅读版本须先保存草稿，再经独立审定发布", 409);
      const result = await env.DB.prepare(
        `INSERT INTO record_versions
        (record_id, name, body, notes, commentary, sort_order, access_level, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind(
          recordId,
          body.name.trim(),
          body.body || "",
          body.notes || "",
          body.commentary || "",
          Number.isInteger(body.sortOrder) ? body.sortOrder : 0,
          access.value,
          status,
        )
        .run();
      await createAuditLog(
        env.DB,
        auth.user.id,
        "create_record_version",
        "record_version",
        result.meta.last_row_id,
        `为史事 ${recordId} 创建阅读版本`,
      );
      return jsonResponse(
        { id: result.meta.last_row_id, revision: 1, status },
        201,
      );
    }
  }

  if (defaultVersionMatch && request.method === "PUT") {
    if (auth.error) return errorResponse(auth.error, auth.status);
    const roleError = requireRole(auth.user, MANAGE_ROLE);
    if (roleError) return errorResponse(roleError.error, roleError.status);
    const recordId = Number(defaultVersionMatch[1]);
    const parent = await readRecord(env.DB, recordId, auth.user, request);
    if (!parent) return errorResponse("史事不存在或不可访问", 404);
    const body = await parseBody(request);
    if (
      !body ||
      !Number.isSafeInteger(body.versionId) ||
      body.versionId < 1 ||
      !Number.isSafeInteger(body.versionRevision) ||
      body.versionRevision < 1
    )
      return errorResponse("默认版本信息无效", 400);
    const expected = expectedRevision(request);
    if (expected.response) return expected.response;
    const current = await env.DB.prepare(
      "SELECT version_id, revision FROM record_default_versions WHERE record_id=?",
    )
      .bind(recordId)
      .first();
    if (!current) return errorResponse("该史事尚无可设为默认的原文版本", 409);
    if (expected.value !== Number(current.revision))
      return revisionConflict(current.revision);
    const target = await env.DB.prepare(
      `SELECT v.id, v.revision FROM record_versions v JOIN records r ON r.id=v.record_id
      WHERE v.id=? AND v.record_id=? AND v.access_level>=r.access_level AND v.access_level<=?
        AND r.access_level<=? AND v.status='published'`,
    )
      .bind(
        body.versionId,
        recordId,
        getRecordAccessLevel(auth.user, request),
        getRecordAccessLevel(auth.user, request),
      )
      .first();
    if (!target) return errorResponse("阅读版本不存在或当前不可设为默认", 404);
    if (body.versionRevision !== Number(target.revision))
      return revisionConflict(target.revision);
    if (Number(current.version_id) === Number(target.id)) {
      return jsonResponse({
        recordId,
        versionId: target.id,
        revision: Number(current.revision),
      });
    }
    const result = await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO audit_logs (user_id, action, target_type, target_id, details)
        SELECT ?, 'set_default_record_version', 'record', ?, '设置默认阅读版本'
        WHERE EXISTS (SELECT 1 FROM record_default_versions d WHERE d.record_id=? AND d.revision=?
          AND d.version_id<>?)
          AND EXISTS (SELECT 1 FROM record_versions v JOIN records r ON r.id=v.record_id
            WHERE v.id=? AND v.record_id=? AND v.revision=? AND v.access_level>=r.access_level
              AND v.access_level<=? AND r.access_level<=? AND v.status='published')`,
      ).bind(
        auth.user.id,
        recordId,
        recordId,
        expected.value,
        body.versionId,
        body.versionId,
        recordId,
        body.versionRevision,
        getRecordAccessLevel(auth.user, request),
        getRecordAccessLevel(auth.user, request),
      ),
      env.DB.prepare(
        `UPDATE record_default_versions SET version_id=?, revision=revision+1, updated_at=datetime('now')
        WHERE record_id=? AND revision=? AND version_id<>?
          AND EXISTS (SELECT 1 FROM record_versions v JOIN records r ON r.id=v.record_id
            WHERE v.id=? AND v.record_id=? AND v.revision=? AND v.access_level>=r.access_level
              AND v.access_level<=? AND r.access_level<=? AND v.status='published')`,
      ).bind(
        body.versionId,
        recordId,
        expected.value,
        body.versionId,
        body.versionId,
        recordId,
        body.versionRevision,
        getRecordAccessLevel(auth.user, request),
        getRecordAccessLevel(auth.user, request),
      ),
    ]);
    if (Number(result[1]?.meta?.changes || 0) !== 1) {
      const latest = await env.DB.prepare(
        "SELECT revision FROM record_default_versions WHERE record_id=?",
      )
        .bind(recordId)
        .first();
      return revisionConflict(latest?.revision);
    }
    return jsonResponse({
      recordId,
      versionId: target.id,
      revision: expected.value + 1,
    });
  }

  if (relationMatch) {
    const sourceId = Number(relationMatch[1]);
    const source = await readRecord(env.DB, sourceId, user, request);
    if (!source) return errorResponse("史事不存在", 404);
    if (request.method === "GET") {
      const statusFilter = hasManageRole(user)
        ? ""
        : "AND source.status='approved' AND target.status='approved'";
      const page = await collectionRows(
        env.DB,
        request,
        `SELECT rel.id, rel.revision, rel.relation_type, rel.description,
        CASE WHEN rel.source_record_id=? THEN target.id ELSE source.id END AS target_record_id,
        CASE WHEN rel.source_record_id=? THEN target.title ELSE source.title END AS title,
        CASE WHEN rel.source_record_id=? THEN target.date ELSE source.date END AS date,
        CASE WHEN rel.source_record_id=? THEN target.type ELSE source.type END AS type,
        CASE WHEN rel.source_record_id=? THEN target.access_level ELSE source.access_level END AS access_level
        FROM record_relations rel
        JOIN records source ON source.id=rel.source_record_id
        JOIN records target ON target.id=rel.target_record_id
        WHERE (rel.source_record_id=? OR rel.target_record_id=?)
          AND source.access_level<=? AND target.access_level<=? ${statusFilter}
        ORDER BY date, rel.id`,
        [
          sourceId,
          sourceId,
          sourceId,
          sourceId,
          sourceId,
          sourceId,
          sourceId,
          getRecordAccessLevel(user, request),
          getRecordAccessLevel(user, request),
        ],
      );
      return page.response ?? page.respond();
    }
    if (request.method === "POST") {
      if (auth.error) return errorResponse(auth.error, auth.status);
      const roleError = requireRole(auth.user, MANAGE_ROLE);
      if (roleError) return errorResponse(roleError.error, roleError.status);
      const body = await parseBody(request);
      if (
        !body ||
        !Number.isSafeInteger(body.targetRecordId) ||
        typeof body.relationType !== "string" ||
        (body.description !== undefined &&
          (typeof body.description !== "string" ||
            body.description.length > 1000)) ||
        !body.relationType.trim() ||
        body.relationType.length > 80 ||
        body.targetRecordId === sourceId
      )
        return errorResponse("关联信息无效", 400);
      const target = await readRecord(
        env.DB,
        body.targetRecordId,
        auth.user,
        request,
      );
      if (!target) return errorResponse("目标史事不存在或不可访问", 404);
      const result = await env.DB.prepare(
        `INSERT OR IGNORE INTO record_relations
        (source_record_id, target_record_id, relation_type, description, created_by) VALUES (?, ?, ?, ?, ?)`,
      )
        .bind(
          sourceId,
          body.targetRecordId,
          body.relationType.trim(),
          (body.description ?? "").trim(),
          auth.user.id,
        )
        .run();
      if (Number(result.meta?.changes || 0) > 0) {
        await createAuditLog(
          env.DB,
          auth.user.id,
          "link_records",
          "record_relation",
          result.meta?.last_row_id || null,
          "建立史事关联",
        );
      }
      const relation = await env.DB.prepare(
        `SELECT id, revision FROM record_relations
        WHERE source_record_id=? AND target_record_id=? AND relation_type=?`,
      )
        .bind(sourceId, body.targetRecordId, body.relationType.trim())
        .first();
      if (!relation) return errorResponse("关联保存后无法读取", 500);
      return jsonResponse(
        {
          id: relation.id,
          revision: Number(relation.revision),
          sourceRecordId: sourceId,
          targetRecordId: body.targetRecordId,
          relationType: body.relationType.trim(),
          created: Number(result.meta?.changes || 0) > 0,
        },
        201,
      );
    }
  }

  if (versionIdMatch && request.method === "GET") {
    const reviewer = !requireRole(user, "Reviewer");
    const row = await env.DB.prepare(
      `SELECT v.*, r.author_id AS parent_author_id,
      CASE WHEN v.id=d.version_id THEN 1 ELSE 0 END AS is_default,
      d.revision AS default_revision
      FROM record_versions v JOIN records r ON r.id=v.record_id
      LEFT JOIN record_default_versions d ON d.record_id=v.record_id
      WHERE v.id=? AND r.access_level<=? AND v.access_level>=r.access_level AND v.access_level<=?
      AND (?=1 OR r.author_id=? OR (r.status='approved' AND v.status='published'))`,
    )
      .bind(
        Number(versionIdMatch[1]),
        getRecordAccessLevel(user, request),
        getRecordAccessLevel(user, request),
        reviewer ? 1 : 0,
        auth.error ? null : user.id,
      )
      .first();
    if (!row) return errorResponse("阅读版本不存在或当前不可访问", 404);
    const { parent_author_id: authorId, ...version } = row;
    if (reviewer || (!auth.error && authorId === user.id))
      return jsonResponse(version);
    const readerFields = [
      "id",
      "record_id",
      "name",
      "body",
      "notes",
      "commentary",
      "sort_order",
      "access_level",
      "revision",
      "status",
      "is_original",
      "is_default",
    ];
    return jsonResponse({
      ...Object.fromEntries(
        readerFields.map((field) => [field, version[field]]),
      ),
      default_revision: null,
    });
  }

  if (versionIdMatch && ["PUT", "DELETE"].includes(request.method)) {
    if (auth.error) return errorResponse(auth.error, auth.status);
    const roleError = requireRole(auth.user, MANAGE_ROLE);
    if (roleError) return errorResponse(roleError.error, roleError.status);
    const id = Number(versionIdMatch[1]);
    const version = await env.DB.prepare(
      "SELECT * FROM record_versions WHERE id=?",
    )
      .bind(id)
      .first();
    if (!version) return errorResponse("阅读版本不存在", 404);
    if (
      requireRecordAccessLevel(
        auth.user,
        Number(version.access_level || 0),
        request,
      )
    )
      return errorResponse("阅读版本当前不可访问", 404);
    const parent = await readRecord(
      env.DB,
      version.record_id,
      auth.user,
      request,
    );
    if (!parent) return errorResponse("史事不存在", 404);
    if (request.method === "DELETE") {
      if (version.is_original) return errorResponse("原文版本不可删除", 409);
      const expected = expectedRevision(request);
      if (expected.response) return expected.response;
      if (expected.value !== Number(version.revision))
        return revisionConflict(version.revision);
      const original = await env.DB.prepare(
        "SELECT id FROM record_versions WHERE record_id=? AND is_original=1",
      )
        .bind(version.record_id)
        .first();
      if (!original)
        return errorResponse("原文版本缺失，无法安全移除当前版本", 409);
      const governance = ["published", "withdrawn"].includes(version.status)
        ? await governanceMutation(
            request,
            env,
            auth,
            "record-versions",
            version,
            "delete",
            (await parseBody(request)) || {},
          )
        : null;
      if (governance?.response) return governance.response;
      const guard = governance ? " AND " + governance.sql : "",
        args = governance?.args || [];
      const deleted = await env.DB.batch([
        ...(governance ? [governance.statement] : []),
        env.DB.prepare(
          `UPDATE record_default_versions SET version_id=?, revision=revision+1, updated_at=datetime('now')
          WHERE record_id=? AND version_id=? AND EXISTS (SELECT 1 FROM records r WHERE r.id=? AND r.access_level<=?) AND EXISTS(SELECT 1 FROM record_versions v WHERE v.id=? AND v.revision=?)${guard}`,
        ).bind(
          original.id,
          version.record_id,
          id,
          version.record_id,
          getRecordAccessLevel(auth.user, request),
          id,
          expected.value,
          ...args,
        ),
        env.DB.prepare(
          `INSERT INTO audit_logs (user_id, action, target_type, target_id, details)
          SELECT ?, 'delete_record_version', 'record_version', ?, '删除史事阅读版本'
          WHERE EXISTS (SELECT 1 FROM record_versions v WHERE v.id=? AND v.revision=? AND v.access_level<=?)
            AND EXISTS (SELECT 1 FROM records r WHERE r.id=? AND r.access_level<=?)
            AND NOT EXISTS (SELECT 1 FROM record_default_versions WHERE record_id=? AND version_id=?)${guard}`,
        ).bind(
          auth.user.id,
          id,
          id,
          expected.value,
          getRecordAccessLevel(auth.user, request),
          version.record_id,
          getRecordAccessLevel(auth.user, request),
          version.record_id,
          id,
          ...args,
        ),
        env.DB.prepare(
          `DELETE FROM record_versions WHERE id=? AND revision=? AND access_level<=?
          AND EXISTS (SELECT 1 FROM records r WHERE r.id=? AND r.access_level<=?)
          AND NOT EXISTS (SELECT 1 FROM record_default_versions WHERE record_id=? AND version_id=?)${guard}`,
        ).bind(
          id,
          expected.value,
          getRecordAccessLevel(auth.user, request),
          version.record_id,
          getRecordAccessLevel(auth.user, request),
          version.record_id,
          id,
          ...args,
        ),
        ...(governance
          ? [
              env.DB.prepare(
                "UPDATE editorial_governance SET changes_json=NULL,decision_reference=NULL,reason='原阅读版本依法删除',status=CASE WHEN status IN ('pending','approved','follow_up_pending') THEN 'stale' ELSE status END WHERE target_type='record_version' AND target_id=? AND NOT EXISTS(SELECT 1 FROM record_versions WHERE id=?)",
              ).bind(id, id),
            ]
          : []),
      ]);
      if (Number(deleted[governance ? 3 : 2]?.meta?.changes || 0) !== 1)
        return databaseRevisionConflict(env.DB, "record_versions", id);
      return jsonResponse({
        id,
        deleted: true,
        restoredDefaultVersionId: original.id,
      });
    }
    if (version.is_original)
      return errorResponse(
        "原文版本须通过史事 API 修改，以保持主记录与原文版本一致",
        409,
      );
    const body = await parseBody(request);
    if (!body) return errorResponse("请求体无效", 400);
    const access = checkedLevel(body.accessLevel, version.access_level, 6);
    if (access.error || access.value < Number(parent.access_level || 0))
      return errorResponse("子版本不得比母史事更公开", 400);
    if (requireRecordAccessLevel(auth.user, access.value, request))
      return errorResponse("无权设置访问等级", 403);
    const visibilityError = levelChangeError(
      auth.user,
      version.access_level,
      access.value,
      request,
      true,
    );
    if (visibilityError) return visibilityError;
    const visibilityGuard = levelChangeGuard(
      auth.user,
      version.access_level,
      access.value,
      request,
      true,
    );
    const status = body.status === undefined ? version.status : body.status;
    if (!["draft", "published", "withdrawn"].includes(status))
      return errorResponse("发布状态无效", 400);
    const expected = expectedRevision(request);
    if (expected.response) return expected.response;
    if (expected.value !== Number(version.revision))
      return revisionConflict(version.revision);
    const publish = version.status !== "published" && status === "published";
    const revise =
      !publish &&
      ["published", "withdrawn"].includes(version.status) &&
      (Number(access.value) < Number(version.access_level || 0) ||
        status !== version.status ||
        (body.name !== undefined && body.name !== version.name) ||
        (body.body !== undefined && body.body !== version.body) ||
        (body.notes !== undefined && body.notes !== version.notes) ||
        (body.commentary !== undefined &&
          body.commentary !== version.commentary) ||
        (Number.isInteger(body.sortOrder) &&
          body.sortOrder !== version.sort_order));
    const governance =
      publish || revise
        ? await governanceMutation(
            request,
            env,
            auth,
            "record-versions",
            version,
            publish ? "publish" : "revise",
            body,
          )
        : null;
    if (governance?.response) return governance.response;
    const update = env.DB.prepare(
      `UPDATE record_versions SET name=?, body=?, notes=?, commentary=?, sort_order=?,
      access_level=?, status=?, revision=revision+1, updated_at=datetime('now') WHERE id=? AND revision=?${governance ? " AND " + governance.sql : ""}${visibilityGuard.sql}`,
    ).bind(
      body.name ?? version.name,
      body.body ?? version.body,
      body.notes ?? version.notes,
      body.commentary ?? version.commentary,
      Number.isInteger(body.sortOrder) ? body.sortOrder : version.sort_order,
      access.value,
      status,
      id,
      expected.value,
      ...(governance?.args || []),
      ...visibilityGuard.args,
    );
    const updates = governance
      ? [
          governance.statement,
          update,
          env.DB.prepare(
            "INSERT INTO audit_logs(user_id,action,target_type,target_id,details) SELECT ?,?,'record_version',?,? WHERE changes()=1",
          ).bind(
            auth.user.id,
            publish ? "publish_record_version" : "update_record_version",
            id,
            "依治理事项 " + governance.id + " 执行",
          ),
        ]
      : [update];
    updates.push(
      env.DB.prepare(
        "UPDATE editorial_governance SET status='stale',changes_json=NULL,reason='原目标修订已经变化',decision_reference=NULL,revision=revision+1 WHERE changes()=1 AND target_type='record_version' AND target_id=? AND status IN ('pending','approved')",
      ).bind(id),
    );
    const result = await env.DB.batch(updates);
    const updated = result[governance ? 1 : 0];
    if (Number(updated.meta?.changes || 0) !== 1)
      return databaseRevisionConflict(env.DB, "record_versions", id);
    if (!governance)
      await createAuditLog(
        env.DB,
        auth.user.id,
        "update_record_version",
        "record_version",
        id,
        `更新史事 ${version.record_id} 的阅读版本`,
      );
    if (access.value !== Number(version.access_level || 0)) {
      await createAuditLog(
        env.DB,
        auth.user.id,
        "change_access_level",
        "record_version",
        id,
        `访问等级 ${version.access_level} → ${access.value}`,
      );
    }
    return jsonResponse({
      id,
      revision: expected.value + 1,
      status,
      ...(governance ? { governance_id: governance.id } : {}),
    });
  }

  if (relationIdMatch && request.method === "PUT") {
    if (auth.error) return errorResponse(auth.error, auth.status);
    const roleError = requireRole(auth.user, MANAGE_ROLE);
    if (roleError) return errorResponse(roleError.error, roleError.status);
    const id = Number(relationIdMatch[1]);
    const relation = await env.DB.prepare(
      "SELECT * FROM record_relations WHERE id=?",
    )
      .bind(id)
      .first();
    if (
      !relation ||
      !(await readRecord(
        env.DB,
        relation.source_record_id,
        auth.user,
        request,
      )) ||
      !(await readRecord(env.DB, relation.target_record_id, auth.user, request))
    )
      return errorResponse("关联不存在", 404);
    const expected = expectedRevision(request);
    if (expected.response) return expected.response;
    if (expected.value !== Number(relation.revision))
      return revisionConflict(relation.revision);
    const body = await parseBody(request);
    if (
      !body ||
      typeof body.relationType !== "string" ||
      !body.relationType.trim() ||
      body.relationType.length > 80 ||
      typeof body.description !== "string" ||
      body.description.length > 1000
    )
      return errorResponse("关联信息无效", 400);
    const duplicate = await env.DB.prepare(
      `SELECT id FROM record_relations WHERE source_record_id=? AND target_record_id=? AND relation_type=? AND id<>?`,
    )
      .bind(
        relation.source_record_id,
        relation.target_record_id,
        body.relationType.trim(),
        id,
      )
      .first();
    if (duplicate) return errorResponse("该类型的关联已存在", 409);
    const result = await env.DB.prepare(
      `UPDATE record_relations SET relation_type=?, description=?, revision=revision+1 WHERE id=? AND revision=?`,
    )
      .bind(
        body.relationType.trim(),
        body.description.trim(),
        id,
        expected.value,
      )
      .run();
    if (Number(result.meta?.changes || 0) !== 1)
      return databaseRevisionConflict(env.DB, "record_relations", id);
    await createAuditLog(
      env.DB,
      auth.user.id,
      "update_record_relation",
      "record_relation",
      id,
      "更新史事关联",
    );
    return jsonResponse({ id, revision: expected.value + 1 });
  }

  if (relationIdMatch && request.method === "DELETE") {
    if (auth.error) return errorResponse(auth.error, auth.status);
    const roleError = requireRole(auth.user, MANAGE_ROLE);
    if (roleError) return errorResponse(roleError.error, roleError.status);
    const id = Number(relationIdMatch[1]);
    const relation = await env.DB.prepare(
      "SELECT source_record_id, target_record_id FROM record_relations WHERE id=?",
    )
      .bind(id)
      .first();
    if (!relation) return errorResponse("关联不存在", 404);
    if (
      !(await readRecord(
        env.DB,
        relation.source_record_id,
        auth.user,
        request,
      )) ||
      !(await readRecord(env.DB, relation.target_record_id, auth.user, request))
    ) {
      return errorResponse("关联不存在", 404);
    }
    const expected = expectedRevision(request);
    if (expected.response) return expected.response;
    const current = await env.DB.prepare(
      "SELECT revision FROM record_relations WHERE id=?",
    )
      .bind(id)
      .first();
    if (!current || expected.value !== Number(current.revision))
      return revisionConflict(current?.revision);
    const deleted = await env.DB.prepare(
      "DELETE FROM record_relations WHERE id=? AND revision=?",
    )
      .bind(id, expected.value)
      .run();
    if (Number(deleted.meta?.changes || 0) !== 1)
      return databaseRevisionConflict(env.DB, "record_relations", id);
    await createAuditLog(
      env.DB,
      auth.user.id,
      "unlink_records",
      "record_relation",
      id,
      "解除史事关联",
    );
    return jsonResponse({
      id,
      deleted: true,
      revision: Number(current.revision),
    });
  }

  return null;
}

async function biographiesRoute(request, env, path) {
  const auth = await withAuth(request, env);
  const user = auth.error ? { access_level: 0, role: "user" } : auth.user;
  const manager = hasManageRole(user);
  const level = levelOf(user);
  const me = path === "/api/biographies/me";
  const idMatch = path.match(/^\/api\/biographies\/(\d+)$/);
  const revisionMatch = path.match(/^\/api\/biographies\/(\d+)\/revisions$/);
  if (request.method === "GET" && revisionMatch) {
    if (auth.error) return errorResponse(auth.error, auth.status);
    const id = Number(revisionMatch[1]);
    const biography = await env.DB.prepare(
      "SELECT owner_user_id, access_level FROM biographies WHERE id=? AND deleted_at IS NULL",
    )
      .bind(id)
      .first();
    if (
      !biography ||
      (biography.owner_user_id !== user.id && !manager) ||
      requireAccessLevel(user, Number(biography.access_level || 0))
    ) {
      return errorResponse("列传不存在", 404);
    }
    const page = await collectionRows(
      env.DB,
      request,
      `SELECT br.id, br.editor_user_id, br.editor_kind, br.snapshot,
      br.created_at, u.username AS editor_name FROM biography_revisions br
      LEFT JOIN users u ON u.id=br.editor_user_id WHERE br.biography_id=?
      AND CASE WHEN json_valid(br.snapshot) THEN
        json_type(br.snapshot, '$')='object' AND
        (SELECT COUNT(*) FROM json_each(br.snapshot) WHERE key='accessLevel')=1 AND
        json_type(br.snapshot, '$.accessLevel') IN ('integer','real') AND
        json_extract(br.snapshot, '$.accessLevel')=CAST(json_extract(br.snapshot, '$.accessLevel') AS INTEGER) AND
        json_extract(br.snapshot, '$.accessLevel') BETWEEN 0 AND ?
        ELSE 0 END ORDER BY br.id DESC`,
      [id, level],
      100,
    );
    if (page.response) return page.response;
    const { results } = page;
    const visibleRevisions = [];
    for (const revision of results) {
      const snapshot = safeJson(revision.snapshot);
      if (
        snapshot &&
        !Array.isArray(snapshot) &&
        typeof snapshot === "object" &&
        Number.isInteger(snapshot.accessLevel) &&
        snapshot.accessLevel >= 0 &&
        snapshot.accessLevel <= level
      ) {
        const related = await readableRecordIds(
          env.DB,
          snapshot.relatedRecordIds || [],
          level,
          manager,
        );
        snapshot.relatedRecordIds = related.value || [];
        delete snapshot.relatedRecordIdsRaw;
        revision.snapshot = JSON.stringify(snapshot);
        visibleRevisions.push(revision);
      }
    }
    results.splice(0, results.length, ...visibleRevisions);
    return page.respond();
  }
  if (request.method === "GET" && path === "/api/biographies") {
    // The website continues to present its roster-backed name. MCP callers
    // never receive the roster-derived legal name, even with an expired
    // plugin credential falling back to the anonymous public list.
    const privateRosterName = request.headers
      .get("Authorization")
      ?.startsWith("Bearer hpc_");
    const personNameField = privateRosterName
      ? ""
      : "CASE WHEN b.character_id IS NULL OR (verified.character_id=b.character_id AND c.name=r.legal_name) THEN r.legal_name ELSE NULL END AS person_name,";
    const page = await collectionRows(
      env.DB,
      request,
      `SELECT b.id,
      CASE WHEN verified.character_id=b.character_id AND c.name=r.legal_name THEN b.character_id ELSE NULL END AS character_id,
      ${personNameField}
      ${manager ? "CASE WHEN b.character_id IS NOT NULL AND (r.exam_no IS NULL OR verified.character_id IS NOT b.character_id OR c.name IS NOT r.legal_name) THEN 1 ELSE 0 END" : "0"} AS identity_issue,
      b.title, b.body, b.related_record_ids,
      b.access_level, b.revision, b.status, b.created_at, b.updated_at FROM biographies b
      LEFT JOIN users u ON u.id=b.owner_user_id AND u.is_active=1
      LEFT JOIN class_roster r ON r.exam_no=u.roster_exam_no AND r.bound_at IS NOT NULL AND r.revoked_at IS NULL
      LEFT JOIN roster_character_bindings verified ON verified.exam_no=r.exam_no
      LEFT JOIN characters c ON c.id=verified.character_id
      WHERE b.deleted_at IS NULL AND b.access_level <= ? ${manager ? "" : "AND b.status='published'"} ORDER BY ${privateRosterName ? "b.id" : "r.legal_name, b.id"}`,
      [level],
    );
    if (page.response) return page.response;
    const { results } = page;
    await filterRecordIdLists(
      env.DB,
      results,
      "related_record_ids",
      level,
      manager,
    );
    return page.respond();
  }
  if (request.method === "GET" && me) {
    if (auth.error) return errorResponse(auth.error, auth.status);
    const row = await env.DB.prepare(
      `SELECT id, character_id, title, body, related_record_ids, access_level, revision,
      status, created_at, updated_at FROM biographies WHERE owner_user_id=? AND deleted_at IS NULL AND access_level<=?`,
    )
      .bind(user.id, level)
      .first();
    if (!row) return jsonResponse(null);
    const related = await readableRecordIds(
      env.DB,
      safeJson(row.related_record_ids),
      level,
      manager,
    );
    row.related_record_ids = related.value || [];
    return jsonResponse(row);
  }
  if (request.method === "POST" && me) {
    if (auth.error) return errorResponse(auth.error, auth.status);
    if (!user.roster_exam_no || level < 1)
      return errorResponse("仅完成班级身份认证的用户可维护本人列传", 403);
    const body = await parseBody(request);
    if (
      !body ||
      typeof body.body !== "string" ||
      (body.title !== undefined && typeof body.title !== "string")
    )
      return errorResponse("列传正文或标题无效", 400);
    const related = await readableRecordIds(
      env.DB,
      body.relatedRecordIds || [],
      level,
      manager,
      true,
    );
    if (related.error) return errorResponse(related.error, 400);
    const identity = await env.DB.prepare(
      `SELECT verified.character_id FROM class_roster r
      JOIN users u ON u.roster_exam_no=r.exam_no AND u.id=? AND u.is_active=1
      LEFT JOIN roster_character_bindings verified ON verified.exam_no=r.exam_no
      LEFT JOIN characters c ON c.id=verified.character_id AND c.name=r.legal_name
      WHERE r.exam_no=? AND r.bound_at IS NOT NULL AND r.revoked_at IS NULL
        AND (verified.character_id IS NULL OR c.id IS NOT NULL)`,
    )
      .bind(user.id, user.roster_exam_no)
      .first();
    if (!identity) return errorResponse("班级身份或人物归属需要重新核验", 409);
    if (
      body.characterId != null &&
      (!Number.isSafeInteger(body.characterId) ||
        body.characterId < 1 ||
        body.characterId !== identity.character_id)
    ) {
      return errorResponse("无权修改人物归属", 403);
    }
    const characterId = identity.character_id ?? null;
    const title = (body.title || "列传").trim().slice(0, 120);
    try {
      const snapshot = JSON.stringify({
        characterId,
        title,
        body: body.body,
        relatedRecordIds: related.value,
        accessLevel: 0,
        status: "published",
      });
      const results = await env.DB.batch([
        env.DB.prepare(
          `INSERT INTO biographies
          (character_id, owner_user_id, title, body, related_record_ids, access_level, status)
          SELECT ?, ?, ?, ?, ?, 0, 'published' WHERE EXISTS (
            SELECT 1 FROM class_roster r JOIN users u ON u.roster_exam_no=r.exam_no
            LEFT JOIN roster_character_bindings verified ON verified.exam_no=r.exam_no
            LEFT JOIN characters c ON c.id=verified.character_id AND c.name=r.legal_name
            WHERE u.id=? AND u.is_active=1 AND u.access_level>=1 AND r.exam_no=? AND r.bound_at IS NOT NULL AND r.revoked_at IS NULL
              AND verified.character_id IS ? AND (verified.character_id IS NULL OR c.id IS NOT NULL))`,
        ).bind(
          characterId,
          user.id,
          title,
          body.body,
          JSON.stringify(related.value),
          user.id,
          user.roster_exam_no,
          characterId,
        ),
        env.DB.prepare(
          `INSERT INTO biography_revisions (biography_id, editor_user_id, editor_kind, snapshot)
          SELECT last_insert_rowid(), ?, 'owner', ? WHERE changes()=1`,
        ).bind(user.id, snapshot),
      ]);
      const result = results[0];
      if (Number(result.meta?.changes || 0) !== 1)
        return errorResponse("身份归属已改变，请重新读取", 409);
      await createAuditLog(
        env.DB,
        user.id,
        "create_biography",
        "biography",
        result.meta.last_row_id,
        "创建本人列传",
      );
      return jsonResponse(
        { id: result.meta.last_row_id, revision: 1, status: "published" },
        201,
      );
    } catch {
      return errorResponse("列传已存在或无法保存", 409);
    }
  }
  if (request.method === "PUT" && idMatch) {
    if (auth.error) return errorResponse(auth.error, auth.status);
    const id = Number(idMatch[1]);
    const old = await env.DB.prepare("SELECT * FROM biographies WHERE id=?")
      .bind(id)
      .first();
    if (!old || old.deleted_at !== null)
      return errorResponse("列传不存在", 404);
    const owner = old.owner_user_id === user.id;
    if (!owner && !manager) return errorResponse("无权修改此列传", 403);
    if (owner && (!user.roster_exam_no || level < 1))
      return errorResponse("班级身份未激活", 403);
    if (requireAccessLevel(user, Number(old.access_level || 0)))
      return errorResponse("列传当前不可访问", 403);
    const body = await parseBody(request);
    if (
      !body ||
      (body.body !== undefined && typeof body.body !== "string") ||
      (body.title !== undefined && typeof body.title !== "string")
    )
      return errorResponse("请求体无效", 400);
    let characterId = old.character_id;
    if (
      Object.hasOwn(body, "characterId") &&
      body.characterId !== old.character_id
    ) {
      if (
        body.characterId !== null ||
        owner ||
        requireRole(user, "SupervisorGeneral")
      )
        return errorResponse("人物归属须由名册管理员核验", 403);
      const active = await env.DB.prepare(
        `SELECT 1 FROM users u JOIN class_roster r ON r.exam_no=u.roster_exam_no
        WHERE u.id=? AND u.is_active=1 AND r.bound_at IS NOT NULL AND r.revoked_at IS NULL`,
      )
        .bind(old.owner_user_id)
        .first();
      if (active) return errorResponse("请在名册中核验并纠正人物归属", 409);
      characterId = null;
    }
    const related = await mergeRecordIds(
      env.DB,
      body.relatedRecordIds,
      old.related_record_ids,
      level,
      manager,
    );
    if (related.error) return errorResponse(related.error, 400);
    const access = checkedLevel(body.accessLevel, old.access_level);
    if (access.error || (owner && access.value !== old.access_level))
      return errorResponse("仅委员会可调整列传访问等级", 403);
    const visibilityError = levelChangeError(
      user,
      old.access_level,
      access.value,
    );
    if (visibilityError) return visibilityError;
    const visibilityGuard = levelChangeGuard(
      user,
      old.access_level,
      access.value,
    );
    const committeeEdit = manager && !owner;
    const status = committeeEdit ? (body.status ?? old.status) : old.status;
    if (!["published", "hidden", "withdrawn"].includes(status))
      return errorResponse("列传状态无效", 400);
    const expected = expectedRevision(request);
    if (expected.response) return expected.response;
    if (expected.value !== Number(old.revision))
      return revisionConflict(old.revision);
    const next = {
      characterId,
      title: body.title ?? old.title,
      body: body.body ?? old.body,
      relatedRecordIds: related.value || [],
      accessLevel: access.value,
      status,
    };
    const mutationToken = crypto.randomUUID();
    const results = await env.DB.batch([
      env.DB.prepare(
        `UPDATE biographies SET character_id=?, title=?, body=?, related_record_ids=?, access_level=?, status=?,
        revision=revision+1, last_mutation_token=?, updated_at=datetime('now') WHERE id=? AND revision=? AND deleted_at IS NULL
        AND (?=0 OR EXISTS (SELECT 1 FROM users u JOIN class_roster r ON r.exam_no=u.roster_exam_no
          WHERE u.id=biographies.owner_user_id AND u.is_active=1 AND u.access_level>=1
            AND r.bound_at IS NOT NULL AND r.revoked_at IS NULL))
        AND (?=0 OR NOT EXISTS (SELECT 1 FROM users u JOIN class_roster r ON r.exam_no=u.roster_exam_no
          WHERE u.id=biographies.owner_user_id AND u.is_active=1 AND r.bound_at IS NOT NULL AND r.revoked_at IS NULL))${visibilityGuard.sql}`,
      ).bind(
        next.characterId,
        next.title,
        next.body,
        JSON.stringify(next.relatedRecordIds),
        next.accessLevel,
        next.status,
        mutationToken,
        id,
        expected.value,
        owner ? 1 : 0,
        characterId !== old.character_id ? 1 : 0,
        ...visibilityGuard.args,
      ),
      env.DB.prepare(
        `INSERT INTO biography_revisions (biography_id, editor_user_id, editor_kind, snapshot)
        SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM biographies WHERE id=? AND revision=? AND last_mutation_token=?)`,
      ).bind(
        id,
        user.id,
        committeeEdit ? "committee" : "owner",
        JSON.stringify({
          characterId: old.character_id,
          title: old.title,
          body: old.body,
          relatedRecordIds: safeJson(old.related_record_ids),
          accessLevel: old.access_level,
          status: old.status,
        }),
        id,
        expected.value + 1,
        mutationToken,
      ),
    ]);
    if (Number(results[0].meta?.changes || 0) !== 1)
      return databaseRevisionConflict(env.DB, "biographies", id);
    await createAuditLog(
      env.DB,
      user.id,
      committeeEdit ? "committee_edit_biography" : "edit_own_biography",
      "biography",
      id,
      "更新列传",
    );
    if (access.value !== Number(old.access_level || 0)) {
      await createAuditLog(
        env.DB,
        user.id,
        "change_access_level",
        "biography",
        id,
        `访问等级 ${old.access_level} → ${access.value}`,
      );
    }
    return jsonResponse({
      id,
      revision: expected.value + 1,
      status: next.status,
    });
  }
  return errorResponse("路由不存在", 404);
}

async function topicsRoute(request, env, path) {
  const auth = await withAuth(request, env);
  const user = auth.error ? { access_level: 0, role: "user" } : auth.user;
  const manager = hasManageRole(user);
  const level = levelOf(user);
  const idMatch = path.match(/^\/api\/topics\/(\d+)$/);
  if (request.method === "GET" && path === "/api/topics") {
    const page = await collectionRows(
      env.DB,
      request,
      `SELECT id,title,summary,cover_image,access_level,revision,last_mutation_token,status,sort_mode,display_order,created_by,created_at,updated_at FROM topics WHERE deleted_at IS NULL AND access_level<=?
      ${manager ? "" : "AND status='published'"} ORDER BY display_order, id`,
      [level],
    );
    if (page.response) return page.response;
    const { results } = page;
    if (results.length) {
      const { results: records } = await env.DB.prepare(
        `SELECT tr.topic_id, r.id, r.title, r.date, r.grade, r.type, tr.display_order
        FROM topic_records tr JOIN topics t ON t.id=tr.topic_id JOIN records r ON r.id=tr.record_id
        WHERE t.deleted_at IS NULL AND t.access_level<=? ${manager ? "" : "AND t.status='published'"}
          ${pagination(request) ? `AND t.id IN (SELECT value FROM json_each(?))` : ""} AND r.access_level<=? ${manager ? "" : "AND r.status='approved'"}
        ORDER BY tr.topic_id,
          CASE WHEN t.sort_mode='custom' THEN tr.display_order END,
          CASE WHEN t.sort_mode!='custom' THEN r.date END, r.id`,
      )
        .bind(
          level,
          ...(pagination(request)
            ? [JSON.stringify(results.map((t) => t.id))]
            : []),
          level,
        )
        .all();
      const recordsByTopic = new Map();
      for (const record of records) {
        const topicRecords = recordsByTopic.get(record.topic_id) || [];
        topicRecords.push({
          id: record.id,
          title: record.title,
          date: record.date,
          grade: record.grade,
          type: record.type,
          display_order: record.display_order,
        });
        recordsByTopic.set(record.topic_id, topicRecords);
      }
      for (const topic of results)
        topic.records = recordsByTopic.get(topic.id) || [];
    }
    return page.respond();
  }
  if (request.method === "POST" && path === "/api/topics") {
    if (auth.error) return errorResponse(auth.error, auth.status);
    const roleError = requireRole(user, MANAGE_ROLE);
    if (roleError) return errorResponse(roleError.error, roleError.status);
    const body = await parseBody(request);
    if (!body || typeof body.title !== "string" || !body.title.trim())
      return errorResponse("专题标题无效", 400);
    const access = checkedLevel(body.accessLevel, 0);
    if (access.error) return errorResponse(access.error, 400);
    const sortMode = body.sortMode || "chronology";
    if (!["chronology", "custom"].includes(sortMode))
      return errorResponse("专题排序方式无效", 400);
    const ids = await readableRecordIds(
      env.DB,
      body.recordIds || [],
      level,
      true,
      true,
    );
    if (ids.error) return errorResponse(ids.error, 400);
    const status = body.status || "draft";
    if (!["draft", "published", "withdrawn"].includes(status))
      return errorResponse("专题状态无效", 400);
    const statements = [
      env.DB.prepare(
        `INSERT INTO topics (title, summary, cover_image, access_level, status, sort_mode, display_order, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        body.title.trim(),
        body.summary || "",
        body.coverImage || "",
        access.value,
        status,
        sortMode,
        Number.isInteger(body.displayOrder) ? body.displayOrder : 0,
        user.id,
      ),
    ];
    for (const [order, recordId] of (ids.value || []).entries()) {
      statements.push(
        env.DB.prepare(
          `INSERT INTO topic_records (topic_id, record_id, display_order)
        SELECT last_insert_rowid(), ?, ?`,
        ).bind(recordId, order),
      );
    }
    const results = await env.DB.batch(statements);
    const insert = results[0];
    await createAuditLog(
      env.DB,
      user.id,
      "create_topic",
      "topic",
      insert.meta.last_row_id,
      "创建专题史",
    );
    return jsonResponse(
      { id: insert.meta.last_row_id, revision: 1, status },
      201,
    );
  }
  if (request.method === "PUT" && idMatch) {
    if (auth.error) return errorResponse(auth.error, auth.status);
    const roleError = requireRole(user, MANAGE_ROLE);
    if (roleError) return errorResponse(roleError.error, roleError.status);
    const id = Number(idMatch[1]);
    const old = await env.DB.prepare("SELECT * FROM topics WHERE id=?")
      .bind(id)
      .first();
    if (!old || old.deleted_at !== null)
      return errorResponse("专题不存在", 404);
    if (requireAccessLevel(user, Number(old.access_level || 0)))
      return errorResponse("专题当前不可访问", 404);
    const body = await parseBody(request);
    if (!body) return errorResponse("请求体无效", 400);
    const access = checkedLevel(body.accessLevel, old.access_level);
    if (access.error) return errorResponse(access.error, 400);
    const visibilityError = levelChangeError(
      user,
      old.access_level,
      access.value,
    );
    if (visibilityError) return visibilityError;
    const visibilityGuard = levelChangeGuard(
      user,
      old.access_level,
      access.value,
    );
    const status = body.status === undefined ? old.status : body.status;
    if (!["draft", "published", "withdrawn"].includes(status))
      return errorResponse("专题状态无效", 400);
    const sortMode =
      body.sortMode === undefined ? old.sort_mode : body.sortMode;
    if (!["chronology", "custom"].includes(sortMode))
      return errorResponse("专题排序方式无效", 400);
    const expected = expectedRevision(request);
    if (expected.response) return expected.response;
    if (expected.value !== Number(old.revision))
      return revisionConflict(old.revision);
    const mutationToken = crypto.randomUUID();
    const statements = [
      env.DB.prepare(
        `UPDATE topics SET title=?, summary=?, cover_image=?, access_level=?,
      status=?, sort_mode=?, display_order=?, revision=revision+1, last_mutation_token=?,
      updated_at=datetime('now') WHERE id=? AND revision=? AND deleted_at IS NULL${visibilityGuard.sql}`,
      ).bind(
        body.title ?? old.title,
        body.summary ?? old.summary,
        body.coverImage ?? old.cover_image,
        access.value,
        status,
        sortMode,
        Number.isInteger(body.displayOrder)
          ? body.displayOrder
          : old.display_order,
        mutationToken,
        id,
        expected.value,
        ...visibilityGuard.args,
      ),
    ];
    if (body.recordIds !== undefined) {
      const ids = await readableRecordIds(
        env.DB,
        body.recordIds,
        level,
        true,
        true,
      );
      if (ids.error) return errorResponse(ids.error, 400);
      statements.push(
        env.DB.prepare(
          `DELETE FROM topic_records WHERE topic_id=? AND record_id IN
        (SELECT id FROM records WHERE access_level<=?) AND EXISTS
        (SELECT 1 FROM topics WHERE id=? AND revision=? AND last_mutation_token=?)`,
        ).bind(id, level, id, expected.value + 1, mutationToken),
      );
      for (const [order, recordId] of (ids.value || []).entries()) {
        statements.push(
          env.DB.prepare(
            `INSERT INTO topic_records (topic_id, record_id, display_order)
          SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM topics WHERE id=? AND revision=? AND last_mutation_token=?)`,
          ).bind(id, recordId, order, id, expected.value + 1, mutationToken),
        );
      }
    }
    const results = await env.DB.batch(statements);
    if (Number(results[0].meta?.changes || 0) !== 1)
      return databaseRevisionConflict(env.DB, "topics", id);
    await createAuditLog(
      env.DB,
      user.id,
      access.value !== Number(old.access_level || 0)
        ? "change_access_level"
        : "update_topic",
      "topic",
      id,
      access.value !== Number(old.access_level || 0)
        ? `访问等级 ${old.access_level} → ${access.value}`
        : "更新专题史",
    );
    return jsonResponse({ id, revision: expected.value + 1, status });
  }
  return errorResponse("路由不存在", 404);
}

async function timelineRoute(request, env, path) {
  const auth = await withAuth(request, env);
  const user = auth.error ? { access_level: 0, role: "user" } : auth.user;
  const manager = hasManageRole(user);
  const level = levelOf(user);
  if (request.method === "GET" && path === "/api/timeline") {
    const year = new URL(request.url).searchParams.get("year");
    const semester = new URL(request.url).searchParams.get("semester");
    const source = new URL(request.url).searchParams.get("source");
    if (year && !/^\d{4}$/.test(year)) return errorResponse("年份无效", 400);
    if (source && !["record", "committee_history"].includes(source))
      return errorResponse("来源无效", 400);
    const validSemesters = ["七上", "七下", "八上", "八下", "九上", "九下"];
    if (semester && !validSemesters.includes(semester))
      return errorResponse("学期无效", 400);
    const yearRecords = year ? "AND substr(r.date, 1, 4)=?" : "";
    const yearHistory = year ? "AND substr(h.event_date, 1, 4)=?" : "";
    const semesterRecords = semester ? "AND r.grade=?" : "";
    // 范围由班级确认；尚未开始的学期不推测日期。
    const termDates = {
      七上: ["2025-09-04", "2026-01-21"],
      七下: ["2026-03-02", "2026-06-26"],
      八上: ["2026-09-01", null],
    };
    const term = semester ? termDates[semester] : null;
    const semesterHistory = !semester
      ? ""
      : !term
        ? "AND 0"
        : term[1]
          ? "AND h.event_date>=? AND h.event_date<=?"
          : "AND h.event_date>=? AND h.event_date<=date('now', '+8 hours')";
    const managerStatus = manager ? "" : "AND r.status='approved'";
    const historyStatus = manager ? "" : "AND h.status='published'";
    const sql = `SELECT t.id, t.source_type, t.source_id, t.summary, t.importance, t.display_order, t.revision,
      r.title, r.date AS event_date, r.grade, r.type, r.access_level
      FROM timeline_entries t JOIN records r ON t.source_type='record' AND r.id=t.source_id
      WHERE t.removed_at IS NULL AND r.access_level<=? ${managerStatus} ${yearRecords} ${semesterRecords} ${source === "committee_history" ? "AND 0" : ""}
      UNION ALL
      SELECT t.id, t.source_type, t.source_id, t.summary, t.importance, t.display_order, t.revision,
      h.title, h.event_date, '' AS grade, 'committee' AS type, h.access_level
      FROM timeline_entries t JOIN committee_history h ON t.source_type='committee_history' AND h.id=t.source_id
      WHERE t.removed_at IS NULL AND h.deleted_at IS NULL AND h.access_level<=? ${historyStatus} ${yearHistory} ${semesterHistory} ${source === "record" ? "AND 0" : ""}
      ORDER BY 9, 6, 1`;
    const binds = [level];
    if (year) binds.push(year);
    if (semester) binds.push(semester);
    binds.push(level);
    if (year) binds.push(year);
    if (term) {
      binds.push(term[0]);
      if (term[1]) binds.push(term[1]);
    }
    const page = await collectionRows(env.DB, request, sql, binds);
    return page.response || page.respond();
  }
  const entryMatch = path.match(/^\/api\/timeline\/(\d+)$/);
  if (request.method === "DELETE" && entryMatch) {
    if (auth.error) return errorResponse(auth.error, auth.status);
    const roleError = requireRole(user, MANAGE_ROLE);
    if (roleError) return errorResponse(roleError.error, roleError.status);
    const id = Number(entryMatch[1]);
    const entry = await env.DB.prepare(
      "SELECT revision, source_type, source_id, removed_at FROM timeline_entries WHERE id=?",
    )
      .bind(id)
      .first();
    if (!entry) return errorResponse("年表条目不存在", 404);
    const expected = expectedRevision(request);
    if (expected.response) return expected.response;
    if (expected.value !== Number(entry.revision))
      return revisionConflict(entry.revision);
    if (entry.removed_at) return errorResponse("年表条目不存在", 404);
    const sourceGuard =
      entry.source_type === "record"
        ? "EXISTS (SELECT 1 FROM records s WHERE s.id=? AND s.access_level<=? AND (?=1 OR s.status='approved'))"
        : "EXISTS (SELECT 1 FROM committee_history s WHERE s.id=? AND s.deleted_at IS NULL AND s.access_level<=? AND (?=1 OR s.status='published'))";
    const sourceGuardBinds = [
      Number(entry.source_id),
      levelOf(user),
      hasManageRole(user) ? 1 : 0,
    ];
    const statements = [
      env.DB.prepare(
        `INSERT INTO audit_logs (user_id, action, target_type, target_id, details)
        SELECT ?, 'delete_timeline_entry', 'timeline_entry', ?, '移除年表条目'
        WHERE EXISTS (SELECT 1 FROM timeline_entries WHERE id=? AND revision=? AND removed_at IS NULL AND ${sourceGuard})`,
      ).bind(user.id, id, id, expected.value, ...sourceGuardBinds),
      env.DB.prepare(
        `UPDATE timeline_entries SET removed_at=datetime('now'), revision=revision+1
        WHERE id=? AND revision=? AND removed_at IS NULL AND ${sourceGuard}`,
      ).bind(id, expected.value, ...sourceGuardBinds),
    ];
    const results = await env.DB.batch(statements);
    if (Number(results[1]?.meta?.changes || 0) !== 1) {
      const current = await env.DB.prepare(
        `SELECT t.revision, t.source_type, t.source_id
        FROM timeline_entries t WHERE t.id=?`,
      )
        .bind(id)
        .first();
      if (!current) return errorResponse("年表条目不存在", 404);
      if (
        current.source_type === "record" &&
        !(await readRecord(env.DB, Number(current.source_id), user, request))
      ) {
        return errorResponse("年表来源不存在或不可访问", 404);
      }
      if (current.source_type === "committee_history") {
        const source = await env.DB.prepare(
          `SELECT id, access_level, status FROM committee_history
          WHERE id=? AND deleted_at IS NULL AND access_level<=? ${manager ? "" : "AND status='published'"}`,
        )
          .bind(Number(current.source_id), level)
          .first();
        if (!source) return errorResponse("年表来源不存在或不可访问", 404);
      }
      return revisionConflict(current.revision);
    }
    return jsonResponse({
      message: "年表条目已移除",
      id,
      removed: true,
      revision: expected.value + 1,
    });
  }
  if (request.method === "POST" && path === "/api/timeline") {
    if (auth.error) return errorResponse(auth.error, auth.status);
    const roleError = requireRole(user, MANAGE_ROLE);
    if (roleError) return errorResponse(roleError.error, roleError.status);
    const body = await parseBody(request);
    if (
      !body ||
      !["record", "committee_history"].includes(body.sourceType) ||
      !Number.isSafeInteger(body.sourceId)
    ) {
      return errorResponse("年表来源无效", 400);
    }
    let source;
    if (body.sourceType === "record")
      source = await readRecord(env.DB, body.sourceId, user, request);
    else
      source = await env.DB.prepare(
        `SELECT id, access_level, status FROM committee_history
      WHERE id=? AND deleted_at IS NULL AND access_level<=? ${manager ? "" : "AND status='published'"}`,
      )
        .bind(body.sourceId, level)
        .first();
    if (!source) return errorResponse("年表来源不存在或不可访问", 404);
    const expected = expectedRevision(request, true);
    if (expected.response) return expected.response;
    const existing = await env.DB.prepare(
      "SELECT id, revision, removed_at FROM timeline_entries WHERE source_type=? AND source_id=?",
    )
      .bind(body.sourceType, body.sourceId)
      .first();
    const summary = body.summary || "";
    const importance = Number.isInteger(body.importance)
      ? Math.min(5, Math.max(0, body.importance))
      : 0;
    const displayOrder = Number.isInteger(body.displayOrder)
      ? body.displayOrder
      : 0;
    const sourceIsLive =
      body.sourceType === "committee_history"
        ? " AND EXISTS (SELECT 1 FROM committee_history WHERE id=? AND deleted_at IS NULL)"
        : "";
    const sourceBinds =
      body.sourceType === "committee_history" ? [body.sourceId] : [];
    let result;
    if (expected.value === 0) {
      if (existing && !existing.removed_at)
        return revisionConflict(existing.revision);
      if (existing) {
        result = await env.DB.prepare(
          `UPDATE timeline_entries SET summary=?, importance=?, display_order=?,
          removed_at=NULL, revision=revision+1 WHERE id=? AND revision=? AND removed_at IS NOT NULL${sourceIsLive}`,
        )
          .bind(
            summary,
            importance,
            displayOrder,
            existing.id,
            existing.revision,
            ...sourceBinds,
          )
          .run();
      } else {
        result = await env.DB.prepare(
          `INSERT OR IGNORE INTO timeline_entries
          (source_type, source_id, summary, importance, display_order, created_by) SELECT ?, ?, ?, ?, ?, ? WHERE 1=1${sourceIsLive}`,
        )
          .bind(
            body.sourceType,
            body.sourceId,
            summary,
            importance,
            displayOrder,
            user.id,
            ...sourceBinds,
          )
          .run();
      }
      if (Number(result.meta?.changes || 0) !== 1) {
        const current = await env.DB.prepare(
          "SELECT revision FROM timeline_entries WHERE source_type=? AND source_id=?",
        )
          .bind(body.sourceType, body.sourceId)
          .first();
        return revisionConflict(current?.revision);
      }
    } else {
      if (!existing || expected.value !== Number(existing.revision))
        return revisionConflict(existing?.revision);
      result = await env.DB.prepare(
        `UPDATE timeline_entries SET summary=?, importance=?, display_order=?,
        removed_at=NULL, revision=revision+1 WHERE id=? AND revision=?${sourceIsLive}`,
      )
        .bind(
          summary,
          importance,
          displayOrder,
          existing.id,
          expected.value,
          ...sourceBinds,
        )
        .run();
      if (Number(result.meta?.changes || 0) !== 1)
        return revisionConflict(existing.revision);
    }
    await createAuditLog(
      env.DB,
      user.id,
      "upsert_timeline_entry",
      "timeline_entry",
      existing?.id ?? result.meta?.last_row_id ?? null,
      "更新年表条目",
    );
    return jsonResponse(
      {
        id: existing?.id ?? result.meta?.last_row_id ?? null,
        sourceType: body.sourceType,
        sourceId: body.sourceId,
        revision:
          expected.value === 0
            ? Number(existing?.revision || 0) + 1
            : expected.value + 1,
      },
      201,
    );
  }
  return errorResponse("路由不存在", 404);
}

function siteCalendarDate() {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Shanghai",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    })
      .formatToParts(new Date())
      .map(({ type, value }) => [type, value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

async function commemorationsRoute(request, env, path) {
  const auth = await withAuth(request, env);
  const user = auth.error ? { access_level: 0, role: "user" } : auth.user;
  const manager = hasManageRole(user);
  const level = levelOf(user);
  const idMatch = path.match(/^\/api\/commemorations\/(\d+)$/);
  if (
    request.method === "GET" &&
    ["/api/commemorations", "/api/commemorations/today"].includes(path)
  ) {
    const searchParams = new URL(request.url).searchParams;
    const showAll = manager && searchParams.get("all") === "1";
    const dateText = searchParams.get("date") || siteCalendarDate();
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(dateText) ||
      Number.isNaN(Date.parse(`${dateText}T00:00:00Z`))
    )
      return errorResponse("日期无效", 400);
    const date = new Date(`${dateText}T00:00:00Z`);
    if (
      Number.isNaN(date.getTime()) ||
      date.toISOString().slice(0, 10) !== dateText
    )
      return errorResponse("日期无效", 400);
    const fields =
      "id,title,month,day,event_year,description,related_record_ids,related_topic_ids,access_level,revision,display_from,display_until,enabled,created_by,created_at,updated_at";
    const page = showAll
      ? await collectionRows(
          env.DB,
          request,
          `SELECT ${fields} FROM commemorations WHERE deleted_at IS NULL AND access_level<=? ORDER BY month, day, id`,
          [level],
        )
      : await collectionRows(
          env.DB,
          request,
          `SELECT ${fields} FROM commemorations
        WHERE deleted_at IS NULL AND enabled=1 AND access_level<=? AND month=? AND day=?
        AND (display_from IS NULL OR display_from<=?) AND (display_until IS NULL OR display_until>=?)
        ORDER BY id`,
          [
            level,
            date.getUTCMonth() + 1,
            date.getUTCDate(),
            dateText,
            dateText,
          ],
        );
    if (page.response) return page.response;
    const { results } = page;
    await Promise.all([
      filterRecordIdLists(
        env.DB,
        results,
        "related_record_ids",
        level,
        manager,
      ),
      filterPublishedTopicIdLists(env.DB, results, "related_topic_ids", level),
    ]);
    for (const item of results) {
      item.yearsSince =
        item.event_year === null
          ? null
          : Math.max(0, date.getUTCFullYear() - item.event_year);
    }
    return page.respond();
  }
  if (
    ["POST", "PUT"].includes(request.method) &&
    (path === "/api/commemorations" || idMatch)
  ) {
    if (auth.error) return errorResponse(auth.error, auth.status);
    const roleError = requireRole(user, MANAGE_ROLE);
    if (roleError) return errorResponse(roleError.error, roleError.status);
    const body = await parseBody(request);
    if (
      !body ||
      typeof body.title !== "string" ||
      !body.title.trim() ||
      !Number.isInteger(Number(body.month)) ||
      Number(body.month) < 1 ||
      Number(body.month) > 12 ||
      !Number.isInteger(Number(body.day)) ||
      Number(body.day) < 1 ||
      Number(body.day) > 31
    )
      return errorResponse("纪念日信息无效", 400);
    const monthDay = new Date(
      Date.UTC(2000, Number(body.month) - 1, Number(body.day)),
    );
    if (
      monthDay.getUTCMonth() + 1 !== Number(body.month) ||
      monthDay.getUTCDate() !== Number(body.day)
    )
      return errorResponse("纪念日日期无效", 400);
    const access = checkedLevel(body.accessLevel, 0);
    if (access.error) return errorResponse(access.error, 400);
    if (
      !validDate(body.displayFrom) ||
      !validDate(body.displayUntil) ||
      (body.displayFrom &&
        body.displayUntil &&
        body.displayFrom > body.displayUntil)
    )
      return errorResponse("纪念展示时段无效", 400);
    const existing = idMatch
      ? await env.DB.prepare("SELECT * FROM commemorations WHERE id=?")
          .bind(Number(idMatch[1]))
          .first()
      : null;
    if (
      idMatch &&
      (!existing ||
        existing.deleted_at !== null ||
        requireAccessLevel(user, Number(existing.access_level || 0)))
    )
      return errorResponse("纪念日不存在", 404);
    if (existing && body.accessLevel === undefined)
      access.value = Number(existing.access_level || 0);
    const visibilityError = levelChangeError(
      user,
      existing?.access_level ?? 0,
      access.value,
    );
    if (visibilityError) return visibilityError;
    const visibilityGuard = levelChangeGuard(
      user,
      existing?.access_level ?? 0,
      access.value,
    );
    const related = existing
      ? await mergeRecordIds(
          env.DB,
          body.relatedRecordIds,
          existing.related_record_ids,
          level,
          true,
        )
      : await readableRecordIds(
          env.DB,
          body.relatedRecordIds || [],
          level,
          true,
          true,
        );
    const topics = parseIdList(
      body.relatedTopicIds === undefined && existing
        ? safeJson(existing.related_topic_ids)
        : body.relatedTopicIds || [],
    );
    if (related.error || topics.error)
      return errorResponse(related.error || topics.error, 400);
    if (body.relatedTopicIds !== undefined || !existing) {
      if (topics.value.length) {
        const found = await env.DB.prepare(
          `SELECT id FROM topics WHERE id IN (SELECT value FROM json_each(?)) AND access_level<=? AND status='published' AND deleted_at IS NULL`,
        )
          .bind(JSON.stringify(topics.value), level)
          .all();
        if (found.results.length !== topics.value.length)
          return errorResponse("关联专题不存在或不可访问", 400);
      }
      if (existing) {
        const oldTopics = parseIdList(safeJson(existing.related_topic_ids));
        if (oldTopics.error) return errorResponse(oldTopics.error, 400);
        const rows = [{ ids: existing.related_topic_ids }];
        await filterPublishedTopicIdLists(env.DB, rows, "ids", level);
        const visible = new Set(rows[0].ids);
        topics.value.push(...oldTopics.value.filter((id) => !visible.has(id)));
        if (topics.value.length > 500)
          return errorResponse("关联数量超过上限", 400);
      }
    }
    const eventYear =
      body.eventYear === undefined ||
      body.eventYear === null ||
      body.eventYear === ""
        ? null
        : Number(body.eventYear);
    if (
      eventYear !== null &&
      (!Number.isInteger(eventYear) || eventYear < 1900 || eventYear > 9999)
    )
      return errorResponse("纪念年份无效", 400);
    const fields = [
      body.title.trim(),
      Number(body.month),
      Number(body.day),
      eventYear,
      body.description || "",
      JSON.stringify(related.value || []),
      JSON.stringify(topics.value || []),
      access.value,
      body.displayFrom || null,
      body.displayUntil || null,
      body.enabled ? 1 : 0,
    ];
    if (idMatch) {
      const id = Number(idMatch[1]);
      const expected = expectedRevision(request);
      if (expected.response) return expected.response;
      if (expected.value !== Number(existing.revision))
        return revisionConflict(existing.revision);
      const updated = await env.DB.prepare(
        `UPDATE commemorations SET title=?, month=?, day=?, event_year=?, description=?,
        related_record_ids=?, related_topic_ids=?, access_level=?, display_from=?, display_until=?, enabled=?,
        revision=revision+1, updated_at=datetime('now') WHERE id=? AND revision=? AND deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM json_each(?) j JOIN topics t ON t.id=j.value WHERE t.deleted_at IS NOT NULL)${visibilityGuard.sql}`,
      )
        .bind(
          ...fields,
          id,
          expected.value,
          JSON.stringify(topics.value || []),
          ...visibilityGuard.args,
        )
        .run();
      if (Number(updated.meta?.changes || 0) !== 1)
        return databaseRevisionConflict(env.DB, "commemorations", id);
      await createAuditLog(
        env.DB,
        user.id,
        access.value !== Number(existing.access_level || 0)
          ? "change_access_level"
          : "update_commemoration",
        "commemoration",
        id,
        access.value !== Number(existing.access_level || 0)
          ? `访问等级 ${existing.access_level} → ${access.value}`
          : "更新纪念日",
      );
      return jsonResponse({
        id,
        revision: expected.value + 1,
        enabled: Boolean(body.enabled),
        accessLevel: access.value,
      });
    }
    const result = await env.DB.prepare(
      `INSERT INTO commemorations
      (title, month, day, event_year, description, related_record_ids, related_topic_ids, access_level,
       display_from, display_until, enabled, created_by) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
      WHERE NOT EXISTS (SELECT 1 FROM json_each(?) j JOIN topics t ON t.id=j.value WHERE t.deleted_at IS NOT NULL)`,
    )
      .bind(...fields, user.id, JSON.stringify(topics.value || []))
      .run();
    if (Number(result.meta?.changes || 0) !== 1)
      return errorResponse("关联专题已删除，请重新读取", 409);
    await createAuditLog(
      env.DB,
      user.id,
      "create_commemoration",
      "commemoration",
      result.meta.last_row_id,
      "创建纪念日",
    );
    return jsonResponse(
      {
        id: result.meta.last_row_id,
        revision: 1,
        enabled: Boolean(body.enabled),
        accessLevel: access.value,
      },
      201,
    );
  }
  return errorResponse("路由不存在", 404);
}

function safeJson(value) {
  try {
    return JSON.parse(value || "[]");
  } catch {
    return [];
  }
}

async function dispatchEditorialRoute(request, env, path) {
  if (request.method === "DELETE" && deletionTarget(path))
    return deleteEditorial(request, env, deletionTarget(path));
  if (path.startsWith("/api/committee-history"))
    return committeeHistoryRoute(request, env, path);
  if (path.startsWith("/api/biographies"))
    return biographiesRoute(request, env, path);
  if (path.startsWith("/api/topics")) return topicsRoute(request, env, path);
  if (path.startsWith("/api/timeline"))
    return timelineRoute(request, env, path);
  if (path.startsWith("/api/commemorations"))
    return commemorationsRoute(request, env, path);
  if (
    /^\/api\/records\/\d+\/(?:versions|relations|default-version)$/.test(path)
  ) {
    const result = await recordRelatedRoute(request, env, path);
    if (result) return result;
  }
  if (/^\/api\/(?:record-versions|relations)\/\d+$/.test(path)) {
    const result = await recordRelatedRoute(request, env, path);
    if (result) return result;
  }
  return errorResponse("路由不存在", 404);
}

export async function handleEditorialRoute(request, env, path) {
  const governance = governancePath(path);
  if (governance)
    return handleGovernance(
      request,
      env,
      governance,
      executeIdempotentMutation,
    );
  if (!isEditorialMutation(request.method, path))
    return dispatchEditorialRoute(request, env, path);
  const authorization = await authorizeEditorialMutation(request, env, path);
  if (authorization.response) return authorization.response;
  return executeIdempotentMutation(request, env, authorization.user, () =>
    dispatchEditorialRoute(request, env, path),
  );
}
