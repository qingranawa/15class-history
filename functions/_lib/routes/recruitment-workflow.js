import { withAuth } from "../middleware.js";
const enc = new TextEncoder(),
  dec = new TextDecoder();
const at = () => Math.floor(Date.now() / 1000);
const iso = (t) =>
  t == null ? null : new Date(Number(t) * 1000).toISOString();
const hex = (v) =>
  Array.from(new Uint8Array(v), (b) => b.toString(16).padStart(2, "0")).join(
    "",
  );
const sha = async (v) =>
  hex(await crypto.subtle.digest("SHA-256", enc.encode(v)));
async function keyedHash(e, purpose, value) {
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(e.RECRUITMENT_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return hex(
    await crypto.subtle.sign("HMAC", key, enc.encode(purpose + "\n" + value)),
  );
}
const validId = (v) =>
  typeof v === "string" &&
  /^APP-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(
    v,
  );
const validToken = (v) => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
const validKey = (v) =>
  typeof v === "string" &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(
    v,
  );
const isChair = (u) =>
  ["Chairperson", "ExecutiveDeputyChair"].includes(u?.role);
const response = (data, status = 200) =>
  Response.json(data, {
    status,
    headers: {
      "Cache-Control": "private,no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
const err = (s, status = 400, code = "validation") =>
  response({ error: s, code }, status);
const missing = () => err("申请不存在或凭据无效", 404, "no_application");
const changed = () =>
  err("申请或权限已变化，请刷新后再试", 409, "revision_conflict");
const st = (e, sql, ...args) => e.DB.prepare(sql).bind(...args);
const first = (e, sql, ...args) => st(e, sql, ...args).first();
const all = async (e, sql, ...args) =>
  (await st(e, sql, ...args).all()).results || [];
const safeText = (v, max, required = false) =>
  typeof v === "string" &&
  [...v].length <= max &&
  !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(v) &&
  (!required || v.trim())
    ? v.trim()
    : null;
function keyReady(e) {
  return (
    typeof e.RECRUITMENT_SECRET === "string" &&
    enc.encode(e.RECRUITMENT_SECRET).length >= 32
  );
}
export const workflowEnabled = (e) =>
  keyReady(e) &&
  e.RECRUITMENT_WORKFLOW_APPROVED === "true" &&
  /^[a-f0-9]{64}$/i.test(e.RECRUITMENT_WORKFLOW_POLICY_SHA256 || "") &&
  e.RECRUITMENT_WORKFLOW_POLICY_SHA256 === e.RECRUITMENT_POLICY_SHA256;
const base64 = (v) =>
  btoa(Array.from(new Uint8Array(v), (b) => String.fromCharCode(b)).join(""));
const unbase64 = (v) => Uint8Array.from(atob(v), (c) => c.charCodeAt(0));
async function cipherKey(e) {
  if (!keyReady(e)) throw new Error("missing recruitment key");
  return crypto.subtle.importKey(
    "raw",
    await crypto.subtle.digest(
      "SHA-256",
      enc.encode("recruitment-workflow-aes-v1\n" + e.RECRUITMENT_SECRET),
    ),
    "AES-GCM",
    false,
    ["encrypt", "decrypt"],
  );
}
export async function encryptRecruitment(e, id, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12)),
    key = await cipherKey(e);
  const c = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: enc.encode(id) },
    key,
    enc.encode(JSON.stringify(value)),
  );
  return "rc1." + base64(iv) + "." + base64(c);
}
async function decrypt(e, id, cipher) {
  if (!cipher) return null;
  if (!cipher.startsWith("rc1."))
    throw new Error("unrecognized recruitment ciphertext");
  const [, i, c] = cipher.split(".");
  return JSON.parse(
    dec.decode(
      await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: unbase64(i), additionalData: enc.encode(id) },
        await cipherKey(e),
        unbase64(c),
      ),
    ),
  );
}
export async function protectReviewNote(e, id, key, value) {
  return value == null ? null : encryptRecruitment(e, id + ":" + key, value);
}
async function note(e, id, key, value) {
  return typeof value === "string" && value.startsWith("rc1.")
    ? await decrypt(e, id + ":" + key, value)
    : value || "";
}
export async function hydrateRecruitment(e, row) {
  if (!row) return row;
  const data = row.private_cipher
    ? await decrypt(e, row.application_id + ":application", row.private_cipher)
    : {};
  return {
    ...row,
    ...data,
    review_note: await note(
      e,
      row.application_id,
      "review_note",
      row.review_note,
    ),
    internal_note: await note(
      e,
      row.application_id,
      "internal_note",
      row.internal_note,
    ),
  };
}
export const workflowSelection =
  " LEFT JOIN recruitment_application_workflow w ON w.application_id=a.application_id";
export const workflowFields =
  ",w.owner_id,w.assigned_to,w.workflow_status,w.private_cipher";
export const workflowState = (row) => row.workflow_status || row.status;
export function adminActions(row, e = null) {
  const stage = workflowState(row);
  if (stage === "withdrawn") return [];
  if (["accepted", "rejected"].includes(stage)) return ["resume", "withdraw"];
  const a = ["assign", "feedback", "withdraw"];
  if (stage === "pending") a.push("accept_intake");
  if (["reviewing", "contact", "supplement"].includes(stage))
    a.push("request_supplement", "contact");
  if (["reviewing", "contact"].includes(stage)) a.push("approve", "reject");
  if (stage === "supplement") a.push("resume");
  return e && !workflowEnabled(e)
    ? a.filter((x) =>
        ["assign", "accept_intake", "resume", "withdraw"].includes(x),
      )
    : a;
}
export function workflowSummary(row, admin = false, e = null) {
  const stage = workflowState(row);
  return {
    workflow_status: stage,
    assigned_to: admin ? (row.assigned_to ?? null) : undefined,
    expires_at: iso(row.expires_at),
    allowed_actions: admin
      ? e && !keyReady(e)
        ? []
        : adminActions(row, e)
      : stage === "withdrawn" || (e && !keyReady(e))
        ? []
        : stage === "supplement" &&
            row.age_attested === 1 &&
            (!e || workflowEnabled(e))
          ? ["supplement", "withdraw"]
          : ["withdraw"],
  };
}
async function rowOf(e, id) {
  return first(
    e,
    "SELECT a.*,m.state AS mail_detail,m.attempts AS mail_attempts" +
      workflowFields +
      " FROM recruitment_applications a JOIN recruitment_mail_outbox m ON m.application_id=a.application_id" +
      workflowSelection +
      " WHERE a.application_id=? AND (a.status NOT IN ('accepted','rejected','withdrawn') OR a.expires_at>?)",
    id,
    at(),
  );
}
export async function workflowDetail(e, row, admin = false) {
  const hydrated = await hydrateRecruitment(e, row),
    messages = [];
  for (const r of await all(
    e,
    "SELECT id,kind,cipher,created_at FROM recruitment_workflow_messages WHERE application_id=? ORDER BY created_at,rowid",
    row.application_id,
  )) {
    messages.push({
      id: r.id,
      kind: r.kind,
      text: await decrypt(e, row.application_id + ":message:" + r.id, r.cipher),
      at: iso(r.created_at),
    });
  }
  const timeline = (
    await all(
      e,
      "SELECT action,status,at FROM recruitment_history WHERE application_id=? ORDER BY id",
      row.application_id,
    )
  )
    .filter((r) => !["mail_result", "mail_retry"].includes(r.action))
    .map((r) => ({ ...r, at: iso(r.at) }));
  return {
    ...workflowSummary(row, admin, e),
    role_understanding: hydrated.role_understanding || "",
    materials: hydrated.materials || "",
    messages,
    timeline,
  };
}
function ownerSummary(r, e) {
  return {
    application_id: r.application_id,
    role_id: r.role_id,
    status: r.status,
    created_at: iso(r.created_at),
    updated_at: iso(r.updated_at),
    revision: Number(r.revision),
    mail_status:
      r.mail_detail === "delivered"
        ? "sent"
        : r.mail_detail === "rejected"
          ? "failed"
          : "pending",
    ...workflowSummary(r, false, e),
  };
}
async function ownDetail(e, row) {
  if (!row) return missing();
  const r = await hydrateRecruitment(e, row);
  return response({
    ...ownerSummary(r, e),
    name: r.name,
    email: r.email,
    wechat: r.wechat,
    reason: r.reason,
    experience: r.experience,
    notes: r.notes,
    review_note: r.review_note,
    ...(await workflowDetail(e, row)),
  });
}
export async function siteUser(
  r,
  e,
  required = false,
  allowVerifiedSiteSession = false,
) {
  const bearer = r.headers.get("Authorization");
  const verifiedCookieSession = allowVerifiedSiteSession && !bearer;
  if (!bearer && !verifiedCookieSession)
    return required
      ? { error: err("请先登录", 401, "authentication_required") }
      : {};
  if (
    !verifiedCookieSession &&
    !/^Bearer (?!hpc_|hoa_|hor_)[^ ]+$/.test(bearer)
  )
    return { error: err("须通过站内身份办理", 403, "forbidden") };
  const auth = await withAuth(r, e);
  if (auth.error)
    return { error: err(auth.error, auth.status, "unauthenticated") };
  if (verifiedCookieSession && auth.credentialType !== "interactive")
    return { error: err("须通过站内身份办理", 403, "forbidden") };
  const u = auth.user;
  const active = await first(
    e,
    "SELECT id FROM users WHERE id=? AND is_active=1 AND deleted_at IS NULL",
    u.id,
  );
  if (!active) return { error: err("账号已停用", 401, "unauthenticated") };
  return {
    user: u,
    sessionHash: bearer ? await sha(bearer.slice(7)) : null,
    ...(allowVerifiedSiteSession && auth.credentialType === "interactive"
      ? { verifiedSession: auth.session }
      : {}),
  };
}
export function siteGuard(auth) {
  return auth.user
    ? {
        sql: "EXISTS(SELECT 1 FROM users WHERE id=? AND is_active=1 AND deleted_at IS NULL) AND NOT EXISTS(SELECT 1 FROM revoked_session_tokens WHERE token_hash=?)",
        args: [auth.user.id, auth.sessionHash],
      }
    : { sql: "1=1", args: [] };
}
function revision(r) {
  const m = (r.headers.get("If-Match") || "").match(
    /^(?:"([1-9]\d*)"|([1-9]\d*))$/,
  );
  return m && Number.isSafeInteger(Number(m[1] || m[2]))
    ? Number(m[1] || m[2])
    : 0;
}
async function requestBody(r) {
  if (
    !(r.headers.get("content-type") || "")
      .toLowerCase()
      .startsWith("application/json")
  )
    return null;
  if (Number(r.headers.get("Content-Length") || 0) > 32000) return null;
  const reader = r.body?.getReader();
  if (!reader) return null;
  let raw = "",
    size = 0;
  const decoder = new TextDecoder();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 32000) {
        await reader.cancel();
        return null;
      }
      raw += decoder.decode(value, { stream: true });
    }
    raw += decoder.decode();
  } finally {
    reader.releaseLock();
  }
  try {
    const v = JSON.parse(raw);
    return v && typeof v === "object" && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}
const exact = (b, keys) => b && Object.keys(b).every((k) => keys.includes(k));
async function rate(e, r, limit) {
  if (!keyReady(e)) return false;
  return (
    (await limit(e.DB, e.RECRUITMENT_SECRET, "workflow-global", 3600, 400)) &&
    (await limit(
      e.DB,
      e.RECRUITMENT_SECRET,
      "workflow-ip:" + (r.headers.get("CF-Connecting-IP") || "unavailable"),
      3600,
      30,
    ))
  );
}
async function authorizedByProof(e, b) {
  if (!validId(b?.application_id) || !validToken(b?.withdrawal_token))
    return null;
  const row = await rowOf(e, b.application_id);
  return row?.withdrawal_hash === (await sha(b.withdrawal_token)) ? row : null;
}
async function mutate(
  e,
  r,
  row,
  auth,
  b,
  action,
  guestHash = null,
  approved = async () => false,
  ordinaryOwnerWithdrawal = false,
) {
  const expected = revision(r),
    idem = r.headers.get("Idempotency-Key");
  if (!keyReady(e)) return err("招募安全配置未完成", 503, "missing_secret");
  if (!expected || !validKey(idem))
    return err(
      "操作需要有效的 Idempotency-Key 和修订号",
      428,
      "missing_precondition",
    );
  const actorKey = auth.user ? "site:" + auth.user.id : "proof:" + guestHash,
    keyHash = await sha(idem.toLowerCase()),
    reqHash = await keyedHash(
      e,
      "workflow-request",
      JSON.stringify([row.application_id, action, expected, b]),
    );
  const saved = await first(
    e,
    "SELECT request_hash FROM recruitment_workflow_mutations WHERE application_id=? AND actor_key=? AND key_hash=?",
    row.application_id,
    actorKey,
    keyHash,
  );
  const admin = action.startsWith("admin:");
  if (saved)
    return saved.request_hash === reqHash
      ? admin
        ? response(await adminResult(e, await rowOf(e, row.application_id)))
        : ownDetail(e, await rowOf(e, row.application_id))
      : err("操作凭据已用于不同请求", 409, "idempotency_conflict");
  if (row.revision !== expected || row.status === "withdrawn") return changed();
  const stage = workflowState(row),
    id = row.application_id,
    time = at(),
    kind = admin ? action.slice(6) : action;
  let next = stage,
    assigned = row.assigned_to ?? null,
    message = null,
    msgKind = null,
    internalCipher = null;
  if (admin) {
    if (!isChair(auth.user) || !adminActions(row, e).includes(kind))
      return err("当前审核状态不允许此操作", 403, "forbidden");
    const text = safeText(
      b.message ?? "",
      4000,
      [
        "request_supplement",
        "contact",
        "approve",
        "reject",
        "feedback",
        "withdraw",
      ].includes(kind),
    );
    if (text === null) return err("请填写有效审核反馈");
    if (b.internal_note !== undefined) {
      const n = safeText(b.internal_note, 2000);
      if (n === null) return err("内部备注无效");
      internalCipher = await protectReviewNote(e, id, "internal_note", n);
    }
    switch (kind) {
      case "accept_intake":
      case "resume":
        next = "reviewing";
        break;
      case "assign":
        if (
          !Number.isInteger(b.assigned_to) ||
          !(await first(
            e,
            "SELECT id FROM users WHERE id=? AND is_active=1 AND deleted_at IS NULL AND role IN ('Chairperson','ExecutiveDeputyChair')",
            b.assigned_to,
          ))
        )
          return err("仅可分派给当前经授权主任");
        assigned = b.assigned_to;
        break;
      case "request_supplement":
        next = "supplement";
        message = text;
        msgKind = "supplement_request";
        break;
      case "contact":
        next = "contact";
        message = text;
        msgKind = "contact";
        break;
      case "approve":
        next = "accepted";
        message = text;
        msgKind = "decision";
        break;
      case "reject":
        next = "rejected";
        message = text;
        msgKind = "decision";
        break;
      case "feedback":
        message = text;
        msgKind = "feedback";
        break;
      case "withdraw":
        next = "withdrawn";
        break;
      default:
        return err("操作无效");
    }
  } else if (kind === "supplement") {
    if (!workflowEnabled(e) || stage !== "supplement")
      return err("当前不受理补充材料", 409, "supplement_closed");
    // The original minor grant did not authorize an expanded material collection.
    if (row.age_attested !== 1)
      return err(
        "请通过已核验监护人办理补充材料授权",
        403,
        "guardian_required",
      );
    message = safeText(b.text, 4000, true);
    if (!message) return err("请填写补充材料");
    msgKind = "supplement";
    next = "reviewing";
  } else if (kind === "withdraw") {
    next = "withdrawn";
  } else return err("操作无效");
  if (
    (message || internalCipher) &&
    (!workflowEnabled(e) || !(await approved()))
  )
    return err("招募扩展信息处理授权尚未配置", 503, "workflow_closed");
  const legacy = next === "supplement" ? "reviewing" : next;
  const verifiedWithdrawal =
    ordinaryOwnerWithdrawal &&
    kind === "withdraw" &&
    !admin &&
    auth.verifiedSession;
  // Only the existing ordinary owner withdrawal checks the verified browser
  // session in the existing atomic privacy and history transaction.
  const guard = verifiedWithdrawal
    ? {
        sql: "EXISTS(SELECT 1 FROM auth_sessions s JOIN users u ON u.id=s.user_id WHERE s.id=? AND u.id=? AND u.is_active=1 AND u.deleted_at IS NULL AND s.session_epoch=u.session_epoch AND u.session_epoch=? AND u.role=? AND u.access_level=? AND u.roster_exam_no IS ? AND s.revoked_at IS NULL AND s.expires_at>CAST(strftime('%s','now') AS INTEGER) AND s.idle_expires_at>CAST(strftime('%s','now') AS INTEGER) AND s.assurance=? AND (?=0 OR u.role='user' OR s.assurance='phishing_resistant') AND (s.assurance<>'single' OR NOT EXISTS(SELECT 1 FROM auth_totp WHERE user_id=u.id AND revoked_at IS NULL))) AND recruitment_applications.age_attested=1 AND recruitment_applications.guardian_grant_id IS NULL",
        args: [
          auth.verifiedSession.id,
          auth.user.id,
          auth.user.session_epoch,
          auth.user.role,
          auth.user.access_level,
          auth.user.roster_exam_no ?? null,
          auth.verifiedSession.assurance,
          e.AUTH_REQUIRE_STAFF_STRONG_AUTH === "true" ? 1 : 0,
        ],
      }
    : siteGuard(auth);
  const identity = admin
    ? " AND EXISTS(SELECT 1 FROM users WHERE id=? AND is_active=1 AND deleted_at IS NULL AND role IN ('Chairperson','ExecutiveDeputyChair'))"
    : auth.user
      ? " AND EXISTS(SELECT 1 FROM recruitment_application_workflow WHERE application_id=? AND owner_id=?)"
      : " AND withdrawal_hash=?";
  const identityArgs = admin
    ? [auth.user.id]
    : auth.user
      ? [id, auth.user.id]
      : [guestHash];
  const assignGuard =
    kind === "assign"
      ? " AND EXISTS(SELECT 1 FROM users WHERE id=? AND is_active=1 AND deleted_at IS NULL AND role IN ('Chairperson','ExecutiveDeputyChair'))"
      : "";
  const erase = next === "withdrawn",
    msgId = message ? crypto.randomUUID() : null,
    msgCipher = message
      ? await encryptRecruitment(e, id + ":message:" + msgId, message)
      : null;
  const ops = [
    st(
      e,
      "UPDATE recruitment_applications SET status=?,updated_at=?,revision=revision+1" +
        (erase
          ? ",name='',email='',wechat='',reason='',experience='',notes='',review_note='',internal_note='',erased_at=?"
          : ",internal_note=COALESCE(?,internal_note)") +
        " WHERE application_id=? AND revision=? AND status<>'withdrawn' AND (status NOT IN ('accepted','rejected','withdrawn') OR expires_at>?) AND " +
        guard.sql +
        identity +
        assignGuard +
        " AND NOT EXISTS(SELECT 1 FROM recruitment_workflow_mutations WHERE application_id=? AND actor_key=? AND key_hash=?)",
      legacy,
      time,
      erase ? time : internalCipher,
      id,
      expected,
      time,
      ...guard.args,
      ...identityArgs,
      ...(kind === "assign" ? [assigned] : []),
      id,
      actorKey,
      keyHash,
    ),
    st(
      e,
      "INSERT INTO recruitment_workflow_mutations(application_id,actor_key,key_hash,request_hash,created_at) SELECT ?,?,?,?,? WHERE changes()=1",
      id,
      actorKey,
      keyHash,
      reqHash,
      time,
    ),
    st(
      e,
      "INSERT INTO recruitment_application_workflow(application_id,assigned_to,workflow_status,updated_at) SELECT ?,?,?,? WHERE changes()=1 ON CONFLICT(application_id) DO UPDATE SET assigned_to=excluded.assigned_to,workflow_status=excluded.workflow_status,updated_at=excluded.updated_at",
      id,
      assigned,
      next,
      time,
    ),
  ];
  if (msgId)
    ops.push(
      st(
        e,
        "INSERT INTO recruitment_workflow_messages(id,application_id,kind,cipher,created_at) SELECT ?,?,?,?,? WHERE changes()=1",
        msgId,
        id,
        msgKind,
        msgCipher,
        time,
      ),
    );
  ops.push(
    st(
      e,
      "INSERT INTO recruitment_history(application_id,actor_id,action,status,at) SELECT ?,?,?,?,? WHERE changes()=1",
      id,
      admin ? auth.user.id : null,
      kind,
      next,
      time,
    ),
  );
  if (erase)
    ops.push(
      st(
        e,
        "UPDATE recruitment_mail_outbox SET state='cancelled',recipient='',updated_at=? WHERE application_id=? AND state IN ('not_attempted','rejected') AND EXISTS(SELECT 1 FROM recruitment_applications WHERE application_id=? AND status='withdrawn')" +
          (verifiedWithdrawal ? " AND changes()=1" : ""),
        time,
        id,
        id,
      ),
    );
  const result = await e.DB.batch(ops);
  if (!result[0]?.meta?.changes) {
    const concurrent = await first(
      e,
      "SELECT request_hash FROM recruitment_workflow_mutations WHERE application_id=? AND actor_key=? AND key_hash=?",
      id,
      actorKey,
      keyHash,
    );
    if (concurrent?.request_hash !== reqHash) return changed();
    const latest = await rowOf(e, id);
    if (!latest) return missing();
    if (auth.user) {
      const fresh = await siteUser(r, e, true, ordinaryOwnerWithdrawal);
      if (fresh.error) return fresh.error;
      if (
        (admin && !isChair(fresh.user)) ||
        (!admin && latest.owner_id !== fresh.user.id)
      )
        return missing();
    } else if (latest.withdrawal_hash !== guestHash) return missing();
    return admin
      ? response(await adminResult(e, latest))
      : ownDetail(e, latest);
  }
  const updated = await rowOf(e, id);
  return admin
    ? response(await adminResult(e, updated))
    : ownDetail(e, updated);
}
async function adminResult(e, row) {
  const r = await hydrateRecruitment(e, row);
  return {
    ...ownerSummary(r, e),
    name: r.name,
    email: r.email,
    wechat: r.wechat,
    reason: r.reason,
    experience: r.experience,
    notes: r.notes,
    review_note: r.review_note,
    internal_note: r.internal_note,
    mail_detail: r.mail_detail,
    mail_attempts: Number(r.mail_attempts || 0),
    history: (
      await all(
        e,
        "SELECT action,status,at,actor_id FROM recruitment_history WHERE application_id=? ORDER BY id",
        row.application_id,
      )
    ).map((r) => ({ ...r, at: iso(r.at) })),
    ...(await workflowDetail(e, row, true)),
  };
}
export async function workflowRoute(r, e, path, countLimit, approved) {
  const parts = path.slice("/api/recruitment/".length).split("/"),
    method = r.method,
    admin = parts[0] === "admin";
  if (admin) {
    const au = await siteUser(r, e, true);
    if (au.error) return au.error;
    if (!isChair(au.user))
      return err("仅经授权的委员会主任办理", 403, "forbidden");
    if (parts[1] === "handlers" && parts.length === 2 && method === "GET")
      return response({
        items: await all(
          e,
          "SELECT id,username,role FROM users WHERE is_active=1 AND deleted_at IS NULL AND role IN ('Chairperson','ExecutiveDeputyChair') ORDER BY id",
        ),
      });
    if (parts[1] === "statistics" && parts.length === 2 && method === "GET") {
      const counts = Object.fromEntries(
        [
          "pending",
          "reviewing",
          "supplement",
          "contact",
          "accepted",
          "rejected",
          "withdrawn",
        ].map((s) => [s, 0]),
      );
      for (const x of await all(
        e,
        "SELECT COALESCE(w.workflow_status,a.status) status,COUNT(*) n FROM recruitment_applications a" +
          workflowSelection +
          " WHERE (a.status NOT IN ('accepted','rejected','withdrawn') OR a.expires_at>?) GROUP BY COALESCE(w.workflow_status,a.status)",
        at(),
      ))
        counts[x.status] = x.n;
      return response({
        counts,
        total: Object.values(counts).reduce((a, b) => a + b, 0),
      });
    }
    if (
      parts[1] === "applications" &&
      parts[3] === "workflow" &&
      parts.length === 4 &&
      method === "PUT" &&
      validId(parts[2])
    ) {
      const b = await requestBody(r);
      if (
        !exact(b, ["action", "assigned_to", "message", "internal_note"]) ||
        typeof b.action !== "string"
      )
        return err("审核字段无效");
      const row = await rowOf(e, parts[2]);
      if (!row) return missing();
      return mutate(e, r, row, au, b, "admin:" + b.action, null, approved);
    }
    return missing();
  }
  if (parts[0] === "track") {
    if (
      /^(?:Bearer hpc_|Bearer hoa_|Bearer hor_)/.test(
        r.headers.get("Authorization") || "",
      )
    )
      return err("须通过站内私有渠道办理", 403, "forbidden");
    if (method !== "POST" || !(await rate(e, r, countLimit)))
      return err("查询操作过于频繁或安全配置未完成", 429, "rate_limit");
    const b = await requestBody(r);
    if (
      !exact(
        b,
        parts[1] === "supplement"
          ? ["application_id", "withdrawal_token", "text"]
          : ["application_id", "withdrawal_token"],
      )
    )
      return missing();
    const row = await authorizedByProof(e, b);
    if (!row) return missing();
    if (parts.length === 1) return ownDetail(e, row);
    if (parts.length === 2 && parts[1] === "supplement")
      return mutate(
        e,
        r,
        row,
        {},
        b,
        "supplement",
        await sha(b.withdrawal_token),
        approved,
      );
    return missing();
  }
  if (parts[0] !== "my") return missing();
  // Only the existing persisted ordinary owner withdrawal is added to the
  // website-session routes; all other writes retain the original credential path.
  const withdrawalRow =
    parts[1] === "applications" &&
    parts.length === 4 &&
    method === "POST" &&
    parts[3] === "withdraw" &&
    validId(parts[2])
      ? await rowOf(e, parts[2])
      : null;
  const ordinaryOwnerWithdrawal = Boolean(
    withdrawalRow &&
    withdrawalRow.owner_id != null &&
    withdrawalRow.age_attested === 1 &&
    withdrawalRow.guardian_grant_id == null,
  );
  const au = await siteUser(
    r,
    e,
    true,
    ordinaryOwnerWithdrawal ||
      (parts[1] === "applications" &&
        method === "GET" &&
        (parts.length === 2 || (parts.length === 3 && validId(parts[2])))),
  );
  if (au.error) return au.error;
  const u = au.user;
  if (parts[1] === "claim" && parts.length === 2 && method === "POST") {
    if (!(await rate(e, r, countLimit)))
      return err("操作过于频繁或安全配置未完成", 429, "rate_limit");
    const b = await requestBody(r);
    if (!exact(b, ["application_id", "withdrawal_token"])) return missing();
    const row = await authorizedByProof(e, b);
    if (!row || (row.owner_id && row.owner_id !== u.id)) return missing();
    if (row.owner_id === u.id) return ownDetail(e, row);
    const guard = siteGuard(au),
      time = at();
    const proof = await sha(b.withdrawal_token);
    await e.DB.batch([
      st(
        e,
        "INSERT INTO recruitment_application_workflow(application_id,owner_id,workflow_status,updated_at) SELECT ?,?,?,? WHERE " +
          guard.sql +
          " AND EXISTS(SELECT 1 FROM recruitment_applications WHERE application_id=? AND withdrawal_hash=? AND (status NOT IN ('accepted','rejected','withdrawn') OR expires_at>?)) ON CONFLICT(application_id) DO UPDATE SET owner_id=excluded.owner_id WHERE owner_id IS NULL",
        row.application_id,
        u.id,
        workflowState(row),
        time,
        ...guard.args,
        row.application_id,
        proof,
        time,
      ),
      st(
        e,
        "INSERT INTO recruitment_history(application_id,action,status,at) SELECT ?,'account_linked',?,? WHERE changes()=1",
        row.application_id,
        workflowState(row),
        time,
      ),
    ]);
    const latest = await rowOf(e, row.application_id);
    if (latest?.owner_id !== u.id) return missing();
    return ownDetail(e, latest);
  }
  if (parts[1] !== "applications") return missing();
  if (parts.length === 2 && method === "GET") {
    const url = new URL(r.url),
      p = Number(url.searchParams.get("page") || 1),
      n = Number(url.searchParams.get("page_size") || 20);
    if (
      !Number.isInteger(p) ||
      p < 1 ||
      p > 10000 ||
      !Number.isInteger(n) ||
      n < 1 ||
      n > 100
    )
      return err("分页参数无效");
    const clause =
        workflowSelection +
        " WHERE w.owner_id=? AND (a.status NOT IN ('accepted','rejected','withdrawn') OR a.expires_at>?)",
      time = at(),
      rows = await all(
        e,
        "SELECT a.application_id,a.role_id,a.status,a.created_at,a.updated_at,a.expires_at,a.revision,a.age_attested,m.state AS mail_detail,w.workflow_status FROM recruitment_applications a JOIN recruitment_mail_outbox m ON m.application_id=a.application_id" +
          clause +
          " ORDER BY a.created_at DESC,a.application_id LIMIT ? OFFSET ?",
        u.id,
        time,
        n,
        (p - 1) * n,
      ),
      count = await first(
        e,
        "SELECT COUNT(*) n FROM recruitment_applications a" + clause,
        u.id,
        time,
      );
    return response({
      items: rows.map((row) => ownerSummary(row, e)),
      total: count.n,
      page: p,
      page_size: n,
    });
  }
  if (!validId(parts[2])) return missing();
  const row = withdrawalRow || (await rowOf(e, parts[2]));
  if (!row || row.owner_id !== u.id) return missing();
  if (parts.length === 3 && method === "GET") return ownDetail(e, row);
  if (
    parts.length === 4 &&
    ["supplement", "withdraw"].includes(parts[3]) &&
    method === "POST"
  ) {
    const b = await requestBody(r);
    if (!exact(b, parts[3] === "supplement" ? ["text"] : []))
      return err("字段无效");
    return mutate(
      e,
      r,
      row,
      au,
      b,
      parts[3],
      null,
      approved,
      ordinaryOwnerWithdrawal,
    );
  }
  return missing();
}
