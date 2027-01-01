import { errorResponse, jsonResponse, parseBody } from "../utils.js";
import {
  withAuth,
  requireRecordAccessLevel,
  requireAccessLevel,
  getRecordAccessLevel,
  getAccessLevel,
} from "../middleware.js";
import { verifiedEditorialRightsDecision } from "./rights.js";

const UUID =
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const leaders = ["Chairperson", "ExecutiveDeputyChair"];
const reviewedRoles = [
  "Reviewer",
  "SupervisorGeneral",
  "DeputySupervisor",
  ...leaders,
];
const managerRoles = ["SupervisorGeneral", "DeputySupervisor", ...leaders];
const targets = {
  records: {
    table: "records",
    kind: "record",
    published: "approved",
    fields: [
      "title",
      "grade",
      "content",
      "honorific",
      "notes",
      "date",
      "type",
      "status",
      "accessLevel",
      "related_character_ids",
    ],
  },
  "record-versions": {
    table: "record_versions",
    kind: "record_version",
    published: "published",
    fields: [
      "name",
      "body",
      "notes",
      "commentary",
      "sortOrder",
      "accessLevel",
      "status",
    ],
  },
  "committee-history": {
    table: "committee_history",
    kind: "committee_history",
    published: "published",
    fields: [
      "title",
      "body",
      "eventDate",
      "notes",
      "commentary",
      "relatedRecordIds",
      "relatedCharacterIds",
      "accessLevel",
      "status",
    ],
  },
};
const obj = (x) => x && typeof x === "object" && !Array.isArray(x);
const text = (x, max) =>
  typeof x === "string" &&
  x.trim() &&
  x.length <= max &&
  !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(x);
const stable = (x) =>
  Array.isArray(x)
    ? x.map(stable)
    : obj(x)
      ? Object.fromEntries(
          Object.keys(x)
            .sort()
            .map((k) => [k, stable(x[k])]),
        )
      : x;
const digest = async (x) =>
  [
    ...new Uint8Array(
      await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(JSON.stringify(stable(x))),
      ),
    ),
  ]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
const no = () => errorResponse("目标或治理事项不存在，或无权访问", 404);
const needs = () =>
  errorResponse(
    "正式入史内容须先完成治理审定；紧急修订须主任或常务副主任真实确认",
    409,
  );
const exactRole = (u, roles) => roles.includes(u?.role);
export function governancePath(path) {
  const m = path.match(
    /^\/api\/(records|committee-history|record-versions)\/(\d+)\/governance(?:\/([a-f0-9-]{36})\/(review|follow-up))?$/i,
  );
  return m &&
    Number.isSafeInteger(Number(m[2])) &&
    Number(m[2]) > 0 &&
    (!m[3] || UUID.test(m[3]))
    ? {
        target: targets[m[1].toLowerCase()],
        id: Number(m[2]),
        requestId: m[3]?.toLowerCase() ?? null,
        action: m[4]?.toLowerCase() ?? null,
      }
    : null;
}
function revision(request) {
  const m = request.headers.get("If-Match")?.match(/^"(\d+)"$/);
  return m && Number.isSafeInteger(Number(m[1])) ? Number(m[1]) : null;
}
function validChanges(target, operation, changes) {
  if (
    !obj(changes) ||
    Object.keys(changes).some((k) => !target.fields.includes(k)) ||
    JSON.stringify(changes).length > 150000
  )
    return false;
  if (operation === "delete") return Object.keys(changes).length === 0;
  if (operation === "publish")
    return (
      target.kind !== "record" &&
      Object.keys(changes).length === 1 &&
      changes.status === "published"
    );
  return Object.keys(changes).length > 0;
}
function safeChanges(body) {
  const changes = { ...(body || {}) };
  delete changes.governance;
  delete changes.governance_request_id;
  delete changes.rights_case_id;
  return changes;
}
async function current(db, target, id) {
  if (target.kind === "record_version")
    return db
      .prepare(
        "SELECT v.*,r.author_id,r.access_level AS parent_access_level,r.status AS parent_status FROM record_versions v JOIN records r ON r.id=v.record_id WHERE v.id=? AND v.is_original=0",
      )
      .bind(id)
      .first();
  return db
    .prepare(
      `SELECT * FROM ${target.table} WHERE id=?${target.kind === "committee_history" ? " AND deleted_at IS NULL" : ""}`,
    )
    .bind(id)
    .first();
}
function allowedRead(target, u, row, request) {
  return target.kind === "record" || target.kind === "record_version"
    ? !requireRecordAccessLevel(
        u,
        Math.max(
          Number(row.access_level || 0),
          Number(row.parent_access_level || 0),
        ),
        request,
      )
    : !requireAccessLevel(u, Number(row.access_level || 0));
}
function targetGate(target, original = true) {
  return `EXISTS(SELECT 1 FROM ${target.table} t WHERE t.id=? AND t.revision=?${target.kind === "committee_history" ? " AND t.deleted_at IS NULL" : ""}${target.kind === "record_version" ? " AND t.is_original=0 AND EXISTS(SELECT 1 FROM records r WHERE r.id=t.record_id)" : ""}${original && target.kind === "record" ? " AND EXISTS(SELECT 1 FROM record_versions v WHERE v.record_id=t.id AND v.is_original=1)" : ""})`;
}
export async function actorGate(request, u, roles) {
  const token = request.headers.get("Authorization")?.slice(7) || "";
  const tokenHash = [
    ...new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)),
    ),
  ]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return {
    sql: "EXISTS(SELECT 1 FROM users u WHERE u.id=? AND u.is_active=1 AND u.session_epoch=? AND u.role=? AND u.access_level=? AND u.roster_exam_no IS ? AND u.role IN (SELECT value FROM json_each(?))) AND NOT EXISTS(SELECT 1 FROM revoked_session_tokens WHERE token_hash=?)",
    args: [
      u.id,
      u.session_epoch ?? 0,
      u.role,
      u.access_level,
      u.roster_exam_no ?? null,
      JSON.stringify(roles),
      tokenHash,
    ],
  };
}
function projection(row, live, liveHash) {
  const {
    changes_json,
    base_sha256,
    changes_sha256,
    execution_token,
    reason_sha256,
    decision_reference_sha256,
    ...safe
  } = row;
  const stale =
    ["pending", "approved"].includes(row.status) &&
    (row.base_revision !== Number(live.revision) || base_sha256 !== liveHash);
  return {
    ...safe,
    ...(stale
      ? {
          status: "stale",
          reason: "原目标修订已经变化",
          decision_reference: null,
        }
      : {}),
    execution_sha256: row.execution_revision == null ? null : changes_sha256,
    major_dispute: !!row.major_dispute,
    changes: !stale && changes_json ? JSON.parse(changes_json) : null,
  };
}
function receipt(row) {
  return {
    id: row.id,
    operation: row.operation,
    status: row.status,
    base_revision: row.base_revision,
    revision: row.revision,
  };
}
async function listing(env, target, id, u, live) {
  const liveHash = await digest(live);
  return (
    await env.DB.prepare(
      "SELECT * FROM editorial_governance WHERE target_type=? AND target_id=? AND (?=1 OR requester_id=?) ORDER BY created_at DESC,id DESC LIMIT 100",
    )
      .bind(target.kind, id, Number(exactRole(u, reviewedRoles)), u.id)
      .all()
  ).results.map((row) => projection(row, live, liveHash));
}
// Central governance inbox uses the exact existing reviewer and target-read
// authority. It never executes a requested change or upgrades the caller.
export async function handleGovernanceInbox(request, env) {
  const a = await withAuth(request, env);
  if (a.error) return errorResponse(a.error, a.status);
  const u = a.user;
  if (a.credentialType === "plugin" || !exactRole(u, reviewedRoles))
    return errorResponse("正式审议须获准的本人网站会话", 403);
  const params = new URL(request.url).searchParams;
  const page = Number(params.get("page") ?? "1"),
    pageSize = Number(params.get("pageSize") ?? "20");
  if (
    !Number.isSafeInteger(page) ||
    page < 1 ||
    page > 1000 ||
    !Number.isSafeInteger(pageSize) ||
    pageSize < 1 ||
    pageSize > 50
  )
    return errorResponse("待审议分页参数无效", 400);
  const recordLevel = getRecordAccessLevel(u, request),
    memberLevel = getAccessLevel(u);
  const sql = `SELECT * FROM (
    SELECT g.* FROM editorial_governance g JOIN records r ON r.id=g.target_id AND g.target_type='record'
      WHERE r.access_level<=?
    UNION ALL SELECT g.* FROM editorial_governance g JOIN record_versions v ON v.id=g.target_id AND g.target_type='record_version' JOIN records r ON r.id=v.record_id
      WHERE v.is_original=0 AND v.access_level<=? AND r.access_level<=?
    UNION ALL SELECT g.* FROM editorial_governance g JOIN committee_history c ON c.id=g.target_id AND g.target_type='committee_history'
      WHERE c.deleted_at IS NULL AND c.access_level<=?
  ) AS authorized WHERE status IN ('pending','approved','follow_up_pending')`;
  const binds = [recordLevel, recordLevel, recordLevel, memberLevel];
  const result = await env.DB.batch([
    env.DB.prepare(`SELECT COUNT(*) AS n FROM (${sql})`).bind(...binds),
    env.DB.prepare(
      sql + " ORDER BY created_at DESC,id DESC LIMIT ? OFFSET ?",
    ).bind(...binds, pageSize, (page - 1) * pageSize),
  ]);
  const total = Number(result[0].results[0].n),
    items = [];
  for (const row of result[1].results) {
    const target = Object.values(targets).find(
      (t) => t.kind === row.target_type,
    );
    if (!target) continue;
    const live = await current(env.DB, target, row.target_id);
    if (!live || !allowedRead(target, u, live, request)) continue;
    const item = projection(row, live, await digest(live));
    const independent = row.requester_id !== u.id;
    const canReview =
      independent &&
      (item.status === "pending"
        ? (row.operation !== "publish" || live.author_id !== u.id) &&
          (!(row.operation === "delete" || row.major_dispute) ||
            exactRole(u, leaders))
        : item.status === "follow_up_pending" && row.reviewer_id !== u.id);
    items.push({
      targetType: target.kind,
      targetId: Number(row.target_id),
      title: String(live.title ?? live.name ?? "审议事项"),
      parentRecordId:
        target.kind === "record_version" ? Number(live.record_id) : null,
      currentRevision: Number(live.revision),
      currentAccessLevel: Number(live.access_level || 0),
      canReview,
      item,
    });
  }
  return jsonResponse(
    { items, page, pageSize, total, hasMore: page * pageSize < total },
    200,
    { "Cache-Control": "private, no-store" },
  );
}

async function governanceOperation(request, env, route, a) {
  const { target, id, requestId, action } = route,
    u = a.user,
    row = await current(env.DB, target, id);
  if (!row || !allowedRead(target, u, row, request)) return no();
  const roleAllowed =
    exactRole(u, reviewedRoles) ||
    (row.author_id === u.id && u.role === "DraftWriter");
  if (!roleAllowed) return no();
  if (request.method === "GET" && !requestId)
    return jsonResponse({ items: await listing(env, target, id, u, row) });
  const expected = revision(request);
  if (expected === null)
    return errorResponse("需提交准确 If-Match 修订号", 428);
  const b = await parseBody(request);
  if (!obj(b)) return errorResponse("治理请求格式无效", 400);
  if (request.method === "POST" && !requestId) {
    const operation = b.operation,
      changes = b.changes;
    if (
      !["revise", "delete", "publish"].includes(operation) ||
      !text(b.reason, 500) ||
      typeof b.major_dispute !== "boolean" ||
      !validChanges(target, operation, changes)
    )
      return errorResponse("治理事项或具体改动无效", 400);
    if (expected !== Number(row.revision))
      return errorResponse("目标修订已变化", 409);
    if (operation === "publish") {
      if (
        target.kind === "record" ||
        row.status === "published" ||
        (u.role === "DraftWriter" &&
          (row.author_id !== u.id || row.parent_status === "approved"))
      )
        return errorResponse("仅可提交本人委史稿件或依职责提交待审稿", 403);
    } else if (
      (row.status !== target.published &&
        (target.kind === "record" || row.status !== "withdrawn")) ||
      !exactRole(u, managerRoles)
    )
      return errorResponse("仅现有管理人员申请正式入史内容治理", 403);
    const rid = crypto.randomUUID(),
      g = await actorGate(
        request,
        u,
        operation === "publish"
          ? ["DraftWriter", ...reviewedRoles]
          : managerRoles,
      );
    const result = await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO editorial_governance(id,target_type,target_id,operation,status,base_revision,base_sha256,changes_sha256,changes_json,reason,reason_sha256,major_dispute,requester_id)
       SELECT ?,?,?,?,'pending',?,?,?,?,?,?,?,? WHERE ${targetGate(target, operation !== "delete")} AND ${g.sql}`,
      ).bind(
        rid,
        target.kind,
        id,
        operation,
        expected,
        await digest(row),
        await digest(changes),
        JSON.stringify(changes),
        b.reason.trim(),
        await digest(b.reason.trim()),
        Number(b.major_dispute),
        u.id,
        id,
        expected,
        ...g.args,
      ),
      env.DB.prepare(
        "INSERT INTO audit_logs(user_id,action,target_type,target_id,details) SELECT ?,'editorial_governance_request',?,?,? WHERE changes()=1",
      ).bind(u.id, target.kind, id, rid),
    ]);
    if (!result[0].meta.changes) return errorResponse("目标或会话已变化", 409);
    return jsonResponse(
      receipt(
        await env.DB.prepare("SELECT * FROM editorial_governance WHERE id=?")
          .bind(rid)
          .first(),
      ),
      201,
    );
  }
  if (!requestId || request.method !== "PUT")
    return errorResponse("治理操作不存在", 404);
  const q = await env.DB.prepare(
    "SELECT * FROM editorial_governance WHERE id=? AND target_type=? AND target_id=?",
  )
    .bind(requestId, target.kind, id)
    .first();
  if (!q) return no();
  if (expected !== q.revision) return errorResponse("治理事项修订已变化", 409);
  if (
    !text(b.decision_reference, 500) ||
    b.review_confirmed !== true ||
    typeof b.collective_confirmed !== "boolean"
  )
    return errorResponse("必须记录实际审定依据和明确确认", 400);
  if (action === "review") {
    if (q.status !== "pending" || !["approve", "reject"].includes(b.action))
      return errorResponse("当前治理状态不允许审定", 409);
    if (
      !exactRole(u, reviewedRoles) ||
      q.requester_id === u.id ||
      (q.operation === "publish" && row.author_id === u.id)
    )
      return errorResponse("须独立、获准的审定人员办理", 403);
    if ((q.operation === "delete" || q.major_dispute) && !exactRole(u, leaders))
      return errorResponse("删除或重大争议须负责人核实实际程序", 403);
    if (q.major_dispute && !b.collective_confirmed)
      return errorResponse("重大争议必须确有集体审议", 409);
    if (
      Number(row.revision) !== q.base_revision ||
      q.base_sha256 !== (await digest(row))
    )
      return errorResponse("原目标修订已变化，须重新申请", 409);
    const next = b.action === "approve" ? "approved" : "rejected";
    const roles =
        q.operation === "delete" || q.major_dispute ? leaders : reviewedRoles,
      g = await actorGate(request, u, roles);
    const res = await env.DB.batch([
      env.DB.prepare(
        `UPDATE editorial_governance SET status=?,reviewer_id=?,decision_reference=?,decision_reference_sha256=?,collective_confirmed=?,revision=revision+1,changes_json=CASE WHEN ?='rejected' THEN NULL ELSE changes_json END,updated_at=datetime('now') WHERE id=? AND revision=? AND status='pending' AND requester_id<>? AND ${targetGate(target, q.operation !== "delete")} AND ${g.sql}`,
      ).bind(
        next,
        u.id,
        b.decision_reference.trim(),
        await digest(b.decision_reference.trim()),
        Number(b.collective_confirmed),
        next,
        requestId,
        expected,
        u.id,
        id,
        q.base_revision,
        ...g.args,
      ),
      env.DB.prepare(
        "INSERT INTO audit_logs(user_id,action,target_type,target_id,details) SELECT ?,'editorial_governance_review',?,?,? WHERE changes()=1",
      ).bind(u.id, target.kind, id, requestId),
    ]);
    return res[0].meta.changes
      ? jsonResponse(
          receipt(
            await env.DB.prepare(
              "SELECT * FROM editorial_governance WHERE id=?",
            )
              .bind(requestId)
              .first(),
          ),
        )
      : errorResponse("治理事项或授权已变化", 409);
  }
  if (action === "follow-up") {
    if (
      q.status !== "follow_up_pending" ||
      !exactRole(u, reviewedRoles) ||
      u.id === q.requester_id ||
      !b.collective_confirmed
    )
      return errorResponse("须由独立审定人如实登记委员会后续审议", 403);
    if (
      !["confirmed", "requires_revision", "not_confirmed"].includes(
        b.outcome,
      ) ||
      b.execution_revision !== q.execution_revision ||
      b.execution_sha256 !== q.changes_sha256
    )
      return errorResponse("必须核实实际先行修订版本及审议结果", 409);
    const g = await actorGate(request, u, reviewedRoles);
    const res = await env.DB.batch([
      env.DB.prepare(
        `UPDATE editorial_governance SET status='follow_up_reviewed',reviewer_id=?,decision_reference=?,decision_reference_sha256=?,follow_up_result=?,collective_confirmed=1,revision=revision+1,updated_at=datetime('now') WHERE id=? AND revision=? AND status='follow_up_pending' AND requester_id<>? AND ${g.sql}`,
      ).bind(
        u.id,
        b.decision_reference.trim(),
        await digest(b.decision_reference.trim()),
        b.outcome,
        requestId,
        expected,
        u.id,
        ...g.args,
      ),
      env.DB.prepare(
        "INSERT INTO audit_logs(user_id,action,target_type,target_id,details) SELECT ?,'editorial_governance_follow_up',?,?,? WHERE changes()=1",
      ).bind(u.id, target.kind, id, requestId),
    ]);
    return res[0].meta.changes
      ? jsonResponse(
          receipt(
            await env.DB.prepare(
              "SELECT * FROM editorial_governance WHERE id=?",
            )
              .bind(requestId)
              .first(),
          ),
        )
      : errorResponse("治理事项或授权已变化", 409);
  }
  return errorResponse("治理操作无效", 404);
}
export async function handleGovernance(request, env, route, idempotent) {
  const a = await withAuth(request, env);
  if (a.error) return errorResponse(a.error, a.status);
  if (a.credentialType === "plugin")
    return errorResponse("正式治理须本人在站内办理", 403);
  if (request.method === "GET")
    return governanceOperation(request, env, route, a);
  if (
    !request.headers.get("If-Match") ||
    !request.headers.get("Idempotency-Key")
  )
    return errorResponse("治理写入须附修订及幂等标识", 428);
  return idempotent(request, env, a.user, () =>
    governanceOperation(request, env, route, a),
  );
}
/** Bind exact requested mutation, current target revision and actual authority inside the D1 batch. */
// Recovery guidance is limited to already-approved formal record deletion.
// This response does not authorize the mutation or reserve an idempotency key.
export async function approvedRecordDeletionReauthResponse(
  request,
  env,
  auth,
  recordId,
) {
  if (
    !auth.recentRequired ||
    !auth.recentUser ||
    !exactRole(auth.recentUser, managerRoles)
  )
    return null;
  const body = await parseBody(request.clone());
  if (
    !body ||
    Object.keys(body).length !== 1 ||
    !UUID.test(body.governance_request_id || "")
  )
    return null;
  const row = await current(env.DB, targets.records, recordId);
  if (
    !row ||
    row.status !== "approved" ||
    !allowedRead(targets.records, auth.recentUser, row, request) ||
    request.headers.get("If-Match") !== `"${row.revision}"`
  )
    return null;
  const decision = await env.DB.prepare(
    "SELECT base_sha256 FROM editorial_governance WHERE id=? AND target_type='record' AND target_id=? AND operation='delete' AND status='approved' AND base_revision=? AND changes_sha256=?",
  )
    .bind(body.governance_request_id, recordId, row.revision, await digest({}))
    .first();
  if (!decision || decision.base_sha256 !== (await digest(row))) return null;
  return jsonResponse(
    {
      error: "正式史事删除需要近期身份确认",
      code: "REAUTH_REQUIRED",
      purpose: "data_delete",
    },
    401,
  );
}

export async function governanceMutation(
  request,
  env,
  a,
  targetKey,
  row,
  operation,
  body,
) {
  const target = targets[targetKey],
    u = a.user;
  const live = await current(env.DB, target, row.id);
  if (
    !live ||
    Number(live.revision) !== Number(row.revision) ||
    !allowedRead(target, u, live, request)
  )
    return { response: no() };
  if (a.credentialType === "plugin")
    return { response: errorResponse("正式治理须本人在站内办理", 403) };
  if (!exactRole(u, managerRoles))
    return { response: errorResponse("无权执行正式编纂决定", 403) };
  const changes = safeChanges(body),
    hash = await digest(changes),
    token = crypto.randomUUID(),
    expected = Number(row.revision);
  let id, statement;
  if (body?.rights_case_id) {
    if (
      target.kind !== "record" ||
      body.governance ||
      body.governance_request_id
    )
      return { response: needs() };
    const rights = await verifiedEditorialRightsDecision(
      env,
      a,
      body.rights_case_id,
      row,
      operation,
      changes,
    );
    if (!rights || !validChanges(target, operation, changes))
      return {
        response: errorResponse("原权利决定不可验证或与本次执行不一致", 409),
      };
    id = crypto.randomUUID();
    const actor = await actorGate(request, u, managerRoles);
    statement = env.DB.prepare(
      `INSERT INTO editorial_governance(id,target_type,target_id,operation,status,base_revision,base_sha256,changes_sha256,reason,major_dispute,requester_id,reviewer_id,decision_reference,decision_reference_sha256,execution_token,executed_by,execution_revision)
   SELECT ?,?,?,?,'executed',?,?,?,'依法执行已获准权利决定',0,?,?,?,?,?,?,? WHERE ${targetGate(target, operation !== "delete")} AND ${actor.sql} AND ${rights.sql}`,
    ).bind(
      id,
      target.kind,
      row.id,
      operation,
      expected,
      await digest(live),
      hash,
      u.id,
      rights.decisionActor,
      rights.reference,
      await digest(rights.reference),
      token,
      u.id,
      operation === "delete" ? null : expected + 1,
      row.id,
      expected,
      ...actor.args,
      ...rights.args,
    );
  } else if (operation === "revise" && body?.governance?.mode === "urgent") {
    const g = body.governance;
    if (
      !exactRole(u, leaders) ||
      g.confirmed !== true ||
      !text(g.reason, 500) ||
      (changes.accessLevel !== undefined &&
        Number(changes.accessLevel) < Number(live.access_level)) ||
      body.governance_request_id
    )
      return {
        response: errorResponse(
          "先行修订须主任或常务副主任明确确认及理由",
          403,
        ),
      };
    if (!validChanges(target, operation, changes))
      return { response: errorResponse("修订内容无效", 400) };
    id = crypto.randomUUID();
    const actor = await actorGate(request, u, leaders);
    statement = env.DB.prepare(
      `INSERT INTO editorial_governance(id,target_type,target_id,operation,status,base_revision,base_sha256,changes_sha256,reason,reason_sha256,major_dispute,requester_id,execution_token,executed_by,execution_revision)
      SELECT ?,?,?,?,'follow_up_pending',?,?,?,?,?,0,?,?,?,? WHERE ${targetGate(target)} AND ${actor.sql}`,
    ).bind(
      id,
      target.kind,
      row.id,
      operation,
      expected,
      await digest(live),
      hash,
      g.reason.trim(),
      await digest(g.reason.trim()),
      u.id,
      token,
      u.id,
      expected + 1,
      row.id,
      expected,
      ...actor.args,
    );
  } else {
    id = body?.governance_request_id;
    if (!UUID.test(id || "") || !validChanges(target, operation, changes))
      return { response: needs() };
    const existing = await env.DB.prepare(
      "SELECT id,base_sha256 FROM editorial_governance WHERE id=? AND target_type=? AND target_id=? AND operation=? AND status='approved' AND base_revision=? AND changes_sha256=?",
    )
      .bind(id, target.kind, row.id, operation, expected, hash)
      .first();
    if (!existing || existing.base_sha256 !== (await digest(live)))
      return { response: needs() };
    const actor = await actorGate(request, u, managerRoles);
    // Add the proven current session to the existing approved decision gate
    // only for formal record deletion; all grouped cleanup depends on it.
    if (target.kind === "record" && operation === "delete" && a.session) {
      const session = a.session;
      actor.sql += ` AND EXISTS(SELECT 1 FROM auth_sessions s JOIN users u ON u.id=s.user_id WHERE s.id=? AND u.id=? AND u.is_active=1 AND u.deleted_at IS NULL AND s.session_epoch=u.session_epoch AND u.session_epoch=? AND u.role=? AND s.revoked_at IS NULL AND s.expires_at>CAST(strftime('%s','now') AS INTEGER) AND s.idle_expires_at>CAST(strftime('%s','now') AS INTEGER) AND s.assurance=? AND s.recent_auth_purpose='data_delete' AND s.recent_auth_at=? AND s.recent_auth_at>=CAST(strftime('%s','now') AS INTEGER)-300 AND s.recent_auth_assurance=? AND (?=0 OR u.role='user' OR (s.assurance='phishing_resistant' AND s.recent_auth_assurance='phishing_resistant')) AND ((s.assurance<>'single' AND s.recent_auth_assurance<>'single') OR NOT EXISTS(SELECT 1 FROM auth_totp WHERE user_id=u.id AND revoked_at IS NULL)))`;
      actor.args.push(
        session.id,
        u.id,
        u.session_epoch,
        u.role,
        session.assurance,
        session.recentAuthAt,
        session.recentAuthAssurance,
        Number(env.AUTH_REQUIRE_STAFF_STRONG_AUTH === "true"),
      );
    }
    statement = env.DB.prepare(
      `UPDATE editorial_governance SET status='executed',changes_json=NULL,execution_token=?,executed_by=?,execution_revision=?,revision=revision+1,updated_at=datetime('now') WHERE id=? AND target_type=? AND target_id=? AND operation=? AND status='approved' AND base_revision=? AND changes_sha256=? AND ${targetGate(target, operation !== "delete")} AND ${actor.sql}`,
    ).bind(
      token,
      u.id,
      operation === "delete" ? null : expected + 1,
      id,
      target.kind,
      row.id,
      operation,
      expected,
      hash,
      row.id,
      expected,
      ...actor.args,
    );
  }
  return {
    id,
    statement,
    sql: "EXISTS(SELECT 1 FROM editorial_governance WHERE id=? AND execution_token=? AND status IN ('executed','follow_up_pending'))",
    args: [id, token],
  };
}
