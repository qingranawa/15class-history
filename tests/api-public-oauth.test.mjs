import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { IsolatedD1 } from "./helpers/d1-adapter.mjs";
import { signJWT } from "../worker/src/utils.js";
import worker from "../worker/src/index.js";
import { onRequest as pages } from "../functions/api/[[path]].js";
import { onRequest as authMetadata } from "../functions/.well-known/oauth-authorization-server.js";
import { onRequest as resourceMetadata } from "../functions/.well-known/oauth-protected-resource/api/mcp/public.js";

const site = "https://test.invalid";
const base = "/api/mcp/public";
const resource = site + base;
const redirect = "https://client.invalid/exact";
const verifier = "v".repeat(43);
const challenge = createHash("sha256").update(verifier).digest("base64url");
const cookieName = "__Host-history-oauth";
const state = "synthetic-oauth-state";
const scope = "history:guide";
const sql = (file) =>
  fs.readFileSync(new URL("../worker/" + file, import.meta.url), "utf8");
const fullSchema = sql("schema.sql");
const marker = "-- Independent public OAuth authorization.";
assert.ok(fullSchema.includes(marker));
const previousSchema = fullSchema.split(marker)[0];
const publicMigration = sql("migration-mcp-public-oauth.sql");

for (const kind of ["worker", "pages"]) {
  test(
    kind + " public OAuth authorization, isolation and revocation",
    async (t) => {
      const DB = new IsolatedD1();
      t.after(() => DB.close());
      DB.database.exec(previousSchema);
      DB.database.exec(sql("migration-plugin-credentials.sql"));
      assert.equal(
        DB.database
          .prepare(
            "SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name LIKE 'mcp_oauth_%'",
          )
          .get().n,
        0,
      );
      DB.database.exec(
        "INSERT INTO users(id,username,password_hash) VALUES (1,'synthetic-a','unused'),(2,'synthetic-b','unused')",
      );
      for (let n = 1; n <= 18; n++)
        DB.database
          .prepare(
            "INSERT INTO records(title,grade,content,status,access_level,author_id) VALUES(?,?,?,?,?,1)",
          )
          .run(
            "synthetic-secret-" + n,
            "八上",
            "synthetic-content",
            "approved",
            n <= 6 ? 0 : 1,
          );
      const legacyToken = "hpc_" + "b".repeat(64);
      DB.database
        .prepare(
          "INSERT INTO plugin_credentials(id,token_hash,user_id,scopes,expires_at,created_at) VALUES(?,?,?,?,?,?)",
        )
        .run(
          "isolated-legacy",
          createHash("sha256").update(legacyToken).digest("hex"),
          1,
          JSON.stringify(["identity:read"]),
          Math.floor(Date.now() / 1000) + 3600,
          Math.floor(Date.now() / 1000),
        );
      const priorLegacy = DB.database
        .prepare("SELECT * FROM plugin_credentials WHERE id='isolated-legacy'")
        .get();
      const priorUsers = DB.database
        .prepare("SELECT * FROM users ORDER BY id")
        .all();
      const priorRecords = DB.database
        .prepare("SELECT * FROM records ORDER BY id")
        .all();
      DB.database.exec(publicMigration);
      DB.database.exec(publicMigration);
      assert.deepEqual(
        DB.database.prepare("SELECT * FROM users ORDER BY id").all(),
        priorUsers,
      );
      assert.deepEqual(
        DB.database.prepare("SELECT * FROM records ORDER BY id").all(),
        priorRecords,
      );
      assert.equal(
        DB.database
          .prepare(
            "SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name LIKE 'mcp_oauth_%'",
          )
          .get().n,
        4,
      );
      const fresh = new IsolatedD1();
      try {
        fresh.database.exec(fullSchema);
        for (const table of [
          "mcp_oauth_requests",
          "mcp_oauth_grants",
          "mcp_oauth_used_refresh",
          "mcp_oauth_rate_limits",
        ])
          assert.deepEqual(
            fresh.database.prepare("PRAGMA table_info(" + table + ")").all(),
            DB.database.prepare("PRAGMA table_info(" + table + ")").all(),
          );
      } finally {
        fresh.close();
      }
      const env = {
        DB,
        JWT_SECRET: "synthetic-session-secret",
        PUBLIC_MCP_ISSUER: site,
        PUBLIC_MCP_CLIENTS: JSON.stringify([
          {
            id: "synthetic-client",
            name: "Synthetic Agent",
            redirect_uri: redirect,
          },
          {
            id: "synthetic-other",
            name: "Other Agent",
            redirect_uri: "https://other.invalid/exact",
          },
        ]),
      };
      const auth = async (id) =>
        "Bearer " +
        (await signJWT(
          { userId: id, exp: Math.floor(Date.now() / 1000) + 3600 },
          env.JWT_SECRET,
        ));
      const a = await auth(1),
        b = await auth(2);
      async function call(path, method = "GET", headers = {}, body) {
        const request = new Request(site + path, { method, headers, body });
        if (kind === "worker") return worker.fetch(request, env, {});
        if (path === "/.well-known/oauth-authorization-server")
          return authMetadata({ request, env });
        if (path === "/.well-known/oauth-protected-resource" + base)
          return resourceMetadata({ request, env });
        return pages({
          request,
          env,
          params: { path: new URL(request.url).pathname.slice(5).split("/") },
        });
      }
      const start = async (changes = {}) =>
        call(
          base +
            "/authorize?" +
            new URLSearchParams({
              response_type: "code",
              client_id: "synthetic-client",
              redirect_uri: redirect,
              scope,
              resource,
              state,
              code_challenge: challenge,
              code_challenge_method: "S256",
              ...changes,
            }),
        );
      assert.equal(
        (
          await call("/api/auth/me", "GET", {
            Authorization: "Bearer " + legacyToken,
          })
        ).status,
        200,
      );
      for (const oldBearer of [a, "Bearer " + legacyToken]) {
        assert.equal(
          (
            await call(
              base,
              "POST",
              { Authorization: oldBearer, "Content-Type": "application/json" },
              JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
            )
          ).status,
          401,
        );
      }
      assert.equal(
        (
          await call(base + "/grants", "GET", {
            Authorization: "Bearer " + legacyToken,
          })
        ).status,
        401,
      );
      const noAuth = await call(
        base,
        "POST",
        { "Content-Type": "application/json" },
        JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      );
      assert.equal(noAuth.status, 401);
      assert.match(
        noAuth.headers.get("WWW-Authenticate"),
        /resource_metadata=/,
      );
      const rm = await (
        await call("/.well-known/oauth-protected-resource" + base)
      ).json();
      assert.deepEqual(rm, {
        resource,
        authorization_servers: [site],
        resource_documentation: site + "/mcp-connect",
        scopes_supported: [scope],
        bearer_methods_supported: ["header"],
      });
      const am = await (
        await call("/.well-known/oauth-authorization-server")
      ).json();
      assert.equal(am.issuer, site);
      assert.equal(am.service_documentation, site + "/mcp-connect");
      assert.equal(am.authorization_endpoint, resource + "/authorize");
      assert.equal(am.token_endpoint, resource + "/token");
      assert.deepEqual(am.code_challenge_methods_supported, ["S256"]);
      assert.equal(am.authorization_response_iss_parameter_supported, true);
      assert.equal(
        (await call(base, "OPTIONS", { Origin: "https://evil.invalid" }))
          .status,
        403,
      );
      assert.equal(
        (await call(base, "OPTIONS", { Origin: "https://client.invalid" }))
          .status,
        204,
      );
      assert.equal((await start({ client_id: "unregistered" })).status, 400);
      assert.equal(
        (await start({ redirect_uri: redirect + "/other" })).status,
        400,
      );
      assert.equal(
        (await start({ resource: resource + "/other" })).status,
        400,
      );
      assert.equal(
        (await start({ code_challenge_method: "plain" })).status,
        400,
      );
      assert.equal((await start({ scope: "roster:read" })).status, 400);
      assert.equal((await start({ client_id: "synthetic-other" })).status, 400);
      const first = await start();
      assert.equal(first.status, 303);
      const setCookie = first.headers.get("Set-Cookie");
      assert.match(setCookie, /HttpOnly/);
      assert.match(setCookie, /Secure/);
      assert.match(setCookie, /SameSite=Lax/);
      const cookie = setCookie.split(";")[0];
      assert.ok(cookie.startsWith(cookieName + "="));
      const id = new URL(first.headers.get("Location")).searchParams.get(
        "request",
      );
      assert.match(id, /^[0-9a-f]{64}$/);
      const consent = base + "/consent/" + id;
      assert.equal(
        (
          await call(consent, "GET", {
            Authorization: "Bearer " + legacyToken,
            Cookie: cookie,
          })
        ).status,
        401,
      );

      assert.equal(
        (await call(consent, "GET", { Authorization: a })).status,
        403,
      );
      assert.equal(
        (await call(consent, "GET", { Authorization: a, Cookie: cookie }))
          .status,
        200,
      );
      assert.equal(
        (await call(consent, "GET", { Authorization: b, Cookie: cookie }))
          .status,
        403,
      );
      const approve = async (authorization = a, origin = site) =>
        call(
          consent,
          "POST",
          {
            Authorization: authorization,
            Cookie: cookie,
            Origin: origin,
            "Content-Type": "application/json",
          },
          JSON.stringify({ approve: true }),
        );
      assert.equal((await approve(a, "https://evil.invalid")).status, 403);
      assert.equal((await approve(b)).status, 403);
      const approved = await approve();
      assert.equal(approved.status, 200);
      const callback = new URL((await approved.json()).redirect);
      assert.equal(callback.origin + callback.pathname, redirect);
      assert.equal(callback.searchParams.get("state"), state);
      assert.equal(callback.searchParams.get("iss"), site);
      assert.equal(callback.searchParams.get("access_token"), null);
      const code = callback.searchParams.get("code");
      assert.equal((await approve()).status, 410);
      async function token(params) {
        return call(
          base + "/token",
          "POST",
          { "Content-Type": "application/x-www-form-urlencoded" },
          new URLSearchParams({
            client_id: "synthetic-client",
            resource,
            ...params,
          }),
        );
      }
      const exchange = (changes = {}) =>
        token({
          grant_type: "authorization_code",
          code,
          redirect_uri: redirect,
          code_verifier: verifier,
          ...changes,
        });
      assert.equal(
        (await exchange({ code_verifier: "x".repeat(43) })).status,
        400,
      );
      assert.equal(
        (await exchange({ resource: "https://evil.invalid" })).status,
        400,
      );
      const exchanged = await exchange();
      assert.equal(exchanged.status, 200);
      const tokens = await exchanged.json();
      assert.equal(tokens.scope, scope);
      assert.equal(tokens.token_type, "Bearer");
      assert.equal(tokens.expires_in, 900);
      assert.ok(tokens.refresh_token);
      assert.equal((await exchange()).status, 400);
      const mcp = (token, method, params = {}) =>
        call(
          base,
          "POST",
          {
            Authorization: "Bearer " + token,
            "Content-Type": "application/json",
          },
          JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        );
      assert.equal((await mcp(tokens.access_token, "tools/list")).status, 200);
      const tools = (
        await (await mcp(tokens.access_token, "tools/list")).json()
      ).result.tools;
      assert.equal(tools.length, 8);
      const init = await (
        await mcp(tokens.access_token, "initialize", {
          protocolVersion: "2025-11-25",
          capabilities: {},
          clientInfo: { name: "synthetic-agent", version: "1" },
        })
      ).json();
      assert.equal(init.result.protocolVersion, "2025-11-25");
      assert.deepEqual(init.result.capabilities, {
        tools: { listChanged: false },
      });
      const notify = await call(
        base,
        "POST",
        {
          Authorization: "Bearer " + tokens.access_token,
          "Content-Type": "application/json",
          "MCP-Protocol-Version": "2025-11-25",
        },
        JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
      );
      assert.equal(notify.status, 202);
      assert.equal(
        (
          await call(
            base,
            "POST",
            {
              Authorization: "Bearer " + tokens.access_token,
              "Content-Type": "application/json",
              Origin: "https://other.invalid",
            },
            JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
          )
        ).status,
        403,
      );
      for (const tool of tools) {
        const args =
          tool.name === "open_history_section" ? { section: "account" } : {};
        const body = await (
          await mcp(tokens.access_token, "tools/call", {
            name: tool.name,
            arguments: args,
          })
        ).json();
        assert.ok(body.result?.structuredContent);
        assert.doesNotMatch(
          JSON.stringify(body),
          /synthetic-secret|synthetic-content|synthetic-a|synthetic-b|password_hash|roster_exam_no|user_id/,
        );
        if (tool.name === "get_public_archive_summary")
          assert.deepEqual(
            body.result.structuredContent.published_public_count_range,
            [5, 9],
          );
      }
      for (const [section, path] of [
        ["announcements", "/announcements"],
        ["documents", "/announcements/documents"],
        ["publication_notices", "/account"],
        ["announcement_management", "/admin?tab=announcements"],
        ["document_management", "/admin?tab=documents"],
      ]) {
        const response = await (
          await mcp(tokens.access_token, "tools/call", {
            name: "open_history_section",
            arguments: { section },
          })
        ).json();
        assert.deepEqual(
          Object.keys(response.result.structuredContent).sort(),
          ["note", "url"],
        );
        assert.ok(response.result.structuredContent.url.endsWith(path));
      }
      for (const name of [
        "create_publication",
        "approve_publication",
        "publish_publication",
        "read_publication_attachment",
      ]) {
        const response = await (
          await mcp(tokens.access_token, "tools/call", { name, arguments: {} })
        ).json();
        assert.equal(response.error.code, -32602);
      }
      const injection = await (
        await mcp(tokens.access_token, "tools/call", {
          name: "open_history_section",
          arguments: { section: "https://evil.invalid" },
        })
      ).json();
      assert.equal(injection.error.code, -32602);
      for (const section of [
        ["account"],
        { value: "account" },
        "constructor",
        "__proto__",
        "toString",
        null,
      ]) {
        const invalid = await (
          await mcp(tokens.access_token, "tools/call", {
            name: "open_history_section",
            arguments: { section },
          })
        ).json();
        assert.equal(invalid.error.code, -32602);
      }

      assert.ok(tools.every((x) => x.annotations.readOnlyHint === true));
      const forbidden = await (
        await mcp(tokens.access_token, "tools/call", {
          name: "list_roster",
          arguments: {},
        })
      ).json();
      assert.ok(forbidden.error || forbidden.result.isError);
      assert.equal(
        (
          await call("/api/auth/me", "GET", {
            Authorization: "Bearer " + tokens.access_token,
          })
        ).status,
        401,
      );
      const refresh = (refresh_token) =>
        token({ grant_type: "refresh_token", refresh_token });
      const rotated = await refresh(tokens.refresh_token);
      assert.equal(rotated.status, 200);
      const newTokens = await rotated.json();
      assert.equal((await mcp(tokens.access_token, "tools/list")).status, 401);
      assert.equal((await refresh(tokens.refresh_token)).status, 400);
      assert.equal(
        (await mcp(newTokens.access_token, "tools/list")).status,
        401,
      );
      const listed = await (
        await call(base + "/grants", "GET", { Authorization: a })
      ).json();
      assert.equal(listed.grants.length, 1);
      assert.equal(listed.grants[0].revoked, true);
      assert.deepEqual(
        (
          await (
            await call(base + "/grants", "GET", { Authorization: b })
          ).json()
        ).grants,
        [],
      );
      // Subsequent independently registered client and account; deny and expiry checks.
      async function startSecond() {
        const response = await start({
          client_id: "synthetic-other",
          redirect_uri: "https://other.invalid/exact",
        });
        assert.equal(response.status, 303);
        const cookie = response.headers.get("Set-Cookie").split(";")[0];
        const id = new URL(response.headers.get("Location")).searchParams.get(
          "request",
        );
        return { cookie, consent: base + "/consent/" + id };
      }
      const second = await startSecond();
      assert.equal(
        (
          await call(second.consent, "GET", {
            Authorization: b,
            Cookie: second.cookie,
          })
        ).status,
        200,
      );
      const deny = await call(
        second.consent,
        "POST",
        {
          Authorization: b,
          Cookie: second.cookie,
          Origin: site,
          "Content-Type": "application/json",
        },
        JSON.stringify({ approve: false }),
      );
      const deniedUrl = new URL((await deny.json()).redirect);
      assert.equal(deniedUrl.origin, "https://other.invalid");
      assert.equal(deniedUrl.searchParams.get("error"), "access_denied");
      assert.equal(deniedUrl.searchParams.get("code"), null);
      const third = await startSecond();
      await call(third.consent, "GET", {
        Authorization: b,
        Cookie: third.cookie,
      });
      const yes = await call(
        third.consent,
        "POST",
        {
          Authorization: b,
          Cookie: third.cookie,
          Origin: site,
          "Content-Type": "application/json",
        },
        JSON.stringify({ approve: true }),
      );
      const secondCode = new URL((await yes.json()).redirect).searchParams.get(
        "code",
      );
      assert.equal(
        (
          await token({
            grant_type: "authorization_code",
            code: secondCode,
            code_verifier: verifier,
            redirect_uri: redirect,
          })
        ).status,
        400,
      );
      const wrongOriginExchange = await call(
        base + "/token",
        "POST",
        {
          "Content-Type": "application/x-www-form-urlencoded",
          Origin: "https://client.invalid",
        },
        new URLSearchParams({
          client_id: "synthetic-other",
          resource,
          grant_type: "authorization_code",
          code: secondCode,
          code_verifier: verifier,
          redirect_uri: "https://other.invalid/exact",
        }),
      );
      assert.equal(wrongOriginExchange.status, 403);
      const secondExchange = await token({
        grant_type: "authorization_code",
        client_id: "synthetic-other",
        code: secondCode,
        code_verifier: verifier,
        redirect_uri: "https://other.invalid/exact",
      });
      assert.equal(secondExchange.status, 200);
      const secondTokens = await secondExchange.json();
      const wrongOriginRevoke = await call(
        base + "/revoke",
        "POST",
        {
          "Content-Type": "application/x-www-form-urlencoded",
          Origin: "https://client.invalid",
        },
        new URLSearchParams({
          client_id: "synthetic-other",
          token: secondTokens.refresh_token,
        }),
      );
      assert.equal(wrongOriginRevoke.status, 403);
      const listedSecond = await (
        await call(base + "/grants", "GET", { Authorization: b })
      ).json();
      assert.equal(listedSecond.enabled, true);
      const secondGrants = listedSecond.grants;
      assert.equal(secondGrants.length, 1);
      assert.equal(secondGrants[0].client_name, "Other Agent");
      const grant = secondGrants[0].id;
      assert.equal(
        (
          await call(base + "/grants/" + grant, "DELETE", {
            Authorization: a,
            Origin: site,
          })
        ).status,
        404,
      );
      assert.equal(
        (
          await call(base + "/grants/" + grant, "DELETE", {
            Authorization: b,
            Origin: "https://other.invalid",
          })
        ).status,
        403,
      );
      assert.equal(
        (await mcp(secondTokens.access_token, "tools/list")).status,
        200,
      );
      DB.database
        .prepare("UPDATE mcp_oauth_grants SET access_expires_at=0 WHERE id=?")
        .run(grant);
      assert.equal(
        (await mcp(secondTokens.access_token, "tools/list")).status,
        401,
      );
      const refreshed = await token({
        grant_type: "refresh_token",
        client_id: "synthetic-other",
        refresh_token: secondTokens.refresh_token,
      });
      assert.equal(refreshed.status, 200);
      const refreshedTokens = await refreshed.json();
      // Disable a synthetic website identity: both newly requested access and
      // refresh paths must fail while the existing private login state remains separate.
      DB.database.exec("UPDATE users SET is_active=0 WHERE id=2");
      assert.equal(
        (await mcp(refreshedTokens.access_token, "tools/list")).status,
        401,
      );
      assert.equal(
        (
          await token({
            grant_type: "refresh_token",
            client_id: "synthetic-other",
            refresh_token: refreshedTokens.refresh_token,
          })
        ).status,
        400,
      );
      DB.database.exec("UPDATE users SET is_active=1 WHERE id=2");
      // If a client is turned off, the owner's account still lists and can
      // revoke the grant; disabling cannot strand account controls.
      const previousRegistry = env.PUBLIC_MCP_CLIENTS;
      env.PUBLIC_MCP_CLIENTS = "[]";
      const discoveryWhenEmpty = await call(
        "/.well-known/oauth-protected-resource" + base,
      );
      assert.equal(discoveryWhenEmpty.status, 200);
      assert.equal(
        (await discoveryWhenEmpty.json()).resource_documentation,
        site + "/mcp-connect",
      );
      assert.equal(
        (await call("/.well-known/oauth-authorization-server")).status,
        200,
      );
      assert.equal((await start()).status, 503);

      assert.equal(
        (await mcp(refreshedTokens.access_token, "tools/list")).status,
        401,
      );
      const disabledResponse = await (
        await call(base + "/grants", "GET", { Authorization: b })
      ).json();
      assert.equal(disabledResponse.enabled, false);
      const disabled = disabledResponse.grants;
      assert.equal(disabled[0].client_available, false);
      assert.equal(disabled[0].revoked, false);

      assert.equal(
        (
          await call(base + "/grants/" + grant, "DELETE", {
            Authorization: b,
            Origin: site,
          })
        ).status,
        200,
      );
      env.PUBLIC_MCP_CLIENTS = previousRegistry;
      assert.equal(
        (await mcp(refreshedTokens.access_token, "tools/list")).status,
        401,
      );
      assert.equal(
        (
          await token({
            grant_type: "refresh_token",
            client_id: "synthetic-other",
            refresh_token: refreshedTokens.refresh_token,
          })
        ).status,
        400,
      );
      const cookieA = await startSecond(),
        cookieB = await startSecond();
      assert.equal(
        (
          await call(cookieA.consent, "GET", {
            Authorization: b,
            Cookie: cookieB.cookie,
          })
        ).status,
        403,
      );
      assert.equal(
        (
          await call(cookieB.consent, "GET", {
            Authorization: b,
            Cookie: cookieA.cookie,
          })
        ).status,
        403,
      );
      const last = await startSecond();
      DB.database.exec("UPDATE mcp_oauth_requests SET expires_at=0");
      assert.equal(
        (
          await call(last.consent, "GET", {
            Authorization: b,
            Cookie: last.cookie,
          })
        ).status,
        410,
      );
      // Registered-client fixed bucket cannot be bypassed by self-reported IP.
      DB.database.exec("DELETE FROM mcp_oauth_rate_limits");
      const before = DB.database
        .prepare("SELECT COUNT(*) AS n FROM mcp_oauth_requests")
        .get().n;
      let limited = 0,
        admitted = 0;
      for (let n = 0; n < 40; n++) {
        const response = await start({ state: "synthetic-burst-" + n });
        if (response.status === 429) {
          limited++;
          assert.ok(Number(response.headers.get("Retry-After")) > 0);
        } else {
          assert.equal(response.status, 303);
          admitted++;
        }
      }
      assert.ok(limited > 0);
      assert.ok(admitted <= 30);
      const after = DB.database
        .prepare("SELECT COUNT(*) AS n FROM mcp_oauth_requests")
        .get().n;
      assert.ok(after - before <= 30);
      const audit = DB.database
        .prepare(
          "SELECT action,details FROM audit_logs WHERE target_type='public_oauth'",
        )
        .all();
      assert.ok(
        audit.some(
          (row) =>
            row.action === "revoke_public_oauth_grant" &&
            row.details.includes("重放"),
        ),
      );
      assert.ok(
        audit.some(
          (row) =>
            row.action === "revoke_public_oauth_grant" &&
            row.details.includes("账户所有者"),
        ),
      );
      for (const grantId of [listed.grants[0].id, grant]) {
        const identifier = "授权编号 " + grantId;
        assert.equal(
          audit.filter(
            (row) =>
              row.action === "create_public_oauth_grant" &&
              row.details.includes(identifier),
          ).length,
          1,
        );
        assert.equal(
          audit.filter(
            (row) =>
              row.action === "revoke_public_oauth_grant" &&
              row.details.includes(identifier),
          ).length,
          1,
        );
      }
      assert.doesNotMatch(JSON.stringify(audit), /hoa_|hor_|hpc_|[0-9a-f]{64}/);
      // Public limiter does not alter existing site credentials or old API routing.
      assert.equal(
        (await call("/api/auth/me", "GET", { Authorization: a })).status,
        200,
      );
      assert.equal(
        (
          await call("/api/auth/me", "GET", {
            Authorization: "Bearer " + legacyToken,
          })
        ).status,
        200,
      );
      assert.deepEqual(
        DB.database
          .prepare(
            "SELECT * FROM plugin_credentials WHERE id='isolated-legacy'",
          )
          .get(),
        priorLegacy,
      );
      assert.equal(
        (
          await call("/api/auth/me", "GET", {
            Authorization: "Bearer " + refreshedTokens.refresh_token,
          })
        ).status,
        401,
      );
      const raw = JSON.stringify(
        DB.database.prepare("SELECT * FROM mcp_oauth_grants").all(),
      );
      assert.ok(
        !raw.includes(tokens.access_token) &&
          !raw.includes(tokens.refresh_token) &&
          !raw.includes(newTokens.refresh_token),
      );
    },
  );
}

for (const kind of ["worker", "pages"]) {
  test(
    kind +
      " dynamic public registration preserves explicit consent and isolation",
    async (t) => {
      const DB = new IsolatedD1();
      t.after(() => DB.close());
      const migration = sql("migration-mcp-public-self-registration.sql");
      DB.database.exec(
        fullSchema.split(
          "-- Additive, isolated dynamic public client registry.",
        )[0],
      );
      DB.database.exec(
        "INSERT INTO users(id,username,password_hash) VALUES(1,'synthetic-dcr','unused')",
      );
      const priorUser = DB.database.prepare("SELECT * FROM users").all();
      const priorTables = DB.database
        .prepare(
          "SELECT name,sql FROM sqlite_master WHERE type IN ('table','index') ORDER BY name",
        )
        .all();
      DB.database.exec(migration);
      DB.database.exec(migration);
      assert.deepEqual(
        DB.database.prepare("SELECT * FROM users").all(),
        priorUser,
      );
      assert.deepEqual(
        DB.database
          .prepare(
            "SELECT name,sql FROM sqlite_master WHERE type IN ('table','index') ORDER BY name",
          )
          .all()
          .filter(
            (row) =>
              !row.name.includes("mcp_public_dynamic_clients") &&
              !row.name.includes("mcp_dynamic_client_"),
          ),
        priorTables,
      );
      const fresh = new IsolatedD1();
      try {
        fresh.database.exec(fullSchema);
        assert.deepEqual(
          fresh.database
            .prepare("PRAGMA table_info(mcp_public_dynamic_clients)")
            .all(),
          DB.database
            .prepare("PRAGMA table_info(mcp_public_dynamic_clients)")
            .all(),
        );
      } finally {
        fresh.close();
      }
      const env = {
        DB,
        JWT_SECRET: "synthetic-only",
        PUBLIC_MCP_ISSUER: site,
        PUBLIC_MCP_CLIENTS: "[]",
      };
      const a =
        "Bearer " +
        (await signJWT(
          { userId: 1, exp: Math.floor(Date.now() / 1000) + 3600 },
          env.JWT_SECRET,
        ));
      async function call(path, method = "GET", headers = {}, body) {
        const request = new Request(site + path, { method, headers, body });
        if (kind === "worker") return worker.fetch(request, env, {});
        if (path === "/.well-known/oauth-authorization-server")
          return authMetadata({ request, env });
        return pages({
          request,
          env,
          params: { path: new URL(request.url).pathname.slice(5).split("/") },
        });
      }
      const meta = {
        redirect_uris: ["https://synthetic-agent.example.com/callback"],
        client_name: "Official Impostor",
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        scope,
      };
      const register = (changes = {}, headers = {}) =>
        call(
          base + "/register",
          "POST",
          { "Content-Type": "application/json", ...headers },
          JSON.stringify({ ...meta, ...changes }),
        );
      const authMeta = async () =>
        (await call("/.well-known/oauth-authorization-server")).json();
      assert.equal((await authMeta()).registration_endpoint, undefined);
      assert.equal((await register()).status, 503);
      env.PUBLIC_MCP_DCR_ENABLED = "true";
      assert.equal(
        (await authMeta()).registration_endpoint,
        resource + "/register",
      );
      for (const bad of [
        "http://synthetic-agent.example.com/callback",
        "https://synthetic-agent.example.com:444/callback",
        "https://synthetic-agent.example.com:443/callback",
        "https://synthetic-agent.example.com/callback?next=a",
        "https://synthetic-agent.example.com/callback#fragment",
        "https://evil@synthetic-agent.example.com/callback",
        "https://synthetic-agent.example.com/%2e%2e/callback",
        "https://synthetic-agent.example.com/%252Fcallback",
        "https://127.0.0.1/callback",
        "https://2130706433/callback",
        "https://[::1]/callback",
        "https://localhost/callback",
        "https://secret.local/callback",
        "https://xn--bcher-kva.example.com/callback",
        "https://bücher.example.com/callback",
        "https://history.qingran.vip/callback",
        "https://history.qing-ran.cn/callback",
        "https://123.15class-history.pages.dev/callback",
        "https://synthetic-agent.example.com./callback",
        "https://*.example.com/callback",
        "https://test.invalid/callback",
      ])
        assert.equal(
          (await register({ redirect_uris: [bad] })).status,
          400,
          bad,
        );
      for (const changes of [
        { token_endpoint_auth_method: "client_secret_basic" },
        { grant_types: ["client_credentials"] },
        { response_types: ["token"] },
        { scope: "private:read" },
        {
          redirect_uris: [
            meta.redirect_uris[0],
            "https://other.example.com/cb",
          ],
        },
        { software_statement: "unverified" },
      ])
        assert.equal((await register(changes)).status, 400);
      assert.equal((await register({}, { Authorization: a })).status, 400);
      assert.equal(
        (await register({}, { Cookie: "synthetic-cookie" })).status,
        400,
      );
      const r = await register();
      assert.equal(r.status, 201);
      assert.equal(r.headers.get("Access-Control-Allow-Origin"), "*");
      assert.equal(r.headers.get("Access-Control-Allow-Credentials"), null);
      const registration = await r.json();
      assert.match(registration.client_id, /^dcr_[0-9a-f]{64}$/);
      assert.equal(registration.client_name, "synthetic-agent.example.com");
      assert.equal(registration.client_secret, undefined);
      assert.equal(registration.registration_access_token, undefined);
      DB.database.exec("DELETE FROM mcp_oauth_rate_limits");
      const repeated = await Promise.all([register(), register()]);
      assert.ok(repeated.every((row) => row.status === 201));
      for (const row of repeated)
        assert.equal((await row.json()).client_id, registration.client_id);
      assert.equal(
        DB.database
          .prepare("SELECT COUNT(*) AS n FROM mcp_public_dynamic_clients")
          .get().n,
        1,
      );
      const redirect = registration.redirect_uris[0];
      const clientId = registration.client_id;
      const redirectOrigin = new URL(redirect).origin;
      const start = (changes = {}) =>
        call(
          base +
            "/authorize?" +
            new URLSearchParams({
              response_type: "code",
              client_id: clientId,
              redirect_uri: redirect,
              scope,
              resource,
              state,
              code_challenge: challenge,
              code_challenge_method: "S256",
              ...changes,
            }),
        );
      const wrongCallback = await start({ redirect_uri: redirect + "/wrong" });
      assert.equal(wrongCallback.status, 400);
      assert.equal(wrongCallback.headers.get("Location"), null);
      assert.equal((await start({ scope: "private:*" })).status, 400);
      assert.equal(
        (await start({ code_challenge_method: "plain" })).status,
        400,
      );
      const started = await start();
      assert.equal(started.status, 303);
      const requestId = new URL(
        started.headers.get("Location"),
      ).searchParams.get("request");
      const cookie = started.headers.get("Set-Cookie").split(";")[0];
      const consent = base + "/consent/" + requestId;
      assert.equal((await call(consent)).status, 401);
      const signed = { Authorization: a, Cookie: cookie };
      const details = await (await call(consent, "GET", signed)).json();
      assert.equal(details.self_registered, true);
      assert.equal(details.client_name, "synthetic-agent.example.com");
      assert.equal(details.redirect_uri, redirect);
      assert.equal(
        (
          await call(
            consent,
            "POST",
            { ...signed, Origin: "https://other.example.com" },
            JSON.stringify({ approve: true }),
          )
        ).status,
        403,
      );
      assert.equal(
        DB.database.prepare("SELECT COUNT(*) AS n FROM mcp_oauth_grants").get()
          .n,
        0,
      );
      const decided = await call(
        consent,
        "POST",
        { ...signed, Origin: site },
        JSON.stringify({ approve: true }),
      );
      assert.equal(decided.status, 200);
      const callbackURL = new URL((await decided.json()).redirect);
      assert.equal(callbackURL.origin + callbackURL.pathname, redirect);
      assert.equal(callbackURL.searchParams.get("state"), state);
      const code = callbackURL.searchParams.get("code");
      const token = (changes = {}) =>
        call(
          base + "/token",
          "POST",
          {
            "Content-Type": "application/x-www-form-urlencoded",
            Origin: redirectOrigin,
          },
          new URLSearchParams({
            grant_type: "authorization_code",
            client_id: clientId,
            resource,
            code,
            redirect_uri: redirect,
            code_verifier: verifier,
            ...changes,
          }),
        );
      assert.equal(
        (await token({ code_verifier: "x".repeat(43) })).status,
        400,
      );
      const tokenResponse = await token();
      assert.equal(tokenResponse.status, 200);
      const tokens = await tokenResponse.json();
      assert.equal((await token()).status, 400);
      assert.ok(
        DB.database
          .prepare("SELECT expires_at FROM mcp_public_dynamic_clients")
          .get().expires_at >
          Math.floor(Date.now() / 1000) + 89 * 86400,
      );
      const mcp = (method, params = {}, origin = redirectOrigin) =>
        call(
          base,
          "POST",
          {
            "Content-Type": "application/json",
            Authorization: "Bearer " + tokens.access_token,
            Origin: origin,
          },
          JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        );
      assert.equal(
        (await mcp("tools/list", {}, "https://other.example.com")).status,
        403,
      );
      const list = (await (await mcp("tools/list")).json()).result.tools;
      assert.equal(list.length, 8);
      for (const tool of list) {
        const response = await (
          await mcp("tools/call", {
            name: tool.name,
            arguments:
              tool.name === "open_history_section"
                ? { section: "account" }
                : {},
          })
        ).json();
        assert.ok(response.result);
        assert.doesNotMatch(
          JSON.stringify(response),
          /synthetic-dcr|password_hash|hoa_|hor_|hpc_/,
        );
      }
      const grants = await (
        await call(base + "/grants", "GET", { Authorization: a })
      ).json();
      assert.equal(grants.grants[0].self_registered, true);
      const grantId = grants.grants[0].id;
      assert.equal(
        (
          await call(base + "/grants/" + grantId, "DELETE", {
            Authorization: a,
            Origin: site,
          })
        ).status,
        200,
      );
      assert.equal((await mcp("tools/list")).status, 401);
      env.PUBLIC_MCP_DCR_ENABLED = "false";
      assert.equal((await authMeta()).registration_endpoint, undefined);
      assert.equal((await start()).status, 503);
      const oldGrants = await (
        await call(base + "/grants", "GET", { Authorization: a })
      ).json();
      assert.equal(oldGrants.grants[0].revoked, true);
      assert.equal(oldGrants.grants[0].client_available, false);
      assert.deepEqual(
        DB.database.prepare("SELECT * FROM users").all(),
        priorUser,
      );
      assert.doesNotMatch(
        JSON.stringify(
          DB.database
            .prepare(
              "SELECT details FROM audit_logs WHERE target_type='public_oauth'",
            )
            .all(),
        ),
        /hoa_|hor_|hpc_|[0-9a-f]{64}/,
      );
    },
  );
}

test("DCR uses fixed minute, per-origin and total storage limits and removes expired unapproved rows", async (t) => {
  const DB = new IsolatedD1();
  t.after(() => DB.close());
  DB.database.exec(fullSchema);
  const env = {
    DB,
    JWT_SECRET: "synthetic-only",
    PUBLIC_MCP_ISSUER: site,
    PUBLIC_MCP_CLIENTS: "[]",
    PUBLIC_MCP_DCR_ENABLED: "true",
  };
  const now = Math.floor(Date.now() / 1000);
  const insert = DB.database.prepare(
    "INSERT INTO mcp_public_dynamic_clients(client_id,redirect_uri,callback_origin,created_at,expires_at) VALUES(?,?,?,?,?)",
  );
  const register = (callback, origin) =>
    worker.fetch(
      new Request(resource + "/register", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: origin || "https://caller.example.com",
          "X-Forwarded-For": "203.0.113.1",
        },
        body: JSON.stringify({
          redirect_uris: [callback],
          token_endpoint_auth_method: "none",
        }),
      }),
      env,
      {},
    );
  const origin = "https://capacity.example.com";
  for (let n = 0; n < 25; n++)
    insert.run(
      "dcr_" + String(n).padStart(64, "0"),
      origin + "/cb" + n,
      origin,
      now,
      now + 10000,
    );
  assert.equal((await register(origin + "/extra")).status, 429);
  assert.equal((await register(origin + "/cb1")).status, 201);
  DB.database.exec("DELETE FROM mcp_public_dynamic_clients");
  DB.database.exec("DELETE FROM mcp_oauth_rate_limits");
  for (let n = 0; n < 2000; n++)
    insert.run(
      "dcr_" + String(n).padStart(64, "0"),
      "https://cap" + n + ".example.com/cb",
      "https://cap" + n + ".example.com",
      now,
      now + 10000,
    );
  assert.equal(
    (await register("https://new-capacity.example.com/cb")).status,
    429,
  );
  DB.database.exec(
    "UPDATE mcp_public_dynamic_clients SET expires_at=0 WHERE callback_origin='https://cap0.example.com'",
  );
  assert.equal(
    (await register("https://new-capacity.example.com/cb")).status,
    201,
  );
  assert.equal(
    DB.database
      .prepare("SELECT COUNT(*) AS n FROM mcp_public_dynamic_clients")
      .get().n,
    2000,
  );
  DB.database.exec(
    "DELETE FROM mcp_public_dynamic_clients; DELETE FROM mcp_oauth_rate_limits",
  );
  const rateOrigin = "https://rate-limit.example.com";
  for (let n = 0; n < 5; n++)
    assert.equal((await register(rateOrigin + "/cb")).status, 201);
  assert.equal(
    (await register(rateOrigin + "/cb", "https://different-origin.example.com"))
      .status,
    429,
  );
  DB.database.exec("DELETE FROM mcp_oauth_rate_limits");
  // Use real server-generated minute bucket without relying on self-reported client IP.
  DB.database
    .prepare(
      "INSERT INTO mcp_oauth_rate_limits(bucket_key,window_start,used) VALUES('registration:global',?,30)",
    )
    .run(Math.floor(Date.now() / 60_000) * 60);
  assert.equal(
    (await register("https://different.example.com/cb")).status,
    429,
  );
});

test("Cloudflare runtime source quotas cannot be bypassed by changing claimed origin or IPv6 privacy addresses", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const DB = new IsolatedD1();
  t.after(() => DB.close());
  DB.database.exec(fullSchema);
  const env = {
    DB,
    JWT_SECRET: "synthetic-keyed-hash-secret",
    PUBLIC_MCP_ISSUER: site,
    PUBLIC_MCP_CLIENTS: "[]",
    PUBLIC_MCP_DCR_ENABLED: "true",
  };
  async function register(n, connecting, runtime = true) {
    const request = new Request(resource + "/register", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": connecting,
        "X-Forwarded-For": "198.51.100." + n,
        Origin: "https://caller" + n + ".example.com",
      },
      body: JSON.stringify({
        redirect_uris: ["https://client" + n + ".example.com/cb"],
        token_endpoint_auth_method: "none",
      }),
    });
    if (runtime)
      Object.defineProperty(request, "cf", { value: { colo: "SJC" } });
    return worker.fetch(request, env, {});
  }
  // Concurrent callers varying callback domain and self-reported IP on one source.
  const concurrent = await Promise.all(
    Array.from({ length: 12 }, (_, n) => register(n, "203.0.113.42")),
  );
  assert.equal(concurrent.filter((r) => r.status === 201).length, 8);
  assert.equal(concurrent.filter((r) => r.status === 429).length, 4);
  const flood = await Promise.all(
    Array.from({ length: 60 }, (_, n) => register(100 + n, "203.0.113.42")),
  );
  assert.ok(flood.every((r) => r.status === 429));
  assert.equal(
    DB.database
      .prepare(
        "SELECT used FROM mcp_oauth_rate_limits WHERE bucket_key='registration:global'",
      )
      .get().used,
    8,
  );
  assert.equal((await register(13, "203.0.113.43")).status, 201);
  const bucketKeys = DB.database
    .prepare("SELECT bucket_key FROM mcp_oauth_rate_limits")
    .all();
  assert.doesNotMatch(JSON.stringify(bucketKeys), /203\.0\.113|198\.51\.100/);
  assert.equal(
    bucketKeys.filter((r) =>
      r.bucket_key.startsWith("registration:source-day:"),
    ).length,
    2,
  );
  DB.database.exec("DELETE FROM mcp_oauth_rate_limits");
  const ipv6 = await Promise.all(
    Array.from({ length: 10 }, (_, n) =>
      register(30 + n, "2001:db8:abcd:1234::" + (n + 1).toString(16)),
    ),
  );
  assert.equal(ipv6.filter((r) => r.status === 201).length, 8);
  assert.equal(ipv6.filter((r) => r.status === 429).length, 2);
  DB.database.exec(
    "UPDATE mcp_oauth_rate_limits SET used=40 WHERE bucket_key LIKE 'registration:source-day:%'; DELETE FROM mcp_oauth_rate_limits WHERE bucket_key NOT LIKE 'registration:source-day:%'",
  );
  assert.equal((await register(42, "2001:db8:abcd:1234::9")).status, 429);
  DB.database.exec("DELETE FROM mcp_oauth_rate_limits");
  // Header without actual runtime metadata is not accepted as a source identity.
  const nonEdge = await Promise.all(
    Array.from({ length: 10 }, (_, n) =>
      register(50 + n, "203.0.113.42", false),
    ),
  );
  assert.ok(nonEdge.every((r) => r.status === 201));
  assert.equal(
    DB.database
      .prepare(
        "SELECT COUNT(*) AS n FROM mcp_oauth_rate_limits WHERE bucket_key LIKE 'registration:source-%'",
      )
      .get().n,
    0,
  );
});

for (const kind of ["worker", "pages"]) {
  test(
    kind + " native loopback DCR remains exact, origin-bound and isolated",
    async (t) => {
      const DB = new IsolatedD1();
      t.after(() => DB.close());
      DB.database.exec(fullSchema);
      DB.database.exec(
        "INSERT INTO users(id,username,password_hash) VALUES (1,'synthetic-native-user','unused')",
      );
      const env = {
        DB,
        JWT_SECRET: "synthetic-native-only",
        PUBLIC_MCP_ISSUER: site,
        PUBLIC_MCP_CLIENTS: "[]",
        PUBLIC_MCP_DCR_ENABLED: "true",
      };
      const auth =
        "Bearer " +
        (await signJWT(
          {
            userId: 1,
            exp: Math.floor(Date.now() / 1000) + 3600,
          },
          env.JWT_SECRET,
        ));
      async function call(path, method = "GET", headers = {}, body) {
        const request = new Request(site + path, { method, headers, body });
        if (kind === "worker") return worker.fetch(request, env, {});
        return pages({
          request,
          env,
          params: { path: new URL(request.url).pathname.slice(5).split("/") },
        });
      }
      const register = (uri, application_type) =>
        call(
          base + "/register",
          "POST",
          {
            "Content-Type": "application/json",
          },
          JSON.stringify({
            redirect_uris: [uri],
            application_type,
            token_endpoint_auth_method: "none",
            grant_types: ["authorization_code", "refresh_token"],
            response_types: ["code"],
            scope,
          }),
        );
      for (const bad of [
        "http://localhost/callback",
        "http://localhost:80/callback",
        "http://localhost:08787/callback",
        "http://localhost:0/callback",
        "http://localhost:65536/callback",
        "http://localhost:8787",
        "http://LOCALHOST:8787/callback",
        "http://localhost.:8787/callback",
        "http://localhost.evil:8787/callback",
        "http://127.0.0.2:8787/callback",
        "http://127.1:8787/callback",
        "http://2130706433:8787/callback",
        "http://0x7f000001:8787/callback",
        "http://192.168.1.1:8787/callback",
        "http://[0:0:0:0:0:0:0:1]:8787/callback",
        "http://[::ffff:127.0.0.1]:8787/callback",
        "http://user:pass@localhost:8787/callback",
        "http://localhost:8787/callback?q=1",
        "http://localhost:8787/callback#fragment",
        "http://localhost:8787/%63allback",
        "http://localhost:8787/../callback",
        "http://localhost:8787//callback",
        "http://localhost:8787/*",
        "http://localhost:8787/foo\\callback",
        "http://agent.example.com:8787/callback",
      ]) {
        assert.equal((await register(bad, "native")).status, 400, bad);
      }
      // Clients declaring the OIDC default "web" may still register a
      // canonical loopback callback and start authorization with it.
      {
        const redirect = "http://localhost:8787/callback";
        const response = await register(redirect, "web");
        assert.equal(response.status, 201, await response.clone().text());
        const registered = await response.json();
        assert.equal(registered.application_type, "native");
        assert.deepEqual(registered.redirect_uris, [redirect]);
        const start = await call(
          base +
            "/authorize?" +
            new URLSearchParams({
              response_type: "code",
              client_id: registered.client_id,
              redirect_uri: redirect,
              resource,
              scope,
              state,
              code_challenge: challenge,
              code_challenge_method: "S256",
            }),
        );
        assert.equal(start.status, 303);
        assert.match(start.headers.get("Location"), /authorize-agent/);
      }
      const callbacks = [
        "http://localhost:8787/callback",
        "http://127.0.0.1:8788/oauth/callback",
        "http://[::1]:8789/callback",
      ];
      for (const [index, redirect] of callbacks.entries()) {
        const response = await register(
          redirect,
          index === 1 ? undefined : "native",
        );
        assert.equal(response.status, 201, await response.clone().text());
        const registered = await response.json();
        assert.equal(registered.application_type, "native");
        assert.deepEqual(registered.redirect_uris, [redirect]);
        assert.equal(registered.client_secret, undefined);
        assert.equal(registered.token_endpoint_auth_method, "none");
        const id = registered.client_id;
        const origin = new URL(redirect).origin;
        const wrong = origin.replace(/:\d+$/, ":9191");
        const preflight = await call(base, "OPTIONS", { Origin: origin });
        assert.equal(preflight.status, 204);
        assert.equal(
          preflight.headers.get("Access-Control-Allow-Origin"),
          origin,
        );
        assert.equal(
          preflight.headers.get("Access-Control-Allow-Credentials"),
          null,
        );
        assert.equal(
          (await call(base, "OPTIONS", { Origin: wrong })).status,
          403,
        );
        const start = (changes = {}) =>
          call(
            base +
              "/authorize?" +
              new URLSearchParams({
                response_type: "code",
                client_id: id,
                redirect_uri: redirect,
                resource,
                scope,
                state,
                code_challenge: challenge,
                code_challenge_method: "S256",
                ...changes,
              }),
          );
        for (const abuse of [
          { redirect_uri: wrong + new URL(redirect).pathname },
          { redirect_uri: redirect + "/wrong" },
          { scope: "private:*" },
          { resource: site },
          { code_challenge_method: "plain" },
        ]) {
          const r = await start(abuse);
          assert.equal(r.status, 400);
          assert.equal(r.headers.get("Location"), null);
        }
        const initial = await start();
        assert.equal(initial.status, 303);
        const cookie = initial.headers.get("Set-Cookie");
        assert.match(cookie, /Secure; HttpOnly; SameSite=Lax/);
        const signed = { Authorization: auth, Cookie: cookie.split(";")[0] };
        const consent =
          base +
          "/consent/" +
          new URL(initial.headers.get("Location")).searchParams.get("request");
        assert.equal((await call(consent)).status, 401);
        const details = await (await call(consent, "GET", signed)).json();
        assert.equal(details.self_registered, true);
        assert.equal(details.redirect_uri, redirect);
        assert.equal(details.redirect_origin, origin);
        const denied = await call(
          consent,
          "POST",
          { ...signed, Origin: origin },
          JSON.stringify({ approve: true }),
        );
        assert.equal(denied.status, 403);
        assert.equal(denied.headers.get("Access-Control-Allow-Origin"), null);
        const resolved = await call(
          consent,
          "POST",
          { ...signed, Origin: site },
          JSON.stringify({ approve: true }),
        );
        assert.equal(resolved.status, 200);
        const callback = new URL((await resolved.json()).redirect);
        assert.equal(callback.origin + callback.pathname, redirect);
        assert.equal(callback.searchParams.get("iss"), site);
        assert.equal(callback.searchParams.get("state"), state);
        assert.match(callback.searchParams.get("code"), /^[0-9a-f]{64}$/);
        const form = (path, body, requestOrigin = origin) =>
          call(
            path,
            "POST",
            {
              "Content-Type": "application/x-www-form-urlencoded",
              Origin: requestOrigin,
            },
            new URLSearchParams(body),
          );
        const exchange = (changes = {}, requestOrigin = origin) =>
          form(
            base + "/token",
            {
              grant_type: "authorization_code",
              client_id: id,
              resource,
              code: callback.searchParams.get("code"),
              redirect_uri: redirect,
              code_verifier: verifier,
              ...changes,
            },
            requestOrigin,
          );
        assert.equal(
          (await exchange({ code_verifier: "x".repeat(43) })).status,
          400,
        );
        assert.equal(
          (await exchange({ redirect_uri: redirect + "/wrong" })).status,
          400,
        );
        assert.equal((await exchange({}, wrong)).status, 403);
        const exchanged = await exchange();
        assert.equal(exchanged.status, 200, await exchanged.clone().text());
        assert.equal(
          exchanged.headers.get("Access-Control-Allow-Origin"),
          origin,
        );
        assert.equal(
          exchanged.headers.get("Access-Control-Allow-Credentials"),
          null,
        );
        const tokens = await exchanged.json();
        assert.equal((await exchange()).status, 400);
        const mcp = (method, params = {}, requestOrigin = origin) =>
          call(
            base,
            "POST",
            {
              "Content-Type": "application/json",
              Origin: requestOrigin,
              Authorization: "Bearer " + tokens.access_token,
            },
            JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
          );
        assert.equal((await mcp("tools/list", {}, wrong)).status, 403);
        const previousOrigin = index
          ? new URL(callbacks[index - 1]).origin
          : null;
        if (previousOrigin)
          assert.equal(
            (await mcp("tools/list", {}, previousOrigin)).status,
            403,
          );
        const tools = (await (await mcp("tools/list")).json()).result.tools;
        assert.equal(tools.length, 8);
        for (const tool of tools) {
          const data = await (
            await mcp("tools/call", {
              name: tool.name,
              arguments:
                tool.name === "open_history_section"
                  ? { section: "account" }
                  : {},
            })
          ).json();
          assert.ok(data.result);
          assert.doesNotMatch(
            JSON.stringify(data),
            /synthetic-native-user|password_hash|hoa_|hor_|hpc_/,
          );
        }
        assert.equal(
          (
            await form(
              base + "/revoke",
              { client_id: id, token: tokens.access_token },
              wrong,
            )
          ).status,
          403,
        );
        assert.equal(
          (
            await form(base + "/revoke", {
              client_id: id,
              token: tokens.access_token,
            })
          ).status,
          200,
        );
        assert.equal((await mcp("tools/list")).status, 401);
      }
      assert.equal(
        DB.database
          .prepare("SELECT COUNT(*) AS n FROM mcp_public_dynamic_clients")
          .get().n,
        3,
      );
      assert.equal(
        DB.database
          .prepare(
            "SELECT COUNT(*) AS n FROM mcp_oauth_grants WHERE revoked_at IS NOT NULL",
          )
          .get().n,
        3,
      );
    },
  );
}

for (const kind of ["worker", "pages"]) {
  test(
    kind +
      " lists owned public application grants using a verified website session",
    async (t) => {
      const DB = new IsolatedD1();
      t.after(() => DB.close());
      DB.database.exec(fullSchema);
      DB.database.exec(
        "INSERT INTO users(id,username,password_hash) VALUES(1,'synthetic-cookie-owner','unused')",
      );
      const env = {
        DB,
        AUTH_UNIFIED_ENABLED: "true",
        JWT_SECRET: "synthetic-session-secret",
        PUBLIC_MCP_ISSUER: site,
        PUBLIC_MCP_CLIENTS: JSON.stringify([
          {
            id: "synthetic-client",
            name: "Synthetic Agent",
            redirect_uri: redirect,
          },
        ]),
      };
      const { createInteractiveSession, revokeInteractiveSession } =
        await import(
          kind === "worker"
            ? "../worker/src/auth/session-store.js"
            : "../functions/_lib/auth/session-store.js"
        );
      const issued = await createInteractiveSession(
        env,
        new Request(site + "/api/auth/login", {
          method: "POST",
          headers: { Origin: site },
        }),
        {
          userId: 1,
          sessionEpoch: 0,
          methods: ["password"],
          assurance: "single",
        },
      );
      const call = (headers = {}) => {
        const request = new Request(site + base + "/grants", { headers });
        return kind === "worker"
          ? worker.fetch(request, env, {})
          : pages({
              request,
              env,
              params: { path: ["mcp", "public", "grants"] },
            });
      };
      const headers = {
        Cookie: issued.cookie.split(";")[0],
        "X-Expected-Session": issued.session.id,
      };
      assert.equal((await call()).status, 401);
      const own = await call(headers);
      assert.equal(own.status, 200);
      assert.deepEqual((await own.json()).grants, []);
      const stamp = Math.floor(Date.now() / 1000);
      DB.database
        .prepare(
          "INSERT INTO mcp_oauth_grants(id,user_id,client_id,redirect_uri,resource,scope,access_hash,refresh_hash,access_expires_at,expires_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
        )
        .run(
          "00000000-0000-4000-8000-000000000001",
          1,
          "synthetic-client",
          redirect,
          resource,
          scope,
          "isolated-fixture-unused-access",
          "isolated-fixture-unused-refresh",
          stamp + 60,
          stamp + 300,
          stamp,
          stamp,
        );
      const revokeRequest = new Request(
        site + base + "/grants/00000000-0000-4000-8000-000000000001",
        { method: "DELETE", headers: { ...headers, Origin: site } },
      );
      const revoked =
        kind === "worker"
          ? await worker.fetch(revokeRequest, env, {})
          : await pages({
              request: revokeRequest,
              env,
              params: {
                path: [
                  "mcp",
                  "public",
                  "grants",
                  "00000000-0000-4000-8000-000000000001",
                ],
              },
            });
      assert.equal(revoked.status, 200);
      assert.equal((await revoked.json()).revoked, true);
      assert.ok(
        DB.database
          .prepare("SELECT revoked_at FROM mcp_oauth_grants WHERE id=?")
          .get("00000000-0000-4000-8000-000000000001").revoked_at,
      );
      await revokeInteractiveSession(env, {
        userId: 1,
        sessionId: issued.session.id,
      });
      assert.equal((await call(headers)).status, 401);
    },
  );
}

for (const kind of ["worker", "pages"])
  test(`${kind} a normally authenticated website session can explicitly approve its own public Agent consent after recent confirmation`, async (t) => {
    const DB = new IsolatedD1();
    t.after(() => DB.close());
    DB.database.exec(fullSchema);
    const root = kind === "worker" ? "../worker/src/" : "../functions/_lib/";
    const { hashPassword } = await import(root + "utils.js");
    const fixture = {
      username: "synthetic-consent-owner",
      password: "synthetic normal consent login phrase",
    };
    DB.database
      .prepare("INSERT INTO users(id,username,password_hash) VALUES(1,?,?)")
      .run(fixture.username, await hashPassword(fixture.password));
    const env = {
      DB,
      AUTH_UNIFIED_ENABLED: "true",
      JWT_SECRET: "synthetic-session-only",
      PUBLIC_MCP_ISSUER: site,
      PUBLIC_MCP_CLIENTS: JSON.stringify([
        {
          id: "synthetic-client",
          name: "Synthetic Agent",
          redirect_uri: redirect,
        },
      ]),
    };
    const call = (path, method = "GET", headers = {}, body) => {
      const request = new Request(site + path, { method, headers, body });
      return kind === "worker"
        ? worker.fetch(request, env, {})
        : pages({
            request,
            env,
            params: { path: new URL(request.url).pathname.slice(5).split("/") },
          });
    };
    const login = await call(
      "/api/auth/login",
      "POST",
      { Origin: site, "Content-Type": "application/json" },
      JSON.stringify(fixture),
    );
    assert.equal(login.status, 200);
    const authenticated = await login.json();
    assert.equal(authenticated.status, "authenticated");
    const sessionCookie = login.headers
      .getSetCookie()
      .map((x) => x.split(";")[0])
      .find((x) => x.startsWith("__Host-history-session="));
    assert.ok(sessionCookie);
    const start = await call(
      base +
        "/authorize?" +
        new URLSearchParams({
          response_type: "code",
          client_id: "synthetic-client",
          redirect_uri: redirect,
          scope,
          resource,
          state,
          code_challenge: challenge,
          code_challenge_method: "S256",
        }),
    );
    assert.equal(start.status, 303);
    const consentCookie = start.headers
      .getSetCookie()
      .map((x) => x.split(";")[0])
      .find((x) => x.startsWith(cookieName + "="));
    assert.ok(consentCookie);
    const requestId = new URL(start.headers.get("Location")).searchParams.get(
      "request",
    );
    const consentPath = base + "/consent/" + requestId;
    const headers = {
      Cookie: [sessionCookie, consentCookie].join("; "),
      "X-Expected-Session": authenticated.session.id,
    };
    const consentPage = await call(consentPath, "GET", headers);
    assert.equal(
      consentPage.status,
      200,
      "normal signed-in user could not open their own explicit consent",
    );
    assert.equal((await consentPage.json()).recent_confirmation_required, true);
    assert.equal(
      DB.database.prepare("SELECT COUNT(*) AS n FROM mcp_oauth_grants").get().n,
      0,
    );

    const writeHeaders = {
      ...headers,
      Origin: site,
      "Content-Type": "application/json",
    };
    const beforeConfirmation = await call(
      consentPath,
      "POST",
      writeHeaders,
      JSON.stringify({ approve: true }),
    );
    assert.equal(beforeConfirmation.status, 401);
    // The centralized request gate may reject before endpoint-specific response shaping.
    assert.ok((await beforeConfirmation.json()).error);
    assert.equal(
      DB.database.prepare("SELECT COUNT(*) AS n FROM mcp_oauth_grants").get().n,
      0,
    );
    const recent = await call(
      "/api/auth/reauth/start",
      "POST",
      writeHeaders,
      JSON.stringify({ purpose: "mcp_authorization" }),
    );
    assert.equal(recent.status, 200);
    const verified = await call(
      "/api/auth/reauth/verify",
      "POST",
      writeHeaders,
      JSON.stringify({
        transactionId: (await recent.json()).transactionId,
        method: "password",
        proof: fixture.password,
      }),
    );
    assert.equal(verified.status, 200);
    const approved = await call(
      consentPath,
      "POST",
      writeHeaders,
      JSON.stringify({ approve: true }),
    );
    assert.equal(
      approved.status,
      200,
      "authenticated owner could not submit explicit recently-confirmed consent",
    );
    const callback = new URL((await approved.json()).redirect);
    assert.equal(callback.origin + callback.pathname, redirect);
    assert.equal(callback.searchParams.get("state"), state);
    assert.ok(callback.searchParams.get("code"));
    const exchange = await call(
      base + "/token",
      "POST",
      { "Content-Type": "application/x-www-form-urlencoded" },
      new URLSearchParams({
        grant_type: "authorization_code",
        client_id: "synthetic-client",
        resource,
        redirect_uri: redirect,
        code: callback.searchParams.get("code"),
        code_verifier: verifier,
      }),
    );
    assert.equal(exchange.status, 200);
    assert.equal((await exchange.json()).scope, scope);
    const listed = await call(base + "/grants", "GET", headers);
    assert.equal(listed.status, 200);
    const grants = (await listed.json()).grants;
    assert.equal(grants.length, 1);
    assert.equal(grants[0].scope, scope);
    const revoked = await call(
      base + "/grants/" + grants[0].id,
      "DELETE",
      writeHeaders,
    );
    assert.equal(revoked.status, 200);
    assert.equal(
      DB.database
        .prepare(
          "SELECT count(*) AS n FROM mcp_oauth_grants WHERE user_id=1 AND revoked_at IS NOT NULL",
        )
        .get().n,
      1,
    );
  });
