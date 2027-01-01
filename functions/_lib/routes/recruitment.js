import { jsonResponse, errorResponse } from "../utils.js";
import { withAuth } from "../middleware.js";
import { SESSION_COOKIE } from "../auth/session-store.js";
import {
  guardianPolicy,
  guardianGrantGuard,
  guardianAdmin,
  confirmGuardian,
  revokeGuardianConsent,
  validGrantId,
  validGuardianToken,
} from "./recruitment-guardian.js";

import {
  encryptRecruitment,
  hydrateRecruitment,
  workflowSelection,
  workflowFields,
  workflowSummary,
  workflowDetail,
  workflowState,
  workflowRoute,
  workflowEnabled,
  siteUser,
  siteGuard,
  protectReviewNote,
} from "./recruitment-workflow.js";

const ROLE_IDS = ["collector", "writer", "reviewer", "publicity"];
const ROLE_NAMES = ["执书委员", "执笔委员", "审定委员", "宣传委员"];
const ROLE_STATUS = ["recruiting", "paused", "closed", "pending"];
const APP_STATUS = [
  "pending",
  "reviewing",
  "contact",
  "accepted",
  "rejected",
  "withdrawn",
];
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const APP_ID = /^APP-[0-9a-f-]{36}$/i;
const CONTACT_IDS = ["chairperson", "deputy"];
const MAIL_STATES = [
  "not_attempted",
  "sending",
  "queued",
  "unknown",
  "delivered",
  "rejected",
  "cancelled",
];
const encoder = new TextEncoder();
const defaultRoles = [
  {
    description: "整理用户投稿，管理编纂素材。",
    duties: ["整理投稿及编纂素材"],
  },
  {
    description: "编写史事稿件，整理史料并提交审核。",
    duties: ["整理史料、撰写稿件并提交审核"],
  },
  {
    description: "核查稿件，审查事实及内容质量。",
    duties: ["核查稿件事实及内容质量"],
  },
  {
    description: "班史宣传与班级文化交流（宪章所列职务）。",
    duties: ["开展班史宣传及文化交流"],
  },
].map((role, i) => ({
  id: ROLE_IDS[i],
  name: ROLE_NAMES[i],
  ...role,
  requirements: [],
  collaboration:
    "具体职责及任免依现行制度与委员会决定（宪章第二十二至二十五条）。",
  workload: null,
  status: "recruiting",
}));
const defaultContacts = CONTACT_IDS.map((id, i) => ({
  id,
  title: ["主任", "副主任"][i],
  name: "",
  wechat: "",
  public: false,
  consent_confirmed: false,
}));
const defaultNotice =
  "在线招募尚未开放。申请信息仅用于招募及审核；正式处理说明核准后方可提交。";
const now = () => Math.floor(Date.now() / 1000);
const hex = (value) =>
  [...new Uint8Array(value)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
const sha = async (value) =>
  hex(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
async function digest(secret, purpose, value) {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return hex(
    await crypto.subtle.sign(
      "HMAC",
      key,
      encoder.encode(purpose + "\n" + value),
    ),
  );
}
const isObject = (value) =>
  value && typeof value === "object" && !Array.isArray(value);
const exactKeys = (value, keys) =>
  isObject(value) && Object.keys(value).every((x) => keys.includes(x));
const text = (value, max, required = false) => {
  if (
    typeof value !== "string" ||
    [...value].length > max ||
    /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value)
  )
    return null;
  const result = value.trim();
  return required && !result ? null : result;
};
const validEmail = (value) =>
  typeof value === "string" &&
  value.length <= 254 &&
  /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value) &&
  !/[\r\n]/.test(value);
const safeSecret = (env) =>
  typeof env.RECRUITMENT_SECRET === "string" &&
  encoder.encode(env.RECRUITMENT_SECRET).length >= 32;
const error = (message, status, code, extra = {}) =>
  jsonResponse({ error: message, ...(code ? { code } : {}), ...extra }, status);
const protectedRole = (user) =>
  ["Chairperson", "ExecutiveDeputyChair"].includes(user?.role);
const actorGuard =
  "EXISTS (SELECT 1 FROM users WHERE id=? AND is_active=1 AND role IN ('Chairperson','ExecutiveDeputyChair'))";
const validKey = (request) =>
  UUID.test(request.headers.get("Idempotency-Key") || "");
const validId = (value) =>
  typeof value === "string" &&
  value.length === 40 &&
  APP_ID.test(value) &&
  UUID.test(value.slice(4));
const mailStatus = (state) =>
  state === "delivered" ? "sent" : state === "rejected" ? "failed" : "pending";

async function readBody(request) {
  if (
    !(request.headers.get("content-type") || "")
      .toLowerCase()
      .startsWith("application/json")
  )
    return null;
  const limit = 32 * 1024;
  if (
    Number(request.headers.get("content-length") || 0) > limit ||
    !request.body
  )
    return null;
  const reader = request.body.getReader();
  let bytes = 0;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let raw = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limit) {
        await reader.cancel();
        return null;
      }
      raw += decoder.decode(value, { stream: true });
    }
    raw += decoder.decode();
    const body = JSON.parse(raw);
    return isObject(body) ? body : null;
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

function allowedOrigin(request, env) {
  const origin = request.headers.get("Origin");
  return (
    !origin ||
    origin === new URL(request.url).origin ||
    origin === env.CORS_ORIGIN
  );
}

function normalizeRoles(roles, partial = false) {
  if (!Array.isArray(roles)) return null;
  if (partial) {
    if (
      roles.length < 1 ||
      roles.length > ROLE_IDS.length ||
      new Set(roles.map((r) => r?.id)).size !== roles.length ||
      !roles.every(
        (r) =>
          exactKeys(r, ["id", "status"]) &&
          ROLE_IDS.includes(r.id) &&
          ROLE_STATUS.includes(r.status),
      )
    )
      return null;
    return roles.map(({ id, status }) => ({ id, status }));
  }
  if (roles.length !== ROLE_IDS.length) return null;
  const output = [];
  for (const [index, id] of ROLE_IDS.entries()) {
    const role = roles.find((r) => r?.id === id);
    if (!role || !ROLE_STATUS.includes(role.status)) return null;
    if (
      !exactKeys(role, [
        "id",
        "name",
        "description",
        "duties",
        "requirements",
        "collaboration",
        "workload",
        "status",
      ]) ||
      role.name !== ROLE_NAMES[index]
    )
      return null;
    const description = text(role.description, 400, true),
      collaboration = text(role.collaboration, 300);
    const workload = role.workload === null ? null : text(role.workload, 100);
    const list = (v) =>
      Array.isArray(v) &&
      v.length <= 8 &&
      v.every((s) => text(s, 200, true) !== null);
    if (
      description === null ||
      collaboration === null ||
      (role.workload !== null && workload === null) ||
      !list(role.duties) ||
      !list(role.requirements)
    )
      return null;
    output.push({
      id,
      name: ROLE_NAMES[index],
      description,
      duties: role.duties.map((s) => s.trim()),
      requirements: role.requirements.map((s) => s.trim()),
      collaboration,
      workload,
      status: role.status,
    });
  }
  return output;
}
function normalizeContacts(contacts) {
  if (!Array.isArray(contacts) || contacts.length !== CONTACT_IDS.length)
    return null;
  const result = [];
  for (const [index, id] of CONTACT_IDS.entries()) {
    const c = contacts.find((v) => v?.id === id);
    if (
      !exactKeys(c, [
        "id",
        "title",
        "name",
        "wechat",
        "public",
        "consent_confirmed",
      ]) ||
      c.title !== defaultContacts[index].title ||
      typeof c.public !== "boolean" ||
      typeof c.consent_confirmed !== "boolean"
    )
      return null;
    const name = text(c.name, 80),
      wechat = text(c.wechat, 80);
    if (
      name === null ||
      wechat === null ||
      (c.public && (!name || !wechat || !c.consent_confirmed))
    )
      return null;
    result.push({
      id,
      title: c.title,
      name,
      wechat,
      public: c.public,
      consent_confirmed: c.consent_confirmed,
    });
  }
  return result;
}
async function config(db) {
  const row = await db
    .prepare("SELECT * FROM recruitment_config WHERE id=1")
    .first();
  if (!row) throw new Error("recruitment configuration missing");
  const roles =
    row.roles_json === null
      ? defaultRoles
      : normalizeRoles(JSON.parse(row.roles_json));
  const contacts =
    row.contacts_json === null
      ? defaultContacts
      : normalizeContacts(JSON.parse(row.contacts_json));
  if (!roles || !contacts) throw new Error("invalid recruitment configuration");
  return {
    revision: Number(row.revision),
    requested_open: row.requested_open === 1,
    roles,
    contacts,
    recruitment_email: row.recruitment_email,
    privacy_notice: row.privacy_notice || defaultNotice,
    notice_version: row.notice_version,
  };
}
function retentionDays(env) {
  const days = Number(env.RECRUITMENT_RETENTION_DAYS);
  return Number.isSafeInteger(days) && days >= 1 && days <= 3650 ? days : 0;
}
function mailConfigReady(env, cfg) {
  return !!(
    env.RECRUITMENT_ENABLED === "true" &&
    typeof env.RECRUITMENT_MAIL_TOKEN === "string" &&
    env.RECRUITMENT_MAIL_TOKEN.length > 0 &&
    /^[a-f0-9]{32}$/i.test(env.RECRUITMENT_MAIL_ACCOUNT_ID || "") &&
    validEmail(env.RECRUITMENT_MAIL_FROM) &&
    validEmail(cfg.recruitment_email) &&
    cfg.recruitment_email === env.RECRUITMENT_APPROVED_RECIPIENT
  );
}
// Role descriptions and conditions are approved as a unit; currently open/paused
// role statuses remain an explicitly authorized operational configuration.
async function recruitmentPolicyHash(env, cfg) {
  return sha(
    JSON.stringify({
      notice_version: cfg.notice_version,
      privacy_notice_sha256: await sha(cfg.privacy_notice),
      retention_days: retentionDays(env),
      recruitment_email: cfg.recruitment_email,
      mail_account_id: env.RECRUITMENT_MAIL_ACCOUNT_ID || "",
      mail_from: env.RECRUITMENT_MAIL_FROM || "",
      roles: cfg.roles.map(({ status, ...role }) => role),
    }),
  );
}
async function recruitmentPolicyApproved(env, cfg) {
  return !!(
    cfg.notice_version &&
    cfg.privacy_notice !== defaultNotice &&
    env.RECRUITMENT_PRIVACY_NOTICE_VERSION === cfg.notice_version &&
    env.RECRUITMENT_PRIVACY_NOTICE_SHA256 === (await sha(cfg.privacy_notice)) &&
    retentionDays(env) &&
    env.RECRUITMENT_RETENTION_APPROVED === "true" &&
    env.RECRUITMENT_POLICY_SHA256 === (await recruitmentPolicyHash(env, cfg))
  );
}
async function guardianReadiness(env, cfg) {
  if (!safeSecret(env) || !(await recruitmentPolicyApproved(env, cfg)))
    return { ready: false };
  return guardianPolicy(env, await recruitmentPolicyHash(env, cfg));
}
async function readiness(env, cfg) {
  const missing = [];
  if (env.RECRUITMENT_ENABLED !== "true") missing.push("deployment_approval");
  if (!safeSecret(env)) missing.push("security_secret");
  if (!mailConfigReady(env, cfg)) missing.push("verified_mail_configuration");
  if (
    !cfg.notice_version ||
    cfg.privacy_notice === defaultNotice ||
    env.RECRUITMENT_PRIVACY_NOTICE_VERSION !== cfg.notice_version ||
    env.RECRUITMENT_PRIVACY_NOTICE_SHA256 !== (await sha(cfg.privacy_notice))
  )
    missing.push("approved_privacy_notice");
  if (!retentionDays(env) || env.RECRUITMENT_RETENTION_APPROVED !== "true")
    missing.push("approved_retention_policy");
  if (!(await recruitmentPolicyApproved(env, cfg)))
    missing.push("approved_policy_hash");
  if (!cfg.roles.some((role) => role.status === "recruiting"))
    missing.push("recruiting_role");
  return { ready: missing.length === 0, missing };
}
async function exposeConfig(env, cfg, mode) {
  const state = await readiness(env, cfg);
  const approved = await recruitmentPolicyApproved(env, cfg);
  const open = cfg.requested_open && state.ready;
  const consentReady = approved
    ? await guardianReadiness(env, cfg)
    : { ready: false };
  const common = {
    open,
    roles:
      mode === "public" && !approved
        ? defaultRoles.map((role) => ({
            ...role,
            status:
              cfg.roles.find((r) => r.id === role.id)?.status ?? role.status,
          }))
        : cfg.roles,
    workflow_enabled: workflowEnabled(env) && approved,
    privacy_notice:
      mode === "public" && !approved ? defaultNotice : cfg.privacy_notice,
    notice_version: mode === "public" && !approved ? "" : cfg.notice_version,
    withdrawal_supported: true,
    direct_application_min_age: 14,
    guardian_consent_enabled: Boolean(open && consentReady.ready),
  };
  if (mode === "public") {
    const contacts =
      approved &&
      env.RECRUITMENT_CONTACTS_APPROVED === "true" &&
      env.RECRUITMENT_CONTACTS_SHA256 ===
        (await sha(JSON.stringify(cfg.contacts)))
        ? cfg.contacts
            .filter((c) => c.public && c.consent_confirmed)
            .map(({ id, title, name, wechat }) => ({ id, title, name, wechat }))
        : [];
    return { ...common, contacts };
  }
  const base = {
    ...common,
    requested_open: cfg.requested_open,
    revision: cfg.revision,
    readiness: state,
  };
  return mode === "plugin"
    ? base
    : {
        ...base,
        contacts: cfg.contacts,
        recruitment_email: cfg.recruitment_email,
      };
}
async function countLimit(db, secret, bucket, period, limit) {
  const at = now();
  const start = Math.floor(at / period) * period;
  const key = await digest(
    secret,
    "rate-limit",
    bucket + ":" + start + ":" + period,
  );
  // Bound storage even when no administrator visits the management area.
  await db
    .prepare("DELETE FROM recruitment_rate_limits WHERE expires_at<=?")
    .bind(at)
    .run();
  const result = await db
    .prepare(
      "INSERT INTO recruitment_rate_limits (bucket_hash,count,expires_at) VALUES (?,1,?) ON CONFLICT(bucket_hash) DO UPDATE SET count=count+1 WHERE count<?",
    )
    .bind(key, start + period, limit)
    .run();
  return Number(result.meta?.changes || 0) === 1;
}
function validateApplication(body) {
  const keys = [
    "name",
    "role_id",
    "email",
    "wechat",
    "reason",
    "experience",
    "notes",
    "consent",
    "notice_version",
    "age_14_or_over",
    "guardian_grant_id",
    "guardian_consent_token",
    "role_understanding",
    "materials",
  ];
  if (!exactKeys(body, keys))
    return { errors: { application: "申请字段无效" } };
  const errors = {};
  const data = {};
  for (const [key, max, required] of [
    ["name", 80, true],
    ["email", 254, true],
    ["wechat", 80, false],
    ["reason", 2000, true],
    ["experience", 2000, false],
    ["notes", 1000, false],
    ["role_understanding", 2000, false],
    ["materials", 4000, false],
    ["notice_version", 80, true],
  ]) {
    const value = text(body[key] ?? (required ? null : ""), max, required);
    if (value === null)
      errors[key] = required
        ? "请填写有效内容（最多 " + max + " 字）"
        : "内容无效（最多 " + max + " 字）";
    else data[key] = value;
  }
  if (!validEmail(data.email)) errors.email = "请填写有效联系邮箱";
  else data.email = data.email.toLowerCase();
  for (const key of ["name", "wechat"])
    if (/[\r\n]/.test(data[key] || "")) errors[key] = "请使用单行文本";
  if (![...ROLE_IDS, "undecided"].includes(body.role_id))
    errors.role_id = "请选择有效意向岗位";
  else data.role_id = body.role_id;
  if (body.consent !== true) errors.consent = "请确认宪章及申请信息处理说明";
  if (
    body.age_14_or_over === true &&
    body.guardian_grant_id === undefined &&
    body.guardian_consent_token === undefined
  ) {
    data.age_14_or_over = true;
  } else if (
    body.age_14_or_over === false &&
    validGrantId(body.guardian_grant_id) &&
    validGuardianToken(body.guardian_consent_token)
  ) {
    data.age_14_or_over = false;
    data.guardian_grant_id = body.guardian_grant_id;
    data.guardian_consent_token = body.guardian_consent_token;
  } else {
    errors.age_14_or_over =
      "未满14岁须先由经实际核验的监护人完成独立确认；不得直接提交个人信息";
  }
  if (body.role_understanding === undefined) delete data.role_understanding;
  if (body.materials === undefined) delete data.materials;
  return Object.keys(errors).length ? { errors } : { data };
}
async function receipt(env, row, key, status = 200) {
  const complete = await env.DB.prepare(
    "SELECT a.role_id,a.created_at,a.status,w.workflow_status FROM recruitment_applications a LEFT JOIN recruitment_application_workflow w ON w.application_id=a.application_id WHERE a.application_id=?",
  )
    .bind(row.application_id)
    .first();
  const withdrawal_token = await digest(
    env.RECRUITMENT_SECRET,
    "withdrawal",
    row.application_id + "\n" + key,
  );
  const mail = await env.DB.prepare(
    "SELECT state FROM recruitment_mail_outbox WHERE application_id=?",
  )
    .bind(row.application_id)
    .first();
  return jsonResponse(
    {
      application_id: row.application_id,
      status: complete?.status ?? row.status,
      workflow_status:
        complete?.workflow_status ?? complete?.status ?? row.status,
      role_id: complete?.role_id,
      created_at: complete?.created_at
        ? new Date(complete.created_at * 1000).toISOString()
        : undefined,
      mail_status: mailStatus(mail?.state),
      withdrawal_token,
    },
    status,
  );
}

// Only explicit, operator-verified retention policy opens recruitment. Expired
// records are inaccessible even before physical cleanup, which is also exposed
// to the scheduled Worker handler and an authorized maintenance action.
// Revalidate the exact approved retention policy before scheduled maintenance.
// Intake may be paused without preventing approved expiry processing.
export async function runScheduledRecruitmentRetention(env) {
  if (env.RECRUITMENT_RETENTION_APPROVED !== "true" || !safeSecret(env))
    return false;
  const current = await config(env.DB);
  if (!(await recruitmentPolicyApproved(env, current))) return false;
  await purgeExpiredRecruitment(env);
  return true;
}
export async function purgeExpiredRecruitment(env) {
  const at = now(),
    db = env.DB;
  const result = await db.batch([
    db
      .prepare(
        "DELETE FROM recruitment_applications WHERE status IN ('accepted','rejected','withdrawn') AND expires_at<=?",
      )
      .bind(at),
    db
      .prepare(
        "DELETE FROM recruitment_guardian_grants WHERE retirement_at<=? AND NOT EXISTS (SELECT 1 FROM recruitment_applications a WHERE a.guardian_grant_id=recruitment_guardian_grants.grant_id)",
      )
      .bind(at),
    db
      .prepare("DELETE FROM recruitment_rate_limits WHERE expires_at<=?")
      .bind(at),
    db
      .prepare("DELETE FROM recruitment_admin_mutations WHERE created_at<?")
      .bind(at - 86400 * 7),
  ]);
  return Number(result[0]?.meta?.changes || 0);
}
function allowedRole(cfg, role) {
  return role === "undecided"
    ? cfg.roles.some((r) => r.status === "recruiting")
    : cfg.roles.some((r) => r.id === role && r.status === "recruiting");
}
async function submit(request, env, sendMail) {
  if (!safeSecret(env) || env.RECRUITMENT_ENABLED !== "true")
    return error("在线申请尚未开放", 503, "closed");
  const db = env.DB;
  // A presented website credential is checked centrally for this ordinary
  // intake; a failed or expired session is not a guest application.
  const presentedSession =
    request.headers.has("X-Expected-Session") ||
    (request.headers.get("Cookie") || "")
      .split(";")
      .some((part) => part.trim().split("=", 1)[0] === SESSION_COOKIE);
  const owner = await siteUser(request, env, false, presentedSession);
  if (owner.error) return owner.error;
  // Only the existing ordinary applicant intake uses the verified browser
  // credential in its atomic statement. Keep all other legacy guards intact.
  const ownerGuard = owner.verifiedSession
    ? {
        sql: "EXISTS(SELECT 1 FROM auth_sessions s JOIN users u ON u.id=s.user_id WHERE s.id=? AND u.id=? AND u.is_active=1 AND u.deleted_at IS NULL AND s.session_epoch=u.session_epoch AND u.session_epoch=? AND u.role=? AND u.access_level=? AND u.roster_exam_no IS ? AND s.revoked_at IS NULL AND s.expires_at>CAST(strftime('%s','now') AS INTEGER) AND s.idle_expires_at>CAST(strftime('%s','now') AS INTEGER) AND s.assurance=? AND (?=0 OR u.role='user' OR s.assurance='phishing_resistant') AND (s.assurance<>'single' OR NOT EXISTS(SELECT 1 FROM auth_totp WHERE user_id=u.id AND revoked_at IS NULL)))",
        args: [
          owner.verifiedSession.id,
          owner.user.id,
          owner.user.session_epoch,
          owner.user.role,
          owner.user.access_level,
          owner.user.roster_exam_no ?? null,
          owner.verifiedSession.assurance,
          env.AUTH_REQUIRE_STAFF_STRONG_AUTH === "true" ? 1 : 0,
        ],
      }
    : siteGuard(owner);
  if (!validKey(request))
    return error("需要有效的 Idempotency-Key", 428, "idempotency_required");
  const key = request.headers.get("Idempotency-Key").toLowerCase();
  // Rate limiting precedes JSON parsing, and its storage is keyed rather than
  // persisting IP addresses or personal data.
  if (
    !(await countLimit(
      db,
      env.RECRUITMENT_SECRET,
      "global-attempt",
      3600,
      300,
    )) ||
    !(await countLimit(
      db,
      env.RECRUITMENT_SECRET,
      "ip:" + (request.headers.get("CF-Connecting-IP") || "unavailable"),
      3600,
      12,
    ))
  )
    return error("申请操作过于频繁，请稍后再试", 429, "rate_limit");
  const body = await readBody(request);
  // Never accept data of a child who cannot truthfully use this direct channel.
  const { errors, data } = validateApplication(body);
  if (errors)
    return error("请检查申请字段", 400, "validation", { field_errors: errors });
  if ((data.role_understanding || data.materials) && !workflowEnabled(env))
    return error("扩展招募信息处理授权尚未配置", 503, "workflow_closed");
  if (workflowEnabled(env) && !data.role_understanding)
    return error("请填写岗位理解", 400, "validation", {
      field_errors: { role_understanding: "请填写岗位理解" },
    });
  const hash = await digest(
    env.RECRUITMENT_SECRET,
    "application",
    JSON.stringify(data),
  );
  const idem = await digest(env.RECRUITMENT_SECRET, "submission-key", key);
  const existing = await db
    .prepare(
      "SELECT a.application_id,a.status,a.request_hash,w.owner_id FROM recruitment_applications a LEFT JOIN recruitment_application_workflow w ON w.application_id=a.application_id WHERE a.idempotency_hash=? AND (a.status NOT IN ('accepted','rejected','withdrawn') OR a.expires_at>?)",
    )
    .bind(idem, now())
    .first();
  if (existing)
    return existing.request_hash === hash &&
      (existing.owner_id ?? null) === (owner.user?.id ?? null)
      ? receipt(env, existing, key)
      : error("该提交凭据已用于不同申请", 409, "idempotency_conflict");
  const cfg = await config(db);
  if (!(await readiness(env, cfg)).ready || !cfg.requested_open)
    return error("在线申请尚未开放", 503, "closed");
  if (data.notice_version !== cfg.notice_version)
    return error(
      "申请信息处理说明已更新，请重新阅读并确认",
      409,
      "notice_changed",
    );
  if (!allowedRole(cfg, data.role_id))
    return error("所选岗位当前不受理申请，请重新选择", 409, "role_closed");
  let guardianGuard = null;
  if (!data.age_14_or_over) {
    const policy = await guardianReadiness(env, cfg);
    guardianGuard = await guardianGrantGuard(env, cfg, policy, data);
    if (!guardianGuard)
      return error(
        "监护同意凭据无效、过期、已使用或与申请不匹配",
        409,
        "guardian_consent_unavailable",
      );
  }
  if (
    !(await countLimit(db, env.RECRUITMENT_SECRET, "global", 3600, 60)) ||
    !(await countLimit(
      db,
      env.RECRUITMENT_SECRET,
      "email:" + data.email,
      86400,
      3,
    ))
  )
    return error("申请操作过于频繁，请稍后再试", 429, "rate_limit");
  const expired = await db
    .prepare(
      "SELECT 1 AS due FROM recruitment_applications WHERE status IN ('accepted','rejected','withdrawn') AND expires_at<=? LIMIT 1",
    )
    .bind(now())
    .first();
  if (expired) await purgeExpiredRecruitment(env);
  const at = now(),
    id = "APP-" + crypto.randomUUID();
  const withdrawToken = await digest(
    env.RECRUITMENT_SECRET,
    "withdrawal",
    id + "\n" + key,
  );
  const withdrawalHash = await sha(withdrawToken);
  const expiresAt = at + retentionDays(env) * 86400;
  const privateCipher = await encryptRecruitment(env, id + ":application", {
    name: data.name,
    email: data.email,
    wechat: data.wechat,
    reason: data.reason,
    experience: data.experience,
    notes: data.notes,
    role_understanding: data.role_understanding || "",
    materials: data.materials || "",
  });
  const sql =
    "INSERT OR IGNORE INTO recruitment_applications (application_id,idempotency_hash,request_hash,withdrawal_hash,name,role_id,email,wechat,reason,experience,notes,notice_version,notice_hash,age_attested,guardian_grant_id,created_at,updated_at,expires_at) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM recruitment_config WHERE id=1 AND revision=? AND requested_open=1) AND NOT EXISTS (SELECT 1 FROM recruitment_applications WHERE request_hash=? AND created_at>? AND (status NOT IN ('accepted','rejected','withdrawn') OR expires_at>?))" +
    (guardianGuard
      ? " AND EXISTS(SELECT 1 FROM recruitment_guardian_grants WHERE " +
        guardianGuard.sql +
        ")"
      : "") +
    " AND " +
    ownerGuard.sql;
  const [insert] = await db.batch([
    db
      .prepare(sql)
      .bind(
        id,
        idem,
        hash,
        withdrawalHash,
        "",
        data.role_id,
        "",
        "",
        "",
        "",
        "",
        data.notice_version,
        await sha(cfg.privacy_notice),
        data.age_14_or_over ? 1 : 0,
        data.guardian_grant_id ?? null,
        at,
        at,
        expiresAt,
        cfg.revision,
        hash,
        at - 86400,
        at,
        ...(guardianGuard?.args || []),
        ...ownerGuard.args,
      ),
    db
      .prepare(
        "INSERT INTO recruitment_application_workflow(application_id,owner_id,workflow_status,private_cipher,updated_at) SELECT application_id,?,'pending',?,? FROM recruitment_applications WHERE application_id=?",
      )
      .bind(owner.user?.id ?? null, privateCipher, at, id),
    db
      .prepare(
        "INSERT INTO recruitment_mail_outbox(application_id,recipient,updated_at) SELECT application_id,?,? FROM recruitment_applications WHERE application_id=?",
      )
      .bind(cfg.recruitment_email, at, id),
    db
      .prepare(
        "INSERT INTO recruitment_history(application_id,action,status,at) SELECT application_id,'submitted','pending',? FROM recruitment_applications WHERE application_id=?",
      )
      .bind(at, id),
  ]);
  if (Number(insert.meta?.changes || 0) !== 1) {
    const concurrent = await db
      .prepare(
        "SELECT a.application_id,a.status,a.request_hash,w.owner_id FROM recruitment_applications a LEFT JOIN recruitment_application_workflow w ON w.application_id=a.application_id WHERE a.idempotency_hash=? AND (a.status NOT IN ('accepted','rejected','withdrawn') OR a.expires_at>?)",
      )
      .bind(idem, at)
      .first();
    if (
      concurrent?.request_hash === hash &&
      (concurrent.owner_id ?? null) === (owner.user?.id ?? null)
    )
      return receipt(env, concurrent, key);
    return error(
      "申请可能已受理或招募配置已变更，请核对后再试",
      409,
      "duplicate_or_config_changed",
    );
  }
  // Database acceptance is committed before any network call.
  try {
    await sendOutbox(env, id, sendMail);
  } catch {
    /* The committed application and outbox remain available; do not log personal data. */
  }
  return receipt(env, { application_id: id, status: "pending" }, key, 201);
}

async function withdraw(request, env) {
  const body = await readBody(request);
  if (
    !exactKeys(body, ["application_id", "withdrawal_token"]) ||
    !validId(body.application_id) ||
    typeof body.withdrawal_token !== "string" ||
    !/^[a-f0-9]{64}$/.test(body.withdrawal_token)
  )
    return error("申请编号或撤回凭据无效", 400, "invalid_withdrawal");
  const db = env.DB,
    at = now(),
    id = body.application_id,
    token = await sha(body.withdrawal_token);
  if (
    safeSecret(env) &&
    (!(await countLimit(
      db,
      env.RECRUITMENT_SECRET,
      "global-withdraw",
      3600,
      300,
    )) ||
      !(await countLimit(
        db,
        env.RECRUITMENT_SECRET,
        "withdraw:" +
          (request.headers.get("CF-Connecting-IP") || "unavailable"),
        3600,
        20,
      )))
  )
    return error("操作过于频繁", 429, "rate_limit");
  const row = await db
    .prepare(
      "SELECT status,withdrawal_hash FROM recruitment_applications WHERE application_id=? AND withdrawal_hash=? AND (status NOT IN ('accepted','rejected','withdrawn') OR expires_at>?)",
    )
    .bind(id, token, at)
    .first();
  if (!row) return error("申请编号或撤回凭据无效", 404, "no_application");
  if (row.status !== "withdrawn") {
    await db.batch([
      db
        .prepare(
          "UPDATE recruitment_applications SET status='withdrawn',name='',email='',wechat='',reason='',experience='',notes='',review_note='',internal_note='',erased_at=?,updated_at=?,revision=revision+1 WHERE application_id=? AND withdrawal_hash=? AND status<>'withdrawn' AND (status NOT IN ('accepted','rejected','withdrawn') OR expires_at>?)",
        )
        .bind(at, at, id, token, at),
      db
        .prepare(
          "INSERT INTO recruitment_history(application_id,action,status,at) SELECT ?,'withdrawn','withdrawn',? WHERE changes()=1",
        )
        .bind(id, at),
      db
        .prepare(
          "UPDATE recruitment_mail_outbox SET state='cancelled',recipient='',updated_at=? WHERE application_id=? AND state IN ('not_attempted','rejected')",
        )
        .bind(at, id),
    ]);
  }
  return jsonResponse({ application_id: id, status: "withdrawn" });
}

const safeHtml = (v) =>
  String(v)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
function notification(row) {
  const role =
    row.role_id === "undecided"
      ? "暂未确定"
      : ROLE_NAMES[ROLE_IDS.indexOf(row.role_id)];
  const values = [
    ["申请编号", row.application_id],
    ["申请时间", new Date(row.created_at * 1000).toISOString()],
    ["姓名", row.name],
    ["意向岗位", role],
    ["联系邮箱", row.email],
    ["微信号", row.wechat],
    ["申请理由", row.reason],
    ["个人经历与特长", row.experience],
    ["其他说明", row.notes],
  ].filter(([, v]) => v);
  const text =
    "壹拾伍班班史编纂委员会 · 招募申请\n\n" +
    values.map(([k, v]) => k + "：" + v).join("\n\n") +
    "\n\n请在受限招募管理页面处理。请勿转发个人信息；依获准留存规则处置邮件副本。";
  const html =
    '<main style="max-width:640px;margin:auto;color:#282923;background:#f8f6f0;padding:24px"><h1 style="color:#943e34">招募申请</h1><p>壹拾伍班班史编纂委员会</p><hr>' +
    values
      .map(
        ([k, v]) =>
          '<h2 style="font-size:16px">' +
          safeHtml(k) +
          '</h2><p style="white-space:pre-wrap">' +
          safeHtml(v) +
          "</p>",
      )
      .join("") +
    "<hr><p>请在受限招募管理页面处理，不得转发个人信息；依获准留存规则处置邮件副本。</p></main>";
  return { subject: "班史招募申请 " + row.application_id, text, html };
}
// Cloudflare Email Sending REST API returns a per-recipient delivery result.
// A 200 alone is NOT delivery evidence. Network failure is ambiguous; preserve
// the outbox for review rather than automatically sending duplicate messages.
async function sendCloudflare(env, recipient, message) {
  try {
    const response = await fetch(
      "https://api.cloudflare.com/client/v4/accounts/" +
        env.RECRUITMENT_MAIL_ACCOUNT_ID +
        "/email/sending/send",
      {
        method: "POST",
        headers: {
          Authorization: "Bearer " + env.RECRUITMENT_MAIL_TOKEN,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          to: recipient,
          from: env.RECRUITMENT_MAIL_FROM,
          ...message,
        }),
        signal: AbortSignal.timeout(10000),
      },
    );
    const result = await response.json().catch(() => null);
    if (!response.ok || !result?.success)
      return {
        state:
          response.status >= 400 && response.status < 500
            ? "rejected"
            : "unknown",
      };
    const r = result.result;
    const providerId =
      typeof r?.message_id === "string" ? r.message_id.slice(0, 512) : null;
    if (r?.delivered?.includes(recipient))
      return { state: "delivered", providerId };
    if (
      r?.permanent_bounces?.includes(recipient) ||
      r?.suppressed_recipients?.includes(recipient)
    )
      return { state: "rejected", providerId };
    if (r?.queued?.includes(recipient) && providerId)
      return { state: "queued", providerId };
    return { state: "unknown", providerId };
  } catch {
    return { state: "unknown" };
  }
}
async function sendOutbox(env, id, sendMail = sendCloudflare, retry = null) {
  const db = env.DB,
    cfg = await config(db),
    at = now();
  if (
    !mailConfigReady(env, cfg) ||
    !(await recruitmentPolicyApproved(env, cfg))
  )
    return false;
  const token = crypto.randomUUID();
  const actorClause = retry ? " AND " + actorGuard : "";
  const retryGuard = retry
    ? " AND NOT EXISTS (SELECT 1 FROM recruitment_admin_mutations WHERE actor_id=? AND key_hash=?) AND " +
      retry.sessionGuard
    : "";
  const binds = [
    token,
    at,
    id,
    cfg.recruitment_email,
    at,
    ...(retry
      ? [retry.actor, retry.actor, retry.key, ...retry.sessionArgs]
      : []),
  ];
  const commands = [
    db
      .prepare(
        "UPDATE recruitment_mail_outbox SET state='sending',attempt_token=?,attempts=attempts+1,provider_message_id=NULL,updated_at=? WHERE application_id=? AND recipient=? AND state " +
          (retry ? "IN ('rejected','not_attempted')" : "= 'not_attempted'") +
          " AND EXISTS (SELECT 1 FROM recruitment_applications a WHERE a.application_id=recruitment_mail_outbox.application_id AND a.status<>'withdrawn' AND (a.status NOT IN ('accepted','rejected','withdrawn') OR a.expires_at>?))" +
          actorClause +
          retryGuard,
      )
      .bind(...binds),
  ];
  if (retry) {
    commands.push(
      db
        .prepare(
          "INSERT INTO recruitment_admin_mutations(actor_id,key_hash,request_hash,target,created_at) SELECT ?,?,?,?,? WHERE changes()=1",
        )
        .bind(retry.actor, retry.key, retry.hash, retry.target, at),
    );
    commands.push(
      db
        .prepare(
          "INSERT INTO recruitment_history(application_id,actor_id,action,at) SELECT ?,?,'mail_retry',? WHERE changes()=1",
        )
        .bind(id, retry.actor, at),
    );
  }
  const [claim] = await db.batch(commands);
  if (Number(claim.meta?.changes || 0) !== 1) return false;
  const row = await db
    .prepare(
      "SELECT a.*,m.recipient" +
        workflowFields +
        " FROM recruitment_applications a JOIN recruitment_mail_outbox m ON m.application_id=a.application_id" +
        workflowSelection +
        " WHERE a.application_id=? AND a.status<>'withdrawn' AND (a.status NOT IN ('accepted','rejected','withdrawn') OR a.expires_at>?) AND m.attempt_token=? AND m.state='sending'",
    )
    .bind(id, now(), token)
    .first();
  let result = { state: "cancelled" };
  if (row) {
    // Never reuse a previous/unapproved recipient after configuration changes.
    const latest = await config(db);
    if (
      mailConfigReady(env, latest) &&
      (await recruitmentPolicyApproved(env, latest)) &&
      row.recipient === latest.recruitment_email
    ) {
      try {
        result = await sendMail(
          env,
          row.recipient,
          notification(await hydrateRecruitment(env, row)),
        );
      } catch {
        result = { state: "unknown" };
      }
    } else result = { state: "rejected" };
  }
  const state =
    MAIL_STATES.includes(result?.state) &&
    !["sending", "not_attempted"].includes(result.state)
      ? result.state
      : "unknown";
  const finishedAt = now();
  await db.batch([
    db
      .prepare(
        "UPDATE recruitment_mail_outbox SET state=?,provider_message_id=?,updated_at=? WHERE application_id=? AND attempt_token=? AND state='sending'",
      )
      .bind(
        state,
        typeof result?.providerId === "string"
          ? result.providerId.slice(0, 512)
          : null,
        finishedAt,
        id,
        token,
      ),
    db
      .prepare(
        "INSERT INTO recruitment_history(application_id,action,status,at) SELECT ?,'mail_result',?,? WHERE changes()=1",
      )
      .bind(id, state, finishedAt),
  ]);
  return true;
}

const selection =
  "SELECT a.*, m.state AS mail_detail,m.attempts AS mail_attempts" +
  workflowFields +
  " FROM recruitment_applications a JOIN recruitment_mail_outbox m ON m.application_id=a.application_id" +
  workflowSelection;
function summary(row, plugin, env) {
  const common = {
    application_id: row.application_id,
    role_id: row.role_id,
    status: row.status,
    mail_status: mailStatus(row.mail_detail),
    mail_detail: row.mail_detail,
    created_at: new Date(row.created_at * 1000).toISOString(),
    updated_at: new Date(row.updated_at * 1000).toISOString(),
    revision: Number(row.revision),
    workflow_status: workflowState(row),
    expires_at: new Date(row.expires_at * 1000).toISOString(),
  };
  return plugin
    ? common
    : {
        ...common,
        name: row.name,
        email: row.email,
        ...workflowSummary(row, true, env),
      };
}
async function detail(env, id, plugin) {
  const db = env.DB;
  let row = await db
    .prepare(
      selection +
        " WHERE a.application_id=? AND (a.status NOT IN ('accepted','rejected','withdrawn') OR a.expires_at>?)",
    )
    .bind(id, now())
    .first();
  if (!row) return errorResponse("申请不存在或已超过保存期限", 404);
  const originalRow = row;
  if (!plugin) row = await hydrateRecruitment(env, row);
  const common = {
    ...summary(row, plugin, env),
    mail_attempts: Number(row.mail_attempts),
  };
  if (plugin) return jsonResponse(common);
  const history = await db
    .prepare(
      "SELECT action,status,at,actor_id FROM recruitment_history WHERE application_id=? ORDER BY id",
    )
    .bind(id)
    .all();
  return jsonResponse({
    ...common,
    wechat: row.wechat,
    reason: row.reason,
    experience: row.experience,
    notes: row.notes,
    review_note: row.review_note,
    internal_note: row.internal_note,
    ...(await workflowDetail(env, originalRow, true)),
    history: history.results.map((item) => ({
      ...item,
      at: new Date(item.at * 1000).toISOString(),
    })),
  });
}
async function listApplications(env, request, plugin) {
  const db = env.DB;
  const query = new URL(request.url).searchParams;
  const page = Number(query.get("page") || 1),
    size = Number(query.get("page_size") || 20);
  if (
    !Number.isSafeInteger(page) ||
    page < 1 ||
    !Number.isInteger(size) ||
    size < 1 ||
    size > 100 ||
    !Number.isSafeInteger((page - 1) * size)
  )
    return errorResponse("分页参数无效", 400);
  const status = query.get("status"),
    role = query.get("role_id"),
    search = query.get("search"),
    sort = query.get("sort") || "newest";
  if (
    (status && ![...APP_STATUS, "supplement"].includes(status)) ||
    (role && ![...ROLE_IDS, "undecided"].includes(role)) ||
    !["newest", "oldest"].includes(sort) ||
    (search && !/^(?:A|AP|APP-?|(?:APP-)?[a-f0-9-]{1,36})$/i.test(search))
  )
    return errorResponse("筛选参数无效（搜索使用申请编号）", 400);
  const clauses = [
      "(a.status NOT IN ('accepted','rejected','withdrawn') OR a.expires_at>?)",
    ],
    binds = [now()];
  if (status) {
    clauses.push("COALESCE(w.workflow_status,a.status)=?");
    binds.push(status);
  }
  if (role) {
    clauses.push("a.role_id=?");
    binds.push(role);
  }
  if (search) {
    clauses.push("a.application_id LIKE ?");
    binds.push("%" + search + "%");
  }
  const where = " WHERE " + clauses.join(" AND ");
  const direction = sort === "newest" ? "DESC" : "ASC";
  const count = await db
    .prepare(
      "SELECT COUNT(*) AS total FROM recruitment_applications a" +
        workflowSelection +
        where,
    )
    .bind(...binds)
    .first();
  const rows = await db
    .prepare(
      selection +
        where +
        " ORDER BY a.created_at " +
        direction +
        ",a.application_id " +
        direction +
        " LIMIT ? OFFSET ?",
    )
    .bind(...binds, size, (page - 1) * size)
    .all();
  return jsonResponse({
    items: await Promise.all(
      rows.results.map(async (row) =>
        summary(plugin ? row : await hydrateRecruitment(env, row), plugin, env),
      ),
    ),
    total: Number(count?.total || 0),
    page,
    page_size: size,
  });
}
function revision(request) {
  const m = (request.headers.get("If-Match") || "").match(
    /^(?:"([1-9]\d*)"|([1-9]\d*))$/,
  );
  const value = m ? Number(m[1] || m[2]) : 0;
  return Number.isSafeInteger(value) ? value : 0;
}
async function mutation(
  env,
  request,
  user,
  body,
  target,
  withoutRevision = false,
) {
  if (!safeSecret(env))
    return { response: error("招募安全配置未完成", 503, "missing_secret") };
  if (!validKey(request) || (!withoutRevision && !revision(request)))
    return {
      response: error(
        "操作需要有效的 Idempotency-Key 和修订号",
        428,
        "missing_precondition",
      ),
    };
  // Authentication occurs again on every replay. No responses containing
  // personal data are journaled or reused across clients.
  const key = await digest(
    env.RECRUITMENT_SECRET,
    "admin-key",
    request.headers.get("Idempotency-Key").toLowerCase(),
  );
  const hash = await digest(
    env.RECRUITMENT_SECRET,
    "admin-request",
    target + "\n" + revision(request) + "\n" + JSON.stringify(body),
  );
  const saved = await env.DB.prepare(
    "SELECT request_hash FROM recruitment_admin_mutations WHERE actor_id=? AND key_hash=?",
  )
    .bind(user.id, key)
    .first();
  if (saved && saved.request_hash !== hash)
    return {
      response: error("操作凭据已用于其他请求", 409, "idempotency_conflict"),
    };
  const raw = request.headers.get("Authorization")?.slice(7) || "";
  const tokenHash = await sha(raw);
  const plugin = raw.startsWith("hpc_");
  const scope =
    target === "config"
      ? "recruitment:configure"
      : target.startsWith("review:")
        ? "recruitment:review"
        : null;
  const sessionGuard = plugin
    ? "EXISTS(SELECT 1 FROM plugin_credentials p WHERE p.token_hash=? AND p.user_id=? AND p.revoked_at IS NULL AND p.expires_at>CAST(strftime('%s','now') AS INTEGER) AND json_valid(p.scopes) AND EXISTS(SELECT 1 FROM json_each(p.scopes) WHERE value=?))"
    : "NOT EXISTS(SELECT 1 FROM revoked_session_tokens WHERE token_hash=?)";
  const sessionArgs = plugin ? [tokenHash, user.id, scope] : [tokenHash];
  return {
    actor: user.id,
    key,
    hash,
    target,
    replay: !!saved,
    sessionGuard,
    sessionArgs,
  };
}
const mutationGuard = (m) =>
  actorGuard +
  " AND NOT EXISTS (SELECT 1 FROM recruitment_admin_mutations WHERE actor_id=? AND key_hash=?) AND " +
  m.sessionGuard;
function journal(db, m, at) {
  return db
    .prepare(
      "INSERT INTO recruitment_admin_mutations(actor_id,key_hash,request_hash,target,created_at) SELECT ?,?,?,?,? WHERE changes()=1",
    )
    .bind(m.actor, m.key, m.hash, m.target, at);
}
async function review(request, env, user, id, plugin) {
  const body = await readBody(request);
  if (
    !exactKeys(
      body,
      plugin ? ["status"] : ["status", "review_note", "internal_note"],
    ) ||
    !APP_STATUS.includes(body.status) ||
    (plugin && body.status !== "reviewing")
  )
    return errorResponse("审核字段无效", 400);
  const reviewNote =
    body.review_note === undefined ? null : text(body.review_note, 2000);
  const internalNote =
    body.internal_note === undefined ? null : text(body.internal_note, 2000);
  if (
    (body.review_note !== undefined && reviewNote === null) ||
    (body.internal_note !== undefined && internalNote === null)
  )
    return errorResponse("审核意见或备注过长", 400);
  const db = env.DB,
    at = now(),
    m = await mutation(env, request, user, body, "review:" + id);
  if (m.response) return m.response;
  if (m.replay) return detail(env, id, plugin);
  const current = await db
    .prepare(
      "SELECT a.status,a.revision,w.workflow_status FROM recruitment_applications a" +
        workflowSelection +
        " WHERE a.application_id=? AND (a.status NOT IN ('accepted','rejected','withdrawn') OR a.expires_at>?)",
    )
    .bind(id, at)
    .first();
  if (!current) return errorResponse("申请不存在", 404);
  if (
    !plugin &&
    workflowEnabled(env) &&
    ["contact", "accepted", "rejected"].includes(body.status) &&
    body.status !== current.status
  )
    return errorResponse("请使用招募工作流办理交流及正式结果", 409);
  if (plugin && current.status !== "pending")
    return errorResponse("插件仅允许非终局首次受理", 403);
  if (
    current.workflow_status === "supplement" &&
    ["accepted", "rejected"].includes(body.status)
  )
    return errorResponse("待补料申请须先通过站内处理", 409);
  if (current.status === "withdrawn")
    return errorResponse("已撤回申请不能恢复或修改", 409);
  if (current.revision !== revision(request))
    return error("修订号已变更，请重新读取", 409, "revision_conflict", {
      currentRevision: current.revision,
    });
  if (
    ["accepted", "rejected"].includes(current.status) &&
    body.status !== current.status &&
    !["reviewing", "withdrawn"].includes(body.status)
  )
    return errorResponse("正式复审须先转入审核中", 409);
  const erase = body.status === "withdrawn";
  const assign = erase
    ? ",name='',email='',wechat='',reason='',experience='',notes='',review_note='',internal_note='',erased_at=?"
    : ",review_note=COALESCE(?,review_note),internal_note=COALESCE(?,internal_note)";
  const vals = erase
    ? [at]
    : [
        await protectReviewNote(env, id, "review_note", reviewNote),
        await protectReviewNote(env, id, "internal_note", internalNote),
      ];
  const batch = [
    db
      .prepare(
        "UPDATE recruitment_applications SET status=?,updated_at=?,revision=revision+1" +
          assign +
          " WHERE application_id=? AND revision=? AND status<>'withdrawn' AND (status NOT IN ('accepted','rejected','withdrawn') OR expires_at>?) AND " +
          mutationGuard(m),
      )
      .bind(
        body.status,
        at,
        ...vals,
        id,
        revision(request),
        at,
        m.actor,
        m.actor,
        m.key,
        ...m.sessionArgs,
      ),
    journal(db, m, at),
    db
      .prepare(
        "INSERT INTO recruitment_history(application_id,actor_id,action,status,at) SELECT ?,?,'reviewed',?,? WHERE changes()=1",
      )
      .bind(id, m.actor, body.status, at),
  ];
  if (erase)
    batch.push(
      db
        .prepare(
          "UPDATE recruitment_mail_outbox SET state='cancelled',recipient='',updated_at=? WHERE application_id=? AND state IN ('not_attempted','rejected') AND EXISTS (SELECT 1 FROM recruitment_applications WHERE application_id=? AND status='withdrawn')",
        )
        .bind(at, id, id),
    );
  const [changed] = await db.batch(batch);
  if (!Number(changed.meta?.changes || 0))
    return errorResponse("权限、修订号或操作状态已变更，请重新读取", 409);
  return detail(env, id, plugin);
}
async function updateConfig(request, env, user, plugin) {
  const body = await readBody(request),
    db = env.DB,
    at = now();
  const keys = plugin
    ? ["roles"]
    : [
        "open",
        "roles",
        "contacts",
        "recruitment_email",
        "privacy_notice",
        "notice_version",
      ];
  if (!exactKeys(body, keys)) return errorResponse("招募配置字段无效", 400);
  const roles = normalizeRoles(body.roles, plugin);
  if (!roles) return errorResponse("岗位配置无效", 400);
  const current = await config(db);
  let next;
  if (plugin)
    next = {
      ...current,
      roles: current.roles.map((r) => ({
        ...r,
        status:
          roles.find((candidate) => candidate.id === r.id)?.status ?? r.status,
      })),
    };
  else {
    const contacts = normalizeContacts(body.contacts),
      notice = text(body.privacy_notice, 4000),
      version = text(body.notice_version, 80);
    const recipient =
      body.recruitment_email === null || body.recruitment_email === ""
        ? null
        : text(body.recruitment_email, 254, true);
    if (
      !contacts ||
      notice === null ||
      version === null ||
      typeof body.open !== "boolean" ||
      (recipient !== null && !validEmail(recipient)) ||
      (body.recruitment_email !== null &&
        body.recruitment_email !== "" &&
        recipient === null)
    )
      return errorResponse("招募配置无效", 400);
    if (notice !== current.privacy_notice && version === current.notice_version)
      return errorResponse("修改处理说明必须同步更新其版本", 409);
    next = {
      ...current,
      requested_open: body.open,
      roles,
      contacts,
      recruitment_email: recipient,
      privacy_notice: notice,
      notice_version: version,
    };
  }
  if (
    (await recruitmentPolicyApproved(env, current)) &&
    (await recruitmentPolicyHash(env, next)) !== env.RECRUITMENT_POLICY_SHA256
  )
    return errorResponse(
      "新招募制度或岗位条件尚未独立批准；已生效配置保持不变",
      409,
    );
  const m = await mutation(env, request, user, body, "config");
  if (m.response) return m.response;
  if (m.replay)
    return jsonResponse(
      await exposeConfig(env, current, plugin ? "plugin" : "admin"),
    );
  if (current.revision !== revision(request))
    return error("修订号已变更，请重新读取", 409, "revision_conflict", {
      currentRevision: current.revision,
    });
  // Requested open is persisted even if operational readiness remains closed;
  // the actual open value is always recomputed from independent deployment locks.
  const [changed] = await db.batch([
    db
      .prepare(
        "UPDATE recruitment_config SET requested_open=?,roles_json=?,contacts_json=?,recruitment_email=?,privacy_notice=?,notice_version=?,revision=revision+1,updated_at=datetime('now') WHERE id=1 AND revision=? AND " +
          mutationGuard(m),
      )
      .bind(
        next.requested_open ? 1 : 0,
        JSON.stringify(next.roles),
        JSON.stringify(next.contacts),
        next.recruitment_email,
        next.privacy_notice,
        next.notice_version,
        current.revision,
        m.actor,
        m.actor,
        m.key,
        ...m.sessionArgs,
      ),
    journal(db, m, at),
    db
      .prepare(
        "INSERT INTO recruitment_history(actor_id,action,at) SELECT ?,'configuration_updated',? WHERE changes()=1",
      )
      .bind(m.actor, at),
  ]);
  if (!Number(changed.meta?.changes || 0))
    return errorResponse("权限、修订号或操作状态已变更，请重新读取", 409);
  return jsonResponse(
    await exposeConfig(env, await config(db), plugin ? "plugin" : "admin"),
  );
}
async function admin(request, env, path, sendMail) {
  const auth = await withAuth(request, env);
  if (auth.error) return errorResponse(auth.error, auth.status);
  if (!protectedRole(auth.user))
    return errorResponse("仅经授权的委员会主任管理招募", 403);
  const plugin = auth.credentialType === "plugin",
    db = env.DB;
  const base = "/api/recruitment/admin";
  const tail = path.slice(base.length);
  const method = request.method;
  if (tail === "/guardian-grants" || tail.startsWith("/guardian-grants/")) {
    const cfg = await config(db);
    const policy = await guardianReadiness(env, cfg);
    if (
      method === "POST" &&
      !tail.endsWith("/revoke") &&
      (!cfg.requested_open || !(await readiness(env, cfg)).ready)
    )
      return errorResponse("实际招募尚未开放，不得收集监护核验绑定信息", 503);
    return guardianAdmin(
      request,
      env,
      cfg,
      policy,
      auth,
      tail,
      method === "POST" ? await readBody(request) : undefined,
    );
  }
  if (tail === "/config" && method === "GET")
    return jsonResponse(
      await exposeConfig(env, await config(db), plugin ? "plugin" : "admin"),
    );
  if (tail === "/config" && method === "PUT")
    return updateConfig(request, env, auth.user, plugin);
  if (tail === "/applications" && method === "GET")
    return listApplications(env, request, plugin);
  if (tail === "/purge-expired" && method === "POST" && !plugin)
    return jsonResponse({ removed: await purgeExpiredRecruitment(env) });
  const match = tail.match(
    /^\/applications\/([^/]+)(?:\/(review|retry-mail))?$/,
  );
  if (!match || !validId(match[1])) return errorResponse("路由不存在", 404);
  const id = match[1];
  if (!match[2] && method === "GET") return detail(env, id, plugin);
  if (match[2] === "review" && method === "PUT")
    return review(request, env, auth.user, id, plugin);
  if (match[2] === "retry-mail" && method === "POST" && !plugin) {
    const m = await mutation(env, request, auth.user, {}, "mail:" + id, true);
    if (m.response) return m.response;
    if (m.replay) return detail(env, id, false);
    const deliveryConfig = await config(db);
    if (
      !mailConfigReady(env, deliveryConfig) ||
      !(await recruitmentPolicyApproved(env, deliveryConfig))
    )
      return error(
        "邮件通知尚未配置或处理政策尚未批准",
        503,
        "missing_mail_configuration",
      );
    const row = await db
      .prepare(
        selection +
          " WHERE a.application_id=? AND (a.status NOT IN ('accepted','rejected','withdrawn') OR a.expires_at>?)",
      )
      .bind(id, now())
      .first();
    if (!row) return errorResponse("申请不存在", 404);
    if (
      !["rejected", "not_attempted"].includes(row.mail_detail) ||
      row.status === "withdrawn"
    )
      return errorResponse(
        "仅未投递或确认失败且未撤回的通知可重试；待核实投递不得重复发送",
        409,
      );
    if (!(await sendOutbox(env, id, sendMail, m)))
      return errorResponse("通知状态或权限已变更，请重新读取", 409);
    return detail(env, id, false);
  }
  return errorResponse("路由不存在或权限不足", plugin ? 403 : 404);
}

export async function handleRecruitmentRoute(
  request,
  env,
  path,
  sendMail = sendCloudflare,
) {
  // No exception text containing database parameters, personal information or
  // provider credentials may reach the generic API logger or client.
  try {
    if (!allowedOrigin(request, env)) return errorResponse("请求来源无效", 403);
    if (
      /^\/api\/recruitment\/(?:my|track)(?:\/|$)/.test(path) ||
      /^\/api\/recruitment\/admin\/(?:handlers|statistics)$/.test(path) ||
      /^\/api\/recruitment\/admin\/applications\/[^/]+\/workflow$/.test(path)
    )
      return await workflowRoute(request, env, path, countLimit, async () =>
        recruitmentPolicyApproved(env, await config(env.DB)),
      );
    if (path === "/api/recruitment" && request.method === "GET")
      return jsonResponse(
        await exposeConfig(env, await config(env.DB), "public"),
      );
    if (path === "/api/recruitment/applications" && request.method === "POST")
      return await submit(request, env, sendMail);
    if (
      path === "/api/recruitment/guardian/confirm" &&
      request.method === "POST"
    ) {
      const cfg = await config(env.DB),
        state = await readiness(env, cfg);
      if (!cfg.requested_open || !state.ready || !safeSecret(env))
        return errorResponse("监护同意办理渠道尚未开放", 503);
      if (
        !(await countLimit(
          env.DB,
          env.RECRUITMENT_SECRET,
          "guardian-confirm-global",
          3600,
          120,
        )) ||
        !(await countLimit(
          env.DB,
          env.RECRUITMENT_SECRET,
          "guardian-confirm-ip:" +
            (request.headers.get("CF-Connecting-IP") || "unavailable"),
          3600,
          12,
        ))
      )
        return errorResponse("操作过于频繁", 429);
      return await confirmGuardian(
        request,
        env,
        cfg,
        await guardianReadiness(env, cfg),
        await readBody(request),
      );
    }
    // Actual consent withdrawal may not depend on the application-open switch
    // or a changed policy or verifier configuration.
    if (
      path === "/api/recruitment/guardian/revoke" &&
      request.method === "POST"
    ) {
      if (request.headers.get("Authorization")?.startsWith("Bearer hpc_"))
        return errorResponse("监护同意撤回须通过站内私有渠道办理", 403);
      if (
        safeSecret(env) &&
        (!(await countLimit(
          env.DB,
          env.RECRUITMENT_SECRET,
          "guardian-revoke-global",
          3600,
          120,
        )) ||
          !(await countLimit(
            env.DB,
            env.RECRUITMENT_SECRET,
            "guardian-revoke-ip:" +
              (request.headers.get("CF-Connecting-IP") || "unavailable"),
            3600,
            12,
          )))
      )
        return errorResponse("操作过于频繁", 429);
      return await revokeGuardianConsent(env, await readBody(request));
    }
    if (path === "/api/recruitment/withdraw" && request.method === "POST")
      return await withdraw(request, env);
    if (
      path === "/api/recruitment/admin" ||
      path.startsWith("/api/recruitment/admin/")
    )
      return await admin(request, env, path, sendMail);
    return errorResponse("路由不存在", 404);
  } catch {
    return error(
      "招募服务暂不可用，请稍后核对申请状态",
      503,
      "recruitment_unavailable",
    );
  }
}

/** Consume only verified Cloudflare Email Sending events delivered on the
 * dedicated Worker Queue. No browser route, API token claim or user-provided
 * event is accepted. Exact provider ID correlation is deliberately fail-closed
 * until confirmed with the operator's real sending domain/event subscription. */
export async function reconcileRecruitmentMailEvent(env, queueName, event) {
  const source = event?.source,
    payload = event?.payload,
    metadata = event?.metadata;
  const expectedQueue = env.RECRUITMENT_MAIL_EVENTS_QUEUE;
  if (
    !expectedQueue ||
    queueName !== expectedQueue ||
    !env.RECRUITMENT_MAIL_EVENT_SUBSCRIPTION_ID ||
    !env.RECRUITMENT_MAIL_EVENT_ZONE_ID ||
    !env.RECRUITMENT_MAIL_EVENT_DOMAIN ||
    !env.RECRUITMENT_MAIL_ACCOUNT_ID ||
    !env.RECRUITMENT_APPROVED_RECIPIENT ||
    !env.RECRUITMENT_MAIL_FROM ||
    source?.type !== "email.sending" ||
    source.zoneId !== env.RECRUITMENT_MAIL_EVENT_ZONE_ID ||
    source.domain !== env.RECRUITMENT_MAIL_EVENT_DOMAIN ||
    metadata?.accountId !== env.RECRUITMENT_MAIL_ACCOUNT_ID ||
    metadata.eventSubscriptionId !==
      env.RECRUITMENT_MAIL_EVENT_SUBSCRIPTION_ID ||
    metadata.eventSchemaVersion !== 1 ||
    payload?.terminal !== true ||
    payload.recipient !== env.RECRUITMENT_APPROVED_RECIPIENT ||
    payload.sender !== env.RECRUITMENT_MAIL_FROM ||
    typeof payload.messageId !== "string" ||
    !payload.messageId ||
    payload.messageId.length > 512
  )
    return "ignored";
  const statuses = {
    "cf.email.sending.message.delivered": ["delivered", "delivered"],
    "cf.email.sending.message.failed": ["failed", "rejected"],
    "cf.email.sending.message.bounced": ["bounced", "rejected"],
    "cf.email.sending.message.rejected": ["rejected", "rejected"],
  };
  const mapping = Object.hasOwn(statuses, event.type)
    ? statuses[event.type]
    : null;
  if (!mapping || payload.delivery?.status !== mapping[0]) return "ignored";
  const prefix = "班史招募申请 ";
  const id =
    typeof payload.subject === "string" && payload.subject.startsWith(prefix)
      ? payload.subject.slice(prefix.length)
      : null;
  if (!validId(id)) return "ignored";
  const db = env.DB,
    at = now();
  const row = await db
    .prepare(
      "SELECT m.state,m.provider_message_id,m.recipient FROM recruitment_mail_outbox m JOIN recruitment_applications a ON a.application_id=m.application_id WHERE m.application_id=? AND (a.status NOT IN ('accepted','rejected','withdrawn') OR a.expires_at>?)",
    )
    .bind(id, at)
    .first();
  if (!row || row.recipient !== payload.recipient) return "ignored";
  // Event delivery can win the race against committing the API response.
  // Retry via the trusted queue rather than guessing a missing provider ID.
  if (row.state === "sending" && row.provider_message_id === null)
    return "retry";
  if (
    !["queued", "unknown"].includes(row.state) ||
    row.provider_message_id !== payload.messageId
  )
    return "ignored";
  const state = mapping[1];
  const [change] = await db.batch([
    db
      .prepare(
        "UPDATE recruitment_mail_outbox SET state=?,updated_at=? WHERE application_id=? AND provider_message_id=? AND recipient=? AND state IN ('queued','unknown')",
      )
      .bind(state, at, id, payload.messageId, payload.recipient),
    db
      .prepare(
        "INSERT INTO recruitment_history(application_id,action,status,at) SELECT ?,'mail_event',?,? WHERE changes()=1",
      )
      .bind(id, state, at),
  ]);
  return Number(change.meta?.changes || 0) === 1 ? "reconciled" : "ignored";
}
