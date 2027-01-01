import { test } from "node:test";
import assert from "node:assert/strict";

const fixture = "ordinary isolated synthetic password phrase";

test("native password service creates distinct versioned salted credentials and verifies ordinary sign-in", async () => {
  const { createPasswordCredential, verifyPasswordCredential } =
    await import("../worker/src/kdf-service/password.js");
  const first = await createPasswordCredential(fixture);
  const second = await createPasswordCredential(fixture);
  assert.match(first, /^scrypt-v1:[a-f0-9]{32}:[a-f0-9]{64}$/);
  assert.notEqual(first, second);
  assert.equal(await verifyPasswordCredential(fixture, first), true);
  assert.equal(await verifyPasswordCredential(fixture, second), true);
  assert.equal(
    await verifyPasswordCredential("different synthetic phrase", first),
    false,
  );
  assert.equal(
    await verifyPasswordCredential(fixture, "unknown-format"),
    false,
  );
});

test("private KDF Durable Object performs normal internal calls and exposes no application HTTP route", async () => {
  const { createRequire } = await import("node:module");
  const { fileURLToPath } = await import("node:url");
  const require = createRequire(
    new URL("../worker/package.json", import.meta.url),
  );
  const { Miniflare, convertV4MiniflareOptions } = require("miniflare");
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      name: "isolated-kdf-service",
      modulesRoot: fileURLToPath(
        new URL("../worker/src/kdf-service/", import.meta.url),
      ),
      modules: ["index.js", "password.js", "capacity.js"].map((name) => ({
        type: "ESModule",
        path: fileURLToPath(
          new URL("../worker/src/kdf-service/" + name, import.meta.url),
        ),
      })),
      compatibilityDate: "2026-12-22",
      compatibilityFlags: ["nodejs_compat"],
      durableObjects: {
        PASSWORD_KDF: { className: "PasswordKdf", useSQLite: true },
      },
    }),
  );
  try {
    const namespace = await mf.getDurableObjectNamespace("PASSWORD_KDF");
    const service = namespace.getByName(
      "isolated-synthetic-credential-service",
    );
    const stored = await service.createCredential(fixture);
    assert.equal(await service.verifyCredential(fixture, stored), true);
    const concurrent = await Promise.allSettled([
      service.createCredential(fixture),
      service.createCredential("another isolated synthetic password phrase"),
    ]);
    // Workerd may serialize both RPC calls before dispatch. Either both succeed
    // normally or the in-flight capacity guard declines the second operation.
    assert.ok(concurrent.some((result) => result.status === "fulfilled"));
    for (const [index, result] of concurrent.entries()) {
      if (result.status === "fulfilled") {
        const input =
          index === 0 ? fixture : "another isolated synthetic password phrase";
        assert.equal(await service.verifyCredential(input, result.value), true);
      } else {
        assert.match(String(result.reason), /Password computation unavailable/);
      }
    }
    assert.equal(await service.verifyCredential(fixture, stored), true);
    assert.equal(
      (await mf.dispatchFetch("https://synthetic.invalid/")).status,
      404,
    );
  } finally {
    await mf.dispose();
  }
});

test("capacity guard declines a second in-flight computation and releases on completion", async () => {
  const { createExclusiveComputation } =
    await import("../worker/src/kdf-service/capacity.js");
  const run = createExclusiveComputation();
  let finish;
  const first = run(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  await assert.rejects(
    run(async () => "second fixture"),
    /Password computation unavailable/,
  );
  finish("first fixture");
  assert.equal(await first, "first fixture");
  assert.equal(await run(async () => "next fixture"), "next fixture");
});
