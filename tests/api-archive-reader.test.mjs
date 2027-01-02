import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { IsolatedD1 } from "./helpers/d1-adapter.mjs";
import { hashPassword } from "../worker/src/utils.js";
const schema = readFileSync(
  new URL("../worker/schema.sql", import.meta.url),
  "utf8",
);
const origin = "https://history.qingran.vip";
const implementations = [
  ["Worker", async () => (await import("../worker/src/index.js")).default],
  ["Pages", async () => await import("../functions/api/[[path]].js")],
];
for (const [name, load] of implementations) {
  test(
    name +
      " reader representation matches approved published reader contract and final state",
    async () => {
      const db = new IsolatedD1();
      try {
        db.database.exec(schema);
        const password = randomUUID() + " synthetic fixture";
        const hash = await hashPassword(password);
        db.database
          .prepare(
            "INSERT INTO users(id,username,password_hash,role,access_level,roster_exam_no) VALUES(1,'synthetic-reader',?,'user',1,'0424251518')",
          )
          .run(hash);
        db.database.exec(
          "INSERT INTO class_roster(exam_no,legal_name,bound_at) VALUES('0424251518','Synthetic Reader',datetime('now'))",
        );
        for (const stage of ["passkeys", "totp"])
          for (const [key, value] of [
            ["decision", "synthetic approval"],
            ["started", "1"],
            ["enrollment", "open"],
          ])
            db.database
              .prepare(
                "UPDATE system_config SET config_value=? WHERE config_key=?",
              )
              .run(value, "auth_voluntary_" + stage + "_" + key);
        const insert = db.database.prepare(
          "INSERT INTO records(id,title,grade,date,status,access_level,author_id) VALUES(?,?,'八上','2026-01-01',?,?,1)",
        );
        insert.run(1, "Synthetic public", "approved", 0);
        insert.run(2, "Synthetic member", "approved", 1);
        insert.run(3, "Synthetic draft", "draft", 0);
        const v = db.database.prepare(
          "INSERT INTO record_versions(id,record_id,name,body,status,access_level,sort_order) VALUES(?,?,?,?,?,?,?)",
        );
        v.run(
          1,
          1,
          "Public edition",
          "Synthetic public body",
          "published",
          0,
          1,
        );
        v.run(
          2,
          1,
          "Member edition",
          "Synthetic member body",
          "published",
          1,
          2,
        );
        v.run(3, 1, "Draft edition", "Synthetic draft body", "draft", 0, 3);
        v.run(
          4,
          1,
          "Withdrawn edition",
          "Synthetic withdrawn body",
          "withdrawn",
          0,
          4,
        );
        v.run(
          5,
          2,
          "Member edition",
          "Synthetic member body",
          "published",
          1,
          1,
        );
        v.run(6, 3, "Draft edition", "Synthetic draft body", "draft", 0, 1);
        db.database.exec(
          "INSERT INTO record_default_versions(record_id,version_id) VALUES(1,1),(2,5),(3,6)",
        );
        const env = {
          DB: db,
          JWT_SECRET: randomUUID(),
          AUTH_UNIFIED_ENABLED: "false",
          AUTH_FACTORS_KEY: randomUUID().replaceAll("-", "").repeat(2),
          CORS_ORIGIN: origin,
        };
        const app = await load();
        let cookie;
        const invoke = async (path, signed = false, login = false) => {
          const request = new Request(origin + path, {
            method: login ? "POST" : "GET",
            headers: {
              Origin: origin,
              "Content-Type": "application/json",
              ...(signed ? { Cookie: cookie } : {}),
            },
            ...(login
              ? {
                  body: JSON.stringify({
                    username: "synthetic-reader",
                    password,
                  }),
                }
              : {}),
          });
          const response = await (name === "Worker"
            ? app.fetch(request, env, { waitUntil() {} })
            : app.onRequest({
                request,
                env,
                params: {
                  path: new URL(request.url).pathname.slice(5).split("/"),
                },
                waitUntil() {},
              }));
          return response;
        };
        const read = async (path, signed = false) => {
          const response = await invoke(path, signed);
          const raw = await response.text();
          return {
            status: response.status,
            cache: response.headers.get("Cache-Control"),
            bytes: Buffer.byteLength(raw),
            result: JSON.parse(raw),
          };
        };
        const recordKeys = [
          "id",
          "title",
          "date",
          "grade",
          "type",
          "status",
          "access_level",
          "related_character_ids",
        ].sort();
        const versionKeys = [
          "id",
          "name",
          "record_id",
          "status",
          "access_level",
          "is_default",
          "body",
          "notes",
          "commentary",
        ].sort();
        const compare = async (id, signed = false) => {
          const oldRecord = await read("/api/records/" + id, signed);
          const oldVersions = await read(
            "/api/records/" + id + "/versions",
            signed,
          );
          const combined = await read(
            "/api/records/" + id + "?view=reader",
            signed,
          );
          assert.equal(oldRecord.status, 200);
          assert.equal(oldVersions.status, 200);
          assert.equal(combined.status, 200);
          assert.equal(combined.cache, "private, no-store");
          assert.deepEqual(Object.keys(combined.result).sort(), [
            "record",
            "versions",
          ]);
          assert.deepEqual(
            Object.keys(combined.result.record).sort(),
            recordKeys,
          );
          assert.deepEqual(
            combined.result.record,
            Object.fromEntries(recordKeys.map((k) => [k, oldRecord.result[k]])),
          );
          for (const version of combined.result.versions)
            assert.deepEqual(Object.keys(version).sort(), versionKeys);
          assert.deepEqual(
            combined.result.versions,
            oldVersions.result
              .filter((v) => v.status === "published")
              .map((v) =>
                Object.fromEntries(versionKeys.map((k) => [k, v[k]])),
              ),
          );
          assert.ok(combined.bytes < oldRecord.bytes + oldVersions.bytes);
          return combined.result;
        };
        const guest = await compare(1);
        assert.deepEqual(
          guest.versions.map((v) => v.id),
          [1],
        );
        for (const id of [2, 3]) {
          const denied = await read("/api/records/" + id + "?view=reader");
          assert.equal(denied.status, 404);
          assert.ok(
            !("record" in denied.result || "versions" in denied.result),
          );
        }
        const login = await invoke("/api/auth/login", false, true);
        assert.equal(login.status, 200);
        cookie = login.headers
          .getSetCookie()
          .map((c) => c.split(";")[0])
          .find((c) => c.startsWith("__Host-history-session="));
        assert.ok(cookie);
        const member = await compare(1, true);
        assert.deepEqual(
          member.versions.map((v) => v.id),
          [1, 2],
        );
        assert.deepEqual(
          (await compare(2, true)).versions.map((v) => v.id),
          [5],
        );
        const deniedDraft = await read("/api/records/3?view=reader", true);
        assert.equal(deniedDraft.status, 404);
        // Simulate a legitimate editorial update immediately before the final
        // combined display read. No prior projection may survive this boundary.
        const originalPrepare = db.prepare.bind(db);
        let transition;
        db.prepare = (sql) => {
          if (transition && sql.includes("AS reader_title")) {
            const change = transition;
            transition = undefined;
            change();
          }
          return originalPrepare(sql);
        };
        transition = () =>
          db.database
            .prepare(
              "UPDATE records SET title='Synthetic updated title' WHERE id=1",
            )
            .run();
        const changed = await read("/api/records/1?view=reader");
        assert.equal(changed.status, 200);
        assert.equal(changed.result.record.title, "Synthetic updated title");
        transition = () =>
          db.database
            .prepare("UPDATE record_versions SET status='withdrawn' WHERE id=1")
            .run();
        const withdrawn = await read("/api/records/1?view=reader");
        assert.equal(withdrawn.status, 404);
        assert.ok(
          !("record" in withdrawn.result || "versions" in withdrawn.result),
        );
        transition = () =>
          db.database
            .prepare("UPDATE records SET status='draft' WHERE id=2")
            .run();
        const unpublished = await read("/api/records/2?view=reader", true);
        assert.equal(unpublished.status, 404);
        assert.ok(
          !("record" in unpublished.result || "versions" in unpublished.result),
        );
        db.database
          .prepare("UPDATE records SET status='approved' WHERE id=2")
          .run();
        transition = () => {
          db.database.exec(
            "BEGIN; UPDATE records SET access_level=2 WHERE id=2; UPDATE record_versions SET access_level=2 WHERE record_id=2; COMMIT;",
          );
        };
        const restricted = await read("/api/records/2?view=reader", true);
        assert.equal(restricted.status, 404);
        assert.ok(
          !("record" in restricted.result || "versions" in restricted.result),
        );
      } finally {
        db.close();
      }
    },
  );
}
