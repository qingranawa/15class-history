import assert from "node:assert/strict";
import { test } from "node:test";
import {
  validatePublicCommemorations, validatePublicGrade, validatePublicList,
} from "../src/features/records/public-home-contract.ts";

// Compare against the actual scoped runtime validators, not copies. This also
// checks the old default-grade schema, which no longer ships in startup JS.
import {
  publicList as zList, publicGradeSchema as zGrade, commemorationList as zCommemorations,
} from "../src/features/records/archive-contracts.ts";
const row = { id: 19, title: "合成稿", type: "zhengshi", grade: "八上", access_level: 0, status: "approved" };
const commemoration = { title: "合成纪念", enabled: 1, yearsSince: 0, access_level: 0 };
const edges = [
  undefined, null, false, true, "", " ", "错误字段", "八下", 0, 1, -1, 5, 6,
  0.5, 1.5, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER + 1, Infinity, NaN,
  [], ["1"], [0, -1, 2], [Infinity], {}, { internal: "not projected" },
];
function compare(zSchema, fast, samples) {
  for (const sample of samples) {
    const original = zSchema.safeParse(sample);
    assert.deepEqual(fast(sample), original.success ? original.data : undefined, JSON.stringify(sample));
  }
}
test("public archive records match the classic validator and strip undeclared data", () => {
  const keys = ["id", "title", "type", "date", "grade", "status", "access_level", "related_character_ids",
    "content", "honorific", "notes"];
  compare(zList, validatePublicList, [...edges, [], [row], [{ ...row, draftLeak: "strip" }],
    [row, { ...row, id: 0 }], ...keys.flatMap((key) => edges.map((value) => [{ ...row, [key]: value }]))]);
});
test("public configured grades use the same enum and projection", () => {
  compare(zGrade, validatePublicGrade, [...edges, ...edges.map((value) => ({ defaultGrade: value })),
    ...["七上", "七下", "八上", "八下", "九上", "九下"].map((value) => ({ defaultGrade: value, extra: 1 }))]);
});
test("public commemorations match required flags, optional text and nullable year", () => {
  const keys = ["title", "enabled", "description", "yearsSince", "access_level"];
  compare(zCommemorations, validatePublicCommemorations, [...edges, [], [commemoration],
    [{ ...commemoration, draftLeak: "strip" }], [commemoration, { ...commemoration, title: undefined }],
    ...keys.flatMap((key) => edges.map((value) => [{ ...commemoration, [key]: value }]))]);
});

test("guest startup transport retains HTTP failure, safe credential settings and abort semantics", async () => {
  const { ApiError, ApiProtocolError, requestGuestPayload } = await import("../src/api/transport.ts");
  const original = globalThis.fetch;
  const controller = new AbortController();
  const seen = [];
  let status = 200;
  let contentType = "application/json";
  let failure;
  globalThis.fetch = async (input, init) => {
    seen.push({ input, init });
    if (failure) throw failure;
    return new Response(JSON.stringify({ defaultGrade: "八上" }), { status, headers: { "content-type": contentType } });
  };
  try {
    const path = "/api/config/public";
    assert.deepEqual(await requestGuestPayload(path, controller.signal), { status: 200, payload: { defaultGrade: "八上" } });
    const { input, init } = seen[0];
    assert.equal(input, path);
    assert.equal(init.method, "GET");
    assert.equal(init.mode, "same-origin");
    assert.equal(init.credentials, "same-origin");
    assert.equal(init.cache, "no-store");
    assert.equal(init.signal, controller.signal);
    assert.equal(init.headers.get("Accept"), "application/json");
    assert.equal(init.headers.has("Authorization"), false);
    status = 503;
    await assert.rejects(requestGuestPayload(path), { name: ApiError.name, status: 503 });
    status = 200;
    contentType = "text/plain";
    await assert.rejects(requestGuestPayload(path), { name: ApiProtocolError.name, status: 200 });
    failure = new DOMException("synthetic abort", "AbortError");
    await assert.rejects(requestGuestPayload(path), (error) => error === failure);
  } finally {
    globalThis.fetch = original;
  }
});

test("early public archive requests omit all credentials and reject non-public routes", async () => {
  const { requestAnonymousPublicArchivePayload } =
    await import("../src/features/records/public-archive-transport.ts");
  const original = globalThis.fetch;
  const calls = [];
  const signal = new AbortController().signal;
  globalThis.fetch = async (path, init) => {
    calls.push({ path, init });
    return new Response(JSON.stringify([]), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
  try {
    for (const path of [
      "/api/config/public",
      "/api/records?type=zhengshi&status=approved",
      "/api/records?type=waishi&status=approved",
      "/api/records?type=xishi&status=approved",
      "/api/commemorations/today",
      ...["七上", "七下", "八上", "八下", "九上", "九下"].map(
        (grade) =>
          `/api/records?type=zhengshi&status=approved&grade=${encodeURIComponent(grade)}`,
      ),
    ]) {
      await requestAnonymousPublicArchivePayload(path, signal);
    }
    assert.equal(calls.length, 11);
    for (const { init } of calls) {
      assert.equal(init.credentials, "omit");
      assert.equal(init.cache, "no-store");
      assert.equal(init.mode, "same-origin");
      assert.equal(init.method, "GET");
      assert.equal(init.signal, signal);
      assert.equal(init.headers.has("Authorization"), false);
      assert.equal(init.headers.has("X-Expected-Session"), false);
    }
    for (const path of [
      "/api/auth/me",
      "/api/records/1",
      "/api/records?type=zhengshi&status=draft",
      "/api/records?type=zhengshi&status=approved&extra=1",
      "/api/records?type=zhengshi&status=approved&status=approved",
      `/api/records?type=waishi&status=approved&grade=${encodeURIComponent("八上")}`,
      `/api/records?type=zhengshi&status=approved&grade=${encodeURIComponent("无效学期")}`,
      `/api/records?type=zhengshi&status=approved&grade=${encodeURIComponent("八上")}&grade=${encodeURIComponent("七下")}`,
      `/api/records?type=zhengshi&status=approved&grade=${encodeURIComponent("八上")}&mine=1`,
      "https://example.invalid/api/config/public",
    ]) {
      await assert.rejects(async () =>
        requestAnonymousPublicArchivePayload(path),
      );
    }
    assert.equal(calls.length, 11);
  } finally {
    globalThis.fetch = original;
  }
});
