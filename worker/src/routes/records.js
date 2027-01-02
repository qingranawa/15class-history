// ===================== 史事记录路由 =====================
import {
  jsonResponse,
  errorResponse,
  parseBody,
  getQueryParams,
} from "../utils.js";
import { centralSessionActive } from "../auth/session-store.js";
import { requireRecentAuthentication } from "../auth/session-policy.js";
import {
  withAuth,
  requireRole,
  requireRecordAccessLevel,
  getRecordAccessLevel,
} from "../middleware.js";
import {
  governancePath,
  handleGovernance,
  handleGovernanceInbox,
  governanceMutation,
  approvedRecordDeletionReauthResponse,
  actorGate,
} from "./governance.js";
import {
  collectionRows,
  readPublishedRecordReader,
  executeIdempotentMutation,
  expectedRevision,
  revisionConflict,
} from "./editorial.js";

function recordMutationResponse(message, status) {
  return { response: errorResponse(message, status) };
}

function isRecordMutation(method, path) {
  return (
    (method === "POST" && path === "/api/records") ||
    (method === "PUT" && path === "/api/records/access-level") ||
    ((method === "PUT" || method === "DELETE") &&
      /^\/api\/records\/\d+$/.test(path)) ||
    (method === "POST" &&
      /^\/api\/records\/\d+\/(?:submit-review|review|publish)$/.test(path))
  );
}

function recordExpectedRevision(request, record, required) {
  const expected = expectedRevision(request, true);
  if (expected.response && !required && !request.headers.has("If-Match")) {
    return { value: Number(record?.revision || 0) };
  }
  return expected;
}

async function authorizeRecordMutation(request, env, path) {
  const auth = await withAuth(request, env);
  if (auth.error) return recordMutationResponse(auth.error, auth.status);
  const user = auth.user;
  const method = request.method;
  const create = path === "/api/records" && method === "POST";

  if (create) {
    const roleError = requireRole(user, "DraftWriter");
    if (roleError)
      return { response: errorResponse(roleError.error, roleError.status) };
    const body = await request
      .clone()
      .json()
      .catch(() => null);
    if (body && body.accessLevel !== undefined) {
      const level = Number(body.accessLevel);
      if (Number.isInteger(level) && level >= 0 && level <= 6) {
        const accessError = requireRecordAccessLevel(user, level, request);
        if (accessError)
          return {
            response: errorResponse(accessError.error, accessError.status),
          };
        if (level > 0 && requireRole(user, "SupervisorGeneral")) {
          return recordMutationResponse("无权设置访问等级", 403);
        }
      }
    }
    return { user };
  }

  if (path === "/api/records/access-level" && method === "PUT") {
    const roleError = requireRole(user, "SupervisorGeneral");
    if (roleError)
      return { response: errorResponse(roleError.error, roleError.status) };
    return { user };
  }

  const match = path.match(
    /^\/api\/records\/(\d+)(?:\/(submit-review|review|publish))?$/,
  );
  if (!match) return recordMutationResponse("路由不存在", 404);
  const recordId = Number(match[1]);
  const action = match[2];
  const record = await env.DB.prepare(
    "SELECT id, author_id, status, access_level FROM records WHERE id=?",
  )
    .bind(recordId)
    .first();

  if (method === "DELETE") {
    const roleError = requireRole(user, "SupervisorGeneral");
    if (roleError)
      return { response: errorResponse(roleError.error, roleError.status) };
    if (record) {
      const accessError = requireRecordAccessLevel(
        user,
        Number(record.access_level || 0),
        request,
      );
      if (accessError)
        return {
          response: errorResponse(accessError.error, accessError.status),
        };
    }
    // A previously completed deletion can be replayed after the target is gone.
    return { user };
  }

  if (!record) return recordMutationResponse("记录不存在", 404);
  const accessError = requireRecordAccessLevel(
    user,
    Number(record.access_level || 0),
    request,
  );
  if (accessError)
    return { response: errorResponse(accessError.error, accessError.status) };

  if (action === "submit-review") {
    const roleError = requireRole(user, "DraftWriter");
    if (roleError)
      return { response: errorResponse(roleError.error, roleError.status) };
    if (record.author_id !== user.id)
      return recordMutationResponse("只能提交自己的稿件", 403);
    return { user };
  }
  if (action === "publish") {
    if (!publicationAllowed(env, auth))
      return recordMutationResponse("未获得正式收录发布授权", 403);
    const recent = await publicationAuthentication(request, env, auth);
    return recent.response ? { response: recent.response } : { user };
  }
  if (action === "review") {
    const roleError = requireRole(user, "Reviewer");
    if (roleError)
      return { response: errorResponse(roleError.error, roleError.status) };
    return { user };
  }

  if (record.status === "approved") {
    const roleError = requireRole(user, "SupervisorGeneral");
    if (roleError)
      return { response: errorResponse(roleError.error, roleError.status) };
  }
  const isAuthor = record.author_id === user.id;
  const roleError = requireRole(user, "DraftWriter");
  if (roleError) return recordMutationResponse("无权修改此记录", 403);
  if (
    requireRole(user, "SupervisorGeneral") &&
    (user.role !== "DraftWriter" ||
      !isAuthor ||
      !["draft", "rejected"].includes(record.status))
  ) {
    return recordMutationResponse("只能修改本人草稿或退回稿件", 403);
  }

  const body = await request
    .clone()
    .json()
    .catch(() => null);
  if (body && body.accessLevel !== undefined) {
    const level = Number(body.accessLevel);
    if (Number.isInteger(level) && level >= 0 && level <= 6) {
      const targetAccessError = requireRecordAccessLevel(user, level, request);
      if (targetAccessError)
        return {
          response: errorResponse(
            targetAccessError.error,
            targetAccessError.status,
          ),
        };
    }
  }
  return { user };
}

// Formal role assignments must be established by the Committee's actual rules.
const publicationSeparated = (env) =>
  env.EDITORIAL_PUBLICATION_SEPARATED === "true";
function publicationRoles(env) {
  if (
    !publicationSeparated(env) ||
    typeof env.EDITORIAL_PUBLICATION_POLICY_REFERENCE !== "string" ||
    !env.EDITORIAL_PUBLICATION_POLICY_REFERENCE.trim()
  )
    return [];
  try {
    const roles = JSON.parse(env.EDITORIAL_PUBLICATION_ROLES || "[]");
    return Array.isArray(roles) &&
      roles.every((r) =>
        [
          "SupervisorGeneral",
          "DeputySupervisor",
          "Chairperson",
          "ExecutiveDeputyChair",
        ].includes(r),
      )
      ? roles
      : [];
  } catch {
    return [];
  }
}
function publicationAllowed(env, auth) {
  return (
    !auth.error &&
    auth.credentialType !== "plugin" &&
    publicationRoles(env).includes(auth.user.role)
  );
}
async function attachPublicationReview(env, records, auth) {
  if (auth.error || requireRole(auth.user, "DraftWriter")) return;
  for (const r of records) {
    if (r.status !== "approved")
      r.publication_separated = publicationSeparated(env);
  }
  const ids = records
    .filter((r) => r.status === "pending_review")
    .map((r) => r.id);
  if (!ids.length) return;
  const { results } = await env.DB.prepare(
    "SELECT record_id,reviewer_id,review_revision,major_dispute FROM record_publication_reviews WHERE published_at IS NULL AND record_id IN (SELECT value FROM json_each(?))",
  )
    .bind(JSON.stringify(ids))
    .all();
  const byId = new Map(results.map((r) => [r.record_id, r]));
  for (const r of records) {
    const p = byId.get(r.id);
    if (
      p &&
      p.review_revision === r.revision &&
      p.reviewer_id != null &&
      p.reviewer_id === r.reviewer_id &&
      r.status === "pending_review"
    )
      r.publication_review = {
        reviewer_id: p.reviewer_id,
        review_revision: p.review_revision,
        major_dispute: Boolean(p.major_dispute),
        can_publish: publicationAllowed(env, auth),
      };
  }
}
async function hashReference(value) {
  return [
    ...new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)),
    ),
  ]
    .map((x) => x.toString(16).padStart(2, "0"))
    .join("");
}
// history/data.js remains part of the public Pages tree until operators verify
// D1 parity and remove it from the built artifact. Restricted record levels
// therefore stay unavailable unless a release-profile artifact has passed its
// scanner and deployment explicitly enables both gates.
function restrictedRecordAccessError(env, accessLevel) {
  return accessLevel > 0 &&
    (env.ALLOW_RESTRICTED_RECORD_ACCESS !== "true" ||
      env.PUBLIC_ARTIFACT_RELEASE_APPROVED !== "true")
    ? errorResponse("发布产物尚未获准，暂不能设置非公开等级", 409)
    : null;
}

async function attachReadableVersions(db, records, user, request) {
  for (const record of records) {
    record.content = "";
    record.notes = "";
    record.honorific = "";
  }
  if (!records.length) return records;

  const level = getRecordAccessLevel(user, request);
  const canReadAllUnpublished = !requireRole(user, "Reviewer");
  const versionsByRecord = new Map();
  // Use one JSON-array bind for each chunk (D1 has a 100-parameter ceiling).
  for (let offset = 0; offset < records.length; offset += 400) {
    const ids = records.slice(offset, offset + 400).map((record) => record.id);
    const { results } = await db
      .prepare(
        `WITH ranked_versions AS (
      SELECT r.id AS record_id, v.body, v.notes, v.commentary,
        ROW_NUMBER() OVER (PARTITION BY r.id
          ORDER BY CASE WHEN v.id=d.version_id THEN 0 ELSE 1 END, v.sort_order, v.id) AS version_rank
      FROM records r
      JOIN record_versions v ON v.record_id=r.id
      LEFT JOIN record_default_versions d ON d.record_id=r.id
      WHERE r.id IN (SELECT value FROM json_each(?))
        AND r.access_level<=? AND v.access_level>=r.access_level AND v.access_level<=?
        AND (?=1 OR r.author_id=? OR (r.status='approved' AND v.status='published'))
    )
    SELECT record_id, body, notes, commentary FROM ranked_versions WHERE version_rank=1`,
      )
      .bind(
        JSON.stringify(ids),
        level,
        level,
        canReadAllUnpublished ? 1 : 0,
        user?.id ?? null,
      )
      .all();
    for (const version of results)
      versionsByRecord.set(version.record_id, version);
  }

  for (const record of records) {
    const version = versionsByRecord.get(record.id);
    record.content = version?.body || "";
    record.notes = version?.notes || "";
    record.honorific = version?.commentary || "";
  }
  return records;
}

async function attachReadableVersion(db, record, user, request) {
  const [attached] = await attachReadableVersions(db, [record], user, request);
  return attached;
}

// null 表示自动识别，数组表示手动指定（包括空数组）。
async function validateRelatedCharacters(db, value) {
  if (value === null) return { value: null };
  if (
    !Array.isArray(value) ||
    value.length > 100 ||
    value.some((id) => !Number.isSafeInteger(id) || id <= 0)
  ) {
    return { error: "关联人物必须为有效的人物 ID 列表" };
  }
  const ids = [...new Set(value)];
  if (ids.length) {
    const { results } = await db
      .prepare(
        `SELECT id FROM characters WHERE id IN (SELECT value FROM json_each(?))`,
      )
      .bind(JSON.stringify(ids))
      .all();
    if (results.length !== ids.length)
      return { error: "关联人物不存在，请刷新后重试" };
  }
  return { value: JSON.stringify(ids) };
}

/** GET /api/records —— 查询史事列表 */
// Reader-facing archive DTO: authorization has already selected a readable
// version. Editorial metadata remains available only to its owner or reviewers.
const PUBLIC_RECORD_FIELDS = [
  "id",
  "title",
  "date",
  "grade",
  "type",
  "status",
  "access_level",
  "related_character_ids",
  "content",
  "honorific",
  "notes",
];
function recordReadResponse(record, auth) {
  if (
    !auth.error &&
    (!requireRole(auth.user, "Reviewer") || record.author_id === auth.user.id)
  )
    return record;
  return Object.fromEntries(
    PUBLIC_RECORD_FIELDS.map((field) => [field, record[field]]),
  );
}

export async function handleListRecords(request, env) {
  const params = getQueryParams(new URL(request.url));
  let sql =
    "SELECT r.*, u.username as author_name FROM records r LEFT JOIN users u ON r.author_id = u.id WHERE 1=1";
  const binds = [];

  // 公开浏览：只看已审核通过的
  const auth = await withAuth(request, env);
  const viewerLevel = getRecordAccessLevel(
    auth.error ? null : auth.user,
    request,
  );
  sql += " AND r.access_level <= ?";
  binds.push(viewerLevel);
  const reviewer = !auth.error && !requireRole(auth.user, "Reviewer");
  const draftWriter = !auth.error && auth.user.role === "DraftWriter";
  if (reviewer && params.status) {
    sql += " AND r.status = ?";
    binds.push(params.status);
  } else if (reviewer) {
    // Reviewers may inspect all statuses; the access-level predicate still applies.
  } else if (draftWriter && params.status) {
    sql += " AND r.status = ?";
    binds.push(params.status);
    if (params.status !== "approved") {
      sql += " AND r.author_id = ?";
      binds.push(auth.user.id);
    }
  } else if (draftWriter) {
    sql += " AND (r.status = 'approved' OR r.author_id = ?)";
    binds.push(auth.user.id);
  } else {
    sql += " AND r.status = 'approved'";
  }

  if (params.type) {
    sql += " AND r.type = ?";
    binds.push(params.type);
  }
  if (params.grade) {
    sql += " AND r.grade = ?";
    binds.push(params.grade);
  }

  if (
    !auth.error &&
    !requireRole(auth.user, "SupervisorGeneral") &&
    params.accessLevel !== undefined
  ) {
    const filterLevel = Number(params.accessLevel);
    if (!Number.isInteger(filterLevel) || filterLevel < 0 || filterLevel > 6)
      return errorResponse("访问等级筛选无效", 400);
    sql += " AND r.access_level = ?";
    binds.push(filterLevel);
  }

  if (params.mine !== undefined && !["0", "1"].includes(params.mine))
    return errorResponse("作者筛选无效", 400);
  if (params.mine === "1") {
    if (auth.error) return errorResponse(auth.error, auth.status);
    sql += " AND r.author_id=?";
    binds.push(auth.user.id);
  }
  if (params.id !== undefined) {
    const id = Number(params.id);
    if (!/^[1-9]\d*$/.test(params.id) || !Number.isSafeInteger(id))
      return errorResponse("史事 ID 无效", 400);
    sql += " AND r.id=?";
    binds.push(id);
  }
  if (params.date !== undefined) {
    const parsed = new Date(params.date + "T00:00:00Z");
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(params.date) ||
      !Number.isFinite(parsed.getTime()) ||
      parsed.toISOString().slice(0, 10) !== params.date
    )
      return errorResponse("日期无效", 400);
    sql += " AND r.date=?";
    binds.push(params.date);
  }
  if (params.keyword !== undefined) {
    if (params.keyword.length > 200) return errorResponse("关键词无效", 400);
    if (params.keyword) {
      // Search only the same readable selected version returned by attachReadableVersions.
      // Never search obsolete raw records fields or unauthorised alternate versions.
      sql += ` AND (instr(lower(r.title), lower(?))>0 OR EXISTS (
        SELECT 1 FROM record_versions selected
        WHERE selected.id=(
          SELECT v.id FROM record_versions v LEFT JOIN record_default_versions d ON d.record_id=r.id
          WHERE v.record_id=r.id AND v.access_level>=r.access_level AND v.access_level<=?
          AND (?=1 OR r.author_id=? OR (r.status='approved' AND v.status='published'))
          ORDER BY CASE WHEN v.id=d.version_id THEN 0 ELSE 1 END, v.sort_order, v.id LIMIT 1
        ) AND (instr(lower(COALESCE(selected.body,'')),lower(?))>0 OR
               instr(lower(COALESCE(selected.notes,'')),lower(?))>0 OR
               instr(lower(COALESCE(selected.commentary,'')),lower(?))>0)
      ))`;
      binds.push(
        params.keyword,
        viewerLevel,
        reviewer ? 1 : 0,
        auth.error ? null : auth.user.id,
        params.keyword,
        params.keyword,
        params.keyword,
      );
    }
  }
  sql += " ORDER BY r.date DESC, r.created_at DESC, r.id DESC";

  const page = await collectionRows(env.DB, request, sql, binds);
  if (page.response) return page.response;
  await attachReadableVersions(
    env.DB,
    page.results,
    auth.error ? { access_level: 0, role: "user" } : auth.user,
    request,
  );
  await attachPublicationReview(env, page.results, auth);
  return page.respond(
    page.results.map((record) => recordReadResponse(record, auth)),
  );
}

/** Shared first read gate; output shaping is not part of authorization. */
async function readRecordDetailGate(request, env, recordId, reader = false) {
  const auth = await withAuth(request, env);
  const user = auth.error ? { access_level: 0, role: "user" } : auth.user;
  const record = await env.DB.prepare(
    reader
      ? `SELECT r.id, r.author_id, r.status, r.access_level FROM records r
        WHERE r.id=? AND r.access_level<=?`
      : `SELECT r.*, u.username AS author_name FROM records r
        LEFT JOIN users u ON u.id=r.author_id WHERE r.id=? AND r.access_level<=?`,
  )
    .bind(recordId, getRecordAccessLevel(user, request))
    .first();
  const reviewer = !requireRole(user, "Reviewer");
  if (
    !record ||
    (record.status !== "approved" && !reviewer && record.author_id !== user.id)
  ) {
    return { response: errorResponse("记录不存在", 404) };
  }
  return { record, user, auth };
}

/** GET /api/records/:id —— 详情必须先由服务端验证等级与发布状态。 */
export async function handleGetRecord(request, env, recordId) {
  const gate = await readRecordDetailGate(request, env, recordId);
  if (gate.response) return gate.response;
  const { record, user, auth } = gate;
  const result = await attachReadableVersion(env.DB, record, user, request);
  await attachPublicationReview(env, [result], auth);
  return jsonResponse(recordReadResponse(result, auth));
}

/** POST /api/records —— 创建史事 */
export async function handleCreateRecord(request, env) {
  const auth = await withAuth(request, env);
  if (auth.error) return errorResponse(auth.error, auth.status);

  const roleErr = requireRole(auth.user, "DraftWriter");
  if (roleErr) return errorResponse(roleErr.error, roleErr.status);

  const body = await parseBody(request);
  if (!body || !body.title || !body.grade) {
    return errorResponse("标题和学期为必填项", 400);
  }

  const type = body.type || "zhengshi";
  if (!["zhengshi", "waishi", "xishi"].includes(type)) {
    return errorResponse("类型无效", 400);
  }

  const accessLevel =
    body.accessLevel === undefined ? 0 : Number(body.accessLevel);
  if (!Number.isInteger(accessLevel) || accessLevel < 0 || accessLevel > 6)
    return errorResponse("访问等级无效", 400);
  const restrictedAccessError = restrictedRecordAccessError(env, accessLevel);
  if (restrictedAccessError) return restrictedAccessError;
  if (accessLevel > 0 && requireRole(auth.user, "SupervisorGeneral"))
    return errorResponse("无权设置访问等级", 403);

  const status = body.status || "draft";
  if (!["draft", "pending_review"].includes(status)) {
    return errorResponse("状态值无效", 400);
  }

  const createdRevision = expectedRevision(request, true);
  if (createdRevision.response) return createdRevision.response;
  if (createdRevision.value !== 0)
    return errorResponse('创建史事必须携带 If-Match: "0"', 400);

  const results = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO records (title, grade, content, honorific, notes, date, type, status, access_level, author_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      body.title,
      body.grade,
      body.content || "",
      body.honorific || "",
      body.notes || "",
      body.date || "",
      type,
      status,
      accessLevel,
      auth.user.id,
    ),
    env.DB.prepare(
      `INSERT INTO record_versions
      (record_id, name, body, notes, commentary, sort_order, access_level, status, is_original)
      SELECT (SELECT id FROM records ORDER BY id DESC LIMIT 1), '原文', ?, ?, ?, 0, ?, ?, 1`,
    ).bind(
      body.content || "",
      body.notes || "",
      body.honorific || "",
      accessLevel,
      status === "approved" ? "published" : "draft",
    ),
    env.DB
      .prepare(`INSERT OR IGNORE INTO record_default_versions (record_id, version_id)
      SELECT record_id, id FROM record_versions
      WHERE record_id=(SELECT id FROM records ORDER BY id DESC LIMIT 1) AND is_original=1`),
    env.DB.prepare(
      `INSERT INTO audit_logs (user_id, action, target_type, target_id, details)
      VALUES (?, 'create_record', 'record', (SELECT id FROM records ORDER BY id DESC LIMIT 1), ?)`,
    ).bind(auth.user.id, `创建史事「${body.title}」`),
    ...(status === "pending_review"
      ? [
          env.DB.prepare(
            `INSERT INTO audit_logs
      (user_id, action, target_type, target_id, details)
      VALUES (?, 'submit_review', 'record', (SELECT id FROM records ORDER BY id DESC LIMIT 1), ?)`,
          ).bind(auth.user.id, `提交审核「${body.title}」`),
        ]
      : []),
  ]);
  const result = results[0];
  return jsonResponse(
    {
      id: result.meta.last_row_id,
      revision: 0,
      originalVersionId: results[1].meta.last_row_id,
      message:
        status === "pending_review"
          ? "史事创建成功并已提交审核"
          : "史事创建成功（草稿状态）",
    },
    201,
  );
}

/** PUT /api/records/:id —— 更新史事 */
export async function handleUpdateRecord(request, env, recordId) {
  const auth = await withAuth(request, env);
  if (auth.error) return errorResponse(auth.error, auth.status);

  const record = await env.DB.prepare("SELECT * FROM records WHERE id = ?")
    .bind(recordId)
    .first();
  if (!record) return errorResponse("记录不存在", 404);
  const accessError = requireRecordAccessLevel(
    auth.user,
    Number(record.access_level || 0),
    request,
  );
  if (accessError) return errorResponse(accessError.error, accessError.status);

  // 已发布史事仅允许具有管理权限的委员直接修改。
  if (record.status === "approved") {
    const editRoleErr = requireRole(auth.user, "SupervisorGeneral");
    if (editRoleErr)
      return errorResponse(editRoleErr.error, editRoleErr.status);
  }

  // 权限检查：作者本人 或 DraftWriter 及以上角色
  const isAuthor = record.author_id === auth.user.id;
  const roleErr = requireRole(auth.user, "DraftWriter");

  if (roleErr) {
    return errorResponse("无权修改此记录", 403);
  }
  if (
    requireRole(auth.user, "SupervisorGeneral") &&
    (auth.user.role !== "DraftWriter" ||
      !isAuthor ||
      !["draft", "rejected"].includes(record.status))
  ) {
    return errorResponse("只能修改本人草稿或退回稿件", 403);
  }

  // DraftWriter 只能修改自己的草稿
  if (
    isAuthor &&
    auth.user.role === "DraftWriter" &&
    record.status !== "draft" &&
    record.status !== "rejected"
  ) {
    return errorResponse("只能修改草稿或已退回的稿件", 403);
  }

  const expected = recordExpectedRevision(
    request,
    record,
    auth.credentialType === "plugin" || request.headers.has("Idempotency-Key"),
  );
  if (expected.response) return expected.response;
  if (expected.value !== Number(record.revision))
    return revisionConflict(record.revision);

  const body = await parseBody(request);
  if (!body) return errorResponse("请求体无效", 400);

  let relation;
  if (Object.hasOwn(body, "related_character_ids")) {
    relation = await validateRelatedCharacters(
      env.DB,
      body.related_character_ids,
    );
    if (relation.error) return errorResponse(relation.error, 400);
  }

  // Reviewer 不可直接编辑正文
  if (
    auth.user.role === "Reviewer" &&
    body.content &&
    body.content !== record.content
  ) {
    return errorResponse("审定委员不可直接修改正文", 403);
  }

  const title = body.title !== undefined ? body.title : record.title;
  const grade = body.grade !== undefined ? body.grade : record.grade;
  const content = body.content !== undefined ? body.content : record.content;
  const honorific =
    body.honorific !== undefined ? body.honorific : record.honorific;
  const notes = body.notes !== undefined ? body.notes : record.notes;
  const date = body.date !== undefined ? body.date : record.date;
  const type = body.type !== undefined ? body.type : record.type;
  const accessLevel =
    body.accessLevel !== undefined
      ? Number(body.accessLevel)
      : Number(record.access_level || 0);
  if (!Number.isInteger(accessLevel) || accessLevel < 0 || accessLevel > 6)
    return errorResponse("访问等级无效", 400);
  const restrictedAccessError = restrictedRecordAccessError(env, accessLevel);
  if (restrictedAccessError) return restrictedAccessError;
  if (
    accessLevel !== Number(record.access_level || 0) &&
    requireRole(auth.user, "SupervisorGeneral")
  )
    return errorResponse("无权调整访问等级", 403);
  const targetAccessError = requireRecordAccessLevel(
    auth.user,
    accessLevel,
    request,
  );
  if (targetAccessError)
    return errorResponse(targetAccessError.error, targetAccessError.status);

  const status = body.status !== undefined ? body.status : record.status;

  // 状态变更校验
  if (status !== record.status) {
    if (
      status !== "pending_review" ||
      !isAuthor ||
      !["draft", "rejected"].includes(record.status)
    ) {
      return errorResponse("审核状态须通过对应的审核流程变更", 403);
    }
    const allowedStatuses = ["draft", "pending_review", "approved", "rejected"];
    if (!allowedStatuses.includes(status)) {
      return errorResponse("状态值无效", 400);
    }
    // DraftWriter 只能变更为 draft 或 pending_review 喵
    if (
      isAuthor &&
      auth.user.role === "DraftWriter" &&
      !["draft", "pending_review"].includes(status)
    ) {
      return errorResponse("无权设置该状态", 403);
    }
  }

  const formalChange =
    record.status === "approved" &&
    (accessLevel < Number(record.access_level || 0) ||
      title !== record.title ||
      grade !== record.grade ||
      content !== record.content ||
      honorific !== record.honorific ||
      notes !== record.notes ||
      date !== record.date ||
      type !== record.type ||
      (relation && relation.value !== record.related_character_ids));
  const governance = formalChange
    ? await governanceMutation(
        request,
        env,
        auth,
        "records",
        record,
        "revise",
        body,
      )
    : null;
  if (governance?.response) return governance.response;
  const fields = [
    title,
    grade,
    content,
    honorific,
    notes,
    date,
    type,
    status,
    accessLevel,
  ];
  const mutationToken = crypto.randomUUID();
  let sql =
    "UPDATE records SET title=?, grade=?, content=?, honorific=?, notes=?, date=?, type=?, status=?, access_level=?";
  if (relation) {
    sql += ", related_character_ids=?";
    fields.push(relation.value);
  }
  sql += `, revision=revision+1, last_mutation_token=?, updated_at=datetime('now') WHERE id=? AND revision=?
    AND EXISTS (SELECT 1 FROM record_versions WHERE record_id=? AND is_original=1)`;
  if (governance) sql += " AND " + governance.sql;
  const originalChanged =
    content !== record.content ||
    notes !== record.notes ||
    honorific !== record.honorific ||
    accessLevel !== Number(record.access_level || 0) ||
    status !== record.status;
  const updateStatements = [
    ...(governance ? [governance.statement] : []),
    env.DB.prepare(sql).bind(
      ...fields,
      mutationToken,
      recordId,
      expected.value,
      recordId,
      ...(governance?.args || []),
    ),
  ];
  if (originalChanged) {
    updateStatements.push(
      env.DB.prepare(
        `UPDATE record_versions SET body=?, notes=?, commentary=?, access_level=?,
      status=?, revision=revision+1, updated_at=datetime('now') WHERE record_id=? AND is_original=1
      AND EXISTS (SELECT 1 FROM records WHERE id=? AND last_mutation_token=?)`,
      ).bind(
        content || "",
        notes || "",
        honorific || "",
        accessLevel,
        status === "approved" ? "published" : "draft",
        recordId,
        recordId,
        mutationToken,
      ),
    );
  }
  if (accessLevel !== Number(record.access_level || 0)) {
    updateStatements.push(
      env.DB.prepare(
        `UPDATE record_versions SET access_level=MAX(access_level, ?)
      WHERE record_id=? AND is_original=0 AND EXISTS (SELECT 1 FROM records WHERE id=? AND last_mutation_token=?)`,
      ).bind(accessLevel, recordId, recordId, mutationToken),
    );
  }
  updateStatements.push(
    env.DB.prepare(
      `INSERT INTO audit_logs (user_id, action, target_type, target_id, details)
    SELECT ?, 'update_record', 'record', ?, ? WHERE EXISTS (SELECT 1 FROM records WHERE id=? AND last_mutation_token=?)`,
    ).bind(
      auth.user.id,
      recordId,
      governance
        ? `依治理事项 ${governance.id} 执行正式修订`
        : `更新史事「${title}」`,
      recordId,
      mutationToken,
    ),
  );
  if (accessLevel !== Number(record.access_level || 0)) {
    updateStatements.push(
      env.DB.prepare(
        `INSERT INTO audit_logs (user_id, action, target_type, target_id, details)
      SELECT ?, 'change_access_level', 'record', ?, ? WHERE EXISTS (SELECT 1 FROM records WHERE id=? AND last_mutation_token=?)`,
      ).bind(
        auth.user.id,
        recordId,
        `访问等级 ${Number(record.access_level || 0)} → ${accessLevel}`,
        recordId,
        mutationToken,
      ),
    );
  }
  if (status === "pending_review" && status !== record.status) {
    updateStatements.push(
      env.DB.prepare(
        `INSERT INTO audit_logs (user_id, action, target_type, target_id, details)
      SELECT ?, 'submit_review', 'record', ?, ? WHERE EXISTS (SELECT 1 FROM records WHERE id=? AND last_mutation_token=?)`,
      ).bind(
        auth.user.id,
        recordId,
        `提交审核「${title}」`,
        recordId,
        mutationToken,
      ),
    );
  }

  updateStatements.push(
    env.DB.prepare(
      `UPDATE editorial_governance SET status='stale',changes_json=NULL,reason='原目标修订已经变化',decision_reference=NULL,revision=revision+1 WHERE status IN ('pending','approved') AND ((target_type='record' AND target_id=?) OR (target_type='record_version' AND target_id IN (SELECT id FROM record_versions WHERE record_id=?))) AND EXISTS (SELECT 1 FROM records WHERE id=? AND last_mutation_token=?)`,
    ).bind(recordId, recordId, recordId, mutationToken),
  );
  const results = await env.DB.batch(updateStatements);
  if (Number(results[governance ? 1 : 0].meta?.changes || 0) !== 1) {
    const latest = await env.DB.prepare(
      "SELECT revision FROM records WHERE id=?",
    )
      .bind(recordId)
      .first();
    return revisionConflict(latest?.revision);
  }

  return jsonResponse({
    message: "更新成功",
    revision: expected.value + 1,
    ...(governance ? { governance_id: governance.id } : {}),
  });
}

/** DELETE /api/records/:id —— 删除史事 */
export async function handleDeleteRecord(request, env, recordId) {
  const auth = await withAuth(request, env);
  if (auth.error) return errorResponse(auth.error, auth.status);

  const roleErr = requireRole(auth.user, "SupervisorGeneral");
  if (roleErr) return errorResponse(roleErr.error, roleErr.status);

  const record = await env.DB.prepare("SELECT * FROM records WHERE id = ?")
    .bind(recordId)
    .first();
  if (!record) return errorResponse("记录不存在", 404);
  const accessError = requireRecordAccessLevel(
    auth.user,
    Number(record.access_level || 0),
    request,
  );
  if (accessError) return errorResponse(accessError.error, accessError.status);
  const expected = recordExpectedRevision(
    request,
    record,
    auth.credentialType === "plugin" || request.headers.has("Idempotency-Key"),
  );
  if (expected.response) return expected.response;
  if (expected.value !== Number(record.revision))
    return revisionConflict(record.revision);

  const governance =
    record.status === "approved"
      ? await governanceMutation(
          request,
          env,
          auth,
          "records",
          record,
          "delete",
          (await parseBody(request)) || {},
        )
      : null;
  if (governance?.response) return governance.response;
  const actorId = auth.user.id;
  const revision = expected.value;
  const mutationGate =
    "EXISTS (SELECT 1 FROM records WHERE id=? AND revision=?)" +
    (governance ? " AND " + governance.sql : "");
  const mutationArgs = governance?.args || [];
  const statements = [
    ...(governance ? [governance.statement] : []),
    env.DB.prepare(
      `INSERT INTO biography_revisions (biography_id, editor_user_id, editor_kind, snapshot)
      SELECT b.id, ?, 'committee', json_object('characterId', b.character_id, 'title', b.title, 'body', b.body,
        'relatedRecordIds', json(b.related_record_ids), 'accessLevel', b.access_level, 'status', b.status)
      FROM biographies b WHERE b.deleted_at IS NULL AND json_valid(b.related_record_ids)
        AND EXISTS (SELECT 1 FROM json_each(b.related_record_ids) WHERE CAST(value AS INTEGER)=?)
        AND ${mutationGate} AND ?=0`,
    ).bind(
      actorId,
      recordId,
      recordId,
      revision,
      ...mutationArgs,
      governance ? 1 : 0,
    ),
    env.DB.prepare(
      `UPDATE biographies AS b SET related_record_ids=(
        SELECT json_group_array(value) FROM json_each(b.related_record_ids) WHERE CAST(value AS INTEGER)<>?),
        revision=revision+1, updated_at=datetime('now')
      WHERE b.deleted_at IS NULL AND json_valid(b.related_record_ids)
        AND EXISTS (SELECT 1 FROM json_each(b.related_record_ids) WHERE CAST(value AS INTEGER)=?)
        AND ${mutationGate}`,
    ).bind(recordId, recordId, recordId, revision, ...mutationArgs),
    env.DB.prepare(
      `UPDATE committee_history AS h SET related_record_ids=(
        SELECT json_group_array(value) FROM json_each(h.related_record_ids) WHERE CAST(value AS INTEGER)<>?),
        revision=revision+1, updated_at=datetime('now')
      WHERE h.deleted_at IS NULL AND json_valid(h.related_record_ids)
        AND EXISTS (SELECT 1 FROM json_each(h.related_record_ids) WHERE CAST(value AS INTEGER)=?)
        AND ${mutationGate}`,
    ).bind(recordId, recordId, recordId, revision, ...mutationArgs),
    env.DB.prepare(
      `UPDATE commemorations AS c SET related_record_ids=(
        SELECT json_group_array(value) FROM json_each(c.related_record_ids) WHERE CAST(value AS INTEGER)<>?),
        revision=revision+1, updated_at=datetime('now')
      WHERE c.deleted_at IS NULL AND json_valid(c.related_record_ids)
        AND EXISTS (SELECT 1 FROM json_each(c.related_record_ids) WHERE CAST(value AS INTEGER)=?)
        AND ${mutationGate}`,
    ).bind(recordId, recordId, recordId, revision, ...mutationArgs),
    env.DB.prepare(
      `INSERT INTO audit_logs (user_id, action, target_type, target_id, details)
      SELECT ?, 'remove_deleted_record_from_topic', 'topic', tr.topic_id, ? FROM topic_records tr
      WHERE tr.record_id=? AND ${mutationGate}`,
    ).bind(
      actorId,
      governance
        ? "依正式删除决定清理专题关联"
        : `删除史事「${record.title}」后清除专题关联`,
      recordId,
      recordId,
      revision,
      ...mutationArgs,
    ),
    env.DB.prepare(
      `UPDATE topics SET revision=revision+1, updated_at=datetime('now')
      WHERE deleted_at IS NULL AND id IN (SELECT topic_id FROM topic_records WHERE record_id=?) AND ${mutationGate}`,
    ).bind(recordId, recordId, revision, ...mutationArgs),
    env.DB.prepare(
      `DELETE FROM topic_records WHERE record_id=? AND ${mutationGate}`,
    ).bind(recordId, recordId, revision, ...mutationArgs),
    env.DB.prepare(
      `UPDATE timeline_entries SET removed_at=datetime('now'), revision=revision+1
      WHERE source_type='record' AND source_id=? AND removed_at IS NULL AND ${mutationGate}`,
    ).bind(recordId, recordId, revision, ...mutationArgs),
    env.DB.prepare(
      `DELETE FROM record_relations WHERE (source_record_id=? OR target_record_id=?) AND ${mutationGate}`,
    ).bind(recordId, recordId, recordId, revision, ...mutationArgs),
    env.DB.prepare(
      `DELETE FROM record_default_versions WHERE record_id=? AND ${mutationGate}`,
    ).bind(recordId, recordId, revision, ...mutationArgs),
    ...(governance
      ? [
          env.DB.prepare(
            `UPDATE editorial_governance SET changes_json=NULL,decision_reference=NULL,reason='原史事依法删除',status=CASE WHEN status IN ('pending','approved','follow_up_pending') THEN 'stale' ELSE status END WHERE target_type='record_version' AND target_id IN (SELECT id FROM record_versions WHERE record_id=?) AND ${mutationGate}`,
          ).bind(recordId, recordId, revision, ...mutationArgs),
        ]
      : []),
    env.DB.prepare(
      `DELETE FROM record_versions WHERE record_id=? AND ${mutationGate}`,
    ).bind(recordId, recordId, revision, ...mutationArgs),
    env.DB.prepare(
      `DELETE FROM records WHERE id=? AND revision=? AND ${mutationGate}`,
    ).bind(recordId, revision, recordId, revision, ...mutationArgs),
    env.DB.prepare(
      `INSERT INTO audit_logs (user_id, action, target_type, target_id, details)
      SELECT ?, 'delete_record', 'record', ?, ? WHERE changes()=1`,
    ).bind(
      actorId,
      recordId,
      governance
        ? `依治理事项 ${governance.id} 完成删除与关联清理`
        : `删除史事「${record.title}」并清理版本及关联`,
    ),
    ...(governance
      ? [
          env.DB.prepare(
            "UPDATE editorial_governance SET changes_json=NULL,decision_reference=NULL,reason=CASE WHEN id=? THEN '依法删除：原理由不另存' ELSE '原史事已删除' END,status=CASE WHEN status IN ('pending','approved','follow_up_pending') THEN 'stale' ELSE status END WHERE target_type='record' AND target_id=? AND NOT EXISTS(SELECT 1 FROM records WHERE id=?)",
          ).bind(governance.id, recordId, recordId),
        ]
      : []),
  ];
  const results = await env.DB.batch(statements);
  if (Number(results[governance ? 13 : 11].meta?.changes || 0) !== 1) {
    const latest = await env.DB.prepare(
      "SELECT revision FROM records WHERE id=?",
    )
      .bind(recordId)
      .first();
    return revisionConflict(latest?.revision);
  }
  return jsonResponse({
    message: "删除成功",
    id: recordId,
    deleted: true,
    revision,
  });
}

/** POST /api/records/:id/submit-review —— 提交审核 */
export async function handleSubmitReview(request, env, recordId) {
  const auth = await withAuth(request, env);
  if (auth.error) return errorResponse(auth.error, auth.status);

  const roleErr = requireRole(auth.user, "DraftWriter");
  if (roleErr) return errorResponse(roleErr.error, roleErr.status);

  const record = await env.DB.prepare("SELECT * FROM records WHERE id = ?")
    .bind(recordId)
    .first();
  if (!record) return errorResponse("记录不存在", 404);
  const accessError = requireRecordAccessLevel(
    auth.user,
    Number(record.access_level || 0),
    request,
  );
  if (accessError) return errorResponse(accessError.error, accessError.status);
  if (record.author_id !== auth.user.id)
    return errorResponse("只能提交自己的稿件", 403);
  if (record.status !== "draft" && record.status !== "rejected") {
    return errorResponse("只能提交草稿或已退回的稿件", 400);
  }
  const expected = recordExpectedRevision(
    request,
    record,
    auth.credentialType === "plugin" || request.headers.has("Idempotency-Key"),
  );
  if (expected.response) return expected.response;
  if (expected.value !== Number(record.revision))
    return revisionConflict(record.revision);
  const results = await env.DB.batch([
    env.DB.prepare(
      `UPDATE records SET status='pending_review', revision=revision+1, updated_at=datetime('now')
      WHERE id=? AND revision=? AND EXISTS (SELECT 1 FROM record_versions WHERE record_id=? AND is_original=1)`,
    ).bind(recordId, expected.value, recordId),
    env.DB.prepare(
      `INSERT INTO audit_logs (user_id, action, target_type, target_id, details)
      SELECT ?, 'submit_review', 'record', ?, ? WHERE EXISTS (SELECT 1 FROM records WHERE id=? AND revision=?)`,
    ).bind(
      auth.user.id,
      recordId,
      `提交审核「${record.title}」`,
      recordId,
      expected.value + 1,
    ),
  ]);
  if (Number(results[0].meta?.changes || 0) !== 1) {
    const latest = await env.DB.prepare(
      "SELECT revision FROM records WHERE id=?",
    )
      .bind(recordId)
      .first();
    return revisionConflict(latest?.revision);
  }
  return jsonResponse({ message: "已提交审核", revision: expected.value + 1 });
}

/** POST /api/records/:id/review —— 审核稿件 */
export async function handleReview(request, env, recordId) {
  const auth = await withAuth(request, env);
  if (auth.error) return errorResponse(auth.error, auth.status);

  const roleErr = requireRole(auth.user, "Reviewer");
  if (roleErr) return errorResponse(roleErr.error, roleErr.status);

  const record = await env.DB.prepare("SELECT * FROM records WHERE id = ?")
    .bind(recordId)
    .first();
  if (!record) return errorResponse("记录不存在", 404);
  const accessError = requireRecordAccessLevel(
    auth.user,
    Number(record.access_level || 0),
    request,
  );
  if (accessError) return errorResponse(accessError.error, accessError.status);
  if (record.status !== "pending_review")
    return errorResponse("该稿件不在待审核状态", 400);
  if (record.author_id === auth.user.id)
    return errorResponse("不能审核自己提交的稿件", 403);

  const expected = recordExpectedRevision(
    request,
    record,
    auth.credentialType === "plugin" || request.headers.has("Idempotency-Key"),
  );
  if (expected.response) return expected.response;
  if (expected.value !== Number(record.revision))
    return revisionConflict(record.revision);

  const body = await parseBody(request);
  if (!body || !body.action || !["approve", "reject"].includes(body.action)) {
    return errorResponse("请指定审核动作：approve 或 reject", 400);
  }

  const separated = publicationSeparated(env);
  if (
    separated &&
    body.action === "approve" &&
    typeof body.major_dispute !== "boolean"
  )
    return errorResponse("须明确是否涉及重大争议", 400);
  const existing = await env.DB.prepare(
    "SELECT 1 FROM record_publication_reviews WHERE record_id=? AND review_revision=? AND reviewer_id IS NOT NULL AND published_at IS NULL",
  )
    .bind(recordId, expected.value)
    .first();
  if (existing) return errorResponse("已审核通过，待正式收录", 409);
  const newStatus =
    body.action === "approve"
      ? separated
        ? "pending_review"
        : "approved"
      : "rejected";
  const reviewToken = crypto.randomUUID();
  const reviewGuard = separated
    ? await actorGate(request, auth.user, [
        "Reviewer",
        "SupervisorGeneral",
        "DeputySupervisor",
        "Chairperson",
        "ExecutiveDeputyChair",
      ])
    : null;
  const reviewStatements = [
    env.DB.prepare(
      `UPDATE records SET status=?, reviewer_id=?, review_comment=?, revision=revision+1,last_mutation_token=?, updated_at=datetime('now')
      WHERE id=? AND revision=? AND status='pending_review' AND author_id<>? AND EXISTS (SELECT 1 FROM record_versions WHERE record_id=? AND is_original=1)${reviewGuard ? " AND " + reviewGuard.sql : ""}`,
    ).bind(
      newStatus,
      auth.user.id,
      body.comment || "",
      reviewToken,
      recordId,
      expected.value,
      auth.user.id,
      recordId,
      ...(reviewGuard?.args || []),
    ),
  ];
  if (separated && body.action === "approve")
    reviewStatements.push(
      env.DB.prepare(
        "INSERT INTO record_publication_reviews(record_id,reviewer_id,review_revision,major_dispute) SELECT ?,?,?,? WHERE changes()=1 ON CONFLICT(record_id) DO UPDATE SET reviewer_id=excluded.reviewer_id,review_revision=excluded.review_revision,major_dispute=excluded.major_dispute,reviewed_at=datetime('now'),published_at=NULL,published_by=NULL,published_revision=NULL,decision_reference=NULL,decision_reference_sha256=NULL,collective_confirmed=NULL,policy_reference_sha256=NULL",
      ).bind(
        recordId,
        auth.user.id,
        expected.value + 1,
        Number(body.major_dispute),
      ),
    );
  if (newStatus === "approved") {
    reviewStatements.push(
      env.DB.prepare(
        `UPDATE record_versions SET status='published', revision=revision+1,
      updated_at=datetime('now') WHERE record_id=? AND is_original=1 AND status='draft'
        AND EXISTS (SELECT 1 FROM records WHERE id=? AND last_mutation_token=?)`,
      ).bind(recordId, recordId, reviewToken),
    );
  }
  reviewStatements.push(
    env.DB.prepare(
      `INSERT INTO audit_logs (user_id, action, target_type, target_id, details)
    SELECT ?, ?, 'record', ?, ? WHERE EXISTS (SELECT 1 FROM records WHERE id=? AND last_mutation_token=?)`,
    ).bind(
      auth.user.id,
      body.action === "approve" ? "approve_record" : "reject_record",
      recordId,
      `${body.action === "approve" ? "通过" : "驳回"}「${record.title}」${body.comment ? "：" + body.comment : ""}`,
      recordId,
      reviewToken,
    ),
  );
  const results = await env.DB.batch(reviewStatements);
  if (Number(results[0].meta?.changes || 0) !== 1) {
    const latest = await env.DB.prepare(
      "SELECT revision FROM records WHERE id=?",
    )
      .bind(recordId)
      .first();
    return revisionConflict(latest?.revision);
  }

  return jsonResponse({
    message:
      body.action === "approve"
        ? separated
          ? "审核通过，待正式收录"
          : "审核通过，已自动发布"
        : "已驳回，稿件退回执笔委员",
    status: newStatus,
    ...(separated && body.action === "approve"
      ? {
          publication_review: {
            reviewer_id: auth.user.id,
            review_revision: expected.value + 1,
            major_dispute: body.major_dispute,
            can_publish: publicationAllowed(env, auth),
          },
        }
      : {}),
    revision: expected.value + 1,
  });
}

// Separate recent-authentication purpose for formal publication only. The
// preflight runs before the normal idempotency reservation; the handler checks
// again and binds the proven session to the original atomic business gate.
async function publicationAuthentication(request, env, auth) {
  if (!(await centralSessionActive(env))) return { auth: null };
  const recent = await requireRecentAuthentication(request, env, "publication");
  if (
    recent.error ||
    !auth.session ||
    recent.session.id !== auth.session.id ||
    recent.user.id !== auth.user.id
  ) {
    return {
      response: jsonResponse(
        {
          error: "正式发布需要近期身份确认",
          code: "REAUTH_REQUIRED",
          purpose: "publication",
        },
        401,
      ),
    };
  }
  return { auth: recent };
}

/** Separate formal inclusion; never invent a policy or publish through a plugin. */
async function handlePublish(request, env, recordId) {
  const auth = await withAuth(request, env);
  if (auth.error) return errorResponse(auth.error, auth.status);
  if (!publicationAllowed(env, auth))
    return errorResponse("未获得正式收录发布授权", 403);
  const recent = await publicationAuthentication(request, env, auth);
  if (recent.response) return recent.response;
  const row = await env.DB.prepare("SELECT * FROM records WHERE id=?")
    .bind(recordId)
    .first();
  if (
    !row ||
    requireRecordAccessLevel(auth.user, Number(row.access_level), request)
  )
    return errorResponse("稿件不存在或不可访问", 404);
  const expected = expectedRevision(request);
  if (expected.response) return expected.response;
  if (expected.value !== row.revision) return revisionConflict(row.revision);
  const review = await env.DB.prepare(
    "SELECT * FROM record_publication_reviews WHERE record_id=? AND review_revision=? AND published_at IS NULL",
  )
    .bind(recordId, row.revision)
    .first();
  if (
    row.status !== "pending_review" ||
    !review ||
    review.reviewer_id !== row.reviewer_id ||
    review.reviewer_id == null
  )
    return errorResponse("未审核通过或审定已失效", 409);
  const body = await parseBody(request);
  if (
    !body ||
    body.publication_confirmed !== true ||
    typeof body.collective_confirmed !== "boolean" ||
    typeof body.decision_reference !== "string" ||
    !body.decision_reference.trim() ||
    body.decision_reference.length > 500 ||
    /[\x00-\x1f\x7f]/.test(body.decision_reference)
  )
    return errorResponse("须如实确认正式收录依据", 400);
  if (review.major_dispute && !body.collective_confirmed)
    return errorResponse("重大争议必须实际集体审议", 409);
  const g = await actorGate(request, auth.user, publicationRoles(env));
  if (recent.auth) {
    const { session, user } = recent.auth;
    g.sql += ` AND EXISTS(SELECT 1 FROM auth_sessions s JOIN users u ON u.id=s.user_id WHERE s.id=? AND u.id=? AND u.is_active=1 AND u.deleted_at IS NULL AND s.session_epoch=u.session_epoch AND u.session_epoch=? AND u.role=? AND s.revoked_at IS NULL AND s.expires_at>CAST(strftime('%s','now') AS INTEGER) AND s.idle_expires_at>CAST(strftime('%s','now') AS INTEGER) AND s.assurance=? AND s.recent_auth_purpose='publication' AND s.recent_auth_at=? AND s.recent_auth_at>=CAST(strftime('%s','now') AS INTEGER)-300 AND s.recent_auth_assurance=? AND (?=0 OR u.role='user' OR (s.assurance='phishing_resistant' AND s.recent_auth_assurance='phishing_resistant')) AND ((s.assurance<>'single' AND s.recent_auth_assurance<>'single') OR NOT EXISTS(SELECT 1 FROM auth_totp WHERE user_id=u.id AND revoked_at IS NULL)))`;
    g.args.push(
      session.id,
      user.id,
      user.session_epoch,
      user.role,
      session.assurance,
      session.recentAuthAt,
      session.recentAuthAssurance,
      Number(env.AUTH_REQUIRE_STAFF_STRONG_AUTH === "true"),
    );
  }
  const token = crypto.randomUUID();
  const results = await env.DB.batch([
    env.DB.prepare(
      `UPDATE records SET status='approved',revision=revision+1,last_mutation_token=?,updated_at=datetime('now') WHERE id=? AND revision=? AND status='pending_review' AND EXISTS(SELECT 1 FROM record_publication_reviews p WHERE p.record_id=records.id AND p.review_revision=records.revision AND p.reviewer_id=records.reviewer_id AND p.published_at IS NULL AND (p.major_dispute=0 OR ?=1)) AND EXISTS(SELECT 1 FROM record_versions WHERE record_id=? AND is_original=1 AND status='draft') AND ${g.sql}`,
    ).bind(
      token,
      recordId,
      row.revision,
      Number(body.collective_confirmed),
      recordId,
      ...g.args,
    ),
    env.DB.prepare(
      "UPDATE record_versions SET status='published',revision=revision+1,updated_at=datetime('now') WHERE record_id=? AND is_original=1 AND status='draft' AND EXISTS(SELECT 1 FROM records WHERE id=? AND last_mutation_token=?)",
    ).bind(recordId, recordId, token),
    env.DB.prepare(
      "UPDATE record_publication_reviews SET published_by=?,published_at=datetime('now'),published_revision=?,decision_reference=?,decision_reference_sha256=?,collective_confirmed=?,policy_reference_sha256=? WHERE record_id=? AND review_revision=? AND EXISTS(SELECT 1 FROM records WHERE id=? AND last_mutation_token=?)",
    ).bind(
      auth.user.id,
      row.revision + 1,
      body.decision_reference.trim(),
      await hashReference(body.decision_reference.trim()),
      Number(body.collective_confirmed),
      await hashReference(env.EDITORIAL_PUBLICATION_POLICY_REFERENCE.trim()),
      recordId,
      row.revision,
      recordId,
      token,
    ),
    env.DB.prepare(
      "INSERT INTO audit_logs(user_id,action,target_type,target_id,details) SELECT ?,'publish_record','record',?,'依正式收录程序发布' WHERE EXISTS(SELECT 1 FROM records WHERE id=? AND last_mutation_token=?)",
    ).bind(auth.user.id, recordId, recordId, token),
  ]);
  if (results[0].meta.changes !== 1)
    return errorResponse("稿件、审定或授权已变化", 409);
  return jsonResponse({
    message: "已正式收录并发布",
    status: "approved",
    revision: row.revision + 1,
  });
}

/** PUT /api/records/access-level —— 批量调整等级并同步审计与阅读版本下限。 */
export async function handleBulkAccessLevel(request, env) {
  const auth = await withAuth(request, env);
  if (auth.error) return errorResponse(auth.error, auth.status);
  const roleError = requireRole(auth.user, "SupervisorGeneral");
  if (roleError) return errorResponse(roleError.error, roleError.status);
  const body = await parseBody(request);
  const accessLevel = body?.accessLevel;
  const ids = body?.recordIds;
  if (
    !Array.isArray(ids) ||
    ids.length < 1 ||
    ids.length > 250 ||
    ids.some((id) => !Number.isSafeInteger(id) || id < 1) ||
    new Set(ids).size !== ids.length ||
    !Number.isInteger(accessLevel) ||
    accessLevel < 0 ||
    accessLevel > 6
  ) {
    return errorResponse("批量访问等级参数无效", 400);
  }
  const restrictedAccessError = restrictedRecordAccessError(env, accessLevel);
  if (restrictedAccessError) return restrictedAccessError;
  const targetAccessError = requireRecordAccessLevel(
    auth.user,
    accessLevel,
    request,
  );
  if (targetAccessError)
    return errorResponse(targetAccessError.error, targetAccessError.status);
  const { results } = await env.DB.prepare(
    `SELECT id, title, access_level, revision, status FROM records
    WHERE id IN (SELECT value FROM json_each(?)) AND access_level<=?`,
  )
    .bind(JSON.stringify(ids), getRecordAccessLevel(auth.user, request))
    .all();
  if (results.length !== ids.length)
    return errorResponse("部分史事不存在或当前不可访问", 404);
  const changes = results.filter(
    (record) => Number(record.access_level || 0) !== accessLevel,
  );
  if (
    changes.some(
      (record) =>
        record.status === "approved" &&
        accessLevel < Number(record.access_level || 0),
    )
  )
    return errorResponse(
      "扩大已正式史事公开范围须逐项办理治理，不执行整批",
      409,
    );
  if (!changes.length) return jsonResponse({ updated: 0 });
  const token = crypto.randomUUID();
  const statements = [];
  for (const record of changes) {
    statements.push(
      env.DB.prepare(
        `UPDATE records SET access_level=?, revision=revision+1,
      last_mutation_token=?, updated_at=datetime('now') WHERE id=? AND revision=? AND access_level<=?`,
      ).bind(
        accessLevel,
        token,
        record.id,
        record.revision,
        getRecordAccessLevel(auth.user, request),
      ),
    );
    statements.push(
      env.DB.prepare(
        `UPDATE record_versions SET access_level=CASE
      WHEN is_original=1 THEN ? ELSE MAX(access_level, ?) END, revision=revision+1 WHERE record_id=?
      AND EXISTS (SELECT 1 FROM records WHERE id=? AND last_mutation_token=?)`,
      ).bind(accessLevel, accessLevel, record.id, record.id, token),
    );
    statements.push(
      env.DB.prepare(
        `INSERT INTO audit_logs (user_id, action, target_type, target_id, details)
      SELECT ?, 'change_access_level', 'record', ?, ?
      WHERE EXISTS (SELECT 1 FROM records WHERE id=? AND last_mutation_token=?)`,
      ).bind(
        auth.user.id,
        record.id,
        `访问等级 ${Number(record.access_level || 0)} → ${accessLevel}`,
        record.id,
        token,
      ),
    );
  }
  statements.push(
    env.DB.prepare(
      `UPDATE editorial_governance SET status='stale',changes_json=NULL,reason='原目标修订已经变化',decision_reference=NULL,revision=revision+1 WHERE status IN ('pending','approved') AND ((target_type='record' AND target_id IN (SELECT id FROM records WHERE last_mutation_token=?)) OR (target_type='record_version' AND target_id IN (SELECT v.id FROM record_versions v JOIN records r ON r.id=v.record_id WHERE r.last_mutation_token=?)))`,
    ).bind(token, token),
  );
  const applied = await env.DB.batch(statements);
  const updated = changes.filter(
    (_, index) => Number(applied[index * 3]?.meta?.changes || 0) === 1,
  ).length;
  if (updated !== changes.length)
    return errorResponse(
      `已更新 ${updated} 条，其余史事发生修订冲突，请重新读取`,
      409,
    );
  return jsonResponse({ updated });
}

/** 路由分发 */
async function dispatchRecordsRoute(request, env, path) {
  const method = request.method;
  if (path === "/api/records/governance-inbox" && method === "GET")
    return handleGovernanceInbox(request, env);

  if (method === "PUT" && path === "/api/records/access-level")
    return handleBulkAccessLevel(request, env);

  // GET /api/records
  if (method === "GET" && path === "/api/records") {
    return handleListRecords(request, env);
  }
  // POST /api/records
  if (method === "POST" && path === "/api/records") {
    return handleCreateRecord(request, env);
  }

  // /api/records/:id/...
  const idMatch = path.match(/^\/api\/records\/(\d+)(\/.+)?$/);
  if (idMatch) {
    const recordId = parseInt(idMatch[1]);
    const subPath = idMatch[2] || "";

    if (method === "GET" && subPath === "") {
      const view = new URL(request.url).searchParams.get("view");
      if (view !== "reader" && view !== "reader-title")
        return handleGetRecord(request, env, recordId);
      const gate = await readRecordDetailGate(request, env, recordId, true);
      if (gate.response) return gate.response;
      if (gate.record.id !== recordId || gate.record.status !== "approved")
        return errorResponse("史事暂不可访问", 404);
      // Keep both established read gates. Only the final read produces the
      // reader representation, so do not generate a discarded first body.
      return readPublishedRecordReader(
        request,
        env,
        recordId,
        view === "reader-title",
      );
    }
    if (method === "PUT" && subPath === "")
      return handleUpdateRecord(request, env, recordId);
    if (method === "DELETE" && subPath === "")
      return handleDeleteRecord(request, env, recordId);
    if (method === "POST" && subPath === "/submit-review")
      return handleSubmitReview(request, env, recordId);
    if (method === "POST" && subPath === "/review")
      return handleReview(request, env, recordId);
    if (method === "POST" && subPath === "/publish")
      return handlePublish(request, env, recordId);
  }

  return errorResponse("路由不存在", 404);
}

/** 所有史事写操作统一经过当前用户授权、幂等日志和具体路由校验。 */
export async function handleRecordsRoute(request, env, path) {
  const governance = governancePath(path);
  if (governance)
    return handleGovernance(
      request,
      env,
      governance,
      executeIdempotentMutation,
    );
  if (!isRecordMutation(request.method, path))
    return dispatchRecordsRoute(request, env, path);
  const auth = await withAuth(request, env);
  if (auth.error) {
    const deletion =
      request.method === "DELETE" && path.match(/^\/api\/records\/(\d+)$/);
    if (deletion && auth.recentRequired) {
      const response = await approvedRecordDeletionReauthResponse(
        request,
        env,
        auth,
        Number(deletion[1]),
      );
      if (response) return response;
    }
    return errorResponse(auth.error, auth.status);
  }
  if (
    !request.headers.get("Idempotency-Key") ||
    !request.headers.get("If-Match")
  )
    return errorResponse("写操作必须携带 If-Match 与 Idempotency-Key", 428);
  const authorization = await authorizeRecordMutation(request, env, path);
  if (authorization.response) return authorization.response;
  return executeIdempotentMutation(request, env, authorization.user, () =>
    dispatchRecordsRoute(request, env, path),
  );
}
