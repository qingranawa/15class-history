import { jsonResponse, errorResponse, parseBody } from "../utils.js";
import { withAuth, requireRole } from "../middleware.js";
import { expectedRevision, revisionConflict } from "./editorial.js";

const revisionActions =
  "'create_material','update_material','update_material_decision','delete_material','link_material_record','unlink_material_record','attach_material_file','detach_material_file'";
const revisionSql =
  "(SELECT COUNT(*) FROM audit_logs WHERE target_type='material' AND target_id=m.id AND action IN (" +
  revisionActions +
  "))";
function integer(value, max) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 && n <= max ? n : 0;
}
function policy(env) {
  const limit = integer(env.MATERIAL_ATTACHMENT_MAX_BYTES, 131072);
  const quota = integer(env.MATERIAL_ATTACHMENT_MAX_TOTAL_BYTES, 1048576);
  const globalQuota = integer(
    env.MATERIAL_ATTACHMENT_MAX_GLOBAL_BYTES,
    16777216,
  );
  const days = integer(env.MATERIAL_ATTACHMENT_RETENTION_DAYS, 3650);
  const hex = env.MATERIAL_ATTACHMENT_DATA_KEY;
  const configured =
    env.MATERIAL_ATTACHMENT_POLICY_APPROVED === "true" &&
    typeof env.MATERIAL_ATTACHMENT_POLICY_REFERENCE === "string" &&
    env.MATERIAL_ATTACHMENT_POLICY_REFERENCE.trim().length > 0 &&
    typeof hex === "string" &&
    /^[0-9a-f]{64}$/i.test(hex) &&
    limit > 0 &&
    quota >= limit &&
    globalQuota >= quota &&
    env.MATERIAL_ATTACHMENT_RETENTION_APPROVED === "true" &&
    days > 0;
  return {
    configured,
    open: configured && env.MATERIAL_ATTACHMENT_UPLOAD_ENABLED === "true",
    limit,
    quota,
    globalQuota,
    reference: env.MATERIAL_ATTACHMENT_POLICY_REFERENCE,
    days,
    hex,
  };
}
const bytes64 = (bytes) =>
  btoa(Array.from(bytes, (x) => String.fromCharCode(x)).join(""));
const decode = (text) => Uint8Array.from(atob(text), (x) => x.charCodeAt(0));
async function cryptKey(hex) {
  return crypto.subtle.importKey(
    "raw",
    new Uint8Array(hex.match(/../g).map((x) => parseInt(x, 16))),
    "AES-GCM",
    false,
    ["encrypt", "decrypt"],
  );
}
async function seal(key, data, aad) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(aad) },
    key,
    data,
  );
  return bytes64(iv) + "." + bytes64(new Uint8Array(encrypted));
}
async function unseal(key, text, aad) {
  const [iv, content] = text.split(".");
  return new Uint8Array(
    await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: decode(iv),
        additionalData: new TextEncoder().encode(aad),
      },
      key,
      decode(content),
    ),
  );
}
function response(value, status = 200) {
  const result = jsonResponse(value, status);
  result.headers.set("Cache-Control", "private, no-store");
  return result;
}
export async function handleMaterialAttachment(request, env, id, content) {
  const auth = await withAuth(request, env);
  if (auth.error) return errorResponse(auth.error, auth.status);
  if (auth.credentialType === "plugin")
    return errorResponse("请在网站内办理附件", 403);
  const user = auth.user;
  const row = await env.DB.prepare(
    `SELECT m.submitter_id, ${revisionSql} AS revision FROM materials m WHERE m.id=?`,
  )
    .bind(id)
    .first();
  const editor = !requireRole(user, "MaterialCollector");
  if (!row || (row.submitter_id !== user.id && !editor))
    return errorResponse("素材不存在或不可访问", 404);
  const remove =
    user.role !== "DraftWriter" &&
    (row.submitter_id === user.id || !requireRole(user, "SupervisorGeneral"));
  const config = policy(env);
  const metadata = {
    open: false,
    max_bytes: 0,
    retention_days: 0,
    removable: false,
    revision: Number(row.revision),
    attachment: null,
  };
  // Existing installations do not need a migration merely to continue registering links.
  const table = await env.DB.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND name='material_attachments'",
  ).first();
  if (!table)
    return request.method === "GET" && !content
      ? response(metadata)
      : errorResponse("文本附件服务未配置", 503);
  const file = await env.DB.prepare(
    "SELECT * FROM material_attachments WHERE material_id=?",
  )
    .bind(id)
    .first();
  const expired =
    file &&
    Number.isFinite(Date.parse(file.expires_at + "Z")) &&
    Date.parse(file.expires_at + "Z") <= Date.now();
  const aad = "material-attachment:" + id + ":";
  if (request.method === "GET") {
    if (content) {
      if (
        !config.configured ||
        !file ||
        !Number.isFinite(Date.parse(file.expires_at + "Z")) ||
        expired
      )
        return errorResponse("附件不可用", 404);
      try {
        const key = await cryptKey(config.hex);
        return response({
          name: new TextDecoder("utf-8", { fatal: true }).decode(
            await unseal(key, file.sealed_name, aad + "name"),
          ),
          data_base64: bytes64(
            await unseal(key, file.sealed_content, aad + "content"),
          ),
          mime: "text/plain",
        });
      } catch {
        return errorResponse("附件不可用", 503);
      }
    }
    let attachment = file
      ? {
          size: file.byte_size,
          expires_at: file.expires_at,
          downloadable: false,
        }
      : null;
    if (
      attachment &&
      config.configured &&
      !expired &&
      Number.isFinite(Date.parse(file.expires_at + "Z"))
    )
      attachment.downloadable = true;
    return response({
      ...metadata,
      open: config.open && !file,
      max_bytes: config.configured ? config.limit : 0,
      retention_days: config.configured ? config.days : 0,
      removable: !!file && remove,
      attachment,
    });
  }
  const expected = expectedRevision(request);
  if (expected.response) return expected.response;
  if (expected.value !== Number(row.revision))
    return revisionConflict(Number(row.revision));
  const guard = `EXISTS(SELECT 1 FROM materials m WHERE m.id=? AND m.submitter_id=? AND ${revisionSql}=?)
    AND EXISTS(SELECT 1 FROM users u WHERE u.id=? AND u.is_active=1 AND u.role=?)`;
  const args = [id, row.submitter_id, expected.value, user.id, user.role];
  let stmt, action;
  if (request.method === "DELETE") {
    if (!remove) return errorResponse("无权移除附件", 403);
    stmt = env.DB.prepare(
      `DELETE FROM material_attachments WHERE material_id=? AND ${guard}`,
    ).bind(id, ...args);
    action = "detach_material_file";
  } else {
    if (!config.open) return errorResponse("文本附件服务未配置", 503);
    if (file) return errorResponse("已有附件，请先按规定移除", 409);
    const body = await parseBody(request);
    const name = body?.name,
      raw = body?.data_base64;
    if (
      body?.mime !== "text/plain" ||
      typeof name !== "string" ||
      name.length < 5 ||
      name.length > 120 ||
      !name.toLowerCase().endsWith(".txt") ||
      name.includes("/") ||
      name.includes("\\") ||
      Array.from(name).some(
        (ch) => ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127,
      ) ||
      typeof raw !== "string" ||
      raw.length > Math.ceil(config.limit / 3) * 4
    )
      return errorResponse("仅可上传限额内的 UTF-8 .txt 纯文本", 400);
    let bytes;
    try {
      bytes = decode(raw);
      const value = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      if (
        bytes64(bytes) !== raw ||
        bytes.length < 1 ||
        bytes.length > config.limit ||
        Array.from(value).some((ch) => {
          const cp = ch.charCodeAt(0);
          return (cp < 32 && ![9, 10, 13].includes(cp)) || cp === 127;
        })
      )
        throw new Error();
    } catch {
      return errorResponse("无效 UTF-8 纯文本内容", 400);
    }
    const key = await cryptKey(config.hex);
    const sealedName = await seal(
      key,
      new TextEncoder().encode(name),
      aad + "name",
    );
    const sealedContent = await seal(key, bytes, aad + "content");
    stmt = env.DB.prepare(
      `INSERT OR IGNORE INTO material_attachments(material_id,sealed_name,sealed_content,byte_size,created_by,policy_reference,retention_days,expires_at)
      SELECT ?,?,?,?,?,?,?,datetime('now',?) WHERE ${guard}
      AND (SELECT COALESCE(SUM(a.byte_size),0) FROM material_attachments a JOIN materials m ON m.id=a.material_id WHERE m.submitter_id=?)+?<=?
      AND (SELECT COALESCE(SUM(byte_size),0) FROM material_attachments)+?<=?`,
    ).bind(
      id,
      sealedName,
      sealedContent,
      bytes.length,
      user.id,
      config.reference,
      config.days,
      "+" + config.days + " days",
      ...args,
      row.submitter_id,
      bytes.length,
      config.quota,
      bytes.length,
      config.globalQuota,
    );
    action = "attach_material_file";
  }
  const changes = await env.DB.batch([
    stmt,
    env.DB.prepare(
      "INSERT INTO audit_logs(user_id,action,target_type,target_id,details) SELECT ?,?,'material',?,? WHERE changes()=1",
    ).bind(
      user.id,
      action,
      id,
      action === "attach_material_file"
        ? "存入受控纯文本附件"
        : "移除受控文本附件",
    ),
  ]);
  if (Number(changes[1]?.meta?.changes || 0) !== 1)
    return errorResponse("素材修订或附件配额已变化，请刷新核对", 409);
  return response({
    revision: expected.value + 1,
    message:
      action === "attach_material_file" ? "文本附件已保存" : "文本附件已移除",
  });
}

// An actual authorized station operator performs the manual retention run.
// The existing Worker cron cannot attribute an automatic action in audit_logs
// without a separately approved system actor; do not impersonate a chair.
export async function purgeExpiredMaterialAttachments(request, env) {
  const auth = await withAuth(request, env);
  if (auth.error) return errorResponse(auth.error, auth.status);
  if (auth.credentialType === "plugin" || auth.user.role !== "Chairperson")
    return errorResponse("无权执行维护", 403);
  const config = policy(env);
  if (
    !config.configured ||
    env.MATERIAL_ATTACHMENT_MANUAL_RETENTION_ENABLED !== "true"
  )
    return errorResponse("附件保留维护未获批准", 503);
  const rows = await env.DB.prepare(
    "SELECT material_id FROM material_attachments WHERE expires_at<=datetime('now') AND datetime(created_at,'+'||retention_days||' days')<=datetime('now') AND policy_reference=? AND retention_days=? ORDER BY material_id LIMIT 50",
  )
    .bind(config.reference, config.days)
    .all();
  let removed = 0;
  for (const row of rows.results) {
    const result = await env.DB.batch([
      env.DB.prepare(
        "DELETE FROM material_attachments WHERE material_id=? AND expires_at<=datetime('now') AND datetime(created_at,'+'||retention_days||' days')<=datetime('now') AND policy_reference=? AND retention_days=? AND EXISTS(SELECT 1 FROM users WHERE id=? AND is_active=1 AND role='Chairperson')",
      ).bind(row.material_id, config.reference, config.days, auth.user.id),
      env.DB.prepare(
        "INSERT INTO audit_logs(user_id,action,target_type,target_id,details) SELECT ?,'detach_material_file','material',?,'依据批准的保留规则移除到期文本附件' WHERE changes()=1",
      ).bind(auth.user.id, row.material_id),
    ]);
    removed += Number(result[1]?.meta?.changes || 0);
  }
  return response({ removed, needs_followup: rows.results.length === 50 });
}
