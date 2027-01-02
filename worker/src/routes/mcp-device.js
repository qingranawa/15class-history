import { withAuth } from "../middleware.js";
import { jsonResponse, parseBody } from "../utils.js";
import { allowedScopes } from "./plugin-credentials.js";

const encoder = new TextEncoder();
const hex = (bytes) =>
  [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
const random = (length) => hex(crypto.getRandomValues(new Uint8Array(length)));
const hash = async (value) =>
  hex(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", encoder.encode(value)),
    ),
  );
const now = () => Math.floor(Date.now() / 1000);
const privateJson = (body, status = 200) =>
  jsonResponse(body, status, {
    "Cache-Control": "private, no-store",
    "Referrer-Policy": "no-referrer",
  });
const privateError = (error, status) => privateJson({ error }, status);
const codePattern = /^[0-9a-f]{32}$/;
const secretPattern = /^[0-9a-f]{64}$/;
const forbiddenScopes = new Set([
  "identity:password",
  "users:create",
  "roster:write",
]);

async function clientAuthenticated(request, env) {
  const secret =
    typeof env.MCP_LINK_CLIENT_SECRET === "string"
      ? env.MCP_LINK_CLIENT_SECRET
      : "";
  if (encoder.encode(secret).length < 32) return false;
  const auth = request.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ")) return false;
  const a = await hash(auth.slice(7));
  const b = await hash(secret);
  let different = 0;
  for (let i = 0; i < a.length; i++)
    different |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return different === 0;
}

function validScopes(scopes) {
  return (
    Array.isArray(scopes) &&
    scopes.length > 0 &&
    scopes.length <= allowedScopes.size &&
    new Set(scopes).size === scopes.length &&
    scopes.every(
      (s) =>
        typeof s === "string" &&
        allowedScopes.has(s) &&
        !forbiddenScopes.has(s),
    )
  );
}

export async function handleMcpDevice(request, env, path) {
  if (path === "/api/mcp/device/init" || path === "/api/mcp/device/poll") {
    if (request.method !== "POST") return privateError("路由不存在", 404);
    if (!(await clientAuthenticated(request, env)))
      return privateError("设备客户端未授权", 401);
    const body = await parseBody(request);
    if (path.endsWith("/init")) {
      if (
        !body ||
        Object.keys(body).some(
          (key) => !["scopes", "expires_in_seconds"].includes(key),
        ) ||
        !validScopes(body.scopes) ||
        !Number.isInteger(body.expires_in_seconds) ||
        body.expires_in_seconds < 300 ||
        body.expires_in_seconds > 30 * 86400
      )
        return privateError("授权范围无效", 400);
      const userCode = random(16),
        deviceSecret = random(32),
        time = now(),
        expires = time + 600;
      await env.DB.batch([
        env.DB.prepare("DELETE FROM mcp_device_links WHERE expires_at<=?").bind(
          time,
        ),
        env.DB.prepare(
          `INSERT INTO mcp_device_links (user_code,secret_hash,scopes,credential_ttl,expires_at,created_at)
          VALUES (?,?,?,?,?,?)`,
        ).bind(
          userCode,
          await hash(deviceSecret),
          JSON.stringify(body.scopes),
          body.expires_in_seconds,
          expires,
          time,
        ),
      ]);
      return privateJson(
        {
          user_code: userCode,
          device_secret: deviceSecret,
          expires_at: expires,
          verification_uri: `https://history.qingran.vip/account?mcp_link=${userCode}`,
        },
        201,
      );
    }
    if (
      !body ||
      Object.keys(body).some(
        (key) => !["user_code", "device_secret"].includes(key),
      ) ||
      typeof body.user_code !== "string" ||
      typeof body.device_secret !== "string" ||
      !codePattern.test(body.user_code) ||
      !secretPattern.test(body.device_secret)
    )
      return privateError("设备凭证无效", 401);
    const hashValue = await hash(body.device_secret);
    const row = await env.DB.prepare(
      "SELECT * FROM mcp_device_links WHERE user_code=? AND secret_hash=?",
    )
      .bind(body.user_code, hashValue)
      .first();
    if (!row) return privateError("设备凭证无效", 401);
    if (row.expires_at <= now() || row.consumed_id !== null)
      return privateError("授权已过期或已使用", 410);
    if (row.approved_user_id === null)
      return privateJson({ status: "pending" }, 202);
    const scopes = JSON.parse(row.scopes);
    if (!validScopes(scopes)) return privateError("授权范围无效", 403);
    const id = crypto.randomUUID(),
      token = `hpc_${random(32)}`,
      time = now(),
      expiresAt = time + Number(row.credential_ttl);
    const result = await env.DB.batch([
      env.DB.prepare(
        `UPDATE mcp_device_links SET consumed_id=? WHERE user_code=? AND secret_hash=? AND consumed_id IS NULL
        AND expires_at>? AND approved_user_id=? AND EXISTS (SELECT 1 FROM users WHERE id=? AND is_active=1)`,
      ).bind(
        id,
        body.user_code,
        hashValue,
        time,
        row.approved_user_id,
        row.approved_user_id,
      ),
      env.DB.prepare(
        `INSERT INTO plugin_credentials (id,token_hash,user_id,scopes,expires_at,created_at)
        SELECT ?,?,approved_user_id,scopes,?,? FROM mcp_device_links WHERE user_code=? AND consumed_id=? RETURNING id`,
      ).bind(id, await hash(token), expiresAt, time, body.user_code, id),
      env.DB.prepare(
        `INSERT INTO audit_logs (user_id,action,target_type,target_id,details)
        SELECT approved_user_id,'create_plugin_credential','plugin_credential',NULL,'通过网站确认连接插件凭证' FROM mcp_device_links WHERE user_code=? AND consumed_id=?`,
      ).bind(body.user_code, id),
    ]);
    if (result[0]?.meta?.changes !== 1 || result[1]?.results?.length !== 1)
      return privateError("授权已过期或已使用", 410);
    return privateJson({
      status: "authorized",
      id,
      token,
      scopes,
      expires_at: expiresAt,
      user_id: row.approved_user_id,
    });
  }

  const code = path.match(/^\/api\/mcp\/device\/([0-9a-f]{32})$/)?.[1];
  if (!code || !["GET", "POST"].includes(request.method))
    return privateError("路由不存在", 404);
  const auth = await withAuth(request, env);
  if (auth.error)
    return auth.code === "REAUTH_REQUIRED" &&
      auth.purpose === "mcp_authorization"
      ? privateJson(
          { error: auth.error, code: auth.code, purpose: auth.purpose },
          auth.status,
        )
      : privateError(auth.error, auth.status);
  if (auth.credentialType === "plugin")
    return privateError("必须登录网站账户", 403);
  const row = await env.DB.prepare(
    "SELECT scopes,credential_ttl,expires_at,approved_user_id,consumed_id FROM mcp_device_links WHERE user_code=?",
  )
    .bind(code)
    .first();
  if (
    !row ||
    row.expires_at <= now() ||
    row.approved_user_id !== null ||
    row.consumed_id !== null
  )
    return privateError("授权已过期或已使用", 410);
  const scopes = JSON.parse(row.scopes);
  if (!validScopes(scopes)) return privateError("授权范围无效", 403);
  if (request.method === "GET")
    return privateJson({
      scopes,
      expires_at: row.expires_at,
      credential_ttl: row.credential_ttl,
    });
  const body = await parseBody(request);
  if (!body || Object.keys(body).length !== 1 || body.approve !== true)
    return privateError("必须明确确认授权", 400);
  const result = await env.DB.prepare(
    `UPDATE mcp_device_links SET approved_user_id=? WHERE user_code=? AND expires_at>?
    AND approved_user_id IS NULL AND consumed_id IS NULL AND EXISTS (SELECT 1 FROM users WHERE id=? AND is_active=1)`,
  )
    .bind(auth.user.id, code, now(), auth.user.id)
    .run();
  if (result.meta.changes !== 1) return privateError("授权已过期或已使用", 410);
  return privateJson({ approved: true });
}
