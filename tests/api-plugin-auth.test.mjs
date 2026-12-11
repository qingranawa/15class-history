import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import fs from 'node:fs';
import { IsolatedD1 } from './helpers/d1-adapter.mjs';

globalThis.crypto ??= webcrypto;

const JWT_SECRET = 'synthetic-plugin-auth-secret';
const implementations = [
  { name: 'Worker', load: () => import('../worker/src/index.js'), kind: 'worker' },
  { name: 'Pages Functions', load: () => import('../functions/api/[[path]].js'), kind: 'pages' },
];

function database() {
  const db = new IsolatedD1();
  db.database.exec(fs.readFileSync(new URL('../worker/schema.sql', import.meta.url), 'utf8'));
  const migration = fs.readFileSync(new URL('../worker/migration-plugin-credentials.sql', import.meta.url), 'utf8');
  db.database.exec(migration);
  db.database.exec(migration);
  db.database.prepare(`INSERT INTO users (id, username, password_hash, role, access_level, roster_exam_no)
    VALUES (?, ?, 'synthetic-only', ?, ?, ?)`)
    .run(1, 'synthetic-writer', 'DraftWriter', 3, '0424251559');
  db.database.prepare(`INSERT INTO users (id, username, password_hash, role, access_level)
    VALUES (?, ?, 'synthetic-only', ?, ?)`)
    .run(2, 'synthetic-reviewer', 'Reviewer', 3);
  db.database.prepare(`INSERT INTO users (id, username, password_hash, role, access_level)
    VALUES (?, ?, 'synthetic-only', ?, ?)`)
    .run(3, 'synthetic-chair', 'Chairperson', 3);
  return db;
}

function tokenFor(id) {
  return `hpc_${id.toString(16).padStart(2, '0').repeat(32)}`;
}

function seedCredential(db, id, userId, scopes, expiresAt = Math.floor(Date.now() / 1000) + 3600) {
  const token = tokenFor(id);
  const tokenHash = createHash('sha256').update(token).digest('hex');
  db.database.prepare(`INSERT INTO plugin_credentials
    (id, token_hash, user_id, scopes, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(`synthetic-${id}`, tokenHash, userId, JSON.stringify(scopes), expiresAt, Math.floor(Date.now() / 1000));
  return token;
}

function request(path, method, token, body) {
  return new Request(`https://test.invalid/api${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function call(implementation, app, env, path, method, token, body) {
  const req = request(path, method, token, body);
  if (implementation.kind === 'worker') return app.fetch(req, env, {});
  const segments = path.split('/').filter(Boolean);
  return app.onRequest({ request: req, env, params: { path: segments } });
}

for (const implementation of implementations) {
  test(`${implementation.name} authenticates scoped MCP identity and rejects invalid credentials`, async () => {
    const { default: worker, ...pages } = await implementation.load();
    const app = implementation.kind === 'worker' ? worker : pages;
    const db = database();
    const env = { DB: db, JWT_SECRET };
    const valid = seedCredential(db, 1, 1, ['identity:read', 'records:read']);
    const wrongScope = seedCredential(db, 2, 1, ['records:read']);
    const expired = seedCredential(db, 3, 1, ['identity:read'], Math.floor(Date.now() / 1000) - 1);

    const profile = await call(implementation, app, env, '/auth/me', 'GET', valid);
    assert.equal(profile.status, 200);
    assert.deepEqual(await profile.json(), {
      id: 1, username: 'synthetic-writer', role: 'DraftWriter', accessLevel: 3, rosterVerified: true,
    });
    assert.equal((await call(implementation, app, env, '/auth/me', 'GET', wrongScope)).status, 403);
    assert.equal((await call(implementation, app, env, '/auth/me', 'GET', expired)).status, 401);

    db.database.prepare('UPDATE users SET is_active=0 WHERE id=1').run();
    assert.equal((await call(implementation, app, env, '/auth/me', 'GET', valid)).status, 401);
    db.close();
  });

  test(`${implementation.name} safely recovers an expired credential and revokes only the current JWT`, async () => {
    const { default: worker, ...pages } = await implementation.load();
    const app = implementation.kind === 'worker' ? worker : pages;
    const { signJWT } = await import('../worker/src/utils.js');
    const db = database();
    const env = { DB: db, JWT_SECRET };
    const expiredPlugin = seedCredential(db, 7, 1, ['identity:read'], Math.floor(Date.now() / 1000) - 1);
    const currentJwt = await signJWT({ userId: 1, session: 'synthetic-current' }, JWT_SECRET);
    const otherJwt = await signJWT({ userId: 1, session: 'synthetic-other' }, JWT_SECRET);

    assert.equal((await call(implementation, app, env, '/auth/me', 'GET', expiredPlugin)).status, 401);
    const issue = await call(implementation, app, env, '/plugin-credentials', 'POST', currentJwt, {
      request_id: 'e39267a4-4c49-4fef-a394-ab213ea54001',
      scopes: ['identity:read', 'records:read'], expires_in_seconds: 3600,
    });
    assert.equal(issue.status, 201);
    assert.equal(issue.headers.get('Cache-Control'), 'no-store');
    const issued = await issue.json();
    assert.match(issued.token, /^hpc_[0-9a-f]{64}$/);
    const stored = db.database.prepare('SELECT token_hash FROM plugin_credentials WHERE id=?').get(issued.id);
    assert.notEqual(stored.token_hash, issued.token);
    assert.equal((await call(implementation, app, env, '/auth/me', 'GET', issued.token)).status, 200);
    assert.equal((await call(implementation, app, env, '/plugin-credentials', 'POST', issued.token, {
      scopes: ['identity:read'], expires_in_seconds: 3600,
    })).status, 403);

    assert.equal((await call(implementation, app, env, '/auth/revoke-session', 'POST', currentJwt)).status, 200);
    assert.equal((await call(implementation, app, env, '/auth/me', 'GET', currentJwt)).status, 401);
    assert.equal((await call(implementation, app, env, '/auth/me', 'GET', otherJwt)).status, 200);
    assert.equal((await call(implementation, app, env, '/auth/me', 'GET', issued.token)).status, 200);
    db.close();
  });

  test(`${implementation.name} supports scoped record create, review, publish, and update with versions intact`, async () => {
    const { default: worker, ...pages } = await implementation.load();
    const app = implementation.kind === 'worker' ? worker : pages;
    const db = database();
    const env = { DB: db, JWT_SECRET };
    const writer = seedCredential(db, 4, 1, ['records:read', 'records:create', 'records:update', 'records:submit']);
    const reviewer = seedCredential(db, 5, 2, ['records:review']);
    const chair = seedCredential(db, 6, 3, ['records:update']);

    const created = await call(implementation, app, env, '/records', 'POST', writer, {
      title: 'SYNTHETIC-MCP-RECORD', grade: '八上', date: '2026-04-02',
      type: 'zhengshi', content: 'SYNTHETIC-ORIGINAL-CONTENT', status: 'draft',
    });
    assert.equal(created.status, 201);
    const { id } = await created.json();
    const listed = await call(implementation, app, env, '/records', 'GET', writer);
    assert.equal(listed.status, 200);
    assert.ok((await listed.json()).some(record => record.id === id), 'scoped read returns the writer’s own draft');
    const assertVersionState = expected => {
      const record = db.database.prepare('SELECT content, status FROM records WHERE id=?').get(id);
      const original = db.database.prepare(`SELECT id, body, status, is_original FROM record_versions
        WHERE record_id=? AND is_original=1`).get(id);
      const pointer = db.database.prepare(`SELECT d.version_id, v.is_original FROM record_default_versions d
        JOIN record_versions v ON v.id=d.version_id WHERE d.record_id=?`).get(id);
      assert.equal(record.content, expected.content);
      assert.equal(record.status, expected.status);
      assert.ok(original, 'creation keeps an original reading version');
      assert.equal(original.body, expected.content);
      assert.equal(original.is_original, 1);
      assert.ok(pointer, 'creation sets a default reading-version pointer');
      assert.equal(pointer.version_id, original.id);
      assert.equal(pointer.is_original, 1);
    };
    assertVersionState({ content: 'SYNTHETIC-ORIGINAL-CONTENT', status: 'draft' });

    assert.equal((await call(implementation, app, env, `/records/${id}`, 'PUT', writer, {
      content: 'SYNTHETIC-EDITED-BEFORE-REVIEW',
    })).status, 200);
    assertVersionState({ content: 'SYNTHETIC-EDITED-BEFORE-REVIEW', status: 'draft' });

    assert.equal((await call(implementation, app, env, `/records/${id}/submit-review`, 'POST', writer)).status, 200);
    assertVersionState({ content: 'SYNTHETIC-EDITED-BEFORE-REVIEW', status: 'pending_review' });
    const review = await call(implementation, app, env, `/records/${id}/review`, 'POST', reviewer, { action: 'approve' });
    assert.equal(review.status, 200);
    assertVersionState({ content: 'SYNTHETIC-EDITED-BEFORE-REVIEW', status: 'approved' });
    assert.equal(db.database.prepare('SELECT status FROM record_versions WHERE record_id=? AND is_original=1').get(id).status, 'published');

    assert.equal((await call(implementation, app, env, `/records/${id}`, 'PUT', chair, {
      content: 'SYNTHETIC-EDITED-AFTER-PUBLISH',
    })).status, 200);
    assertVersionState({ content: 'SYNTHETIC-EDITED-AFTER-PUBLISH', status: 'approved' });
    db.close();
  });
}
