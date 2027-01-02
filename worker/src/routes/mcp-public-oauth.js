import { withAuth } from "../middleware.js";
import { centralSessionActive } from "../auth/session-store.js";
import { requireRecentAuthentication } from "../auth/session-policy.js";

const base = "/api/mcp/public";
const metadataPath = "/.well-known/oauth-protected-resource" + base;
const scope = "history:guide";
const cookieName = "__Host-history-oauth";
const maxRequestAge = 600;
const accessTTL = 900;
const grantTTL = 7 * 86400;
const registrationTTL = 86400;
const usedRegistrationTTL = 90 * 86400;
const dynamicClientPattern = /^dcr_[0-9a-f]{64}$/;
const encoder = new TextEncoder();
const time = () => Math.floor(Date.now() / 1000);
const hex = (bytes) =>
  [...bytes].map((n) => n.toString(16).padStart(2, "0")).join("");
const random = () => hex(crypto.getRandomValues(new Uint8Array(32)));
const digest = async (value) =>
  new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
const hash = async (value) => hex(await digest(value));
const pkce = async (value) =>
  btoa(String.fromCharCode(...(await digest(value))))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
const tokenPattern = /^[0-9a-f]{64}$/;
const verifierPattern = /^[A-Za-z0-9._~-]{43,128}$/;
const challengePattern = /^[A-Za-z0-9_-]{43}$/;
const safeHeaders = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
};
function json(body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...safeHeaders,
      "Content-Type": "application/json; charset=utf-8",
      ...extra,
    },
  });
}
const err = (error, status = 400) => json({ error }, status);
// Atomic, bounded application-level rate limits. Bucket keys use registered
// clients, server-known users/grants, and fixed global keys, never a self-reported IP.
const throttled = (seconds = 60 - (time() % 60)) =>
  json({ error: "rate_limited" }, 429, {
    "Retry-After": String(seconds),
  });
async function take(env, key, limit, windowSeconds = 60) {
  const window = Math.floor(time() / windowSeconds) * windowSeconds;
  const result = await env.DB.prepare(
    `INSERT INTO mcp_oauth_rate_limits(bucket_key,window_start,used) VALUES(?,?,1)
    ON CONFLICT(bucket_key) DO UPDATE SET window_start=excluded.window_start,
    used=CASE WHEN window_start<excluded.window_start THEN 1 ELSE used+1 END
    WHERE window_start<excluded.window_start OR used<?`,
  )
    .bind(key, window, limit)
    .run();
  return result.meta.changes === 1;
}
async function admitted(env, category, key, globalLimit, localLimit) {
  return (
    (await take(env, category + ":global", globalLimit)) &&
    (await take(env, category + ":" + key, localLimit))
  );
}
// Grant revocation and its audit entry are part of one D1 transaction. Dynamic
// predicate strings below come solely from fixed internal call sites.
async function revokeGrant(env, predicate, values, reason) {
  const marker = crypto.randomUUID();
  const results = await env.DB.batch([
    env.DB.prepare(
      `UPDATE mcp_oauth_grants SET revoked_at=?,revocation_id=? WHERE revoked_at IS NULL AND (${predicate}) RETURNING id`,
    ).bind(time(), marker, ...values),
    env.DB.prepare(
      `INSERT INTO audit_logs(user_id,action,target_type,details)
      SELECT user_id,'revoke_public_oauth_grant','public_oauth',? || '；授权编号 ' || id FROM mcp_oauth_grants WHERE revocation_id=?`,
    ).bind(reason, marker),
  ]);
  return results[0]?.results?.length === 1 && results[1].meta.changes === 1;
}
function httpsURL(value) {
  try {
    const u = new URL(value);
    if (
      typeof value !== "string" ||
      u.protocol !== "https:" ||
      u.username ||
      u.password ||
      u.hash ||
      u.href !== value
    )
      return null;
    return u;
  } catch {
    return null;
  }
}
// Native-only exception to HTTPS for a loopback listener on the user's own
// device. Accept only canonical spellings, an explicit non-default port and a
// plain absolute path. URL canonicalization must not turn an alias or dot
// segment into an allowed address. No redirect probing or wildcard port.
function nativeLoopbackCallback(value) {
  if (
    typeof value !== "string" ||
    value.length > 1024 ||
    !/^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):[1-9][0-9]{0,4}\/[A-Za-z0-9._~/-]*$/.test(
      value,
    )
  )
    return null;
  try {
    const u = new URL(value);
    if (
      u.href !== value ||
      !u.port ||
      u.port === "80" ||
      u.pathname.includes("//")
    )
      return null;
    return u;
  } catch {
    return null;
  }
}
export function parsePublicMcpClientRegistry(raw) {
  let registrations;
  try {
    registrations = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!Array.isArray(registrations) || registrations.length > 100) return null;
  const clients = new Map();
  for (const client of registrations) {
    if (
      !client ||
      typeof client.id !== "string" ||
      !/^[A-Za-z0-9._~-]{1,128}$/.test(client.id) ||
      clients.has(client.id) ||
      typeof client.name !== "string" ||
      !client.name.trim() ||
      client.name.length > 80 ||
      /[\u0000-\u001f\u007f]/.test(client.name)
    )
      return null;
    const callback = httpsURL(client.redirect_uri);
    if (!callback || callback.search) return null;
    clients.set(client.id, {
      client: client.id,
      name: client.name,
      redirect: callback.href,
      callbackOrigin: callback.origin,
    });
  }
  return clients;
}
function config(env, request) {
  const issuer = env.PUBLIC_MCP_ISSUER;
  const source = httpsURL(issuer + "/");
  if (
    !source ||
    source.origin !== issuer ||
    new URL(request.url).origin !== issuer
  )
    return null;
  const clients = parsePublicMcpClientRegistry(env.PUBLIC_MCP_CLIENTS || "[]");
  if (!clients) return null;
  return {
    issuer,
    resource: issuer + base,
    clients,
    dynamicEnabled: env.PUBLIC_MCP_DCR_ENABLED === "true",
  };
}
// Public client identifiers are not credentials. Dynamic registrations are
// distinct from the independently verified static registry; names are derived
// from the actual redirect origin, not self-reported branding.
async function forClient(env, config, id) {
  const manual = config.clients.get(id);
  if (manual) return { ...config, ...manual, dynamic: false };
  if (!config.dynamicEnabled || !dynamicClientPattern.test(id || ""))
    return null;
  const row = await env.DB.prepare(
    "SELECT client_id,redirect_uri,callback_origin FROM mcp_public_dynamic_clients WHERE client_id=? AND expires_at>?",
  )
    .bind(id, time())
    .first();
  // Revalidate the stored exact URL and origin before accepting a dynamic
  // registration on every authorization, token or MCP request.
  const callback = row ? publicCallback(row.redirect_uri, config.issuer) : null;
  return row && callback && callback.origin === row.callback_origin
    ? {
        ...config,
        client: row.client_id,
        name: callback.hostname,
        redirect: callback.href,
        callbackOrigin: callback.origin,
        dynamic: true,
      }
    : null;
}
async function originAllowed(env, c, origin) {
  if (!origin || origin === c.issuer) return true;
  if ([...c.clients.values()].some((item) => item.callbackOrigin === origin))
    return true;
  if (!c.dynamicEnabled || typeof origin !== "string" || origin.length > 300)
    return false;
  const u = httpsURL(origin + "/") || nativeLoopbackCallback(origin + "/");
  if (!u || u.origin !== origin) return false;
  return Boolean(
    await env.DB.prepare(
      "SELECT client_id FROM mcp_public_dynamic_clients WHERE callback_origin=? AND expires_at>? LIMIT 1",
    )
      .bind(origin, time())
      .first(),
  );
}
function publicCallback(value, issuer) {
  // A canonical loopback callback is accepted whatever application_type the
  // client declares: some clients (e.g. desktop agents) send the OIDC default
  // "web" while registering http://localhost:<port>/callback. The callback
  // itself, not the self-declared type, decides; the registration response
  // still reports application_type "native" for loopback callbacks.
  const native = nativeLoopbackCallback(value);
  if (native) return native;
  const u = httpsURL(value);
  if (
    !u ||
    value.length > 1024 ||
    u.port ||
    u.search ||
    !/^https:\/\/[a-z0-9.-]+\/[A-Za-z0-9._~/-]*$/.test(value) ||
    u.pathname.includes("//")
  )
    return null;
  const labels = u.hostname.split(".");
  if (
    labels.length < 2 ||
    u.hostname.length > 253 ||
    !/^[a-z]{2,63}$/.test(labels.at(-1)) ||
    labels.some(
      (label) =>
        !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label) ||
        label.startsWith("xn--"),
    )
  )
    return null;
  const reserved = [
    "localhost",
    "local",
    "internal",
    "lan",
    "home",
    "test",
    "invalid",
    "onion",
    "example",
    "arpa",
    "qingran.vip",
    "qing-ran.cn",
    "15class-history.pages.dev",
    "15class-history-react-preview.pages.dev",
    new URL(issuer).hostname,
  ];
  if (
    reserved.some(
      (host) => u.hostname === host || u.hostname.endsWith("." + host),
    )
  )
    return null;
  return u;
}
function supportedValues(value, required, allowed) {
  return (
    value === undefined ||
    (Array.isArray(value) &&
      value.includes(required) &&
      new Set(value).size === value.length &&
      value.every((item) => allowed.includes(item)))
  );
}
function trustedSource(request) {
  // request.cf is Cloudflare runtime metadata, not a client-controlled header.
  // Never trust IP-looking headers on standard/synthetic/non-CF requests.
  if (!request.cf || !/^[A-Z]{3}$/.test(request.cf.colo || "")) return null;
  const value = request.headers.get("CF-Connecting-IP") || "";
  if (
    /^(?:[0-9]{1,3}\.){3}[0-9]{1,3}$/.test(value) &&
    value.split(".").every((part) => Number(part) <= 255)
  )
    return value.split(".").map(Number).join(".");
  if (!/^[0-9a-f:]{2,39}$/i.test(value) || !value.includes(":")) return null;
  try {
    // Canonicalize and aggregate IPv6 addresses to /64 so privacy addresses
    // rotating within a network cannot bypass the source limit.
    const address = new URL("https://[" + value + "]/").hostname.slice(1, -1);
    const [left, right] = address.split("::");
    const first = left ? left.split(":") : [];
    const last = right ? right.split(":") : [];
    const parts =
      right === undefined
        ? first
        : [
            ...first,
            ...Array(8 - first.length - last.length).fill("0"),
            ...last,
          ];
    if (parts.length !== 8) return null;
    return (
      parts
        .slice(0, 4)
        .map((part) => Number.parseInt(part, 16).toString(16))
        .join(":") + "::/64"
    );
  } catch {
    return null;
  }
}
async function registrationSourceDelay(request, env) {
  const source = trustedSource(request);
  if (!source) return 0; // Global, destination-origin and capacity limits still apply.
  if (typeof env.JWT_SECRET !== "string" || !env.JWT_SECRET) return 60;
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(env.JWT_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const bucket = async (windowSeconds) =>
    hex(
      new Uint8Array(
        await crypto.subtle.sign(
          "HMAC",
          key,
          encoder.encode(
            "mcp-public-registration:" +
              windowSeconds +
              ":" +
              Math.floor(time() / windowSeconds) +
              ":" +
              source,
          ),
        ),
      ),
    );
  if (!(await take(env, "registration:source-minute:" + (await bucket(60)), 8)))
    return 60 - (time() % 60);
  if (
    !(await take(
      env,
      "registration:source-day:" + (await bucket(86400)),
      40,
      86400,
    ))
  )
    return 86400 - (time() % 86400);
  return 0;
}
async function register(request, env, c) {
  if (!c.dynamicEnabled) return err("registration_disabled", 503);
  if (request.method !== "POST") return err("invalid_request", 405);
  if (
    request.headers.has("Authorization") ||
    request.headers.has("Cookie") ||
    !(request.headers.get("Content-Type") || "")
      .toLowerCase()
      .startsWith("application/json")
  )
    return err("invalid_client_metadata");
  // Reject a throttled trusted source *before* spending global capacity,
  // so a single source cannot starve other clients by flooding rejected calls.
  // Requests without a trusted source still pass the fixed global bucket.
  const sourceDelay = await registrationSourceDelay(request, env);
  if (sourceDelay) return throttled(sourceDelay);
  if (!(await take(env, "registration:global", 30))) return throttled();
  let metadata;
  try {
    const raw = await boundedText(request, 8192);
    if (raw === null) return err("invalid_client_metadata");
    metadata = JSON.parse(raw);
  } catch {
    return err("invalid_client_metadata");
  }
  if (
    !metadata ||
    typeof metadata !== "object" ||
    Array.isArray(metadata) ||
    metadata.token_endpoint_auth_method !== "none" ||
    !supportedValues(metadata.grant_types, "authorization_code", [
      "authorization_code",
      "refresh_token",
    ]) ||
    !supportedValues(metadata.response_types, "code", ["code"]) ||
    (metadata.scope !== undefined && metadata.scope !== scope) ||
    (metadata.application_type !== undefined &&
      !["web", "native"].includes(metadata.application_type)) ||
    metadata.software_statement !== undefined
  )
    return err("invalid_client_metadata");
  if (
    !Array.isArray(metadata.redirect_uris) ||
    metadata.redirect_uris.length !== 1
  )
    return err("invalid_redirect_uri");
  const callback = publicCallback(metadata.redirect_uris[0], c.issuer);
  if (!callback) return err("invalid_redirect_uri");
  // No outbound URL access, metadata retrieval, or verification by claimed
  // branding. Only the immutable exact HTTPS or native loopback destination
  // is registered; identity and loopback listener ownership are not verified.
  if (
    !(await take(
      env,
      "registration:origin:" + (await hash(callback.origin)),
      5,
    ))
  )
    return throttled();
  const now = time();
  await env.DB.batch([
    env.DB.prepare(
      "DELETE FROM mcp_oauth_rate_limits WHERE (bucket_key NOT LIKE 'registration:source-day:%' AND window_start<?) OR (bucket_key LIKE 'registration:source-day:%' AND window_start<?)",
    ).bind(now - 3600, now - 2 * 86400),
    env.DB.prepare(
      "DELETE FROM mcp_public_dynamic_clients WHERE expires_at<=?",
    ).bind(now),
    env.DB.prepare(
      `INSERT INTO mcp_public_dynamic_clients(client_id,redirect_uri,callback_origin,created_at,expires_at)
      SELECT ?,?,?,?,? WHERE (SELECT COUNT(*) FROM mcp_public_dynamic_clients)<2000
      AND (SELECT COUNT(*) FROM mcp_public_dynamic_clients WHERE callback_origin=?)<25
      ON CONFLICT(redirect_uri) DO NOTHING`,
    ).bind(
      "dcr_" + random(),
      callback.href,
      callback.origin,
      now,
      now + registrationTTL,
      callback.origin,
    ),
  ]);
  const row = await env.DB.prepare(
    "SELECT client_id,created_at,expires_at FROM mcp_public_dynamic_clients WHERE redirect_uri=? AND expires_at>?",
  )
    .bind(callback.href, now)
    .first();
  if (!row) return err("registration_capacity", 429);
  return json(
    {
      client_id: row.client_id,
      client_id_issued_at: row.created_at,
      client_name: callback.hostname,
      redirect_uris: [callback.href],
      ...(callback.protocol === "http:" ? { application_type: "native" } : {}),
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      scope,
    },
    201,
  );
}
function clientOriginAllowed(request, c) {
  const origin = request.headers.get("Origin");
  return !origin || origin === c.issuer || origin === c.callbackOrigin;
}
function uniqueParams(params) {
  for (const key of params.keys())
    if (params.getAll(key).length !== 1) return false;
  return true;
}
function exactKeys(params, allowed) {
  return (
    uniqueParams(params) &&
    [...params.keys()].every((key) => allowed.includes(key))
  );
}
function safeState(value) {
  return (
    typeof value === "string" &&
    value.length >= 1 &&
    value.length <= 1024 &&
    !/[\u0000-\u001f\u007f]/.test(value)
  );
}
function cookieValue(request) {
  const values = (request.headers.get("Cookie") || "")
    .split(";")
    .map((s) => s.trim())
    .filter((s) => s.startsWith(cookieName + "="));
  if (values.length !== 1) return null;
  const value = values[0].slice(cookieName.length + 1);
  return tokenPattern.test(value) ? value : null;
}
const cookie = (value, age) =>
  cookieName +
  "=" +
  value +
  "; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=" +
  age;

async function session(request, env, allowVerifiedCookie = false) {
  const authorization = request.headers.get("Authorization") || "";
  const cookieSession = allowVerifiedCookie && !authorization;
  if (
    !cookieSession &&
    (!authorization.startsWith("Bearer ") ||
      authorization.startsWith("Bearer hpc_"))
  )
    return null;
  const auth = await withAuth(request, env);
  if (
    auth.error ||
    auth.credentialType === "plugin" ||
    (cookieSession && auth.credentialType !== "interactive")
  )
    return null;
  const active = await env.DB.prepare(
    "SELECT id FROM users WHERE id=? AND is_active=1 AND deleted_at IS NULL",
  )
    .bind(auth.user.id)
    .first();
  return active ? auth : null;
}

async function authorize(request, env, c) {
  if (request.method !== "GET") return err("invalid_request", 405);
  const p = new URL(request.url).searchParams;
  c = await forClient(env, c, p.get("client_id"));
  if (!c) return err("invalid_client");
  if (
    !exactKeys(p, [
      "response_type",
      "client_id",
      "redirect_uri",
      "resource",
      "scope",
      "state",
      "code_challenge",
      "code_challenge_method",
    ]) ||
    p.get("response_type") !== "code" ||
    p.get("client_id") !== c.client ||
    p.get("redirect_uri") !== c.redirect ||
    p.get("resource") !== c.resource ||
    p.get("scope") !== scope ||
    !safeState(p.get("state")) ||
    p.get("code_challenge_method") !== "S256" ||
    !challengePattern.test(p.get("code_challenge") || "")
  )
    return err("invalid_request");
  if (!(await admitted(env, "authorize", "client:" + c.client, 120, 30)))
    return throttled();
  const id = random(),
    browser = random(),
    now = time();
  await env.DB.batch([
    env.DB.prepare(
      "DELETE FROM mcp_oauth_rate_limits WHERE (bucket_key NOT LIKE 'registration:source-day:%' AND window_start<?) OR (bucket_key LIKE 'registration:source-day:%' AND window_start<?)",
    ).bind(now - 3600, now - 2 * 86400),
    env.DB.prepare(
      "DELETE FROM mcp_oauth_used_refresh WHERE grant_id IN (SELECT id FROM mcp_oauth_grants WHERE expires_at<=?)",
    ).bind(now),
    env.DB.prepare(
      "DELETE FROM mcp_oauth_requests WHERE expires_at<=? AND (code_expires_at IS NULL OR code_expires_at<=?)",
    ).bind(now, now),
    env.DB.prepare(
      `INSERT INTO mcp_oauth_requests(request_hash,browser_hash,client_id,redirect_uri,resource,scope,state,challenge,expires_at)
      VALUES(?,?,?,?,?,?,?,?,?)`,
    ).bind(
      await hash(id),
      await hash(browser),
      c.client,
      c.redirect,
      c.resource,
      scope,
      p.get("state"),
      p.get("code_challenge"),
      now + maxRequestAge,
    ),
  ]);
  return new Response(null, {
    status: 303,
    headers: {
      ...safeHeaders,
      Location: c.issuer + "/authorize-agent?request=" + id,
      "Set-Cookie": cookie(browser, maxRequestAge),
    },
  });
}

async function consent(request, env, c, id) {
  if (!["GET", "POST"].includes(request.method))
    return err("invalid_request", 405);
  // The existing verified browser-session path is limited to this consent
  // transaction; unified decisions additionally need a purpose-bound recent proof.
  const unifiedDecision =
    request.method === "POST" && (await centralSessionActive(env));
  const auth = await session(
    request,
    env,
    request.method === "GET" || unifiedDecision,
  );
  const user = auth?.user;
  if (!user) return err("login_required", 401);
  if (!(await admitted(env, "consent", "user:" + user.id, 300, 60)))
    return throttled();
  const browser = cookieValue(request);
  if (!browser) return err("invalid_browser", 403);
  const idHash = await hash(id),
    browserHash = await hash(browser),
    now = time();
  const row = await env.DB.prepare(
    "SELECT * FROM mcp_oauth_requests WHERE request_hash=? AND browser_hash=?",
  )
    .bind(idHash, browserHash)
    .first();
  if (!row) return err("invalid_browser", 403);
  if (row.expires_at <= now || row.resolved_at !== null)
    return err("expired_request", 410);
  c = await forClient(env, c, row.client_id);
  if (
    !c ||
    row.client_id !== c.client ||
    row.redirect_uri !== c.redirect ||
    row.resource !== c.resource ||
    row.scope !== scope
  )
    return err("invalid_request", 403);
  if (row.user_id !== null && row.user_id !== user.id)
    return err("account_changed", 403);
  if (request.method === "GET") {
    const claimed = await env.DB.prepare(
      `UPDATE mcp_oauth_requests SET user_id=? WHERE request_hash=? AND browser_hash=? AND expires_at>? AND resolved_at IS NULL AND (user_id IS NULL OR user_id=?)`,
    )
      .bind(user.id, idHash, browserHash, now, user.id)
      .run();
    if (claimed.meta.changes !== 1) return err("invalid_request", 403);
    return json({
      client_name: c.name,
      scope,
      expires_at: row.expires_at,
      redirect_origin: c.callbackOrigin,
      ...((await centralSessionActive(env))
        ? { recent_confirmation_required: true }
        : {}),
      ...(c.dynamic ? { self_registered: true, redirect_uri: c.redirect } : {}),
    });
  }
  if (request.headers.get("Origin") !== c.issuer || row.user_id !== user.id)
    return err("invalid_origin", 403);
  let body;
  try {
    const raw = await boundedText(request, 256);
    if (raw === null) return err("invalid_request");
    body = JSON.parse(raw);
  } catch {
    return err("invalid_request");
  }
  if (
    !body ||
    typeof body !== "object" ||
    Object.keys(body).length !== 1 ||
    typeof body.approve !== "boolean"
  )
    return err("invalid_request");
  let recentGate = "";
  let recentArgs = [];
  if (unifiedDecision) {
    const recent = await requireRecentAuthentication(
      request,
      env,
      "mcp_authorization",
    );
    if (
      recent.error ||
      !auth.session ||
      recent.session.id !== auth.session.id ||
      recent.user.id !== user.id
    ) {
      return json(
        {
          error: "授权决定需要近期身份确认",
          code: "REAUTH_REQUIRED",
          purpose: "mcp_authorization",
        },
        401,
      );
    }
    // Bind the same proof and account state to the existing atomic decision,
    // using the same assurance conditions as formal publication.
    recentGate = ` AND EXISTS(SELECT 1 FROM auth_sessions s JOIN users u ON u.id=s.user_id WHERE s.id=? AND u.id=? AND u.is_active=1 AND u.deleted_at IS NULL AND s.session_epoch=u.session_epoch AND u.session_epoch=? AND u.role=? AND s.revoked_at IS NULL AND s.expires_at>CAST(strftime('%s','now') AS INTEGER) AND s.idle_expires_at>CAST(strftime('%s','now') AS INTEGER) AND s.assurance=? AND s.recent_auth_purpose='mcp_authorization' AND s.recent_auth_at=? AND s.recent_auth_at>=CAST(strftime('%s','now') AS INTEGER)-300 AND s.recent_auth_assurance=? AND (?=0 OR u.role='user' OR (s.assurance='phishing_resistant' AND s.recent_auth_assurance='phishing_resistant')) AND ((s.assurance<>'single' AND s.recent_auth_assurance<>'single') OR NOT EXISTS(SELECT 1 FROM auth_totp WHERE user_id=u.id AND revoked_at IS NULL)))`;
    recentArgs = [
      recent.session.id,
      recent.user.id,
      recent.user.session_epoch,
      recent.user.role,
      recent.session.assurance,
      recent.session.recentAuthAt,
      recent.session.recentAuthAssurance,
      Number(env.AUTH_REQUIRE_STAFF_STRONG_AUTH === "true"),
    ];
  }
  const code = random();
  const codeHash = body.approve ? await hash(code) : null;
  const resolved = await env.DB.prepare(
    `UPDATE mcp_oauth_requests SET resolved_at=?,code_hash=?,code_expires_at=?
      WHERE request_hash=? AND browser_hash=? AND user_id=? AND expires_at>? AND resolved_at IS NULL
      AND EXISTS(SELECT 1 FROM users WHERE id=? AND is_active=1 AND deleted_at IS NULL)${recentGate}`,
  )
    .bind(
      now,
      codeHash,
      body.approve ? now + 120 : null,
      idHash,
      browserHash,
      user.id,
      now,
      user.id,
      ...recentArgs,
    )
    .run();
  if (resolved.meta.changes !== 1) return err("expired_request", 410);
  const callback = new URL(c.redirect);
  callback.searchParams.set(
    body.approve ? "code" : "error",
    body.approve ? code : "access_denied",
  );
  callback.searchParams.set("state", row.state);
  callback.searchParams.set("iss", c.issuer);
  return json({ redirect: callback.href }, 200, {
    "Set-Cookie": cookie("", 0),
  });
}

function issued(access, refresh, expiresIn = accessTTL) {
  return json({
    access_token: access,
    token_type: "Bearer",
    expires_in: expiresIn,
    refresh_token: refresh,
    scope,
  });
}
async function boundedText(request, max) {
  const declared = Number(request.headers.get("Content-Length") || "0");
  if (declared > max || !request.body) return null;
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let total = 0,
    text = "";
  try {
    while (true) {
      const item = await reader.read();
      if (item.done) break;
      total += item.value.length;
      if (total > max) {
        await reader.cancel();
        return null;
      }
      text += decoder.decode(item.value, { stream: true });
    }
    return text + decoder.decode();
  } catch {
    return null;
  }
}
async function form(request) {
  if (
    !(request.headers.get("Content-Type") || "")
      .toLowerCase()
      .startsWith("application/x-www-form-urlencoded")
  )
    return null;
  const body = await boundedText(request, 8192);
  return body === null ? null : new URLSearchParams(body);
}
async function tokenEndpoint(request, env, c) {
  if (request.method !== "POST") return err("invalid_request", 405);
  const p = await form(request);
  c = await forClient(env, c, p?.get("client_id"));
  if (!c) return err("invalid_client");
  if (!clientOriginAllowed(request, c)) return err("invalid_origin", 403);
  if (
    !p ||
    !uniqueParams(p) ||
    p.get("client_id") !== c.client ||
    p.get("resource") !== c.resource ||
    request.headers.has("Authorization")
  )
    return err("invalid_client");
  if (!(await admitted(env, "token", "client:" + c.client, 600, 120)))
    return throttled();
  const now = time(),
    access = "hoa_" + random(),
    refresh = "hor_" + random();
  const accessHash = await hash(access),
    refreshHash = await hash(refresh);
  if (p.get("grant_type") === "authorization_code") {
    if (
      !exactKeys(p, [
        "grant_type",
        "client_id",
        "resource",
        "code",
        "redirect_uri",
        "code_verifier",
      ]) ||
      p.get("redirect_uri") !== c.redirect ||
      !tokenPattern.test(p.get("code") || "") ||
      !verifierPattern.test(p.get("code_verifier") || "")
    )
      return err("invalid_grant");
    const codeHash = await hash(p.get("code")),
      challenge = await pkce(p.get("code_verifier")),
      id = crypto.randomUUID();
    const results = await env.DB.batch([
      env.DB.prepare(
        `UPDATE mcp_oauth_requests SET consumed_grant=? WHERE code_hash=? AND code_expires_at>?
        AND consumed_grant IS NULL AND challenge=? AND client_id=? AND redirect_uri=? AND resource=? AND scope=?
        AND EXISTS(SELECT 1 FROM users WHERE id=mcp_oauth_requests.user_id AND is_active=1 AND deleted_at IS NULL)`,
      ).bind(
        id,
        codeHash,
        now,
        challenge,
        c.client,
        c.redirect,
        c.resource,
        scope,
      ),
      env.DB.prepare(
        `INSERT INTO mcp_oauth_grants(id,user_id,client_id,redirect_uri,resource,scope,access_hash,refresh_hash,access_expires_at,expires_at,created_at,updated_at)
        SELECT ?,user_id,client_id,redirect_uri,resource,scope,?,?,?,?,?,? FROM mcp_oauth_requests WHERE code_hash=? AND consumed_grant=? RETURNING id`,
      ).bind(
        id,
        accessHash,
        refreshHash,
        now + accessTTL,
        now + grantTTL,
        now,
        now,
        codeHash,
        id,
      ),
      env.DB.prepare(
        `INSERT INTO audit_logs(user_id,action,target_type,details) SELECT user_id,'create_public_oauth_grant','public_oauth','通过站内确认公开插件授权；授权编号 ' || id FROM mcp_oauth_grants WHERE id=?`,
      ).bind(id),
      ...(c.dynamic
        ? [
            env.DB.prepare(
              `UPDATE mcp_public_dynamic_clients SET expires_at=?
        WHERE client_id=? AND redirect_uri=? AND EXISTS(SELECT 1 FROM mcp_oauth_grants WHERE id=? AND client_id=?)`,
            ).bind(
              now + usedRegistrationTTL,
              c.client,
              c.redirect,
              id,
              c.client,
            ),
          ]
        : []),
    ]);
    return results[0].meta.changes === 1 && results[1]?.results?.length === 1
      ? issued(access, refresh)
      : err("invalid_grant");
  }
  if (p.get("grant_type") === "refresh_token") {
    if (
      !exactKeys(p, ["grant_type", "client_id", "resource", "refresh_token"]) ||
      !/^hor_[0-9a-f]{64}$/.test(p.get("refresh_token") || "")
    )
      return err("invalid_grant");
    const oldHash = await hash(p.get("refresh_token"));
    // Replay revokes only its original family and never another grant.
    const replay = await env.DB.prepare(
      `SELECT grant_id FROM mcp_oauth_used_refresh u JOIN mcp_oauth_grants g ON g.id=u.grant_id
      WHERE u.token_hash=? AND g.client_id=? AND g.resource=?`,
    )
      .bind(oldHash, c.client, c.resource)
      .first();
    if (replay) {
      await revokeGrant(env, "id=?", [replay.grant_id], "刷新凭证重放");
      return err("invalid_grant");
    }
    const results = await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO mcp_oauth_used_refresh(token_hash,grant_id) SELECT refresh_hash,id FROM mcp_oauth_grants
        WHERE refresh_hash=? AND client_id=? AND redirect_uri=? AND resource=? AND scope=? AND revoked_at IS NULL AND expires_at>?
        AND EXISTS(SELECT 1 FROM users WHERE id=mcp_oauth_grants.user_id AND is_active=1 AND deleted_at IS NULL)`,
      ).bind(oldHash, c.client, c.redirect, c.resource, scope, now),
      env.DB.prepare(
        `UPDATE mcp_oauth_grants SET access_hash=?,refresh_hash=?,access_expires_at=MIN(expires_at,?),updated_at=?
        WHERE refresh_hash=? AND client_id=? AND redirect_uri=? AND resource=? AND scope=? AND revoked_at IS NULL AND expires_at>?
        AND EXISTS(SELECT 1 FROM mcp_oauth_used_refresh WHERE token_hash=? AND grant_id=mcp_oauth_grants.id)`,
      ).bind(
        accessHash,
        refreshHash,
        now + accessTTL,
        now,
        oldHash,
        c.client,
        c.redirect,
        c.resource,
        scope,
        now,
        oldHash,
      ),
    ]);
    if (results[0].meta.changes === 1 && results[1].meta.changes === 1) {
      const active = await env.DB.prepare(
        "SELECT access_expires_at FROM mcp_oauth_grants WHERE access_hash=? AND revoked_at IS NULL",
      )
        .bind(accessHash)
        .first();
      return active
        ? issued(
            access,
            refresh,
            Math.max(0, active.access_expires_at - time()),
          )
        : err("invalid_grant");
    }
    // A concurrent exchange may already have rotated this token.
    await revokeGrant(
      env,
      "id IN (SELECT grant_id FROM mcp_oauth_used_refresh WHERE token_hash=?) AND client_id=? AND resource=?",
      [oldHash, c.client, c.resource],
      "刷新凭证并发重放",
    );
    return err("invalid_grant");
  }
  return err("unsupported_grant_type");
}

async function revoke(request, env, c) {
  if (request.method !== "POST") return err("invalid_request", 405);
  const p = await form(request);
  c = await forClient(env, c, p?.get("client_id"));
  if (!c) return err("invalid_client");
  if (!clientOriginAllowed(request, c)) return err("invalid_origin", 403);
  if (
    !p ||
    !exactKeys(p, ["client_id", "token", "token_type_hint"]) ||
    p.get("client_id") !== c.client
  )
    return err("invalid_client");
  if (!(await admitted(env, "revoke", "client:" + c.client, 300, 60)))
    return throttled();
  const token = p.get("token") || "";
  if (/^ho[ar]_[0-9a-f]{64}$/.test(token)) {
    const digest = await hash(token);
    await revokeGrant(
      env,
      "client_id=? AND resource=? AND (access_hash=? OR refresh_hash=?)",
      [c.client, c.resource, digest, digest],
      "客户端撤销授权",
    );
  }
  return json({});
}
async function management(request, env, c, id) {
  // Allow the owner to list or withdraw existing grants using a verified website session.
  const auth = await session(
    request,
    env,
    (!id && request.method === "GET") ||
      (Boolean(id) && request.method === "DELETE"),
  );
  const user = auth?.user;
  if (!user) return err("login_required", 401);
  if (!(await admitted(env, "management", "user:" + user.id, 600, 120)))
    return throttled();
  if (!id && request.method === "GET") {
    const result = await env.DB.prepare(
      `SELECT id,client_id,redirect_uri,scope,created_at,expires_at,updated_at,revoked_at FROM mcp_oauth_grants
      WHERE user_id=? AND resource=? ORDER BY created_at DESC`,
    )
      .bind(user.id, c.resource)
      .all();
    const registered = c.dynamicEnabled
      ? await env.DB.prepare(
          `SELECT DISTINCT d.client_id,d.callback_origin,d.redirect_uri FROM mcp_public_dynamic_clients d
      JOIN mcp_oauth_grants g ON g.client_id=d.client_id WHERE g.user_id=? AND g.resource=? AND d.expires_at>?`,
        )
          .bind(user.id, c.resource, time())
          .all()
      : { results: [] };
    const dynamic = new Map(
      registered.results.map((row) => [
        row.client_id,
        {
          name: new URL(row.callback_origin).hostname,
          redirect: row.redirect_uri,
          dynamic: true,
        },
      ]),
    );
    const grants = result.results.map((r) => {
      const client = c.clients.get(r.client_id) || dynamic.get(r.client_id);
      return {
        id: r.id,
        client_name: client?.name || "已停用客户端",
        scope: r.scope,
        created_at: r.created_at,
        expires_at: r.expires_at,
        updated_at: r.updated_at,
        revoked: r.revoked_at !== null,
        client_available: client?.redirect === r.redirect_uri,
        ...(client?.dynamic ? { self_registered: true } : {}),
      };
    });
    return json({ enabled: c.clients.size > 0 || c.dynamicEnabled, grants });
  }
  if (!id || request.method !== "DELETE") return err("invalid_request", 405);
  if (request.headers.get("Origin") !== c.issuer)
    return err("invalid_origin", 403);
  // Recheck a verified website session in the same transaction as owner revocation.
  // Preserve the existing bearer path and all grant ownership and resource predicates.
  const interactive = auth.credentialType === "interactive";
  const checkedAt = time();
  const revoked = await revokeGrant(
    env,
    "id=? AND user_id=? AND resource=?" +
      (interactive
        ? " AND EXISTS (SELECT 1 FROM auth_sessions s JOIN users u ON u.id=s.user_id WHERE s.id=? AND s.user_id=? AND s.revoked_at IS NULL AND s.expires_at>? AND s.idle_expires_at>? AND s.session_epoch=u.session_epoch AND u.is_active=1 AND u.deleted_at IS NULL)"
        : ""),
    [
      id,
      user.id,
      c.resource,
      ...(interactive ? [auth.session.id, user.id, checkedAt, checkedAt] : []),
    ],
    "账户所有者撤销授权",
  );
  if (!revoked) return err("grant_not_found", 404);
  return json({ revoked: true });
}

const sections = {
  home: "/",
  my_biography: "/editorial?own=1&tab=biography",
  guide: "/guide",
  contribution: "/contribute",
  account: "/account",
  submit: "/submit",
  editorial: "/editorial?own=1",
  principles: "/principle",
  administration: "/admin",
  review: "/admin?tab=review",
  roster: "/admin?tab=roster",
  staff: "/admin?tab=users",
  records: "/admin?tab=records",
  committee: "/admin?tab=committee",
  announcements: "/announcements",
  documents: "/announcements/documents",
  publication_notices: "/account",
  announcement_management: "/admin?tab=announcements",
  document_management: "/admin?tab=documents",
  access: "/admin?tab=access",
  drafts: "/admin?tab=drafts",
  materials: "/admin?tab=materials",
  characters: "/admin?tab=characters",
  biographies: "/admin?tab=biography",
  timeline: "/admin?tab=timeline",
  topics: "/admin?tab=topics",
  commemorations: "/admin?tab=commemorations",
  logs: "/admin?tab=logs",
  system: "/admin?tab=system",
};
const readOnly = {
  readOnlyHint: true,
  destructiveHint: false,
  openWorldHint: false,
  idempotentHint: true,
};
const object = { type: "object", properties: {}, additionalProperties: false };
const tools = [
  {
    name: "get_connection_status",
    title: "连接状态",
    description: "核实当前站内授权是否有效；不返回账户标识或个人资料。",
    inputSchema: object,
    annotations: readOnly,
  },
  {
    name: "get_history_site_guide",
    title: "班史使用指南",
    description:
      "提供编纂、投稿、查阅、授权设置的流程和正式入口；不返回史料正文或人物信息。",
    inputSchema: object,
    annotations: readOnly,
  },
  {
    name: "get_event_format",
    title: "史事编纂格式",
    description: "提供官方编纂字段的非个人资料说明，不返回真实范例。",
    inputSchema: object,
    annotations: readOnly,
  },
  {
    name: "get_editorial_guidelines",
    title: "班史编纂原则",
    description:
      "读取已公开的编纂原则、叙事风格和史料真实性要求的无个人信息摘要。",
    inputSchema: object,
    annotations: readOnly,
  },
  {
    name: "get_archive_taxonomy",
    title: "档案公开分类与字段枚举",
    description:
      "读取现行学期、正史外史戏史及审稿状态枚举；不返回任何档案或账号实际状态。",
    inputSchema: object,
    annotations: readOnly,
  },
  {
    name: "get_submission_workflow",
    title: "投稿及审核流程",
    description:
      "读取站点公开投稿说明及审稿业务流程；不读取个人投稿、联系方式或审核意见。",
    inputSchema: object,
    annotations: readOnly,
  },
  {
    name: "get_public_archive_summary",
    title: "公开档案数量概览",
    description:
      "只提供无需登录即可访问的已审核档案总量的五条区间；不含个人、标题、日期、分类或逐条记录。",
    inputSchema: object,
    annotations: readOnly,
  },
  {
    name: "open_history_section",
    title: "打开班史业务入口",
    description:
      "在站内安全完成投稿、编辑、账户或指南操作；仅返回固定站内入口，不代用户访问或修改资料。",
    inputSchema: {
      type: "object",
      properties: { section: { type: "string", enum: Object.keys(sections) } },
      required: ["section"],
      additionalProperties: false,
    },
    annotations: readOnly,
  },
];
const rpcError = (id, code, message) =>
  json({ jsonrpc: "2.0", id, error: { code, message } });
async function mcp(request, env, c) {
  const origin = request.headers.get("Origin");
  if (!(await originAllowed(env, c, origin))) return err("invalid_origin", 403);
  const header = request.headers.get("Authorization") || "";
  const challenge =
    'Bearer resource_metadata="' +
    c.issuer +
    metadataPath +
    '", scope="' +
    scope +
    '"';
  if (
    (!c.clients.size && !c.dynamicEnabled) ||
    !/^Bearer hoa_[0-9a-f]{64}$/.test(header)
  )
    return json({ error: "invalid_token" }, 401, {
      "WWW-Authenticate": challenge,
    });
  if (!(await take(env, "mcp:presented-bearer:global", 1800)))
    return throttled();
  const now = time();
  const grant = await env.DB.prepare(
    `SELECT g.id,g.client_id,g.redirect_uri FROM mcp_oauth_grants g JOIN users u ON u.id=g.user_id WHERE g.access_hash=?
    AND g.resource=? AND g.scope=? AND g.revoked_at IS NULL AND g.access_expires_at>? AND g.expires_at>? AND u.is_active=1 AND u.deleted_at IS NULL`,
  )
    .bind(await hash(header.slice(7)), c.resource, scope, now, now)
    .first();
  const registration = grant && (await forClient(env, c, grant.client_id));
  if (!registration || registration.redirect !== grant.redirect_uri)
    return json({ error: "invalid_token" }, 401, {
      "WWW-Authenticate": challenge,
    });
  if (origin && origin !== c.issuer && origin !== registration.callbackOrigin)
    return err("invalid_origin", 403);
  if (!(await admitted(env, "mcp", "grant:" + grant.id, 1200, 120)))
    return throttled();
  if (request.method !== "POST")
    return new Response(null, {
      status: 405,
      headers: { ...safeHeaders, Allow: "POST" },
    });
  if (
    !(request.headers.get("Content-Type") || "").startsWith("application/json")
  )
    return err("invalid_request", 415);
  const version = request.headers.get("MCP-Protocol-Version");
  if (version && !["2025-11-25", "2025-06-18"].includes(version))
    return err("unsupported_protocol_version", 400);
  const text = await boundedText(request, 32768);
  if (text === null) return err("invalid_request", 413);
  let q;
  try {
    q = JSON.parse(text);
  } catch {
    return rpcError(null, -32700, "Parse error");
  }
  if (
    !q ||
    q.jsonrpc !== "2.0" ||
    typeof q.method !== "string" ||
    !["string", "number", "undefined"].includes(typeof q.id)
  )
    return rpcError(null, -32600, "Invalid request");
  if (q.id === undefined)
    return new Response(null, { status: 202, headers: safeHeaders });
  let result;
  if (q.method === "initialize") {
    const versions = ["2025-11-25", "2025-06-18"];
    const version = versions.includes(q.params?.protocolVersion)
      ? q.params.protocolVersion
      : "2025-11-25";
    result = {
      protocolVersion: version,
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: "15class-history-public", version: "0.1.0" },
    };
  } else if (q.method === "ping") result = {};
  else if (q.method === "tools/list") result = { tools };
  else if (q.method === "tools/call") {
    const name = q.params?.name,
      args = q.params?.arguments ?? {};
    if (!args || typeof args !== "object" || Array.isArray(args))
      return rpcError(q.id, -32602, "Invalid arguments");
    if (name !== "open_history_section" && Object.keys(args).length)
      return rpcError(q.id, -32602, "Invalid arguments");
    let data;
    if (name === "get_connection_status")
      data = { connected: true, scope, manage_url: c.issuer + "/account" };
    else if (name === "get_history_site_guide")
      data = {
        read: c.issuer + "/",
        guide: c.issuer + "/guide",
        principles: c.issuer + "/principle",
        submit: c.issuer + "/submit",
        editorial: c.issuer + "/editorial?own=1",
        authorization: c.issuer + "/account",
        connection_guide: c.issuer + "/mcp-connect",
        announcements: c.issuer + "/announcements",
        documents: c.issuer + "/announcements/documents",
        publication_notices: c.issuer + "/account",
        instructions:
          "先登录班史网站，再在站内按现有权限查阅、投稿或编纂；具体史料与个人资料不返回给公开插件。",
      };
    else if (name === "get_event_format")
      data = {
        fields: [
          "title",
          "grade",
          "date",
          "type",
          "content",
          "honorific",
          "notes",
        ],
        types: ["zhengshi", "waishi", "xishi"],
        guide: c.issuer + "/guide",
        principles: c.issuer + "/principle",
        note: "具体校验、人物及访问等级通过站内编纂界面处理。本工具不读取真实范例或人物资料。",
      };
    else if (name === "get_editorial_guidelines")
      data = {
        source:
          "https://github.com/qingranawa/15class-history/blob/main/docs/project-knowledge/editorial-governance.md",
        principles: [
          "以可核验事实为基础；不虚构时间、人物、言论或结果，存疑需注明。",
          "对荣誉、挫折与日常生活均据实记载，选择具代表性、纪念性或历史意义的事件。",
          "尊重人格、隐私和名誉；敏感或可能造成现实困扰的材料审慎处理，不必要者不收录。",
          "区分真实史料与文学演绎；修辞不得改变核心事实，不伪造直接引语。",
          "史事分类按内容性质，发现错误及时订正、保留必要修订，遵循投稿、审核与发布流程。",
        ],
        writing: [
          "以浅近文言、半文半白或现代白话自然叙事。",
          "标题简明，交代实际经过与必要背景，篇幅服从史料。",
          "史评可按需要单独写，避免重复正文、机械套话或不实推测。",
        ],
        formatting: [
          "[b]加粗[/b]",
          "[l]斜体[/l]",
          "[=]居中[/=]",
          "[poem]诗歌[/poem]",
        ],
        private_form: c.issuer + "/submit",
        principles_url: c.issuer + "/principle",
      };
    else if (name === "get_archive_taxonomy")
      data = {
        semesters: ["七上", "七下", "八上", "八下", "九上", "九下"],
        categories: [
          {
            value: "zhengshi",
            label: "正史",
            description: "班级正式历史事件记录",
          },
          {
            value: "waishi",
            label: "外史",
            description: "班级非正式或课外事件记录",
          },
          {
            value: "xishi",
            label: "戏史",
            description: "搞笑或戏剧性事件记录",
          },
        ],
        workflow_statuses: [
          { value: "draft", label: "草稿" },
          { value: "pending_review", label: "待审核" },
          { value: "approved", label: "已审核通过" },
          { value: "rejected", label: "未通过" },
        ],
        note: "这些是公开的规范枚举，不代表任何具体档案的状态，也不授予实际访问权限。",
      };
    else if (name === "get_submission_workflow")
      data = {
        source: c.issuer + "/contribute",
        contribution_steps: [
          "登录班史网站。",
          "在投稿页填写标题及正文，按公开要求确保真实性。",
          "提交后在账户页查看投稿及采纳反馈。",
        ],
        editorial_steps: [
          "执书委员整理素材。",
          "具相应权限的执笔委员编写稿件并提交审核。",
          "具相应权限的审定委员处理审核；发布由现有流程控制。",
        ],
        privacy:
          "涉及人物或真实史料的内容请直接在网站填写，不通过公开 Agent 传输。",
        submit: c.issuer + "/submit",
        account: c.issuer + "/account",
      };
    else if (name === "get_public_archive_summary") {
      const row = await env.DB.prepare(
        "SELECT COUNT(*) AS total FROM records WHERE status='approved' AND access_level=0",
      ).first();
      const lower = Math.floor(Number(row.total) / 5) * 5;
      data = {
        published_public_count_range: [lower, lower + 4],
        method: "已审核且零级公开访问档案的五条数量区间，不返回明细。",
      };
    } else if (
      name === "open_history_section" &&
      Object.keys(args).length === 1 &&
      typeof args.section === "string" &&
      Object.hasOwn(sections, args.section)
    ) {
      data = {
        url: c.issuer + sections[args.section],
        note: "请在班史网站内完成操作；登录与权限要求不变。",
      };
    } else return rpcError(q.id, -32602, "Unknown tool or arguments");
    result = {
      content: [{ type: "text", text: JSON.stringify(data) }],
      structuredContent: data,
    };
  } else return rpcError(q.id, -32601, "Method not found");
  return json({ jsonrpc: "2.0", id: q.id, result });
}

export function isPublicMcpPath(path) {
  return (
    path === base ||
    path.startsWith(base + "/") ||
    [
      metadataPath,
      "/.well-known/oauth-protected-resource",
      "/.well-known/oauth-authorization-server",
    ].includes(path)
  );
}
async function dispatchPublicMcp(request, env, path) {
  const c = config(env, request);
  if (!c) return err("public_oauth_not_configured", 503);
  if (
    !c.clients.size &&
    !c.dynamicEnabled &&
    path !== base &&
    path !== base + "/register" &&
    !path.startsWith("/.well-known/") &&
    !path.startsWith(base + "/grants")
  )
    return err("public_oauth_no_registered_clients", 503);
  if (
    path === metadataPath ||
    path === "/.well-known/oauth-protected-resource"
  ) {
    return request.method === "GET"
      ? json({
          resource: c.resource,
          authorization_servers: [c.issuer],
          resource_documentation: c.issuer + "/mcp-connect",
          scopes_supported: [scope],
          bearer_methods_supported: ["header"],
        })
      : err("invalid_request", 405);
  }
  if (path === "/.well-known/oauth-authorization-server") {
    return request.method === "GET"
      ? json({
          issuer: c.issuer,
          service_documentation: c.issuer + "/mcp-connect",
          authorization_endpoint: c.issuer + base + "/authorize",
          token_endpoint: c.issuer + base + "/token",
          revocation_endpoint: c.issuer + base + "/revoke",
          ...(c.dynamicEnabled
            ? { registration_endpoint: c.issuer + base + "/register" }
            : {}),
          response_types_supported: ["code"],
          grant_types_supported: ["authorization_code", "refresh_token"],
          token_endpoint_auth_methods_supported: ["none"],
          revocation_endpoint_auth_methods_supported: ["none"],
          code_challenge_methods_supported: ["S256"],
          scopes_supported: [scope],
          authorization_response_iss_parameter_supported: true,
        })
      : err("invalid_request", 405);
  }
  if (path === base) return mcp(request, env, c);
  if (path === base + "/register") return register(request, env, c);
  if (path === base + "/authorize") return authorize(request, env, c);
  if (path === base + "/token") return tokenEndpoint(request, env, c);
  if (path === base + "/revoke") return revoke(request, env, c);
  const requestId = path.match(
    /^\/api\/mcp\/public\/consent\/([0-9a-f]{64})$/,
  )?.[1];
  if (requestId) return consent(request, env, c, requestId);
  const grantId = path.match(
    /^\/api\/mcp\/public\/grants\/([0-9a-f-]{36})$/,
  )?.[1];
  if (path === base + "/grants" || grantId)
    return management(request, env, c, grantId);
  return err("not_found", 404);
}

export async function handlePublicMcp(request, env, path) {
  const c = config(env, request);
  if (!c) return err("public_oauth_not_configured", 503);
  if (
    !c.clients.size &&
    !c.dynamicEnabled &&
    path !== base &&
    path !== base + "/register" &&
    !path.startsWith("/.well-known/") &&
    !path.startsWith(base + "/grants")
  )
    return err("public_oauth_no_registered_clients", 503);
  try {
    const origin = request.headers.get("Origin");
    const metadata = path.startsWith("/.well-known/");
    const transport = [base, base + "/token", base + "/revoke"].includes(path);
    const registration = path === base + "/register" && c.dynamicEnabled;
    // Metadata and public client registration reveal no user or token data.
    // Credentialed CORS is never enabled.
    const allowed =
      transport && origin && (await originAllowed(env, c, origin));
    const crossOrigin =
      metadata || registration ? "*" : transport && allowed ? origin : null;
    if (transport && origin && !allowed) return err("invalid_origin", 403);
    const cors = crossOrigin
      ? {
          "Access-Control-Allow-Origin": crossOrigin,
          Vary: "Origin",
          "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
          "Access-Control-Allow-Headers":
            "Authorization, Content-Type, MCP-Protocol-Version",
          "Access-Control-Expose-Headers": "WWW-Authenticate",
        }
      : {};
    if (request.method === "OPTIONS")
      return crossOrigin
        ? new Response(null, {
            status: 204,
            headers: { ...safeHeaders, ...cors },
          })
        : err("invalid_origin", 403);
    const response = await dispatchPublicMcp(request, env, path);
    if (!crossOrigin) return response;
    const headers = new Headers(response.headers);
    for (const [key, value] of Object.entries(cors)) headers.set(key, value);
    return new Response(response.body, { status: response.status, headers });
  } catch {
    // Intentionally omit exception text, request bodies and authorization material.
    return err("server_error", 500);
  }
}
