import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { webcrypto } from "node:crypto";
import { IsolatedD1 } from "./helpers/d1-adapter.mjs";
import { signJWT } from "../worker/src/utils.js";

globalThis.crypto ??= webcrypto;
const secret = "synthetic-material-record-links-only";
const schema = fs.readFileSync(
  new URL("../worker/schema.sql", import.meta.url),
  "utf8",
);
const migration = fs.readFileSync(
  new URL("../worker/migration-material-record-links.sql", import.meta.url),
  "utf8",
);

test("material link migration adds only provenance structures and is repeatable", () => {
  const db = new IsolatedD1();
  try {
    db.database.exec(schema.replace(migration, ""));
    const before = db.database
      .prepare(
        "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name",
      )
      .all()
      .map((x) => x.name);
    db.database.exec(migration);
    db.database.exec(migration);
    const after = db.database
      .prepare(
        "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name",
      )
      .all()
      .map((x) => x.name);
    assert.deepEqual(
      after.filter((x) => !before.includes(x)),
      ["material_record_links"],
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
      " material provenance links respect both permissions, CAS, audit and replay",
    async () => {
      const db = new IsolatedD1();
      try {
        db.database.exec(schema);
        db.database
          .exec(`INSERT INTO users(id,username,password_hash,role,access_level) VALUES
      (1,'synthetic-supervisor','synthetic','SupervisorGeneral',2),
      (2,'synthetic-writer','synthetic','DraftWriter',0),
      (3,'synthetic-collector','synthetic','MaterialCollector',0),
      (4,'synthetic-user','synthetic','user',0);
      INSERT INTO materials(id,title,submitter_id,decision) VALUES (1,'synthetic-material',4,'accepted'),(2,'synthetic-pending',4,'pending');
      INSERT INTO audit_logs(user_id,action,target_type,target_id) VALUES (4,'create_material','material',1),(4,'create_material','material',2);
      INSERT INTO records(id,title,grade,content,status,access_level,author_id,revision) VALUES
      (10,'synthetic-own','八上','synthetic','draft',0,2,1),
      (11,'synthetic-other','八上','synthetic','draft',0,1,1),
      (12,'synthetic-private','八上','synthetic','approved',4,1,1);`);
        const tokens = {};
        for (const id of [1, 2, 3, 4])
          tokens[id] = await signJWT({ userId: id }, secret);
        const module =
          kind === "worker"
            ? await import("../worker/src/index.js")
            : await import("../functions/api/[[path]].js");
        const env = { DB: db, JWT_SECRET: secret };
        const call = async (
          method,
          path,
          user,
          body,
          revision,
          key = "synthetic-link-key-0001",
        ) => {
          const headers = new Headers({
            Authorization: "Bearer " + tokens[user],
            "Content-Type": "application/json",
            "Idempotency-Key": key,
          });
          if (revision !== undefined) headers.set("If-Match", `"${revision}"`);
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
                params: { path: path.split("?")[0].split("/").filter(Boolean) },
              });
        };
        const badUrl = await call(
          "POST",
          "/materials",
          4,
          {
            title: "synthetic-unsafe",
            materialType: "image",
            fileUrl: "javascript:alert(1)",
          },
          undefined,
          "synthetic-url-reject",
        );
        assert.equal(badUrl.status, 400);
        const validUrl = await call(
          "POST",
          "/materials",
          4,
          {
            title: "synthetic-safe",
            materialType: "file",
            fileUrl: "https://example.invalid/synthetic.pdf",
          },
          undefined,
          "synthetic-url-accept",
        );
        assert.equal(validUrl.status, 201);
        // Verify stored link as metadata only; no request is made to the attachment host.
        assert.equal(
          db.database
            .prepare(
              "SELECT file_url FROM materials WHERE title='synthetic-safe'",
            )
            .get().file_url,
          "https://example.invalid/synthetic.pdf",
        );
        const base = "/materials/1/records";
        assert.equal((await call("GET", base, 4)).status, 403);
        assert.equal((await call("GET", base, 3)).status, 403);
        const choices = await (await call("GET", base, 2)).json();
        assert.deepEqual(
          choices.choices.map((x) => x.id),
          [10],
        );
        assert.equal(
          (await call("PUT", base + "/11", 2, { record_revision: 1 }, 1))
            .status,
          404,
        );
        assert.equal(
          (await call("PUT", base + "/12", 1, { record_revision: 1 }, 1))
            .status,
          404,
        );
        assert.equal(
          (
            await call(
              "PUT",
              "/materials/2/records/10",
              2,
              { record_revision: 1 },
              1,
              "synthetic-pending-no-link",
            )
          ).status,
          409,
        );
        assert.equal(
          (
            await call(
              "PUT",
              base + "/10",
              2,
              { record_revision: 1 },
              99,
              "synthetic-conflict-mat",
            )
          ).status,
          409,
        );
        assert.equal(
          (
            await call(
              "PUT",
              base + "/10",
              2,
              { record_revision: 99 },
              1,
              "synthetic-conflict-rec",
            )
          ).status,
          409,
        );
        const created = await call(
          "PUT",
          base + "/10",
          2,
          { record_revision: 1 },
          1,
        );
        assert.equal(created.status, 200, await created.clone().text());
        assert.equal(
          (await call("PUT", base + "/10", 2, { record_revision: 1 }, 1))
            .status,
          200,
        );
        const listed = await (await call("GET", base, 2)).json();
        assert.equal(listed.revision, 2);
        assert.deepEqual(
          listed.items.map((x) => x.id),
          [10],
        );
        assert.equal(
          db.database
            .prepare("SELECT COUNT(*) AS n FROM material_record_links")
            .get().n,
          1,
        );
        assert.equal(
          db.database
            .prepare(
              "SELECT COUNT(*) AS n FROM audit_logs WHERE action='link_material_record'",
            )
            .get().n,
          1,
        );
        assert.equal(
          (
            await call(
              "DELETE",
              base + "/10",
              2,
              { record_revision: 1 },
              2,
              "synthetic-link-delete-0001",
            )
          ).status,
          200,
        );
        assert.equal(
          db.database
            .prepare("SELECT COUNT(*) AS n FROM material_record_links")
            .get().n,
          0,
        );
        assert.equal(
          db.database.prepare("SELECT COUNT(*) AS n FROM records").get().n,
          3,
        );
        assert.equal(
          db.database.prepare("SELECT COUNT(*) AS n FROM materials").get().n,
          3,
        );
        assert.equal(
          db.database
            .prepare(
              "SELECT COUNT(*) AS n FROM audit_logs WHERE action='unlink_material_record'",
            )
            .get().n,
          1,
        );
        assert.equal(
          db.database.prepare("PRAGMA foreign_key_check").all().length,
          0,
        );
      } finally {
        db.close();
      }
    },
  );

// Verify independent controlled-text attachment behavior in the existing integration gate.
import "./api-material-attachments.test.mjs";
