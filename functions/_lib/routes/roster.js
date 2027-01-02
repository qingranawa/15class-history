import { errorResponse, jsonResponse, parseBody } from "../utils.js";
import { personnelChangeDetails } from "./personnel-audit.js";
import {
  withAuth,
  requireRole,
  canManageUser,
  requireAccessLevel,
  getAccessLevel,
} from "../middleware.js";
import {
  executeIdempotentMutation,
  expectedRevision,
  revisionConflict,
} from "./editorial.js";

const examPattern = /^04242515(?:0[1-9]|[1-5][0-9]|60)$/;

function supervisor(user) {
  return requireRole(user, "SupervisorGeneral");
}

function rosterJson(data, status = 200) {
  return jsonResponse(data, status, { "Cache-Control": "private, no-store" });
}

async function hashCredential(value) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function deriveCredential(secret, operationId, examNo) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`roster-activation-v1\n${operationId}\n${examNo}`),
  );
  let binary = "";
  for (const byte of new Uint8Array(signature))
    binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}

async function rosterMeta(env) {
  const state = await env.DB.prepare(
    "SELECT revision FROM roster_state WHERE id=1",
  ).first();
  const count = await env.DB.prepare(
    "SELECT COUNT(*) AS count FROM class_roster",
  ).first();
  return {
    revision: Number(state?.revision || 1),
    count: Number(count?.count || 0),
  };
}

async function importRoster(request, env, user) {
  const secret =
    typeof env.ROSTER_CREDENTIAL_SECRET === "string"
      ? env.ROSTER_CREDENTIAL_SECRET
      : "";
  if (new TextEncoder().encode(secret).length < 32)
    return errorResponse("名册安全交付未配置", 503);
  const revision = expectedRevision(request);
  if (revision.response) return revision.response;
  const body = await parseBody(request.clone());
  if (
    !body ||
    Object.keys(body).some((key) => key !== "entries") ||
    !Array.isArray(body.entries) ||
    body.entries.length < 1 ||
    body.entries.length > 60
  ) {
    return errorResponse("名册条目无效", 400);
  }
  const seen = new Set();
  const entries = [];
  for (const entry of body.entries) {
    if (
      !entry ||
      Object.keys(entry).some(
        (key) => !["examNo", "legalName"].includes(key),
      ) ||
      typeof entry.examNo !== "string" ||
      !examPattern.test(entry.examNo) ||
      typeof entry.legalName !== "string" ||
      !entry.legalName.trim() ||
      entry.legalName.trim().length > 80 ||
      seen.has(entry.examNo)
    )
      return errorResponse("名册条目无效或考号重复", 400);
    seen.add(entry.examNo);
    entries.push({ examNo: entry.examNo, legalName: entry.legalName.trim() });
  }

  const mutation = await executeIdempotentMutation(
    request,
    env,
    user,
    async () => {
      const state = await env.DB.prepare(
        "SELECT revision FROM roster_state WHERE id=1",
      ).first();
      if (!state || revision.value !== Number(state.revision))
        return revisionConflict(state?.revision);
      const operationId = request.headers.get("Idempotency-Key");
      const writeToken = crypto.randomUUID();
      const statements = [
        env.DB.prepare(
          `UPDATE roster_state SET revision=revision+1, last_mutation_token=?
      WHERE id=1 AND revision=?`,
        ).bind(writeToken, revision.value),
      ];
      for (const entry of entries) {
        const credential = await deriveCredential(
          secret,
          operationId,
          entry.examNo,
        );
        const tokenHash = await hashCredential(credential);
        statements.push(
          env.DB.prepare(
            `INSERT INTO class_roster
        (exam_no, legal_name, activation_token_hash, activation_expires_at, activation_attempts,
         bound_at, revoked_at, revision, last_mutation_token, updated_at)
        SELECT ?, ?, ?, datetime('now', '+7 days'), 0, NULL, NULL, 1, ?, datetime('now')
        WHERE EXISTS (SELECT 1 FROM roster_state WHERE id=1 AND last_mutation_token=?)
        ON CONFLICT(exam_no) DO UPDATE SET legal_name=excluded.legal_name,
          activation_token_hash=excluded.activation_token_hash, activation_expires_at=excluded.activation_expires_at,
          activation_attempts=0, revoked_at=NULL, revision=class_roster.revision+1,
          last_mutation_token=excluded.last_mutation_token, updated_at=datetime('now')
        WHERE class_roster.bound_at IS NULL AND EXISTS
          (SELECT 1 FROM roster_state WHERE id=1 AND last_mutation_token=?) RETURNING exam_no`,
          ).bind(
            entry.examNo,
            entry.legalName,
            tokenHash,
            writeToken,
            writeToken,
            writeToken,
          ),
        );
      }
      statements.push(
        env.DB.prepare(
          `INSERT INTO audit_logs (user_id, action, target_type, target_id, details)
      SELECT ?, 'roster_import', 'roster', NULL, '更新名册条目并准备私有激活交付'
      WHERE EXISTS (SELECT 1 FROM roster_state WHERE id=1 AND last_mutation_token=?)`,
        ).bind(user.id, writeToken),
      );
      const results = await env.DB.batch(statements);
      if (Number(results[0]?.meta?.changes || 0) !== 1) {
        const current = await env.DB.prepare(
          "SELECT revision FROM roster_state WHERE id=1",
        ).first();
        return revisionConflict(current?.revision);
      }
      const issuedCount = results
        .slice(1, -1)
        .filter((result) => result.results?.length === 1).length;
      return rosterJson({
        issuedCount,
        skippedCount: entries.length - issuedCount,
        revision: revision.value + 1,
      });
    },
  );

  if (!mutation.ok) return mutation;
  const result = await mutation.json().catch(() => null);
  if (!result || typeof result.issuedCount !== "number")
    return errorResponse("操作状态待核对", 409);
  const issued = [];
  for (const entry of entries) {
    const credential = await deriveCredential(
      secret,
      request.headers.get("Idempotency-Key"),
      entry.examNo,
    );
    const tokenHash = await hashCredential(credential);
    const row = await env.DB.prepare(
      `SELECT exam_no, legal_name FROM class_roster
      WHERE exam_no=? AND activation_token_hash=? AND bound_at IS NULL AND revoked_at IS NULL
        AND activation_expires_at > datetime('now')`,
    )
      .bind(entry.examNo, tokenHash)
      .first();
    if (row)
      issued.push({
        examNo: row.exam_no,
        legalName: row.legal_name,
        activationCredential: credential,
      });
  }
  return rosterJson({
    issuedCount: result.issuedCount,
    skippedCount: result.skippedCount,
    revision: result.revision,
    issued,
  });
}

async function revokeRoster(request, env, user, examNo) {
  const expected = expectedRevision(request);
  if (expected.response) return expected.response;
  const mutation = await executeIdempotentMutation(
    request,
    env,
    user,
    async () => {
      const current = await env.DB.prepare(
        "SELECT revision FROM class_roster WHERE exam_no=?",
      )
        .bind(examNo)
        .first();
      if (!current || Number(current.revision) !== expected.value)
        return revisionConflict(current?.revision);
      const state = await env.DB.prepare(
        "SELECT revision FROM roster_state WHERE id=1",
      ).first();
      const writeToken = crypto.randomUUID();
      const results = await env.DB.batch([
        env.DB.prepare(
          `UPDATE roster_state SET revision=revision+1, last_mutation_token=?
        WHERE id=1 AND revision=? AND EXISTS (SELECT 1 FROM class_roster WHERE exam_no=? AND revision=?)`,
        ).bind(
          writeToken,
          Number(state?.revision || 0),
          examNo,
          expected.value,
        ),
        env.DB.prepare(
          `UPDATE class_roster SET activation_token_hash=NULL, activation_expires_at=NULL,
        activation_attempts=5, bound_at=NULL, revoked_at=datetime('now'), revision=revision+1,
        last_mutation_token=?, updated_at=datetime('now')
        WHERE exam_no=? AND revision=? AND EXISTS
          (SELECT 1 FROM roster_state WHERE id=1 AND last_mutation_token=?) RETURNING exam_no`,
        ).bind(writeToken, examNo, expected.value, writeToken),
        env.DB.prepare(
          `UPDATE users SET roster_exam_no=NULL, access_level=0, revision=revision+1,
        last_mutation_token=?, updated_at=datetime('now') WHERE roster_exam_no=? AND EXISTS
          (SELECT 1 FROM class_roster WHERE exam_no=? AND revision=? AND last_mutation_token=?)`,
        ).bind(writeToken, examNo, examNo, expected.value + 1, writeToken),
        env.DB.prepare(
          `DELETE FROM roster_character_bindings WHERE exam_no=? AND EXISTS
        (SELECT 1 FROM class_roster WHERE exam_no=? AND revision=? AND last_mutation_token=?)`,
        ).bind(examNo, examNo, expected.value + 1, writeToken),
        env.DB.prepare(
          `INSERT INTO audit_logs (user_id, action, target_type, target_id, details)
        SELECT ?, 'roster_revoke', 'roster', NULL, '撤销班级身份绑定'
        WHERE EXISTS (SELECT 1 FROM class_roster WHERE exam_no=? AND revision=? AND last_mutation_token=?)`,
        ).bind(user.id, examNo, expected.value + 1, writeToken),
      ]);
      if (
        Number(results[0]?.meta?.changes || 0) !== 1 ||
        results[1]?.results?.length !== 1
      ) {
        const latest = await env.DB.prepare(
          "SELECT revision FROM class_roster WHERE exam_no=?",
        )
          .bind(examNo)
          .first();
        return revisionConflict(latest?.revision);
      }
      return rosterJson({
        message: "身份绑定已撤销",
        revision: expected.value + 1,
      });
    },
  );
  return mutation;
}

async function bindCharacter(request, env, user, examNo) {
  if (requireAccessLevel(user, 5))
    return errorResponse("核验人物归属需要 Lv.5 访问等级", 403);
  const expected = expectedRevision(request);
  if (expected.response) return expected.response;
  const body = await parseBody(request.clone());
  if (
    !body ||
    Object.keys(body).some(
      (key) => !["characterId", "biographyRevision"].includes(key),
    ) ||
    !(
      body.characterId === null ||
      (Number.isSafeInteger(body.characterId) && body.characterId > 0)
    ) ||
    !(
      body.biographyRevision === null ||
      (Number.isSafeInteger(body.biographyRevision) &&
        body.biographyRevision > 0)
    )
  ) {
    return errorResponse("人物绑定信息无效", 400);
  }
  return executeIdempotentMutation(request, env, user, async () => {
    const row = await env.DB.prepare(
      `SELECT r.revision, r.legal_name, u.id AS owner_id, previous.character_id AS verified_character_id,
      b.id AS biography_id, b.revision AS biography_revision, b.character_id AS old_character_id,
      b.title, b.body, b.related_record_ids, b.access_level, b.status, b.deleted_at AS biography_deleted_at
      FROM class_roster r JOIN users u ON u.roster_exam_no=r.exam_no AND u.is_active=1
      LEFT JOIN roster_character_bindings previous ON previous.exam_no=r.exam_no
      LEFT JOIN biographies b ON b.owner_user_id=u.id
      WHERE r.exam_no=? AND r.bound_at IS NOT NULL AND r.revoked_at IS NULL`,
    )
      .bind(examNo)
      .first();
    if (!row) return errorResponse("该名册身份尚未激活", 409);
    if (
      row.biography_deleted_at !== null &&
      row.biography_deleted_at !== undefined
    )
      return errorResponse(
        "已归档列传须先由管理员核验，不可通过身份绑定修改",
        409,
      );
    if (Number(row.owner_id) === Number(user.id))
      return errorResponse("不能核验本人的人物归属", 403);
    if (
      row.biography_id &&
      requireAccessLevel(user, Number(row.access_level || 0))
    )
      return errorResponse("列传当前不可访问", 404);
    if (
      Number(row.revision) !== expected.value ||
      (row.biography_id
        ? Number(row.biography_revision) !== body.biographyRevision
        : body.biographyRevision !== null)
    ) {
      return revisionConflict(row.revision);
    }
    if (body.characterId !== null) {
      const candidate = await env.DB.prepare(
        "SELECT id FROM characters WHERE id=? AND name=?",
      )
        .bind(body.characterId, row.legal_name)
        .first();
      if (!candidate) return errorResponse("人物姓名与已认证名册不一致", 400);
      const occupied = await env.DB.prepare(
        `SELECT 1 FROM roster_character_bindings WHERE character_id=? AND exam_no<>?
        UNION ALL SELECT 1 FROM biographies WHERE character_id=? AND owner_user_id<>? LIMIT 1`,
      )
        .bind(body.characterId, examNo, body.characterId, row.owner_id)
        .first();
      if (occupied)
        return errorResponse("人物档案已有其他关联，请先核实并纠正", 409);
    }
    const token = crypto.randomUUID();
    const bioCondition = row.biography_id
      ? "EXISTS (SELECT 1 FROM biographies WHERE id=? AND revision=? AND deleted_at IS NULL)"
      : "NOT EXISTS (SELECT 1 FROM biographies WHERE owner_user_id=?)";
    const args = row.biography_id
      ? [row.biography_id, row.biography_revision]
      : [row.owner_id];
    const candidateCondition =
      body.characterId === null
        ? ""
        : "AND EXISTS (SELECT 1 FROM characters WHERE id=? AND name=class_roster.legal_name)";
    const statements = [
      env.DB.prepare(
        `UPDATE class_roster SET revision=revision+1, last_mutation_token=?, updated_at=datetime('now')
      WHERE exam_no=? AND revision=? AND bound_at IS NOT NULL AND revoked_at IS NULL
        AND EXISTS (SELECT 1 FROM users WHERE id=? AND roster_exam_no=class_roster.exam_no AND is_active=1)
        AND EXISTS (SELECT 1 FROM users WHERE id=? AND is_active=1
          AND role IN ('SupervisorGeneral','DeputySupervisor','Chairperson','ExecutiveDeputyChair')
          AND (access_level=5 OR role IN ('Chairperson','ExecutiveDeputyChair')))
        AND ${bioCondition} ${candidateCondition}`,
      ).bind(
        token,
        examNo,
        expected.value,
        row.owner_id,
        user.id,
        ...args,
        ...(body.characterId === null ? [] : [body.characterId]),
      ),
      env.DB.prepare(
        `DELETE FROM roster_character_bindings WHERE exam_no=? AND EXISTS
      (SELECT 1 FROM class_roster WHERE exam_no=? AND last_mutation_token=?)`,
      ).bind(examNo, examNo, token),
    ];
    if (body.characterId !== null)
      statements.push(
        env.DB.prepare(
          `INSERT INTO roster_character_bindings (exam_no,character_id,verified_by)
      SELECT ?,?,? WHERE EXISTS (SELECT 1 FROM class_roster WHERE exam_no=? AND last_mutation_token=?)`,
        ).bind(examNo, body.characterId, user.id, examNo, token),
      );
    if (row.biography_id) {
      let relatedRecordIds;
      try {
        relatedRecordIds = JSON.parse(row.related_record_ids || "[]");
      } catch {
        relatedRecordIds = [];
      }
      const snapshot = JSON.stringify({
        characterId: row.old_character_id,
        title: row.title,
        body: row.body,
        relatedRecordIds,
        relatedRecordIdsRaw: row.related_record_ids,
        accessLevel: row.access_level,
        status: row.status,
      });
      statements.push(
        env.DB.prepare(
          `UPDATE biographies SET character_id=?, revision=revision+1, last_mutation_token=?, updated_at=datetime('now')
        WHERE id=? AND revision=? AND deleted_at IS NULL AND EXISTS (SELECT 1 FROM class_roster WHERE exam_no=? AND last_mutation_token=?)`,
        ).bind(
          body.characterId,
          token,
          row.biography_id,
          row.biography_revision,
          examNo,
          token,
        ),
      );
      statements.push(
        env.DB.prepare(
          `INSERT INTO biography_revisions (biography_id,editor_user_id,editor_kind,snapshot)
        SELECT ?,?,'committee',? WHERE EXISTS (SELECT 1 FROM biographies WHERE id=? AND last_mutation_token=?)`,
        ).bind(row.biography_id, user.id, snapshot, row.biography_id, token),
      );
    }
    const identityHash = await hashCredential(
      `roster-audit-v2:${token}:${examNo}`,
    );
    const details = JSON.stringify({
      rosterHash: identityHash,
      previousCharacterId: row.verified_character_id ?? null,
      biographyCharacterId: row.old_character_id ?? null,
      characterId: body.characterId,
    });
    statements.push(
      env.DB.prepare(
        `INSERT INTO audit_logs (user_id,action,target_type,target_id,details)
      SELECT ?,'verify_biography_identity','biography',?,? WHERE EXISTS
      (SELECT 1 FROM class_roster WHERE exam_no=? AND last_mutation_token=?)`,
      ).bind(user.id, row.biography_id, details, examNo, token),
    );
    try {
      const results = await env.DB.batch(statements);
      if (Number(results[0]?.meta?.changes || 0) !== 1)
        return revisionConflict(row.revision);
    } catch {
      return errorResponse("关联发生冲突，请重新读取并核对", 409);
    }
    return rosterJson({
      message: "人物归属已更新",
      revision: expected.value + 1,
    });
  });
}

export async function handleRosterRoute(request, env, path) {
  const auth = await withAuth(request, env);
  if (auth.error) return errorResponse(auth.error, auth.status);
  const roleError = supervisor(auth.user);
  if (roleError) return errorResponse(roleError.error, roleError.status);

  if (request.method === "GET" && path === "/api/roster/meta")
    return rosterJson(await rosterMeta(env));
  if (request.method === "GET" && path === "/api/roster/summary") {
    const row = await env.DB.prepare(
      `SELECT COUNT(*) AS count,
      COUNT(CASE WHEN bound_at IS NOT NULL AND revoked_at IS NULL THEN 1 END) AS boundCount,
      COUNT(CASE WHEN revoked_at IS NOT NULL THEN 1 END) AS revokedCount,
      COUNT(CASE WHEN bound_at IS NULL AND revoked_at IS NULL THEN 1 END) AS unboundCount,
      (SELECT revision FROM roster_state WHERE id=1) AS revision FROM class_roster`,
    ).first();
    return rosterJson({
      count: Number(row.count),
      boundCount: Number(row.boundCount),
      revokedCount: Number(row.revokedCount),
      unboundCount: Number(row.unboundCount),
      revision: Number(row.revision || 1),
    });
  }
  if (auth.credentialType === "plugin")
    return errorResponse("名册明细和变更需使用网站私有账户会话", 403);
  if (request.method === "GET" && path === "/api/roster") {
    const { results } = await env.DB.prepare(
      `SELECT r.exam_no, r.legal_name, r.activation_attempts,
      r.bound_at, r.revoked_at, r.revision, u.username, c.character_id, b.id AS biography_id,
      b.character_id AS biography_character_id, b.revision AS biography_revision FROM class_roster r
      LEFT JOIN users u ON u.roster_exam_no = r.exam_no
      LEFT JOIN roster_character_bindings c ON c.exam_no=r.exam_no
      LEFT JOIN biographies b ON b.owner_user_id=u.id AND b.deleted_at IS NULL AND b.access_level<=? ORDER BY r.exam_no`,
    )
      .bind(getAccessLevel(auth.user))
      .all();
    return rosterJson(results);
  }
  if (request.method === "POST" && path === "/api/roster")
    return importRoster(request, env, auth.user);
  const characterMatch = path.match(
    /^\/api\/roster\/(04242515(?:0[1-9]|[1-5][0-9]|60))\/character$/,
  );
  if (request.method === "POST" && characterMatch)
    return bindCharacter(request, env, auth.user, characterMatch[1]);
  const revokeMatch = path.match(
    /^\/api\/roster\/(04242515(?:0[1-9]|[1-5][0-9]|60))\/revoke$/,
  );
  if (request.method === "POST" && revokeMatch) {
    const existing = await env.DB.prepare(
      "SELECT revision FROM class_roster WHERE exam_no=?",
    )
      .bind(revokeMatch[1])
      .first();
    if (!existing) return errorResponse("名册条目不存在", 404);
    return revokeRoster(request, env, auth.user, revokeMatch[1]);
  }
  return errorResponse("路由不存在", 404);
}

export async function handleUpdateAccessLevel(request, env, userId) {
  const auth = await withAuth(request, env);
  if (auth.error) return errorResponse(auth.error, auth.status);
  const roleError = supervisor(auth.user);
  if (roleError) return errorResponse(roleError.error, roleError.status);
  const expected = expectedRevision(request);
  if (expected.response) return expected.response;
  const body = await parseBody(request.clone());
  const accessLevel = body?.accessLevel;
  if (
    Object.keys(body || {}).some((key) => key !== "accessLevel") ||
    !Number.isInteger(accessLevel) ||
    accessLevel < 0 ||
    accessLevel > 5
  ) {
    return errorResponse("访问等级须为 0–5", 400);
  }
  const target = await env.DB.prepare(
    "SELECT id, role, access_level, roster_exam_no, revision, EXISTS(SELECT 1 FROM class_roster r WHERE r.exam_no=users.roster_exam_no AND r.bound_at IS NOT NULL AND r.revoked_at IS NULL) AS roster_verified FROM users WHERE id=?",
  )
    .bind(userId)
    .first();
  if (!target) return errorResponse("用户不存在", 404);
  if (target.id !== auth.user.id && !canManageUser(auth.user, target))
    return errorResponse("无权调整此用户的访问等级", 403);
  if (accessLevel > 0 && !target.roster_verified)
    return errorResponse("Lv.1–5 需要有效的班级身份认证", 409);
  if (accessLevel > getAccessLevel(auth.user))
    return errorResponse("不可授予超出本人授权的访问等级", 403);
  if (
    target.id === auth.user.id &&
    accessLevel > Number(target.access_level || 0)
  )
    return errorResponse("不可自行提高访问等级", 403);
  const operation = await executeIdempotentMutation(
    request,
    env,
    auth.user,
    async () => {
      if (expected.value !== Number(target.revision))
        return revisionConflict(target.revision);
      if (accessLevel === Number(target.access_level)) {
        const current = await env.DB.prepare(
          "SELECT revision,access_level,role,is_active FROM users WHERE id=?",
        )
          .bind(userId)
          .first();
        if (
          !current ||
          Number(current.revision) !== expected.value ||
          Number(current.access_level) !== accessLevel ||
          current.role !== target.role ||
          current.is_active !== 1
        )
          return revisionConflict(current?.revision);
        return rosterJson({
          id: userId,
          message: "访问等级未发生变更",
          accessLevel,
          revision: expected.value,
          unchanged: true,
        });
      }
      const key = request.headers.get("Idempotency-Key");
      const result = await env.DB.batch([
        env.DB.prepare(
          `UPDATE users SET access_level=?, revision=revision+1, last_mutation_token=?, updated_at=datetime('now')
        WHERE id=? AND role=? AND revision=? AND is_active=1
        AND (?=0 OR EXISTS(SELECT 1 FROM class_roster r WHERE r.exam_no=users.roster_exam_no AND r.bound_at IS NOT NULL AND r.revoked_at IS NULL))
        AND EXISTS (SELECT 1 FROM users actor WHERE actor.id=? AND actor.is_active=1 AND actor.role=? AND actor.access_level=? AND actor.roster_exam_no IS ?
          AND (?=0 OR actor.role IN ('Chairperson','ExecutiveDeputyChair') OR EXISTS(SELECT 1 FROM class_roster r WHERE r.exam_no=actor.roster_exam_no AND r.bound_at IS NOT NULL AND r.revoked_at IS NULL))) RETURNING id`,
        ).bind(
          accessLevel,
          key,
          userId,
          target.role,
          expected.value,
          accessLevel,
          auth.user.id,
          auth.user.role,
          Number(auth.user.access_level || 0),
          auth.user.roster_exam_no ?? null,
          accessLevel,
        ),
        env.DB.prepare(
          `INSERT INTO audit_logs (user_id, action, target_type, target_id, details)
        SELECT ?, 'change_access_level', 'user', ?, ?
        WHERE EXISTS (SELECT 1 FROM users WHERE id=? AND revision=? AND last_mutation_token=?)`,
        ).bind(
          auth.user.id,
          userId,
          personnelChangeDetails(
            auth.user,
            target,
            "access_level",
            Number(target.access_level),
            accessLevel,
            expected.value,
          ),
          userId,
          expected.value + 1,
          key,
        ),
      ]);
      if (result[0]?.results?.length !== 1) {
        const latest = await env.DB.prepare(
          "SELECT revision FROM users WHERE id=?",
        )
          .bind(userId)
          .first();
        return revisionConflict(latest?.revision);
      }
      return rosterJson({
        id: userId,
        message: "访问等级已更新",
        accessLevel,
        revision: expected.value + 1,
      });
    },
  );
  return operation;
}
