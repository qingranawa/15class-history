import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { webcrypto } from "node:crypto";
import { IsolatedD1 } from "./helpers/d1-adapter.mjs";
import { signJWT } from "../worker/src/utils.js";
globalThis.crypto ??= webcrypto;
const schema = fs.readFileSync(
  new URL("../worker/schema.sql", import.meta.url),
  "utf8",
);
test("material attachment migration is additive, repeatable and retains original material", () => {
  const migration = fs.readFileSync(
    new URL("../worker/migration-material-attachments.sql", import.meta.url),
    "utf8",
  );
  const db = new IsolatedD1();
  try {
    assert.ok(schema.includes(migration));
    db.database.exec(schema.replace(migration, ""));
    db.database.exec(
      "INSERT INTO users(id,username,password_hash,role,access_level) VALUES(1,'fixture','synthetic','user',0); INSERT INTO materials(id,title,content,submitter_id) VALUES(1,'synthetic-existing','unchanged',1)",
    );
    const before = db.database.prepare("SELECT * FROM materials").all();
    const tables = db.database
      .prepare(
        "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name",
      )
      .all();
    db.database.exec(migration);
    db.database.exec(migration);
    assert.deepEqual(
      db.database.prepare("SELECT * FROM materials").all(),
      before,
    );
    assert.deepEqual(
      db.database
        .prepare(
          "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name",
        )
        .all()
        .filter((row) => !tables.some((old) => old.name === row.name))
        .map((row) => row.name),
      ["material_attachments"],
    );
    assert.equal(
      db.database
        .prepare("SELECT COUNT(*) AS n FROM material_attachments")
        .get().n,
      0,
    );
    assert.equal(
      db.database.prepare("PRAGMA foreign_key_check").all().length,
      0,
    );
  } finally {
    db.close();
  }
});
for (const kind of ["worker", "pages"])
  test(
    kind +
      " controlled material text upload is closed by default, privately persisted and revision-safe",
    async () => {
      const db = new IsolatedD1();
      try {
        db.database.exec(schema);
        db.database.exec(
          `INSERT INTO users(id,username,password_hash,role,access_level) VALUES(1,'fixture-owner','synthetic','user',0),(2,'fixture-other','synthetic','user',0),(3,'fixture-collector','synthetic','MaterialCollector',1); INSERT INTO materials(id,title,submitter_id) VALUES(1,'fixture',1); INSERT INTO audit_logs(user_id,action,target_type,target_id) VALUES(1,'create_material','material',1);`,
        );
        const env = {
          DB: db,
          JWT_SECRET: "synthetic-material-attachment-secret",
        };
        const tokens = {};
        for (const id of [1, 2, 3])
          tokens[id] = await signJWT({ userId: id }, env.JWT_SECRET);
        const module =
          kind === "worker"
            ? await import("../worker/src/index.js")
            : await import("../functions/api/[[path]].js");
        const base = "/materials/1/attachment";
        let serial = 0;
        const call = async (
          method,
          path,
          user,
          body,
          rev,
          key = "synthetic-idempotency-" +
            (++serial).toString().padStart(4, "0"),
        ) => {
          const headers = new Headers({
            "Content-Type": "application/json",
            "Idempotency-Key": key,
          });
          if (user) headers.set("Authorization", "Bearer " + tokens[user]);
          if (rev !== undefined) headers.set("If-Match", `"${rev}"`);
          const request = new Request("https://test.invalid/api" + path, {
            method,
            headers,
            ...(body ? { body: JSON.stringify(body) } : {}),
          });
          return kind === "worker"
            ? module.default.fetch(request, env, {})
            : module.onRequest({
                request,
                env,
                params: { path: path.split("/").filter(Boolean) },
              });
        };
        const payload = {
          name: "fixture.txt",
          mime: "text/plain",
          data_base64: Buffer.from("synthetic plain text\n测试").toString(
            "base64",
          ),
        };
        assert.equal((await (await call("GET", base, 1)).json()).open, false);
        assert.equal((await call("POST", base, 1, payload, 1)).status, 503);
        Object.assign(env, {
          MATERIAL_ATTACHMENT_UPLOAD_ENABLED: "true",
          MATERIAL_ATTACHMENT_POLICY_APPROVED: "true",
          MATERIAL_ATTACHMENT_RETENTION_APPROVED: "true",
          MATERIAL_ATTACHMENT_MAX_GLOBAL_BYTES: "65536",
          MATERIAL_ATTACHMENT_POLICY_REFERENCE: "isolated-fixture-only",
          MATERIAL_ATTACHMENT_DATA_KEY: "7a".repeat(32),
          MATERIAL_ATTACHMENT_MAX_BYTES: "1024",
          MATERIAL_ATTACHMENT_MAX_TOTAL_BYTES: "4096",
          MATERIAL_ATTACHMENT_RETENTION_DAYS: "5",
        });
        assert.equal((await (await call("GET", base, 1)).json()).open, true);
        assert.equal((await call("POST", base, 2, payload, 1)).status, 404);
        assert.equal(
          (
            await call(
              "POST",
              base,
              1,
              { ...payload, name: "fixture.pdf", mime: "application/pdf" },
              1,
            )
          ).status,
          400,
        );
        assert.equal(
          (await call("POST", base, 1, { ...payload, data_base64: "AA==" }, 1))
            .status,
          400,
        );
        const first = await call(
          "POST",
          base,
          1,
          payload,
          1,
          "synthetic-upload-replay-key",
        );
        assert.equal(first.status, 200, await first.clone().text());
        assert.equal(
          (
            await call(
              "POST",
              base,
              1,
              payload,
              1,
              "synthetic-upload-replay-key",
            )
          ).status,
          200,
        );
        const stored = db.database
          .prepare("SELECT * FROM material_attachments")
          .get();
        assert.ok(!JSON.stringify(stored).includes("fixture.txt"));
        assert.ok(!JSON.stringify(stored).includes(payload.data_base64));
        assert.equal((await call("GET", base + "/content", 2)).status, 404);
        const recovered = await call("GET", base + "/content", 3);
        assert.equal(recovered.status, 200);
        assert.equal(
          recovered.headers.get("Cache-Control"),
          "private, no-store",
        );
        assert.deepEqual(await recovered.json(), payload);
        assert.equal((await call("DELETE", base, 3, undefined, 2)).status, 403);
        db.database.exec(
          "UPDATE material_attachments SET expires_at=datetime('now','-1 day')",
        );
        assert.equal((await call("GET", base + "/content", 1)).status, 404);
        assert.equal((await call("DELETE", base, 1, undefined, 1)).status, 409);
        assert.equal((await call("DELETE", base, 1, undefined, 2)).status, 200);
        assert.equal(
          db.database
            .prepare("SELECT COUNT(*) AS n FROM material_attachments")
            .get().n,
          0,
        );
        assert.equal(
          db.database
            .prepare(
              "SELECT COUNT(*) AS n FROM audit_logs WHERE action='attach_material_file'",
            )
            .get().n,
          1,
        );
        assert.equal(
          db.database
            .prepare(
              "SELECT COUNT(*) AS n FROM audit_logs WHERE action='detach_material_file'",
            )
            .get().n,
          1,
        );
        assert.equal((await call("POST", base, 1, payload, 3)).status, 200);
        db.database.exec(
          "UPDATE material_attachments SET expires_at=datetime('now','-1 day'),created_at=datetime('now','-6 days')",
        );
        const maintenance = "/materials/attachments/purge-expired";
        assert.equal((await call("POST", maintenance, 1)).status, 403);
        db.database.exec("UPDATE users SET role='Chairperson' WHERE id=3");
        assert.equal((await call("POST", maintenance, 3)).status, 503);
        env.MATERIAL_ATTACHMENT_MANUAL_RETENTION_ENABLED = "true";
        env.MATERIAL_ATTACHMENT_POLICY_REFERENCE = "changed-unapproved-fixture";
        assert.equal(
          (await (await call("POST", maintenance, 3)).json()).removed,
          0,
        );
        env.MATERIAL_ATTACHMENT_POLICY_REFERENCE = "isolated-fixture-only";
        assert.equal(
          (await (await call("POST", maintenance, 3)).json()).removed,
          1,
        );
        assert.equal(
          db.database
            .prepare("SELECT COUNT(*) AS n FROM material_attachments")
            .get().n,
          0,
        );
        assert.equal(
          db.database
            .prepare(
              "SELECT COUNT(*) AS n FROM audit_logs WHERE action='detach_material_file' AND user_id=3",
            )
            .get().n,
          1,
        );
      } finally {
        db.close();
      }
    },
  );
