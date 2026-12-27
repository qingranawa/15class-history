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
