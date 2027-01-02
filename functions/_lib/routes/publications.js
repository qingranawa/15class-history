import { withAuth } from "../middleware.js";
const tables = Object.freeze({
  announcement: "announcements",
  document: "committee_documents",
});
const chairs = ["Chairperson", "ExecutiveDeputyChair"];
const statuses = [
  "draft",
  "pending_review",
  "approved",
  "rejected",
  "scheduled",
  "published",
  "withdrawn",
  "archived",
];
const visibilities = [
  "public",
  "authenticated",
  "class_member",
  "committee",
  "explicit",
];
const effects = [
  "not_effective",
  "effective",
  "suspended",
  "repealed",
  "expired",
  "revised",
  "not_applicable",
];
const headers = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};
const json = (v, status = 200) => Response.json(v, { status, headers });
const now = () => new Date().toISOString();
const uid = (p) => p + "-" + crypto.randomUUID();
const parse = (s, f = null) => {
  try {
    return JSON.parse(s);
  } catch {
    return f;
  }
};
const digest = async (s) =>
  Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)),
    ),
    (b) => b.toString(16).padStart(2, "0"),
  ).join("");
class ApiError extends Error {
  constructor(message, status, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
function fail(message, status = 400, code = "invalid") {
  throw new ApiError(message, status, code);
}
const forbidden = () => fail("当前身份没有此操作权限", 403, "forbidden");
const notFound = () => fail("资料不存在或不可访问", 404, "not_found");
const conflict = () => fail("内容或授权已变化，请刷新后重试", 409, "conflict");
const stmt = (e, s, ...a) => e.DB.prepare(s).bind(...a);
const first = (e, s, ...a) => stmt(e, s, ...a).first();
const all = async (e, s, ...a) => (await stmt(e, s, ...a).all()).results || [];
const isKind = (k) => Object.hasOwn(tables, k);
const isId = (v, p) =>
  new RegExp(
    "^" + p + "-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$",
    "i",
  ).test(v || "");
const pubId = (k, id) => isId(id, k === "announcement" ? "ANN" : "DOC");
const isChair = (u) => !!u && chairs.includes(u.role);
const grant = (p, k, u) => isChair(u) && !!p?.[k]?.includes(u.id);
function string(v, max, required = false) {
  if (v == null && !required) return "";
  if (
    typeof v !== "string" ||
    v.length > max ||
    /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(v) ||
    (required && !v.trim())
  )
    fail("字段为空或超出允许长度");
  return v.trim();
}
function markdown(v) {
  const s = string(v, 40000, true);
  if (/!\[|^\s*\[[^\]]+\]:/m.test(s))
    fail("请以受控附件替代自动加载图片或引用式链接");
  if (
    /<\s*[!/?a-z]|(?:javascript|data|vbscript|file|https?|mailto)\s*:|\]\s*\(\s*\/\/|(?:token|password|secret|credential)=/i.test(
      s,
    )
  )
    fail("正文不得包含HTML、外部链接或凭据URL");
  for (const m of s.matchAll(/\]\s*\(\s*([^\s)]+)/g)) {
    if (!/^\/(?!\/)[a-z0-9/_.#-]+$/i.test(m[1]) && !/^#[\w-]+$/.test(m[1]))
      fail("链接必须指向安全站内路径");
  }
  return s;
}
function date(v, only = false) {
  if (v == null || v === "") return null;
  if (
    typeof v !== "string" ||
    !/^\d{4}-\d\d-\d\d(?:T\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d))?$/.test(
      v,
    ) ||
    !Number.isFinite(Date.parse(v))
  )
    fail("日期格式无效");
  const d = new Date(v).toISOString();
  if (/^\d{4}-\d\d-\d\d$/.test(v) && d.slice(0, 10) !== v) fail("日期无效");
  if (only && !/^\d{4}-\d\d-\d\d$/.test(v)) fail("成文日期无效");
  return only ? v : d;
}
async function body(r) {
  const raw = await r.text();
  if (raw.length > 410000) fail("请求体过大", 413, "too_large");
  const v = parse(raw);
  if (!v || typeof v !== "object" || Array.isArray(v)) fail("请求体格式错误");
  return v;
}
async function auth(r, e, required = false, allowNoticeSession = false) {
  const h = r.headers.get("Authorization");
  const noticeSession = allowNoticeSession && !h;
  if (!h && !noticeSession) {
    if (required) fail("请先登录", 401, "unauthenticated");
    return null;
  }
  if (!noticeSession && !/^Bearer (?!hpc_|hoa_|hor_)[^ ]+$/.test(h))
    forbidden();
  const a = await withAuth(r, e);
  if (a.error) fail(a.error, a.status, "unauthenticated");
  if (
    a.credentialType === "plugin" ||
    (noticeSession && a.credentialType !== "interactive")
  )
    forbidden();
  const u = a.user;
  if (
    !(await first(
      e,
      "SELECT id FROM users WHERE id=? AND is_active=1 AND deleted_at IS NULL",
      u.id,
    ))
  )
    fail("账户已停用", 401, "unauthenticated");
  const m = u.roster_exam_no
    ? await first(
        e,
        "SELECT 1 FROM class_roster WHERE exam_no=? AND bound_at IS NOT NULL AND revoked_at IS NULL",
        u.roster_exam_no,
      )
    : null;
  return {
    ...u,
    member: !!m,
    sessionHash: h ? await digest(h.slice(7)) : null,
    ...(allowNoticeSession && a.credentialType === "interactive"
      ? { noticeSessionId: a.session.id }
      : {}),
  };
}
async function adminAuth(r, e) {
  const u = await auth(r, e, true);
  if (!isChair(u)) forbidden();
  return u;
}
async function policy(e) {
  if (
    typeof e.PUBLICATIONS_POLICY !== "string" ||
    !e.PUBLICATIONS_POLICY_SHA256 ||
    (await digest(e.PUBLICATIONS_POLICY)) !== e.PUBLICATIONS_POLICY_SHA256
  )
    return null;
  const p = parse(e.PUBLICATIONS_POLICY);
  if (
    !p ||
    typeof p.reference !== "string" ||
    !/^[A-Za-z0-9._-]{8,120}$/.test(p.reference)
  )
    return null;
  for (const k of [
    "review_ids",
    "publish_ids",
    "effect_ids",
    "visibility_ids",
    "category_ids",
  ])
    if (
      !Array.isArray(p[k]) ||
      p[k].length > 30 ||
      p[k].some((id) => !Number.isInteger(id) || id < 1)
    )
      return null;
  if (p.decisions == null) p.decisions = [];
  if (
    !Array.isArray(p.decisions) ||
    p.decisions.length > 500 ||
    p.decisions.some(
      (d) =>
        !d ||
        (!isId(d.publication_id, "ANN") && !isId(d.publication_id, "DOC")) ||
        !formalActions.has(d.action) ||
        typeof d.reference !== "string" ||
        !/^[A-Za-z0-9_.-]{8,120}$/.test(d.reference),
    )
  )
    return null;
  return p;
}
const decision = (p, id, action, ref) =>
  p?.decisions?.some(
    (d) =>
      d.publication_id === id && d.action === action && d.reference === ref,
  );
const capability = (p, u) => ({
  create: isChair(u),
  manage_categories: grant(p, "category_ids", u),
  publish_enabled: grant(p, "publish_ids", u),
});
const editable = (s) => s === "draft" || s === "rejected";
function allowed(row, u, p, e) {
  if (!isChair(u)) return [];
  const a = [],
    s = row.status;
  if (editable(s))
    a.push("edit", "upload_attachment", "delete_attachment", "submit");
  if (
    s === "pending_review" &&
    row.editor_id !== u.id &&
    row.author_id !== u.id &&
    grant(p, "review_ids", u)
  )
    a.push("approve", "reject");
  if (
    s === "approved" &&
    grant(p, "publish_ids", u) &&
    grant(p, "visibility_ids", u)
  ) {
    a.push("publish");
    if (e.PUBLICATIONS_SCHEDULER_ENABLED === "true") a.push("schedule");
  }
  if (s === "scheduled" && grant(p, "publish_ids", u))
    a.push("cancel_schedule");
  if (row.public_json && !["withdrawn", "archived"].includes(s)) {
    if (s === "published") a.push("correct");
    if (grant(p, "publish_ids", u)) a.push("withdraw", "archive");
    if (s === "published" && grant(p, "publish_ids", u)) a.push("pin", "unpin");
    if (row.id.startsWith("DOC-") && grant(p, "effect_ids", u))
      a.push("suspend", "repeal", "restore_effect", "revise");
  }
  return a;
}
function actor(u) {
  return {
    sql: "EXISTS(SELECT 1 FROM users WHERE id=? AND role=? AND is_active=1 AND deleted_at IS NULL) AND NOT EXISTS(SELECT 1 FROM revoked_session_tokens WHERE token_hash=?)",
    args: [u.id, u.role, u.sessionHash],
  };
}
function revision(r) {
  const h = r.headers.get("If-Match"),
    match = /^(?:"([1-9]\d*)"|([1-9]\d*))$/.exec(h || "");
  const value = Number(match?.[1] || match?.[2]);
  if (!match || !Number.isSafeInteger(value))
    fail("缺少有效 If-Match", 428, "revision_required");
  return value;
}
async function idem(r, e, u, v) {
  const key = r.headers.get("Idempotency-Key");
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(key || ""))
    fail("缺少有效幂等键", 400, "idempotency_required");
  const hash = await digest(
    JSON.stringify([
      r.method,
      new URL(r.url).pathname,
      r.headers.get("If-Match"),
      v,
    ]),
  );
  const previous = await first(
    e,
    "SELECT request_hash,response_json,http_status FROM publication_mutations WHERE actor_id=? AND request_key=?",
    u.id,
    key,
  );
  if (previous && previous.request_hash !== hash) conflict();
  return { key, hash, previous };
}
const replay = (i) =>
  json(parse(i.previous.response_json), i.previous.http_status);
function audit(e, k, id, u, action, reason, ref, rev, t, m) {
  return stmt(
    e,
    "INSERT INTO publication_audit(id,kind,publication_id,actor_id,action,reason,authority_reference,revision,at) SELECT ?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM " +
      t +
      " WHERE id=? AND last_mutation=?)",
    uid("AUD"),
    k,
    id,
    u,
    action,
    reason,
    ref,
    rev,
    now(),
    id,
    m,
  );
}
function receipt(e, u, i, result, status, t, id, m) {
  return stmt(
    e,
    "INSERT INTO publication_mutations(actor_id,request_key,request_hash,response_json,http_status,created_at) SELECT ?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM " +
      t +
      " WHERE id=? AND last_mutation=?)",
    u.id,
    i.key,
    i.hash,
    JSON.stringify(result),
    status,
    now(),
    id,
    m,
  );
}
async function batch(e, commands, u, i) {
  try {
    const r = await e.DB.batch(commands);
    if (r[0]?.meta?.changes === 1) return null;
    conflict();
  } catch (error) {
    const old = await first(
      e,
      "SELECT request_hash,response_json,http_status FROM publication_mutations WHERE actor_id=? AND request_key=?",
      u.id,
      i.key,
    );
    if (old && old.request_hash === i.hash)
      return json(parse(old.response_json), old.http_status);
    if (error instanceof ApiError) throw error;
    if (/constraint|unique/i.test(String(error))) conflict();
    throw error;
  }
}
function visible(s, u) {
  if (!s || !["published", "archived"].includes(s.status)) return false;
  switch (s.visibility) {
    case "public":
      return true;
    case "authenticated":
      return !!u;
    case "class_member":
      return !!u?.member;
    case "committee":
      return !!u && u.role !== "user";
    case "explicit":
      return !!u && s.audience_user_ids?.includes(u.id);
    default:
      return false;
  }
}
function effect(s) {
  if (s.kind === "announcement" || s.effect_status === "not_applicable")
    return "not_applicable";
  if (["suspended", "repealed", "revised"].includes(s.effect_status))
    return s.effect_status;
  if (s.expires_at && s.expires_at <= now()) return "expired";
  if (s.effective_from && s.effective_from > now()) return "not_effective";
  return "effective";
}
function safe(s, detail = true) {
  const { audience_user_ids: _audience, ...v } = s;
  v.effect_status = effect(s);
  if (!detail) {
    delete v.body;
    delete v.attachments;
    delete v.relations;
  }
  return v;
}
function page(url) {
  const p = Number(url.searchParams.get("page") || 1),
    n = Number(url.searchParams.get("page_size") || 20);
  if (
    !Number.isInteger(p) ||
    p < 1 ||
    p > 10000 ||
    !Number.isInteger(n) ||
    n < 1 ||
    n > 100
  )
    fail("分页参数无效");
  return { page: p, page_size: n, off: (p - 1) * n };
}
function filters(url, x, admin = false) {
  const sql = [],
    args = [];
  const q = url.searchParams.get("q");
  if (q) {
    const v = string(q, 120);
    sql.push(
      "(instr(json_extract(" +
        x +
        ",'$.title'),?)>0 OR instr(COALESCE(json_extract(" +
        x +
        ",'$.number'),''),?)>0 OR instr(json_extract(" +
        x +
        ",'$.summary'),?)>0)",
    );
    args.push(v, v, v);
  }
  for (const [key, valid] of [
    ["status", statuses],
    ["visibility", visibilities],
    ["category_id", null],
    ["effect_status", effects],
  ]) {
    const value = url.searchParams.get(key);
    if (!value) continue;
    if ((valid && !valid.includes(value)) || (!valid && !isId(value, "CAT")))
      fail("筛选参数无效");
    if (key === "effect_status") {
      const pub = admin ? "public_json" : x;
      sql.push(
        "(CASE WHEN json_extract(" +
          x +
          ",'$.kind')='announcement' THEN 'not_applicable' WHEN " +
          pub +
          " IS NULL THEN 'not_effective' WHEN json_extract(" +
          pub +
          ",'$.effect_status') IN ('suspended','repealed','revised','not_applicable') THEN json_extract(" +
          pub +
          ",'$.effect_status') WHEN json_extract(" +
          pub +
          ",'$.expires_at')<=? THEN 'expired' WHEN json_extract(" +
          pub +
          ",'$.effective_from')>? THEN 'not_effective' ELSE 'effective' END)=?",
      );
      const tick = now();
      args.push(tick, tick, value);
    } else {
      sql.push(
        (admin && key === "status"
          ? "status"
          : "json_extract(" + x + ",'$." + key + "')") + "=?",
      );
      args.push(value);
    }
  }
  return { sql, args };
}
function adminSummary(row, u, p, e) {
  const {
    body: _body,
    attachments: _attachments,
    relations: _relations,
    audience_user_ids: _audience,
    ...rest
  } = dto(row, u, p, e);
  return rest;
}
function visibilityWhere(u) {
  return {
    sql: "public_json IS NOT NULL AND json_extract(public_json,'$.status') IN ('published','archived') AND (json_extract(public_json,'$.visibility')='public' OR (?=1 AND json_extract(public_json,'$.visibility')='authenticated') OR (?=1 AND json_extract(public_json,'$.visibility')='class_member') OR (?=1 AND json_extract(public_json,'$.visibility')='committee') OR (? IS NOT NULL AND json_extract(public_json,'$.visibility')='explicit' AND EXISTS(SELECT 1 FROM json_each(public_json,'$.audience_user_ids') WHERE value=?)))",
    args: [
      u ? 1 : 0,
      u?.member ? 1 : 0,
      u && u.role !== "user" ? 1 : 0,
      u?.id ?? null,
      u?.id ?? null,
    ],
  };
}
async function list(e, k, u, url, important = false) {
  const v = visibilityWhere(u),
    f = filters(url, "public_json"),
    where = [v.sql, ...f.sql],
    args = [...v.args, ...f.args],
    t = tables[k];
  if (important) {
    where.push(
      "json_extract(public_json,'$.important')=1 AND json_extract(public_json,'$.status')='published' AND (json_extract(public_json,'$.expires_at') IS NULL OR json_extract(public_json,'$.expires_at')>?)",
    );
    args.push(now());
  }
  const condition = where.join(" AND "),
    p = important
      ? {
          page: 1,
          page_size: Math.min(
            10,
            Math.max(1, Math.floor(Number(url.searchParams.get("limit")) || 5)),
          ),
          off: 0,
        }
      : page(url);
  const rows = await all(
    e,
    "SELECT public_json FROM " +
      t +
      " WHERE " +
      condition +
      " ORDER BY json_extract(public_json,'$.pinned') DESC,json_extract(public_json,'$.published_at') DESC,id LIMIT ? OFFSET ?",
    ...args,
    p.page_size,
    p.off,
  );
  const items = rows.map((r) => safe(parse(r.public_json), false));
  if (important) return json({ items });
  const total = (
    await first(
      e,
      "SELECT COUNT(*) n FROM " + t + " WHERE " + condition,
      ...args,
    )
  ).n;
  return json({ items, total, page: p.page, page_size: p.page_size });
}
async function relations(e, s, u) {
  const out = [];
  for (const rel of s.relations || []) {
    if (rel.kind === "clause") {
      out.push(rel);
      continue;
    }
    if (rel.kind === "record") {
      const r = await first(
        e,
        "SELECT id FROM records WHERE id=? AND status='approved' AND access_level<=?",
        Number(rel.target_id),
        u?.access_level ?? 0,
      );
      if (r) out.push(rel);
      continue;
    }
    const r = await first(
      e,
      "SELECT public_json FROM " + tables[rel.kind] + " WHERE id=?",
      rel.target_id,
    );
    if (visible(parse(r?.public_json), u)) out.push(rel);
  }
  return out;
}
async function attachment(e, k, id, aid, url) {
  if (!isId(aid, "ATT")) notFound();
  const a = await first(
    e,
    "SELECT id,filename,mime,size,data_base64 FROM publication_attachments WHERE kind=? AND publication_id=? AND id=?",
    k,
    id,
    aid,
  );
  if (!a) notFound();
  if (url.searchParams.get("format") === "base64") return json(a);
  return new Response(
    Uint8Array.from(atob(a.data_base64), (c) => c.charCodeAt(0)),
    {
      headers: {
        ...headers,
        "Content-Type": "application/octet-stream",
        "Content-Disposition":
          "attachment; filename*=UTF-8''" + encodeURIComponent(a.filename),
        "Content-Security-Policy": "default-src 'none'; sandbox",
      },
    },
  );
}
async function publicDetail(e, k, id, u, tail, url) {
  if (!pubId(k, id)) notFound();
  const row = await first(
      e,
      "SELECT public_json FROM " + tables[k] + " WHERE id=?",
      id,
    ),
    s = parse(row?.public_json);
  if (!visible(s, u)) notFound();
  if (!tail.length)
    return json({ ...safe(s), relations: await relations(e, s, u) });
  if (tail.length === 1 && tail[0] === "versions") {
    const items = [];
    for (const r of await all(
      e,
      "SELECT version_id,revision,created_at,action,snapshot FROM publication_versions WHERE kind=? AND publication_id=? ORDER BY revision DESC LIMIT 100",
      k,
      id,
    )) {
      const v = parse(r.snapshot);
      if (!visible(v, u)) continue;
      const sv = safe(v);
      if (
        k === "document" &&
        v.version_id !== s.version_id &&
        sv.effect_status !== "not_applicable"
      )
        sv.effect_status = "revised";
      sv.attachments = (sv.attachments || []).filter((a) =>
        s.attachments?.some((b) => b.id === a.id),
      );
      sv.relations = await relations(e, v, u);
      items.push({ ...r, snapshot: sv });
    }
    return json({ items });
  }
  if (
    tail.length === 2 &&
    tail[0] === "attachments" &&
    s.attachments?.some((a) => a.id === tail[1])
  )
    return attachment(e, k, id, tail[1], url);
  notFound();
}
async function draft(e, k, b, previous = {}) {
  const v = { ...previous, ...b };
  let categoryName = null;
  const category = v.category_id || null;
  if (category) {
    if (!isId(category, "CAT")) fail("分类无效");
    const c = await first(
      e,
      "SELECT name FROM publication_categories WHERE id=? AND kind=? AND active=1",
      category,
      k,
    );
    if (!c) fail("分类不存在或已停用");
    categoryName = c.name;
  }
  const visibility = v.visibility ?? "committee";
  if (!visibilities.includes(visibility)) fail("访问范围无效");
  let audience = [];
  if (visibility === "explicit") {
    if (
      !Array.isArray(v.audience_user_ids) ||
      v.audience_user_ids.length < 1 ||
      v.audience_user_ids.length > 50 ||
      v.audience_user_ids.some((x) => !Number.isInteger(x) || x <= 0)
    )
      fail("指定受众无效");
    audience = [...new Set(v.audience_user_ids)];
    const row = await first(
      e,
      "SELECT COUNT(*) n FROM users WHERE is_active=1 AND deleted_at IS NULL AND id IN (" +
        audience.map(() => "?").join(",") +
        ")",
      ...audience,
    );
    if (row.n !== audience.length) fail("指定受众不存在或已停用");
  }
  const effective = date(v.effective_from),
    expires = date(v.expires_at);
  if (effective && expires && expires <= effective)
    fail("到期时间必须晚于生效时间");
  const rels = [];
  if (v.relations != null) {
    if (!Array.isArray(v.relations) || v.relations.length > 20)
      fail("关联格式无效");
    for (const r of v.relations) {
      if (
        !r ||
        !["clause", "record", "document", "announcement"].includes(r.kind)
      )
        fail("关联类型无效");
      const target = String(r.target_id ?? "");
      if (["clause", "record"].includes(r.kind)) {
        if (!/^\d{1,9}$/.test(target) || Number(target) < 1)
          fail("关联编号无效");
        if (
          r.kind === "record" &&
          !(await first(e, "SELECT id FROM records WHERE id=?", Number(target)))
        )
          fail("关联史事不存在");
      } else if (
        !pubId(r.kind, target) ||
        !(await first(
          e,
          "SELECT id FROM " + tables[r.kind] + " WHERE id=?",
          target,
        ))
      )
        fail("关联公文不存在");
      const relation_type = r.relation_type ?? "references";
      if (
        ![
          "references",
          "amends",
          "repeals",
          "corrects",
          "implements",
          "related",
        ].includes(relation_type)
      )
        fail("关联关系类型无效");
      rels.push({
        kind: r.kind,
        relation_type,
        target_id: target,
        ...(r.label ? { label: string(r.label, 100) } : {}),
      });
    }
  }
  return {
    kind: k,
    effect_applicable: k === "document" && v.effect_applicable !== false,
    title: string(v.title, 160, true),
    number: string(v.number, 100) || null,
    summary: string(v.summary, 800, true),
    body: markdown(v.body),
    category_id: category,
    category_name: categoryName,
    issuer: string(v.issuer, 160, true),
    signatory: string(v.signatory, 140),
    issue_date: date(v.issue_date, true),
    effective_from: effective,
    expires_at: expires,
    visibility,
    audience_user_ids: audience,
    important: v.important === true,
    pinned: v.pinned === true,
    relations: rels,
    attachments: previous.attachments || [],
  };
}
function dto(row, u, p, e) {
  const s = parse(row.draft_json),
    pub = parse(row.public_json);
  return {
    ...s,
    id: row.id,
    status: row.status,
    effect_status: pub
      ? effect(pub)
      : s.kind === "announcement"
        ? "not_applicable"
        : "not_effective",
    publish_at: row.publish_at ?? null,
    published_at: pub?.published_at ?? null,
    revision: row.revision,
    allowed_actions: allowed(row, u, p, e),
  };
}
const keyOf = (s) => s.number?.normalize("NFKC").toLowerCase() ?? null;
async function create(r, e, k, u, p) {
  const b = await body(r),
    i = await idem(r, e, u, b);
  if (i.previous) return replay(i);
  const s = await draft(e, k, b),
    t = tables[k],
    id = uid(k === "announcement" ? "ANN" : "DOC"),
    m = uid("MUT"),
    time = now(),
    guard = actor(u);
  const row = {
      id,
      draft_json: JSON.stringify(s),
      status: "draft",
      revision: 1,
      author_id: u.id,
      editor_id: u.id,
    },
    result = dto(row, u, p, e);
  const commands = [
    stmt(
      e,
      "INSERT INTO " +
        t +
        "(id,number_key,draft_json,author_id,editor_id,last_mutation,created_at,updated_at) SELECT ?,?,?,?,?,?,?,? WHERE " +
        guard.sql,
      id,
      keyOf(s),
      row.draft_json,
      u.id,
      u.id,
      m,
      time,
      time,
      ...guard.args,
    ),
    audit(e, k, id, u.id, "create", null, null, 1, t, m),
    receipt(e, u, i, result, 201, t, id, m),
  ];
  return (await batch(e, commands, u, i)) || json(result, 201);
}

function fileInput(b) {
  const filename = string(b.filename, 120, true),
    mime = b.mime;
  if (
    /[\\/:\r\n]/.test(filename) ||
    !["application/pdf", "text/plain", "image/png", "image/jpeg"].includes(
      mime,
    ) ||
    typeof b.content_base64 !== "string" ||
    b.content_base64.length > 350000 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(b.content_base64)
  )
    fail("附件格式或体积无效");
  let raw;
  try {
    raw = atob(b.content_base64);
  } catch {
    fail("附件编码无效");
  }
  if (!raw || raw.length > 262144 || btoa(raw) !== b.content_base64)
    fail("附件体积或编码无效");
  if (
    mime === "application/pdf" &&
    (!raw.startsWith("%PDF-") ||
      /\/(?:JavaScript|JS|Launch|EmbeddedFile|OpenAction)\b/i.test(raw))
  )
    fail("PDF包含不支持的内容");
  if (
    (mime === "image/png" && !raw.startsWith("\x89PNG\r\n\x1a\n")) ||
    (mime === "image/jpeg" && !raw.startsWith("\xff\xd8\xff"))
  )
    fail("图片格式不符");
  if (mime === "text/plain") {
    try {
      new TextDecoder("utf-8", { fatal: true }).decode(
        Uint8Array.from(raw, (x) => x.charCodeAt(0)),
      );
    } catch {
      fail("文本须为UTF-8");
    }
    if (raw.includes("\0")) fail("文本格式无效");
  }
  return {
    id: uid("ATT"),
    filename,
    mime,
    size: raw.length,
    data_base64: b.content_base64,
  };
}
const formalActions = new Set([
  "publish",
  "schedule",
  "withdraw",
  "archive",
  "suspend",
  "repeal",
  "restore_effect",
  "revise",
  "pin",
  "unpin",
]);
function publicationSnapshot(row, s, time, rev) {
  return {
    ...s,
    id: row.id,
    status: "published",
    effect_status:
      s.kind === "announcement" || s.effect_applicable === false
        ? "not_applicable"
        : "not_effective",
    published_at: time,
    publish_at: row.publish_at || time,
    revision: rev,
    version_id: uid("VER"),
  };
}
async function mutation(r, e, k, id, u, p, tail) {
  const t = tables[k];
  if (!pubId(k, id)) notFound();
  const row = await first(e, "SELECT * FROM " + t + " WHERE id=?", id);
  if (!row) notFound();
  const method = r.method,
    b = method === "DELETE" ? {} : await body(r),
    i = await idem(r, e, u, b);
  if (i.previous) return replay(i);
  const expected = revision(r);
  if (row.revision !== expected) conflict();
  const choices = allowed(row, u, p, e),
    s = parse(row.draft_json),
    oldPublic = parse(row.public_json);
  let next = { ...row },
    action,
    reason = null,
    ref = null,
    added = null,
    version = null;
  if (!tail.length && method === "PUT") {
    action = "edit";
    if (!choices.includes(action)) forbidden();
    const edited = await draft(e, k, b, s);
    if (oldPublic && keyOf(edited) !== keyOf(oldPublic))
      fail("已公布文号不得改变");
    next.draft_json = JSON.stringify(edited);
    next.number_key = keyOf(edited);
    next.editor_id = u.id;
    next.reviewer_id = null;
    next.status = "draft";
  } else if (
    tail[0] === "attachments" &&
    tail.length === 1 &&
    method === "POST"
  ) {
    action = "upload_attachment";
    if (!choices.includes(action)) forbidden();
    if (s.attachments.length >= 4) fail("附件最多四项");
    added = fileInput(b);
    const { data_base64: _data, ...meta } = added;
    next.draft_json = JSON.stringify({
      ...s,
      attachments: [...s.attachments, meta],
    });
    next.editor_id = u.id;
    next.reviewer_id = null;
    next.status = "draft";
  } else if (
    tail[0] === "attachments" &&
    tail.length === 2 &&
    method === "DELETE"
  ) {
    action = "delete_attachment";
    if (!choices.includes(action)) forbidden();
    if (!s.attachments.some((a) => a.id === tail[1])) notFound();
    next.draft_json = JSON.stringify({
      ...s,
      attachments: s.attachments.filter((a) => a.id !== tail[1]),
    });
    next.editor_id = u.id;
    next.reviewer_id = null;
    next.status = "draft";
  } else if (tail.length === 1 && tail[0] === "action" && method === "POST") {
    action = b.action;
    if (typeof action !== "string" || !choices.includes(action)) forbidden();
    reason =
      string(
        b.reason,
        600,
        [
          "reject",
          "correct",
          "withdraw",
          "revise",
          "repeal",
          "suspend",
        ].includes(action),
      ) || null;
    if (formalActions.has(action)) {
      if (k === "document" && !["pin", "unpin"].includes(action)) {
        ref = string(b.authority_reference, 120, true);
        if (
          !/^[A-Za-z0-9_.-]{8,120}$/.test(ref) ||
          !decision(p, id, action, ref)
        )
          forbidden();
      } else {
        // Routine notices and pin controls derive authority from the approved
        // role-policy reference, never from a self-asserted decision number.
        ref = p.reference;
      }
    }
    switch (action) {
      case "submit":
        next.status = "pending_review";
        next.reviewer_id = null;
        break;
      case "approve":
        ref = p.reference;
        next.status = "approved";
        next.reviewer_id = u.id;
        break;
      case "reject":
        ref = p.reference;
        next.status = "rejected";
        next.reviewer_id = u.id;
        break;
      case "publish":
      case "schedule": {
        if (!s.signatory || !s.issue_date) fail("请填写签发落款与成文日期");
        if (
          !row.reviewer_id ||
          row.reviewer_id === row.editor_id ||
          row.reviewer_id === row.author_id ||
          !p.review_ids.includes(row.reviewer_id)
        )
          forbidden();
        const reviewer = await first(
          e,
          "SELECT id FROM users WHERE id=? AND role IN ('Chairperson','ExecutiveDeputyChair') AND is_active=1 AND deleted_at IS NULL",
          row.reviewer_id,
        );
        if (!reviewer) forbidden();
        // Recheck the current category, explicit audience, relation and Markdown contract at the publication boundary.
        const checked = await draft(e, k, s, s);
        if (JSON.stringify(checked) !== JSON.stringify(s)) conflict();
        if (action === "schedule") {
          next.publish_at = date(b.publish_at);
          if (!next.publish_at || next.publish_at <= now())
            fail("计划发布时间必须在未来");
          next.status = "scheduled";
          next.scheduled_actor_id = u.id;
          next.scheduled_policy_hash = e.PUBLICATIONS_POLICY_SHA256;
          next.authority_reference = ref;
        } else {
          next.publish_at = now();
          next.status = "published";
          version = publicationSnapshot(next, s, now(), expected + 1);
          next.public_json = JSON.stringify(version);
          next.scheduled_actor_id = null;
          next.scheduled_policy_hash = null;
          next.authority_reference = ref;
        }
        break;
      }
      case "cancel_schedule":
        next.status = "approved";
        next.publish_at = null;
        next.scheduled_actor_id = null;
        next.scheduled_policy_hash = null;
        break;
      case "correct":
      case "revise":
        next.status = "draft";
        next.editor_id = u.id;
        next.reviewer_id = null;
        next.publish_at = null;
        break;
      case "withdraw":
        next.status = "withdrawn";
        next.public_json = null;
        next.publish_at = null;
        next.scheduled_actor_id = null;
        next.scheduled_policy_hash = null;
        break;
      case "archive":
        next.status = "archived";
        next.public_json = JSON.stringify({ ...oldPublic, status: "archived" });
        next.publish_at = null;
        next.scheduled_actor_id = null;
        next.scheduled_policy_hash = null;
        break;
      case "pin":
      case "unpin":
        next.public_json = JSON.stringify({
          ...oldPublic,
          pinned: action === "pin",
        });
        next.draft_json = JSON.stringify({ ...s, pinned: action === "pin" });
        break;
      case "suspend":
      case "repeal":
      case "restore_effect":
        if (
          (action === "restore_effect" &&
            oldPublic.effect_status !== "suspended") ||
          (action !== "restore_effect" &&
            oldPublic.effect_status === "repealed")
        )
          fail("当前效力状态不允许操作", 409, "conflict");
        next.public_json = JSON.stringify({
          ...oldPublic,
          effect_status:
            action === "suspend"
              ? "suspended"
              : action === "repeal"
                ? "repealed"
                : "not_effective",
        });
        break;
      default:
        forbidden();
    }
  } else notFound();
  const m = uid("MUT"),
    guard = actor(u);
  next.revision = expected + 1;
  const result = dto(next, u, p, e),
    formallyPublish = action === "publish" || action === "schedule";
  const approvalGuard = formallyPublish
    ? " AND EXISTS(SELECT 1 FROM users WHERE id=? AND is_active=1 AND deleted_at IS NULL AND role IN ('Chairperson','ExecutiveDeputyChair'))"
    : "";
  const commands = [
    stmt(
      e,
      "UPDATE " +
        t +
        " SET number_key=?,draft_json=?,public_json=?,status=?,revision=?,editor_id=?,reviewer_id=?,publish_at=?,scheduled_actor_id=?,scheduled_policy_hash=?,authority_reference=?,last_mutation=?,updated_at=? WHERE id=? AND revision=? AND " +
        guard.sql +
        approvalGuard,
      next.number_key,
      next.draft_json,
      next.public_json,
      next.status,
      next.revision,
      next.editor_id,
      next.reviewer_id,
      next.publish_at,
      next.scheduled_actor_id,
      next.scheduled_policy_hash,
      next.authority_reference,
      m,
      now(),
      id,
      expected,
      ...guard.args,
      ...(formallyPublish ? [row.reviewer_id] : []),
    ),
  ];
  if (added)
    commands.push(
      stmt(
        e,
        "INSERT INTO publication_attachments(id,kind,publication_id,filename,mime,size,data_base64,uploaded_by,created_at) SELECT ?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM " +
          t +
          " WHERE id=? AND last_mutation=?)",
        added.id,
        k,
        id,
        added.filename,
        added.mime,
        added.size,
        added.data_base64,
        u.id,
        now(),
        id,
        m,
      ),
    );
  if (version) commands.push(versionStmt(e, k, id, version, t, m, oldPublic));
  commands.push(
    audit(e, k, id, u.id, action, reason, ref, next.revision, t, m),
    receipt(e, u, i, result, 200, t, id, m),
  );
  return (await batch(e, commands, u, i)) || json(result);
}
function versionStmt(e, k, id, v, t, m, previous) {
  return stmt(
    e,
    "INSERT INTO publication_versions(version_id,kind,publication_id,revision,created_at,action,snapshot) SELECT ?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM " +
      t +
      " WHERE id=? AND last_mutation=?)",
    v.version_id,
    k,
    id,
    v.revision,
    v.published_at,
    previous ? "revision" : "publish",
    JSON.stringify(v),
    id,
    m,
  );
}
async function admin(e, r, k, u, p, tail, url) {
  if (!tail.length) {
    if (r.method === "POST") return create(r, e, k, u, p);
    if (r.method === "GET") {
      const t = tables[k],
        f = filters(url, "draft_json", true),
        where = f.sql.length ? f.sql.join(" AND ") : "1",
        q = page(url);
      const rows = await all(
        e,
        "SELECT * FROM " +
          t +
          " WHERE " +
          where +
          " ORDER BY updated_at DESC,id LIMIT ? OFFSET ?",
        ...f.args,
        q.page_size,
        q.off,
      );
      const total = (
        await first(
          e,
          "SELECT COUNT(*) n FROM " + t + " WHERE " + where,
          ...f.args,
        )
      ).n;
      return json({
        items: rows.map((x) => adminSummary(x, u, p, e)),
        total,
        page: q.page,
        page_size: q.page_size,
        capabilities: capability(p, u),
      });
    }
    notFound();
  }
  const [id, ...rest] = tail;
  if (!pubId(k, id)) notFound();
  const row = await first(e, "SELECT * FROM " + tables[k] + " WHERE id=?", id);
  if (!row) notFound();
  if (r.method === "GET") {
    if (!rest.length) return json(dto(row, u, p, e));
    if (rest.length === 1 && rest[0] === "versions") {
      const items = await all(
        e,
        "SELECT version_id,revision,created_at,action,snapshot FROM publication_versions WHERE kind=? AND publication_id=? ORDER BY revision DESC LIMIT 100",
        k,
        id,
      );
      return json({
        items: items.map((v) => ({ ...v, snapshot: parse(v.snapshot) })),
      });
    }
    if (rest.length === 1 && rest[0] === "audit")
      return json({
        items: await all(
          e,
          "SELECT id,action,actor_id,at,reason,authority_reference,revision FROM publication_audit WHERE kind=? AND publication_id=? ORDER BY at DESC,id DESC LIMIT 200",
          k,
          id,
        ),
      });
    if (rest.length === 2 && rest[0] === "attachments") {
      const d = parse(row.draft_json),
        s = parse(row.public_json);
      if (
        ![...(d.attachments || []), ...(s?.attachments || [])].some(
          (a) => a.id === rest[1],
        )
      )
        notFound();
      return attachment(e, k, id, rest[1], url);
    }
    notFound();
  }
  return mutation(r, e, k, id, u, p, rest);
}
async function category(e, r, u, p, tail, url) {
  const t = "publication_categories";
  if (r.method === "GET") {
    const k = url.searchParams.get("kind"),
      rows = await all(
        e,
        "SELECT * FROM publication_categories" +
          (isKind(k) ? " WHERE kind=?" : "") +
          " ORDER BY kind,name",
        ...(isKind(k) ? [k] : []),
      );
    return json({
      items: rows.map((v) => ({
        id: v.id,
        kind: v.kind,
        name: v.name,
        active: !!v.active,
        revision: v.revision,
        allowed_actions: grant(p, "category_ids", u) ? ["edit"] : [],
      })),
      capabilities: capability(p, u),
    });
  }
  if (!grant(p, "category_ids", u)) forbidden();
  const b = await body(r),
    i = await idem(r, e, u, b);
  if (i.previous) return replay(i);
  const id = tail[0] || uid("CAT"),
    m = uid("MUT"),
    guard = actor(u),
    name = string(b.name, 80, true),
    active = b.active === false ? 0 : 1;
  let k, rev, command;
  if (r.method === "POST" && !tail.length) {
    k = b.kind;
    if (!isKind(k)) fail("分类类型无效");
    rev = 1;
    command = stmt(
      e,
      "INSERT INTO publication_categories(id,kind,name,active,revision,last_mutation) SELECT ?,?,?,?,?,? WHERE " +
        guard.sql,
      id,
      k,
      name,
      active,
      rev,
      m,
      ...guard.args,
    );
  } else if (r.method === "PUT" && tail.length === 1 && isId(id, "CAT")) {
    const old = await first(
      e,
      "SELECT * FROM publication_categories WHERE id=?",
      id,
    );
    if (!old) notFound();
    if (old.revision !== revision(r)) conflict();
    k = old.kind;
    rev = old.revision + 1;
    command = stmt(
      e,
      "UPDATE publication_categories SET name=?,active=?,revision=?,last_mutation=? WHERE id=? AND revision=? AND " +
        guard.sql,
      name,
      active,
      rev,
      m,
      id,
      old.revision,
      ...guard.args,
    );
  } else notFound();
  const result = {
      id,
      kind: k,
      name,
      active: !!active,
      revision: rev,
      allowed_actions: ["edit"],
    },
    status = r.method === "POST" ? 201 : 200;
  return (
    (await batch(
      e,
      [
        command,
        audit(
          e,
          k,
          id,
          u.id,
          "category_" + r.method.toLowerCase(),
          null,
          p.reference,
          rev,
          t,
          m,
        ),
        receipt(e, u, i, result, status, t, id, m),
      ],
      u,
      i,
    )) || json(result, status)
  );
}
async function publicCategories(e, u, url) {
  const k = url.searchParams.get("kind");
  if (!isKind(k)) fail("分类类型无效");
  const v = visibilityWhere(u);
  const items = await all(
    e,
    "SELECT DISTINCT json_extract(public_json,'$.category_id') AS id,json_extract(public_json,'$.category_name') AS name FROM " +
      tables[k] +
      " WHERE " +
      v.sql +
      " AND json_extract(public_json,'$.category_id') IS NOT NULL ORDER BY name LIMIT 200",
    ...v.args,
  );
  return json({
    items: items.map((x) => ({ ...x, kind: k, revision: 1, active: true })),
  });
}
async function summary(e, u, p) {
  const counts = {},
    recent = [];
  for (const k of Object.keys(tables)) {
    counts[k] = Object.fromEntries(statuses.map((s) => [s, 0]));
    for (const r of await all(
      e,
      "SELECT status,COUNT(*) n FROM " + tables[k] + " GROUP BY status",
    ))
      counts[k][r.status] = r.n;
    for (const r of await all(
      e,
      "SELECT * FROM " +
        tables[k] +
        " WHERE public_json IS NOT NULL ORDER BY json_extract(public_json,'$.published_at') DESC,id LIMIT 5",
    ))
      recent.push({
        ...safe(parse(r.public_json), false),
        allowed_actions: allowed(r, u, p, e),
      });
  }
  return json({
    counts,
    recent: recent
      .sort((a, b) => b.published_at.localeCompare(a.published_at))
      .slice(0, 5),
    capabilities: capability(p, u),
  });
}
async function notices(e, r, u, tail, url) {
  const v = visibilityWhere(u),
    time = now(),
    condition =
      v.sql +
      " AND json_extract(public_json,'$.status')='published' AND json_extract(public_json,'$.important')=1 AND (json_extract(public_json,'$.expires_at') IS NULL OR json_extract(public_json,'$.expires_at')>?)",
    args = [...v.args, time];
  if (r.method === "GET" && !tail.length) {
    const q = page(url),
      union = Object.values(tables)
        .map((t) => "SELECT id,public_json FROM " + t + " WHERE " + condition)
        .join(" UNION ALL "),
      both = [...args, ...args];
    const rows = await all(
      e,
      "SELECT id,public_json,(SELECT read_at FROM publication_notice_reads WHERE user_id=? AND publication_id=notice.id AND version_id=json_extract(notice.public_json,'$.version_id')) AS read_at FROM (" +
        union +
        ") notice ORDER BY json_extract(public_json,'$.pinned') DESC,json_extract(public_json,'$.published_at') DESC,id LIMIT ? OFFSET ?",
      u.id,
      ...both,
      q.page_size,
      q.off,
    );
    const total = (
      await first(e, "SELECT COUNT(*) n FROM (" + union + ")", ...both)
    ).n;
    return json({
      items: rows.map((r) => {
        const s = parse(r.public_json);
        return {
          id: s.id,
          kind: s.kind,
          title: s.title,
          summary: s.summary,
          published_at: s.published_at,
          important: s.important,
          pinned: s.pinned,
          read_at: r.read_at ?? null,
        };
      }),
      total,
      page: q.page,
      page_size: q.page_size,
    });
  }
  if (r.method === "PUT" && tail.length === 2 && tail[1] === "read") {
    const id = tail[0],
      k = pubId("announcement", id)
        ? "announcement"
        : pubId("document", id)
          ? "document"
          : null;
    if (!k) notFound();
    const t = tables[k],
      row = await first(
        e,
        "SELECT public_json FROM " + t + " WHERE id=? AND " + condition,
        id,
        ...args,
      );
    if (!row) notFound();
    const s = parse(row.public_json),
      g = u.noticeSessionId
        ? {
            // Revalidate the same server-verified session within the existing
            // visibility- and version-bound recipient acknowledgement.
            sql: "EXISTS(SELECT 1 FROM auth_sessions s JOIN users u ON u.id=s.user_id WHERE s.id=? AND u.id=? AND u.role=? AND u.roster_exam_no IS ? AND u.is_active=1 AND u.deleted_at IS NULL AND s.session_epoch=u.session_epoch AND s.revoked_at IS NULL AND s.expires_at>? AND s.idle_expires_at>? AND (?=0 OR EXISTS(SELECT 1 FROM class_roster WHERE exam_no=u.roster_exam_no AND bound_at IS NOT NULL AND revoked_at IS NULL)))",
            args: [
              u.noticeSessionId,
              u.id,
              u.role,
              u.roster_exam_no ?? null,
              Math.floor(Date.now() / 1000),
              Math.floor(Date.now() / 1000),
              u.member ? 1 : 0,
            ],
          }
        : actor(u);
    await stmt(
      e,
      "INSERT OR IGNORE INTO publication_notice_reads(user_id,kind,publication_id,version_id,read_at) SELECT ?,?,?,?,? WHERE " +
        g.sql +
        " AND EXISTS(SELECT 1 FROM " +
        t +
        " WHERE id=? AND json_extract(public_json,'$.version_id')=? AND " +
        condition +
        ")",
      u.id,
      k,
      id,
      s.version_id,
      time,
      ...g.args,
      id,
      s.version_id,
      ...args,
    ).run();
    const seen = await first(
      e,
      "SELECT read_at FROM publication_notice_reads WHERE user_id=? AND publication_id=? AND version_id=? AND " +
        g.sql +
        " AND EXISTS(SELECT 1 FROM " +
        t +
        " WHERE id=? AND json_extract(public_json,'$.version_id')=? AND " +
        condition +
        ")",
      u.id,
      id,
      s.version_id,
      ...g.args,
      id,
      s.version_id,
      ...args,
    );
    if (!seen) conflict();
    return json({ id, read_at: seen.read_at });
  }
  notFound();
}
export async function runScheduledPublications(e) {
  if (e.PUBLICATIONS_SCHEDULER_ENABLED !== "true") return 0;
  const p = await policy(e);
  if (!p) return 0;
  let count = 0;
  const cutoff = now();
  for (const k of Object.keys(tables)) {
    const t = tables[k];
    let cursor = null,
      skipped = 0,
      failed = 0;
    // Use a fixed due-date cutoff and a keyset cursor; skipped rows remain scheduled
    // for later retry without permanently blocking rows behind them.
    while (true) {
      const rows = await all(
        e,
        "SELECT * FROM " +
          t +
          " WHERE status='scheduled' AND publish_at<=?" +
          (cursor ? " AND (publish_at,id)>(?,?)" : "") +
          " ORDER BY publish_at,id LIMIT 50",
        cutoff,
        ...(cursor || []),
      );
      for (const r of rows) {
        if (
          r.scheduled_policy_hash !== e.PUBLICATIONS_POLICY_SHA256 ||
          (k === "document" &&
            !decision(p, r.id, "schedule", r.authority_reference)) ||
          !p.publish_ids.includes(r.scheduled_actor_id) ||
          !p.visibility_ids.includes(r.scheduled_actor_id) ||
          !p.review_ids.includes(r.reviewer_id) ||
          r.reviewer_id === r.editor_id ||
          r.reviewer_id === r.author_id
        ) {
          skipped++;
          continue;
        }
        const d = parse(r.draft_json),
          checked = await draft(e, k, d, d).catch(() => null);
        if (!checked || JSON.stringify(d) !== JSON.stringify(checked)) {
          skipped++;
          continue;
        }
        const time = now(),
          m = uid("MUT"),
          v = publicationSnapshot(r, d, time, r.revision + 1),
          rev = r.revision + 1;
        const commands = [
          stmt(
            e,
            "UPDATE " +
              t +
              " SET public_json=?,status='published',revision=?,last_mutation=?,updated_at=?,scheduled_actor_id=NULL,scheduled_policy_hash=NULL WHERE id=? AND revision=? AND status='scheduled' AND publish_at<=? AND scheduled_policy_hash=? AND EXISTS(SELECT 1 FROM users WHERE id=? AND is_active=1 AND deleted_at IS NULL AND role IN ('Chairperson','ExecutiveDeputyChair')) AND EXISTS(SELECT 1 FROM users WHERE id=? AND is_active=1 AND deleted_at IS NULL AND role IN ('Chairperson','ExecutiveDeputyChair'))",
            JSON.stringify(v),
            rev,
            m,
            time,
            r.id,
            r.revision,
            time,
            e.PUBLICATIONS_POLICY_SHA256,
            r.scheduled_actor_id,
            r.reviewer_id,
          ),
          versionStmt(e, k, r.id, v, t, m, parse(r.public_json)),
          audit(
            e,
            k,
            r.id,
            r.scheduled_actor_id,
            "scheduled_publish",
            null,
            r.authority_reference,
            rev,
            t,
            m,
          ),
        ];
        try {
          const result = await e.DB.batch(commands);
          const changes = result[0]?.meta?.changes || 0;
          count += changes;
          if (!changes) skipped++;
        } catch {
          // An atomic write failure must not prevent later entries from being processed.
          failed++;
        }
      }
      if (rows.length < 50) break;
      const last = rows[rows.length - 1];
      cursor = [last.publish_at, last.id];
    }
    if (skipped || failed)
      console.warn("Scheduled publication entries not published", {
        kind: k,
        skipped,
        failed,
      });
  }
  return count;
}
export async function handlePublications(request, env, path) {
  try {
    const url = new URL(request.url),
      parts = path.split("/").filter(Boolean).slice(1),
      root = parts.shift(),
      method = request.method;
    if (["announcements", "committee-documents"].includes(root)) {
      if (method !== "GET") notFound();
      const u = await auth(request, env),
        k = root === "announcements" ? "announcement" : "document";
      if (!parts.length) return await list(env, k, u, url);
      if (
        k === "announcement" &&
        parts.length === 1 &&
        parts[0] === "important"
      )
        return await list(env, k, u, url, true);
      return await publicDetail(env, k, parts[0], u, parts.slice(1), url);
    }
    if (root !== "publications") notFound();
    if (parts[0] === "categories" && parts.length === 1 && method === "GET")
      return await publicCategories(env, await auth(request, env), url);
    if (parts[0] === "notices")
      return await notices(
        env,
        request,
        // Only the existing owner notice list and acknowledgement accept the website session.
        await auth(
          request,
          env,
          true,
          (method === "GET" && parts.length === 1) ||
            (method === "PUT" && parts.length === 3 && parts[2] === "read"),
        ),
        parts.slice(1),
        url,
      );
    if (parts[0] === "admin") {
      const u = await adminAuth(request, env),
        p = await policy(env),
        kind = parts[1];
      if (kind === "categories")
        return await category(env, request, u, p, parts.slice(2), url);
      if (kind === "summary" && parts.length === 2 && method === "GET")
        return await summary(env, u, p);
      if (kind === "run-scheduled" && parts.length === 2 && method === "POST") {
        const published = await runScheduledPublications(env);
        return json({ published });
      }
      if (isKind(kind))
        return await admin(env, request, kind, u, p, parts.slice(2), url);
    }
    notFound();
  } catch (e) {
    if (e instanceof ApiError)
      return json({ error: e.message, code: e.code }, e.status);
    return json({ error: "服务暂不可用", code: "unavailable" }, 503);
  }
}
