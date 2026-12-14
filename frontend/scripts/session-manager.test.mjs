import assert from "node:assert/strict";
import test from "node:test";
import { z } from "zod";
import { createAppQueryClient } from "../src/api/query-client.ts";
import { createApiClient } from "../src/api/client.ts";
import {
  selectLegacyTokenKey,
  SessionManager,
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
});

test("identity and permission changes cancel requests, clear cache, and reject late results", async () => {
  const queryClient = createAppQueryClient();
  const credentials = createCredentials();
  let capturedSignal;
  let resolveFetch;
  const apiClient = createApiClient({
    getAccessToken: () => credentials.credentials.getAccessToken(),
    fetcher: async (_input, init) => {
      capturedSignal = init.signal;
      return new Promise((resolve) => {
        resolveFetch = resolve;
      });
    },
  });
  const manager = new SessionManager({
    queryClient,
    credentials: credentials.credentials,
    apiClient,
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

test("restore validates /auth/me and sign-out revokes then clears the scoped token and cache", async () => {
  const queryClient = createAppQueryClient();
  const credentials = createCredentials("site-session-token");
  const requests = [];
  const apiClient = createApiClient({
    getAccessToken: () => credentials.credentials.getAccessToken(),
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
  const manager = new SessionManager({
    queryClient,
    credentials: credentials.credentials,
    apiClient,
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
  const apiClient = createApiClient({
    getAccessToken: () => credentials.credentials.getAccessToken(),
    fetcher: async () => jsonResponse({ error: "登录状态已过期" }, 401),
  });
  const manager = new SessionManager({
    queryClient,
    credentials: credentials.credentials,
    apiClient,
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
  const apiClient = createApiClient({
    getAccessToken: () => credentials.credentials.getAccessToken(),
    fetcher: async () =>
      new Promise((resolve) => {
        resolveFetch = resolve;
      }),
  });
  const manager = new SessionManager({
    queryClient,
    credentials: credentials.credentials,
    apiClient,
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
  const apiClient = createApiClient({
    getAccessToken: () => credentials.credentials.getAccessToken(),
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
  const manager = new SessionManager({
    queryClient,
    credentials: credentials.credentials,
    apiClient,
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

test("sign-out for a superseded identity does not clear the newly selected account token", async () => {
  const queryClient = createAppQueryClient();
  const credentials = createCredentials("old-token");
  let resolveRevoke;
  const apiClient = createApiClient({
    getAccessToken: () => credentials.credentials.getAccessToken(),
    fetcher: async (input) => {
      if (input === "/api/auth/revoke-session") {
        return new Promise((resolve) => {
          resolveRevoke = resolve;
        });
      }
      if (input === "/api/auth/me") {
        return jsonResponse(identity({ id: 31, username: "second-editor" }));
      }
      throw new Error("unexpected request");
    },
  });
  const manager = new SessionManager({
    queryClient,
    credentials: credentials.credentials,
    apiClient,
  });
  manager.setIdentity(identity());

  const signOut = manager.signOut();
  credentials.credentials.setToken("new-token");
  await manager.restoreSession();
  resolveRevoke(jsonResponse({ revoked: true }));

  assert.equal(await signOut, false);
  assert.equal(credentials.credentials.getAccessToken(), "new-token");
  assert.equal(manager.getSnapshot().identity?.id, 31);
});

test("sign-out clears the same credential after an overlapping refresh rotates its epoch", async () => {
  const queryClient = createAppQueryClient();
  const credentials = createCredentials("same-account-token");
  let resolveIdentity;
  let revokeAborted = false;
  let revokeStarted;
  let identityRequestStarted;
  const revokeStartedPromise = new Promise((resolve) => {
    revokeStarted = resolve;
  });
  const identityRequestStartedPromise = new Promise((resolve) => {
    identityRequestStarted = resolve;
  });
  const apiClient = createApiClient({
    getAccessToken: () => credentials.credentials.getAccessToken(),
    fetcher: async (input, init) => {
      if (input === "/api/auth/revoke-session") {
        return new Promise((_resolve, reject) => {
          const error = new Error("superseded by session refresh");
          error.name = "AbortError";
          init.signal.addEventListener(
            "abort",
            () => {
              revokeAborted = true;
              reject(error);
            },
            { once: true },
          );
          revokeStarted();
        });
      }
      if (input === "/api/auth/me") {
        identityRequestStarted();
        return new Promise((resolve) => {
          resolveIdentity = resolve;
        });
      }
      throw new Error("unexpected request");
    },
  });
  const manager = new SessionManager({
    queryClient,
    credentials: credentials.credentials,
    apiClient,
  });
  const snapshot = manager.setIdentity(identity());
  const privateKey = sessionQueryKey(snapshot, ["private-records"]);
  queryClient.setQueryData(privateKey, [{ id: 8 }]);

  const signingOut = manager.signOut();
  await revokeStartedPromise;
  const restoring = manager.restoreSession();
  await identityRequestStartedPromise;
  await signingOut;

  assert.equal(credentials.token, null);
  assert.equal(manager.getSnapshot().identity, null);
  assert.equal(queryClient.getQueryData(privateKey), undefined);

  resolveIdentity(jsonResponse(identity()));
  await restoring;
  assert.equal(credentials.token, null);
  assert.equal(manager.getSnapshot().identity, null);
  assert.equal(revokeAborted, true);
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

test("switching routes with no credential still rotates the session and clears queries", () => {
  let scope = 0;
  let notify;
  const queryClient = createAppQueryClient();
  const manager = new SessionManager({ queryClient, credentials: {
    get scopeEpoch() { return scope; },
    getAccessToken: () => null,
    clearAccessToken: () => undefined,
    subscribe: (listener) => { notify = listener; return () => undefined; },
  } });
  const stop = manager.start();
  const previous = manager.getSnapshot();
  queryClient.setQueryData(["stale-scope"], "synthetic");
  scope++;
  notify();
  assert.equal(manager.getSnapshot().status, "anonymous");
  assert.ok(manager.getSnapshot().epoch > previous.epoch);
  assert.equal(queryClient.getQueryData(["stale-scope"]), undefined);
  stop();
});

test("disposing a browser credential subscription detaches local and resume observers", async (t) => {
  const { BrowserSessionCredentialStore } = await import("../src/session/browser-credentials.ts");
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const localStorage = new Map([["site_token", "fixture-initial"]]);
  const browser = Object.assign(new EventTarget(), { localStorage: {
    getItem: (key) => localStorage.get(key) ?? null,
  } });
  Object.defineProperty(globalThis, "window", { configurable: true, value: browser });
  t.after(() => {
    if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
    else Reflect.deleteProperty(globalThis, "window");
  });

  const credentials = new BrowserSessionCredentialStore("site_token");
  const onStorage = () => browser.dispatchEvent(Object.assign(new Event("storage"), {
    storageArea: browser.localStorage, key: "site_token",
  }));
  const onPageShow = () => browser.dispatchEvent(Object.assign(new Event("pageshow"), {
    persisted: true,
  }));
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
    { afterRestart: ["old", "current"], calls: ["old", "current"], epochAfterDispose: disposedEpoch },
  );
});
