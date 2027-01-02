import test from "node:test";
import assert from "node:assert/strict";
import { createSensitiveOperation } from "../src/features/account/security/sensitive-operation.ts";
const rejected = (code) => Object.assign(new Error("server denied"), { code });
const intent = (execute) => ({
  title: "明确的操作",
  purpose: "credential_change",
  execute,
});
test("server denial prompts then confirmed continuation exactly once", async () => {
  let state,
    calls = 0;
  const c = createSensitiveOperation((s) => (state = s));
  await c.begin(
    intent(async () => {
      if (++calls === 1) throw rejected("REAUTH_REQUIRED");
    }),
  );
  assert.equal(state.phase, "confirmation");
  await Promise.all([c.confirm(), c.confirm()]);
  assert.equal(calls, 2);
  assert.equal(state.phase, "idle");
});
test("cancel drops the original intent; repeated or late confirmation does nothing", async () => {
  let calls = 0;
  const c = createSensitiveOperation(() => {});
  await c.begin(
    intent(async () => {
      calls++;
      throw rejected("REAUTH_REQUIRED");
    }),
  );
  c.cancel();
  await c.confirm();
  assert.equal(calls, 1);
});
test("network uncertainty and repeated server denial cannot auto retry", async () => {
  let state,
    calls = 0;
  const c = createSensitiveOperation((s) => (state = s));
  await c.begin(
    intent(async () => {
      calls++;
      throw Error("network");
    }),
  );
  assert.equal(state.phase, "idle");
  await c.confirm();
  assert.equal(calls, 1);
  await c.begin(
    intent(async () => {
      calls++;
      throw rejected("REAUTH_REQUIRED");
    }),
  );
  await c.confirm();
  await c.confirm();
  assert.equal(calls, 3);
  assert.ok(state.error);
});
test("required method follows explicit server denial and purpose", async () => {
  let state;
  const c = createSensitiveOperation((s) => (state = s));
  await c.begin(
    intent(async () => {
      throw rejected("PASSKEY_PASSWORD_CONFIRMATION_REQUIRED");
    }),
  );
  assert.equal(state.pending.method, "password");
  c.cancel();
  await c.begin(
    intent(async () => {
      throw Object.assign(rejected("REAUTH_REQUIRED"), {
        reauthPurpose: "publication",
      });
    }),
  );
  assert.equal(state.phase, "idle");
  assert.ok(state.error);
});
test("duplicate start is ignored; cancel aborts inflight work and late results", async () => {
  let state,
    calls = 0,
    release;
  const c = createSensitiveOperation((s) => (state = s));
  const pending = c.begin(
    intent(async (signal) => {
      calls++;
      await new Promise((resolve) => {
        release = resolve;
      });
      assert.ok(signal.aborted);
    }),
  );
  await c.begin(
    intent(async () => {
      calls++;
    }),
  );
  c.cancel();
  release();
  await pending;
  assert.equal(calls, 1);
  assert.equal(state.phase, "idle");
});

test("metadata confirmation never converts an independent credential proof denial", async () => {
  let state,
    calls = 0;
  const c = createSensitiveOperation((s) => (state = s));
  await c.begin({
    title: "名称修改",
    purpose: "account_metadata",
    execute: async () => {
      calls++;
      throw Object.assign(rejected("REAUTH_REQUIRED"), {
        reauthPurpose: "credential_change",
      });
    },
  });
  assert.equal(state.phase, "idle");
  assert.ok(state.error);
  await c.confirm();
  assert.equal(calls, 1);
});
