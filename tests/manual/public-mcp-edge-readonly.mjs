// Opt-in read-only production smoke. No credentials, writes, registration,
// login or OAuth authorization. Do not add authenticated or POST probes here.
import { pathToFileURL } from "node:url";

const issuer = "https://history.qingran.vip";
const base = "/api/mcp/public";
const resource = issuer + base;
const protectedPath = "/.well-known/oauth-protected-resource" + base;
const serverPath = "/.well-known/oauth-authorization-server";
const scope = "history:guide";
const unrelatedOrigin = "https://edge-audit.invalid";

const checks = [
  [
    "健康",
    "/api/health",
    "GET",
    {},
    (r, j) => r.status === 200 && j.status === "ok",
  ],
  [
    "资源发现",
    protectedPath,
    "GET",
    {},
    (r, j) =>
      r.status === 200 &&
      j.resource === resource &&
      j.authorization_servers?.length === 1 &&
      j.authorization_servers[0] === issuer &&
      j.scopes_supported?.length === 1 &&
      j.scopes_supported[0] === scope &&
      r.headers.get("Access-Control-Allow-Origin") === "*",
  ],
  [
    "授权服务器发现",
    serverPath,
    "GET",
    {},
    (r, j) =>
      r.status === 200 &&
      j.issuer === issuer &&
      j.authorization_endpoint === resource + "/authorize" &&
      j.token_endpoint === resource + "/token" &&
      j.revocation_endpoint === resource + "/revoke" &&
      (j.registration_endpoint === undefined ||
        j.registration_endpoint === resource + "/register") &&
      j.code_challenge_methods_supported?.includes("S256") &&
      j.scopes_supported?.length === 1 &&
      j.scopes_supported[0] === scope &&
      r.headers.get("Access-Control-Allow-Origin") === "*",
  ],
  [
    "匿名调用拒绝",
    base,
    "GET",
    {},
    (r, j) =>
      r.status === 401 &&
      j.error === "invalid_token" &&
      r.headers
        .get("WWW-Authenticate")
        ?.includes('resource_metadata="' + issuer + protectedPath + '"') &&
      !r.headers.has("Access-Control-Allow-Origin"),
  ],
];

const preflight = (origin, headers) => ({
  Origin: origin,
  "Access-Control-Request-Method": "POST",
  "Access-Control-Request-Headers": headers,
});

for (const [name, path] of [
  ["未登记来源 MCP", base],
  ["未登记来源令牌", base + "/token"],
]) {
  checks.push([
    name,
    path,
    "OPTIONS",
    preflight(unrelatedOrigin, "content-type"),
    (r, j, enabled) =>
      !r.headers.has("Access-Control-Allow-Origin") &&
      ((r.status === 403 && j.error === "invalid_origin") ||
        (path === base + "/token" &&
          enabled === false &&
          r.status === 503 &&
          j.error === "public_oauth_no_registered_clients")),
  ]);
}
checks.push(
  [
    "站内 MCP 预检",
    base,
    "OPTIONS",
    preflight(issuer, "authorization,content-type,mcp-protocol-version"),
    (r) =>
      r.status === 204 &&
      r.headers.get("Access-Control-Allow-Origin") === issuer &&
      r.headers
        .get("Access-Control-Allow-Headers")
        ?.toLowerCase()
        .includes("authorization"),
  ],
  [
    "DCR 预检（只读）",
    base + "/register",
    "OPTIONS",
    preflight(unrelatedOrigin, "content-type"),
    (r, j, enabled) =>
      enabled === true
        ? r.status === 204 &&
          r.headers.get("Access-Control-Allow-Origin") === "*"
        : enabled === false &&
          r.status === 403 &&
          j.error === "invalid_origin" &&
          !r.headers.has("Access-Control-Allow-Origin"),
  ],
);

const safe = (response) =>
  response.headers.get("Cache-Control")?.toLowerCase().includes("no-store") &&
  response.headers.get("Referrer-Policy") === "no-referrer" &&
  response.headers.get("X-Content-Type-Options") === "nosniff" &&
  response.headers.get("X-Frame-Options") === "DENY" &&
  !response.headers.has("Access-Control-Allow-Credentials") &&
  !response.headers.has("Set-Cookie");

export async function runEdgeSmoke(read = fetch) {
  const output = [];
  let enabled;
  for (const [name, path, method, headers, validate] of checks) {
    try {
      const response = await read(issuer + path, {
        method,
        headers,
        credentials: "omit",
        redirect: "manual",
        signal: AbortSignal.timeout(12000),
      });
      // Only interpret the small public protocol body; never print response
      // text, OAuth material, cookies, server metadata or a caller's data.
      const json = response.headers
        .get("Content-Type")
        ?.includes("application/json")
        ? await response.json()
        : {};
      if (path === serverPath && response.status === 200) {
        enabled = json.registration_endpoint === resource + "/register";
      }
      const challenge = response.headers.get("CF-Mitigated") === "challenge";
      const valid = Boolean(
        !challenge &&
        (path === "/api/health" || safe(response)) &&
        validate(response, json, enabled),
      );
      output.push({
        check: name,
        status: response.status,
        challenge,
        pass: valid,
      });
    } catch {
      output.push({
        check: name,
        status: null,
        error: "transport_or_protocol",
        pass: false,
      });
    }
  }
  return {
    registrationAdvertised: enabled ?? null,
    checks: output,
    pass: output.every((item) => item.pass),
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const result = await runEdgeSmoke();
  console.log(JSON.stringify(result, null, 2));
  if (!result.pass) process.exitCode = 1;
}
