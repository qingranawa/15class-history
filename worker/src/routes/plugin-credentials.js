import { withAuth } from "../middleware.js";
import { jsonResponse, errorResponse, parseBody } from "../utils.js";

export const allowedScopes = new Set([
  "rights:read",
  "rights:review",
  "recruitment:read",
  "recruitment:review",
  "recruitment:configure",
  "identity:read", "identity:password", "users:create", "users:read", "users:role", "users:delete",
  "records:read", "records:create", "records:update", "records:delete", "records:submit", "records:review",
  "editorial:read", "editorial:create", "editorial:update", "editorial:delete", "roster:read", "roster:write",
  "characters:read", "characters:create", "characters:update", "characters:delete",
  "materials:read", "materials:create", "materials:update", "materials:delete", "materials:decision",
  "comments:read", "comments:create", "comments:delete", "audit:read", "config:read", "config:update",
]);

const hex = bytes => [...bytes].map(byte => byte.toString(16).padStart(2, "0")).join("");

export async function handlePluginCredentials(request, env, path) {
  const auth = await withAuth(request, env);
  if (auth.error)
    return auth.code === "REAUTH_REQUIRED" &&
      auth.purpose === "mcp_authorization"
      ? jsonResponse(
          { error: auth.error, code: auth.code, purpose: auth.purpose },
          auth.status,
        )
      : errorResponse(auth.error, auth.status);
  if (auth.credentialType === "plugin") return errorResponse("插件凭证不能管理凭证", 403);

  if (request.method === "POST" && path === "/api/plugin-credentials") {
    const body = await parseBody(request);
    const validRequestId = body?.request_id === undefined ||
      (typeof body.request_id === "string" &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.request_id));
    if (!body || !validRequestId || !Array.isArray(body.scopes) || body.scopes.length === 0 ||
        body.scopes.length > allowedScopes.size || body.scopes.some(scope => typeof scope !== "string" || !allowedScopes.has(scope)) ||
        new Set(body.scopes).size !== body.scopes.length || !Number.isInteger(body.expires_in_seconds) ||
        body.expires_in_seconds < 300 || body.expires_in_seconds > 30 * 86400) {
      return errorResponse("权限范围或有效期无效", 400);
    }

    const token = `hpc_${hex(crypto.getRandomValues(new Uint8Array(32)))}`;
    const tokenHash = hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))));
    const id = body.request_id || crypto.randomUUID();
    const now = Math.floor(Date.now() / 1000);
    const expiresAt = now + body.expires_in_seconds;
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO plugin_credentials
        (id, token_hash, user_id, scopes, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
        .bind(id, tokenHash, auth.user.id, JSON.stringify(body.scopes), expiresAt, now),
      env.DB.prepare(`INSERT INTO audit_logs (user_id, action, target_type, target_id, details)
        VALUES (?, 'create_plugin_credential', 'plugin_credential', NULL, ?)`)
        .bind(auth.user.id, `创建插件凭证 ${id}`),
    ]);
    return jsonResponse({ id, token, scopes: body.scopes, expires_at: expiresAt }, 201, { "Cache-Control": "no-store" });
  }

  if (request.method === "GET" && path === "/api/plugin-credentials") {
    const rows = await env.DB.prepare(`SELECT id, scopes, expires_at, created_at, revoked_at
      FROM plugin_credentials WHERE user_id=? ORDER BY created_at DESC`).bind(auth.user.id).all();
    return jsonResponse(rows.results);
  }

  const match = path.match(/^\/api\/plugin-credentials\/([0-9a-f-]{36})$/i);
  if (request.method === "DELETE" && match) {
    const id = match[1];
    const [audit] = await env.DB.batch([
      env.DB.prepare(`INSERT INTO audit_logs (user_id, action, target_type, target_id, details)
        SELECT ?, 'revoke_plugin_credential', 'plugin_credential', NULL, ? FROM plugin_credentials
        WHERE id=? AND user_id=? AND revoked_at IS NULL`).bind(auth.user.id, `撤销插件凭证 ${id}`, id, auth.user.id),
      env.DB.prepare(`UPDATE plugin_credentials SET revoked_at=?
        WHERE id=? AND user_id=? AND revoked_at IS NULL`).bind(Math.floor(Date.now() / 1000), id, auth.user.id),
    ]);
    if (!audit.meta.changes) return errorResponse("凭证不存在或已撤销", 404);
    return jsonResponse({ id, revoked: true });
  }

  return errorResponse("路由不存在", 404);
}

/** 仅撤销当前 JWT；其他会话和插件凭证不受影响。 */
export async function handleRevokeSession(request, env) {
  const auth = await withAuth(request, env);
  if (auth.error) return errorResponse(auth.error, auth.status);
  if (auth.credentialType === "plugin") return errorResponse("插件凭证不能撤销登录会话", 403);

  const token = extractBearerToken(request);
  const tokenHash = hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))));
  await env.DB.batch([
    env.DB.prepare(`INSERT OR IGNORE INTO revoked_session_tokens (token_hash, revoked_at) VALUES (?, ?)`)
      .bind(tokenHash, Math.floor(Date.now() / 1000)),
    env.DB.prepare(`INSERT INTO audit_logs (user_id, action, target_type, target_id, details)
      VALUES (?, 'revoke_session', 'session', NULL, '撤销当前登录会话')`).bind(auth.user.id),
  ]);
  return jsonResponse({ revoked: true });
}

function extractBearerToken(request) {
  return request.headers.get("Authorization").slice("Bearer ".length);
}
