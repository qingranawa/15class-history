import { jsonResponse } from "../utils.js";
import { withAuth, requireRole } from "../middleware.js";

const HEX = /^[a-f0-9]{64}$/;
const UUID =
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const STATES = ["pending", "approved", "rejected", "withdrawn"];
const utf8 = new TextEncoder();
const idOk = (x) => Number.isSafeInteger(x) && x > 0;
const textOk = (x, max) =>
  typeof x === "string" &&
  x.length <= max &&
  !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(
    x,
  );
const err = (message, status = 400, code) =>
  jsonResponse({ error: message, ...(code ? { code } : {}) }, status);
const missing = () => err("史事或评注不存在，或无权访问", 404);
const hex = (bytes) =>
  [...bytes].map((x) => x.toString(16).padStart(2, "0")).join("");
const digest = async (v) =>
  hex(new Uint8Array(await crypto.subtle.digest("SHA-256", utf8.encode(v))));
const now = () => Math.floor(Date.now() / 1000);
function keyBytes(env) {
  if (!HEX.test(env.RECORD_COMMENTS_DATA_KEY || ""))
    throw Error("key unavailable");
  return Uint8Array.from(env.RECORD_COMMENTS_DATA_KEY.match(/../g), (x) =>
    parseInt(x, 16),
  );
}
async function hmac(env, domain, value) {
  const k = await crypto.subtle.importKey(
    "raw",
    keyBytes(env),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return hex(
    new Uint8Array(
      await crypto.subtle.sign("HMAC", k, utf8.encode(domain + "\0" + value)),
    ),
  );
}
function b64(bytes) {
  return btoa(String.fromCharCode(...bytes));
}
function from64(s) {
  return Uint8Array.from(atob(s), (x) => x.charCodeAt(0));
}
async function seal(env, context, value) {
  const k = await crypto.subtle.importKey(
    "raw",
    keyBytes(env),
    "AES-GCM",
    false,
    ["encrypt"],
  );
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: utf8.encode(context) },
      k,
      utf8.encode(value),
    ),
  );
  return b64(iv) + "." + b64(ciphertext);
}
async function reveal(env, context, value) {
  if (!value) return "";
  const [iv, data] = value.split(".");
  const k = await crypto.subtle.importKey(
    "raw",
    keyBytes(env),
    "AES-GCM",
    false,
    ["decrypt"],
  );
  return new TextDecoder("utf-8", { fatal: true }).decode(
    await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: from64(iv), additionalData: utf8.encode(context) },
      k,
      from64(data),
    ),
  );
}
function plausiblePersonalInformation(s) {
  return /(?:[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}|(?:^|\D)1[3-9]\d{9}(?:\D|$)|(?:^|\D)\d{17}[\dX](?:\D|$)|(?:^|\D)04242515\d{2}(?:\D|$))/i.test(
    s,
  );
}
// This is an independent exact deployment policy, not a site admin toggle.
// With no real approval, key or retention procedure, collection stays closed.
async function policy(env) {
  let c;
  try {
    c = JSON.parse(env.RECORD_COMMENTS_POLICY_JSON || "null");
  } catch {
    return closed();
  }
  if (
    !c ||
    typeof c !== "object" ||
    Array.isArray(c) ||
    !textOk(c.notice_version, 100) ||
    !c.notice_version.trim() ||
    c.notice_version === "pending" ||
    !textOk(c.privacy_notice, 5000) ||
    !c.privacy_notice.trim() ||
    !textOk(c.approved_policy_reference, 500) ||
    !c.approved_policy_reference.trim() ||
    !Number.isSafeInteger(c.retention_days) ||
    c.retention_days < 1 ||
    c.retention_days > 3650 ||
    !Array.isArray(c.moderator_user_ids) ||
    !c.moderator_user_ids.length ||
    c.moderator_user_ids.length > 100 ||
    !c.moderator_user_ids.every(idOk) ||
    !Array.isArray(c.verified_author_user_ids) ||
    c.verified_author_user_ids.length > 100 ||
    !c.verified_author_user_ids.every(idOk)
  )
    return closed();
  const canonical = {
    notice_version: c.notice_version,
    privacy_notice: c.privacy_notice,
    approved_policy_reference: c.approved_policy_reference,
    retention_days: c.retention_days,
    moderator_user_ids: [...new Set(c.moderator_user_ids)].sort(
      (a, b) => a - b,
    ),
    verified_author_user_ids: [...new Set(c.verified_author_user_ids)].sort(
      (a, b) => a - b,
    ),
  };
  const hash = await digest(JSON.stringify(canonical));
  if (
    env.RECORD_COMMENTS_POLICY_APPROVED !== "true" ||
    env.RECORD_COMMENTS_POLICY_SHA256 !== hash ||
    !HEX.test(env.RECORD_COMMENTS_DATA_KEY || "") ||
    env.RECORD_COMMENTS_RETENTION_APPROVED !== "true"
  )
    return closed();
  const eligible = await env.DB.prepare(
    `SELECT count(*) AS n FROM users mu WHERE mu.id IN (SELECT value FROM json_each(?)) AND mu.is_active=1 AND mu.role IN ('Reviewer','SupervisorGeneral','DeputySupervisor','Chairperson','ExecutiveDeputyChair')`,
  )
    .bind(JSON.stringify(canonical.moderator_user_ids))
    .first();
  return {
    ...canonical,
    hash,
    policy_approved: true,
    posting_open: env.RECORD_COMMENTS_ENABLED === "true" && eligible.n > 0,
    moderation_enabled: eligible.n > 0,
  };
}
function closed() {
  return {
    notice_version: "pending",
    privacy_notice: "",
    moderator_user_ids: [],
    verified_author_user_ids: [],
    hash: "",
    policy_approved: false,
    posting_open: false,
    moderation_enabled: false,
  };
}
function publicPolicy(c) {
  return {
    enabled: c.policy_approved,
    posting_open: c.posting_open,
    policy_approved: c.policy_approved,
    notice_version: c.notice_version,
    privacy_notice: c.privacy_notice,
    moderation_enabled: c.moderation_enabled,
  };
}
function page(url) {
  const p = Number(url.searchParams.get("page") || 1),
    size = Number(url.searchParams.get("page_size") || 20);
  return Number.isSafeInteger(p) &&
    p >= 1 &&
    p <= 10000 &&
    Number.isSafeInteger(size) &&
    size >= 1 &&
    size <= 50
    ? { page: p, page_size: size }
    : null;
}
function originAllowed(request) {
  const origin = request.headers.get("Origin");
  return origin
    ? origin === new URL(request.url).origin
    : request.headers.get("Sec-Fetch-Site") !== "cross-site";
}
async function body(request) {
  if (
    Number(request.headers.get("Content-Length") || 0) > 8192 ||
    !request.body
  )
    throw new TypeError("body");
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 8192) {
        await reader.cancel();
        throw new TypeError("body");
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const c of chunks) {
      bytes.set(c, offset);
      offset += c.length;
    }
    const b = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(bytes),
    );
    if (!b || typeof b !== "object" || Array.isArray(b))
      throw new TypeError("body");
    return b;
  } catch {
    throw new TypeError("body");
  } finally {
    reader.releaseLock();
  }
}
async function siteAuth(request, env) {
  const a = await withAuth(request, env);
  if (a.error) return { error: err(a.error, a.status) };
  if (a.credentialType === "plugin")
    return { error: err("请通过站内账号办理", 403) };
  return a;
}
async function sessionGuard(request, a, moderator = false) {
  const token = request.headers.get("Authorization")?.slice(7) || "";
  return {
    sql: `EXISTS(SELECT 1 FROM users cu WHERE cu.id=? AND cu.is_active=1${moderator ? " AND cu.role IN ('Reviewer','SupervisorGeneral','DeputySupervisor','Chairperson','ExecutiveDeputyChair')" : ""}) AND NOT EXISTS(SELECT 1 FROM revoked_session_tokens WHERE token_hash=?)`,
    args: [a.user.id, await digest(token)],
  };
}
const verifiedAuthorSQL = `EXISTS(SELECT 1 FROM users vu WHERE vu.id=? AND vu.is_active=1 AND (vu.id IN (SELECT value FROM json_each(?)) OR EXISTS(SELECT 1 FROM class_roster cr WHERE cr.exam_no=vu.roster_exam_no AND cr.bound_at IS NOT NULL AND cr.revoked_at IS NULL)))`;
const independentModeratorSQL = `EXISTS(SELECT 1 FROM users mu WHERE mu.id<>? AND mu.id IN (SELECT value FROM json_each(?)) AND mu.is_active=1 AND mu.role IN ('Reviewer','SupervisorGeneral','DeputySupervisor','Chairperson','ExecutiveDeputyChair'))`;

async function verifiedAuthor(env, a, c) {
  return Boolean(
    await env.DB.prepare(
      `SELECT 1 WHERE ${verifiedAuthorSQL} AND ${independentModeratorSQL}`,
    )
      .bind(
        a.user.id,
        JSON.stringify(c.verified_author_user_ids),
        a.user.id,
        JSON.stringify(c.moderator_user_ids),
      )
      .first(),
  );
}
function moderator(c, a) {
  return (
    c.policy_approved &&
    c.moderator_user_ids.includes(a.user.id) &&
    !requireRole(a.user, "Reviewer")
  );
}
// Whole record must be public, not merely the selected version. A private or
// unpublished alternate version disables online comments to prevent leakage.
const publicPredicate = (recordId) =>
  `EXISTS(SELECT 1 FROM records r WHERE r.id=${recordId} AND r.status='approved' AND r.access_level=0 AND EXISTS(SELECT 1 FROM record_versions v WHERE v.record_id=r.id AND v.status='published' AND v.access_level=0) AND NOT EXISTS(SELECT 1 FROM record_versions v WHERE v.record_id=r.id AND (v.status<>'published' OR v.access_level<>0)))`;
async function isPublic(env, id) {
  return Boolean(
    await env.DB.prepare(`SELECT 1 AS ok WHERE ${publicPredicate("?")}`)
      .bind(id)
      .first(),
  );
}
const openRowSQL = `expires_at>?`;
async function find(env, id) {
  return env.DB.prepare(
    `SELECT * FROM record_comments WHERE id=? AND ${openRowSQL}`,
  )
    .bind(id, now())
    .first();
}
function meta(r) {
  return {
    id: r.id,
    record_id: r.record_id,
    author: r.author_label,
    status: r.status,
    created_at: r.created_at,
    updated_at: r.updated_at,
    revision: r.revision,
  };
}
async function projection(env, r, kind, c, a) {
  const text = await reveal(env, r.id + ":text", r.text_payload);
  if (kind === "public")
    return { id: r.id, author: r.author_label, text, created_at: r.created_at };
  return {
    ...meta(r),
    text,
    reason: await reveal(env, r.id + ":reason", r.reason_payload),
    ...(kind === "admin"
      ? {
          can_moderate:
            r.status === "pending" &&
            r.author_user_id !== a.user.id &&
            r.policy_sha256 === c.hash,
        }
      : {}),
  };
}
async function list(request, env, c, a, kind) {
  const url = new URL(request.url),
    p = page(url);
  if (!p) return err("分页无效");
  const record_id = Number(url.searchParams.get("record_id") || 0);
  const predicates = [openRowSQL, publicPredicate("record_comments.record_id")],
    args = [now()];
  if (kind !== "admin" || url.searchParams.has("record_id")) {
    if (!idOk(record_id) || !(await isPublic(env, record_id))) return missing();
    predicates.push("record_id=?");
    args.push(record_id);
  }
  if (kind === "public") {
    if (!c.policy_approved)
      return jsonResponse({ ...publicPolicy(c), items: [], total: 0, ...p });
    predicates.push("status='approved'", "policy_sha256=?");
    args.push(c.hash);
  }
  if (kind === "mine") {
    predicates.push("author_user_id=?");
    args.push(a.user.id);
    if (!HEX.test(env.RECORD_COMMENTS_DATA_KEY || ""))
      return err("评论暂不可访问", 503);
  }
  if (kind === "admin") {
    if (!moderator(c, a)) return err("无获准评注审核权限", 403);
  }
  if (kind !== "public") {
    const guard = await sessionGuard(request, a, kind === "admin");
    predicates.push(guard.sql);
    args.push(...guard.args);
  }
  const scope = predicates.join(" AND "),
    scopeArgs = args.slice();
  const status = url.searchParams.get("status");
  if (kind !== "public" && status) {
    if (!STATES.includes(status)) return err("状态无效");
    predicates.push("status=?");
    args.push(status);
  }
  const where = predicates.join(" AND ");
  const batch = await env.DB.batch([
    env.DB.prepare(
      `SELECT count(*) AS n FROM record_comments WHERE ${where}`,
    ).bind(...args),
    env.DB.prepare(
      `SELECT * FROM record_comments WHERE ${where} ORDER BY created_at DESC,id DESC LIMIT ? OFFSET ?`,
    ).bind(...args, p.page_size, (p.page - 1) * p.page_size),
  ]);
  const response = {
    items: await Promise.all(
      batch[1].results.map((r) => projection(env, r, kind, c, a)),
    ),
    total: batch[0].results[0].n,
    ...p,
  };
  if (kind === "public")
    return jsonResponse({ ...publicPolicy(c), ...response });
  if (kind === "mine")
    return jsonResponse({
      ...response,
      can_post: c.posting_open && (await verifiedAuthor(env, a, c)),
    });
  const { results } = await env.DB.prepare(
    `SELECT status,count(*) AS n FROM record_comments WHERE ${scope} GROUP BY status`,
  )
    .bind(...scopeArgs)
    .all();
  const n = (s) => results.find((r) => r.status === s)?.n || 0;
  return jsonResponse({
    ...response,
    can_moderate: true,
    statistics: {
      pending: n("pending"),
      approved: n("approved"),
      rejected: n("rejected"),
      withdrawn: n("withdrawn"),
      active: n("pending"),
    },
  });
}
async function charge(env, user) {
  const period = Math.floor(now() / 600),
    ends = (period + 1) * 600;
  const userBucket = await hmac(env, "comment-rate", `${user}:${period}`),
    globalBucket = await hmac(env, "comment-rate-global", String(period)),
    token = crypto.randomUUID();
  const r = await env.DB.batch([
    env.DB.prepare("DELETE FROM record_comment_rate WHERE expires_at<=?").bind(
      now(),
    ),
    env.DB.prepare(
      `INSERT INTO record_comment_rate(bucket,count,expires_at,last_token) SELECT ?,1,?,? WHERE NOT EXISTS(SELECT 1 FROM record_comment_rate WHERE bucket=? AND count>=100) ON CONFLICT(bucket) DO UPDATE SET count=count+1,last_token=excluded.last_token WHERE count<5`,
    ).bind(userBucket, ends, token, globalBucket),
    env.DB.prepare(
      `INSERT INTO record_comment_rate(bucket,count,expires_at,last_token) SELECT ?,1,?,? WHERE EXISTS(SELECT 1 FROM record_comment_rate WHERE bucket=? AND last_token=?) ON CONFLICT(bucket) DO UPDATE SET count=count+1,last_token=excluded.last_token WHERE count<100`,
    ).bind(globalBucket, ends, token, userBucket, token),
  ]);
  return r[1].meta.changes === 1 && r[2].meta.changes === 1;
}
async function submit(request, env, c, a) {
  if (!c.posting_open) return err("在线评注尚未获准开放", 503, "not_open");
  if (!(await verifiedAuthor(env, a, c)))
    return err("需要已核验的站内身份", 403, "identity_required");
  const b = await body(request);
  if (b.age_confirmed_14_plus !== true)
    return err(
      "当前未满十四周岁在线评注尚无获准监护流程；仍可依法提出权利事项",
      403,
      "guardian_consent_required",
    );
  if (
    b.consent !== true ||
    b.notice_version !== c.notice_version ||
    !idOk(b.record_id) ||
    !textOk(b.text, 1200) ||
    !b.text.trim() ||
    Object.keys(b).some(
      (k) =>
        ![
          "record_id",
          "text",
          "consent",
          "notice_version",
          "age_confirmed_14_plus",
        ].includes(k),
    )
  )
    return err("请依照当前告知提交真实纯文本评注，署名由系统生成");
  if (!(await isPublic(env, b.record_id))) return missing();
  if (plausiblePersonalInformation(b.text))
    return err("请去除可能涉及他人的联系方式或身份号码");
  const key = request.headers.get("Idempotency-Key") || "";
  if (!UUID.test(key)) return err("需随机幂等标识", 428);
  const k = await hmac(env, "comment-submit-key", a.user.id + ":" + key),
    hash = await hmac(
      env,
      "comment-submit-body",
      JSON.stringify({
        record_id: b.record_id,
        text: b.text.trim(),
        notice_version: b.notice_version,
        policy: c.hash,
      }),
    );
  const existing = await env.DB.prepare(
    `SELECT * FROM record_comments WHERE submission_key=? AND author_user_id=? AND ${openRowSQL} AND ${publicPredicate("record_comments.record_id")}`,
  )
    .bind(k, a.user.id, now())
    .first();
  if (existing)
    return existing.submission_hash === hash
      ? jsonResponse(await projection(env, existing, "mine", c, a))
      : err("相同幂等标识已用于其他内容", 409);
  if (!(await charge(env, a.user.id))) return err("提交过于频繁", 429);
  const id = "RC-" + crypto.randomUUID().replaceAll("-", ""),
    mutation = crypto.randomUUID(),
    label =
      "留声者-" +
      (await hmac(env, "comment-author", b.record_id + ":" + a.user.id))
        .slice(0, 12)
        .toUpperCase();
  const cipher = await seal(env, id + ":text", b.text.trim());
  // Revalidate the exact verified website session in the ordinary author
  // submission transaction; all other comment operations retain their guard.
  const guard =
    a.credentialType === "interactive"
      ? {
          sql: "EXISTS(SELECT 1 FROM auth_sessions s JOIN users u ON u.id=s.user_id WHERE s.id=? AND u.id=? AND u.is_active=1 AND u.deleted_at IS NULL AND s.session_epoch=u.session_epoch AND u.session_epoch=? AND u.role=? AND u.access_level=? AND u.roster_exam_no IS ? AND s.revoked_at IS NULL AND s.expires_at>CAST(strftime('%s','now') AS INTEGER) AND s.idle_expires_at>CAST(strftime('%s','now') AS INTEGER) AND s.assurance=? AND (?=0 OR u.role='user' OR s.assurance='phishing_resistant') AND (s.assurance<>'single' OR NOT EXISTS(SELECT 1 FROM auth_totp WHERE user_id=u.id AND revoked_at IS NULL)))",
          args: [
            a.session.id,
            a.user.id,
            a.user.session_epoch,
            a.user.role,
            a.user.access_level,
            a.user.roster_exam_no ?? null,
            a.session.assurance,
            env.AUTH_REQUIRE_STAFF_STRONG_AUTH === "true" ? 1 : 0,
          ],
        }
      : await sessionGuard(request, a);
  const results = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO record_comments(id,record_id,author_user_id,author_label,text_payload,policy_sha256,notice_version,submission_key,submission_hash,mutation_token,expires_at) SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE ${publicPredicate("?")} AND ${guard.sql} AND ${verifiedAuthorSQL} AND ${independentModeratorSQL} ON CONFLICT DO NOTHING`,
    ).bind(
      id,
      b.record_id,
      a.user.id,
      label,
      cipher,
      c.hash,
      c.notice_version,
      k,
      hash,
      mutation,
      now() + c.retention_days * 86400,
      b.record_id,
      ...guard.args,
      a.user.id,
      JSON.stringify(c.verified_author_user_ids),
      a.user.id,
      JSON.stringify(c.moderator_user_ids),
    ),
    env.DB.prepare(
      "INSERT INTO record_comment_events(comment_id,actor_id,action,revision) SELECT id,author_user_id,'submit',revision FROM record_comments WHERE id=? AND mutation_token=?",
    ).bind(id, mutation),
  ]);
  if (!results[0].meta.changes) {
    const old = await env.DB.prepare(
      `SELECT * FROM record_comments WHERE submission_key=? AND author_user_id=? AND ${openRowSQL} AND ${publicPredicate("record_comments.record_id")}`,
    )
      .bind(k, a.user.id, now())
      .first();
    if (old?.submission_hash === hash)
      return jsonResponse(await projection(env, old, "mine", c, a));
    return err("史事、身份或提交状态已变化", 409);
  }
  return jsonResponse(
    await projection(env, await find(env, id), "mine", c, a),
    201,
  );
}
async function mutate(request, env, c, a, id, withdraw) {
  const row = await find(env, id);
  if (!row) return missing();
  if (
    withdraw
      ? row.author_user_id !== a.user.id
      : !moderator(c, a) ||
        row.author_user_id === a.user.id ||
        !(await isPublic(env, row.record_id))
  )
    return missing();
  const b = await body(request);
  const action = withdraw ? "withdraw" : b.action;
  if (
    withdraw
      ? Object.keys(b).length !== 0
      : !["approve", "reject"].includes(action) ||
        Object.keys(b).some(
          (k) => !["action", "reason", "review_confirmed"].includes(k),
        )
  )
    return err("操作无效");
  if (!withdraw) {
    if (
      !textOk(b.reason ?? "", 1000) ||
      plausiblePersonalInformation(b.reason || "") ||
      (action === "reject" && !b.reason?.trim()) ||
      (action === "approve" && b.review_confirmed !== true)
    )
      return err("需真实完成内容与隐私审阅；拒绝须说明理由");
    if (row.policy_sha256 !== c.hash)
      return err("旧告知未获新生效批准，不能审核公开", 409);
  }
  const key = request.headers.get("Idempotency-Key") || "";
  if (!UUID.test(key)) return err("需随机幂等标识", 428);
  // Withdrawal must remain possible even when the content key is unavailable.
  // It contains no free text or personal data; the account-bound random UUID
  // and fixed action are enough for an independent idempotency digest.
  const k = withdraw
      ? await digest("comment-withdraw-key:" + a.user.id + ":" + key)
      : await hmac(env, "comment-mutation-key", a.user.id + ":" + key),
    hash = withdraw
      ? await digest("comment-withdraw-body")
      : await hmac(
          env,
          "comment-mutation-body",
          JSON.stringify({ action, ...b }),
        );
  const prior = await env.DB.prepare(
    "SELECT request_hash FROM record_comment_actions WHERE comment_id=? AND request_key=?",
  )
    .bind(id, k)
    .first();
  if (prior)
    return prior.request_hash === hash
      ? jsonResponse(
          withdraw
            ? { id, status: row.status, revision: row.revision }
            : await projection(env, row, "admin", c, a),
        )
      : err("相同幂等标识已用于其他操作", 409);
  if (request.headers.get("If-Match") !== `"${row.revision}"`)
    return err("评注已变化，请刷新", 409);
  if (withdraw ? row.status === "withdrawn" : row.status !== "pending")
    return err("当前状态不允许此操作", 409);
  const next = withdraw
      ? "withdrawn"
      : action === "approve"
        ? "approved"
        : "rejected",
    token = crypto.randomUUID(),
    // Only the existing author withdrawal uses the verified interactive
    // session in the original atomic author/privacy-clearing transaction.
    guard =
      withdraw && a.credentialType === "interactive"
        ? {
            sql: "EXISTS(SELECT 1 FROM auth_sessions s JOIN users u ON u.id=s.user_id WHERE s.id=? AND u.id=? AND u.is_active=1 AND u.deleted_at IS NULL AND s.session_epoch=u.session_epoch AND u.session_epoch=? AND u.role=? AND u.access_level=? AND u.roster_exam_no IS ? AND s.revoked_at IS NULL AND s.expires_at>CAST(strftime('%s','now') AS INTEGER) AND s.idle_expires_at>CAST(strftime('%s','now') AS INTEGER) AND s.assurance=? AND (?=0 OR u.role='user' OR s.assurance='phishing_resistant') AND (s.assurance<>'single' OR NOT EXISTS(SELECT 1 FROM auth_totp WHERE user_id=u.id AND revoked_at IS NULL)))",
            args: [
              a.session.id,
              a.user.id,
              a.user.session_epoch,
              a.user.role,
              a.user.access_level,
              a.user.roster_exam_no ?? null,
              a.session.assurance,
              env.AUTH_REQUIRE_STAFF_STRONG_AUTH === "true" ? 1 : 0,
            ],
          }
        : await sessionGuard(request, a, !withdraw),
    reason =
      action === "reject"
        ? await seal(env, id + ":reason", b.reason || "")
        : "";
  const predicate = withdraw
    ? "author_user_id=? AND status<>'withdrawn'"
    : `author_user_id<>? AND status='pending' AND policy_sha256=? AND ${publicPredicate("record_comments.record_id")}`;
  const r = await env.DB.batch([
    env.DB.prepare(
      `UPDATE record_comments SET status=?,reason_payload=?,text_payload=CASE WHEN ?='withdrawn' THEN '' ELSE text_payload END,revision=revision+1,mutation_token=?,updated_at=datetime('now') WHERE id=? AND revision=? AND ${openRowSQL} AND ${predicate} AND ${guard.sql}`,
    ).bind(
      next,
      reason,
      next,
      token,
      id,
      row.revision,
      now(),
      a.user.id,
      ...(withdraw ? [] : [c.hash]),
      ...guard.args,
    ),
    env.DB.prepare(
      "INSERT INTO record_comment_events(comment_id,actor_id,action,revision) SELECT id,?,?,revision FROM record_comments WHERE id=? AND mutation_token=?",
    ).bind(a.user.id, action, id, token),
    env.DB.prepare(
      "INSERT INTO record_comment_actions(comment_id,request_key,request_hash,revision) SELECT id,?,?,revision FROM record_comments WHERE id=? AND mutation_token=?",
    ).bind(k, hash, id, token),
  ]);
  if (!r[0].meta.changes) return err("评注或办理授权发生变化，请刷新", 409);
  const updated = await find(env, id);
  return jsonResponse(
    withdraw
      ? { id, status: updated.status, revision: updated.revision }
      : await projection(env, updated, "admin", c, a),
  );
}
// Scheduler-specific revalidation: an isolated flag cannot authorize deletion.
export async function runScheduledCommentRetention(env) {
  if (env.RECORD_COMMENTS_RETENTION_APPROVED !== "true") return false;
  const current = await policy(env);
  if (!current.policy_approved) return false;
  await purgeExpiredComments(env);
  return true;
}
export async function purgeExpiredComments(env) {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM record_comments WHERE expires_at<=?").bind(
      now(),
    ),
    env.DB.prepare("DELETE FROM record_comment_rate WHERE expires_at<=?").bind(
      now(),
    ),
  ]);
}
export async function handleRecordComments(request, env, path) {
  try {
    const c = await policy(env);
    if (request.method !== "GET" && !originAllowed(request))
      return err("请求来源无效", 403);
    if (path === "/api/record-comments" && request.method === "GET")
      return await list(request, env, c, null, "public");
    const a = await siteAuth(request, env);
    if (a.error) return a.error;
    if (path === "/api/record-comments" && request.method === "POST")
      return await submit(request, env, c, a);
    if (path === "/api/record-comments/mine" && request.method === "GET")
      return await list(request, env, c, a, "mine");
    if (
      path === "/api/record-comments/admin/config" &&
      request.method === "GET"
    ) {
      if (!moderator(c, a) && requireRole(a.user, "Chairperson"))
        return err("无获准评注审核权限", 403);
      return jsonResponse(publicPolicy(c));
    }
    if (path === "/api/record-comments/admin" && request.method === "GET")
      return await list(request, env, c, a, "admin");
    if (
      path === "/api/record-comments/admin/maintenance" &&
      request.method === "POST"
    ) {
      if (!c.policy_approved || requireRole(a.user, "Chairperson"))
        return err("无获准清理权限", 403);
      await purgeExpiredComments(env);
      return jsonResponse({ done: true });
    }
    const admin = path.match(
        /^\/api\/record-comments\/admin\/(RC-[a-f0-9]{32})$/,
      ),
      withdraw = path.match(
        /^\/api\/record-comments\/(RC-[a-f0-9]{32})\/withdraw$/,
      );
    if (admin && request.method === "PUT") {
      if (!moderator(c, a)) return err("无获准评注审核权限", 403);
      return await mutate(request, env, c, a, admin[1], false);
    }
    if (withdraw && request.method === "POST")
      return await mutate(request, env, c, a, withdraw[1], true);
    return missing();
  } catch (error) {
    if (error instanceof TypeError) return err("请求格式无效或过大");
    return err("评注暂时不可办理", 503, "comments_unavailable");
  }
}
