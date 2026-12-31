import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { generateSecret, generate, verify, generateURI } from "otplib";
import { IsolatedD1 } from "./helpers/d1-adapter.mjs";
import {
  seal,
  open,
  digest,
  keyConfigured,
  takeFactorRate,
} from "../functions/_lib/auth/factor-primitives.js";
const env = { AUTH_FACTORS_KEY: "1f".repeat(32) };
const text = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
test("TOTP mature library supports standard six-digit authenticator and time-step replay bound", async () => {
  const secret = generateSecret();
  const token = await generate({ secret });
  const result = await verify({ secret, token, epochTolerance: 30 });
  assert.equal(result.valid, true);
  assert.equal(typeof result.timeStep, "number");
  assert.equal(
    (
      await verify({
        secret,
        token,
        afterTimeStep: result.timeStep,
        epochTolerance: 30,
      })
    ).valid,
    false,
  );
  assert.match(
    generateURI({ issuer: "十五班史记", label: "fixture", secret }),
    /^otpauth:\/\/totp\//,
  );
});
test("secret envelopes are randomized, authenticated and user-bound; OTP storage keyed", async () => {
  assert.equal(keyConfigured(env), true);
  assert.equal(keyConfigured({ AUTH_FACTORS_KEY: "short" }), false);
  const a = await seal(env, "totp:1", "synthetic-only");
  const b = await seal(env, "totp:1", "synthetic-only");
  assert.notEqual(a, b);
  assert.equal(await open(env, "totp:1", a), "synthetic-only");
  await assert.rejects(() => open(env, "totp:2", a));
  const h = await digest(env, "email:one", "123456");
  assert.notEqual(h, await digest(env, "email:two", "123456"));
  assert.notEqual(
    h,
    await digest({ AUTH_FACTORS_KEY: "2e".repeat(32) }, "email:one", "123456"),
  );
});
test("additive factor migrations preserve original identities and enforce uniqueness", async () => {
  const db = new IsolatedD1();
  try {
    db.database.exec(text("../worker/schema.sql"));
    // Exercise the actual central migration rather than duplicating a skeletal test table.
    db.database.exec(text("../worker/migration-auth-core.sql"));
    for (const migration of ["factors", "email", "social"])
      db.database.exec(text("../worker/migration-auth-" + migration + ".sql"));
    db.database.exec(
      "INSERT INTO users(id,username,password_hash) VALUES (9001,'synthetic-one','hash'),(9002,'synthetic-two','hash');",
    );
    db.database.exec(
      "INSERT INTO auth_emails VALUES (9001,'one@example.invalid',1);",
    );
    assert.throws(() =>
      db.database.exec(
        "INSERT INTO auth_emails VALUES (9002,'one@example.invalid',1);",
      ),
    );
    db.database.exec(
      "INSERT INTO auth_social_accounts(id,user_id,provider,issuer,subject,display_label,linked_at) VALUES ('a',9001,'google','https://accounts.google.com','sub','Google',1);",
    );
    assert.throws(() =>
      db.database.exec(
        "INSERT INTO auth_social_accounts(id,user_id,provider,issuer,subject,display_label,linked_at) VALUES ('b',9002,'google','https://accounts.google.com','sub','Google',1);",
      ),
    );
    db.database.exec(
      "INSERT INTO auth_totp VALUES (9001,'encrypted','v1',1,0,NULL);",
    );
    const cas = () =>
      db.database
        .prepare(
          "UPDATE auth_totp SET last_verified_step=1 WHERE user_id=9001 AND last_verified_step<1",
        )
        .run().changes;
    assert.equal(cas(), 1);
    assert.equal(cas(), 0);
    assert.equal(
      db.database.prepare("SELECT COUNT(*) AS n FROM users").get().n,
      2,
    );
    assert.equal(
      await takeFactorRate({ ...env, DB: db }, "fixture", "test", 1),
      true,
    );
    assert.equal(
      await takeFactorRate({ ...env, DB: db }, "fixture", "test", 1),
      false,
    );
  } finally {
    db.close();
  }
});
test("factor modules have byte-identical Pages and Worker implementation", () => {
  for (const name of ["factors", "email", "social", "factor-primitives"]) {
    assert.equal(
      text("../functions/_lib/auth/" + name + ".js"),
      text("../worker/src/auth/" + name + ".js"),
    );
  }
});
