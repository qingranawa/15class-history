import assert from "node:assert/strict";
import test from "node:test";
import { z } from "zod";
import {
  ApiError,
  ApiResponseValidationError,
  createApiClient,
} from "../src/api/client.ts";

const recordSchema = z.object({ id: z.number() });

function jsonResponse(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

test("API client sends same-origin requests with identity, cancellation and no-store", async () => {
  let capturedRequest;
  const controller = new AbortController();
  const client = createApiClient({
    getAccessToken: () => "session-token",
    fetcher: async (input, init) => {
      capturedRequest = { input, init };
      return jsonResponse({ id: 17 });
    },
  });

  const result = await client.request(
    "/api/records?type=zhengshi",
    recordSchema,
    {
      signal: controller.signal,
      headers: { "If-Match": '"4"' },
    },
  );

  assert.deepEqual(result, { id: 17 });
  assert.equal(capturedRequest.input, "/api/records?type=zhengshi");
  assert.equal(capturedRequest.init.cache, "no-store");
  assert.equal(capturedRequest.init.credentials, "same-origin");
  assert.equal(capturedRequest.init.mode, "same-origin");
  assert.equal(capturedRequest.init.signal, controller.signal);
  assert.equal(
    new Headers(capturedRequest.init.headers).get("Authorization"),
    "Bearer session-token",
  );
  assert.equal(
    new Headers(capturedRequest.init.headers).get("If-Match"),
    '"4"',
  );
  assert.equal(
    new Headers(capturedRequest.init.headers).get("Accept"),
    "application/json",
  );
});

test("API client rejects non-API and cross-origin paths before fetching", async () => {
  let fetchCount = 0;
  const client = createApiClient({
    fetcher: async () => {
      fetchCount += 1;
      return jsonResponse({ id: 17 });
    },
  });

  await assert.rejects(
    client.request("https://attacker.example/api/records", recordSchema),
    TypeError,
  );
  await assert.rejects(client.request("/records", recordSchema), TypeError);
  await assert.rejects(
    client.request("/api/../admin/config", recordSchema),
    TypeError,
  );
  assert.equal(fetchCount, 0);
});

test("API errors retain HTTP status and the server revision conflict contract", async () => {
  const client = createApiClient({
    fetcher: async () =>
      jsonResponse(
        { error: "内容已被其他操作修改，请重新读取", currentRevision: 8 },
        409,
      ),
  });

  await assert.rejects(
    client.request("/api/records/17", recordSchema),
    (error) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.status, 409);
      assert.equal(error.currentRevision, 8);
      assert.equal(error.message, "内容已被其他操作修改，请重新读取");
      return true;
    },
  );
});

test("API response validation errors do not retain response data", async () => {
  const client = createApiClient({
    fetcher: async () => jsonResponse({ id: "private-test-marker" }),
  });

  await assert.rejects(
    client.request("/api/records", recordSchema),
    (error) => {
      assert.ok(error instanceof ApiResponseValidationError);
      assert.equal(error.status, 200);
      assert.doesNotMatch(JSON.stringify(error.issues), /private-test-marker/);
      return true;
    },
  );
});

test("caller-supplied Authorization is replaced by the session token source", async () => {
  let capturedHeaders;
  const client = createApiClient({
    getAccessToken: () => null,
    fetcher: async (_input, init) => {
      capturedHeaders = new Headers(init.headers);
      return jsonResponse({ id: 17 });
    },
  });

  await client.request("/api/records", recordSchema, {
    headers: { Authorization: "Bearer stale-user-token" },
  });

  assert.equal(capturedHeaders.get("Authorization"), null);
});

test("API client preserves aborted requests without converting them to network failures", async () => {
  const abortError = new DOMException("aborted", "AbortError");
  const client = createApiClient({
    fetcher: async () => {
      throw abortError;
    },
  });

  await assert.rejects(
    client.request("/api/records", recordSchema),
    (error) => error === abortError,
  );
});
