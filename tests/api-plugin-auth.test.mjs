import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID, webcrypto } from "node:crypto";
import fs from "node:fs";
import { IsolatedD1 } from "./helpers/d1-adapter.mjs";

globalThis.crypto ??= webcrypto;

const JWT_SECRET = "synthetic-plugin-auth-secret";
const implementations = [
  {
    name: "Worker",
    load: () => import("../worker/src/index.js"),
    kind: "worker",
  },
  {
    name: "Pages Functions",
    load: () => import("../functions/api/[[path]].js"),
    kind: "pages",
  },
];

function database() {
  const db = new IsolatedD1();
  db.database.exec(
    fs.readFileSync(new URL("../worker/schema.sql", import.meta.url), "utf8"),
  );
  const migration = fs.readFileSync(
    new URL("../worker/migration-plugin-credentials.sql", import.meta.url),
    "utf8",
  );
  db.database.exec(migration);
  db.database.exec(migration);
  const deviceMigration = fs.readFileSync(
    new URL("../worker/migration-mcp-device-links.sql", import.meta.url),
    "utf8",
  );
  db.database.exec(deviceMigration);
  db.database.exec(deviceMigration);
  db.database
    .prepare(
      `INSERT INTO users (id, username, password_hash, role, access_level, roster_exam_no)
    VALUES (?, ?, 'synthetic-only', ?, ?, ?)`,
    )
    .run(1, "synthetic-writer", "DraftWriter", 3, "0424251559");
  db.database
    .prepare(
      `INSERT INTO users (id, username, password_hash, role, access_level)
    VALUES (?, ?, 'synthetic-only', ?, ?)`,
    )
    .run(2, "synthetic-reviewer", "Reviewer", 3);
  db.database
    .prepare(
      `INSERT INTO users (id, username, password_hash, role, access_level)
    VALUES (?, ?, 'synthetic-only', ?, ?)`,
    )
    .run(3, "synthetic-chair", "Chairperson", 3);
  db.database.exec(
    `INSERT INTO class_roster(exam_no,legal_name,bound_at) VALUES('0424251559','Synthetic writer',datetime('now')),('0424251510','Synthetic reviewer',datetime('now')),('0424251511','Synthetic chair',datetime('now')); UPDATE users SET roster_exam_no='0424251510' WHERE id=2; UPDATE users SET roster_exam_no='0424251511' WHERE id=3;`,
  );
  return db;
}

function tokenFor(id) {
  return `hpc_${id.toString(16).padStart(2, "0").repeat(32)}`;
}

function seedCredential(
  db,
  id,
  userId,
  scopes,
  expiresAt = Math.floor(Date.now() / 1000) + 3600,
) {
  const token = tokenFor(id);
  const tokenHash = createHash("sha256").update(token).digest("hex");
  db.database
    .prepare(
      `INSERT INTO plugin_credentials
    (id, token_hash, user_id, scopes, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(
      `synthetic-${id}`,
      tokenHash,
      userId,
      JSON.stringify(scopes),
      expiresAt,
      Math.floor(Date.now() / 1000),
    );
  return token;
}

function request(path, method, token, body, extraHeaders = {}) {
  return new Request(`https://test.invalid/api${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...extraHeaders,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function call(
  implementation,
  app,
  env,
  path,
  method,
  token,
  body,
  extraHeaders,
) {
  const req = request(path, method, token, body, extraHeaders);
  if (implementation.kind === "worker") return app.fetch(req, env, {});
  const segments = path.split("/").filter(Boolean);
  return app.onRequest({ request: req, env, params: { path: segments } });
}

for (const implementation of implementations) {
  test(`${implementation.name} authenticates scoped MCP identity and rejects invalid credentials`, async () => {
    const { default: worker, ...pages } = await implementation.load();
    const app = implementation.kind === "worker" ? worker : pages;
    const db = database();
    const env = { DB: db, JWT_SECRET };
    const valid = seedCredential(db, 1, 1, ["identity:read", "records:read"]);
    const wrongScope = seedCredential(db, 2, 1, ["records:read"]);
    const expired = seedCredential(
      db,
      3,
      1,
      ["identity:read"],
      Math.floor(Date.now() / 1000) - 1,
    );
    const revoked = seedCredential(db, 9, 1, ["identity:read"]);
    db.database
      .prepare("UPDATE plugin_credentials SET revoked_at=? WHERE token_hash=?")
      .run(
        Math.floor(Date.now() / 1000),
        createHash("sha256").update(revoked).digest("hex"),
      );

    const profile = await call(
      implementation,
      app,
      env,
      "/auth/me",
      "GET",
      valid,
    );
    assert.equal(profile.status, 200);
    assert.deepEqual(await profile.json(), {
      id: 1,
      username: "synthetic-writer",
      role: "DraftWriter",
      accessLevel: 3,
      rosterVerified: true,
    });
    assert.equal(
      (await call(implementation, app, env, "/auth/me", "GET", wrongScope))
        .status,
      403,
    );
    assert.equal(
      (await call(implementation, app, env, "/auth/me", "GET", expired)).status,
      401,
    );
    assert.equal(
      (await call(implementation, app, env, "/auth/me", "GET", revoked)).status,
      401,
    );

    const characterReader = seedCredential(db, 10, 1, ["characters:read"]);
    const characters = await call(
      implementation,
      app,
      env,
      "/characters",
      "GET",
      characterReader,
    );
    assert.equal(characters.status, 200);
    const characterWriter = seedCredential(db, 11, 1, ["characters:create"]);
    const missingIdempotency = await call(
      implementation,
      app,
      env,
      "/characters",
      "POST",
      characterWriter,
      {
        name: "SYNTHETIC-PLUGIN-CHARACTER-MISSING-KEY",
      },
    );
    assert.equal(missingIdempotency.status, 428);
    const createdCharacter = await call(
      implementation,
      app,
      env,
      "/characters",
      "POST",
      characterWriter,
      {
        name: "SYNTHETIC-PLUGIN-CHARACTER",
        nicknames: [],
      },
      { "Idempotency-Key": "synthetic-plugin-character-001" },
    );
    assert.equal(createdCharacter.status, 201);
    const character = await createdCharacter.json();
    assert.equal(character.revision, 1);
    assert.equal(
      (
        await call(
          implementation,
          app,
          env,
          "/characters",
          "POST",
          characterReader,
          {
            name: "SYNTHETIC-DENIED-CHARACTER",
          },
          { "Idempotency-Key": "synthetic-plugin-character-denied-001" },
        )
      ).status,
      403,
    );

    db.database.prepare("UPDATE users SET is_active=0 WHERE id=1").run();
    assert.equal(
      (await call(implementation, app, env, "/auth/me", "GET", valid)).status,
      401,
    );
    db.close();
  });

  test(`${implementation.name} safely recovers an expired credential and revokes only the current JWT`, async () => {
    const { default: worker, ...pages } = await implementation.load();
    const app = implementation.kind === "worker" ? worker : pages;
    const { signJWT } = await import("../worker/src/utils.js");
    const db = database();
    const env = { DB: db, JWT_SECRET };
    const expiredPlugin = seedCredential(
      db,
      7,
      1,
      ["identity:read"],
      Math.floor(Date.now() / 1000) - 1,
    );
    const currentJwt = await signJWT(
      { userId: 1, session: "synthetic-current" },
      JWT_SECRET,
    );
    const otherJwt = await signJWT(
      { userId: 1, session: "synthetic-other" },
      JWT_SECRET,
    );

    assert.equal(
      (await call(implementation, app, env, "/auth/me", "GET", expiredPlugin))
        .status,
      401,
    );
    const issue = await call(
      implementation,
      app,
      env,
      "/plugin-credentials",
      "POST",
      currentJwt,
      {
        request_id: "e39267a4-4c49-4fef-a394-ab213ea54001",
        scopes: ["identity:read", "records:read"],
        expires_in_seconds: 3600,
      },
    );
    assert.equal(issue.status, 201);
    assert.equal(issue.headers.get("Cache-Control"), "no-store");
    const issued = await issue.json();
    assert.match(issued.token, /^hpc_[0-9a-f]{64}$/);
    const stored = db.database
      .prepare("SELECT token_hash FROM plugin_credentials WHERE id=?")
      .get(issued.id);
    assert.notEqual(stored.token_hash, issued.token);
    assert.equal(
      (await call(implementation, app, env, "/auth/me", "GET", issued.token))
        .status,
      200,
    );
    assert.equal(
      (
        await call(
          implementation,
          app,
          env,
          "/plugin-credentials",
          "POST",
          issued.token,
          {
            scopes: ["identity:read"],
            expires_in_seconds: 3600,
          },
        )
      ).status,
      403,
    );

    assert.equal(
      (
        await call(
          implementation,
          app,
          env,
          "/auth/revoke-session",
          "POST",
          currentJwt,
        )
      ).status,
      200,
    );
    assert.equal(
      (await call(implementation, app, env, "/auth/me", "GET", currentJwt))
        .status,
      401,
    );
    assert.equal(
      (await call(implementation, app, env, "/auth/me", "GET", otherJwt))
        .status,
      200,
    );
    assert.equal(
      (await call(implementation, app, env, "/auth/me", "GET", issued.token))
        .status,
      200,
    );
    db.close();
  });

  test(`${implementation.name} supports scoped record create, review, publish, and update with versions intact`, async () => {
    const { default: worker, ...pages } = await implementation.load();
    const app = implementation.kind === "worker" ? worker : pages;
    const db = database();
    const env = { DB: db, JWT_SECRET };
    const writer = seedCredential(db, 4, 1, [
      "records:read",
      "records:create",
      "records:update",
      "records:submit",
    ]);
    const reviewer = seedCredential(db, 5, 2, ["records:review"]);
    const chair = seedCredential(db, 6, 3, ["records:update"]);

    const { signJWT } = await import("../worker/src/utils.js");
    const siteChair = await signJWT({ userId: 3 }, JWT_SECRET);
    const siteReviewer = await signJWT({ userId: 2 }, JWT_SECRET);
    async function siteApprove(base, operation, changes, revision) {
      const requested = await call(
        implementation,
        app,
        env,
        base + "/governance",
        "POST",
        siteChair,
        {
          operation,
          changes,
          reason: "SYNTHETIC formal change",
          major_dispute: false,
        },
        { "If-Match": '"' + revision + '"', "Idempotency-Key": randomUUID() },
      );
      assert.equal(requested.status, 201, await requested.clone().text());
      const item = await requested.json();
      const reviewed = await call(
        implementation,
        app,
        env,
        base + "/governance/" + item.id + "/review",
        "PUT",
        siteReviewer,
        {
          action: "approve",
          decision_reference: "SYNTHETIC independent decision",
          review_confirmed: true,
          collective_confirmed: false,
        },
        {
          "If-Match": '"' + item.revision + '"',
          "Idempotency-Key": randomUUID(),
        },
      );
      assert.equal(reviewed.status, 200, await reviewed.clone().text());
      return { ...changes, governance_request_id: item.id };
    }
    const created = await call(
      implementation,
      app,
      env,
      "/records",
      "POST",
      writer,
      {
        title: "SYNTHETIC-MCP-RECORD",
        grade: "八上",
        date: "2026-04-02",
        type: "zhengshi",
        content: "SYNTHETIC-ORIGINAL-CONTENT",
        status: "draft",
      },
      {
        "Idempotency-Key": "synthetic-plugin-create-001",
        "If-Match": '"0"',
      },
    );
    assert.equal(created.status, 201);
    const { id } = await created.json();
    const listed = await call(
      implementation,
      app,
      env,
      "/records",
      "GET",
      writer,
    );
    assert.equal(listed.status, 200);
    assert.ok(
      (await listed.json()).some((record) => record.id === id),
      "scoped read returns the writer’s own draft",
    );
    const assertVersionState = (expected) => {
      const record = db.database
        .prepare("SELECT content, status FROM records WHERE id=?")
        .get(id);
      const original = db.database
        .prepare(
          `SELECT id, body, status, is_original FROM record_versions
        WHERE record_id=? AND is_original=1`,
        )
        .get(id);
      const pointer = db.database
        .prepare(
          `SELECT d.version_id, v.is_original FROM record_default_versions d
        JOIN record_versions v ON v.id=d.version_id WHERE d.record_id=?`,
        )
        .get(id);
      assert.equal(record.content, expected.content);
      assert.equal(record.status, expected.status);
      assert.ok(original, "creation keeps an original reading version");
      assert.equal(original.body, expected.content);
      assert.equal(original.is_original, 1);
      assert.ok(pointer, "creation sets a default reading-version pointer");
      assert.equal(pointer.version_id, original.id);
      assert.equal(pointer.is_original, 1);
    };
    assertVersionState({
      content: "SYNTHETIC-ORIGINAL-CONTENT",
      status: "draft",
    });

    const createdRecord = await call(
      implementation,
      app,
      env,
      "/records",
      "POST",
      writer,
      {
        title: "SYNTHETIC-MISSING-IDEMPOTENCY",
        grade: "八上",
        date: "2026-04-02",
        type: "zhengshi",
        content: "SYNTHETIC-MISSING-IDEMPOTENCY-CONTENT",
        status: "draft",
      },
    );
    assert.equal(
      createdRecord.status,
      428,
      "scoped plugin writes require an idempotency key",
    );

    assert.equal(
      (
        await call(
          implementation,
          app,
          env,
          `/records/${id}`,
          "PUT",
          writer,
          {
            content: "SYNTHETIC-EDITED-BEFORE-REVIEW",
          },
          { "If-Match": '"0"', "Idempotency-Key": "synthetic-plugin-edit-001" },
        )
      ).status,
      200,
    );
    assertVersionState({
      content: "SYNTHETIC-EDITED-BEFORE-REVIEW",
      status: "draft",
    });

    assert.equal(
      (
        await call(
          implementation,
          app,
          env,
          `/records/${id}/submit-review`,
          "POST",
          writer,
          undefined,
          {
            "If-Match": '"1"',
            "Idempotency-Key": "synthetic-plugin-submit-001",
          },
        )
      ).status,
      200,
    );
    assertVersionState({
      content: "SYNTHETIC-EDITED-BEFORE-REVIEW",
      status: "pending_review",
    });
    const review = await call(
      implementation,
      app,
      env,
      `/records/${id}/review`,
      "POST",
      reviewer,
      { action: "approve" },
      { "If-Match": '"2"', "Idempotency-Key": "synthetic-plugin-review-001" },
    );
    assert.equal(review.status, 200);
    assertVersionState({
      content: "SYNTHETIC-EDITED-BEFORE-REVIEW",
      status: "approved",
    });
    assert.equal(
      db.database
        .prepare(
          "SELECT status FROM record_versions WHERE record_id=? AND is_original=1",
        )
        .get(id).status,
      "published",
    );

    const versionWriter = seedCredential(db, 12, 3, ["records:update"]);
    const versionCreator = seedCredential(db, 14, 3, ["records:create"]);
    const versionReaderOnly = seedCredential(db, 13, 1, ["records:read"]);
    const deniedPublishedVersion = await call(
      implementation,
      app,
      env,
      `/records/${id}/versions`,
      "POST",
      writer,
      {
        name: "SYNTHETIC-DENIED-READING",
        body: "SYNTHETIC-DENIED-CONTENT",
        status: "published",
      },
      { "Idempotency-Key": "synthetic-plugin-version-denied-create-001" },
    );
    assert.equal(
      deniedPublishedVersion.status,
      403,
      "writers cannot change published records",
    );
    const versionCreated = await call(
      implementation,
      app,
      env,
      `/records/${id}/versions`,
      "POST",
      versionCreator,
      {
        name: "SYNTHETIC-ALTERNATE-READING",
        body: "SYNTHETIC-ALTERNATE-CONTENT",
        status: "draft",
      },
      { "Idempotency-Key": "synthetic-plugin-version-create-001" },
    );
    assert.equal(versionCreated.status, 201);
    const versionId = (await versionCreated.json()).id;
    const updatedVersion = await call(
      implementation,
      app,
      env,
      `/record-versions/${versionId}`,
      "PUT",
      versionWriter,
      {
        body: "SYNTHETIC-ALTERNATE-UPDATED",
      },
      {
        "If-Match": '"1"',
        "Idempotency-Key": "synthetic-plugin-version-update-001",
      },
    );
    assert.equal(
      updatedVersion.status,
      200,
      "records:update scope authorizes reading-version updates",
    );
    const deniedImmediatePublish = await call(
      implementation,
      app,
      env,
      `/record-versions/${versionId}`,
      "PUT",
      versionWriter,
      { status: "published" },
      { "If-Match": '"2"', "Idempotency-Key": randomUUID() },
    );
    assert.equal(
      deniedImmediatePublish.status,
      403,
      "plugin scope does not approve formal publication",
    );
    const versionApproval = await siteApprove(
      `/record-versions/${versionId}`,
      "publish",
      { status: "published" },
      2,
    );
    const versionPublished = await call(
      implementation,
      app,
      env,
      `/record-versions/${versionId}`,
      "PUT",
      siteChair,
      versionApproval,
      { "If-Match": '"2"', "Idempotency-Key": randomUUID() },
    );
    assert.equal(
      versionPublished.status,
      200,
      await versionPublished.clone().text(),
    );
    const defaultedVersion = await call(
      implementation,
      app,
      env,
      `/records/${id}/default-version`,
      "PUT",
      versionWriter,
      {
        versionId,
        versionRevision: 3,
      },
      {
        "If-Match": '"1"',
        "Idempotency-Key": "synthetic-plugin-version-default-001",
      },
    );
    assert.equal(
      defaultedVersion.status,
      200,
      "the same records:update scope authorizes default-version changes",
    );
    const deniedVersionUpdate = await call(
      implementation,
      app,
      env,
      `/record-versions/${versionId}`,
      "PUT",
      versionReaderOnly,
      {
        body: "SYNTHETIC-DENIED-UPDATE",
      },
      {
        "If-Match": '"2"',
        "Idempotency-Key": "synthetic-plugin-version-denied-update-001",
      },
    );
    assert.equal(deniedVersionUpdate.status, 403);
    assert.equal((await deniedVersionUpdate.json()).error, "插件凭证权限不足");
    const deniedDefaultChange = await call(
      implementation,
      app,
      env,
      `/records/${id}/default-version`,
      "PUT",
      versionReaderOnly,
      {
        versionId: 1,
        versionRevision: 1,
      },
      {
        "If-Match": '"2"',
        "Idempotency-Key": "synthetic-plugin-version-denied-default-001",
      },
    );
    assert.equal(deniedDefaultChange.status, 403);
    assert.equal((await deniedDefaultChange.json()).error, "插件凭证权限不足");
    const originalVersion = db.database
      .prepare(
        "SELECT id, revision FROM record_versions WHERE record_id=? AND is_original=1",
      )
      .get(id);
    const restoredDefault = await call(
      implementation,
      app,
      env,
      `/records/${id}/default-version`,
      "PUT",
      versionWriter,
      {
        versionId: originalVersion.id,
        versionRevision: originalVersion.revision,
      },
      {
        "If-Match": '"2"',
        "Idempotency-Key": "synthetic-plugin-version-default-restore-001",
      },
    );
    assert.equal(restoredDefault.status, 200);

    assert.equal(
      (
        await call(
          implementation,
          app,
          env,
          `/records/${id}`,
          "PUT",
          chair,
          {
            content: "SYNTHETIC-EDITED-AFTER-PUBLISH",
          },
          {
            "If-Match": '"3"',
            "Idempotency-Key": "synthetic-plugin-published-edit-001",
          },
        )
      ).status,
      403,
      "private plugin token may not independently modify a published original",
    );
    assertVersionState({
      content: "SYNTHETIC-EDITED-BEFORE-REVIEW",
      status: "approved",
    });
    const publishedChanges = { content: "SYNTHETIC-EDITED-AFTER-PUBLISH" };
    const publishedApproval = await siteApprove(
      `/records/${id}`,
      "revise",
      publishedChanges,
      3,
    );
    const approvedPublishedEdit = await call(
      implementation,
      app,
      env,
      `/records/${id}`,
      "PUT",
      siteChair,
      publishedApproval,
      { "If-Match": '"3"', "Idempotency-Key": randomUUID() },
    );
    assert.equal(
      approvedPublishedEdit.status,
      200,
      await approvedPublishedEdit.clone().text(),
    );
    assertVersionState({
      content: "SYNTHETIC-EDITED-AFTER-PUBLISH",
      status: "approved",
    });

    const legacyEditorialRead = seedCredential(db, 8, 1, ["records:read"]);
    const editorialRead = await call(
      implementation,
      app,
      env,
      "/topics",
      "GET",
      legacyEditorialRead,
    );
    assert.equal(
      editorialRead.status,
      200,
      "legacy records:read scope continues to authorize editorial reads",
    );
    db.close();
  });
}

for (const implementation of implementations) {
  test(`${implementation.name} independently binds one website account per private MCP device challenge`, async () => {
    const { default: worker, ...pages } = await implementation.load();
    const app = implementation.kind === "worker" ? worker : pages;
    const { signJWT } = await import("../worker/src/utils.js");
    const db = database();
    const client = "synthetic-mcp-link-client-secret-at-least-32-bytes";
    const env = { DB: db, JWT_SECRET, MCP_LINK_CLIENT_SECRET: client };
    const jwt = await signJWT({ userId: 3 }, JWT_SECRET);
    const other = await signJWT({ userId: 2 }, JWT_SECRET);
    const initBody = {
      scopes: ["identity:read", "roster:read", "users:read"],
      expires_in_seconds: 3600,
    };
    const requestCall = (path, method, token, body, headers) =>
      call(implementation, app, env, path, method, token, body, headers);
    assert.equal(
      (await requestCall("/mcp/device/init", "POST", "bad", initBody)).status,
      401,
    );
    assert.equal(
      (
        await requestCall("/mcp/device/init", "POST", client, {
          ...initBody,
          scopes: ["roster:write"],
        })
      ).status,
      400,
    );
    const init = await requestCall(
      "/mcp/device/init",
      "POST",
      client,
      initBody,
    );
    assert.equal(init.status, 201);
    const device = await init.json();
    const payload = {
      user_code: device.user_code,
      device_secret: device.device_secret,
    };
    assert.equal(
      (
        await requestCall("/mcp/device/poll", "POST", client, {
          ...payload,
          device_secret: "0".repeat(64),
        })
      ).status,
      401,
    );
    assert.equal(
      (
        await requestCall("/mcp/device/poll", "POST", client, {
          ...payload,
          user_code: [device.user_code],
        })
      ).status,
      401,
    );
    assert.equal(
      (
        await requestCall("/mcp/device/poll", "POST", client, {
          ...payload,
          device_secret: [device.device_secret],
        })
      ).status,
      401,
    );
    assert.equal(
      (await requestCall("/mcp/device/poll", "POST", client, payload)).status,
      202,
    );
    const privateURL = "/mcp/device/" + device.user_code;
    const preview = await requestCall(privateURL, "GET", jwt);
    assert.deepEqual((await preview.json()).scopes, initBody.scopes);
    assert.equal(
      (
        await requestCall(privateURL, "POST", jwt, {
          approve: true,
          user_id: 2,
        })
      ).status,
      400,
    );
    assert.equal(
      (await requestCall(privateURL, "POST", jwt, { approve: true })).status,
      200,
    );
    assert.equal(
      (await requestCall(privateURL, "POST", other, { approve: true })).status,
      410,
    );
    const polls = await Promise.all([
      requestCall("/mcp/device/poll", "POST", client, payload),
      requestCall("/mcp/device/poll", "POST", client, payload),
    ]);
    assert.deepEqual(polls.map((x) => x.status).sort(), [200, 410]);
    const issued = await polls.find((x) => x.status === 200).json();
    assert.equal(issued.user_id, 3);
    assert.equal(
      await db.database
        .prepare("SELECT COUNT(*) AS n FROM plugin_credentials")
        .get().n,
      1,
    );
    assert.equal(
      (await requestCall("/auth/me", "GET", issued.token)).status,
      200,
    );
    assert.equal(
      (await requestCall("/roster/summary", "GET", issued.token)).status,
      200,
    );
    // With the concurrent editorial tombstone migration applied, a website
    // supervisor may not mutate archived biography identity through the roster.
    db.database
      .prepare(
        "UPDATE class_roster SET legal_name='Synthetic archived person',bound_at=datetime('now') WHERE exam_no='0424251559'",
      )
      .run();
    db.database
      .prepare(
        "INSERT INTO biographies (owner_user_id,title,body,status,deleted_at) VALUES (1,'Synthetic archived biography','fixture','withdrawn',datetime('now'))",
      )
      .run();
    const privateRoster = await (
      await requestCall("/roster", "GET", jwt)
    ).json();
    assert.equal(privateRoster[0].biography_id, null);
    const blockedBinding = await requestCall(
      "/roster/0424251559/character",
      "POST",
      jwt,
      { characterId: null, biographyRevision: 1 },
      {
        "If-Match": '"1"',
        "Idempotency-Key": "synthetic-archived-biography-binding",
      },
    );
    assert.equal(blockedBinding.status, 409);
    assert.equal(
      db.database
        .prepare("SELECT revision FROM biographies WHERE owner_user_id=1")
        .get().revision,
      1,
    );

    assert.equal(
      (await requestCall("/roster", "GET", issued.token)).status,
      403,
    );
    assert.equal(
      (await requestCall("/roster", "POST", issued.token, { entries: [] }))
        .status,
      403,
    );
    assert.equal(
      (
        await requestCall("/auth/register", "POST", issued.token, {
          username: "synthetic-blocked",
          password: "synthetic-password",
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await requestCall("/auth/password", "PUT", issued.token, {
          currentPassword: "synthetic",
          newPassword: "synthetic-next",
        })
      ).status,
      403,
    );
    const expired = await (
      await requestCall("/mcp/device/init", "POST", client, initBody)
    ).json();
    db.database
      .prepare("UPDATE mcp_device_links SET expires_at=0 WHERE user_code=?")
      .run(expired.user_code);
    assert.equal(
      (
        await requestCall("/mcp/device/" + expired.user_code, "POST", jwt, {
          approve: true,
        })
      ).status,
      410,
    );
    assert.equal(
      (
        await requestCall("/mcp/device/poll", "POST", client, {
          user_code: expired.user_code,
          device_secret: expired.device_secret,
        })
      ).status,
      410,
    );
    assert.equal(
      (await requestCall("/roster/0424251559/revoke", "POST", issued.token, {}))
        .status,
      403,
    );
    assert.equal(
      (await requestCall(privateURL, "GET", issued.token)).status,
      403,
    );
    const users = await (
      await requestCall("/users", "GET", issued.token)
    ).json();
    assert.ok(users.every((row) => !("roster_exam_no" in row)));
    assert.equal(
      (await requestCall("/plugin-credentials/" + issued.id, "DELETE", other))
        .status,
      404,
    );
    assert.equal(
      (await requestCall("/plugin-credentials/" + issued.id, "DELETE", jwt))
        .status,
      200,
    );
    assert.equal(
      (await requestCall("/auth/me", "GET", issued.token)).status,
      401,
    );
    db.close();
  });
}
