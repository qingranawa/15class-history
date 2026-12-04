import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { webcrypto } from 'node:crypto';
import { IsolatedD1 } from './helpers/d1-adapter.mjs';

globalThis.crypto ??= webcrypto;

const JWT_SECRET = 'synthetic-isolated-test-secret';
const roots = [
  { name: 'Worker', load: () => import('../worker/src/index.js') },
  { name: 'Pages Functions', load: () => import('../functions/api/[[path]].js') },
];
let nextSyntheticMutation = 0;

function isEditorialWrite(method, apiPath) {
  const path = apiPath.split('?')[0];
  return (method === 'POST' && /^\/(?:committee-history|topics|timeline|commemorations)$/.test(path)) ||
    (method === 'POST' && /^\/(?:biographies\/me|records\/\d+\/(?:versions|relations))$/.test(path)) ||
    (method === 'PUT' && /^\/(?:committee-history|topics|biographies|commemorations)\/\d+$/.test(path)) ||
    (method === 'POST' && /^\/commemorations\/\d+$/.test(path)) ||
    (method === 'POST' && /^\/roster(?:\/\d+\/revoke)?$/.test(path)) ||
    ((method === 'PUT' || method === 'DELETE') && /^\/(?:record-versions|relations|timeline)\/\d+$/.test(path)) ||
    (method === 'PUT' && /^\/records\/\d+\/default-version$/.test(path)) ||
    ((method === 'PUT' || method === 'DELETE') && /^\/users\/\d+(?:\/(?:role|access-level))?$/.test(path));
}

function initializeDatabase() {
  const adapter = new IsolatedD1();
  adapter.database.exec(fs.readFileSync(new URL('../worker/schema.sql', import.meta.url), 'utf8'));
  const insertUser = adapter.database.prepare(`INSERT INTO users (id, username, password_hash, role, access_level, roster_exam_no)
    VALUES (?, ?, 'synthetic-only', ?, ?, ?)`);
  insertUser.run(1, 'synthetic-chair', 'Chairperson', 0, null);
  insertUser.run(2, 'synthetic-public', 'user', 0, null);
  insertUser.run(3, 'synthetic-lv2', 'user', 2, '0424251559');
  insertUser.run(4, 'synthetic-lv1', 'user', 1, '0424251558');
  insertUser.run(5, 'synthetic-supervisor', 'SupervisorGeneral', 0, null);
  insertUser.run(6, 'synthetic-lv2-supervisor', 'SupervisorGeneral', 2, null);

  const insertRecord = adapter.database.prepare(`INSERT INTO records
    (id, title, grade, content, honorific, notes, date, type, status, access_level, author_id)
    VALUES (?, ?, '八上', ?, '', '', '2026-04-02', 'zhengshi', 'approved', ?, 5)`);
  insertRecord.run(10, 'SYNTHETIC-PUBLIC-RECORD', 'SYNTHETIC-PUBLIC-BODY', 0);
  insertRecord.run(11, 'SYNTHETIC-RESTRICTED-RECORD', 'SYNTHETIC-RESTRICTED-BODY', 2);
  const insertVersion = adapter.database.prepare(`INSERT INTO record_versions
    (record_id, name, body, access_level, status, is_original) VALUES (?, ?, ?, ?, 'published', ?)`);
  insertVersion.run(10, '原文', 'SYNTHETIC-PUBLIC-BODY', 0, 1);
  insertVersion.run(10, 'SYNTHETIC-RESTRICTED-VERSION', 'SYNTHETIC-RESTRICTED-VERSION-BODY', 2, 0);
  insertVersion.run(11, '原文', 'SYNTHETIC-RESTRICTED-BODY', 2, 1);
  adapter.database.prepare(`INSERT INTO record_relations (source_record_id, target_record_id, relation_type, created_by)
    VALUES (10, 11, 'synthetic-related', 5), (11, 10, 'synthetic-related', 5)`).run();
  adapter.database.prepare(`INSERT INTO timeline_entries (source_type, source_id, summary, created_by)
    VALUES ('record', 10, 'SYNTHETIC-PUBLIC-SUMMARY', 5), ('record', 11, 'SYNTHETIC-RESTRICTED-SUMMARY', 5)`).run();
  adapter.database.prepare(`INSERT INTO topics (id, title, summary, access_level, status, created_by)
    VALUES (20, 'SYNTHETIC-PUBLIC-TOPIC', '', 0, 'published', 5), (21, 'SYNTHETIC-RESTRICTED-TOPIC', '', 2, 'published', 5)`).run();
  adapter.database.prepare(`INSERT INTO topic_records (topic_id, record_id, display_order)
    VALUES (20, 10, 0), (20, 11, 1), (21, 11, 0)`).run();
  adapter.database.prepare(`INSERT INTO commemorations
    (id, title, month, day, event_year, description, related_record_ids, related_topic_ids, access_level, enabled)
    VALUES (30, 'SYNTHETIC-PUBLIC-COMMEMORATION', 4, 2, 2026, '', '[10,11]', '[20,21]', 0, 1),
      (31, 'SYNTHETIC-RESTRICTED-COMMEMORATION', 4, 2, 2026, '', '[11]', '[21]', 2, 1)`).run();
  return adapter;
}

async function appCall(implementation, env, method, apiPath, userId, body, options = {}) {
  const headers = new Headers();
  if (userId !== null) headers.set('Authorization', `Bearer ${implementation.tokens[userId]}`);
  if (body !== undefined) headers.set('Content-Type', 'application/json');
  if (isEditorialWrite(method, apiPath)) {
    if (options.idempotencyKey !== null) {
      headers.set('Idempotency-Key', options.idempotencyKey || `synthetic-mutation-${++nextSyntheticMutation}`);
    }
    if (options.ifMatch !== undefined) headers.set('If-Match', `"${options.ifMatch}"`);
    else if (method === 'POST' && apiPath.split('?')[0] === '/timeline') headers.set('If-Match', '"0"');
    else if (method === 'POST' && apiPath.split('?')[0] === '/roster') {
      const state = await env.DB.prepare('SELECT revision FROM roster_state WHERE id=1').first();
      headers.set('If-Match', `"${state.revision}"`);
    } else if (method === 'POST' && /^\/roster\/\d+\/revoke$/.test(apiPath.split('?')[0])) {
      const examNo = apiPath.split('/')[2];
      const roster = await env.DB.prepare('SELECT revision FROM class_roster WHERE exam_no=?').bind(examNo).first();
      headers.set('If-Match', `"${roster.revision}"`);
    } else if (/^\/users\/\d+\/(?:role|access-level)$/.test(apiPath.split('?')[0])) {
      const id = Number(apiPath.split('/')[2]);
      const user = await env.DB.prepare('SELECT revision FROM users WHERE id=?').bind(id).first();
      headers.set('If-Match', `"${user.revision}"`);
    }
    else if (method === 'PUT' || method === 'DELETE') headers.set('If-Match', '"1"');
  }
  const request = new Request(`https://test.invalid/api${apiPath}`, {
    method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (implementation.kind === 'worker') return implementation.app.fetch(request, env, {});
  const path = apiPath.split('?')[0].replace(/^\//, '').split('/').filter(Boolean);
  return implementation.app.onRequest({ request, env, params: { path } });
}

for (const root of roots) {
  test(`${root.name} selects only an accessible explicit default reading version`, async () => {
    const module = await root.load();
    const adapter = initializeDatabase();
    const env = { DB: adapter, JWT_SECRET };
    const tokenModule = await import('../worker/src/utils.js');
    const tokens = {};
    for (const id of [1, 2, 3, 4, 5, 6]) tokens[id] = await tokenModule.signJWT({ userId: id }, JWT_SECRET);
    const implementation = {
      app: root.name === 'Worker' ? module.default : module,
      kind: root.name === 'Worker' ? 'worker' : 'pages',
      tokens,
    };
    const call = (method, path, userId, body, options) => appCall(implementation, env, method, path, userId, body, options);
    try {
      const alternate = adapter.database.prepare(`INSERT INTO record_versions
        (record_id, name, body, sort_order, access_level, status) VALUES (10, ?, ?, -1, 0, 'published')`)
        .run('SYNTHETIC-PUBLIC-ALTERNATE', 'SYNTHETIC-PUBLIC-ALTERNATE-BODY');
      const alternateId = Number(alternate.lastInsertRowid);
      const versionsBefore = await (await call('GET', '/records/10/versions', 2)).json();
      assert.deepEqual(versionsBefore.map(row => row.name).sort(), ['SYNTHETIC-PUBLIC-ALTERNATE', '原文']);
      assert.equal(versionsBefore.find(row => row.is_default).name, '原文', 'migration/default trigger selects the original initially');
      assert.equal(JSON.stringify(versionsBefore).includes('SYNTHETIC-RESTRICTED-VERSION'), false,
        'the version list never returns an inaccessible version');

      const setBody = { versionId: alternateId, versionRevision: 1 };
      const first = await call('PUT', '/records/10/default-version', 5, setBody,
        { idempotencyKey: 'synthetic-default-version-operation-001', ifMatch: 1 });
      assert.equal(first.status, 200);
      assert.deepEqual(await first.json(), { recordId: 10, versionId: alternateId, revision: 2 });
      const replay = await call('PUT', '/records/10/default-version', 5, setBody,
        { idempotencyKey: 'synthetic-default-version-operation-001', ifMatch: 1 });
      assert.equal(replay.status, 200);
      assert.equal(replay.headers.get('Idempotency-Replayed'), 'true');
      assert.equal(adapter.database.prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE action='set_default_record_version'").get().count, 1,
        'a same-key retry creates one audit row');

      const stale = await call('PUT', '/records/10/default-version', 5, { versionId: 1, versionRevision: 1 },
        { idempotencyKey: 'synthetic-default-version-stale-001', ifMatch: 1 });
      assert.equal(stale.status, 409, 'a competing default selection cannot reuse a stale mapping revision');
      assert.equal((await stale.json()).currentRevision, 2);
      assert.equal(adapter.database.prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE action='set_default_record_version'").get().count, 1);

      const restrictedVersion = adapter.database.prepare("SELECT id, revision FROM record_versions WHERE record_id=10 AND name='SYNTHETIC-RESTRICTED-VERSION'").get();
      const restrictedDefault = await call('PUT', '/records/10/default-version', 6,
        { versionId: restrictedVersion.id, versionRevision: restrictedVersion.revision },
        { idempotencyKey: 'synthetic-default-version-restricted-001', ifMatch: 2 });
      assert.equal(restrictedDefault.status, 200, 'an authorized higher-level manager can select the restricted version');

      const publicVersions = await (await call('GET', '/records/10/versions', 2)).json();
      assert.deepEqual(publicVersions.map(row => row.name).sort(), ['SYNTHETIC-PUBLIC-ALTERNATE', '原文']);
      assert.equal(publicVersions.some(row => row.is_default), false,
        'a hidden default is not identified to an account that cannot read it');
      const publicRecord = await (await call('GET', '/records/10', 2)).json();
      assert.equal(publicRecord.content, 'SYNTHETIC-PUBLIC-ALTERNATE-BODY',
        'a restricted default falls back to a readable version');
      assert.equal(JSON.stringify(publicRecord).includes('SYNTHETIC-RESTRICTED-VERSION'), false);

      const withdraw = await call('PUT', `/record-versions/${restrictedVersion.id}`, 6,
        { status: 'withdrawn' }, { idempotencyKey: 'synthetic-default-withdraw-001', ifMatch: 1 });
      assert.equal(withdraw.status, 200);
      const level2Record = await (await call('GET', '/records/10', 3)).json();
      assert.equal(level2Record.content, 'SYNTHETIC-PUBLIC-ALTERNATE-BODY',
        'a withdrawn default also falls back without exposing the withdrawn body');
      assert.equal(JSON.stringify(level2Record).includes('SYNTHETIC-RESTRICTED-VERSION'), false);

      const setVisibleDefault = await call('PUT', '/records/10/default-version', 5, setBody,
        { idempotencyKey: 'synthetic-default-visible-002', ifMatch: 3 });
      assert.equal(setVisibleDefault.status, 200);
      const deletingDefault = await call('DELETE', `/record-versions/${alternateId}`, 5, undefined,
        { idempotencyKey: 'synthetic-delete-default-001', ifMatch: 1 });
      assert.equal(deletingDefault.status, 200, 'deleting the selected version atomically restores original as default');
      const restoredDefault = adapter.database.prepare("SELECT d.version_id, d.revision, v.is_original FROM record_default_versions d JOIN record_versions v ON v.id=d.version_id WHERE d.record_id=10").get();
      assert.equal(restoredDefault.is_original, 1);
      assert.equal(restoredDefault.revision, 5);
      assert.equal(adapter.database.prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE action='delete_record_version'").get().count, 1);

      const denied = await call('PUT', '/records/10/default-version', 2, { versionId: 1, versionRevision: 1 },
        { idempotencyKey: 'synthetic-default-version-denied-001', ifMatch: 5 });
      assert.equal(denied.status, 403, 'a non-manager cannot set the default');
      assert.equal(adapter.database.prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE action='set_default_record_version'").get().count, 3,
        'authorization failures and stale writes do not create audit rows');
    } finally {
      adapter.close();
    }
  });
}

for (const root of roots) {
  test(`${root.name} batches readable versions for multi-row record lists`, async () => {
    const module = await root.load();
    const adapter = initializeDatabase();
    const env = { DB: adapter, JWT_SECRET };
    const tokenModule = await import('../worker/src/utils.js');
    const tokens = {};
    for (const id of [1, 2, 3, 4, 5, 6]) tokens[id] = await tokenModule.signJWT({ userId: id }, JWT_SECRET);
    const implementation = {
      app: root.name === 'Worker' ? module.default : module,
      kind: root.name === 'Worker' ? 'worker' : 'pages',
      tokens,
    };
    const call = (method, path, userId, body, options) => appCall(implementation, env, method, path, userId, body, options);
    const insertRecord = adapter.database.prepare(`INSERT INTO records
      (id, title, grade, content, honorific, notes, date, type, status, access_level, author_id)
      VALUES (?, ?, '八上', '', '', '', '2026-04-02', 'zhengshi', 'approved', 0, 5)`);
    const insertVersion = adapter.database.prepare(`INSERT INTO record_versions
      (record_id, name, body, access_level, status, is_original) VALUES (?, ?, ?, ?, ?, ?)`);
    const insertCommittee = adapter.database.prepare(`INSERT INTO committee_history
      (title, body, event_date, related_record_ids, access_level, status, author_id)
      VALUES (?, '', '2026-04-02', '[10,11]', 0, 'published', 5)`);
    const insertTopic = adapter.database.prepare(`INSERT INTO topics
      (id, title, summary, access_level, status, sort_mode, created_by)
      VALUES (?, ?, '', 0, 'published', 'chronology', 5)`);
    const insertTopicRecord = adapter.database.prepare(`INSERT INTO topic_records (topic_id, record_id, display_order) VALUES (?, ?, ?)`);
    try {
      for (let id = 100; id < 120; id++) {
        insertRecord.run(id, `SYNTHETIC-LIST-${id}`);
        insertVersion.run(id, '原文', `SYNTHETIC-ORIGINAL-${id}`, 0, 'published', 1);
        insertCommittee.run(`SYNTHETIC-COMMITTEE-${id}`);
        insertTopic.run(id, `SYNTHETIC-TOPIC-${id}`);
        insertTopicRecord.run(id, 10, 0);
        insertTopicRecord.run(id, 11, 1);
        if (id === 100 || id === 101 || id === 102) {
          const level = id === 101 ? 2 : 0;
          const status = id === 102 ? 'withdrawn' : 'published';
          const body = id === 101 ? 'SYNTHETIC-RESTRICTED-DEFAULT' : `SYNTHETIC-ALTERNATE-${id}`;
          const inserted = insertVersion.run(id, `alternate-${id}`, body, level, status, 0);
          adapter.database.prepare(`UPDATE record_default_versions SET version_id=? WHERE record_id=?`)
            .run(Number(inserted.lastInsertRowid), id);
        }
      }

      let prepareCalls = 0;
      const originalPrepare = adapter.prepare.bind(adapter);
      adapter.prepare = sql => { prepareCalls++; return originalPrepare(sql); };
      const response = await call('GET', '/records', 2);
      const rows = await response.json();
      assert.equal(response.status, 200);
      assert.equal(prepareCalls, 3, 'auth, list, and one batched version query replace per-row reads');
      assert.deepEqual(rows.filter(row => row.id >= 100).map(row => row.id).sort((a, b) => a - b),
        Array.from({ length: 20 }, (_, index) => index + 100));
      assert.equal(rows.find(row => row.id === 100).content, 'SYNTHETIC-ALTERNATE-100',
        'the selected default is retained in the list response');
      assert.equal(rows.find(row => row.id === 101).content, 'SYNTHETIC-ORIGINAL-101',
        'an inaccessible default falls back to a readable original');
      assert.equal(rows.find(row => row.id === 102).content, 'SYNTHETIC-ORIGINAL-102',
        'a withdrawn default falls back to a readable original');
      assert.equal(JSON.stringify(rows).includes('SYNTHETIC-RESTRICTED-DEFAULT'), false,
        'the batch path does not expose a restricted version body');

      prepareCalls = 0;
      const committeeResponse = await call('GET', '/committee-history', 2);
      const committeeRows = await committeeResponse.json();
      assert.equal(prepareCalls, 3, 'many committee-history relations use one visibility query, not one query per row');
      assert.equal(committeeRows.length, 20);
      assert.equal(committeeRows.every(row => row.related_record_ids.length === 1 && row.related_record_ids[0] === 10), true,
        'committee history keeps visible relations and filters restricted records');

      prepareCalls = 0;
      const topicsResponse = await call('GET', '/topics', 2);
      const topicRows = await topicsResponse.json();
      assert.equal(prepareCalls, 3, 'all topic memberships use one joined read, not one query per topic');
      const syntheticTopics = topicRows.filter(topic => topic.id >= 100 && topic.id < 120);
      assert.equal(syntheticTopics.length, 20);
      assert.equal(syntheticTopics.every(topic => topic.records.length === 1 && topic.records[0].id === 10), true,
        'topic ordering and public visibility remain correct while restricted memberships are omitted');
      assert.equal(JSON.stringify(topicRows).includes('SYNTHETIC-RESTRICTED-RECORD'), false);
    } finally {
      adapter.close();
    }
  });
}

for (const root of roots) {
  test(`${root.name} API filters every derived read by access level and gates restricted record writes`, async () => {
    const module = await root.load();
    const adapter = initializeDatabase();
    const env = { DB: adapter, JWT_SECRET, ROSTER_CREDENTIAL_SECRET: 'synthetic-only-roster-credential-secret-32-bytes-minimum' };
    const tokenModule = await import('../worker/src/utils.js');
    const tokens = {};
    for (const id of [1, 2, 3, 4, 5, 6]) tokens[id] = await tokenModule.signJWT({ userId: id }, JWT_SECRET);
    const implementation = {
      app: root.name === 'Worker' ? module.default : module,
      kind: root.name === 'Worker' ? 'worker' : 'pages',
      tokens,
    };
    const call = (method, path, userId, body, options) => appCall(implementation, env, method, path, userId, body, options);
    try {
      for (const userId of [1, 2]) {
        const listResponse = await call('GET', '/records', userId);
        assert.equal(listResponse.status, 200);
        assert.equal(listResponse.headers.get('Cache-Control'), 'private, no-store');
        const list = await listResponse.json();
        assert.deepEqual(list.map(row => row.id), [10], `Lv.0 user ${userId} sees only the public record`);
        assert.equal(JSON.stringify(list).includes('SYNTHETIC-RESTRICTED'), false);
        assert.equal((await call('GET', '/records/11', userId)).status, 404,
          'management role alone cannot open a restricted record');
        const versions = await (await call('GET', '/records/10/versions', userId)).json();
        assert.deepEqual(versions.map(version => version.name), ['原文']);
        assert.equal(JSON.stringify(versions).includes('SYNTHETIC-RESTRICTED'), false);
        assert.deepEqual(await (await call('GET', '/records/10/relations', userId)).json(), [],
          'a relation is hidden when its other endpoint is restricted');
        assert.equal((await call('GET', '/records/11/relations', userId)).status, 404);

        const timeline = await (await call('GET', '/timeline', userId)).json();
        assert.deepEqual(timeline.map(row => row.source_id), [10]);
        assert.equal(JSON.stringify(timeline).includes('SYNTHETIC-RESTRICTED'), false);

        const topics = await (await call('GET', '/topics', userId)).json();
        assert.deepEqual(topics.map(topic => topic.id), [20]);
        assert.deepEqual(topics[0].records.map(record => record.id), [10],
          'topic membership omits restricted records even if the stored association is stale');

        const commemorations = await (await call('GET', '/commemorations?date=2026-04-02', userId)).json();
        assert.deepEqual(commemorations.map(item => item.id), [1, 30], 'built-in committee anniversary and synthetic public anniversary are visible');
        const syntheticCommemoration = commemorations.find(item => item.id === 30);
        assert.deepEqual(syntheticCommemoration.related_record_ids, [10]);
        assert.deepEqual(syntheticCommemoration.related_topic_ids, [20]);
      }

      const managerStats = await (await call('GET', '/config', 1)).json();
      assert.equal(managerStats.records, 1, 'role-based statistics are still limited to the actor’s content level');
      const lv1 = await (await call('GET', '/records', 4)).json();
      assert.deepEqual(lv1.map(record => record.id), [10], 'Lv.1 cannot inherit access to Lv.2 records');
      const lv2 = await (await call('GET', '/records', 3)).json();
      assert.deepEqual(lv2.map(record => record.id).sort((left, right) => left - right), [10, 11]);
      assert.equal((await call('GET', '/records/11', 3)).status, 200);

      const restrictedRecord = { title: 'SYNTHETIC-GATED-CREATE', grade: '八上', content: 'test-only', accessLevel: 2 };
      assert.equal((await call('POST', '/records', 1, restrictedRecord)).status, 409,
        'nonzero record levels remain disabled with the binding absent');
      assert.equal((await call('PUT', '/records/10', 1, { accessLevel: 2 })).status, 409);
      assert.equal((await call('PUT', '/records/access-level', 1, { recordIds: [10], accessLevel: 2 })).status, 409);
      assert.equal((await call('POST', '/records/10/relations', 1,
        { targetRecordId: 11, relationType: 'synthetic-hidden-link' })).status, 404,
      'role alone cannot create a relation to an inaccessible record');
      assert.equal((await call('POST', '/topics', 1,
        { title: 'SYNTHETIC-INVALID-TOPIC', recordIds: [10, 11], status: 'published' })).status, 400,
      'topic writes reject inaccessible record references');
      env.ALLOW_RESTRICTED_RECORD_ACCESS = 'TRUE';
      assert.equal((await call('POST', '/records', 1, restrictedRecord)).status, 409,
        'the opt-in must be the exact lowercase string true');

      env.ALLOW_RESTRICTED_RECORD_ACCESS = 'true';
      assert.equal((await call('POST', '/records', 1, restrictedRecord)).status, 409,
        'the runtime write switch alone cannot bypass release artifact approval');
      env.PUBLIC_ARTIFACT_RELEASE_APPROVED = 'TRUE';
      assert.equal((await call('POST', '/records', 1, restrictedRecord)).status, 409,
        'release artifact approval also requires exact lowercase true');
      env.PUBLIC_ARTIFACT_RELEASE_APPROVED = 'true';
      const createdResponse = await call('POST', '/records', 1, restrictedRecord);
      assert.equal(createdResponse.status, 201);
      assert.ok((await createdResponse.json()).id > 0);
      const updatedResponse = await call('PUT', '/records/10', 1, { accessLevel: 2 });
      assert.equal(updatedResponse.status, 200);
      const bulkTargetResponse = await call('POST', '/records', 1, {
        title: 'SYNTHETIC-BULK-TARGET', grade: '八上', content: 'test-only', accessLevel: 0,
      });
      assert.equal(bulkTargetResponse.status, 201);
      const bulkTarget = await bulkTargetResponse.json();
      const bulkResponse = await call('PUT', '/records/access-level', 1, { recordIds: [bulkTarget.id], accessLevel: 2 });
      assert.equal(bulkResponse.status, 200);
      assert.equal((await call('GET', '/records/10', 1)).status, 404,
        'a high management role at Lv.0 cannot read after it raises a record level');
      assert.equal((await call('GET', '/records/10', 4)).status, 404);
      assert.equal((await call('GET', '/records/10', 3)).status, 200);
      assert.equal((await call('GET', '/records/10', 6)).status, 200,
        'management permission does not substitute for the required access level');
      assert.equal((await call('POST', '/records/10/versions', 6,
        { name: 'SYNTHETIC-TOO-PUBLIC', body: 'test-only', accessLevel: 1, status: 'published' })).status, 400,
      'a child reading version cannot be more public than its parent');
      assert.equal(adapter.database.prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE action='change_access_level'").get().count, 2,
        'single and bulk level changes create audit rows');
    } finally {
      adapter.close();
    }
  });

  test(`${root.name} protects roster activation and biography ownership using isolated D1`, async () => {
    const module = await root.load();
    const adapter = initializeDatabase();
    const env = { DB: adapter, JWT_SECRET, ROSTER_CREDENTIAL_SECRET: 'synthetic-only-roster-credential-secret-32-bytes-minimum' };
    const tokenModule = await import('../worker/src/utils.js');
    const tokens = {};
    for (const id of [1, 2, 3, 4, 5, 6]) tokens[id] = await tokenModule.signJWT({ userId: id }, JWT_SECRET);
    const implementation = {
      app: root.name === 'Worker' ? module.default : module,
      kind: root.name === 'Worker' ? 'worker' : 'pages',
      tokens,
    };
    const call = (method, path, userId, body, options) => appCall(implementation, env, method, path, userId, body, options);
    try {
      for (const examNo of ['0424251500', '0424251561']) {
        const outOfRange = await call('POST', '/roster', 5, {
          entries: [{ examNo, legalName: 'Synthetic Invalid Range' }],
        });
        assert.equal(outOfRange.status, 400, `${examNo} falls outside the candidate interval`);
      }
      const boundaryImport = await call('POST', '/roster', 5, {
        entries: [
          { examNo: '0424251501', legalName: 'Synthetic Lower Boundary' },
          { examNo: '0424251560', legalName: 'Synthetic Upper Boundary' },
        ],
      });
      assert.equal(boundaryImport.status, 200);
      const boundaryCredentials = (await boundaryImport.json()).issued;
      assert.equal(boundaryCredentials.length, 2, 'both candidate interval endpoints are accepted');
      for (const [index, entry] of boundaryCredentials.entries()) {
        const boundaryActivation = await call('POST', '/auth/activate', null, {
          examNo: entry.examNo, legalName: entry.examNo === '0424251501' ? 'Synthetic Lower Boundary' : 'Synthetic Upper Boundary',
          activationCredential: entry.activationCredential, username: `synthetic-boundary-${index}`, password: 'synthetic-boundary-password',
        });
        assert.equal(boundaryActivation.status, 201, `${entry.examNo} passes exact activation validation`);
      }

      const importResponse = await call('POST', '/roster', 5, {
        entries: [{ examNo: '0424251557', legalName: 'Synthetic Student' }],
      });
      assert.equal(importResponse.status, 200);
      const issuance = await importResponse.json();
      assert.equal(issuance.issued.length, 1);
      const activationCredential = issuance.issued[0].activationCredential;
      assert.equal(typeof activationCredential, 'string');
      const roster = await (await call('GET', '/roster', 5)).json();
      assert.equal(JSON.stringify(roster).includes(activationCredential), false, 'credential is returned once and never from roster reads');
      assert.equal(JSON.stringify(roster).includes('activation_token_hash'), false);

      const activation = {
        examNo: '0424251557', legalName: 'Synthetic Student', activationCredential,
        username: 'synthetic-activated', password: 'synthetic-test-password',
      };
      const activationAttempts = await Promise.all([
        call('POST', '/auth/activate', null, activation),
        call('POST', '/auth/activate', null, { ...activation, username: 'synthetic-racing-account' }),
      ]);
      assert.deepEqual(activationAttempts.map(response => response.status).sort(), [201, 400],
        'concurrent activation attempts atomically consume the one-time credential once');
      const activatedResponse = activationAttempts.find(response => response.status === 201);
      const failedRace = activationAttempts.find(response => response.status === 400);
      assert.equal((await activatedResponse.json()).user.accessLevel, 1);
      const genericActivationError = (await failedRace.json()).error;
      const boundUser = adapter.database.prepare("SELECT id, access_level, roster_exam_no FROM users WHERE roster_exam_no='0424251557'").get();
      assert.equal(boundUser.access_level, 1);
      assert.equal(boundUser.roster_exam_no, '0424251557');
      const activatedUserId = boundUser.id;

      const accessRevision = adapter.database.prepare('SELECT revision FROM users WHERE id=?').get(activatedUserId).revision;
      const accessMutation = { idempotencyKey: 'synthetic-access-level-op-001', ifMatch: accessRevision };
      const accessBefore = adapter.database.prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE action='change_access_level'").get().count;
      const accessUpdate = await call('PUT', `/users/${activatedUserId}/access-level`, 5, { accessLevel: 2 }, accessMutation);
      assert.equal(accessUpdate.status, 200);
      assert.equal((await accessUpdate.json()).revision, accessRevision + 1);
      const accessReplay = await call('PUT', `/users/${activatedUserId}/access-level`, 5, { accessLevel: 2 }, accessMutation);
      assert.equal(accessReplay.status, 200);
      assert.equal(accessReplay.headers.get('Idempotency-Replayed'), 'true');
      assert.equal(adapter.database.prepare('SELECT revision FROM users WHERE id=?').get(activatedUserId).revision, accessRevision + 1,
        'same access-level operation replays without incrementing revision twice');
      assert.equal(adapter.database.prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE action='change_access_level'").get().count,
        accessBefore + 1, 'same access-level operation creates exactly one audit row');
      assert.equal((await call('PUT', `/users/${activatedUserId}/access-level`, 2, { accessLevel: 3 }, {
        idempotencyKey: 'synthetic-access-denied-001', ifMatch: accessRevision + 1,
      })).status, 403, 'API rejects an unauthorized access-level change before the mutation journal');
      assert.equal(adapter.database.prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE action='change_access_level'").get().count,
        accessBefore + 1);

      const reuse = await call('POST', '/auth/activate', null, { ...activation, username: 'synthetic-replay' });
      const unknown = await call('POST', '/auth/activate', null, { ...activation, examNo: '0424251556', username: 'synthetic-unknown' });
      assert.equal(reuse.status, 400);
      assert.equal(unknown.status, 400);
      const reuseError = (await reuse.json()).error;
      const unknownError = (await unknown.json()).error;
      assert.equal(reuseError, unknownError,
        'invalid, unknown and already-consumed activation attempts share one error');
      assert.equal(genericActivationError, unknownError,
        'concurrent replay failure uses the same non-enumerating error');
      tokens[activatedUserId] = await tokenModule.signJWT({ userId: activatedUserId }, JWT_SECRET);

      const createBio = await call('POST', '/biographies/me', activatedUserId, {
        title: 'Synthetic Biography', body: 'synthetic-only biography body', relatedRecordIds: [10],
      });
      assert.equal(createBio.status, 201);
      const biographyId = (await createBio.json()).id;
      assert.equal((await call('POST', '/biographies/me', activatedUserId, { body: 'duplicate' })).status, 409,
        'one authenticated account can create at most one biography');
      assert.equal((await call('PUT', `/biographies/${biographyId}`, 4, { body: 'wrong-owner-write' })).status, 403);
      const ownEdit = await call('PUT', `/biographies/${biographyId}`, activatedUserId,
        { body: 'synthetic owner revision', status: 'hidden' });
      assert.equal(ownEdit.status, 200);
      assert.equal((await ownEdit.json()).status, 'published', 'owner edits publish directly and cannot hide their biography');
      assert.equal((await call('PUT', `/biographies/${biographyId}`, 5, {
        body: 'synthetic committee revision', status: 'hidden',
      }, { ifMatch: 2 })).status, 200);
      const revisions = await (await call('GET', `/biographies/${biographyId}/revisions`, 5)).json();
      assert.deepEqual(revisions.map(revision => revision.editor_kind).sort(), ['committee', 'owner', 'owner']);
      const ownerView = await (await call('GET', '/biographies/me', activatedUserId)).json();
      assert.equal(ownerView.status, 'hidden', 'committee can hide the biography after owner publication');
      assert.deepEqual(await (await call('GET', '/biographies', 4)).json(), [],
        'hidden biography does not appear in the published reader list');

      const rosterRevision = adapter.database.prepare("SELECT revision FROM class_roster WHERE exam_no='0424251557'").get().revision;
      const revokeMutation = { idempotencyKey: 'synthetic-roster-revoke-op-01', ifMatch: rosterRevision };
      const revokeBefore = adapter.database.prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE action='roster_revoke'").get().count;
      const revoke = await call('POST', '/roster/0424251557/revoke', 5, {}, revokeMutation);
      assert.equal(revoke.status, 200);
      const revokeReplay = await call('POST', '/roster/0424251557/revoke', 5, {}, revokeMutation);
      assert.equal(revokeReplay.status, 200);
      assert.equal(revokeReplay.headers.get('Idempotency-Replayed'), 'true');
      assert.equal(adapter.database.prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE action='roster_revoke'").get().count,
        revokeBefore + 1, 'same revoke operation writes only one audit row');
      const staleRevoke = await call('POST', '/roster/0424251557/revoke', 5, {}, {
        idempotencyKey: 'synthetic-roster-stale-op-001', ifMatch: rosterRevision,
      });
      assert.equal(staleRevoke.status, 409, 'a new operation cannot reuse the old roster revision');
      const revokedUser = adapter.database.prepare('SELECT access_level, roster_exam_no FROM users WHERE id=?').get(activatedUserId);
      assert.equal(revokedUser.access_level, 0);
      assert.equal(revokedUser.roster_exam_no, null);
      const revokedEntry = adapter.database.prepare("SELECT bound_at, revoked_at FROM class_roster WHERE exam_no='0424251557'").get();
      assert.equal(revokedEntry.bound_at, null);
      assert.ok(revokedEntry.revoked_at);

      const reissueResponse = await call('POST', '/roster', 5, {
        entries: [{ examNo: '0424251557', legalName: 'Synthetic Student' }],
      });
      assert.equal(reissueResponse.status, 200, 'an explicitly revoked unbound entry can be reissued by an administrator');
      const reissuedCredential = (await reissueResponse.json()).issued[0].activationCredential;
      assert.notEqual(reissuedCredential, activationCredential);
      const rebound = await call('POST', '/auth/activate', null, {
        ...activation, activationCredential: reissuedCredential, username: 'synthetic-rebound',
      });
      assert.equal(rebound.status, 201);
      assert.equal(adapter.database.prepare("SELECT COUNT(*) AS count FROM users WHERE roster_exam_no='0424251557'").get().count, 1);
    } finally {
      adapter.close();
    }
  });

  test(`${root.name} preserves inaccessible associations while editing visible content`, async () => {
    const module = await root.load();
    const adapter = initializeDatabase();
    const env = { DB: adapter, JWT_SECRET };
    const tokenModule = await import('../worker/src/utils.js');
    const tokens = {};
    for (const id of [5, 6]) tokens[id] = await tokenModule.signJWT({ userId: id }, JWT_SECRET);
    const implementation = { app: root.name === 'Worker' ? module.default : module,
      kind: root.name === 'Worker' ? 'worker' : 'pages', tokens };
    const call = (method, path, userId, body, options) => appCall(implementation, env, method, path, userId, body, options);
    try {
      const created = await call('POST', '/committee-history', 6, { title: '关联测试', relatedRecordIds: [10, 11] });
      const id = (await created.json()).id;
      const visible = await (await call('GET', `/committee-history/${id}`, 5)).json();
      assert.deepEqual(visible.related_record_ids, [10]);
      assert.equal((await call('PUT', `/committee-history/${id}`, 5, { body: 'edited', relatedRecordIds: [] })).status, 200);
      assert.deepEqual(JSON.parse(adapter.database.prepare('SELECT related_record_ids FROM committee_history WHERE id=?').get(id).related_record_ids), [11]);
      assert.equal((await call('PUT', `/committee-history/${id}`, 5, { relatedRecordIds: [11] }, { ifMatch: 2 })).status, 400);
      adapter.database.prepare("INSERT INTO biographies (id, owner_user_id, title, related_record_ids) VALUES (50, 3, '列传', '[10,11]')").run();
      const bioBefore = await (await call('GET', '/biographies', 5)).json();
      assert.deepEqual(bioBefore.find(row => row.id === 50).related_record_ids, [10]);
      assert.equal((await call('PUT', '/biographies/50', 5, { body: 'edited', relatedRecordIds: [] })).status, 200);
      assert.deepEqual(JSON.parse(adapter.database.prepare('SELECT related_record_ids FROM biographies WHERE id=50').get().related_record_ids), [11]);
      const revisions = await (await call('GET', '/biographies/50/revisions', 5)).json();
      assert.ok(revisions.length > 0);
      assert.ok(revisions.every(row => !JSON.parse(row.snapshot).relatedRecordIds.includes(11)));
      assert.equal((await call('PUT', '/topics/20', 5, { recordIds: [] })).status, 200);
      assert.deepEqual(adapter.database.prepare('SELECT record_id FROM topic_records WHERE topic_id=20').all().map(row => row.record_id), [11]);
      adapter.database.prepare("INSERT INTO topics (id,title,access_level,status,created_by) VALUES (22,'已撤回',0,'withdrawn',5)").run();
      adapter.database.prepare("UPDATE commemorations SET related_topic_ids='[20,21,22]' WHERE id=30").run();
      const commemoration = (await (await call('GET', '/commemorations?all=1', 5)).json()).find(row => row.id === 30);
      assert.deepEqual(commemoration.related_topic_ids, [20]);
      assert.equal((await call('PUT', '/commemorations/30', 5, { title: '纪念', month: 4, day: 2, relatedRecordIds: [], relatedTopicIds: [], enabled: true })).status, 200);
      const row = adapter.database.prepare('SELECT related_record_ids, related_topic_ids FROM commemorations WHERE id=30').get();
      assert.deepEqual(JSON.parse(row.related_record_ids), [11]);
      assert.deepEqual(JSON.parse(row.related_topic_ids), [21, 22]);
    } finally { adapter.close(); }
  });

  test(`${root.name} biography owner cannot read or associate inaccessible drafts`, async () => {
    const module = await root.load();
    const adapter = initializeDatabase();
    const env = { DB: adapter, JWT_SECRET };
    const tokenModule = await import('../worker/src/utils.js');
    const tokens = {};
    for (const id of [4, 5]) tokens[id] = await tokenModule.signJWT({ userId: id }, JWT_SECRET);
    const implementation = { app: root.name === 'Worker' ? module.default : module,
      kind: root.name === 'Worker' ? 'worker' : 'pages', tokens };
    const call = (method, path, userId, body, options) => appCall(implementation, env, method, path, userId, body, options);
    try {
      adapter.database.prepare("INSERT INTO records (id,title,grade,content,date,type,status,access_level,author_id) VALUES (12,'draft','八上','private','2026-04-02','zhengshi','draft',0,5)").run();
      assert.equal((await call('POST', '/biographies/me', 4, { body: 'text', relatedRecordIds: [12] })).status, 400);
      const created = await call('POST', '/biographies/me', 4, { body: 'text', relatedRecordIds: [10] });
      assert.equal(created.status, 201);
      const id = (await created.json()).id;
      adapter.database.prepare("UPDATE biographies SET related_record_ids='[10,12]' WHERE id=?").run(id);
      adapter.database.prepare("INSERT INTO biography_revisions (biography_id,editor_user_id,editor_kind,snapshot) VALUES (?,5,'committee',?)").run(id, JSON.stringify({relatedRecordIds:[10,12]}));
      assert.deepEqual((await (await call('GET', '/biographies/me', 4)).json()).related_record_ids, [10]);
      const revisions = await (await call('GET', `/biographies/${id}/revisions`, 4)).json();
      assert.ok(revisions.every(row => !JSON.parse(row.snapshot).relatedRecordIds.includes(12)));
      assert.equal((await call('PUT', `/biographies/${id}`, 4, { relatedRecordIds: [12] })).status, 400);
      assert.equal((await call('PUT', `/biographies/${id}`, 4, { relatedRecordIds: [] })).status, 200);
      assert.deepEqual(JSON.parse(adapter.database.prepare('SELECT related_record_ids FROM biographies WHERE id=?').get(id).related_record_ids), [12]);
    } finally { adapter.close(); }
  });

  test(`${root.name} scopes idempotent editorial writes and rejects stale revisions`, async () => {
    const module = await root.load();
    const adapter = initializeDatabase();
    const env = { DB: adapter, JWT_SECRET };
    const tokenModule = await import('../worker/src/utils.js');
    const tokens = {};
    for (const id of [1, 2, 3, 4, 5, 6]) tokens[id] = await tokenModule.signJWT({ userId: id }, JWT_SECRET);
    const implementation = {
      app: root.name === 'Worker' ? module.default : module,
      kind: root.name === 'Worker' ? 'worker' : 'pages',
      tokens,
    };
    const call = (method, path, userId, body, options) => appCall(implementation, env, method, path, userId, body, options);
    try {
      const createKey = 'synthetic-editor-create-key-001';
      const createBody = { title: 'SYNTHETIC-IDEMPOTENT-CREATE', body: 'synthetic body', accessLevel: 0 };
      const first = await call('POST', '/committee-history', 5, createBody, { idempotencyKey: createKey });
      const firstJson = await first.json();
      assert.equal(first.status, 201);
      const replay = await call('POST', '/committee-history', 5, createBody, { idempotencyKey: createKey });
      assert.equal(replay.status, 201);
      assert.equal(replay.headers.get('Idempotency-Replayed'), 'true');
      assert.deepEqual(await replay.json(), firstJson);
      assert.equal(adapter.database.prepare("SELECT COUNT(*) AS count FROM committee_history WHERE title='SYNTHETIC-IDEMPOTENT-CREATE'").get().count, 1);
      assert.equal(adapter.database.prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE action='create_committee_history'").get().count, 1,
        'same-key replay does not create a second audit record');

      assert.equal((await call('POST', '/committee-history', 5,
        { ...createBody, title: 'SYNTHETIC-DIFFERENT-BODY' }, { idempotencyKey: createKey })).status, 409,
      'one key cannot be reused for a different request body');
      assert.equal((await call('POST', '/topics', 5, { title: 'SYNTHETIC-CROSS-SCOPE' }, { idempotencyKey: createKey })).status, 409,
        'the path and operation are part of the idempotency scope');
      assert.equal((await call('POST', '/committee-history', 5, createBody, { idempotencyKey: null })).status, 428,
        'editorial writes require a caller-supplied idempotency key');

      const otherActor = await call('POST', '/committee-history', 6, createBody, { idempotencyKey: createKey });
      assert.equal(otherActor.status, 201, 'the same key is isolated by authenticated actor');
      assert.notEqual((await otherActor.json()).id, firstJson.id);

      const concurrentTarget = await call('POST', '/committee-history', 5,
        { title: 'SYNTHETIC-CONCURRENT-TARGET', body: 'before', accessLevel: 0 },
        { idempotencyKey: 'synthetic-concurrent-create-key' });
      const concurrentId = (await concurrentTarget.json()).id;
      const concurrentWrites = [
        { key: 'synthetic-concurrent-update-key-a', body: { title: 'SYNTHETIC-CONCURRENT-A' } },
        { key: 'synthetic-concurrent-update-key-b', body: { title: 'SYNTHETIC-CONCURRENT-B' } },
      ];
      const concurrentResponses = await Promise.all(concurrentWrites.map(write => call('PUT', `/committee-history/${concurrentId}`, 5,
        write.body, { idempotencyKey: write.key, ifMatch: 1 })));
      assert.deepEqual(concurrentResponses.map(response => response.status).sort(), [200, 409],
        'two different writes using one revision cannot both commit');
      const winnerIndex = concurrentResponses.findIndex(response => response.status === 200);
      const winnerResponseBody = await concurrentResponses[winnerIndex].json();
      const winner = concurrentWrites[winnerIndex];
      const updateAudits = adapter.database.prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE action='update_committee_history'").get().count;
      assert.equal(updateAudits, 1, 'a stale concurrent write does not add an audit record');
      const winnerReplay = await call('PUT', `/committee-history/${concurrentId}`, 5, winner.body,
        { idempotencyKey: winner.key, ifMatch: 1 });
      assert.equal(winnerReplay.status, 200, 'same-key retry is replayed before the now-stale revision check');
      assert.deepEqual(await winnerReplay.json(), winnerResponseBody);
      assert.equal(adapter.database.prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE action='update_committee_history'").get().count, 1,
        'same-key retry does not duplicate update audit rows');

      const levelTarget = await call('POST', '/committee-history', 5,
        { title: 'SYNTHETIC-LEVEL-RETRY', body: 'public', accessLevel: 0 }, { idempotencyKey: 'synthetic-level-create-key' });
      const levelId = (await levelTarget.json()).id;
      const levelChange = { accessLevel: 2, title: 'SYNTHETIC-LEVEL-CHANGED' };
      assert.equal((await call('PUT', `/committee-history/${levelId}`, 5, levelChange,
        { idempotencyKey: 'synthetic-level-change-key', ifMatch: 1 })).status, 200);
      assert.equal((await call('PUT', `/committee-history/${levelId}`, 5, levelChange,
        { idempotencyKey: 'synthetic-level-change-key', ifMatch: 1 })).status, 404,
      'a retry cannot return a cached result after the actor loses access to the target');
      assert.equal(adapter.database.prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE action='change_access_level' AND target_type='committee_history'").get().count, 1,
        'authorization-failing replay creates no second audit event');

      const timelineEntry = adapter.database.prepare("SELECT id, revision FROM timeline_entries WHERE source_type='record' AND source_id=10").get();
      const timelineDelete = { idempotencyKey: 'synthetic-timeline-remove-key-001', ifMatch: timelineEntry.revision };
      const timelineAuditBefore = adapter.database.prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE action='delete_timeline_entry'").get().count;
      const timelineRemove = await call('DELETE', `/timeline/${timelineEntry.id}`, 5, undefined, timelineDelete);
      assert.equal(timelineRemove.status, 200);
      const timelineRemoveBody = await timelineRemove.json();
      const timelineReplay = await call('DELETE', `/timeline/${timelineEntry.id}`, 5, undefined, timelineDelete);
      assert.equal(timelineReplay.status, 200, 'same-key timeline removal replays after soft removal');
      assert.equal(timelineReplay.headers.get('Idempotency-Replayed'), 'true');
      assert.deepEqual(await timelineReplay.json(), timelineRemoveBody);
      assert.equal(adapter.database.prepare('SELECT revision FROM timeline_entries WHERE id=?').get(timelineEntry.id).revision,
        timelineEntry.revision + 1, 'a replay does not increment the mapping revision twice');
      assert.equal(adapter.database.prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE action='delete_timeline_entry'").get().count,
        timelineAuditBefore + 1, 'a replay creates exactly one removal audit');
      assert.equal((await (await call('GET', '/timeline', 5)).json()).some(entry => entry.id === timelineEntry.id), false,
        'removed timeline mappings are excluded from reads');
      assert.ok(adapter.database.prepare('SELECT id FROM records WHERE id=10').get(), 'removing a mapping preserves its source history');

      const timelineRestore = await call('POST', '/timeline', 5, {
        sourceType: 'record', sourceId: 10, summary: 'SYNTHETIC-RESTORED-MAPPING',
      }, { idempotencyKey: 'synthetic-timeline-restore-key-001', ifMatch: 0 });
      assert.equal(timelineRestore.status, 201, 'an editor can re-add a removed mapping without recreating the source');
      assert.equal((await timelineRestore.json()).message, '年表条目已保存');
      assert.equal((await (await call('GET', '/timeline', 5)).json()).some(entry => entry.id === timelineEntry.id), true);
    } finally {
      adapter.close();
    }
  });
}

for (const root of roots) {
  test(`${root.name} biography ownership and timeline semester regressions`, async () => {
    const module = await root.load();
    const adapter = initializeDatabase();
    const env = { DB: adapter, JWT_SECRET };
    const tokenModule = await import('../worker/src/utils.js');
    const tokens = {};
    for (const id of [1, 2, 3, 4, 5, 6]) tokens[id] = await tokenModule.signJWT({ userId: id }, JWT_SECRET);
    const implementation = { app: root.name === 'Worker' ? module.default : module,
      kind: root.name === 'Worker' ? 'worker' : 'pages', tokens };
    const call = (method, path, userId, body, options) => appCall(implementation, env, method, path, userId, body, options);
    try {
      adapter.database.prepare("INSERT INTO characters (id, name) VALUES (70, 'Synthetic character')").run();
      assert.equal((await call('POST', '/biographies/me', 4, { body: 'synthetic', characterId: 70 })).status, 400);
      const created = await call('POST', '/biographies/me', 4, { title: 'Synthetic biography', body: 'synthetic body' });
      assert.equal(created.status, 201);
      const id = (await created.json()).id;
      assert.equal(adapter.database.prepare('SELECT character_id FROM biographies WHERE id=?').get(id).character_id, null);
      adapter.database.prepare('UPDATE biographies SET character_id=70 WHERE id=?').run(id);
      assert.equal((await call('PUT', `/biographies/${id}`, 5, { status: 'hidden' }, { ifMatch: 1 })).status, 200);
      const ownBody = { body: 'synthetic edit', status: 'published' };
      const ownOptions = { ifMatch: 2, idempotencyKey: 'synthetic-biography-owner-retry-001' };
      const owner = await call('PUT', `/biographies/${id}`, 4, ownBody, ownOptions);
      assert.equal(owner.status, 200);
      assert.equal((await owner.json()).status, 'hidden');
      const replay = await call('PUT', `/biographies/${id}`, 4, ownBody, ownOptions);
      assert.equal(replay.headers.get('Idempotency-Replayed'), 'true');
      assert.equal((await replay.json()).status, 'hidden');
      assert.equal(adapter.database.prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE action='edit_own_biography' AND target_id=?").get(id).count, 1);
      assert.equal((await call('PUT', `/biographies/${id}`, 5, { status: 'withdrawn' }, { ifMatch: 3 })).status, 200);
      adapter.database.prepare("UPDATE users SET role='SupervisorGeneral' WHERE id=4").run();
      const privilegedOwner = await call('PUT', `/biographies/${id}`, 4, { body: 'synthetic self edit' }, { ifMatch: 4 });
      assert.equal(privilegedOwner.status, 200);
      assert.equal((await privilegedOwner.json()).status, 'withdrawn');
      assert.equal((await call('PUT', `/biographies/${id}`, 4, { body: 'stale' }, { ifMatch: 4 })).status, 409);
      assert.equal((await call('PUT', `/biographies/${id}`, 5, { status: 'published' }, { ifMatch: 5 })).status, 200);
      assert.equal(adapter.database.prepare('SELECT status FROM biographies WHERE id=?').get(id).status, 'published');
      assert.equal(adapter.database.prepare('SELECT character_id FROM biographies WHERE id=?').get(id).character_id, 70,
        'an existing association is retained without reassignment');
      assert.deepEqual(adapter.database.prepare('SELECT editor_kind FROM biography_revisions WHERE biography_id=? ORDER BY id').all(id).map(row => row.editor_kind), ['owner', 'committee', 'owner', 'committee', 'owner', 'committee']);
      adapter.database.prepare("INSERT INTO committee_history (id,title,event_date,status,access_level) VALUES (40,'SYNTHETIC COMMITTEE','2026-04-02','published',0)").run();
      adapter.database.prepare("INSERT INTO timeline_entries (source_type,source_id,summary,created_by) VALUES ('committee_history',40,'synthetic',5)").run();
      const all = await (await call('GET', '/timeline', 2)).json();
      assert.ok(all.some(row => row.source_type === 'committee_history' && row.source_id === 40));
      const semester = await (await call('GET', '/timeline?semester=八上', 2)).json();
      assert.ok(semester.some(row => row.source_type === 'record' && row.source_id === 10));
      assert.equal(semester.some(row => row.source_type === 'committee_history'), false);
    } finally { adapter.close(); }
  });
}
