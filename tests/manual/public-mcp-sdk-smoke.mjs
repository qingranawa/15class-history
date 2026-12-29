// Opt-in manual test using the actual official MCP SDK and a real loopback HTTPS
// transport. No production credentials, source DB, browser account or network
// service is used; the SDK itself receives normal HTTP responses.
import assert from "node:assert/strict";
import { createServer } from "node:https";
import { createServer as createLoopbackServer } from "node:http";
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import worker from "../../worker/src/index.js";
import { onRequest as pages } from "../../functions/api/[[path]].js";
import { onRequest as authMetadata } from "../../functions/.well-known/oauth-authorization-server.js";
import { onRequest as resourceMetadata } from "../../functions/.well-known/oauth-protected-resource/api/mcp/public.js";
import { signJWT } from "../../worker/src/utils.js";
import { IsolatedD1 } from "../helpers/d1-adapter.mjs";

const sdkRoot = process.env.MCP_SDK_DIR;
const native = process.env.MCP_SDK_NATIVE_LOOPBACK === "true";
const dynamic = native || process.env.MCP_SDK_DYNAMIC_REGISTRATION === "true";
const servePages = process.env.MCP_SDK_SERVER_IMPL === "pages";
const autoVersion = process.env.MCP_SDK_AUTO_VERSION === "true";
const [cert, key] = process.argv.slice(2);
assert.ok(
  sdkRoot && cert && key,
  "MCP_SDK_DIR and temporary HTTPS test certificate/key required",
);
const SDK = JSON.parse(
  readFileSync(path.join(sdkRoot, "package.json"), "utf8"),
);
const v2 = SDK.name === "@modelcontextprotocol/client";
const { Client, StreamableHTTPClientTransport } = v2
  ? await import(
      pathToFileURL(path.join(sdkRoot, SDK.exports["."].import.default))
    )
  : {
      ...(await import(
        pathToFileURL(path.join(sdkRoot, "dist/esm/client/index.js"))
      )),
      ...(await import(
        pathToFileURL(path.join(sdkRoot, "dist/esm/client/streamableHttp.js"))
      )),
    };
assert.ok(!autoVersion || v2, "auto-version probing requires v2 SDK");
const DB = new IsolatedD1();
DB.database.exec(
  readFileSync(new URL("../../worker/schema.sql", import.meta.url), "utf8"),
);
DB.database.exec(
  readFileSync(
    new URL("../../worker/migration-mcp-public-oauth.sql", import.meta.url),
    "utf8",
  ),
);
DB.database.exec(
  "INSERT INTO users(id,username,password_hash) VALUES(1,'synthetic_sdk_agent','unused')",
);
for (let n = 0; n < 6; n++)
  DB.database
    .prepare(
      "INSERT INTO records(title,grade,status,access_level,author_id) VALUES(?,?,'approved',0,1)",
    )
    .run("synthetic-private-title-" + n, "八上");
const env = { DB, JWT_SECRET: "synthetic-sdk-session-only" };
let issuer;
let callback, returnedCallback;
const state = randomBytes(32).toString("hex");
const traces = [];
// Real unprivileged local listener: validates the exact destination, issuer and
// state before capturing the one-time code in memory (no credentials logged).
const loopbackServer = native
  ? createLoopbackServer((req, res) => {
      const target = new URL(req.url, callback);
      if (
        req.method !== "GET" ||
        target.origin + target.pathname !== callback ||
        target.searchParams.get("iss") !== issuer ||
        target.searchParams.get("state") !== state ||
        !/^[0-9a-f]{64}$/.test(target.searchParams.get("code") || "")
      ) {
        res.writeHead(400).end("synthetic callback verification failed");
        return;
      }
      returnedCallback = target;
      res
        .writeHead(200, {
          "Content-Type": "text/plain",
          "Cache-Control": "no-store",
        })
        .end("synthetic callback accepted");
    })
  : null;
if (loopbackServer)
  await new Promise((resolve) =>
    loopbackServer.listen(0, "127.0.0.1", resolve),
  );
const server = createServer(
  { cert: readFileSync(cert), key: readFileSync(key) },
  async (req, res) => {
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = chunks.length ? Buffer.concat(chunks) : undefined;
      const headers = new Headers();
      for (let i = 0; i < req.rawHeaders.length; i += 2)
        headers.append(req.rawHeaders[i], req.rawHeaders[i + 1]);
      const url = new URL(req.url, issuer);
      const request = new Request(url, { method: req.method, headers, body });
      const response = servePages
        ? url.pathname === "/.well-known/oauth-authorization-server"
          ? await authMetadata({ request, env })
          : url.pathname.startsWith("/.well-known/oauth-protected-resource")
            ? await resourceMetadata({ request, env })
            : await pages({
                request,
                env,
                params: { path: url.pathname.slice(5).split("/") },
              })
        : await worker.fetch(request, env, {});
      let rpc;
      if (url.pathname === "/api/mcp/public" && body) {
        try {
          rpc = JSON.parse(body).method;
        } catch {}
      }
      traces.push({
        method: req.method,
        path: url.pathname.replace(
          /\/consent\/[0-9a-f]{64}$/,
          "/consent/<opaque-request>",
        ),
        status: response.status,
        ...(rpc ? { rpc, version: headers.get("MCP-Protocol-Version") } : {}),
      });
      res.writeHead(
        response.status,
        Object.fromEntries(response.headers.entries()),
      );
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch {
      res.writeHead(500);
      res.end("synthetic harness error");
    }
  },
);
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
try {
  issuer = "https://127.0.0.1:" + server.address().port;
  const endpoint = issuer + "/api/mcp/public",
    scope = "history:guide";
  callback = native
    ? "http://127.0.0.1:" + loopbackServer.address().port + "/callback"
    : dynamic
      ? "https://synthetic-agent.example.com/oauth/callback"
      : issuer + "/synthetic-sdk-callback";
  env.PUBLIC_MCP_ISSUER = issuer;
  env.PUBLIC_MCP_CLIENTS = "[]";
  const beforeDiscovery = await fetch(
    issuer + "/.well-known/oauth-protected-resource/api/mcp/public",
  );
  assert.equal(beforeDiscovery.status, 200);
  assert.equal(
    (await beforeDiscovery.json()).resource_documentation,
    issuer + "/mcp-connect",
  );
  assert.equal(
    (await fetch(issuer + "/.well-known/oauth-authorization-server")).status,
    200,
  );
  const beforeRegistration = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
  assert.equal(beforeRegistration.status, 401);
  assert.match(
    beforeRegistration.headers.get("WWW-Authenticate"),
    /resource_metadata=/,
  );
  let clientId, clientInformation;
  if (dynamic) {
    env.PUBLIC_MCP_DCR_ENABLED = "true";
  } else {
    const registry = spawnSync(
      process.execPath,
      [
        fileURLToPath(
          new URL(
            "../../scripts/tools/public-mcp-client-registry.mjs",
            import.meta.url,
          ),
        ),
        "register",
        "--name",
        "Synthetic SDK client",
        "--callback",
        callback,
      ],
      { encoding: "utf8" },
    );
    assert.equal(registry.status, 0, registry.stderr);
    clientId = JSON.parse(registry.stdout)[0].id;
    env.PUBLIC_MCP_ISSUER = issuer;
    env.PUBLIC_MCP_CLIENTS = registry.stdout;
    clientInformation = { client_id: clientId, issuer };
  }
  let tokens, verifier, authorizationUrl, discovery;
  const provider = {
    get redirectUrl() {
      return callback;
    },
    get clientMetadata() {
      return {
        client_name: "Synthetic SDK client",
        ...(native ? { application_type: "native" } : {}),
        redirect_uris: [callback],
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        scope,
      };
    },
    state: () => state,
    clientInformation: () => clientInformation,
    saveClientInformation(value) {
      clientInformation = value;
      clientId = value.client_id;
    },
    tokens: () => tokens,
    saveTokens(value) {
      tokens = value;
    },
    redirectToAuthorization(url) {
      authorizationUrl = url;
    },
    saveCodeVerifier(value) {
      verifier = value;
    },
    codeVerifier() {
      return verifier;
    },
    saveDiscoveryState(value) {
      discovery = value;
    },
    discoveryState() {
      return discovery;
    },
    invalidateCredentials(kind) {
      if (kind === "tokens" || kind === "all") tokens = undefined;
      if (kind === "discovery" || kind === "all") discovery = undefined;
      if (kind === "client" || kind === "all") clientInformation = undefined;
      if (kind === "verifier" || kind === "all") verifier = undefined;
    },
  };
  const options = autoVersion ? { versionNegotiation: { mode: "auto" } } : {};
  const t1 = new StreamableHTTPClientTransport(new URL(endpoint), {
    authProvider: provider,
  });
  const client1 = new Client({ name: "synthetic-sdk", version: "1" }, options);
  await assert.rejects(() => client1.connect(t1));
  assert.ok(authorizationUrl, "SDK must discover authorize endpoint after 401");
  if (dynamic) {
    assert.match(clientId, /^dcr_[0-9a-f]{64}$/);
    assert.ok(
      traces.some(
        (t) => t.path === "/api/mcp/public/register" && t.status === 201,
      ),
    );
    assert.equal(clientInformation.client_secret, undefined);
  }
  assert.equal(authorizationUrl.searchParams.get("resource"), endpoint);
  assert.equal(authorizationUrl.searchParams.get("state"), state);
  assert.equal(
    authorizationUrl.searchParams.get("code_challenge_method"),
    "S256",
  );
  const start = await fetch(authorizationUrl, { redirect: "manual" });
  assert.equal(start.status, 303);
  const requestId = new URL(start.headers.get("Location")).searchParams.get(
    "request",
  );
  const cookie = start.headers.get("Set-Cookie").split(";")[0];
  const jwt = await signJWT(
    { userId: 1, exp: Math.floor(Date.now() / 1000) + 3600 },
    env.JWT_SECRET,
  );
  const consent = endpoint + "/consent/" + requestId;
  const authenticated = { Authorization: "Bearer " + jwt, Cookie: cookie };
  assert.equal((await fetch(consent, { headers: authenticated })).status, 200);
  const allowed = await fetch(consent, {
    method: "POST",
    headers: {
      ...authenticated,
      Origin: issuer,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ approve: true }),
  });
  assert.equal(allowed.status, 200);
  const redirect = new URL((await allowed.json()).redirect);
  assert.equal(redirect.origin + redirect.pathname, callback);
  assert.equal(redirect.searchParams.get("state"), state);
  assert.equal(redirect.searchParams.get("iss"), issuer);
  if (native) {
    const wrong = new URL(redirect);
    wrong.pathname = "/wrong";
    assert.equal((await fetch(wrong, { redirect: "manual" })).status, 400);
    wrong.pathname = redirect.pathname;
    wrong.searchParams.set("state", "spoofed");
    assert.equal((await fetch(wrong, { redirect: "manual" })).status, 400);
    wrong.searchParams.set("state", state);
    wrong.searchParams.set("iss", "https://wrong.invalid");
    assert.equal((await fetch(wrong, { redirect: "manual" })).status, 400);
    assert.equal(returnedCallback, undefined);
    assert.equal((await fetch(redirect, { redirect: "manual" })).status, 200);
    assert.equal(returnedCallback?.href, redirect.href);
  }
  const params = (returnedCallback || redirect).searchParams;
  await t1.finishAuth(v2 ? params : params.get("code"));
  assert.ok(tokens?.access_token && tokens?.refresh_token);
  await client1.close().catch(() => {});
  const t2 = new StreamableHTTPClientTransport(new URL(endpoint), {
    authProvider: provider,
  });
  const client2 = new Client({ name: "synthetic-sdk", version: "1" }, options);
  await client2.connect(t2);
  assert.equal(t2.protocolVersion, "2025-11-25");
  if (autoVersion) {
    assert.ok(
      traces.some(
        (t) =>
          t.rpc === "server/discover" &&
          t.version === "2026-07-28" &&
          t.status === 400,
      ),
    );
  }
  const result = await client2.listTools();
  assert.equal(result.tools.length, 8);
  for (const tool of result.tools) {
    const call = await client2.callTool({
      name: tool.name,
      arguments:
        tool.name === "open_history_section" ? { section: "account" } : {},
    });
    assert.ok(!call.isError);
    assert.doesNotMatch(
      JSON.stringify(call),
      /synthetic-private-title|synthetic_sdk_agent|password_hash|access_token|refresh_token/,
    );
    if (tool.name === "get_public_archive_summary")
      assert.deepEqual(
        call.structuredContent.published_public_count_range,
        [5, 9],
      );
  }
  // Force ONLY the isolated local access grant to expire. A real SDK must
  // refresh over HTTP, rotate both tokens, then finish an ordinary tool RPC.
  const oldAccess = tokens.access_token,
    oldRefresh = tokens.refresh_token;
  const refreshRequests = traces.filter(
    (t) => t.path.endsWith("/token") && t.status === 200,
  ).length;
  DB.database
    .prepare("UPDATE mcp_oauth_grants SET access_expires_at=?")
    .run(Math.floor(Date.now() / 1000) - 1);
  const afterRefresh = await client2.listTools();
  assert.equal(afterRefresh.tools.length, 8);
  assert.notEqual(tokens.access_token, oldAccess);
  assert.notEqual(tokens.refresh_token, oldRefresh);
  assert.equal(
    traces.filter((t) => t.path.endsWith("/token") && t.status === 200).length,
    refreshRequests + 1,
  );
  // Both legacy revisions supported by the server remain discoverable. No
  // session ID is introduced; unsupported modern-only clients stay rejected.
  for (const version of ["2025-11-25", "2025-06-18"]) {
    const init = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + tokens.access_token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: version,
          clientInfo: { name: "synthetic-probe", version: "1" },
          capabilities: {},
        },
      }),
    });
    assert.equal(init.status, 200);
    assert.equal((await init.json()).result.protocolVersion, version);
    const list = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + tokens.access_token,
        "Content-Type": "application/json",
        "MCP-Protocol-Version": version,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
    });
    assert.equal((await list.json()).result.tools.length, 8);
  }
  const revoked = await fetch(endpoint + "/revoke", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      token: tokens.refresh_token,
    }),
  });
  assert.equal(revoked.status, 200);
  const still = await fetch(endpoint, {
    method: "POST",
    headers: {
      Authorization: "Bearer " + tokens.access_token,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
  assert.equal(still.status, 401);
  const audit = DB.database
    .prepare(
      "SELECT action,details FROM audit_logs WHERE target_type='public_oauth'",
    )
    .all();
  assert.ok(
    audit.some(
      (a) =>
        a.action === "revoke_public_oauth_grant" &&
        a.details.includes("客户端"),
    ),
  );
  const grantId = DB.database
    .prepare("SELECT id FROM mcp_oauth_grants")
    .get().id;
  const identifier = "授权编号 " + grantId;
  assert.equal(
    audit.filter(
      (a) =>
        a.action === "create_public_oauth_grant" &&
        a.details.includes(identifier),
    ).length,
    1,
  );
  assert.equal(
    audit.filter(
      (a) =>
        a.action === "revoke_public_oauth_grant" &&
        a.details.includes(identifier),
    ).length,
    1,
  );
  assert.doesNotMatch(JSON.stringify(audit), /hoa_|hor_|hpc_|[0-9a-f]{64}/);
  assert.ok(
    traces.some(
      (t) =>
        t.path === "/.well-known/oauth-protected-resource/api/mcp/public" &&
        t.status === 200,
    ),
  );
  assert.ok(
    traces.some(
      (t) =>
        t.path === "/.well-known/oauth-authorization-server" &&
        t.status === 200,
    ),
  );
  assert.ok(
    traces.some((t) => t.path === "/api/mcp/public/token" && t.status === 200),
  );
  console.log(
    JSON.stringify(
      {
        sdk_version: SDK.version,
        https: true,
        negotiated_protocol: t2.protocolVersion,
        server: client2.getServerVersion(),
        protocol_discovery: true,
        zero_client_discovery: true,
        tools_tested: result.tools.length,
        registration_cli: !dynamic,
        dynamic_registration: dynamic,
        native_loopback_listener: native,
        backend: servePages ? "Pages" : "Worker",
        v2_auto_probe: autoVersion,
        legacy_revisions_tested: ["2025-11-25", "2025-06-18"],
        oauth_refresh_rotated: true,
        oauth_pkce: true,
        revocation_verified: true,
        requests: traces.length,
        trace: traces,
      },
      null,
      2,
    ),
  );
  await client2.close();
} finally {
  if (loopbackServer) {
    loopbackServer.closeAllConnections();
    await new Promise((resolve) => loopbackServer.close(resolve));
  }
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  DB.close();
}
