import { jsonResponse, errorResponse } from "../utils.js";

const encoder = new TextEncoder();
const now = () => Math.floor(Date.now() / 1000);
const uuid =
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const token = /^[a-f0-9]{64}$/;
const reference = /^[A-Za-z][A-Za-z0-9._-]{7,99}$/;
const methods = ["in_person_verified", "verified_official_channel"];
const verifierRole = "role IN ('Chairperson','ExecutiveDeputyChair')";
const hex = (bytes) =>
  [...new Uint8Array(bytes)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
const sha = async (value) =>
  hex(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
async function keyed(env, purpose, value) {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(env.RECRUITMENT_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return hex(
    await crypto.subtle.sign(
      "HMAC",
      key,
      encoder.encode("recruitment-guardian:" + purpose + "\n" + value),
    ),
  );
}
const object = (x) => x && typeof x === "object" && !Array.isArray(x);
const exact = (v, keys) =>
  object(v) &&
  Object.keys(v).length === keys.length &&
  Object.keys(v).every((k) => keys.includes(k));
const idempotency = (request) =>
  uuid.test(request.headers.get("Idempotency-Key") || "")
    ? request.headers.get("Idempotency-Key").toLowerCase()
    : null;
const revision = (request) => {
  const m = (request.headers.get("If-Match") || "").match(
    /^(?:"([1-9]\d*)"|([1-9]\d*))$/,
  );
  return m ? Number(m[1] || m[2]) : 0;
};
export const validGrantId = (id) =>
  typeof id === "string" && id.startsWith("RG-") && uuid.test(id.slice(3));
export const validGuardianToken = (value) =>
  typeof value === "string" && token.test(value);
const applicantIdentity = (env, name, email) =>
  keyed(
    env,
    "applicant",
    JSON.stringify([name.trim(), email.trim().toLowerCase()]),
  );
const cleanIdentity = (name, email) =>
  typeof name === "string" &&
  name.trim().length > 0 &&
  [...name].length <= 80 &&
  !/[\u0000-\u001f\u007f]/.test(name) &&
  typeof email === "string" &&
  email.length <= 254 &&
  /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email);

export async function guardianPolicy(env, recruitmentPolicyHash) {
  let ids;
  try {
    ids = JSON.parse(env.RECRUITMENT_GUARDIAN_VERIFIER_IDS || "[]");
  } catch {
    return { ready: false };
  }
  if (
    !Array.isArray(ids) ||
    ids.length < 2 ||
    ids.length > 30 ||
    new Set(ids).size !== ids.length ||
    !ids.every((id) => Number.isSafeInteger(id) && id > 0)
  )
    return { ready: false };
  ids.sort((a, b) => a - b);
  const expires = Number(env.RECRUITMENT_GUARDIAN_GRANT_TTL);
  if (
    !Number.isSafeInteger(expires) ||
    expires < 600 ||
    expires > 7 * 86400 ||
    !reference.test(env.RECRUITMENT_GUARDIAN_POLICY_REFERENCE || "")
  )
    return { ready: false };
  const policy_hash = await sha(
    JSON.stringify({
      purpose: "recruitment",
      recruitment_policy_hash: recruitmentPolicyHash,
      verifier_ids: ids,
      verification_policy_reference: env.RECRUITMENT_GUARDIAN_POLICY_REFERENCE,
      confirmation_channel_expires_seconds: expires,
    }),
  );
  if (
    env.RECRUITMENT_GUARDIAN_ENABLED !== "true" ||
    env.RECRUITMENT_GUARDIAN_VERIFICATION_APPROVED !== "true" ||
    env.RECRUITMENT_POLICY_SHA256 !== recruitmentPolicyHash ||
    env.RECRUITMENT_GUARDIAN_POLICY_SHA256 !== policy_hash
  )
    return { ready: false };
  const active = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM users WHERE is_active=1 AND " +
      verifierRole +
      " AND id IN (SELECT value FROM json_each(?))",
  )
    .bind(JSON.stringify(ids))
    .first();
  return {
    ready: Number(active?.n) === ids.length,
    ids,
    policy_hash,
    expires,
    recruitmentPolicyHash,
  };
}
function grantStatus(row) {
  return row.consumed_at !== null
    ? "consumed"
    : row.revoked_at !== null
      ? "revoked"
      : row.expires_at <= now()
        ? "expired"
        : row.confirmed_at !== null
          ? "confirmed"
          : row.approved_at !== null
            ? "approved"
            : "pending";
}
function publicGrant(row) {
  return {
    grant_id: row.grant_id,
    status: grantStatus(row),
    verification_reference: row.verification_reference,
    verification_method: row.verification_method,
    issued_by: row.issued_by,
    approved_by: row.approved_by,
    created_at: new Date(row.created_at * 1000).toISOString(),
    expires_at: new Date(row.expires_at * 1000).toISOString(),
    revision: row.revision,
  };
}
async function findGrant(db, id) {
  return db
    .prepare(
      "SELECT * FROM recruitment_guardian_grants WHERE grant_id=? AND (retirement_at>? OR EXISTS(SELECT 1 FROM recruitment_applications a WHERE a.guardian_grant_id=recruitment_guardian_grants.grant_id AND a.status NOT IN ('accepted','rejected','withdrawn')))",
    )
    .bind(id, now())
    .first();
}
const activePair =
  "EXISTS(SELECT 1 FROM users issuer WHERE issuer.id=recruitment_guardian_grants.issued_by AND issuer.is_active=1 AND issuer." +
  verifierRole +
  ") AND EXISTS(SELECT 1 FROM users confirmer WHERE confirmer.id=recruitment_guardian_grants.approved_by AND confirmer.is_active=1 AND confirmer." +
  verifierRole +
  ")";
function currentGrantSQL(policy, cfg) {
  return {
    sql: "guardian_policy_hash=? AND recruitment_policy_hash=? AND notice_version=? AND notice_hash=? AND expires_at>CAST(strftime('%s','now') AS INTEGER) AND revoked_at IS NULL AND consumed_at IS NULL AND issued_by IN (SELECT value FROM json_each(?))",
    args: [
      policy.policy_hash,
      policy.recruitmentPolicyHash,
      cfg.notice_version,
      cfg.notice_hash,
      JSON.stringify(policy.ids),
    ],
  };
}
function confirmedGrantSQL(policy, cfg) {
  const current = currentGrantSQL(policy, cfg);
  return {
    sql:
      current.sql +
      " AND approved_by IN (SELECT value FROM json_each(?)) AND approved_by<>issued_by AND " +
      activePair,
    args: [...current.args, JSON.stringify(policy.ids)],
  };
}
async function sessionGuard(request, user, cfg, requireOpen = true) {
  const raw = request.headers.get("Authorization") || "";
  if (!raw.startsWith("Bearer ") || raw.startsWith("Bearer hpc_")) return null;
  return {
    sql:
      "EXISTS(SELECT 1 FROM users WHERE id=? AND is_active=1 AND " +
      verifierRole +
      ") AND NOT EXISTS(SELECT 1 FROM revoked_session_tokens WHERE token_hash=?) AND EXISTS(SELECT 1 FROM recruitment_config WHERE id=1 AND revision=?" +
      (requireOpen ? " AND requested_open=1" : "") +
      ")",
    args: [user.id, await sha(raw.slice(7)), cfg.revision],
  };
}
function event(db, id, action, actor, at) {
  return db
    .prepare(
      "INSERT INTO recruitment_guardian_events(grant_id,action,actor_id,at) SELECT ?,?,?,? WHERE changes()=1",
    )
    .bind(id, action, actor, at);
}
function denied() {
  return errorResponse("监护同意凭据无效、失效或未完成独立核验", 409);
}
function closed() {
  return errorResponse("尚无正式批准的监护同意办理渠道", 503);
}
async function boundConfig(cfg) {
  return { ...cfg, notice_hash: await sha(cfg.privacy_notice) };
}
export async function guardianGrantGuard(env, cfg, policy, application) {
  if (
    !policy.ready ||
    !validGrantId(application.guardian_grant_id) ||
    !validGuardianToken(application.guardian_consent_token)
  )
    return null;
  const current = confirmedGrantSQL(policy, await boundConfig(cfg));
  const sql =
    "grant_id=? AND consent_hash=? AND identity_binding_hash=? AND confirmed_at IS NOT NULL AND " +
    current.sql;
  const args = [
    application.guardian_grant_id,
    await sha(application.guardian_consent_token),
    await applicantIdentity(env, application.name, application.email),
    ...current.args,
  ];
  const row = await env.DB.prepare(
    "SELECT grant_id FROM recruitment_guardian_grants WHERE " + sql,
  )
    .bind(...args)
    .first();
  return row ? { sql, args } : null;
}
export async function confirmGuardian(request, env, cfg, policy, body) {
  if (!policy.ready) return closed();
  if (request.headers.get("Authorization")?.startsWith("Bearer hpc_"))
    return errorResponse("请通过站内私有监护同意渠道办理", 403);
  if (
    !exact(body, [
      "grant_id",
      "guardian_confirmation_token",
      "notice_version",
      "consent",
    ]) ||
    !validGrantId(body.grant_id) ||
    !validGuardianToken(body.guardian_confirmation_token) ||
    body.consent !== true ||
    body.notice_version !== cfg.notice_version
  )
    return denied();
  const db = env.DB,
    current = confirmedGrantSQL(policy, await boundConfig(cfg)),
    at = now();
  const proofHash = await sha(body.guardian_confirmation_token);
  const row = await db
    .prepare(
      "SELECT * FROM recruitment_guardian_grants WHERE grant_id=? AND confirmation_hash=? AND " +
        current.sql,
    )
    .bind(body.grant_id, proofHash, ...current.args)
    .first();
  if (!row) return denied();
  const grantToken = await keyed(
    env,
    "submission",
    row.grant_id + "\n" + body.guardian_confirmation_token,
  );
  const grantTokenHash = await sha(grantToken);
  if (row.confirmed_at !== null) {
    if (row.consent_hash !== grantTokenHash) return denied();
    return jsonResponse({
      grant_id: row.grant_id,
      guardian_consent_token: grantToken,
      expires_at: new Date(row.expires_at * 1000).toISOString(),
    });
  }
  const [change] = await db.batch([
    db
      .prepare(
        "UPDATE recruitment_guardian_grants SET confirmed_at=?,consent_hash=?,revision=revision+1 WHERE grant_id=? AND confirmation_hash=? AND confirmed_at IS NULL AND " +
          current.sql +
          " AND EXISTS(SELECT 1 FROM recruitment_config WHERE id=1 AND revision=? AND requested_open=1)",
      )
      .bind(
        at,
        grantTokenHash,
        row.grant_id,
        proofHash,
        ...current.args,
        cfg.revision,
      ),
    event(db, row.grant_id, "confirmed", null, at),
  ]);
  if (Number(change.meta?.changes || 0) !== 1) {
    const replay = await db
      .prepare(
        "SELECT grant_id,expires_at FROM recruitment_guardian_grants WHERE grant_id=? AND confirmation_hash=? AND consent_hash=? AND confirmed_at IS NOT NULL AND " +
          current.sql,
      )
      .bind(row.grant_id, proofHash, grantTokenHash, ...current.args)
      .first();
    if (!replay) return denied();
  }
  return jsonResponse({
    grant_id: row.grant_id,
    guardian_consent_token: grantToken,
    expires_at: new Date(row.expires_at * 1000).toISOString(),
  });
}
export async function guardianAdmin(
  request,
  env,
  cfg,
  policy,
  auth,
  tail,
  body,
) {
  if (auth.credentialType === "plugin")
    return errorResponse("监护人核验必须经站内真实审核", 403);
  const revocation = tail.endsWith("/revoke") && request.method === "POST";
  if (!policy.ready && !(revocation && policy.ids?.includes(auth.user.id)))
    return closed();
  if (!policy.ids?.includes(auth.user.id))
    return errorResponse("未获准办理监护人独立核验", 403);
  const db = env.DB,
    at = now(),
    method = request.method,
    current = await boundConfig(cfg);
  const guard = await sessionGuard(
    request,
    auth.user,
    cfg,
    method === "POST" && !revocation,
  );
  if (!guard) return errorResponse("需要站内已核验授权人员会话", 403);
  if (tail === "/guardian-grants" && method === "GET") {
    const all = await db
      .prepare(
        "SELECT * FROM recruitment_guardian_grants WHERE (retirement_at>? OR EXISTS(SELECT 1 FROM recruitment_applications a WHERE a.guardian_grant_id=recruitment_guardian_grants.grant_id AND a.status NOT IN ('accepted','rejected','withdrawn'))) ORDER BY created_at DESC,grant_id LIMIT 100",
      )
      .bind(at)
      .all();
    const total = await db
      .prepare(
        "SELECT COUNT(*) AS n FROM recruitment_guardian_grants WHERE (retirement_at>? OR EXISTS(SELECT 1 FROM recruitment_applications a WHERE a.guardian_grant_id=recruitment_guardian_grants.grant_id AND a.status NOT IN ('accepted','rejected','withdrawn')))",
      )
      .bind(at)
      .first();
    return jsonResponse({
      items: all.results.map(publicGrant),
      total: Number(total?.n || 0),
    });
  }
  const key = idempotency(request);
  if (!key) return errorResponse("需要有效 UUID Idempotency-Key", 428);
  if (tail === "/guardian-grants" && method === "POST") {
    if (
      !exact(body, [
        "name",
        "email",
        "verification_reference",
        "verification_method",
        "identity_verified",
        "relationship_verified",
        "private_channel_verified",
        "precheck_consent_verified",
        "notice_version",
      ]) ||
      !cleanIdentity(body.name, body.email) ||
      !reference.test(body.verification_reference) ||
      !methods.includes(body.verification_method) ||
      body.identity_verified !== true ||
      body.relationship_verified !== true ||
      body.private_channel_verified !== true ||
      body.precheck_consent_verified !== true ||
      body.notice_version !== cfg.notice_version
    )
      return errorResponse(
        "请先实际核验监护人身份、监护关系、私有确认渠道并登记不含个人信息的证据索引",
        400,
      );
    const binding = await applicantIdentity(env, body.name, body.email);
    const keyHash = await keyed(env, "issue-key", auth.user.id + ":" + key);
    const reqHash = await keyed(
      env,
      "issue-request",
      JSON.stringify({
        binding,
        ref: body.verification_reference,
        method: body.verification_method,
        notice: body.notice_version,
        policy: policy.policy_hash,
      }),
    );
    const existing = await db
      .prepare(
        "SELECT * FROM recruitment_guardian_grants WHERE issue_key_hash=? AND (retirement_at>? OR EXISTS(SELECT 1 FROM recruitment_applications a WHERE a.guardian_grant_id=recruitment_guardian_grants.grant_id AND a.status NOT IN ('accepted','rejected','withdrawn')))",
      )
      .bind(keyHash, at)
      .first();
    if (existing)
      return existing.issue_request_hash === reqHash
        ? jsonResponse(publicGrant(existing))
        : errorResponse("幂等标识已用于其他核验", 409);
    const id = "RG-" + crypto.randomUUID(),
      expires = at + policy.expires;
    const [change] = await db.batch([
      db
        .prepare(
          "INSERT OR IGNORE INTO recruitment_guardian_grants(grant_id,identity_binding_hash,verification_reference,verification_method,issue_key_hash,issue_request_hash,issued_by,notice_version,notice_hash,recruitment_policy_hash,guardian_policy_hash,created_at,expires_at,retirement_at) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE " +
            guard.sql,
        )
        .bind(
          id,
          binding,
          body.verification_reference,
          body.verification_method,
          keyHash,
          reqHash,
          auth.user.id,
          cfg.notice_version,
          current.notice_hash,
          policy.recruitmentPolicyHash,
          policy.policy_hash,
          at,
          expires,
          expires,
          ...guard.args,
        ),
      event(db, id, "issued", auth.user.id, at),
    ]);
    if (Number(change.meta?.changes || 0) !== 1) {
      const replay = await db
        .prepare(
          "SELECT * FROM recruitment_guardian_grants WHERE issue_key_hash=? AND issue_request_hash=? AND (retirement_at>? OR EXISTS(SELECT 1 FROM recruitment_applications a WHERE a.guardian_grant_id=recruitment_guardian_grants.grant_id AND a.status NOT IN ('accepted','rejected','withdrawn')))",
        )
        .bind(keyHash, reqHash, at)
        .first();
      return replay ? jsonResponse(publicGrant(replay)) : denied();
    }
    return jsonResponse(publicGrant(await findGrant(db, id)), 201);
  }
  const match = tail.match(/^\/guardian-grants\/([^/]+)\/(approve|revoke)$/);
  if (!match || !validGrantId(match[1]) || method !== "POST")
    return errorResponse("路由不存在", 404);
  const row = await findGrant(db, match[1]);
  if (!row) return errorResponse("核验事项不存在", 404);
  // A revoked or consumed grant is recorded but cannot issue another token.
  if (match[2] === "revoke") {
    if (!exact(body, [])) return errorResponse("撤销字段无效", 400);
    if (row.revoked_at !== null) return jsonResponse(publicGrant(row));
    if (row.consumed_at !== null || row.revision !== revision(request))
      return denied();
    const [change] = await db.batch([
      db
        .prepare(
          "UPDATE recruitment_guardian_grants SET revoked_at=?,revoked_by=?,revision=revision+1 WHERE grant_id=? AND revision=? AND consumed_at IS NULL AND revoked_at IS NULL AND " +
            guard.sql,
        )
        .bind(at, auth.user.id, row.grant_id, row.revision, ...guard.args),
      event(db, row.grant_id, "revoked", auth.user.id, at),
    ]);
    return Number(change.meta?.changes || 0) === 1
      ? jsonResponse(publicGrant(await findGrant(db, row.grant_id)))
      : denied();
  }
  if (
    !exact(body, ["verification_reference", "independent_verified"]) ||
    body.verification_reference !== row.verification_reference ||
    body.independent_verified !== true ||
    row.issued_by === auth.user.id ||
    !policy.ids.includes(row.issued_by)
  )
    return errorResponse("需由不同获准核验人查核同一真实监护证据", 403);
  const approvalKey = await keyed(env, "approve-key", auth.user.id + ":" + key);
  const confirmationToken = await keyed(
    env,
    "guardian-confirmation",
    row.grant_id + "\n" + approvalKey,
  );
  const confirmationHash = await sha(confirmationToken);
  if (row.approved_at !== null) {
    if (
      row.approved_by !== auth.user.id ||
      row.approval_key_hash !== approvalKey ||
      row.confirmed_at !== null ||
      row.revoked_at !== null ||
      row.consumed_at !== null ||
      row.expires_at <= at ||
      row.guardian_policy_hash !== policy.policy_hash ||
      row.recruitment_policy_hash !== policy.recruitmentPolicyHash ||
      row.notice_hash !== current.notice_hash ||
      row.confirmation_hash !== confirmationHash
    )
      return denied();
    return jsonResponse({
      ...publicGrant(row),
      guardian_confirmation_token: confirmationToken,
    });
  }
  if (row.revision !== revision(request)) return denied();
  const pending = currentGrantSQL(policy, current);
  const issuerActive =
    "EXISTS(SELECT 1 FROM users issuer WHERE issuer.id=recruitment_guardian_grants.issued_by AND issuer.is_active=1 AND issuer." +
    verifierRole +
    ")";
  const [change] = await db.batch([
    db
      .prepare(
        "UPDATE recruitment_guardian_grants SET approved_by=?,approved_at=?,approval_key_hash=?,confirmation_hash=?,revision=revision+1 WHERE grant_id=? AND revision=? AND approved_at IS NULL AND issued_by<>? AND " +
          pending.sql +
          " AND " +
          issuerActive +
          " AND " +
          guard.sql,
      )
      .bind(
        auth.user.id,
        at,
        approvalKey,
        confirmationHash,
        row.grant_id,
        row.revision,
        auth.user.id,
        ...pending.args,
        ...guard.args,
      ),
    event(db, row.grant_id, "approved", auth.user.id, at),
  ]);
  if (Number(change.meta?.changes || 0) !== 1) return denied();
  return jsonResponse({
    ...publicGrant(await findGrant(db, row.grant_id)),
    guardian_confirmation_token: confirmationToken,
  });
}

/** Consent withdrawal is independent of intake opening and current policy:
 * a verified guardian possessing the original private confirmation capability
 * may stop future use and withdraw an already accepted application. */
export async function revokeGuardianConsent(env, body) {
  if (
    !exact(body, ["grant_id", "guardian_confirmation_token"]) ||
    !validGrantId(body.grant_id) ||
    !validGuardianToken(body.guardian_confirmation_token)
  )
    return denied();
  const db = env.DB,
    at = now(),
    proofHash = await sha(body.guardian_confirmation_token);
  const row = await db
    .prepare(
      "SELECT grant_id FROM recruitment_guardian_grants WHERE grant_id=? AND confirmation_hash=? AND (retirement_at>? OR EXISTS(SELECT 1 FROM recruitment_applications a WHERE a.guardian_grant_id=recruitment_guardian_grants.grant_id AND a.status NOT IN ('accepted','rejected','withdrawn')))",
    )
    .bind(body.grant_id, proofHash, at)
    .first();
  if (!row) return denied();
  const guard =
    "EXISTS(SELECT 1 FROM recruitment_guardian_grants g WHERE g.grant_id=recruitment_applications.guardian_grant_id AND g.confirmation_hash=? AND g.revoked_at IS NOT NULL)";
  await db.batch([
    db
      .prepare(
        "UPDATE recruitment_guardian_grants SET revoked_at=?,revision=revision+1 WHERE grant_id=? AND confirmation_hash=? AND revoked_at IS NULL AND (retirement_at>? OR EXISTS(SELECT 1 FROM recruitment_applications a WHERE a.guardian_grant_id=recruitment_guardian_grants.grant_id AND a.status NOT IN ('accepted','rejected','withdrawn')))",
      )
      .bind(at, row.grant_id, proofHash, at),
    event(db, row.grant_id, "revoked", null, at),
    db
      .prepare(
        "UPDATE recruitment_applications SET status='withdrawn',name='',email='',wechat='',reason='',experience='',notes='',review_note='',internal_note='',erased_at=?,updated_at=?,revision=revision+1 WHERE guardian_grant_id=? AND status<>'withdrawn' AND " +
          guard,
      )
      .bind(at, at, row.grant_id, proofHash),
    db
      .prepare(
        "INSERT INTO recruitment_history(application_id,action,status,at) SELECT application_id,'guardian_consent_withdrawn','withdrawn',? FROM recruitment_applications WHERE guardian_grant_id=? AND changes()=1",
      )
      .bind(at, row.grant_id),
    db
      .prepare(
        "UPDATE recruitment_mail_outbox SET state='cancelled',recipient='',updated_at=? WHERE state IN ('not_attempted','rejected') AND EXISTS(SELECT 1 FROM recruitment_applications a WHERE a.application_id=recruitment_mail_outbox.application_id AND a.guardian_grant_id=? AND a.status='withdrawn')",
      )
      .bind(at, row.grant_id),
  ]);
  const result = await db
    .prepare(
      "SELECT a.status,m.state FROM recruitment_applications a JOIN recruitment_mail_outbox m ON m.application_id=a.application_id WHERE a.guardian_grant_id=?",
    )
    .bind(row.grant_id)
    .first();
  return jsonResponse({
    grant_id: row.grant_id,
    status: "revoked",
    application_withdrawn: result?.status === "withdrawn",
    external_copy_requires_cleanup:
      !!result &&
      ["sending", "queued", "unknown", "delivered"].includes(result.state),
  });
}
