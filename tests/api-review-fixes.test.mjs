import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { webcrypto } from "node:crypto";
import { IsolatedD1 } from "./helpers/d1-adapter.mjs";

globalThis.crypto ??= webcrypto;

const JWT_SECRET = "synthetic-review-fix-secret";
const roots = [
  {
    name: "Worker",
    loadApp: () => import("../worker/src/index.js"),
    loadLib: () => import("../worker/src/utils.js"),
    loadAuth: () => import("../worker/src/routes/auth.js"),
    loadMw: () => import("../worker/src/middleware.js"),
    loadEditorial: () => import("../worker/src/routes/editorial.js"),
    kind: "worker",
  },
  {
    name: "Pages Functions",
    loadApp: () => import("../functions/api/[[path]].js"),
    loadLib: () => import("../functions/_lib/utils.js"),
    loadAuth: () => import("../functions/_lib/routes/auth.js"),
    loadMw: () => import("../functions/_lib/middleware.js"),
    loadEditorial: () => import("../functions/_lib/routes/editorial.js"),
    kind: "pages",
  },
];

function decodePayload(token) {
  const payload = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
  return JSON.parse(Buffer.from(payload, "base64").toString("utf8"));
}

function database() {
  const adapter = new IsolatedD1();
  adapter.database.exec(
    fs.readFileSync(new URL("../worker/schema.sql", import.meta.url), "utf8"),
  );
  return adapter;
}

async function seedUser(adapter, { id, username, password, role, access = 0 }) {
  const { hashPassword } = await import("../worker/src/utils.js");
  adapter.database
    .prepare(
      `INSERT INTO users (id, username, password_hash, role, access_level)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .run(id, username, await hashPassword(password), role, access);
}

async function call(root, env, method, path, { token, body, headers } = {}) {
  const requestHeaders = new Headers(headers);
  if (token) requestHeaders.set("Authorization", `Bearer ${token}`);
  if (body !== undefined)
    requestHeaders.set("Content-Type", "application/json");
  const request = new Request(`https://test.invalid${path}`, {
    method,
    headers: requestHeaders,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const app = await root.loadApp();
  if (root.kind === "worker") return app.default.fetch(request, env, {});
  const parts = path
    .replace(/^\/api\/?/, "")
    .split("/")
    .filter(Boolean);
  return app.onRequest({ request, env, params: { path: parts } });
}

for (const root of roots) {
  test(`${root.name} signs JWTs with a 24-hour exp and rejects tokens missing exp`, async () => {
    const { signJWT, verifyJWT } = await root.loadLib();
    const token = await signJWT(
      { userId: 1, username: "a", role: "user" },
      JWT_SECRET,
    );
    const payload = decodePayload(token);
    assert.equal(typeof payload.exp, "number");
    assert.equal(payload.exp - payload.iat, 86400);
    assert.ok(await verifyJWT(token, JWT_SECRET));

    const header = Buffer.from(
      JSON.stringify({ alg: "HS256", typ: "JWT" }),
    ).toString("base64url");
    const legacy = Buffer.from(
      JSON.stringify({ userId: 1, iat: Math.floor(Date.now() / 1000) }),
    ).toString("base64url");
    const data = `${header}.${legacy}`;
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(JWT_SECRET),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const sig = Buffer.from(
      await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data)),
    ).toString("base64url");
    assert.equal(await verifyJWT(`${data}.${sig}`, JWT_SECRET), null);
  });

  test(`${root.name} invalidates other sessions after a password change`, async () => {
    const adapter = database();
    const env = {
      DB: adapter,
      JWT_SECRET,
      CORS_ORIGIN: "https://history.qingran.vip",
    };
    try {
      await seedUser(adapter, {
        id: 1,
        username: "synthetic-member",
        password: "old-pass",
        role: "user",
      });
      const login = await call(root, env, "POST", "/api/auth/login", {
        body: { username: "synthetic-member", password: "old-pass" },
      });
      assert.equal(login.status, 200);
      const first = await login.json();
      const changed = await call(root, env, "PUT", "/api/auth/password", {
        token: first.token,
        body: { currentPassword: "old-pass", newPassword: "new-pass" },
      });
      assert.equal(changed.status, 200);
      const changedBody = await changed.json();
      assert.equal(typeof changedBody.token, "string");
      assert.equal(
        (await call(root, env, "GET", "/api/auth/me", { token: first.token }))
          .status,
        401,
      );
      assert.equal(
        (
          await call(root, env, "GET", "/api/auth/me", {
            token: changedBody.token,
          })
        ).status,
        200,
      );
    } finally {
      adapter.close();
    }
  });

  test(`${root.name} concurrent password changes cannot both succeed from one old credential`, async () => {
    const adapter = database();
    const env = { DB: adapter, JWT_SECRET };
    try {
      await seedUser(adapter, {
        id: 1,
        username: "synthetic-member",
        password: "old-pass",
        role: "user",
      });
      const login = await call(root, env, "POST", "/api/auth/login", {
        body: { username: "synthetic-member", password: "old-pass" },
      });
      assert.equal(login.status, 200);
      const { token } = await login.json();
      // Both requests must read the same prior password before either updates.
      const barrier = Promise.withResolvers();
      const original = adapter.prepare.bind(adapter);
      let arrivals = 0;
      adapter.prepare = (sql) => {
        const statement = original(sql);
        if (sql !== "SELECT password_hash FROM users WHERE id = ?")
          return statement;
        return {
          ...statement,
          bind(...args) {
            const bound = statement.bind(...args);
            return {
              ...bound,
              async first() {
                const before = await bound.first();
                if (++arrivals === 2) barrier.resolve();
                await barrier.promise;
                return before;
              },
            };
          },
        };
      };
      const results = await Promise.all(
        ["first-new-pass", "other-new-pass"].map((newPassword) =>
          call(root, env, "PUT", "/api/auth/password", {
            token,
            body: { currentPassword: "old-pass", newPassword },
          }),
        ),
      );
      assert.equal(arrivals, 2);
      assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
      const accepted = await results.find((r) => r.status === 200).json();
      assert.equal(
        (
          await call(root, env, "GET", "/api/auth/me", {
            token: accepted.token,
          })
        ).status,
        200,
      );
      assert.equal(
        (await call(root, env, "GET", "/api/auth/me", { token })).status,
        401,
      );
      assert.equal(
        adapter.database
          .prepare("SELECT session_epoch FROM users WHERE id=1")
          .get().session_epoch,
        1,
      );
    } finally {
      adapter.close();
    }
  });

  test(`${root.name} prevents ExecutiveDeputyChair from managing or assigning Chairperson`, async () => {
    const { canManageUser } = await root.loadMw();
    assert.equal(
      canManageUser(
        { id: 2, role: "ExecutiveDeputyChair" },
        { id: 1, role: "Chairperson" },
      ),
      false,
    );
    assert.equal(
      canManageUser(
        { id: 2, role: "ExecutiveDeputyChair" },
        { id: 3, role: "SupervisorGeneral" },
      ),
      true,
    );
    assert.equal(
      canManageUser(
        { id: 1, role: "Chairperson" },
        { id: 2, role: "ExecutiveDeputyChair" },
      ),
      true,
    );
  });

  test(`${root.name} register role assignment reuses the same management boundary`, async () => {
    const adapter = database();
    const env = { DB: adapter, JWT_SECRET };
    try {
      await seedUser(adapter, {
        id: 1,
        username: "synthetic-chair",
        password: "chair-pass",
        role: "Chairperson",
      });
      await seedUser(adapter, {
        id: 2,
        username: "synthetic-edc",
        password: "edc-pass",
        role: "ExecutiveDeputyChair",
      });
      const { signJWT } = await root.loadLib();
      const edc = await signJWT(
        { userId: 2, username: "synthetic-edc", role: "ExecutiveDeputyChair" },
        JWT_SECRET,
      );
      const denied = await call(root, env, "POST", "/api/auth/register", {
        token: edc,
        body: {
          username: "synthetic-new-chair",
          password: "new-pass",
          role: "Chairperson",
        },
      });
      assert.equal(denied.status, 403);
    } finally {
      adapter.close();
    }
  });

  test(`${root.name} requires reconciliation for stale idempotent mutations without repeating them`, async () => {
    const { executeIdempotentMutation } = await root.loadEditorial();
    const adapter = database();
    try {
      adapter.database
        .prepare(
          `INSERT INTO users (id, username, password_hash, role) VALUES (1, 'actor', 'x', 'Chairperson')`,
        )
        .run();
      const request = new Request("https://test.invalid/api/records", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": "stale-processing-key",
        },
        body: JSON.stringify({ title: "x" }),
      });
      const requestHash = [
        ...new Uint8Array(
          await crypto.subtle.digest(
            "SHA-256",
            new TextEncoder().encode(
              `POST\n/api/records\n\n${JSON.stringify({ title: "x" })}`,
            ),
          ),
        ),
      ]
        .map((value) => value.toString(16).padStart(2, "0"))
        .join("");
      adapter.database
        .prepare(
          `INSERT INTO editorial_mutations
           (actor_user_id, idempotency_key, request_hash, owner_token, state, created_at)
           VALUES (1, 'stale-processing-key', ?, 'owner', 'processing', datetime('now', '-10 minutes'))`,
        )
        .run(requestHash);
      let repeated = 0;
      const response = await executeIdempotentMutation(
        request,
        { DB: adapter },
        { id: 1 },
        async () => {
          repeated++;
          return new Response("{}", { status: 200 });
        },
      );
      assert.equal(response.status, 409);
      assert.equal(repeated, 0);
      assert.equal(
        adapter.database
          .prepare(
            "SELECT owner_token FROM editorial_mutations WHERE idempotency_key='stale-processing-key'",
          )
          .get().owner_token,
        "owner",
      );
    } finally {
      adapter.close();
    }
  });

  test(`${root.name} never retries an uncertain write or replays a truncated response as success`, async () => {
    const { executeIdempotentMutation } = await root.loadEditorial();
    const adapter = database();
    try {
      adapter.database.exec(
        "INSERT INTO users(id,username,password_hash,role) VALUES(1,'synthetic','synthetic','Chairperson'); CREATE TABLE synthetic_effects(id INTEGER PRIMARY KEY)",
      );
      const req = (key) =>
        new Request("https://test.invalid/api/records", {
          method: "POST",
          headers: {
            "Idempotency-Key": key,
            "Content-Type": "application/json",
          },
          body: "{}",
        });
      const effect = () =>
        adapter.database.exec("INSERT INTO synthetic_effects DEFAULT VALUES");
      const actual = () =>
        adapter.database
          .prepare("SELECT COUNT(*) AS n FROM synthetic_effects")
          .get().n;
      const env = { DB: adapter },
        user = { id: 1 };
      const failed = await executeIdempotentMutation(
        req("synthetic-failed-key"),
        env,
        user,
        async () => {
          effect();
          return new Response("{}", { status: 500 });
        },
      );
      assert.equal(failed.status, 500);
      const rejected = await executeIdempotentMutation(
        req("synthetic-failed-key"),
        env,
        user,
        async () => {
          effect();
          return new Response("{}", { status: 201 });
        },
      );
      assert.equal(rejected.status, 409);
      assert.equal(actual(), 1);
      const large = await executeIdempotentMutation(
        req("synthetic-large-key"),
        env,
        user,
        async () => {
          effect();
          return new Response(JSON.stringify({ payload: "x".repeat(70000) }), {
            status: 201,
          });
        },
      );
      assert.equal(large.status, 201);
      const replay = await executeIdempotentMutation(
        req("synthetic-large-key"),
        env,
        user,
        async () => {
          effect();
          return new Response("{}", { status: 201 });
        },
      );
      assert.equal(replay.status, 409);
      assert.equal(actual(), 2);
    } finally {
      adapter.close();
    }
  });

  test(`${root.name} rate-limits repeated login attempts`, async () => {
    const adapter = database();
    const env = { DB: adapter, JWT_SECRET };
    try {
      await seedUser(adapter, {
        id: 1,
        username: "synthetic-member",
        password: "right-pass",
        role: "user",
      });
      let limited = false;
      for (let i = 0; i < 12; i++) {
        const response = await call(root, env, "POST", "/api/auth/login", {
          body: { username: "synthetic-member", password: "wrong-pass" },
        });
        if (response.status === 429) {
          limited = true;
          break;
        }
      }
      assert.equal(limited, true);
    } finally {
      adapter.close();
    }
  });

  test(`${root.name} forbids authors from reviewing their own records`, async () => {
    const adapter = database();
    const env = { DB: adapter, JWT_SECRET };
    try {
      await seedUser(adapter, {
        id: 1,
        username: "synthetic-reviewer",
        password: "review-pass",
        role: "Reviewer",
        access: 5,
      });
      adapter.database
        .prepare(
          `INSERT INTO records
           (id, title, grade, content, date, type, status, access_level, author_id, revision)
           VALUES (9, 'SELF', '八上', 'body', '2026-04-02', 'zhengshi', 'pending_review', 0, 1, 1)`,
        )
        .run();
      adapter.database
        .prepare(
          `INSERT INTO record_versions
           (record_id, name, body, access_level, status, is_original)
           VALUES (9, '原文', 'body', 0, 'draft', 1)`,
        )
        .run();
      const { signJWT } = await root.loadLib();
      const token = await signJWT(
        { userId: 1, username: "synthetic-reviewer", role: "Reviewer" },
        JWT_SECRET,
      );
      const response = await call(root, env, "POST", "/api/records/9/review", {
        token,
        body: { action: "approve", comment: "self" },
        headers: {
          "If-Match": '"1"',
          "Idempotency-Key": "self-review-key-0001",
        },
      });
      assert.equal(response.status, 403);
    } finally {
      adapter.close();
    }
  });

  test(`${root.name} requires If-Match for browser record writes`, async () => {
    const adapter = database();
    const env = { DB: adapter, JWT_SECRET };
    try {
      await seedUser(adapter, {
        id: 1,
        username: "synthetic-writer",
        password: "write-pass",
        role: "DraftWriter",
        access: 3,
      });
      const { signJWT } = await root.loadLib();
      const token = await signJWT(
        { userId: 1, username: "synthetic-writer", role: "DraftWriter" },
        JWT_SECRET,
      );
      const response = await call(root, env, "POST", "/api/records", {
        token,
        body: {
          title: "NO-MATCH",
          grade: "八上",
          content: "body",
          type: "zhengshi",
        },
      });
      assert.equal(response.status, 428);
    } finally {
      adapter.close();
    }
  });

  test(`${root.name} prevents ordinary submitters from changing material status`, async () => {
    const adapter = database();
    const env = { DB: adapter, JWT_SECRET };
    try {
      await seedUser(adapter, {
        id: 1,
        username: "synthetic-user",
        password: "user-pass",
        role: "user",
      });
      adapter.database
        .prepare(
          `INSERT INTO materials (id, title, content, material_type, submitter_id, status)
           VALUES (4, '素材', '内容', 'text', 1, 'submitted')`,
        )
        .run();
      adapter.database
        .prepare(
          `INSERT INTO audit_logs (user_id, action, target_type, target_id, details)
           VALUES (1, 'create_material', 'material', 4, 'seed')`,
        )
        .run();
      const { signJWT } = await root.loadLib();
      const token = await signJWT(
        { userId: 1, username: "synthetic-user", role: "user" },
        JWT_SECRET,
      );
      const response = await call(root, env, "PUT", "/api/materials/4", {
        token,
        body: { status: "organized" },
        headers: {
          "If-Match": '"1"',
          "Idempotency-Key": "material-status-key-01",
        },
      });
      assert.equal(response.status, 403);
    } finally {
      adapter.close();
    }
  });

  test(`${root.name} does not fall back to wildcard CORS when CORS_ORIGIN is missing`, async () => {
    const adapter = database();
    try {
      const response = await call(
        root,
        { DB: adapter, JWT_SECRET },
        "GET",
        "/api/health",
        { headers: { Origin: "https://evil.example" } },
      );
      assert.equal(response.headers.get("Access-Control-Allow-Origin"), null);
      const allowed =
        response.headers.get("Access-Control-Allow-Headers") || "";
      assert.match(allowed, /X-Record-Management/);
    } finally {
      adapter.close();
    }
  });

  test(`${root.name} lets a chair trigger due publication processing`, async () => {
    const adapter = database();
    const env = {
      DB: adapter,
      JWT_SECRET,
      PUBLICATIONS_SCHEDULER_ENABLED: "true",
    };
    try {
      await seedUser(adapter, {
        id: 1,
        username: "synthetic-chair",
        password: "chair-pass",
        role: "Chairperson",
      });
      const { signJWT } = await root.loadLib();
      const token = await signJWT(
        { userId: 1, username: "synthetic-chair", role: "Chairperson" },
        JWT_SECRET,
      );
      const denied = await call(
        root,
        env,
        "POST",
        "/api/publications/admin/run-scheduled",
      );
      assert.equal(denied.status, 401);
      const response = await call(
        root,
        env,
        "POST",
        "/api/publications/admin/run-scheduled",
        { token },
      );
      assert.equal(response.status, 200);
      const body = await response.json();
      assert.equal(typeof body.published, "number");
    } finally {
      adapter.close();
    }
  });
}

test("auth hardening migration preserves old receipts and requires explicit one-time application", () => {
  const adapter = new IsolatedD1();
  try {
    adapter.database.exec(`
      CREATE TABLE users(id INTEGER PRIMARY KEY);
      INSERT INTO users VALUES (1);
      CREATE TABLE editorial_mutations (
        actor_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        idempotency_key TEXT NOT NULL CHECK(length(idempotency_key) BETWEEN 16 AND 128),
        request_hash TEXT NOT NULL, owner_token TEXT NOT NULL,
        state TEXT NOT NULL CHECK(state IN ('processing','completed')),
        response_status INTEGER,response_body TEXT,
        created_at TEXT NOT NULL DEFAULT(datetime('now')),completed_at TEXT,
        PRIMARY KEY(actor_user_id,idempotency_key),
        CHECK ((state='processing' AND response_status IS NULL AND response_body IS NULL) OR
          (state='completed' AND response_status BETWEEN 100 AND 599 AND response_body IS NOT NULL))
      );
      CREATE INDEX idx_editorial_mutations_created ON editorial_mutations(created_at);
      INSERT INTO editorial_mutations VALUES
        (1,'synthetic-receipt-01','hash','owner','completed',201,'{}','2026-01-01','2026-01-01'),
        (1,'synthetic-receipt-02','hash','owner','processing',NULL,NULL,'2026-01-01',NULL);
    `);
    const before = adapter.database
      .prepare("SELECT * FROM editorial_mutations ORDER BY idempotency_key")
      .all();
    const script = fs.readFileSync(
      new URL(
        "../worker/migration-auth-session-hardening.sql",
        import.meta.url,
      ),
      "utf8",
    );
    adapter.database.exec(script);
    assert.deepEqual(
      adapter.database
        .prepare("SELECT * FROM editorial_mutations ORDER BY idempotency_key")
        .all(),
      before,
    );
    assert.equal(
      adapter.database
        .prepare("SELECT session_epoch FROM users WHERE id=1")
        .get().session_epoch,
      0,
    );
    assert.deepEqual(
      adapter.database.prepare("PRAGMA foreign_key_check").all(),
      [],
    );
    assert.throws(() => adapter.database.exec(script), /duplicate column/);
    assert.deepEqual(
      adapter.database
        .prepare("SELECT * FROM editorial_mutations ORDER BY idempotency_key")
        .all(),
      before,
    );
    assert.throws(
      () =>
        adapter.database.exec("UPDATE users SET session_epoch=-1 WHERE id=1"),
      /CHECK constraint/,
    );
  } finally {
    adapter.close();
  }
});
