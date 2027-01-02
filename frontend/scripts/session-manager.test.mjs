import assert from "node:assert/strict";
import test from "node:test";
import { z } from "zod";
import { createAppQueryClient } from "../src/api/query-client.ts";
import {
  BrowserSessionCredentialStore,
  selectLegacyTokenKey,
  SessionManager,
  sessionIdentitySchema,
  sessionQueryKey,
} from "../src/session/session-manager.ts";

const identitySchema = z.object({ id: z.number() });

function jsonResponse(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

function identity(overrides = {}) {
  return {
    id: 17,
    username: "history-editor",
    role: "DraftWriter",
    accessLevel: 2,
    rosterVerified: true,
    ...overrides,
  };
}

function createCredentials(initialToken = "session-token") {
  let token = initialToken;
  return {
    credentials: {
      getAccessToken: () => token,
      clearAccessToken: (expectedToken) => {
        if (expectedToken === undefined || expectedToken === token)
          token = null;
      },
      setToken: (nextToken) => {
        token = nextToken;
      },
    },
    get token() {
      return token;
    },
  };
}

test("legacy credential selection follows the existing site/admin entry scope", () => {
  assert.equal(selectLegacyTokenKey("/login.html", ""), "site_token");
  assert.equal(selectLegacyTokenKey("/editorial.html", "?own=1"), "site_token");
  assert.equal(
    selectLegacyTokenKey("/editorial.html", "?embedded=1"),
    "admin_token",
  );
  assert.equal(selectLegacyTokenKey("/admin.html", ""), "admin_token");
  assert.equal(selectLegacyTokenKey("/history/admin.html", ""), "admin_token");
  assert.equal(selectLegacyTokenKey("/admin.html/", ""), "site_token");
  assert.equal(
    selectLegacyTokenKey("/history/editorial.html/", "?embedded=1"),
    "site_token",
  );
});

test("identity and permission changes cancel requests, clear cache, and reject late results", async () => {
  const queryClient = createAppQueryClient();
  const credentials = createCredentials();
  let capturedSignal;
  let resolveFetch;
  const manager = new SessionManager({
    queryClient,
    credentials: credentials.credentials,
    fetcher: async (_input, init) => {
      capturedSignal = init.signal;
      return new Promise((resolve) => {
        resolveFetch = resolve;
      });
    },
  });

  const prior = manager.setIdentity(identity());
  const priorKey = sessionQueryKey(prior, ["private-records"]);
  queryClient.setQueryData(priorKey, [{ id: 8 }]);
  const pending = manager.request(prior, "/api/private", identitySchema);

  assert.ok(capturedSignal);
  const next = manager.setIdentity(
    identity({ id: 29, username: "new-editor" }),
  );
  assert.equal(capturedSignal.aborted, true);
  assert.equal(queryClient.getQueryData(priorKey), undefined);
  assert.notDeepEqual(
    sessionQueryKey(prior, ["private-records"]),
    sessionQueryKey(next, ["private-records"]),
  );

  resolveFetch(jsonResponse({ id: 8 }));
  await assert.rejects(pending, (error) => error?.name === "AbortError");
});

test("identical identity revalidation preserves state while permission changes rotate it", () => {
  const queryClient = createAppQueryClient();
  const credentials = createCredentials();
  const manager = new SessionManager({
    queryClient,
    credentials: credentials.credentials,
  });
  const current = manager.setIdentity(identity());
  const cacheKey = sessionQueryKey(current, ["summary"]);
  queryClient.setQueryData(cacheKey, { count: 1 });

  assert.strictEqual(manager.setIdentity(identity()), current);
  assert.deepEqual(queryClient.getQueryData(cacheKey), { count: 1 });

  const changed = manager.setIdentity(
    identity({ role: "Reviewer", accessLevel: 3 }),
  );
  assert.equal(changed.epoch, current.epoch + 1);
  assert.equal(queryClient.getQueryData(cacheKey), undefined);
});

test("restore validates /auth/me and sign-out revokes the original credential after local cleanup", async () => {
  const queryClient = createAppQueryClient();
  const credentials = createCredentials("site-session-token");
  const requests = [];
  const manager = new SessionManager({
    queryClient,
    credentials: credentials.credentials,
    fetcher: async (input, init) => {
      requests.push({
        input,
        method: init.method ?? "GET",
        authorization: new Headers(init.headers).get("Authorization"),
      });
      if (input === "/api/auth/me") return jsonResponse(identity());
      if (input === "/api/auth/revoke-session")
        return jsonResponse({ revoked: true });
      throw new Error("unexpected request");
    },
  });

  assert.equal(manager.getSnapshot().status, "restoring");
  const restored = await manager.restoreSession();
  assert.deepEqual(restored.identity, identity());
  assert.equal(restored.status, "authenticated");
  const privateKey = sessionQueryKey(restored, ["private-records"]);
  queryClient.setQueryData(privateKey, [{ id: 8 }]);

  assert.equal(await manager.signOut(), true);
  assert.equal(credentials.token, null);
  assert.equal(manager.getSnapshot().identity, null);
  assert.equal(manager.getSnapshot().status, "anonymous");
  assert.equal(queryClient.getQueryData(privateKey), undefined);
  assert.deepEqual(
    requests.map(({ input, method }) => [input, method]),
    [
      ["/api/auth/me", "GET"],
      ["/api/auth/revoke-session", "POST"],
    ],
  );
  assert.ok(
    requests.every(
      (request) => request.authorization === "Bearer site-session-token",
    ),
  );
});

test("401 clears only the active credential and drops all cached session data", async () => {
  const queryClient = createAppQueryClient();
  const credentials = createCredentials("expired-token");
  const manager = new SessionManager({
    queryClient,
    credentials: credentials.credentials,
    fetcher: async () => jsonResponse({ error: "登录状态已过期" }, 401),
  });
  const snapshot = manager.setIdentity(identity());
  const cacheKey = sessionQueryKey(snapshot, ["private-records"]);
  queryClient.setQueryData(cacheKey, [{ id: 8 }]);

  await assert.rejects(
    manager.request(snapshot, "/api/private", identitySchema),
    (error) => error?.status === 401,
  );
  assert.equal(credentials.token, null);
  assert.equal(manager.getSnapshot().identity, null);
  assert.equal(queryClient.getQueryData(cacheKey), undefined);
});

test("a changed credential is rejected before it can populate the prior account cache", async () => {
  const queryClient = createAppQueryClient();
  const credentials = createCredentials("first-account-token");
  let fetchCount = 0;
  const manager = new SessionManager({
    queryClient,
    credentials: credentials.credentials,
    fetcher: async () => {
      fetchCount += 1;
      return jsonResponse({ id: 8 });
    },
  });
  const snapshot = manager.setIdentity(identity());
  const cacheKey = sessionQueryKey(snapshot, ["private-records"]);
  queryClient.setQueryData(cacheKey, [{ id: 8 }]);
  credentials.credentials.setToken("second-account-token");

  await assert.rejects(
    manager.request(snapshot, "/api/private", identitySchema),
    (error) => error?.name === "AbortError",
  );
  assert.equal(fetchCount, 0);
  assert.equal(credentials.token, "second-account-token");
  assert.equal(manager.getSnapshot().identity, null);
  assert.equal(queryClient.getQueryData(cacheKey), undefined);
});

test("a credential changed in flight invalidates the old snapshot before its response is returned", async () => {
  const queryClient = createAppQueryClient();
  const credentials = createCredentials("first-account-token");
  let resolveFetch;
  const manager = new SessionManager({
    queryClient,
    credentials: credentials.credentials,
    fetcher: async () =>
      new Promise((resolve) => {
        resolveFetch = resolve;
      }),
  });
  const snapshot = manager.setIdentity(identity());
  const cacheKey = sessionQueryKey(snapshot, ["private-records"]);
  queryClient.setQueryData(cacheKey, [{ id: 8 }]);
  const pending = manager.request(snapshot, "/api/private", identitySchema);

  credentials.credentials.setToken("second-account-token");
  resolveFetch(jsonResponse({ id: 8 }));

  await assert.rejects(pending, (error) => error?.name === "AbortError");
  assert.equal(credentials.token, "second-account-token");
  assert.equal(manager.getSnapshot().identity, null);
  assert.equal(queryClient.getQueryData(cacheKey), undefined);
});

test("403 triggers identity revalidation and clears data before new permissions are exposed", async () => {
  const queryClient = createAppQueryClient();
  const credentials = createCredentials("active-token");
  const manager = new SessionManager({
    queryClient,
    credentials: credentials.credentials,
    fetcher: async (input) => {
      if (input === "/api/private") {
        return jsonResponse({ error: "无权访问" }, 403);
      }
      if (input === "/api/auth/me") {
        return jsonResponse(identity({ role: "Reviewer", accessLevel: 3 }));
      }
      throw new Error("unexpected request");
    },
  });
  const snapshot = manager.setIdentity(identity());
  const cacheKey = sessionQueryKey(snapshot, ["private-records"]);
  queryClient.setQueryData(cacheKey, [{ id: 8 }]);

  await assert.rejects(
    manager.request(snapshot, "/api/private", identitySchema),
    (error) => error?.status === 403,
  );
  assert.equal(manager.getSnapshot().identity?.role, "Reviewer");
  assert.equal(manager.getSnapshot().identity?.accessLevel, 3);
  assert.equal(queryClient.getQueryData(cacheKey), undefined);
});

test("sign-out synchronously retires reads and cache before a delayed revoke", async () => {
  const queryClient = createAppQueryClient();
  const credentials = createCredentials("first-token");
  const read = Promise.withResolvers();
  const revoke = Promise.withResolvers();
  let readSignal;
  let revokeHeader;
  const manager = new SessionManager({
    queryClient,
    credentials: credentials.credentials,
    fetcher: async (input, init) => {
      if (input === "/api/private") {
        readSignal = init.signal;
        return read.promise;
      }
      if (input === "/api/auth/revoke-session") {
        revokeHeader = new Headers(init.headers).get("Authorization");
        return revoke.promise;
      }
      throw new Error("unexpected request");
    },
  });
  const prior = manager.setIdentity(identity());
  const key = sessionQueryKey(prior, ["private-records"]);
  queryClient.setQueryData(key, [{ id: 8 }]);
  const pending = manager.request(prior, "/api/private", identitySchema);

  const signingOut = manager.signOut();
  assert.equal(credentials.token, null);
  assert.equal(manager.getSnapshot().status, "anonymous");
  assert.equal(manager.getSnapshot().identity, null);
  assert.ok(manager.getSnapshot().epoch > prior.epoch);
  assert.equal(queryClient.getQueryData(key), undefined);
  assert.equal(readSignal.aborted, true);
  assert.equal(revokeHeader, "Bearer first-token");
  read.resolve(jsonResponse({ id: 8 }));
  await assert.rejects(pending, { name: "AbortError" });

  // An overlapping refresh can no longer recover the signed-out account.
  assert.equal((await manager.restoreSession()).status, "anonymous");
  revoke.reject(new Error("offline"));
  assert.equal(await signingOut, false);
  assert.equal(manager.getSnapshot().identity, null);
});

test("a stale sign-out and a late revoke cannot affect the next identity", async () => {
  const queryClient = createAppQueryClient();
  const credentials = createCredentials("old-token");
  const revoke = Promise.withResolvers();
  const revocations = [];
  const manager = new SessionManager({
    queryClient,
    credentials: credentials.credentials,
    fetcher: async (input, init) => {
      if (input === "/api/auth/revoke-session") {
        revocations.push(new Headers(init.headers).get("Authorization"));
        return revoke.promise;
      }
      if (input === "/api/auth/me") {
        return jsonResponse(identity({ id: 31, username: "second-editor" }));
      }
      throw new Error("unexpected request");
    },
  });
  const old = manager.setIdentity(identity());
  const signingOut = manager.signOut(old);
  credentials.credentials.setToken("new-token");
  const next = await manager.restoreSession();
  assert.equal(next.identity?.id, 31);
  const key = sessionQueryKey(next, ["summary"]);
  queryClient.setQueryData(key, { count: 1 });
  assert.equal(await manager.signOut(old), false);
  revoke.resolve(jsonResponse({ error: "expired" }, 401));

  assert.equal(await signingOut, false);
  assert.deepEqual(revocations, ["Bearer old-token"]);
  assert.equal(credentials.token, "new-token");
  assert.strictEqual(manager.getSnapshot(), next);
  assert.deepEqual(queryClient.getQueryData(key), { count: 1 });
});

test("same-document credential replacement before sign-out preserves the new token", async () => {
  const credentials = createCredentials("old-token");
  let revoked;
  const manager = new SessionManager({
    queryClient: createAppQueryClient(),
    credentials: credentials.credentials,
    fetcher: async (input, init) => {
      if (input === "/api/auth/me") return jsonResponse(identity({ id: 31 }));
      revoked = new Headers(init.headers).get("Authorization");
      return jsonResponse({ revoked: true });
    },
  });
  const old = manager.setIdentity(identity());
  credentials.credentials.setToken("new-token");
  await manager.signOut(old);
  assert.equal(revoked, "Bearer old-token");
  assert.equal(credentials.token, "new-token");
  assert.notEqual(manager.getSnapshot().identity?.id, old.identity.id);
});

test("a pending identity refresh cannot restore a locally signed-out session", async () => {
  const credentials = createCredentials();
  const me = Promise.withResolvers();
  const manager = new SessionManager({
    queryClient: createAppQueryClient(),
    credentials: credentials.credentials,
    fetcher: async (path) =>
      path === "/api/auth/me" ? me.promise : jsonResponse({ revoked: true }),
  });
  const refresh = manager.restoreSession();
  await manager.signOut();
  me.resolve(jsonResponse(identity()));
  await refresh;
  assert.equal(credentials.token, null);
  assert.equal(manager.getSnapshot().status, "anonymous");
});

test("scope changes rotate even when both credentials are absent or identical", async (t) => {
  const storage = new Map();
  const browser = new EventTarget();
  browser.localStorage = {
    getItem: (key) => storage.get(key) ?? null,
    removeItem: (key) => storage.delete(key),
  };
  globalThis.window = browser;
  let stop;
  t.after(() => {
    stop?.();
    delete globalThis.window;
  });
  const credentials = new BrowserSessionCredentialStore("site_token");
  credentials.setRoute("/admin.html", "");
  assert.equal(credentials.scopeEpoch, 1);

  const queryClient = createAppQueryClient();
  const manager = new SessionManager({
    queryClient,
    credentials,
    fetcher: async (path) =>
      path === "/api/auth/me"
        ? jsonResponse(identity())
        : jsonResponse({ revoked: true }),
  });
  stop = manager.start();
  const anonymous = manager.getSnapshot();
  assert.equal(anonymous.epoch, credentials.scopeEpoch);
  credentials.setRoute("/history/editorial.html", "?embedded=1");
  assert.strictEqual(manager.getSnapshot(), anonymous);
  credentials.setRoute("/editorial.html", "?own=1");
  assert.ok(manager.getSnapshot().epoch > anonymous.epoch);

  storage.set("site_token", "same-token");
  storage.set("admin_token", "same-token");
  const prior = await manager.restoreSession();
  const key = sessionQueryKey(prior, ["summary"]);
  queryClient.setQueryData(key, { count: 1 });
  credentials.setRoute("/history/admin.html", "");
  assert.ok(manager.getSnapshot().epoch > prior.epoch);
  assert.equal(manager.getSnapshot().identity, null);
  assert.equal(queryClient.getQueryData(key), undefined);
  await manager.signOut();
  assert.equal(storage.get("site_token"), "same-token");
  assert.equal(storage.has("admin_token"), false);
});

test("a removed credential cannot leave a deferred manager in restoring state", () => {
  const { credentials } = createCredentials();
  const manager = new SessionManager({
    queryClient: createAppQueryClient(),
    credentials,
    fetcher: async () => {
      throw new Error("No identity request is expected");
    },
  });
  assert.equal(manager.getSnapshot().status, "restoring");
  credentials.clearAccessToken();
  const stop = manager.start();
  assert.equal(manager.getSnapshot().status, "anonymous");
  assert.equal(manager.getSnapshot().identity, null);
  stop();
});

test("resource 403 with the same confirmed identity does not discard the active editor epoch", async () => {
  const queryClient = createAppQueryClient();
  const credentials = createCredentials("synthetic-token-retain");
  const expected = identity();
  const manager = new SessionManager({
    queryClient,
    credentials: credentials.credentials,
    fetcher: async (input) =>
      input === "/api/auth/me"
        ? new Response(JSON.stringify(expected), {
            headers: { "Content-Type": "application/json" },
          })
        : new Response(
            JSON.stringify({ error: "synthetic resource refusal" }),
            { status: 403, headers: { "Content-Type": "application/json" } },
          ),
  });
  const stable = manager.setIdentity(expected);
  await assert.rejects(
    manager.request(stable, "/api/private", identitySchema),
    (error) => error?.status === 403,
  );
  assert.equal(manager.getSnapshot(), stable);
});

test("local scope rotation retires a stopped manager lease before resuming reads", async () => {
  let scope = 0;
  const queryClient = createAppQueryClient();
  const freshIdentity = identity({ id: 43, username: "synthetic-next-scope" });
  const requests = [];
  const manager = new SessionManager({
    queryClient,
    credentials: {
      get scopeEpoch() {
        return scope;
      },
      getAccessToken: () => "synthetic-unchanged-credential",
      clearAccessToken: () =>
        assert.fail("resuming another scope must not clear its credential"),
    },
    fetcher: async (path) => {
      requests.push(path);
      assert.equal(path, "/api/auth/me");
      return jsonResponse(freshIdentity);
    },
  });
  const previous = manager.setIdentity(identity());
  const key = sessionQueryKey(previous, ["old-scope-cache"]);
  queryClient.setQueryData(key, "synthetic-prior-scope");
  scope++;
  await assert.rejects(
    manager.request(previous, "/api/private", identitySchema),
    { name: "AbortError" },
  );
  assert.equal(queryClient.getQueryData(key), undefined);
  assert.deepEqual(requests, ["/api/auth/me"]);
});

test("disposing a browser credential subscription detaches local and resume observers", async (t) => {
  const { BrowserSessionCredentialStore } =
    await import("../src/session/browser-credentials.ts");
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const localStorage = new Map([["site_token", "fixture-initial"]]);
  const browser = Object.assign(new EventTarget(), {
    localStorage: {
      getItem: (key) => localStorage.get(key) ?? null,
    },
  });
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: browser,
  });
  t.after(() => {
    if (originalWindow)
      Object.defineProperty(globalThis, "window", originalWindow);
    else Reflect.deleteProperty(globalThis, "window");
  });

  const credentials = new BrowserSessionCredentialStore("site_token");
  const onStorage = () =>
    browser.dispatchEvent(
      Object.assign(new Event("storage"), {
        storageArea: browser.localStorage,
        key: "site_token",
      }),
    );
  const onPageShow = () =>
    browser.dispatchEvent(
      Object.assign(new Event("pageshow"), {
        persisted: true,
      }),
    );
  const calls = [];
  const stop = credentials.subscribe(() => calls.push("old"));
  localStorage.set("site_token", "fixture-before-stop");
  onStorage();
  stop();

  const stopRestart = credentials.subscribe(() => calls.push("current"));
  stop(); // A stale disposer must leave the current observer attached.
  localStorage.set("site_token", "fixture-after-restart");
  onPageShow();
  const afterRestart = calls.slice();
  stopRestart();

  const disposedEpoch = credentials.credentialEpoch;
  localStorage.set("site_token", "fixture-after-dispose");
  onPageShow();
  onStorage();
  assert.deepEqual(
    { afterRestart, calls, epochAfterDispose: credentials.credentialEpoch },
    {
      afterRestart: ["old", "current"],
      calls: ["old", "current"],
      epochAfterDispose: disposedEpoch,
    },
  );
});

test("精简会话校验保留身份、等级与类型边界，剔除额外字段", () => {
  for (const accessLevel of [0, 5]) {
    const user = identity({ accessLevel });
    assert.deepEqual(
      sessionIdentitySchema.parse({ ...user, extra: true }),
      user,
    );
  }
  for (const invalid of [
    { id: 0 },
    { id: Number.MAX_SAFE_INTEGER + 1 },
    { username: "" },
    { role: "" },
    { accessLevel: -1 },
    { accessLevel: 6 },
    { accessLevel: 1.5 },
    { accessLevel: "5" },
    { rosterVerified: 1 },
  ]) {
    assert.equal(
      sessionIdentitySchema.safeParse(identity(invalid)).success,
      false,
    );
  }
});

test("password token rotation retires stale in-flight unauthorized reads without clearing the replacement", async () => {
  const queryClient = createAppQueryClient();
  const credentials = createCredentials("old-password-token");
  credentials.credentials.replaceSiteToken = (expected, next) => {
    if (credentials.token !== expected) return false;
    credentials.credentials.setToken(next);
    return true;
  };
  let capturedSignal;
  const read = Promise.withResolvers();
  const manager = new SessionManager({
    queryClient,
    credentials: credentials.credentials,
    fetcher: async (input, init) => {
      if (input === "/api/old") {
        capturedSignal = init.signal;
        assert.equal(
          new Headers(init.headers).get("Authorization"),
          "Bearer old-password-token",
        );
        return read.promise;
      }
      assert.equal(
        new Headers(init.headers).get("Authorization"),
        "Bearer refreshed-password-token",
      );
      return jsonResponse({ id: 17 });
    },
  });
  const old = manager.setIdentity(identity());
  const key = sessionQueryKey(old, ["private-records"]);
  queryClient.setQueryData(key, [{ id: 8 }]);
  const pending = manager.request(old, "/api/old", identitySchema);
  const rejected = assert.rejects(pending, { name: "AbortError" });
  manager.replaceCurrentToken("refreshed-password-token");
  read.resolve(jsonResponse({ error: "expired" }, 401));
  await rejected;
  assert.equal(capturedSignal.aborted, true);
  assert.equal(queryClient.getQueryData(key), undefined);
  assert.equal(credentials.token, "refreshed-password-token");
  const refreshed = manager.getSnapshot();
  assert.notEqual(refreshed.epoch, old.epoch);
  assert.equal(refreshed.identity.id, old.identity.id);
  assert.deepEqual(
    await manager.request(refreshed, "/api/new", identitySchema),
    { id: 17 },
  );
});

test("only explicit allowed proof purposes revalidate the current session after a verification denial", async () => {
  for (const purpose of [
    "publication",
    "permission_change",
    "data_delete",
    "credential_change",
    "mcp_authorization",
    "account_metadata",
    "unrelated",
    undefined,
  ]) {
    const specific =
      purpose === "publication" ||
      purpose === "permission_change" ||
      purpose === "data_delete" ||
      purpose === "credential_change" ||
      purpose === "mcp_authorization" ||
      purpose === "account_metadata";
    const credentials = createCredentials("synthetic-publication-session");
    const calls = [];
    const manager = new SessionManager({
      queryClient: createAppQueryClient(),
      credentials: credentials.credentials,
      fetcher: async (path, init) => {
        calls.push(path);
        assert.equal(init.recentProofPurpose, undefined);
        if (path === "/api/auth/me") return jsonResponse(identity());
        return jsonResponse({ error: "synthetic denied" }, 401);
      },
    });
    const current = manager.setIdentity(identity());
    await assert.rejects(
      manager.request(
        current,
        "/api/auth/reauth/verify",
        z.object({ ok: z.literal(true) }),
        {
          method: "POST",
          ...(purpose ? { recentProofPurpose: purpose } : {}),
        },
      ),
    );
    assert.equal(
      manager.getSnapshot().status,
      specific ? "authenticated" : "anonymous",
    );
    assert.equal(
      credentials.token,
      specific ? "synthetic-publication-session" : null,
    );
    assert.deepEqual(
      calls,
      specific
        ? ["/api/auth/reauth/verify", "/api/auth/me"]
        : ["/api/auth/reauth/verify"],
    );
  }
});

test("a purpose-bound proof response from a retired session cannot confirm the replacement identity", async () => {
  for (const purpose of [
    "publication",
    "permission_change",
    "data_delete",
    "account_metadata",
  ]) {
    let respond;
    const credentials = createCredentials("synthetic-old-session");
    const manager = new SessionManager({
      queryClient: createAppQueryClient(),
      credentials: credentials.credentials,
      fetcher: async () =>
        new Promise((resolve) => {
          respond = resolve;
        }),
    });
    const previous = manager.setIdentity(identity());
    const pending = manager.request(
      previous,
      "/api/auth/reauth/verify",
      z.object({ ok: z.literal(true) }),
      { method: "POST", recentProofPurpose: purpose },
    );
    const replacement = manager.setIdentity(
      identity({ id: 29, username: "synthetic-replacement" }),
    );
    respond(jsonResponse({ ok: true }));
    await assert.rejects(pending, (error) => error?.name === "AbortError");
    assert.strictEqual(manager.getSnapshot(), replacement);
    assert.equal(manager.getSnapshot().identity.id, 29);
  }
});
