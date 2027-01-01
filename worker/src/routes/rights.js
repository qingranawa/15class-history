import { jsonResponse, errorResponse } from "../utils.js";
import { withAuth, requireRole, getAccessLevel } from "../middleware.js";
import { SESSION_COOKIE } from "../auth/session-store.js";

const TYPES = [
  ["record_access", "查阅涉及本人的史事", "rights"],
  ["record_objection", "提出史事异议", "rights"],
  ["record_correction", "申请事实更正", "rights"],
  ["privacy", "申请隐私保护", "rights"],
  ["record_deletion", "申请史事删除", "rights"],
  ["other_rights", "其他权利保障事项", "rights"],
  ["record_report", "举报违规史事", "report"],
  ["staff_report", "举报职员违规", "report"],
  ["complaint", "提出投诉", "complaint"],
  ["appeal", "提出申诉", "appeal"],
].map(([id, name, category]) => ({ id, name, category }));
const FIELDS = {
  record_access: ["scope"],
  record_objection: [
    "disputed_content",
    "objection_reason",
    "objection_type",
    "factual_basis",
  ],
  record_correction: [
    "original_content",
    "proposed_correction",
    "correction_reason",
    "factual_basis",
  ],
  privacy: [
    "personal_information",
    "protection_measure",
    "related_page",
    "additional_notes",
    "suggested_alias",
    "related_content",
    "desired_scope",
    "urgent_risk",
  ],
  record_deletion: ["deletion_scope", "deletion_detail"],
  other_rights: [
    "subject",
    "consent_subject",
    "consent_reference",
    "withdrawal_scope",
    "additional_notes",
  ],
  record_report: [
    "reported_object",
    "alleged_behavior",
    "report_category",
    "related_persons",
  ],
  staff_report: [
    "reported_object",
    "alleged_behavior",
    "report_category",
    "related_persons",
  ],
  complaint: ["complaint_object"],
  appeal: ["original_case_id", "appeal_reason", "decision_objection"],
};
// The new dedicated forms map to existing legal case types; legacy data is untouched.
const FORM_TYPES = {
  access: "record_access",
  objection: "record_objection",
  correction: "record_correction",
  anonymize: "privacy",
  restrict: "privacy",
  delete: "record_deletion",
  review: "appeal",
  "withdraw-consent": "other_rights",
};
const REPORT_CATEGORIES = [
  "charter_violation",
  "rights_violation",
  "editorial_misconduct",
  "abuse_of_authority",
  "rights_handling_misconduct",
  "other",
];
const REPORT_TYPES = ["record_report", "staff_report"];
const canonicalType = (type) =>
  type === "privacy_protection" ? "privacy" : type;
const STATUSES = [
  "pending",
  "accepted",
  "processing",
  "supplement",
  "execution",
  "feedback",
  "closed",
  "withdrawn",
];
const MIME = ["text/plain", "image/png", "image/jpeg", "application/pdf"];
const MAX_FILE = 1048576;
const MAX_BODY = 4400000;
const CASE_ID = /^QR-[a-f0-9]{32}$/;
const RECEIPT = /^[a-f0-9]{64}$/;
const UUID =
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
class InputError extends Error {}
const utf8 = new TextEncoder();
const hex = (bytes) =>
  [...bytes].map((x) => x.toString(16).padStart(2, "0")).join("");
const randomHex = (n) => hex(crypto.getRandomValues(new Uint8Array(n)));
const now = () => Math.floor(Date.now() / 1000);
const err = (message, status = 400, code) =>
  jsonResponse({ error: message, ...(code ? { code } : {}) }, status);
const notFound = () => err("事项不存在或无权访问", 404);
const isId = (id) => Number.isSafeInteger(id) && id > 0;
const asObject = (x) => x && typeof x === "object" && !Array.isArray(x);
const safeText = (x, max) =>
  typeof x === "string" && x.length <= max && !x.includes("\0");
const optionalText = (x, max) => x == null || safeText(x, max);
function decode64(value) {
  if (
    typeof value !== "string" ||
    !/^[A-Za-z0-9+/]*={0,2}$/.test(value) ||
    value.length % 4
  )
    throw Error("invalid encoding");
  return Uint8Array.from(atob(value), (x) => x.charCodeAt(0));
}
function encode64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 16384)
    s += String.fromCharCode(...bytes.subarray(i, i + 16384));
  return btoa(s);
}
function keyBytes(env) {
  if (!RECEIPT.test(env.RIGHTS_DATA_KEY || ""))
    throw Error("rights key unavailable");
  return Uint8Array.from(env.RIGHTS_DATA_KEY.match(/../g), (x) =>
    parseInt(x, 16),
  );
}
async function hash(env, domain, value) {
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes(env),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return hex(
    new Uint8Array(
      await crypto.subtle.sign("HMAC", key, utf8.encode(domain + "\0" + value)),
    ),
  );
}
async function seal(env, context, bytes) {
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes(env),
    "AES-GCM",
    false,
    ["encrypt"],
  );
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: utf8.encode(context) },
      key,
      bytes,
    ),
  );
  return encode64(iv) + "." + encode64(data);
}
async function unseal(env, context, value) {
  const [iv, data] = value.split(".");
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes(env),
    "AES-GCM",
    false,
    ["decrypt"],
  );
  return new Uint8Array(
    await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: decode64(iv),
        additionalData: utf8.encode(context),
      },
      key,
      decode64(data),
    ),
  );
}
const sealJSON = (env, context, value) =>
  seal(env, context, utf8.encode(JSON.stringify(value)));
async function unsealJSON(env, context, value, fallback = {}) {
  return value
    ? JSON.parse(
        new TextDecoder("utf-8", { fatal: true }).decode(
          await unseal(env, context, value),
        ),
      )
    : fallback;
}
async function bodyJSON(request) {
  const length = Number(request.headers.get("Content-Length"));
  if (length > MAX_BODY) throw new InputError("body limit");
  const reader = request.body?.getReader();
  if (!reader) return {};
  let total = 0;
  const chunks = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > MAX_BODY) {
        await reader.cancel();
        throw new InputError("body limit");
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    let result;
    try {
      result = JSON.parse(
        new TextDecoder("utf-8", { fatal: true }).decode(bytes),
      );
    } catch {
      throw new InputError("invalid body");
    }
    if (!asObject(result)) throw new InputError("invalid body");
    return result;
  } finally {
    reader.releaseLock();
  }
}
async function sha256(value) {
  return hex(
    new Uint8Array(await crypto.subtle.digest("SHA-256", utf8.encode(value))),
  );
}
// Deployment pin is made only from independently approved policy data; a
// blanket boolean cannot authorize arbitrary subsequent application changes.
function policyText(
  row,
  allowed_handler_ids,
  conflict_screener_ids,
  guardian_verifier_ids = [],
) {
  return JSON.stringify({
    notice_version: row.notice_version,
    privacy_notice: row.privacy_notice,
    retention_days: row.retention_days,
    allowed_handler_ids: [...allowed_handler_ids].sort((a, b) => a - b),
    conflict_screener_ids: [...conflict_screener_ids].sort((a, b) => a - b),
    approved_policy_reference: row.approved_policy_reference,
    anonymous_submission_enabled: Boolean(row.anonymous_submission_enabled),
    guardian_consent_enabled: Boolean(row.guardian_consent_enabled),
    guardian_verifier_ids: [...guardian_verifier_ids].sort((a, b) => a - b),
  });
}
async function config(env) {
  const row = await env.DB.prepare(
    "SELECT * FROM rights_config WHERE id=1",
  ).first();
  if (!row) throw Error("rights migration not installed");
  const allowed_handler_ids = JSON.parse(row.allowed_handler_ids);
  const conflict_screener_ids = JSON.parse(row.conflict_screener_ids);
  const guardian_verifier_ids = JSON.parse(row.guardian_verifier_ids);
  const policy = policyText(
    row,
    allowed_handler_ids,
    conflict_screener_ids,
    guardian_verifier_ids,
  );
  const policy_approved = Boolean(
    row.privacy_notice?.trim() &&
    row.notice_version !== "pending" &&
    row.approved_policy_reference?.trim() &&
    row.retention_days >= 1 &&
    allowed_handler_ids.length > 0 &&
    conflict_screener_ids.length > 0 &&
    env.RIGHTS_PRIVACY_APPROVED === "true" &&
    env.RIGHTS_RECUSAL_POLICY_APPROVED === "true" &&
    RECEIPT.test(env.RIGHTS_POLICY_SHA256 || "") &&
    env.RIGHTS_POLICY_SHA256 === (await sha256(policy)),
  );
  // Keep the existing approved policy unchanged. This independently pinned
  // amendment may only enable anonymous reporting on precisely that policy.
  let anonymousPolicyApproval = null;
  const reference = env.RIGHTS_ANONYMOUS_REPORT_POLICY_REFERENCE;
  if (
    policy_approved &&
    !row.anonymous_submission_enabled &&
    safeText(reference, 1000) &&
    reference.trim() &&
    RECEIPT.test(env.RIGHTS_ANONYMOUS_REPORT_POLICY_SHA256 || "")
  ) {
    const candidate = await sha256(
      policyText(
        { ...row, anonymous_submission_enabled: true },
        allowed_handler_ids,
        conflict_screener_ids,
        guardian_verifier_ids,
      ),
    );
    const approved = await sha256(
      JSON.stringify({
        kind: "rights-anonymous-report-policy-v1",
        base_policy_sha256: env.RIGHTS_POLICY_SHA256,
        anonymous_candidate_sha256: candidate,
        approved_policy_reference: reference,
      }),
    );
    if (approved === env.RIGHTS_ANONYMOUS_REPORT_POLICY_SHA256)
      anonymousPolicyApproval = approved;
  }
  const contact_approved = Boolean(
    row.confirmed_contact?.trim() &&
    env.RIGHTS_CONTACT_APPROVED === "true" &&
    RECEIPT.test(env.RIGHTS_CONTACT_SHA256 || "") &&
    env.RIGHTS_CONTACT_SHA256 === (await sha256(row.confirmed_contact)),
  );
  const open = Boolean(
    row.requested_open &&
    policy_approved &&
    RECEIPT.test(env.RIGHTS_DATA_KEY || "") &&
    env.RIGHTS_ACCEPTANCE_ENABLED === "true" &&
    env.RIGHTS_NOTIFICATION_CHANNEL_APPROVED === "true",
  );
  const guardian_enabled = Boolean(
    policy_approved &&
    contact_approved &&
    row.guardian_consent_enabled &&
    new Set(guardian_verifier_ids).size >= 2 &&
    guardian_verifier_ids.every((id) => allowed_handler_ids.includes(id)) &&
    env.RIGHTS_GUARDIAN_POLICY_APPROVED === "true" &&
    RECEIPT.test(env.RIGHTS_DATA_KEY || ""),
  );
  return {
    ...row,
    open,
    policy_approved,
    contact_approved,
    guardian_enabled,
    anonymous_policy_approval: anonymousPolicyApproval,
    anonymous_policy_intake: Boolean(
      anonymousPolicyApproval &&
      env.RIGHTS_ANONYMOUS_REPORT_INTAKE_ENABLED === "true",
    ),
    anonymous_policy_guardian_allowed: Boolean(
      anonymousPolicyApproval &&
      guardian_enabled &&
      env.RIGHTS_ANONYMOUS_REPORT_GUARDIAN_APPROVED_SHA256 ===
        anonymousPolicyApproval,
    ),
    lookup_enabled:
      policy_approved &&
      env.RIGHTS_OWN_RECORD_LOOKUP_APPROVED_SHA256 === env.RIGHTS_POLICY_SHA256,
    lifecycle_enabled:
      policy_approved &&
      env.RIGHTS_TICKET_LIFECYCLE_APPROVED_SHA256 === env.RIGHTS_POLICY_SHA256,
    allowed_handler_ids,
    conflict_screener_ids,
    guardian_verifier_ids,
  };
}
function anonymousSubmissionAllowed(c) {
  return Boolean(
    c.policy_approved &&
    (c.anonymous_submission_enabled || c.anonymous_policy_intake),
  );
}
function publicConfig(c) {
  return {
    open: c.open,
    notice_version: c.policy_approved ? c.notice_version : "pending",
    privacy_notice: c.policy_approved ? c.privacy_notice : "",
    types: TYPES,
    report_categories: REPORT_CATEGORIES,
    own_record_lookup_enabled: c.lookup_enabled,
    attachments: { max_count: 3, max_bytes: MAX_FILE, types: MIME },
    anonymous_submission_enabled: anonymousSubmissionAllowed(c),
    anonymous_guardian_submission_enabled: Boolean(
      anonymousSubmissionAllowed(c) &&
      c.guardian_enabled &&
      (c.anonymous_submission_enabled || c.anonymous_policy_guardian_allowed),
    ),
    tracking_enabled: true,
    confirmed_contact:
      c.policy_approved && c.contact_approved ? c.confirmed_contact : null,
    guardian_consent_enabled: c.guardian_enabled,
  };
}
function adminConfig(c) {
  return {
    ...c,
    requested_open: Boolean(c.requested_open),
    anonymous_submission_enabled: Boolean(c.anonymous_submission_enabled),
    anonymous_submission_effective: anonymousSubmissionAllowed(c),
    anonymous_amendment_effective: Boolean(c.anonymous_policy_approval),
    guardian_consent_enabled: Boolean(c.guardian_consent_enabled),
  };
}
async function auth(request, env, optional = false) {
  if (optional && !request.headers.has("Authorization")) return { user: null };
  const result = await withAuth(request, env);
  if (result.error) return { response: err(result.error, result.status) };
  return result;
}
function allowedHandler(c, auth) {
  return (
    c.policy_approved &&
    auth.user &&
    !requireRole(auth.user, "SupervisorGeneral") &&
    c.allowed_handler_ids.includes(auth.user.id)
  );
}
// Bind current account, authorization epoch and credential status inside the
// same D1 statement as a private mutation. Prior JS authorization is not a
// substitute for these atomic predicates.
async function sessionGuard(request, a, role = "any", scope = null) {
  if (!a.user) return { sql: "1=1", args: [] };
  const token = request.headers.get("Authorization")?.slice(7) || "";
  const tokenHash = hex(
    new Uint8Array(await crypto.subtle.digest("SHA-256", utf8.encode(token))),
  );
  const roleGuard =
    role === "chair"
      ? " AND u.role IN ('Chairperson','ExecutiveDeputyChair')"
      : role === "handler"
        ? " AND u.role IN ('SupervisorGeneral','DeputySupervisor','Chairperson','ExecutiveDeputyChair')"
        : "";
  const userSQL = `EXISTS(SELECT 1 FROM users u WHERE u.id=? AND u.is_active=1${roleGuard})`;
  if (a.credentialType === "plugin") {
    return {
      sql:
        userSQL +
        " AND EXISTS(SELECT 1 FROM plugin_credentials p WHERE p.token_hash=? AND p.user_id=? AND p.revoked_at IS NULL AND p.expires_at>CAST(strftime('%s','now') AS INTEGER) AND json_valid(p.scopes) AND EXISTS(SELECT 1 FROM json_each(p.scopes) WHERE value=?))",
      args: [a.user.id, tokenHash, a.user.id, scope],
    };
  }
  return {
    sql:
      userSQL +
      " AND EXISTS(SELECT 1 FROM users su WHERE su.id=? AND su.session_epoch=?) AND NOT EXISTS(SELECT 1 FROM revoked_session_tokens WHERE token_hash=?)",
    args: [a.user.id, a.user.id, a.user.session_epoch ?? 0, tokenHash],
  };
}
function requestOriginAllowed(request, env) {
  const origin = request.headers.get("Origin");
  if (!origin) return request.headers.get("Sec-Fetch-Site") !== "cross-site";
  if (origin === "null") return false;
  const allowed = [new URL(request.url).origin];
  for (const value of (env.RIGHTS_ALLOWED_ORIGINS || "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean)) {
    try {
      const parsed = new URL(value);
      if (parsed.protocol === "https:" && parsed.origin === value)
        allowed.push(value);
    } catch {
      /* invalid config ignored */
    }
  }
  return allowed.includes(origin);
}
function normalizedIP(raw) {
  const input = (raw || "").trim().toLowerCase();
  function ipv4(x) {
    const parts = x.split(".");
    return parts.length === 4 &&
      parts.every(
        (v) => /^([0-9]|[1-9][0-9]{1,2})$/.test(v) && Number(v) <= 255,
      )
      ? parts.map(Number).join(".")
      : null;
  }
  const v4 = ipv4(input);
  if (v4) return v4;
  if (!input.includes(":") || !/^[0-9a-f:.]+$/.test(input)) return "unknown";
  try {
    const canonical = new URL("http://[" + input + "]/").hostname.slice(1, -1);
    const halves = canonical.split("::");
    if (halves.length > 2) return "unknown";
    const left = halves[0].split(":").filter(Boolean),
      right = halves.length === 2 ? halves[1].split(":").filter(Boolean) : [];
    const parts =
      halves.length === 2
        ? [
            ...left,
            ...Array(8 - left.length - right.length).fill("0"),
            ...right,
          ]
        : left;
    if (parts.length !== 8 || parts.some((v) => !/^[0-9a-f]{1,4}$/.test(v)))
      return "unknown";
    const numbers = parts.map((v) => parseInt(v, 16));
    if (numbers.slice(0, 5).every((x) => x === 0) && numbers[5] === 65535)
      return [
        numbers[6] >> 8,
        numbers[6] & 255,
        numbers[7] >> 8,
        numbers[7] & 255,
      ].join(".");
    return (
      numbers
        .slice(0, 4)
        .map((v) => v.toString(16))
        .join(":") + "::/64"
    );
  } catch {
    return "unknown";
  }
}
async function rate(
  env,
  request,
  kind,
  limit = 40,
  window = 600,
  globalLimit = 2000,
) {
  const ip = normalizedIP(request.headers.get("CF-Connecting-IP"));
  const period = Math.floor(now() / window);
  const bucket = await hash(env, "rate", kind + ":" + ip + ":" + period);
  const global = await hash(env, "rate", kind + ":global:" + period);
  const expires = now() + 2 * window;
  // Both counters are charged only if both are within their respective bounds.
  const result = await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO rights_rate_limits(bucket,count,expires_at) SELECT ?,1,? WHERE NOT EXISTS(SELECT 1 FROM rights_rate_limits WHERE (bucket=? AND count>=?) OR (bucket=? AND count>=?)) ON CONFLICT(bucket) DO UPDATE SET count=count+1",
    ).bind(global, expires, bucket, limit, global, globalLimit),
    env.DB.prepare(
      "INSERT INTO rights_rate_limits(bucket,count,expires_at) SELECT ?,1,? WHERE changes()=1 ON CONFLICT(bucket) DO UPDATE SET count=count+1",
    ).bind(bucket, expires),
    env.DB.prepare("DELETE FROM rights_rate_limits WHERE expires_at<=?").bind(
      now(),
    ),
    env.DB.prepare(
      "DELETE FROM rights_guardian_consents WHERE case_id IS NULL AND expires_at<=?",
    ).bind(now()),
  ]);
  return (
    Number(result[0]?.meta?.changes || 0) === 1 &&
    Number(result[1]?.meta?.changes || 0) === 1
  );
}
function validateAttachments(raw) {
  if (raw == null) return [];
  if (!Array.isArray(raw) || raw.length > 3) throw Error("attachment count");
  return raw.map((file) => {
    if (
      !asObject(file) ||
      !safeText(file.name, 120) ||
      !file.name.isWellFormed() ||
      !file.name.trim() ||
      /[\\/\x00-\x1f\x7f]/.test(file.name) ||
      !MIME.includes(file.mime) ||
      typeof file.data_base64 !== "string" ||
      file.data_base64.length > Math.ceil(MAX_FILE / 3) * 4
    )
      throw Error("attachment invalid");
    const bytes = decode64(file.data_base64);
    if (!bytes.length || bytes.length > MAX_FILE)
      throw Error("attachment size");
    const prefix = hex(bytes.slice(0, 8));
    if (file.mime === "image/png" && !prefix.startsWith("89504e470d0a1a0a"))
      throw Error("not png");
    if (file.mime === "image/jpeg" && !prefix.startsWith("ffd8ff"))
      throw Error("not jpeg");
    if (file.mime === "application/pdf" && !prefix.startsWith("255044462d"))
      throw Error("not pdf");
    if (file.mime === "text/plain") {
      const value = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value))
        throw Error("not text");
    }
    return { id: randomHex(16), name: file.name, mime: file.mime, bytes };
  });
}
async function attachmentStatements(
  env,
  caseId,
  files,
  gate = "1=1",
  args = [],
) {
  return Promise.all(
    files.map(async (file) =>
      env.DB.prepare(
        `INSERT INTO rights_attachments(id,case_id,mime,size,name_payload,content_payload)
      SELECT ?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM rights_cases WHERE case_id=? AND ${gate})`,
      ).bind(
        file.id,
        caseId,
        file.mime,
        file.bytes.length,
        await sealJSON(
          env,
          caseId + ":attachment:" + file.id + ":name",
          file.name,
        ),
        await seal(env, caseId + ":attachment:" + file.id, file.bytes),
        caseId,
        ...args,
      ),
    ),
  );
}
async function eventStatement(
  env,
  caseId,
  action,
  status,
  actor,
  message,
  detail,
  gate = "1=1",
  args = [],
) {
  return env.DB.prepare(
    `INSERT INTO rights_events(case_id,action,status,actor_id,public_payload,private_payload)
    SELECT ?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM rights_cases WHERE case_id=? AND ${gate})`,
  ).bind(
    caseId,
    action,
    status,
    actor ?? null,
    message ? await sealJSON(env, caseId + ":public", message) : "",
    detail ? await sealJSON(env, caseId + ":private", detail) : "",
    caseId,
    ...args,
  );
}
const metaFields = `(SELECT approval_sha256 FROM rights_case_anonymous_policies p WHERE p.case_id=rights_cases.case_id) AS anonymous_policy_sha256,
  (SELECT base_policy_sha256 FROM rights_case_anonymous_policies p WHERE p.case_id=rights_cases.case_id) AS anonymous_base_policy_sha256,
  (SELECT notice_version FROM rights_case_anonymous_policies p WHERE p.case_id=rights_cases.case_id) AS anonymous_notice_version,
  (SELECT form_kind FROM rights_case_forms f WHERE f.case_id=rights_cases.case_id) AS form_kind,
  (SELECT person_id FROM rights_case_forms f WHERE f.case_id=rights_cases.case_id) AS person_id,
  (SELECT related_case_id FROM rights_case_forms f WHERE f.case_id=rights_cases.case_id) AS related_case_id,
  COALESCE((SELECT supervision FROM rights_ticket_meta m WHERE m.case_id=rights_cases.case_id),0) AS supervision,
  (SELECT disposition FROM rights_ticket_meta m WHERE m.case_id=rights_cases.case_id) AS disposition,
  COALESCE((SELECT json_group_array(id) FROM (SELECT value AS id FROM rights_ticket_meta m JOIN json_each(m.conflict_ids) WHERE m.case_id=rights_cases.case_id UNION SELECT rr.author_id FROM rights_ticket_meta m JOIN records rr ON rr.id=rights_cases.record_id WHERE m.case_id=rights_cases.case_id AND m.supervision=1 UNION SELECT rr.reviewer_id FROM rights_ticket_meta m JOIN records rr ON rr.id=rights_cases.record_id WHERE m.case_id=rights_cases.case_id AND m.supervision=1 AND rr.reviewer_id IS NOT NULL)), '[]') AS conflict_ids`;
// A paused intake retains handling of admitted cases; withdrawn policy
// authority instead fails closed for the amendment-bound case only. The
// ordinary base policy and the applicant's own receipt rights are unchanged.
function amendmentCaseAllowed(c, row) {
  return (
    row.anonymous_policy_sha256 == null ||
    Boolean(
      c.anonymous_policy_approval &&
      row.anonymous_policy_sha256 === c.anonymous_policy_approval &&
      row.anonymous_base_policy_sha256 === row.policy_sha256 &&
      row.anonymous_notice_version === c.notice_version &&
      row.anonymous_notice_version === row.notice_version &&
      REPORT_TYPES.includes(row.type) &&
      row.applicant_user_id == null &&
      (row.guardian_consent_id == null || c.anonymous_policy_guardian_allowed),
    )
  );
}
function amendmentCaseFilter(c, alias = "rights_cases") {
  return {
    sql: `NOT EXISTS(SELECT 1 FROM rights_case_anonymous_policies p WHERE p.case_id=${alias}.case_id AND NOT (? IS NOT NULL AND p.approval_sha256=? AND p.base_policy_sha256=${alias}.policy_sha256 AND p.notice_version=? AND p.notice_version=${alias}.notice_version AND ${alias}.type IN ('record_report','staff_report') AND ${alias}.applicant_user_id IS NULL AND (${alias}.guardian_consent_id IS NULL OR ?=1)))`,
    args: [
      c.anonymous_policy_approval,
      c.anonymous_policy_approval,
      c.notice_version,
      Number(c.anonymous_policy_guardian_allowed),
    ],
  };
}
const conflictSQL = (alias = "rights_cases") =>
  `NOT EXISTS(SELECT 1 FROM rights_ticket_meta m WHERE m.case_id=${alias}.case_id AND (? IN (SELECT value FROM json_each(m.conflict_ids)) OR (m.supervision=1 AND EXISTS(SELECT 1 FROM records rr WHERE rr.id=${alias}.record_id AND (rr.author_id=? OR rr.reviewer_id=?)))))`;
const unresolvedSQL = (alias = "rights_cases") =>
  `(${alias}.type<>'staff_report' OR (${alias}.subject_verified=1 AND ${alias}.subject_user_id IS NOT NULL) OR (${alias}.subject_verified=1 AND EXISTS(SELECT 1 FROM rights_ticket_meta m WHERE m.case_id=${alias}.case_id AND m.supervision=1))) AND (NOT EXISTS(SELECT 1 FROM rights_ticket_meta m WHERE m.case_id=${alias}.case_id AND m.supervision=1) OR ${alias}.subject_verified=1)`;
const conflictIds = (row) => JSON.parse(row.conflict_ids || "[]");
const lifeAllowed = (c, a) =>
  c.lifecycle_enabled &&
  a.credentialType !== "plugin" &&
  !requireRole(a.user, "Chairperson");
function summary(row, admin = false) {
  return {
    case_id: row.case_id,
    type: row.type,
    form_kind: row.form_kind ?? null,
    status: row.status,
    disposition:
      row.disposition || (row.status === "closed" ? "completed" : null),
    display_status:
      row.disposition === "not_accepted" && row.status === "closed"
        ? "not_accepted"
        : row.status,
    record_id: row.record_id,
    created_at: row.created_at,
    updated_at: row.updated_at,
    revision: row.revision,
    ...(admin ? { assigned_to: row.assigned_to } : {}),
  };
}
async function findCase(env, id) {
  return env.DB.prepare(
    `SELECT *,${metaFields} FROM rights_cases WHERE case_id=? AND (expires_at IS NULL OR expires_at>?)`,
  )
    .bind(id, now())
    .first();
}
async function owner(
  request,
  env,
  row,
  receipt,
  allowOwnerDetailSession = false,
) {
  if (!row || request.headers.get("Authorization")?.startsWith("Bearer hpc_"))
    return null;
  if (
    RECEIPT.test(receipt || "") &&
    row.receipt_hash === (await hash(env, "receipt", receipt))
  )
    return { receipt_hash: row.receipt_hash };
  const detailSession =
    allowOwnerDetailSession && !request.headers.has("Authorization");
  const a = await auth(request, env, !detailSession);
  return !a.response &&
    a.credentialType !== "plugin" &&
    (!detailSession || a.credentialType === "interactive") &&
    a.user &&
    a.user.id === row.applicant_user_id
    ? a
    : null;
}
// Never expose a staff report to a possibly implicated handler. Unknown subjects
// are routed only to approved conflict screeners, with no reporter material.
function visibility(c, a, row) {
  if (
    !allowedHandler(c, a) ||
    !amendmentCaseAllowed(c, row) ||
    conflictIds(row).includes(a.user.id) ||
    row.reported_user_hint === a.user.id ||
    row.subject_user_id === a.user.id ||
    row.applicant_user_id === a.user.id
  )
    return "none";
  if (
    (row.supervision || row.type === "staff_report") &&
    (!row.subject_verified || (!row.supervision && row.subject_user_id == null))
  ) {
    return c.conflict_screener_ids.includes(a.user.id) ? "screen" : "none";
  }
  return "full";
}
function actions(row, access, lifecycle = false) {
  if (row.status === "withdrawn") return [];
  if (row.status === "closed")
    return lifecycle && access === "full" ? ["reopen"] : [];
  if (access === "screen") return ["resolve_subject"];
  if (access !== "full") return [];
  const list = ["assign"];
  switch (row.status) {
    case "pending":
      return [...list, "accept", ...(lifecycle ? ["reject"] : [])];
    case "accepted":
      return [...list, "process", "request_supplement"];
    case "processing":
      return [...list, "request_supplement", "decision"];
    case "supplement":
      return [...list, "process"];
    case "execution":
      return [...list, "verify_execution"];
    case "feedback":
      return [...list, "feedback", "close"];
    default:
      return [];
  }
}
async function detail(
  env,
  row,
  admin = false,
  access = "full",
  lifecycle = false,
) {
  const base = summary(row, admin);
  const payload = await unsealJSON(env, row.case_id + ":case", row.payload);
  if (access === "screen")
    return {
      ...base,
      admin_access: "screen",
      record_id: null,
      fields: row.supervision
        ? { report_category: payload.fields?.report_category || "other" }
        : { reported_object: payload.fields?.reported_object || "" },
      conflict_user_ids: conflictIds(row),
      subject_resolution_mode: row.supervision ? "multiple" : "legacy",
      subject_user_id: row.subject_user_id,
      allowed_actions: actions(row, access, lifecycle),
      attachments: [],
      timeline: [],
      audit: [],
      execution: {
        required: false,
        verified: false,
        action: null,
        record_id: null,
        record_revision: null,
      },
    };
  const events = (
    await env.DB.prepare(
      "SELECT * FROM rights_events WHERE case_id=? ORDER BY id",
    )
      .bind(row.case_id)
      .all()
  ).results;
  const attachments = (
    await env.DB.prepare(
      "SELECT id,mime,size,name_payload FROM rights_attachments WHERE case_id=? ORDER BY created_at,id",
    )
      .bind(row.case_id)
      .all()
  ).results;
  const timeline = [];
  const audit = [];
  for (const e of events) {
    if (e.public_payload)
      timeline.push({
        status: e.status,
        created_at: e.created_at,
        message: await unsealJSON(
          env,
          row.case_id + ":public",
          e.public_payload,
          "",
        ),
      });
    if (admin)
      audit.push({
        action: e.action,
        actor_id: e.actor_id,
        created_at: e.created_at,
        detail: await unsealJSON(
          env,
          row.case_id + ":private",
          e.private_payload,
          "",
        ),
      });
  }
  let permissionFlags = {};
  if (!admin) {
    const c = await config(env);
    const samePolicy = Boolean(
      c.policy_approved &&
      row.policy_sha256 === env.RIGHTS_POLICY_SHA256 &&
      row.notice_version === c.notice_version &&
      amendmentCaseAllowed(c, row),
    );
    let guardianValid = true;
    if (row.guardian_consent_id)
      guardianValid = Boolean(
        c.guardian_enabled &&
        (await env.DB.prepare(
          "SELECT consent_id FROM rights_guardian_consents WHERE consent_id=? AND case_id=? AND consumed_at IS NOT NULL AND revoked_at IS NULL AND policy_sha256=?",
        )
          .bind(row.guardian_consent_id, row.case_id, row.policy_sha256)
          .first()),
      );
    permissionFlags = {
      withdraw_allowed: !["withdrawn", "closed"].includes(row.status),
      supplements_allowed:
        !["withdrawn", "closed"].includes(row.status) &&
        samePolicy &&
        guardianValid,
      guardian_reverification_required: Boolean(
        row.guardian_consent_id && (!samePolicy || !guardianValid),
      ),
    };
  }
  return {
    ...base,
    ...permissionFlags,
    related_matter: payload.related_matter || "",
    description: payload.description || "",
    requested_action: payload.requested_action || "",
    fields: payload.fields || {},
    ...(row.form_kind
      ? {
          person_id: row.person_id ?? null,
          related_case_id: row.related_case_id ?? null,
        }
      : {}),
    feedback: payload.feedback || "",
    timeline,
    attachments: await Promise.all(
      attachments.map(async (a) => ({
        id: a.id,
        mime: a.mime,
        size: a.size,
        name: await unsealJSON(
          env,
          row.case_id + ":attachment:" + a.id + ":name",
          a.name_payload,
          "",
        ),
      })),
    ),
    ...(admin
      ? {
          admin_access: "full",
          assigned_handler:
            row.assigned_to == null
              ? null
              : await env.DB.prepare(
                  "SELECT id,username,role FROM users WHERE id=?",
                )
                  .bind(row.assigned_to)
                  .first(),
          contact: payload.contact || "",
          subject_user_id: row.subject_user_id,
          applicant_user_id: row.applicant_user_id,
          internal_note: payload.internal_note || "",
          audit,
          allowed_actions: actions(row, access, lifecycle),
          execution: payload.execution || {
            required: false,
            verified: false,
            action: null,
            record_id: row.record_id,
            record_revision: null,
          },
        }
      : {}),
  };
}
function guardianVerifier(c, a) {
  return (
    c.guardian_enabled &&
    allowedHandler(c, a) &&
    a.credentialType !== "plugin" &&
    c.guardian_verifier_ids.includes(a.user.id)
  );
}
async function guardianTicket(env, c, b) {
  b = { ...b, type: canonicalType(b.type) };
  if (
    !c.open ||
    !c.guardian_enabled ||
    !Object.hasOwn(FIELDS, b.type) ||
    b.notice_version !== c.notice_version ||
    !RECEIPT.test(b.receipt_token || "") ||
    !RECEIPT.test(b.guardian_consent_token || "")
  )
    return null;
  const hashToken = await hash(env, "guardian-token", b.guardian_consent_token);
  const commitment = await sha256(b.receipt_token);
  return env.DB.prepare(
    "SELECT consent_id,token_hash FROM rights_guardian_consents WHERE token_hash=? AND receipt_commitment=? AND type=? AND notice_version=? AND policy_sha256=? AND approved_by IS NOT NULL AND confirmed_at IS NOT NULL AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at>?",
  )
    .bind(
      hashToken,
      commitment,
      b.type,
      c.notice_version,
      env.RIGHTS_POLICY_SHA256,
      now(),
    )
    .first();
}
async function guardianIssue(env, request, c, a, b) {
  if (!guardianVerifier(c, a)) return err("未获授权的监护同意核验人员", 403);
  const k = request.headers.get("Idempotency-Key") || "";
  if (
    !UUID.test(k) ||
    !Object.hasOwn(FIELDS, b.type) ||
    b.notice_version !== c.notice_version ||
    !RECEIPT.test(b.receipt_commitment || "") ||
    /^([a-f0-9])\1+$/.test(b.receipt_commitment) ||
    b.guardian_relationship_verified !== true ||
    b.guardian_consent_verified !== true ||
    !safeText(b.verification_reference, 1000) ||
    !b.verification_reference.trim()
  )
    return err("需经真实核实的监护关系、专项目的同意及最小核验依据");
  const id = "GC-" + randomHex(16),
    placeholder = randomHex(32),
    expires = now() + 86400;
  const issueKey = await hash(env, "guardian-issue", a.user.id + ":" + k);
  const issueHash = await hash(env, "guardian-issue-body", JSON.stringify(b));
  const tokenHash = await hash(env, "guardian-pending", placeholder);
  const proof = await sealJSON(env, id + ":proof", b.verification_reference);
  const guard = await sessionGuard(request, a, "handler");
  const result = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO rights_guardian_consents(consent_id,token_hash,receipt_commitment,type,notice_version,policy_sha256,issue_key,issue_request_hash,issuer_id,verification_payload,created_at,expires_at)
      SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE ${guard.sql} AND EXISTS(SELECT 1 FROM rights_config WHERE id=1 AND revision=? AND guardian_consent_enabled=1 AND EXISTS(SELECT 1 FROM json_each(guardian_verifier_ids) WHERE value=?)) ON CONFLICT DO NOTHING`,
    ).bind(
      id,
      tokenHash,
      b.receipt_commitment,
      b.type,
      b.notice_version,
      env.RIGHTS_POLICY_SHA256,
      issueKey,
      issueHash,
      a.user.id,
      proof,
      now(),
      expires,
      ...guard.args,
      c.revision,
      a.user.id,
    ),
    env.DB.prepare(
      "INSERT INTO audit_logs(user_id,action,target_type,details) SELECT ?, 'rights_guardian_consent_issue','rights_consent','监护同意核验登记（待另一名独立核验员复核）' WHERE changes()=1",
    ).bind(a.user.id),
  ]);
  if (!result[0].meta.changes) {
    const prior = await env.DB.prepare(
      "SELECT consent_id,expires_at,issue_request_hash,approved_at,confirmed_at,consumed_at,revoked_at FROM rights_guardian_consents WHERE issue_key=? AND issuer_id=?",
    )
      .bind(issueKey, a.user.id)
      .first();
    return prior && prior.issue_request_hash === issueHash
      ? jsonResponse(
          {
            consent_id: prior.consent_id,
            status: guardianState(prior),
            expires_at: prior.expires_at,
          },
          200,
        )
      : err("幂等信息或授权配置已变化，请重新读取", 409);
  }
  return jsonResponse(
    {
      consent_id: id,
      status: "awaiting_independent_review",
      expires_at: expires,
    },
    201,
  );
}
function guardianState(row) {
  return row.revoked_at != null
    ? "revoked"
    : row.consumed_at != null
      ? "consumed"
      : row.expires_at <= now()
        ? "expired"
        : row.confirmed_at != null
          ? "confirmed"
          : row.approved_at != null
            ? "awaiting_guardian_confirmation"
            : "awaiting_independent_review";
}
async function guardianReviewList(env, request, c, a, id) {
  if (!guardianVerifier(c, a)) return err("未获授权的监护同意核验人员", 403);
  if (id) {
    const row = await env.DB.prepare(
      "SELECT consent_id,type,notice_version,issuer_id,approved_by,approved_at,confirmed_at,consumed_at,revoked_at,expires_at,verification_payload,approval_payload FROM rights_guardian_consents WHERE consent_id=?",
    )
      .bind(id)
      .first();
    if (!row) return notFound();
    const { verification_payload, approval_payload, ...item } = row;
    return jsonResponse({
      ...item,
      status: guardianState(row),
      verification_reference: await unsealJSON(
        env,
        id + ":proof",
        verification_payload,
        "",
      ),
      approval_reference: await unsealJSON(
        env,
        id + ":approval",
        approval_payload,
        "",
      ),
    });
  }
  const p = pageParams(new URL(request.url));
  if (!p) return err("分页参数无效");
  const n = await env.DB.prepare(
    "SELECT COUNT(*) AS total FROM rights_guardian_consents",
  ).first();
  const { results } = await env.DB.prepare(
    "SELECT consent_id,type,notice_version,issuer_id,approved_by,approved_at,confirmed_at,consumed_at,revoked_at,expires_at FROM rights_guardian_consents ORDER BY created_at DESC,consent_id DESC LIMIT ? OFFSET ?",
  )
    .bind(p.page_size, (p.page - 1) * p.page_size)
    .all();
  return jsonResponse({
    items: results.map((row) => ({ ...row, status: guardianState(row) })),
    total: n.total,
    page: p.page,
    page_size: p.page_size,
  });
}
async function guardianApprove(env, request, c, a, b, id) {
  if (!guardianVerifier(c, a)) return err("未获授权的监护同意核验人员", 403);
  if (
    !UUID.test(request.headers.get("Idempotency-Key") || "") ||
    b.independent_verification_confirmed !== true ||
    !safeText(b.verification_reference, 1000) ||
    !b.verification_reference.trim()
  )
    return err("需另一名获准人员独立核实真实证据");
  const token = randomHex(32),
    tokenHash = await hash(env, "guardian-confirmation", token),
    expires = now() + 1800;
  const proof = await sealJSON(env, id + ":approval", b.verification_reference);
  const guard = await sessionGuard(request, a, "handler");
  const result = await env.DB.batch([
    env.DB.prepare(
      `UPDATE rights_guardian_consents SET approved_by=?,approved_at=?,approval_payload=?,confirmation_hash=?,expires_at=? WHERE consent_id=? AND issuer_id<>? AND approved_by IS NULL AND revoked_at IS NULL AND consumed_at IS NULL AND expires_at>? AND notice_version=? AND policy_sha256=? AND ${guard.sql} AND EXISTS(SELECT 1 FROM rights_config WHERE id=1 AND revision=? AND guardian_consent_enabled=1 AND EXISTS(SELECT 1 FROM json_each(guardian_verifier_ids) WHERE value=?))`,
    ).bind(
      a.user.id,
      now(),
      proof,
      tokenHash,
      expires,
      id,
      a.user.id,
      now(),
      c.notice_version,
      env.RIGHTS_POLICY_SHA256,
      ...guard.args,
      c.revision,
      a.user.id,
    ),
    env.DB.prepare(
      "INSERT INTO audit_logs(user_id,action,target_type,details) SELECT ?, 'rights_guardian_consent_independent_review','rights_consent','监护同意独立复核（待监护人确认）' WHERE changes()=1",
    ).bind(a.user.id),
  ]);
  return result[0].meta.changes
    ? jsonResponse(
        {
          consent_id: id,
          guardian_confirmation_token: token,
          expires_at: expires,
        },
        200,
      )
    : err(
        "无法完成独立复核：需不同核验人、有效状态与授权配置；如票据遗失请撤销后重核",
        409,
      );
}
async function guardianPreview(env, c, b) {
  if (!c.open || !c.guardian_enabled)
    return err("监护同意核验入口尚未获准开放", 503);
  if (
    !/^GC-[a-f0-9]{32}$/.test(b.consent_id || "") ||
    !RECEIPT.test(b.guardian_confirmation_token || "") ||
    !RECEIPT.test(b.receipt_commitment || "") ||
    b.notice_version !== c.notice_version
  )
    return notFound();
  const confirmationHash = await hash(
    env,
    "guardian-confirmation",
    b.guardian_confirmation_token,
  );
  const row = await env.DB.prepare(
    "SELECT consent_id,type,notice_version,expires_at FROM rights_guardian_consents WHERE consent_id=? AND confirmation_hash=? AND receipt_commitment=? AND notice_version=? AND policy_sha256=? AND approved_by IS NOT NULL AND issuer_id<>approved_by AND confirmed_at IS NULL AND revoked_at IS NULL AND consumed_at IS NULL AND expires_at>?",
  )
    .bind(
      b.consent_id,
      confirmationHash,
      b.receipt_commitment,
      b.notice_version,
      env.RIGHTS_POLICY_SHA256,
      now(),
    )
    .first();
  return row ? jsonResponse(row) : notFound();
}
async function guardianConfirm(env, c, b) {
  if (!c.open || !c.guardian_enabled)
    return err("监护同意核验入口尚未获准开放", 503);
  if (
    !/^GC-[a-f0-9]{32}$/.test(b.consent_id || "") ||
    !RECEIPT.test(b.guardian_confirmation_token || "") ||
    !RECEIPT.test(b.receipt_commitment || "") ||
    b.notice_version !== c.notice_version ||
    b.consent !== true
  )
    return err("请核实监护确认凭证并明确同意");
  const confirmationHash = await hash(
      env,
      "guardian-confirmation",
      b.guardian_confirmation_token,
    ),
    token = randomHex(32),
    tokenHash = await hash(env, "guardian-token", token),
    expires = now() + 1800;
  const result = await env.DB.prepare(
    `UPDATE rights_guardian_consents SET token_hash=?,confirmed_at=?,expires_at=? WHERE consent_id=? AND confirmation_hash=? AND receipt_commitment=? AND notice_version=? AND policy_sha256=? AND approved_by IS NOT NULL AND issuer_id<>approved_by AND confirmed_at IS NULL AND revoked_at IS NULL AND consumed_at IS NULL AND expires_at>? AND EXISTS(SELECT 1 FROM rights_config WHERE id=1 AND revision=? AND guardian_consent_enabled=1 AND requested_open=1)`,
  )
    .bind(
      tokenHash,
      now(),
      expires,
      b.consent_id,
      confirmationHash,
      b.receipt_commitment,
      b.notice_version,
      env.RIGHTS_POLICY_SHA256,
      now(),
      c.revision,
    )
    .run();
  return result.meta?.changes
    ? jsonResponse(
        {
          consent_id: b.consent_id,
          guardian_consent_token: token,
          expires_at: expires,
        },
        201,
      )
    : notFound();
}
async function guardianRevoke(env, request, c, a, b, id) {
  if (!guardianVerifier(c, a)) return err("未获授权的监护同意核验人员", 403);
  if (
    !safeText(b.verification_reference, 1000) ||
    !b.verification_reference.trim()
  )
    return err("需要实际撤销核验依据");
  const guard = await sessionGuard(request, a, "handler");
  const proof = await sealJSON(env, id + ":revoke", b.verification_reference);
  const result = await env.DB.batch([
    env.DB.prepare(
      `UPDATE rights_guardian_consents SET revoked_at=?,revoke_payload=? WHERE consent_id=? AND revoked_at IS NULL AND ${guard.sql} AND EXISTS(SELECT 1 FROM rights_config WHERE id=1 AND revision=? AND EXISTS(SELECT 1 FROM json_each(guardian_verifier_ids) WHERE value=?))`,
    ).bind(now(), proof, id, ...guard.args, c.revision, a.user.id),
    env.DB.prepare(
      "INSERT INTO audit_logs(user_id,action,target_type,details) SELECT ?, 'rights_guardian_consent_revoke','rights_consent','监护同意凭证撤销' WHERE changes()=1",
    ).bind(a.user.id),
  ]);
  return result[0].meta.changes
    ? jsonResponse({ consent_id: id, revoked: true })
    : err("凭证不可撤销或已失效", 409);
}
async function guardianSelfRevoke(env, b) {
  let row;
  if (
    /^GC-[a-f0-9]{32}$/.test(b.consent_id || "") &&
    RECEIPT.test(b.guardian_confirmation_token || "") &&
    RECEIPT.test(b.receipt_commitment || "")
  ) {
    // The guardian retains this separate capability; the applicant never needs
    // to surrender the private receipt token to enable the guardian's withdrawal.
    const confirmationHash = await hash(
      env,
      "guardian-confirmation",
      b.guardian_confirmation_token,
    );
    row = await env.DB.prepare(
      "SELECT consent_id FROM rights_guardian_consents WHERE consent_id=? AND confirmation_hash=? AND receipt_commitment=?",
    )
      .bind(b.consent_id, confirmationHash, b.receipt_commitment)
      .first();
  } else if (
    RECEIPT.test(b.receipt_token || "") &&
    RECEIPT.test(b.guardian_consent_token || "")
  ) {
    const tokenHash = await hash(
      env,
      "guardian-token",
      b.guardian_consent_token,
    );
    const commitment = await sha256(b.receipt_token);
    row = await env.DB.prepare(
      "SELECT consent_id FROM rights_guardian_consents WHERE token_hash=? AND receipt_commitment=?",
    )
      .bind(tokenHash, commitment)
      .first();
  }
  if (!row) return notFound();
  const proof = await sealJSON(
    env,
    row.consent_id + ":revoke",
    "凭原独立安全凭证主动撤销监护同意",
  );
  await env.DB.prepare(
    "UPDATE rights_guardian_consents SET revoked_at=?,revoke_payload=? WHERE consent_id=? AND revoked_at IS NULL",
  )
    .bind(now(), proof, row.consent_id)
    .run();
  return jsonResponse({ revoked: true });
}
async function submit(
  request,
  env,
  c,
  b,
  a,
  dedicated = false,
  ordinaryOwnerSession = false,
) {
  b = { ...b, type: canonicalType(b.type) };
  const supervision = dedicated || b.type === "record_report";
  const conflicts = b.reported_user_ids ?? [];
  if (
    !Array.isArray(conflicts) ||
    conflicts.length > 20 ||
    conflicts.some((id) => !isId(id)) ||
    (!dedicated && b.reported_user_ids !== undefined)
  )
    return err("回避标识无效");
  const recusalIds = [
    ...new Set([
      ...conflicts,
      ...(b.reported_user_id == null ? [] : [b.reported_user_id]),
    ]),
  ].sort((x, y) => x - y);
  if (
    dedicated &&
    (!REPORT_TYPES.includes(b.type) ||
      !REPORT_CATEGORIES.includes(b.fields?.report_category))
  )
    return err("举报事项分类无效");
  if (b.anonymous !== undefined && typeof b.anonymous !== "boolean")
    return err("举报身份选择无效");
  if (!optionalText(b.contact, 500)) return err("联系说明无效");
  if (
    b.anonymous === true &&
    (!dedicated ||
      !anonymousSubmissionAllowed(c) ||
      a.user ||
      b.contact?.trim())
  )
    return err(
      "当前匿名举报政策或身份选择不允许该操作",
      409,
      "anonymous_policy_pending",
    );
  const useAnonymousAmendment =
    dedicated && b.anonymous === true && !c.anonymous_submission_enabled;
  if (
    useAnonymousAmendment &&
    b.age_confirmed_14_plus !== true &&
    !c.anonymous_policy_guardian_allowed
  )
    return err(
      "匿名举报的监护同意适用范围尚未获准，请选择现有合法渠道",
      409,
      "anonymous_guardian_policy_pending",
    );
  if (dedicated && b.anonymous !== true && !a.user && !b.contact?.trim())
    return err("请选择合法的实名联系或匿名举报渠道", 409);
  if (!c.open) return err("线上受理尚未开放", 503, "not_open");
  if (!(await rate(env, request, "submit", 30, 3600, 600)))
    return err("请求过于频繁", 429);
  if (
    !Object.hasOwn(FIELDS, b.type) ||
    b.consent !== true ||
    b.notice_version !== c.notice_version ||
    typeof b.age_confirmed_14_plus !== "boolean"
  )
    return err("事项类型、当前告知或个人信息处理确认有误", 400);
  if (
    !RECEIPT.test(b.receipt_token || "") ||
    /^([a-f0-9])\1+$/.test(b.receipt_token) ||
    !UUID.test(request.headers.get("Idempotency-Key") || "")
  )
    return err("需要安全查询凭证及幂等标识", 400);
  if (
    (b.record_id != null && !isId(b.record_id)) ||
    (b.reported_user_id != null &&
      (!isId(b.reported_user_id) ||
        (!supervision && b.type !== "staff_report")))
  )
    return err("关联标识无效");
  for (const [key, max] of [
    ["related_matter", 1000],
    ["description", 10000],
    ["requested_action", 5000],
    ["contact", 500],
  ])
    if (!optionalText(b[key], max)) return err("事项字段无效");
  const fields = b.fields ?? {};
  if (
    b.form_kind != null &&
    (typeof b.form_kind !== "string" ||
      !Object.hasOwn(FORM_TYPES, b.form_kind) ||
      FORM_TYPES[b.form_kind] !== b.type ||
      dedicated)
  )
    return err("专属办理类型与事项不一致");
  if (
    b.person_id != null &&
    (b.form_kind !== "anonymize" || !isId(b.person_id))
  )
    return err("人物关联标识无效");
  if (
    b.original_case_receipt_token != null &&
    (b.form_kind !== "review" || !RECEIPT.test(b.original_case_receipt_token))
  )
    return err("原工单凭证无效");
  if (
    !asObject(fields) ||
    Object.entries(fields).some(
      ([k, v]) => !FIELDS[b.type].includes(k) || !safeText(v, 5000),
    )
  )
    return err("事项专属字段无效");
  if (b.form_kind === "anonymize" && fields.protection_measure !== "匿名化")
    return err("匿名化须采用专属保护措施");
  if (
    b.form_kind === "restrict" &&
    fields.protection_measure !== "限制公开范围"
  )
    return err("限制公开须采用专属保护措施");
  if (b.form_kind === "withdraw-consent" && fields.subject !== "撤回同意")
    return err("撤回同意须明确事项");
  const checkChoices = (key, values) =>
    !fields[key]?.trim() || values.includes(fields[key]);
  if (
    b.form_kind === "objection" &&
    !checkChoices("objection_type", [
      "真实性",
      "准确性",
      "表达方式",
      "权益侵害",
      "其他符合宪章的异议",
    ])
  )
    return err("异议类型无效");
  if (
    b.form_kind === "restrict" &&
    (!checkChoices("desired_scope", [
      "停止对外公开",
      "仅向有权查阅的人员开放",
      "其他适当范围",
    ]) ||
      !checkChoices("urgent_risk", ["是", "否"]))
  )
    return err("公开范围或紧急风险选项无效");
  if (
    b.form_kind === "delete" &&
    !checkChoices("deletion_scope", [
      "整篇史事",
      "特定段落",
      "特定个人信息",
      "其他范围",
    ])
  )
    return err("删除范围无效");
  if (
    b.form_kind === "anonymize" &&
    (fields.desired_scope?.trim() || fields.urgent_risk?.trim())
  )
    return err("匿名化不接受限制公开专属字段");
  if (
    b.form_kind === "restrict" &&
    (fields.suggested_alias?.trim() || fields.related_content?.trim())
  )
    return err("限制公开不接受匿名化专属字段");
  if (
    b.form_kind === "review" &&
    fields.original_case_id &&
    !CASE_ID.test(fields.original_case_id)
  )
    return err("原工单编号无效；无法验证可填写人工核查线索");
  if (
    b.form_kind &&
    b.record_id == null &&
    b.person_id == null &&
    ![
      b.related_matter,
      b.description,
      b.requested_action,
      ...Object.entries(fields)
        .filter(
          ([k]) =>
            !["protection_measure", "subject", "deletion_scope"].includes(k),
        )
        .map(([, v]) => v),
    ].some((v) => typeof v === "string" && v.trim())
  )
    return err("请提供可识别的办理事项或人工核查线索");
  if (
    REPORT_TYPES.includes(b.type) &&
    fields.report_category != null &&
    !REPORT_CATEGORIES.includes(fields.report_category)
  )
    return err("举报事项分类无效");
  if (
    b.record_id == null &&
    b.reported_user_id == null &&
    ![
      b.related_matter,
      b.description,
      b.requested_action,
      ...Object.values(fields),
    ].some((v) => typeof v === "string" && v.trim())
  )
    return err("请提供可识别的事项或史事；无需提交证据或删除理由");
  if (
    supervision &&
    ![
      b.related_matter,
      b.description,
      fields.reported_object,
      fields.alleged_behavior,
    ].some((v) => typeof v === "string" && v.trim()) &&
    b.record_id == null
  )
    return err("请描述可识别的举报事项；材料为选填");
  if (a.credentialType === "plugin") return err("请使用站内安全办理渠道", 403);
  // Guest receipt is independent of identity/registration. Only unidentified
  // report operation depends on the separately approved anonymous-report policy.
  if (
    ["staff_report", "record_report"].includes(b.type) &&
    !c.anonymous_submission_enabled &&
    !useAnonymousAmendment &&
    !a.user &&
    !b.contact?.trim()
  )
    return err(
      "匿名举报办理渠道尚待制度确认，请选择合法的联系渠道",
      409,
      "anonymous_policy_pending",
    );
  let files;
  try {
    files = validateAttachments(b.attachments);
  } catch {
    return err("附件格式或大小无效");
  }
  const token = crypto.randomUUID().replaceAll("-", "");
  const caseId = "QR-" + token;
  const receipt_hash = await hash(env, "receipt", b.receipt_token);
  const submitKey = await hash(
    env,
    "submission-key",
    receipt_hash + ":" + request.headers.get("Idempotency-Key"),
  );
  const content = {
    related_matter: b.related_matter || "",
    description: b.description || "",
    requested_action: b.requested_action || "",
    contact: b.contact || "",
    fields,
  };
  const guardianTokenHash = b.age_confirmed_14_plus
    ? null
    : RECEIPT.test(b.guardian_consent_token || "")
      ? await hash(env, "guardian-token", b.guardian_consent_token)
      : null;
  const submission_hash = await hash(
    env,
    "submission-payload",
    JSON.stringify({
      type: b.type,
      record_id: b.record_id ?? null,
      reported_user_id: b.reported_user_id ?? null,
      owner: a.user?.id ?? null,
      notice_version: b.notice_version,
      age_confirmed_14_plus: b.age_confirmed_14_plus,
      guardianTokenHash,
      content,
      ...(dedicated
        ? { supervision, anonymous: b.anonymous === true, recusalIds }
        : {}),
      ...(b.form_kind
        ? { form_kind: b.form_kind, person_id: b.person_id ?? null }
        : {}),
      attachments: b.attachments ?? [],
    }),
  );
  const prior = await env.DB.prepare(
    "SELECT case_id,status,created_at,submission_hash FROM rights_cases WHERE submission_key=? AND receipt_hash=? AND (expires_at IS NULL OR expires_at>?)",
  )
    .bind(submitKey, receipt_hash, now())
    .first();
  if (prior)
    return prior.submission_hash === submission_hash
      ? jsonResponse({
          case_id: prior.case_id,
          type: b.type,
          ...(b.form_kind ? { form_kind: b.form_kind } : {}),
          status: prior.status,
          created_at: prior.created_at,
          receipt_token: b.receipt_token,
        })
      : err("凭证或幂等标识已用于不同事项", 409);
  // A dedicated review links only a proven prior case, never a guessed ID.
  let relatedCase = null,
    relatedGuard = "",
    relatedArgs = [];
  if (b.form_kind === "review" && fields.original_case_id) {
    const original = await findCase(env, fields.original_case_id);
    const ownership = await owner(
      request,
      env,
      original,
      b.original_case_receipt_token,
    );
    if (!ownership) return notFound();
    relatedCase = original.case_id;
    relatedGuard =
      " AND EXISTS(SELECT 1 FROM rights_cases prior WHERE prior.case_id=? AND (prior.expires_at IS NULL OR prior.expires_at>?) AND " +
      (ownership.receipt_hash
        ? "prior.receipt_hash=?"
        : "prior.applicant_user_id=?") +
      ")";
    relatedArgs = [
      relatedCase,
      now(),
      ownership.receipt_hash ?? ownership.user.id,
    ];
  }
  // A selected person must be the applicant's currently verified, readable association.
  let personGuard = "",
    personArgs = [];
  if (b.person_id != null) {
    if (!a.user) return notFound();
    const g = await sessionGuard(request, a);
    const pq = personSelection(g.sql);
    personArgs = [
      a.user.id,
      a.user.role,
      a.user.access_level,
      ...g.args,
      b.person_id,
      getAccessLevel(a.user),
      getAccessLevel(a.user),
    ];
    if (
      !(await env.DB.prepare("SELECT 1 " + pq)
        .bind(...personArgs)
        .first())
    )
      return notFound();
    personGuard = " AND EXISTS(SELECT 1 " + pq + ")";
  }
  const ticket = b.age_confirmed_14_plus
    ? null
    : await guardianTicket(env, c, b);
  if (!b.age_confirmed_14_plus && !ticket)
    return err(
      "未获得已核验的监护同意；请选择获准核验渠道",
      400,
      "guardian_consent_required",
    );
  const guardianGuard = ticket
    ? " AND EXISTS(SELECT 1 FROM rights_guardian_consents g WHERE g.consent_id=? AND g.token_hash=? AND g.revoked_at IS NULL AND g.approved_by IS NOT NULL AND g.confirmed_at IS NOT NULL AND g.consumed_at IS NULL AND g.expires_at>CAST(strftime('%s','now') AS INTEGER) AND g.policy_sha256=? AND g.notice_version=?)"
    : "";

  // An unverified report subject is treated solely as a recusal hint; public
  // responses never check the existence of a record or a staff account.
  const subject =
    b.reported_user_id == null
      ? null
      : await env.DB.prepare("SELECT id FROM users WHERE id=?")
          .bind(b.reported_user_id)
          .first();
  const linked =
    supervision && b.record_id != null
      ? await env.DB.prepare(
          "SELECT author_id,reviewer_id FROM records WHERE id=?",
        )
          .bind(b.record_id)
          .first()
      : null;
  const initialConflicts = [
    ...new Set([
      ...recusalIds,
      ...[linked?.author_id, linked?.reviewer_id].filter(isId),
    ]),
  ].sort((x, y) => x - y);
  const payload = await sealJSON(env, caseId + ":case", content);
  // Keep the same verified interactive session and current account/assurance
  // in the ordinary applicant's atomic intake statement. Other paths retain
  // their existing guard, including the independent guest receipt flow.
  const actorGuard =
    ordinaryOwnerSession && a.credentialType === "interactive"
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
  const stmts = [
    env.DB.prepare(
      `INSERT INTO rights_cases(case_id,type,record_id,applicant_user_id,reported_user_hint,subject_user_id,receipt_hash,submission_key,submission_hash,payload,notice_version,policy_sha256,guardian_consent_id,retention_days)
    SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM rights_config WHERE id=1 AND revision=? AND requested_open=1) AND ${actorGuard.sql}${guardianGuard}${relatedGuard}${personGuard} ON CONFLICT DO NOTHING`,
    ).bind(
      caseId,
      b.type,
      b.record_id ?? null,
      a.user?.id ?? null,
      b.reported_user_id ?? null,
      subject?.id ?? null,
      receipt_hash,
      submitKey,
      submission_hash,
      payload,
      b.notice_version,
      env.RIGHTS_POLICY_SHA256,
      ticket?.consent_id ?? null,
      c.retention_days,
      c.revision,
      ...actorGuard.args,
      ...(ticket
        ? [
            ticket.consent_id,
            ticket.token_hash,
            env.RIGHTS_POLICY_SHA256,
            c.notice_version,
          ]
        : []),
      ...relatedArgs,
      ...personArgs,
    ),
    ...(b.form_kind
      ? [
          env.DB.prepare(
            "INSERT INTO rights_case_forms(case_id,form_kind,person_id,related_case_id) SELECT case_id,?,?,? FROM rights_cases WHERE case_id=?",
          ).bind(b.form_kind, b.person_id ?? null, relatedCase, caseId),
        ]
      : []),
    ...(supervision
      ? [
          env.DB.prepare(
            "INSERT INTO rights_ticket_meta(case_id,supervision,conflict_ids) SELECT case_id,1,? FROM rights_cases WHERE case_id=?",
          ).bind(JSON.stringify(initialConflicts), caseId),
        ]
      : []),
    ...(useAnonymousAmendment
      ? [
          env.DB.prepare(
            "INSERT INTO rights_case_anonymous_policies(case_id,base_policy_sha256,approval_sha256,notice_version) SELECT case_id,?,?,? FROM rights_cases WHERE case_id=?",
          ).bind(
            env.RIGHTS_POLICY_SHA256,
            c.anonymous_policy_approval,
            c.notice_version,
            caseId,
          ),
        ]
      : []),
    ...(await attachmentStatements(env, caseId, files)),
    await eventStatement(
      env,
      caseId,
      "submit",
      "pending",
      null,
      "已登记，等待受理。",
      null,
    ),
  ];
  const results = await env.DB.batch(stmts);
  let row;
  if (!results[0].meta.changes) {
    row = await env.DB.prepare(
      "SELECT case_id,status,created_at,submission_hash FROM rights_cases WHERE submission_key=? AND receipt_hash=? AND (expires_at IS NULL OR expires_at>?)",
    )
      .bind(submitKey, receipt_hash, now())
      .first();
    if (!row || row.submission_hash !== submission_hash)
      return err("凭证或幂等标识已用于不同事项", 409);
  } else row = await findCase(env, caseId);
  return jsonResponse(
    {
      case_id: row.case_id,
      type: b.type,
      ...(b.form_kind ? { form_kind: b.form_kind } : {}),
      status: row.status,
      created_at: row.created_at,
      receipt_token: b.receipt_token,
    },
    results[0].meta.changes ? 201 : 200,
  );
}
function pageParams(url) {
  const page = Number(url.searchParams.get("page") || "1"),
    size = Number(url.searchParams.get("page_size") || "20");
  const sort = url.searchParams.get("sort") || "newest";
  if (
    !Number.isSafeInteger(page) ||
    page < 1 ||
    page > 10000 ||
    !Number.isSafeInteger(size) ||
    size < 1 ||
    size > 100 ||
    !["oldest", "newest"].includes(sort)
  )
    return null;
  return { page, page_size: size, order: sort === "oldest" ? "ASC" : "DESC" };
}
async function list(env, request, a, c, admin = false) {
  const url = new URL(request.url),
    p = pageParams(url);
  if (!p) return err("分页参数无效");
  const predicates = ["(expires_at IS NULL OR expires_at>?)"],
    params = [now()];
  if (admin) {
    const policy = amendmentCaseFilter(c);
    predicates.push(policy.sql);
    params.push(...policy.args);
    predicates.push("(subject_user_id IS NULL OR subject_user_id<>?)");
    params.push(a.user.id);
    predicates.push(conflictSQL());
    params.push(a.user.id, a.user.id, a.user.id);
    predicates.push("(reported_user_hint IS NULL OR reported_user_hint<>?)");
    params.push(a.user.id);
    predicates.push("(applicant_user_id IS NULL OR applicant_user_id<>?)");
    params.push(a.user.id);
    if (
      a.credentialType === "plugin" ||
      !c.conflict_screener_ids.includes(a.user.id)
    )
      predicates.push(unresolvedSQL());
  } else {
    predicates.push("applicant_user_id=?");
    params.push(a.user.id);
  }
  let scope, scopeParams;
  {
    const status =
        url.searchParams.get("status") === "rejected"
          ? "not_accepted"
          : url.searchParams.get("status"),
      type = canonicalType(url.searchParams.get("type")),
      category = url.searchParams.get("category"),
      formKind = url.searchParams.get("form_kind"),
      search = url.searchParams.get("search");
    if (
      (status && !STATUSES.includes(status) && status !== "not_accepted") ||
      (type && !Object.hasOwn(FIELDS, type)) ||
      (formKind && !Object.hasOwn(FORM_TYPES, formKind)) ||
      (category &&
        category !== "non_report" &&
        !TYPES.some((t) => t.category === category)) ||
      (search && (!safeText(search, 64) || !/^QR-[a-f0-9]*$/i.test(search)))
    )
      return err("筛选参数无效；仅支持事项编号查询");
    if (category) {
      predicates.push("type IN (SELECT value FROM json_each(?))");
      params.push(
        JSON.stringify(
          TYPES.filter((t) =>
            category === "non_report"
              ? t.category !== "report"
              : t.category === category,
          ).map((t) => t.id),
        ),
      );
    }
    scope = predicates.join(" AND ");
    scopeParams = params.slice();
    if (status === "not_accepted")
      predicates.push(
        "status='closed' AND EXISTS(SELECT 1 FROM rights_ticket_meta m WHERE m.case_id=rights_cases.case_id AND m.disposition='not_accepted')",
      );
    else if (status) {
      predicates.push("status=?");
      params.push(status);
      if (status === "closed")
        predicates.push(
          "NOT EXISTS(SELECT 1 FROM rights_ticket_meta m WHERE m.case_id=rights_cases.case_id AND m.disposition='not_accepted')",
        );
    }
    if (type) {
      predicates.push("type=?");
      params.push(type);
    }
    if (formKind) {
      predicates.push(
        "EXISTS(SELECT 1 FROM rights_case_forms f WHERE f.case_id=rights_cases.case_id AND f.form_kind=?)",
      );
      params.push(formKind);
    }
    if (search) {
      predicates.push("instr(lower(case_id),lower(?))>0");
      params.push(search);
    }
  }
  const where = predicates.join(" AND ");
  const count = await env.DB.prepare(
    `SELECT count(*) AS n FROM rights_cases WHERE ${where}`,
  )
    .bind(...params)
    .first();
  const rows = (
    await env.DB.prepare(
      `SELECT case_id,type,status,CASE WHEN ${admin ? "NOT (" + unresolvedSQL() + ")" : "0"} THEN NULL ELSE record_id END AS record_id,created_at,updated_at,revision,assigned_to,${metaFields} FROM rights_cases WHERE ${where} ORDER BY created_at ${p.order},case_id ${p.order} LIMIT ? OFFSET ?`,
    )
      .bind(...params, p.page_size, (p.page - 1) * p.page_size)
      .all()
  ).results;
  const result = {
    items: rows.map((r) => summary(r, admin)),
    total: count.n,
    page: p.page,
    page_size: p.page_size,
  };
  if (admin) {
    const counts = (
      await env.DB.prepare(
        `SELECT CASE WHEN status='closed' AND EXISTS(SELECT 1 FROM rights_ticket_meta m WHERE m.case_id=rights_cases.case_id AND m.disposition='not_accepted') THEN 'not_accepted' ELSE status END AS state,count(*) AS n FROM rights_cases WHERE ${scope} GROUP BY state`,
      )
        .bind(...scopeParams)
        .all()
    ).results;
    const n = (status) => counts.find((x) => x.state === status)?.n || 0;
    result.statistics = {
      pending: n("pending"),
      processing:
        n("accepted") + n("processing") + n("supplement") + n("execution"),
      feedback: n("feedback"),
      closed: n("closed"),
      not_accepted: n("not_accepted"),
      active:
        n("pending") +
        n("accepted") +
        n("processing") +
        n("supplement") +
        n("execution") +
        n("feedback"),
    };
  }
  return jsonResponse(result);
}
// The encrypted case event is the durable source of the in-site notification.
// This feed does not claim email delivery and never includes private contents.
function notificationScope(c, a, admin) {
  const predicates = ["(r.expires_at IS NULL OR r.expires_at>?)"],
    params = [now()];
  if (admin) {
    const policy = amendmentCaseFilter(c, "r");
    predicates.push(policy.sql);
    params.push(...policy.args);
    predicates.push(
      "(r.subject_user_id IS NULL OR r.subject_user_id<>?)",
      "(r.reported_user_hint IS NULL OR r.reported_user_hint<>?)",
      "(r.applicant_user_id IS NULL OR r.applicant_user_id<>?)",
    );
    predicates.push(conflictSQL("r"));
    params.push(
      a.user.id,
      a.user.id,
      a.user.id,
      a.user.id,
      a.user.id,
      a.user.id,
    );
    if (!c.conflict_screener_ids.includes(a.user.id))
      predicates.push(unresolvedSQL("r"));
    predicates.push(
      "e.action IN ('submit','supplements','withdraw','assign','resolve_subject','request_supplement','feedback','close','reject','reopen')",
    );
  } else {
    predicates.push("r.applicant_user_id=?", "e.public_payload<>''");
    params.push(a.user.id);
  }
  return { sql: predicates.join(" AND "), args: params };
}
async function notifications(request, env, c, a, admin) {
  if (
    !a.user ||
    a.credentialType === "plugin" ||
    (admin && !allowedHandler(c, a))
  )
    return err("无权查看站内通知", 403);
  const scope = notificationScope(c, a, admin);
  const source =
    "rights_events e JOIN rights_cases r ON r.case_id=e.case_id LEFT JOIN rights_notification_reads n ON n.event_id=e.id AND n.user_id=?";
  if (request.method === "GET") {
    const p = pageParams(new URL(request.url));
    if (!p) return err("分页参数无效");
    const counts = await env.DB.prepare(
      `SELECT COUNT(*) AS total,COALESCE(SUM(CASE WHEN n.event_id IS NULL THEN 1 ELSE 0 END),0) AS unread FROM ${source} WHERE ${scope.sql}`,
    )
      .bind(a.user.id, ...scope.args)
      .first();
    const { results } = await env.DB.prepare(
      `SELECT e.id AS event_id,e.case_id,r.type,e.status,e.action,e.created_at,CASE WHEN n.event_id IS NULL THEN 0 ELSE 1 END AS is_read FROM ${source} WHERE ${scope.sql} ORDER BY e.id DESC LIMIT ? OFFSET ?`,
    )
      .bind(a.user.id, ...scope.args, p.page_size, (p.page - 1) * p.page_size)
      .all();
    return jsonResponse({
      items: results.map(({ is_read, ...row }) => ({
        ...row,
        id: row.event_id,
        read: Boolean(is_read),
      })),
      total: counts.total,
      unread: counts.unread,
      page: p.page,
      page_size: p.page_size,
    });
  }
  if (request.method === "POST") {
    const body = await bodyJSON(request);
    if (!isId(body.event_id)) return err("通知标识无效");
    const guard = await sessionGuard(request, a, admin ? "handler" : "any");
    const cfg = admin
      ? " AND EXISTS(SELECT 1 FROM rights_config WHERE id=1 AND revision=? AND EXISTS(SELECT 1 FROM json_each(allowed_handler_ids) WHERE value=?))"
      : "";
    const permitted = await env.DB.prepare(
      `INSERT INTO rights_notification_reads(event_id,user_id) SELECT e.id,? FROM rights_events e JOIN rights_cases r ON r.case_id=e.case_id WHERE e.id=? AND ${scope.sql} AND ${guard.sql}${cfg} ON CONFLICT(event_id,user_id) DO UPDATE SET read_at=datetime('now')`,
    )
      .bind(
        a.user.id,
        body.event_id,
        ...scope.args,
        ...guard.args,
        ...(admin ? [c.revision, a.user.id] : []),
      )
      .run();
    return permitted.meta?.changes ? jsonResponse({ read: true }) : notFound();
  }
  return err("方法不允许", 405);
}
async function fileResponse(env, row, id, format) {
  const file = await env.DB.prepare(
    "SELECT * FROM rights_attachments WHERE case_id=? AND id=?",
  )
    .bind(row.case_id, id)
    .first();
  if (!file) return notFound();
  const name = await unsealJSON(
    env,
    row.case_id + ":attachment:" + id + ":name",
    file.name_payload,
    "",
  );
  const bytes = await unseal(
    env,
    row.case_id + ":attachment:" + id,
    file.content_payload,
  );
  if (format === "json")
    return jsonResponse({
      name,
      mime: file.mime,
      data_base64: encode64(bytes),
    });
  return new Response(bytes, {
    headers: {
      "Cache-Control": "private, no-store",
      "Content-Type": "application/octet-stream",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase())}`,
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "sandbox; default-src 'none'",
    },
  });
}
async function ownerMutation(
  env,
  request,
  row,
  b,
  action,
  ownership,
  c,
  ordinaryOwnerWithdrawal = false,
) {
  const key = request.headers.get("Idempotency-Key");
  if (key && !UUID.test(key)) return err("幂等标识无效");
  const requestHash = await hash(
    env,
    "owner-action",
    action + ":" + JSON.stringify(b),
  );
  const k = await hash(env, "owner-key", key || requestHash);
  const replay = await env.DB.prepare(
    "SELECT request_hash FROM rights_actions WHERE case_id=? AND request_key=?",
  )
    .bind(row.case_id, k)
    .first();
  if (replay)
    return replay.request_hash === requestHash
      ? jsonResponse(await detail(env, row))
      : err("该幂等标识已使用", 409);
  if (["closed", "withdrawn"].includes(row.status))
    return err("事项已结束", 409);
  if (action === "supplements" && !optionalText(b.message, 5000))
    return err("材料说明太长");
  let files = [];
  if (action === "supplements") {
    if (
      !c.policy_approved ||
      row.policy_sha256 !== env.RIGHTS_POLICY_SHA256 ||
      row.notice_version !== c.notice_version ||
      !amendmentCaseAllowed(c, row)
    )
      return err(
        "办理告知已变化，补充个人信息前需重新核定同意；仍可查询或撤回",
        409,
        "consent_review_required",
      );
    if (row.guardian_consent_id) {
      const consent = await env.DB.prepare(
        "SELECT consent_id FROM rights_guardian_consents WHERE consent_id=? AND case_id=? AND consumed_at IS NOT NULL AND revoked_at IS NULL AND policy_sha256=?",
      )
        .bind(row.guardian_consent_id, row.case_id, row.policy_sha256)
        .first();
      if (!consent || !c.guardian_enabled)
        return err(
          "监护同意已撤销或需重新核定；仍可查询或撤回",
          409,
          "guardian_consent_required",
        );
    }
    try {
      files = validateAttachments(b.attachments);
    } catch {
      return err("附件格式或大小无效");
    }
    if (!files.length && !b.message?.trim()) return err("请填写补充材料");
    const count = await env.DB.prepare(
      "SELECT count(*) AS n FROM rights_attachments WHERE case_id=?",
    )
      .bind(row.case_id)
      .first();
    if (count.n + files.length > 12) return err("附件数量超过事项安全容量");
  }
  const token = randomHex(16),
    status =
      action === "withdraw"
        ? "withdrawn"
        : row.status === "supplement"
          ? "processing"
          : row.status;
  const sql =
    action === "withdraw"
      ? "UPDATE rights_cases SET status=?,payload=?,expires_at=?,revision=revision+1,mutation_token=?,updated_at=datetime('now') WHERE case_id=? AND revision=?"
      : "UPDATE rights_cases SET status=?,revision=revision+1,mutation_token=?,updated_at=datetime('now') WHERE case_id=? AND revision=?";
  const vals =
    action === "withdraw"
      ? [
          status,
          await sealJSON(env, row.case_id + ":case", {}),
          now() + row.retention_days * 86400,
          token,
          row.case_id,
          row.revision,
        ]
      : [status, token, row.case_id, row.revision];
  const gate = "mutation_token=?";
  const ownerGuard = ownership.receipt_hash
    ? { sql: "receipt_hash=?", args: [ownership.receipt_hash] }
    : ordinaryOwnerWithdrawal && ownership.credentialType === "interactive"
      ? {
          // Only ordinary owner withdrawal: verify the actual server session
          // and current identity in the existing privacy-clearing transaction.
          sql: "EXISTS(SELECT 1 FROM auth_sessions s JOIN users u ON u.id=s.user_id WHERE s.id=? AND u.id=? AND u.is_active=1 AND u.deleted_at IS NULL AND s.session_epoch=u.session_epoch AND u.session_epoch=? AND u.role=? AND u.access_level=? AND u.roster_exam_no IS ? AND s.revoked_at IS NULL AND s.expires_at>CAST(strftime('%s','now') AS INTEGER) AND s.idle_expires_at>CAST(strftime('%s','now') AS INTEGER) AND s.assurance=? AND (?=0 OR u.role='user' OR s.assurance='phishing_resistant') AND (s.assurance<>'single' OR NOT EXISTS(SELECT 1 FROM auth_totp WHERE user_id=u.id AND revoked_at IS NULL))) AND rights_cases.type=? AND rights_cases.guardian_consent_id IS NULL AND rights_cases.status NOT IN ('closed','withdrawn') AND NOT EXISTS(SELECT 1 FROM rights_case_forms f WHERE f.case_id=rights_cases.case_id AND (f.person_id IS NOT NULL OR f.related_case_id IS NOT NULL OR f.form_kind='review')) AND NOT EXISTS(SELECT 1 FROM rights_ticket_meta m WHERE m.case_id=rights_cases.case_id AND m.supervision=1)",
          args: [
            ownership.session.id,
            ownership.user.id,
            ownership.user.session_epoch,
            ownership.user.role,
            ownership.user.access_level,
            ownership.user.roster_exam_no ?? null,
            ownership.session.assurance,
            env.AUTH_REQUIRE_STAFF_STRONG_AUTH === "true" ? 1 : 0,
            row.type,
          ],
        }
      : await sessionGuard(request, ownership);
  const principal = ownership.receipt_hash ? "" : " AND applicant_user_id=?";
  const policyGuard =
    action === "supplements"
      ? " AND EXISTS(SELECT 1 FROM rights_config WHERE id=1 AND revision=?)"
      : "";
  const amendmentGuard =
    action === "supplements" ? amendmentCaseFilter(c) : null;
  const consentGuard =
    action === "supplements" && row.guardian_consent_id
      ? " AND EXISTS(SELECT 1 FROM rights_guardian_consents g WHERE g.consent_id=? AND g.case_id=? AND g.revoked_at IS NULL AND g.consumed_at IS NOT NULL AND g.policy_sha256=?)"
      : "";
  const stmts = [
    env.DB.prepare(
      sql +
        " AND " +
        ownerGuard.sql +
        principal +
        policyGuard +
        consentGuard +
        (amendmentGuard ? " AND " + amendmentGuard.sql : ""),
    ).bind(
      ...vals,
      ...ownerGuard.args,
      ...(ownership.receipt_hash ? [] : [ownership.user.id]),
      ...(policyGuard ? [c.revision] : []),
      ...(consentGuard
        ? [row.guardian_consent_id, row.case_id, row.policy_sha256]
        : []),
      ...(amendmentGuard?.args ?? []),
    ),
  ];
  if (action === "withdraw") {
    stmts.push(
      env.DB.prepare(
        "UPDATE rights_case_forms SET person_id=NULL,related_case_id=NULL WHERE case_id=? AND EXISTS(SELECT 1 FROM rights_cases WHERE case_id=? AND mutation_token=?)",
      ).bind(row.case_id, row.case_id, token),
    );
    stmts.push(
      env.DB.prepare(
        "DELETE FROM rights_attachments WHERE case_id=? AND EXISTS (SELECT 1 FROM rights_cases WHERE case_id=? AND mutation_token=?)",
      ).bind(row.case_id, row.case_id, token),
    );
    stmts.push(
      env.DB.prepare(
        "UPDATE rights_events SET public_payload='',private_payload='' WHERE case_id=? AND EXISTS (SELECT 1 FROM rights_cases WHERE case_id=? AND mutation_token=?)",
      ).bind(row.case_id, row.case_id, token),
    );
  } else
    stmts.push(
      ...(await attachmentStatements(env, row.case_id, files, gate, [token])),
    );
  stmts.push(
    await eventStatement(
      env,
      row.case_id,
      action,
      status,
      null,
      action === "withdraw"
        ? "事项已撤回；提交内容与附件已清除。"
        : "已提交补充材料。" + (b.message ? " " + b.message : ""),
      action === "supplements" ? b.message || "" : null,
      gate,
      [token],
    ),
    env.DB.prepare(
      "INSERT INTO rights_actions(case_id,request_key,request_hash,revision) SELECT case_id,?,?,revision FROM rights_cases WHERE case_id=? AND mutation_token=?",
    ).bind(k, requestHash, row.case_id, token),
  );
  const results = await env.DB.batch(stmts);
  if (!results[0].meta.changes) return err("事项状态发生变化，请重新查询", 409);
  return jsonResponse(await detail(env, await findCase(env, row.case_id)));
}

async function staffList(env, c) {
  if (!c.allowed_handler_ids.length) return [];
  return (
    await env.DB.prepare(
      "SELECT id,username,role FROM users WHERE is_active=1 AND role IN ('SupervisorGeneral','DeputySupervisor','Chairperson','ExecutiveDeputyChair') AND id IN (SELECT value FROM json_each(?)) ORDER BY id",
    )
      .bind(JSON.stringify(c.allowed_handler_ids))
      .all()
  ).results;
}
// Configuration managers may choose only currently eligible staff. Do not
// fetch unrelated account or roster attributes for the policy editor.
async function configWithEligibleHandlers(env, c) {
  const eligible_handlers = (
    await env.DB.prepare(
      "SELECT id,username,role FROM users WHERE is_active=1 AND role IN ('SupervisorGeneral','DeputySupervisor','Chairperson','ExecutiveDeputyChair') ORDER BY id",
    ).all()
  ).results;
  return { ...adminConfig(c), eligible_handlers };
}
async function updateConfig(env, request, c, b, a) {
  if (requireRole(a.user, "Chairperson") || a.credentialType === "plugin")
    return err("无权调整制度配置", 403);
  const expected = request.headers.get("If-Match");
  if (expected !== `"${c.revision}"`) return err("配置已变化，请重新读取", 409);
  if (
    typeof b.requested_open !== "boolean" ||
    typeof b.anonymous_submission_enabled !== "boolean" ||
    !safeText(b.notice_version, 100) ||
    !safeText(b.privacy_notice, 12000) ||
    !safeText(b.approved_policy_reference, 1000) ||
    !Number.isSafeInteger(b.retention_days) ||
    b.retention_days < 0 ||
    b.retention_days > 3650 ||
    !Array.isArray(b.allowed_handler_ids) ||
    b.allowed_handler_ids.length > 30 ||
    b.allowed_handler_ids.some((id) => !isId(id)) ||
    !Array.isArray(b.conflict_screener_ids) ||
    b.conflict_screener_ids.length > 30 ||
    b.conflict_screener_ids.some((id) => !b.allowed_handler_ids.includes(id)) ||
    !optionalText(b.confirmed_contact, 500)
  )
    return err("配置字段无效");
  const handlers = [...new Set(b.allowed_handler_ids)];
  const screeners = [...new Set(b.conflict_screener_ids)];
  const guardianConsentEnabled =
    b.guardian_consent_enabled ?? c.guardian_consent_enabled === 1;
  const guardianIds = b.guardian_verifier_ids ?? c.guardian_verifier_ids;
  if (
    typeof guardianConsentEnabled !== "boolean" ||
    !Array.isArray(guardianIds) ||
    guardianIds.length > 30 ||
    guardianIds.some((id) => !handlers.includes(id)) ||
    (guardianConsentEnabled && new Set(guardianIds).size < 2)
  )
    return err("监护核验配置无效");
  const guardianVerifiers = [...new Set(guardianIds)];
  const policyCandidate = {
    ...b,
    guardian_consent_enabled: guardianConsentEnabled,
  };
  const verified = await staffList(env, { allowed_handler_ids: handlers });
  if (verified.length !== handlers.length)
    return err("办理人员必须具有现有相应职权");
  if (
    b.privacy_notice !== c.privacy_notice &&
    b.notice_version === c.notice_version
  )
    return err("个人信息处理说明变更须使用新版本并重新核定", 409);
  if (
    c.policy_approved &&
    env.RIGHTS_POLICY_SHA256 !==
      (await sha256(
        policyText(policyCandidate, handlers, screeners, guardianVerifiers),
      ))
  )
    return err("新政策尚未精确批准；已生效的政策不变", 409);
  if (
    b.confirmed_contact &&
    b.confirmed_contact !== c.confirmed_contact &&
    (env.RIGHTS_CONTACT_APPROVED !== "true" ||
      env.RIGHTS_CONTACT_SHA256 !== (await sha256(b.confirmed_contact)))
  )
    return err("联系信息公开须另有精确批准", 409);
  if (
    b.requested_open &&
    (!handlers.length ||
      !screeners.length ||
      b.retention_days < 1 ||
      !b.privacy_notice.trim() ||
      b.notice_version === "pending" ||
      !b.approved_policy_reference.trim())
  )
    return err("需要已审议的办理/回避政策、实际负责人和个人信息规则");
  const guard = await sessionGuard(request, a, "chair");
  const result = await env.DB.batch([
    env.DB.prepare(
      `UPDATE rights_config SET requested_open=?,notice_version=?,privacy_notice=?,retention_days=?,allowed_handler_ids=?,conflict_screener_ids=?,guardian_consent_enabled=?,guardian_verifier_ids=?,approved_policy_reference=?,anonymous_submission_enabled=?,confirmed_contact=?,revision=revision+1 WHERE id=1 AND revision=? AND ${guard.sql}`,
    ).bind(
      Number(b.requested_open),
      b.notice_version,
      b.privacy_notice,
      b.retention_days,
      JSON.stringify(handlers),
      JSON.stringify(screeners),
      Number(guardianConsentEnabled),
      JSON.stringify(guardianVerifiers),
      b.approved_policy_reference,
      Number(b.anonymous_submission_enabled),
      b.confirmed_contact || null,
      c.revision,
      ...guard.args,
    ),
    env.DB.prepare(
      "INSERT INTO audit_logs(user_id,action,target_type,details) SELECT ?, 'rights_config_update','rights_config','权利保障配置更新' WHERE changes()=1",
    ).bind(a.user.id),
  ]);
  if (!result[0].meta.changes) return err("配置已变化，请重新读取", 409);
  return jsonResponse(await configWithEligibleHandlers(env, await config(env)));
}
async function recordState(env, row) {
  if (!row.record_id) return null;
  return env.DB.prepare(
    "SELECT id,title,content,access_level,revision,status FROM records WHERE id=?",
  )
    .bind(row.record_id)
    .first();
}
// The same predicate is used for diagnostic reads and, crucially, inside
// the D1 compare-and-swap UPDATE. A separately successful query is not
// sufficient evidence: a version, relation, tombstone or audit row can change
// before the transaction commits.
function executionPredicate(row, payload) {
  const e = payload.execution;
  if (
    !e?.required ||
    !isId(e.record_id) ||
    e.record_id !== row.record_id ||
    !Number.isSafeInteger(e.baseline_audit_id) ||
    e.baseline_audit_id < 0 ||
    !Number.isSafeInteger(e.record_revision) ||
    e.record_revision < 0
  )
    return { sql: "0=1", args: [] };
  const target = e.record_id;
  const audit = (action) => ({
    sql: "EXISTS(SELECT 1 FROM audit_logs al WHERE al.target_type='record' AND al.target_id=? AND al.action=? AND al.id>?)",
    args: [target, action, e.baseline_audit_id],
  });
  const absent = (table, where, args = [target]) => ({
    sql: `NOT EXISTS(SELECT 1 FROM ${table} WHERE ${where})`,
    args,
  });
  const combine = (items) => ({
    sql: items.map((x) => "(" + x.sql + ")").join(" AND "),
    args: items.flatMap((x) => x.args),
  });
  if (e.action === "deletion") {
    const links = ["biographies", "committee_history", "commemorations"].map(
      (table) =>
        absent(
          table,
          "deleted_at IS NULL AND json_valid(related_record_ids) AND EXISTS(SELECT 1 FROM json_each(related_record_ids) WHERE CAST(value AS INTEGER)=?)",
        ),
    );
    return combine([
      audit("delete_record"),
      absent("records", "id=?"),
      absent("record_versions", "record_id=?"),
      absent("record_relations", "source_record_id=? OR target_record_id=?", [
        target,
        target,
      ]),
      absent("record_default_versions", "record_id=?"),
      absent("topic_records", "record_id=?"),
      absent(
        "timeline_entries",
        "source_type='record' AND source_id=? AND removed_at IS NULL",
      ),
      ...links,
    ]);
  }
  if (e.action === "correction") {
    return combine([
      audit("update_record"),
      {
        sql: "EXISTS(SELECT 1 FROM records r WHERE r.id=? AND r.revision>? AND r.content=? AND (? IS NULL OR r.title=?))",
        args: [
          target,
          e.record_revision,
          e.expected_record_content,
          e.expected_record_title,
          e.expected_record_title,
        ],
      },
      {
        sql: "EXISTS(SELECT 1 FROM record_versions v WHERE v.record_id=? AND v.is_original=1 AND v.body=?)",
        args: [target, e.expected_record_content],
      },
      // Without an separately approved per-version target, differently
      // worded published alternatives cannot be certified by this operation.
      absent(
        "record_versions",
        "record_id=? AND status='published' AND body<>?",
        [target, e.expected_record_content],
      ),
    ]);
  }
  if (e.action === "privacy") {
    return combine([
      audit("change_access_level"),
      {
        sql: "EXISTS(SELECT 1 FROM records r WHERE r.id=? AND r.revision>? AND r.access_level=?)",
        args: [target, e.record_revision, e.expected_access_level],
      },
      {
        sql: "EXISTS(SELECT 1 FROM record_versions v WHERE v.record_id=? AND v.is_original=1 AND v.access_level=?)",
        args: [target, e.expected_access_level],
      },
      absent("record_versions", "record_id=? AND access_level<?", [
        target,
        e.expected_access_level,
      ]),
    ]);
  }
  return { sql: "0=1", args: [] };
}
async function executionReady(env, row, payload) {
  const predicate = executionPredicate(row, payload);
  return !!(await env.DB.prepare("SELECT 1 AS verified WHERE " + predicate.sql)
    .bind(...predicate.args)
    .first());
}
function publicPluginSummary(row) {
  const { case_id, type, status, created_at, updated_at, revision } = row;
  return {
    case_id,
    type,
    status,
    created_at,
    updated_at,
    revision,
    ...(row.disposition === "not_accepted" && status === "closed"
      ? { display_status: "not_accepted", disposition: "not_accepted" }
      : {}),
  };
}
async function administrativeAction(env, request, c, a, row, b, access) {
  const key = request.headers.get("Idempotency-Key") || "";
  if (!UUID.test(key)) return err("操作必须携带幂等标识", 428);
  if (
    a.credentialType === "plugin" &&
    (!["accept", "process"].includes(b.action) ||
      Object.keys(b).some((k) => k !== "action"))
  )
    return err("该事项需要站内私有办理", 403);
  const requestHash = await hash(env, "admin-action", JSON.stringify(b));
  const actionKey = await hash(env, "admin-key", a.user.id + ":" + key);
  const replay = await env.DB.prepare(
    "SELECT request_hash FROM rights_actions WHERE case_id=? AND request_key=?",
  )
    .bind(row.case_id, actionKey)
    .first();
  if (replay)
    return replay.request_hash === requestHash
      ? jsonResponse(
          a.credentialType === "plugin"
            ? publicPluginSummary(row)
            : await detail(env, row, true, access, lifeAllowed(c, a)),
        )
      : err("该幂等标识已用于其他操作", 409);
  if (request.headers.get("If-Match") !== `"${row.revision}"`)
    return err("事项已变化，请重新读取", 409);
  if (!actions(row, access, lifeAllowed(c, a)).includes(b.action))
    return err("当前状态或办理权限不允许该操作", 403);
  if (
    !optionalText(b.internal_note, 10000) ||
    !optionalText(b.public_message, 5000) ||
    !optionalText(b.decision_reference, 1000)
  )
    return err("办理意见或决议依据无效");
  let next = row.status,
    assigned = row.assigned_to,
    subject = row.subject_user_id,
    verified = row.subject_verified,
    expires = row.expires_at;
  let disposition = row.disposition,
    conflicts = conflictIds(row);
  const payload = await unsealJSON(env, row.case_id + ":case", row.payload);
  let message = "",
    historicalOutcome = null;
  let actualExecutionGuard = { sql: "1=1", args: [] };
  switch (b.action) {
    case "resolve_subject": {
      if (
        Object.keys(b).some(
          (k) =>
            ![
              "action",
              "subject_user_id",
              "subject_user_ids",
              "no_implicated_user",
              "decision_reference",
            ].includes(k),
        )
      )
        return err("回避核验仅允许登记核验对象与依据");
      if (access !== "screen" || !b.decision_reference?.trim())
        return err("须独立核验并登记依据", 403);
      let ids =
        b.subject_user_ids ??
        (b.subject_user_id == null ? [] : [b.subject_user_id]);
      if (
        !Array.isArray(ids) ||
        ids.length > 24 ||
        ids.some((id) => !isId(id) || id === a.user.id) ||
        (!row.supervision && (ids.length !== 1 || b.no_implicated_user)) ||
        (row.supervision && !ids.length !== (b.no_implicated_user === true)) ||
        conflicts.some((id) => !ids.includes(id)) ||
        (row.reported_user_hint != null &&
          !ids.includes(row.reported_user_hint))
      )
        return err("回避对象须真实核验；不得删除原始指认或自行核查", 403);
      for (const id of ids)
        if (
          !(await env.DB.prepare("SELECT id FROM users WHERE id=?")
            .bind(id)
            .first())
        )
          return err("须核实有效回避对象", 403);
      if (row.supervision && row.record_id != null)
        actualExecutionGuard = {
          sql: "NOT EXISTS(SELECT 1 FROM records rr WHERE rr.id=? AND (rr.author_id NOT IN (SELECT value FROM json_each(?)) OR (rr.reviewer_id IS NOT NULL AND rr.reviewer_id NOT IN (SELECT value FROM json_each(?)))))",
          args: [row.record_id, JSON.stringify(ids), JSON.stringify(ids)],
        };
      subject = ids[0] ?? null;
      conflicts = [...new Set([...conflicts, ...ids])];
      verified = 1;
      if (conflicts.includes(assigned) || assigned === subject) assigned = null;
      break;
    }
    case "assign": {
      const assignees = (await staffList(env, c)).filter(
        (x) =>
          !conflictIds(row).includes(x.id) &&
          x.id !== row.subject_user_id &&
          x.id !== row.reported_user_hint &&
          x.id !== row.applicant_user_id,
      );
      if (!assignees.some((x) => x.id === b.assignee_id))
        return err("办理人员不具备权限或需回避", 403);
      if (a.user.id !== row.assigned_to && requireRole(a.user, "Chairperson"))
        return err("非当前办理人或授权负责人不得分派", 403);
      assigned = b.assignee_id;
      break;
    }
    case "accept":
      next = "accepted";
      message = "事项已受理。";
      break;
    case "process":
      next = "processing";
      message = "事项进入核查办理。";
      break;
    case "request_supplement":
      if (!b.public_message?.trim()) return err("需明确补充材料请求");
      // A request for clarification must not be represented as an eligibility
      // requirement for accessing, objecting to, or deleting a record.
      next = "supplement";
      message = b.public_message;
      break;
    case "decision": {
      if (
        !b.decision_reference?.trim() ||
        !["none", "correction", "privacy", "deletion"].includes(
          b.decision_action,
        )
      )
        return err("需要真实决议依据和处理范围");
      if (b.decision_action === "none") {
        payload.execution = {
          required: false,
          verified: false,
          record_id: row.record_id,
          record_revision: null,
          action: "none",
          decision_reference: b.decision_reference,
        };
        next = "feedback";
        break;
      }
      // Only authorized existing leaders may record a decision that would
      // modify a historical record; this API cannot mutate the record itself.
      if (requireRole(a.user, "Chairperson"))
        return err("史事变更须依既有决议及权限办理", 403);
      const record = await recordState(env, row);
      if (!record || b.record_revision !== record.revision)
        return err("史事修订号已变化，须先核对原业务", 409);
      if (
        b.decision_action === "correction" &&
        (!safeText(b.expected_record_content, 100000) ||
          (b.expected_record_title != null &&
            !safeText(b.expected_record_title, 1000)))
      )
        return err("需确定经确认的具体更正内容");
      if (
        b.decision_action === "correction" &&
        record.content === b.expected_record_content &&
        (b.expected_record_title == null ||
          record.title === b.expected_record_title)
      )
        return err("更正目标必须反映实际变更");
      if (
        b.decision_action === "privacy" &&
        (!Number.isSafeInteger(b.expected_access_level) ||
          b.expected_access_level <= record.access_level ||
          b.expected_access_level > 6)
      )
        return err("需明确高于现行等级的保护目标");
      const audit = await env.DB.prepare(
        "SELECT COALESCE(MAX(id),0) AS id FROM audit_logs",
      ).first();
      payload.execution = {
        required: true,
        verified: false,
        record_id: row.record_id,
        record_revision: record.revision,
        baseline_audit_id: audit.id,
        action: b.decision_action,
        decision_reference: b.decision_reference,
        ...(b.decision_action === "correction"
          ? {
              expected_record_content: b.expected_record_content,
              expected_record_title: b.expected_record_title ?? null,
            }
          : {}),
        ...(b.decision_action === "privacy"
          ? { expected_access_level: b.expected_access_level }
          : {}),
      };
      actualExecutionGuard = {
        sql: "EXISTS(SELECT 1 FROM records r WHERE r.id=? AND r.revision=?)",
        args: [record.id, record.revision],
      };
      next = "execution";
      message = "已登记处理决定，等待按规定执行。";
      break;
    }
    case "verify_execution":
      if (!(await executionReady(env, row, payload)))
        return err(
          "尚不能核实规定的史事变更已执行；请通过现有史事管理及审计流程核实",
          409,
        );
      actualExecutionGuard = executionPredicate(row, payload);
      payload.execution.verified = true;
      payload.execution.verified_at = new Date().toISOString();
      if (!b.internal_note?.trim())
        return err("须记录对关联版本、其他发布载体的核查意见");
      next = "feedback";
      message = "已核验系统内相应史事变更，等待结果反馈。";
      break;
    case "feedback":
      if (!b.public_message?.trim()) return err("请填写可向申请人公开的结果");
      if (
        payload.execution?.required &&
        (!payload.execution.verified ||
          !(await executionReady(env, row, payload)))
      )
        return err("当前史事状态不能证明已执行，不能反馈为已办理", 409);
      if (payload.execution?.required)
        actualExecutionGuard = executionPredicate(row, payload);
      payload.feedback = b.public_message;
      message = b.public_message;
      break;
    case "reject":
      if (
        !lifeAllowed(c, a) ||
        !b.public_message?.trim() ||
        !safeText(b.remedy_guidance, 5000) ||
        !b.remedy_guidance.trim() ||
        !b.decision_reference?.trim()
      )
        return err("不予受理需依法说明正式依据、理由与救济渠道", 403);
      message = b.public_message + "\n救济渠道：" + b.remedy_guidance;
      payload.feedback = message;
      disposition = "not_accepted";
      next = "closed";
      expires = now() + row.retention_days * 86400;
      break;
    case "reopen":
      if (
        !lifeAllowed(c, a) ||
        !b.public_message?.trim() ||
        !b.decision_reference?.trim()
      )
        return err("重开需正式依据及公开说明", 403);
      message = b.public_message;
      disposition = null;
      next = "processing";
      expires = null;
      historicalOutcome = {
        disposition: row.disposition || "completed",
        feedback: payload.feedback || "",
        execution: payload.execution || null,
        closed_at: row.updated_at,
      };
      delete payload.feedback;
      delete payload.execution;
      break;
    case "close":
      if (!payload.feedback?.trim()) return err("须先向申请人反馈结果", 409);
      if (
        payload.execution?.required &&
        (!payload.execution.verified ||
          !(await executionReady(env, row, payload)))
      )
        return err("当前史事状态不能证明已执行", 409);
      if (payload.execution?.required)
        actualExecutionGuard = executionPredicate(row, payload);
      next = "closed";
      disposition = "completed";
      expires = now() + row.retention_days * 86400;
      message = "事项已办结。";
      break;
  }
  if (b.internal_note !== undefined) payload.internal_note = b.internal_note;
  const token = randomHex(16);
  const sealPayload = await sealJSON(env, row.case_id + ":case", payload);
  const actorGuard = await sessionGuard(request, a, "handler", "rights:review");
  const configGuard =
    "EXISTS(SELECT 1 FROM rights_config c WHERE c.id=1 AND c.revision=? AND EXISTS(SELECT 1 FROM json_each(c.allowed_handler_ids) WHERE value=?))";
  const screenGuard =
    access === "screen"
      ? " AND EXISTS(SELECT 1 FROM rights_config c WHERE c.id=1 AND EXISTS(SELECT 1 FROM json_each(c.conflict_screener_ids) WHERE value=?))"
      : "";
  const targetGuard =
    b.action === "assign"
      ? ` AND EXISTS(SELECT 1 FROM users assignee WHERE assignee.id=? AND assignee.is_active=1 AND assignee.role IN ('SupervisorGeneral','DeputySupervisor','Chairperson','ExecutiveDeputyChair')) AND ${conflictSQL()}`
      : "";
  const roleGuard =
    ["reject", "reopen"].includes(b.action) ||
    (b.action === "decision" && payload.execution?.required)
      ? " AND EXISTS(SELECT 1 FROM users u WHERE u.id=? AND u.role IN ('Chairperson','ExecutiveDeputyChair'))"
      : "";
  const amendmentGuard = amendmentCaseFilter(c);
  const results = await env.DB.batch([
    env.DB.prepare(
      `UPDATE rights_cases SET status=?,assigned_to=?,subject_user_id=?,subject_verified=?,payload=?,expires_at=?,revision=revision+1,mutation_token=?,updated_at=datetime('now') WHERE case_id=? AND revision=?
      AND (subject_user_id IS NULL OR subject_user_id<>?) AND (reported_user_hint IS NULL OR reported_user_hint<>?) AND (applicant_user_id IS NULL OR applicant_user_id<>?) AND ${conflictSQL()} AND ${actorGuard.sql} AND ${configGuard}${screenGuard}${targetGuard}${roleGuard} AND (${actualExecutionGuard.sql}) AND ${amendmentGuard.sql}`,
    ).bind(
      next,
      assigned,
      subject,
      verified,
      sealPayload,
      expires,
      token,
      row.case_id,
      row.revision,
      a.user.id,
      a.user.id,
      a.user.id,
      a.user.id,
      a.user.id,
      a.user.id,
      ...actorGuard.args,
      c.revision,
      a.user.id,
      ...(screenGuard ? [a.user.id] : []),
      ...(targetGuard ? [assigned, assigned, assigned, assigned] : []),
      ...(roleGuard ? [a.user.id] : []),
      ...actualExecutionGuard.args,
      ...amendmentGuard.args,
    ),
    env.DB.prepare(
      `INSERT INTO rights_ticket_meta(case_id,supervision,disposition,conflict_ids) SELECT case_id,?,?,? FROM rights_cases WHERE case_id=? AND mutation_token=? ON CONFLICT(case_id) DO UPDATE SET disposition=excluded.disposition,conflict_ids=excluded.conflict_ids`,
    ).bind(
      row.supervision ? 1 : 0,
      disposition,
      JSON.stringify(conflicts),
      row.case_id,
      token,
    ),
    await eventStatement(
      env,
      row.case_id,
      b.action,
      next,
      a.user.id,
      message,
      [
        b.decision_reference,
        b.internal_note,
        historicalOutcome ? JSON.stringify(historicalOutcome) : null,
      ]
        .filter(Boolean)
        .join("\n"),
      "mutation_token=?",
      [token],
    ),
    env.DB.prepare(
      "INSERT INTO rights_actions(case_id,request_key,request_hash,revision) SELECT case_id,?,?,revision FROM rights_cases WHERE case_id=? AND mutation_token=?",
    ).bind(actionKey, requestHash, row.case_id, token),
  ]);
  if (!results[0].meta.changes) return err("事项已变化，请重新读取", 409);
  const updated = await findCase(env, row.case_id);
  const nextAccess = visibility(c, a, updated);
  if (nextAccess === "none") return notFound();
  // Screeners become ordinary explicitly authorized handlers only after the
  // separate subject verification, and never when personally implicated.
  return jsonResponse(
    a.credentialType === "plugin"
      ? publicPluginSummary(updated)
      : await detail(env, updated, true, nextAccess, lifeAllowed(c, a)),
  );
}
/** Exact, private account lookup for an already authorized recusal screening case.
 * No name/roster/phone lookup, no prefix enumeration, no applicant association.
 * The existing resolve_subject transaction remains the sole authority to record
 * recusal or conclude that there are no implicated accounts.
 */
async function subjectOptions(request, env, c, a) {
  if (a.credentialType === "plugin") return err("请在站内独立核验", 403);
  const b = await bodyJSON(request);
  if (
    Object.keys(b).some((key) => !["case_id", "username"].includes(key)) ||
    !CASE_ID.test(b.case_id || "") ||
    (b.username !== undefined &&
      (!safeText(b.username, 50) ||
        b.username.trim().length < 2 ||
        b.username !== b.username.trim()))
  )
    return err("请填写已核实的完整账号名");
  const row = await findCase(env, b.case_id);
  if (
    !row ||
    visibility(c, a, row) !== "screen" ||
    !actions(row, "screen").includes("resolve_subject")
  )
    return notFound();
  if (
    !(await rate(env, request, "subject-options:" + row.case_id, 30, 600, 600))
  )
    return err("核验查询过于频繁", 429);
  const required = [
    ...new Set(
      [...conflictIds(row), row.reported_user_hint, row.subject_user_id].filter(
        isId,
      ),
    ),
  ];
  const actor = await sessionGuard(request, a, "handler");
  const amendmentGuard = amendmentCaseFilter(c, "rc");
  const gate = `SELECT 1 AS allowed FROM rights_cases rc WHERE rc.case_id=? AND rc.revision=? AND (rc.expires_at IS NULL OR rc.expires_at>?) AND rc.status NOT IN ('closed','withdrawn') AND NOT (${unresolvedSQL("rc")}) AND (rc.subject_user_id IS NULL OR rc.subject_user_id<>?) AND (rc.reported_user_hint IS NULL OR rc.reported_user_hint<>?) AND (rc.applicant_user_id IS NULL OR rc.applicant_user_id<>?) AND ${conflictSQL("rc")} AND ${actor.sql} AND EXISTS(SELECT 1 FROM rights_config cfg WHERE cfg.id=1 AND cfg.revision=? AND EXISTS(SELECT 1 FROM json_each(cfg.allowed_handler_ids) WHERE value=?) AND EXISTS(SELECT 1 FROM json_each(cfg.conflict_screener_ids) WHERE value=?)) AND ${amendmentGuard.sql}`;
  const args = [
    row.case_id,
    row.revision,
    now(),
    a.user.id,
    a.user.id,
    a.user.id,
    a.user.id,
    a.user.id,
    a.user.id,
    ...actor.args,
    c.revision,
    a.user.id,
    a.user.id,
    ...amendmentGuard.args,
  ];
  const results = await env.DB.batch([
    env.DB.prepare(gate).bind(...args),
    env.DB.prepare(
      `SELECT id,username,role,is_active FROM users WHERE id<>? AND (id IN (SELECT value FROM json_each(?)) OR (? IS NOT NULL AND username=?)) AND EXISTS(${gate}) ORDER BY id`,
    ).bind(
      a.user.id,
      JSON.stringify(required),
      b.username ?? null,
      b.username ?? null,
      ...args,
    ),
  ]);
  if (!results[0].results.length) return notFound();
  const project = (item) => ({
    id: item.id,
    username: item.username,
    role: item.role,
    active: !!item.is_active,
  });
  return jsonResponse({
    required_ids: required,
    required: results[1].results
      .filter((item) => required.includes(item.id))
      .map(project),
    matches:
      b.username === undefined
        ? []
        : results[1].results
            .filter((item) => item.username === b.username)
            .map(project),
  });
}

async function adminRoute(request, env, path, c) {
  const a = await auth(request, env);
  if (a.response) return a.response;
  if (path === "/api/rights/admin/config") {
    if (requireRole(a.user, "Chairperson") || a.credentialType === "plugin")
      return err("无权查看制度配置", 403);
    if (request.method === "GET")
      return jsonResponse(await configWithEligibleHandlers(env, c));
    if (request.method === "PUT")
      return updateConfig(env, request, c, await bodyJSON(request), a);
  }
  if (!allowedHandler(c, a)) return err("没有已授权的事项办理权限", 403);
  if (path === "/api/rights/admin/subject-options" && request.method === "POST")
    return subjectOptions(request, env, c, a);
  if (
    path === "/api/rights/admin/guardian-consents" &&
    request.method === "POST"
  )
    return guardianIssue(env, request, c, a, await bodyJSON(request));
  if (
    path === "/api/rights/admin/guardian-consents" &&
    request.method === "GET"
  )
    return guardianReviewList(env, request, c, a, null);
  const guardianAdminMatch = path.match(
    /^\/api\/rights\/admin\/guardian-consents\/(GC-[a-f0-9]{32})(?:\/(approve|revoke))?$/,
  );
  if (guardianAdminMatch && !guardianAdminMatch[2] && request.method === "GET")
    return guardianReviewList(env, request, c, a, guardianAdminMatch[1]);
  if (guardianAdminMatch?.[2] === "approve" && request.method === "PUT")
    return guardianApprove(
      env,
      request,
      c,
      a,
      await bodyJSON(request),
      guardianAdminMatch[1],
    );
  if (guardianAdminMatch?.[2] === "revoke" && request.method === "POST")
    return guardianRevoke(
      env,
      request,
      c,
      a,
      await bodyJSON(request),
      guardianAdminMatch[1],
    );
  if (
    (path === "/api/rights/admin/notifications" && request.method === "GET") ||
    (path === "/api/rights/admin/notifications/read" &&
      request.method === "POST")
  )
    return notifications(request, env, c, a, true);
  if (path === "/api/rights/admin/cases" && request.method === "GET") {
    const response = await list(env, request, a, c, true);
    if (a.credentialType !== "plugin" || !response.ok) return response;
    const body = await response.json();
    return jsonResponse({
      ...body,
      items: body.items.map(publicPluginSummary),
    });
  }
  if (
    path === "/api/rights/admin/assignees" &&
    request.method === "GET" &&
    a.credentialType !== "plugin"
  ) {
    const id = new URL(request.url).searchParams.get("case_id");
    const row = id && CASE_ID.test(id) ? await findCase(env, id) : null;
    if (!row || visibility(c, a, row) !== "full") return notFound();
    return jsonResponse({
      items: (await staffList(env, c)).filter(
        (x) =>
          !conflictIds(row).includes(x.id) &&
          x.id !== row.subject_user_id &&
          x.id !== row.reported_user_hint &&
          x.id !== row.applicant_user_id,
      ),
    });
  }
  if (path === "/api/rights/admin/maintenance" && request.method === "POST") {
    if (requireRole(a.user, "Chairperson") || a.credentialType === "plugin")
      return err("权限不足", 403);
    if (!(await maintenance(env)))
      return err("保留政策尚未获准，未执行清理", 403);
    return jsonResponse({ done: true });
  }
  const match = path.match(
    /^\/api\/rights\/admin\/cases\/(QR-[a-f0-9]{32})(?:\/(action|attachments\/([a-f0-9]{32})))?$/,
  );
  if (!match) return err("路由不存在", 404);
  const row = await findCase(env, match[1]);
  if (!row) return notFound();
  const access = visibility(c, a, row);
  if (
    access === "none" ||
    (access === "screen" && a.credentialType === "plugin")
  )
    return notFound();
  if (!match[2] && request.method === "GET")
    return jsonResponse(
      a.credentialType === "plugin"
        ? publicPluginSummary(row)
        : await detail(env, row, true, access, lifeAllowed(c, a)),
    );
  if (match[2] === "action" && request.method === "PUT")
    return administrativeAction(
      env,
      request,
      c,
      a,
      row,
      await bodyJSON(request),
      access,
    );
  if (
    match[3] &&
    request.method === "POST" &&
    access === "full" &&
    a.credentialType !== "plugin"
  ) {
    const b = await bodyJSON(request);
    return fileResponse(
      env,
      row,
      match[3],
      b.format === "json" ||
        request.headers.get("Accept") === "application/json"
        ? "json"
        : "binary",
    );
  }
  return err("路由不存在", 404);
}
export async function maintenance(env) {
  // Scheduled and authorized manual cleanup share the same exact policy pin.
  // A changed policy cannot silently authorize deletion of historic material.
  const c = await config(env);
  if (!c.policy_approved) return false;
  const cutoff = now();
  const amendmentGuard = amendmentCaseFilter(c);
  const gate = "EXISTS(SELECT 1 FROM rights_config WHERE id=1 AND revision=?)";
  const results = await env.DB.batch([
    env.DB.prepare(
      "SELECT revision FROM rights_config WHERE id=1 AND revision=?",
    ).bind(c.revision),
    env.DB.prepare(
      `DELETE FROM rights_cases WHERE status IN ('closed','withdrawn') AND expires_at IS NOT NULL AND expires_at<=? AND CAST(strftime('%s',updated_at) AS INTEGER)+retention_days*86400<=? AND policy_sha256=? AND notice_version=? AND retention_days=? AND ${gate} AND ${amendmentGuard.sql}`,
    ).bind(
      cutoff,
      cutoff,
      env.RIGHTS_POLICY_SHA256,
      c.notice_version,
      c.retention_days,
      c.revision,
      ...amendmentGuard.args,
    ),
    env.DB.prepare(
      `DELETE FROM rights_rate_limits WHERE expires_at<=? AND ${gate}`,
    ).bind(cutoff, c.revision),
    env.DB.prepare(
      `DELETE FROM rights_guardian_consents WHERE case_id IS NULL AND expires_at<=? AND policy_sha256=? AND notice_version=? AND ${gate}`,
    ).bind(cutoff, env.RIGHTS_POLICY_SHA256, c.notice_version, c.revision),
  ]);
  return results[0].results.length === 1;
}
async function ownRecords(request, env, c, a) {
  if (a.credentialType === "plugin") return err("请通过站内本人身份核查", 403);
  if (!(await rate(env, request, "own-records", 30, 600, 600)))
    return err("请求过于频繁", 429);
  const guard = await sessionGuard(request, a);
  const liveBinding = `FROM users u JOIN class_roster cr ON cr.exam_no=u.roster_exam_no WHERE u.id=? AND u.is_active=1 AND cr.bound_at IS NOT NULL AND cr.revoked_at IS NULL AND ${guard.sql}`;
  if (request.method === "GET") {
    const bound = await env.DB.prepare(`SELECT 1 AS bound ${liveBinding}`)
      .bind(a.user.id, ...guard.args)
      .first();
    return jsonResponse({
      bound: !!bound,
      legal_name: null,
      query_enabled: !!bound && c.lookup_enabled,
      notice_version: c.policy_approved ? c.notice_version : "pending",
    });
  }
  if (!c.lookup_enabled)
    return err(
      "当前本人索引核查尚未具备授权；请选择人工查阅事项",
      403,
      "identity_review_required",
    );
  const b = await bodyJSON(request);
  if (b.age_confirmed_14_plus !== true)
    return err(
      "尚未满足自动核查的年龄同意条件；未满十四周岁可经真实监护同意及人工查阅行使权利",
      403,
      "guardian_consent_required",
    );
  if (b.consent !== true || b.notice_version !== c.notice_version)
    return err("仅可核查经验证的本人身份及当前告知", 403);
  const identity = await env.DB.prepare(
    `SELECT cr.legal_name,u.access_level,u.role,1 AS roster_verified ${liveBinding} AND EXISTS(SELECT 1 FROM rights_config WHERE id=1 AND revision=?)`,
  )
    .bind(a.user.id, ...guard.args, c.revision)
    .first();
  if (!identity || !identity.legal_name.trim())
    return err(
      "当前本人索引核查尚未具备授权；请选择人工查阅事项",
      403,
      "identity_review_required",
    );
  if (new URL(request.url).pathname === "/api/rights/records/identity")
    return jsonResponse({
      bound: true,
      legal_name: identity.legal_name,
      query_enabled: true,
      notice_version: c.notice_version,
    });
  if (typeof b.name !== "string" || b.name.trim() !== identity.legal_name)
    return err("仅可核查经验证的本人身份及当前告知", 403);
  const page = b.page ?? 1,
    size = b.page_size ?? 20;
  if (
    !Number.isSafeInteger(page) ||
    page < 1 ||
    page > 10000 ||
    !Number.isSafeInteger(size) ||
    size < 1 ||
    size > 100 ||
    !optionalText(b.grade, 40) ||
    (b.type && !["zhengshi", "waishi", "xishi"].includes(b.type))
  )
    return err("筛选或分页无效");
  const level = getAccessLevel(identity);
  // No management override, unpublished draft or unreadable version participates.
  // A name occurrence is only a candidate for independent verification, never proof of identity.
  const sql = `WITH mine AS (SELECT cr.legal_name,rb.character_id FROM users u JOIN class_roster cr ON cr.exam_no=u.roster_exam_no LEFT JOIN roster_character_bindings rb ON rb.exam_no=cr.exam_no WHERE u.id=? AND u.is_active=1 AND u.role=? AND u.access_level=? AND cr.bound_at IS NOT NULL AND cr.revoked_at IS NULL AND cr.legal_name=? AND ${guard.sql}), matches AS (
      SELECT r.id,r.title,r.date,r.grade,r.type, CASE WHEN mine.character_id IS NOT NULL AND json_valid(r.related_character_ids) AND EXISTS(SELECT 1 FROM json_each(CASE WHEN json_valid(r.related_character_ids) THEN r.related_character_ids ELSE '[]' END) WHERE CAST(value AS INTEGER)=mine.character_id) THEN 'verified_character' ELSE 'own_name_candidate' END AS match_type
      FROM records r CROSS JOIN mine WHERE r.status='approved' AND r.access_level<=? AND (? IS NULL OR r.grade=?) AND (? IS NULL OR r.type=?) AND EXISTS(SELECT 1 FROM rights_config WHERE id=1 AND revision=?) AND EXISTS(SELECT 1 FROM record_versions v WHERE v.record_id=r.id AND v.status='published' AND v.access_level>=r.access_level AND v.access_level<=?) AND ((mine.character_id IS NOT NULL AND EXISTS(SELECT 1 FROM json_each(CASE WHEN json_valid(r.related_character_ids) THEN r.related_character_ids ELSE '[]' END) WHERE CAST(value AS INTEGER)=mine.character_id)) OR instr(r.title,mine.legal_name)>0 OR EXISTS(SELECT 1 FROM record_versions v WHERE v.record_id=r.id AND v.status='published' AND v.access_level>=r.access_level AND v.access_level<=? AND (instr(v.body,mine.legal_name)>0 OR instr(v.notes,mine.legal_name)>0 OR instr(v.commentary,mine.legal_name)>0))))`;
  const args = [
    a.user.id,
    identity.role,
    identity.access_level,
    identity.legal_name,
    ...guard.args,
    level,
    b.grade || null,
    b.grade || null,
    b.type || null,
    b.type || null,
    c.revision,
    level,
    level,
  ];
  const [count, rows] = await env.DB.batch([
    env.DB.prepare(
      "SELECT count(*) AS n FROM (" + sql + " SELECT * FROM matches)",
    ).bind(...args),
    env.DB.prepare(
      "SELECT * FROM (" +
        sql +
        " SELECT * FROM matches) ORDER BY grade,type,date DESC,id DESC LIMIT ? OFFSET ?",
    ).bind(...args, size, (page - 1) * size),
  ]);
  return jsonResponse({
    bound: true,
    legal_name: identity.legal_name,
    items: rows.results.map((r) => ({ ...r, detail_url: `/records/${r.id}` })),
    total: count.results[0].n,
    page,
    page_size: size,
  });
}
// Option searches use ordinary reading rights, never management override.
// Their query is posted privately and the projections contain no body or identity credentials.
const selectableRecord = (alias = "r") =>
  `${alias}.status='approved' AND ${alias}.access_level<=? AND EXISTS(SELECT 1 FROM record_versions v WHERE v.record_id=${alias}.id AND v.status='published' AND v.access_level>=${alias}.access_level AND v.access_level<=?)`;
const personSelection = (guard) =>
  `FROM users u JOIN class_roster cr ON cr.exam_no=u.roster_exam_no JOIN roster_character_bindings rb ON rb.exam_no=cr.exam_no JOIN characters ch ON ch.id=rb.character_id WHERE u.id=? AND u.role=? AND u.access_level=? AND u.is_active=1 AND cr.bound_at IS NOT NULL AND cr.revoked_at IS NULL AND ${guard} AND ch.id=? AND EXISTS(SELECT 1 FROM records r WHERE ${selectableRecord()} AND EXISTS(SELECT 1 FROM json_each(CASE WHEN json_valid(r.related_character_ids) THEN r.related_character_ids ELSE '[]' END) WHERE CAST(value AS INTEGER)=ch.id))`;
async function options(request, env, c, a, kind) {
  if (!c.open) return err("线上受理尚未开放", 503, "not_open");
  if (a.credentialType === "plugin") return err("请使用站内安全办理渠道", 403);
  if (kind !== "records" && !a.user) return err("需要本人站内认证", 401);
  const b = await bodyJSON(request),
    query = b.query ?? "",
    page = b.page ?? 1,
    size = b.page_size ?? 20;
  if (
    !safeText(query, 100) ||
    !Number.isSafeInteger(page) ||
    page < 1 ||
    page > 100 ||
    !Number.isSafeInteger(size) ||
    size < 1 ||
    size > 40
  )
    return err("查询条件无效");
  if (!(await rate(env, request, "rights-options-" + kind, 40, 600, 1000)))
    return err("请求过于频繁", 429);
  const g = await sessionGuard(request, a),
    level = getAccessLevel(a.user);
  const configGuard =
    "EXISTS(SELECT 1 FROM rights_config WHERE id=1 AND revision=? AND requested_open=1)";
  const actorGuard = a.user
    ? "EXISTS(SELECT 1 FROM users o WHERE o.id=? AND o.is_active=1 AND o.role=? AND o.access_level=?) AND " +
      g.sql
    : "1=1";
  const actorArgs = a.user
    ? [a.user.id, a.user.role, a.user.access_level, ...g.args]
    : [];
  let sql, args, order;
  if (kind === "records") {
    sql = `SELECT r.id,r.title,r.date,r.grade,r.type,r.access_level FROM records r WHERE ${selectableRecord()} AND ${configGuard} AND ${actorGuard} AND (?='' OR instr(r.title,?)>0)`;
    args = [level, level, c.revision, ...actorArgs, query.trim(), query.trim()];
    order = "date DESC,id DESC";
  } else if (kind === "people") {
    sql = `SELECT ch.id,ch.name FROM users u JOIN class_roster cr ON cr.exam_no=u.roster_exam_no JOIN roster_character_bindings rb ON rb.exam_no=cr.exam_no JOIN characters ch ON ch.id=rb.character_id WHERE u.id=? AND cr.bound_at IS NOT NULL AND cr.revoked_at IS NULL AND ${configGuard} AND ${actorGuard} AND (?='' OR instr(ch.name,?)>0) AND EXISTS(SELECT 1 FROM records r WHERE ${selectableRecord()} AND EXISTS(SELECT 1 FROM json_each(CASE WHEN json_valid(r.related_character_ids) THEN r.related_character_ids ELSE '[]' END) WHERE CAST(value AS INTEGER)=ch.id))`;
    args = [
      a.user.id,
      c.revision,
      ...actorArgs,
      query.trim(),
      query.trim(),
      level,
      level,
    ];
    order = "ch.id";
  } else {
    if (query && !/^QR-[a-f0-9]*$/i.test(query))
      return err("仅可查询本人事项编号");
    sql = `SELECT case_id,type,status,created_at,revision FROM rights_cases WHERE applicant_user_id=? AND (expires_at IS NULL OR expires_at>?) AND ${configGuard} AND ${actorGuard} AND (?='' OR instr(lower(case_id),lower(?))=1)`;
    args = [a.user.id, now(), c.revision, ...actorArgs, query, query];
    order = "created_at DESC,case_id DESC";
  }
  const [count, rows] = await env.DB.batch([
    env.DB.prepare("SELECT count(*) AS n FROM (" + sql + ")").bind(...args),
    env.DB.prepare(sql + " ORDER BY " + order + " LIMIT ? OFFSET ?").bind(
      ...args,
      size,
      (page - 1) * size,
    ),
  ]);
  return jsonResponse({
    items: rows.results,
    total: count.results[0].n,
    page,
    page_size: size,
  });
}
export async function handleRights(request, env, path) {
  try {
    const c = await config(env);
    if (request.method !== "GET" && !requestOriginAllowed(request, env))
      return err("请求来源无效", 403);
    if (path === "/api/rights" && request.method === "GET")
      return jsonResponse(publicConfig(c));
    const optionMatch = path.match(
      /^\/api\/rights\/options\/(records|people|cases)$/,
    );
    if (optionMatch && request.method === "POST") {
      const a = await auth(request, env, optionMatch[1] === "records");
      return a.response || (await options(request, env, c, a, optionMatch[1]));
    }
    if (path.startsWith("/api/rights/admin/"))
      return await adminRoute(request, env, path, c);
    if (path === "/api/rights/guardian/verify" && request.method === "POST") {
      if (!c.open || !c.guardian_enabled)
        return err("监护同意核验入口尚未获准开放", 503);
      if (!(await rate(env, request, "guardian", 60, 3600, 1000)))
        return err("请求过于频繁", 429);
      return (await guardianTicket(env, c, await bodyJSON(request)))
        ? jsonResponse({ valid: true })
        : notFound();
    }
    if (path === "/api/rights/guardian/preview" && request.method === "POST") {
      if (!c.open || !c.guardian_enabled)
        return err("监护同意核验入口尚未获准开放", 503);
      if (!(await rate(env, request, "guardian-preview", 60, 3600, 1000)))
        return err("请求过于频繁", 429);
      return await guardianPreview(env, c, await bodyJSON(request));
    }
    if (path === "/api/rights/guardian/confirm" && request.method === "POST") {
      if (!c.open || !c.guardian_enabled)
        return err("监护同意核验入口尚未获准开放", 503);
      if (!(await rate(env, request, "guardian-confirm", 30, 3600, 600)))
        return err("请求过于频繁", 429);
      return await guardianConfirm(env, c, await bodyJSON(request));
    }
    if (path === "/api/rights/guardian/revoke" && request.method === "POST") {
      if (!(await rate(env, request, "guardian-revoke", 30, 3600, 600)))
        return err("请求过于频繁", 429);
      return await guardianSelfRevoke(env, await bodyJSON(request));
    }
    if (
      (path === "/api/rights/records" && request.method === "GET") ||
      (["/api/rights/records/query", "/api/rights/records/identity"].includes(
        path,
      ) &&
        request.method === "POST")
    ) {
      const a = await auth(request, env);
      return a.response || (await ownRecords(request, env, c, a));
    }
    if (
      ["/api/rights/cases", "/api/rights/reports"].includes(path) &&
      request.method === "POST"
    ) {
      if (!c.open) return err("线上受理尚未开放", 503, "not_open");
      const siteCredential =
        path === "/api/rights/cases" &&
        (request.headers.has("X-Expected-Session") ||
          (request.headers.get("Cookie") || "")
            .split(";")
            .some((part) => part.trim().split("=", 1)[0] === SESSION_COOKIE));
      if (!siteCredential) {
        const a = await auth(request, env, true);
        return (
          a.response ||
          (await submit(
            request,
            env,
            c,
            await bodyJSON(request),
            a,
            path === "/api/rights/reports",
          ))
        );
      }
      const b = await bodyJSON(request);
      const ordinaryOwnerSession =
        [
          "record_access",
          "record_objection",
          "record_correction",
          "privacy",
          "record_deletion",
        ].includes(canonicalType(b.type)) &&
        b.person_id == null &&
        b.reported_user_id == null &&
        b.form_kind !== "review";
      // For ordinary owner intake, a presented website credential is never
      // interpreted as a guest. Other intake flows retain existing behavior.
      const a = await auth(
        request,
        env,
        !(ordinaryOwnerSession && siteCredential),
      );
      if (
        ordinaryOwnerSession &&
        siteCredential &&
        !a.response &&
        a.credentialType !== "interactive" &&
        !request.headers.has("Authorization")
      )
        return err("请通过站内安全办理渠道", 401);
      return (
        a.response ||
        (await submit(
          request,
          env,
          c,
          b,
          a,
          path === "/api/rights/reports",
          ordinaryOwnerSession,
        ))
      );
    }
    if (
      (path === "/api/rights/notifications" && request.method === "GET") ||
      (path === "/api/rights/notifications/read" && request.method === "POST")
    ) {
      const a = await auth(request, env);
      return a.response || (await notifications(request, env, c, a, false));
    }
    if (path === "/api/rights/mine" && request.method === "GET") {
      const a = await auth(request, env);
      if (a.response) return a.response;
      if (a.credentialType === "plugin")
        return err("请使用站内安全办理渠道", 403);
      return await list(env, request, a, c);
    }
    const match = path.match(
      /^\/api\/rights\/cases\/(QR-[a-f0-9]{32})(?:\/(track|supplements|withdraw|attachments\/([a-f0-9]{32})))?$/,
    );
    if (!match) return err("路由不存在", 404);
    if (!(await rate(env, request, "access", 120, 600)))
      return err("请求过于频繁", 429);
    if (request.method !== "GET" && request.method !== "POST")
      return err("方法不允许", 405);
    const b = request.method === "POST" ? await bodyJSON(request) : {};
    const row = await findCase(env, match[1]);
    // Limit website-session withdrawal compatibility to persisted ordinary
    // applicant cases. Other existing authorizations remain unchanged.
    const ordinaryOwnerWithdrawal =
      request.method === "POST" &&
      match[2] === "withdraw" &&
      row &&
      [
        "record_access",
        "record_objection",
        "record_correction",
        "privacy",
        "record_deletion",
      ].includes(row.type) &&
      row.applicant_user_id != null &&
      row.guardian_consent_id == null &&
      !row.supervision &&
      row.person_id == null &&
      row.related_case_id == null &&
      row.form_kind !== "review";
    const ownership = await owner(
      request,
      env,
      row,
      b.receipt_token,
      (request.method === "GET" && !match[2]) || ordinaryOwnerWithdrawal,
    );
    if (!ownership) return notFound();
    if (
      (!match[2] && request.method === "GET") ||
      (match[2] === "track" && request.method === "POST")
    )
      return jsonResponse(await detail(env, row));
    if (match[3] && request.method === "POST")
      return await fileResponse(
        env,
        row,
        match[3],
        b.format === "json" ||
          request.headers.get("Accept") === "application/json"
          ? "json"
          : "binary",
      );
    if (
      ["supplements", "withdraw"].includes(match[2]) &&
      request.method === "POST"
    )
      return await ownerMutation(
        env,
        request,
        row,
        b,
        match[2],
        ownership,
        c,
        ordinaryOwnerWithdrawal,
      );
    return err("路由不存在", 404);
  } catch (error) {
    if (error instanceof InputError)
      return err(
        "请求内容格式不正确或过大",
        error.message === "body limit" ? 413 : 400,
      );
    // Do not send raw SQL errors, submitted contents or keys to shared logs.
    return err("事项暂时无法办理，请稍后重试", 503, "rights_unavailable");
  }
}

// A previously adjudicated rights decision can authorize its exact existing
// execution without requiring a redundant second committee approval. No private
// case contents, applicant identity or lookup credential leave this helper.
export async function verifiedEditorialRightsDecision(
  env,
  auth,
  caseId,
  record,
  operation,
  changes,
) {
  if (
    !CASE_ID.test(caseId || "") ||
    auth.credentialType === "plugin" ||
    !["revise", "delete"].includes(operation)
  )
    return null;
  const c = await config(env);
  const row = await findCase(env, caseId);
  if (
    !row ||
    visibility(c, auth, row) !== "full" ||
    row.status !== "execution" ||
    row.record_id !== record.id ||
    row.policy_sha256 !== env.RIGHTS_POLICY_SHA256 ||
    row.notice_version !== c.notice_version
  )
    return null;
  const payload = await unsealJSON(env, row.case_id + ":case", row.payload);
  const e = payload.execution;
  if (
    !e?.required ||
    e.verified ||
    e.record_id !== record.id ||
    e.record_revision !== Number(record.revision)
  )
    return null;
  if (operation === "delete") {
    if (
      row.type !== "record_deletion" ||
      e.action !== "deletion" ||
      Object.keys(changes).length
    )
      return null;
  } else {
    if (
      row.type !== "record_correction" ||
      e.action !== "correction" ||
      Object.keys(changes).some((k) => !["content", "title"].includes(k)) ||
      changes.content !== e.expected_record_content ||
      (e.expected_record_title == null
        ? changes.title !== undefined && changes.title !== record.title
        : changes.title !== e.expected_record_title)
    )
      return null;
  }
  const event = await env.DB.prepare(
    "SELECT id,actor_id FROM rights_events WHERE case_id=? AND action='decision' AND actor_id IS NOT NULL ORDER BY id DESC LIMIT 1",
  )
    .bind(caseId)
    .first();
  if (!event) return null;
  return {
    decisionActor: event.actor_id,
    reference: "rights-case:" + caseId,
    sql: "EXISTS(SELECT 1 FROM rights_cases rc WHERE rc.case_id=? AND rc.revision=? AND rc.status='execution' AND rc.record_id=? AND rc.policy_sha256=? AND rc.notice_version=? AND (rc.expires_at IS NULL OR rc.expires_at>?)) AND EXISTS(SELECT 1 FROM rights_config cfg WHERE cfg.id=1 AND cfg.revision=? AND EXISTS(SELECT 1 FROM json_each(cfg.allowed_handler_ids) WHERE value=?)) AND EXISTS(SELECT 1 FROM rights_events re WHERE re.id=? AND re.case_id=? AND re.action='decision' AND re.actor_id=?)",
    args: [
      caseId,
      row.revision,
      record.id,
      row.policy_sha256,
      row.notice_version,
      now(),
      c.revision,
      auth.user.id,
      event.id,
      caseId,
      event.actor_id,
    ],
  };
}
