import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { IsolatedD1 } from "./helpers/d1-adapter.mjs";

const migration = new URL(
  "../worker/migration-auth-passkeys.sql",
  import.meta.url,
);
const base = new URL("../worker/schema.sql", import.meta.url);

test("passkey migration preserves user IDs and allows multiple distinct credentials", () => {
  const db = new IsolatedD1();
  try {
    db.database.exec(readFileSync(base, "utf8"));
    db.database.exec(
      "INSERT INTO users(id,username,password_hash) VALUES(31,'synthetic-one','test-only'),(32,'synthetic-two','test-only')",
    );
    db.database.exec(readFileSync(migration, "utf8"));
    db.database.exec(readFileSync(migration, "utf8"));
    const add = db.database.prepare(
      "INSERT INTO auth_passkeys (id,user_id,credential_id,public_key,sign_count,device_type,backed_up,transports,name,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
    );
    add.run(
      "id1",
      31,
      "cred1",
      "public1",
      0,
      "multiDevice",
      1,
      "[]",
      "first",
      1,
    );
    add.run(
      "id2",
      31,
      "cred2",
      "public2",
      0,
      "singleDevice",
      0,
      "[]",
      "second",
      1,
    );
    assert.throws(
      () =>
        add.run(
          "id3",
          32,
          "cred1",
          "public3",
          0,
          "singleDevice",
          0,
          "[]",
          "third",
          1,
        ),
      /UNIQUE/,
    );
    assert.throws(
      () =>
        add.run(
          "id4",
          999,
          "cred4",
          "public4",
          0,
          "singleDevice",
          0,
          "[]",
          "fourth",
          1,
        ),
      /FOREIGN KEY/,
    );
    assert.equal(
      db.database
        .prepare("SELECT COUNT(*) AS total FROM auth_passkeys WHERE user_id=31")
        .get().total,
      2,
    );
    assert.equal(
      db.database.prepare("SELECT username FROM users WHERE id=31").get()
        .username,
      "synthetic-one",
    );
  } finally {
    db.close();
  }
});

for (const root of ["../worker/src/auth/", "../functions/_lib/auth/"]) {
  test(`${root} passkey handler defaults closed before reading a database`, async () => {
    const { createPasskeyHandler } = await import(root + "passkeys.js");
    const handler = createPasskeyHandler({});
    const response = await handler(
      new Request("https://history.qingran.vip/api/auth/passkeys"),
      {},
    );
    assert.equal(response.status, 403);
  });
  test(`${root} does not expose credential public keys or other account metadata`, async () => {
    const db = new IsolatedD1();
    try {
      db.database.exec(readFileSync(base, "utf8"));
      db.database.exec(
        "INSERT INTO users(id,username,password_hash) VALUES(31,'synthetic-one','test-only'),(32,'synthetic-two','test-only')",
      );
      db.database.exec(readFileSync(migration, "utf8"));
      db.database.exec(
        "INSERT INTO auth_passkeys(id,user_id,credential_id,public_key,sign_count,device_type,backed_up,transports,name,created_at) VALUES('id1',31,'cred1','public1',0,'multiDevice',1,'[]','first',1),('id2',32,'cred2','public2',0,'singleDevice',0,'[]','second',1)",
      );
      const { createPasskeyHandler } = await import(root + "passkeys.js");
      const handler = createPasskeyHandler({
        interactivePolicyPermits: async () => true,
        readInteractiveSession: async () => ({
          user: { id: 31 },
          session: { id: "test-session" },
        }),
      });
      const env = { DB: db, AUTH_PASSKEY_ENABLED: "true" };
      const response = await handler(
        new Request("https://history.qingran.vip/api/auth/passkeys"),
        env,
      );
      assert.equal(response.status, 200);
      const value = await response.json();
      assert.deepEqual(value.items, [
        {
          id: "id1",
          name: "first",
          createdAt: 1,
          lastUsedAt: null,
          deviceType: "multiDevice",
          backedUp: true,
          transports: [],
        },
      ]);
      assert.equal(response.headers.get("Cache-Control"), "no-store");
      assert.equal(
        (
          await handler(
            new Request("https://history.qing-ran.cn/api/auth/passkeys"),
            env,
          )
        ).status,
        403,
      );
    } finally {
      db.close();
    }
  });
}

for (const root of ["../worker/src/auth/", "../functions/_lib/auth/"]) {
  test(`${root} passkey revoke keeps other account private and preserves required last credential`, async () => {
    const db = new IsolatedD1();
    try {
      db.database.exec(readFileSync(base, "utf8"));
      db.database.exec(
        "INSERT INTO users(id,username,password_hash) VALUES(31,'synthetic-one','test-only'),(32,'synthetic-two','test-only')",
      );
      db.database.exec(readFileSync(migration, "utf8"));
      const add = db.database.prepare(
        "INSERT INTO auth_passkeys(id,user_id,credential_id,public_key,sign_count,device_type,backed_up,transports,name,created_at) VALUES (?,?,?,?,0,'singleDevice',0,'[]',?,1)",
      );
      const one = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
      const two = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
      const other = "cccccccc-cccc-cccc-cccc-cccccccccccc";
      add.run(one, 31, "a", "p", "first");
      add.run(two, 31, "b", "p", "second");
      add.run(other, 32, "c", "p", "other");
      const { createPasskeyHandler } = await import(root + "passkeys.js");
      const handler = createPasskeyHandler({
        interactivePolicyPermits: async () => true,
        requireRecentAuthentication: async () => ({
          user: { id: 31 },
          session: { id: "synthetic" },
        }),
        canRevokeAuthenticationMethod: async () => false,
        recordSecurityEvent: async () => {},
      });
      const env = { DB: db, AUTH_PASSKEY_ENABLED: "true" };
      const remove = (id, origin = "https://history.qingran.vip") =>
        handler(
          new Request("https://history.qingran.vip/api/auth/passkeys/" + id, {
            method: "DELETE",
            headers: { Origin: origin },
          }),
          env,
        );
      assert.equal((await remove(other)).status, 409);
      assert.equal((await remove(one, "https://wrong.invalid")).status, 403);
      const results = await Promise.all([remove(one), remove(two)]);
      assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
      assert.equal(
        db.database
          .prepare(
            "SELECT COUNT(*) AS total FROM auth_passkeys WHERE user_id=31 AND revoked_at IS NULL",
          )
          .get().total,
        1,
      );
      assert.equal(
        db.database
          .prepare("SELECT revoked_at FROM auth_passkeys WHERE id=?")
          .get(other).revoked_at,
        null,
      );
    } finally {
      db.close();
    }
  });
}

test("isolated D1 preserves RETURNING rows with trigger-inclusive change counts", async () => {
  const db = new IsolatedD1({ aggregateChanges: true });
  try {
    db.database.exec(`
      CREATE TABLE item (id TEXT PRIMARY KEY, owner INTEGER NOT NULL);
      CREATE TABLE tally (count INTEGER NOT NULL);
      INSERT INTO tally VALUES(0);
      CREATE TRIGGER item_insert AFTER INSERT ON item
      BEGIN UPDATE tally SET count=count+1; END;
    `);
    const insert = (id, owner, allowed) =>
      db
        .prepare(
          "INSERT INTO item SELECT ?,? WHERE ?=1 ON CONFLICT(id) DO NOTHING RETURNING id,owner",
        )
        .bind(id, owner, allowed)
        .all();
    const inserted = await insert("synthetic-id", 31, 1);
    assert.deepEqual(
      inserted.results.map((row) => ({ ...row })),
      [{ id: "synthetic-id", owner: 31 }],
    );
    assert.equal(inserted.meta.changes, 2);
    assert.deepEqual(await insert("synthetic-id", 31, 1), {
      results: [],
      meta: { changes: 0 },
    });
    assert.deepEqual(await insert("not-inserted", 31, 0), {
      results: [],
      meta: { changes: 0 },
    });
    assert.equal(db.database.prepare("SELECT count FROM tally").get().count, 1);
  } finally {
    db.close();
  }
});
