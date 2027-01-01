import assert from "node:assert/strict";
import test from "node:test";
import { createAppQueryClient } from "../src/api/query-client.ts";
import {
  SessionManager,
  sessionQueryKey,
} from "../src/session/session-manager.ts";

const response = (payload, status = 200) =>
  new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
const identity = {
  id: 190,
  username: "synthetic-restore",
  role: "Reviewer",
  accessLevel: 3,
  rosterVerified: true,
};
const fixture = (fetcher, config = {}) => {
  let token = "synthetic-restore-credential";
  const credentials = {
    getAccessToken: () => token,
    clearAccessToken: (expected) => {
      if (expected === token) token = null;
    },
    ...config,
  };
  const queryClient = createAppQueryClient();
  return {
    manager: new SessionManager({ queryClient, credentials, fetcher }),
    queryClient,
    credentials,
  };
};

test("restoration network failure hides the previous session, retains the credential and allows explicit retry", async () => {
  let offline = true;
  let calls = 0;
  const { manager, credentials, queryClient } = fixture(async (path) => {
    assert.equal(path, "/api/auth/me");
    calls += 1;
    if (offline) throw new TypeError("synthetic offline");
    return response(identity);
  });
  const old = manager.setIdentity(identity);
  const key = sessionQueryKey(old, ["synthetic-private"]);
  queryClient.setQueryData(key, { hidden: true });
  const failed = await manager.restoreSession();
  assert.equal(failed.status, "restoring");
  assert.equal(failed.fault, "network");
  assert.equal(failed.identity, null);
  assert.equal(queryClient.getQueryData(key), undefined);
  assert.equal(credentials.getAccessToken(), "synthetic-restore-credential");
  assert.equal(calls, 1);
  offline = false;
  const recovered = await manager.restoreSession();
  assert.deepEqual(recovered.identity, identity);
  assert.equal(recovered.status, "authenticated");
  assert.equal(recovered.fault, undefined);
  assert.equal(calls, 2);
});

test("missing, unauthorized, forbidden and unavailable restoration remain distinct", async () => {
  for (const [status, fault, state, retained] of [
    [401, "expired", "anonymous", false],
    [403, "scope", "anonymous", false],
    [503, "service", "restoring", true],
  ]) {
    const { manager, credentials } = fixture(async () =>
      response({ error: "synthetic" }, status),
    );
    const result = await manager.restoreSession();
    assert.equal(result.fault, fault);
    assert.equal(result.status, state);
    assert.equal(result.identity, null);
    assert.equal(Boolean(credentials.getAccessToken()), retained);
  }
  const { manager } = fixture(
    () => assert.fail("no stored credential must not query identity"),
    {
      getAccessToken: () => null,
    },
  );
  const result = await manager.restoreSession();
  assert.equal(result.status, "anonymous");
  assert.equal(result.fault, undefined);
});

test("explicit social return verifies server identity before saving a non-secret marker", async () => {
  let token = null;
  const sessionId = "a1234567-1234-4234-8234-123456789abc";
  const calls = [];
  const credentials = {
    getAccessToken: () => token,
    clearAccessToken: () => {
      token = null;
    },
    isSiteScope: () => true,
    replaceSiteToken: (previous, next) => {
      if (token !== previous) return false;
      token = next;
      return true;
    },
  };
  const manager = new SessionManager({
    queryClient: createAppQueryClient(),
    credentials,
    fetcher: async (path, init) => {
      const headers = new Headers(init.headers);
      calls.push(path);
      assert.equal(headers.get("Authorization"), null);
      assert.equal(init.credentials, "same-origin");
      assert.equal(token, null);
      if (path === "/api/auth/security")
        return response({ session: { id: sessionId } });
      assert.equal(path, "/api/auth/me");
      assert.equal(headers.get("X-Expected-Session"), sessionId);
      return response(identity);
    },
  });
  const result = await manager.restoreReturnedSession(
    new AbortController().signal,
  );
  assert.equal(result.status, "authenticated");
  assert.deepEqual(result.identity, identity);
  assert.equal(token, `cookie-session:${sessionId}`);
  assert.deepEqual(calls, ["/api/auth/security", "/api/auth/me"]);
});

test("social return refuses unconfirmed server identity and preserves anonymous status", async () => {
  const manager = new SessionManager({
    queryClient: createAppQueryClient(),
    credentials: {
      getAccessToken: () => null,
      clearAccessToken: () => {},
      isSiteScope: () => true,
      replaceSiteToken: () =>
        assert.fail("an unverified return cannot save a marker"),
    },
    fetcher: async (path) =>
      path === "/api/auth/security"
        ? response({ session: { id: "a1234567-1234-4234-8234-123456789abc" } })
        : response({ error: "synthetic denied" }, 401),
  });
  await assert.rejects(
    manager.restoreReturnedSession(new AbortController().signal),
  );
  assert.equal(manager.getSnapshot().status, "anonymous");
  assert.equal(manager.getSnapshot().identity, null);
});
