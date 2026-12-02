import { test } from 'node:test';
import assert from 'node:assert/strict';

for (const root of ['../worker/src/routes/', '../functions/_lib/routes/']) {
  test(`${root} rejects unauthenticated protected operations before database access`, async () => {
    const records = await import(root + 'records.js');
    const materials = await import(root + 'materials.js');
    const characters = await import(root + 'characters.js');
    const users = await import(root + 'users.js');
    const auth = await import(root + 'auth.js');
    const env = { DB: { prepare() { throw new Error('unauthenticated request accessed database'); } }, JWT_SECRET: 'test-only' };
    const request = new Request('https://test.invalid/api/test', { method: 'PUT' });
    const operations = [
      () => records.handleCreateRecord(request, env), () => records.handleUpdateRecord(request, env, 1),
      () => records.handleDeleteRecord(request, env, 1), () => records.handleSubmitReview(request, env, 1),
      () => records.handleReview(request, env, 1), () => materials.handleListMaterials(request, env),
      () => materials.handleCreateMaterial(request, env), () => materials.handleUpdateMaterial(request, env, 1),
      () => materials.handleUpdateMaterialDecision(request, env, 1), () => materials.handleDeleteMaterial(request, env, 1),
      () => characters.handleCreateCharacter(request, env), () => characters.handleUpdateCharacter(request, env, 1),
      () => characters.handleDeleteCharacter(request, env, 1), () => users.handleListUsers(request, env),
      () => users.handleUpdateUserRole(request, env, 1), () => users.handleDeleteUser(request, env, 1),
      () => users.handleListLogs(request, env), () => users.handleGetConfig(request, env),
      () => auth.handleChangePassword(request, env), () => auth.handleMe(request, env)
    ];
    for (const op of operations) assert.equal((await op()).status, 401);
  });
}

for (const root of ['../worker/src/', '../functions/_lib/']) {
  test(`${root} only administrators can directly update published records`, async () => {
    const {handleUpdateRecord} = await import(root + 'routes/records.js');
    const {signJWT} = await import(root + 'utils.js');
    const JWT_SECRET = 'test-only';
    const token = await signJWT({userId:1}, JWT_SECRET);
    for (const role of ['user','MaterialCollector','DraftWriter','Reviewer','SupervisorGeneral','DeputySupervisor','Chairperson','ExecutiveDeputyChair']) {
      const queries = [];
      const env = { JWT_SECRET, DB: { prepare(sql) {
        return { bind() {
          return {
            async first() {
              if (sql.includes('FROM users')) return {id:1,username:'test',role};
              return {id:71,author_id:1,status:'approved',title:'old',grade:'八上',type:'zhengshi',content:'old'};
            },
            async run() { queries.push(sql); return {}; }
          };
        } };
      } } };
      const request = new Request('https://test.invalid/api/records/71', {
        method:'PUT',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},
        body:JSON.stringify({title:'new'})
      });
      const response = await handleUpdateRecord(request,env,71);
      const allowed = ['SupervisorGeneral','DeputySupervisor','Chairperson','ExecutiveDeputyChair'].includes(role);
      assert.equal(response.status, allowed ? 200 : 403, role);
      assert.equal(queries.some(sql => sql.includes('UPDATE records')), allowed);
      assert.equal(queries.some(sql => sql.includes('INSERT INTO audit_logs')), allowed);
    }
  });
}

for (const root of ['../worker/src/', '../functions/_lib/']) {
  test(`${root} validates and persists manual character IDs`, async () => {
    const {handleUpdateRecord} = await import(root + 'routes/records.js');
    const {signJWT} = await import(root + 'utils.js');
    const JWT_SECRET = 'test-only';
    const token = await signJWT({userId:1}, JWT_SECRET);
    for (const [ids, expected, stored] of [
      [[2,2],200,'[2]'], [[],200,'[]'], [null,200,null],
      [[99],400,undefined], [['2'],400,undefined], ['[2]',400,undefined]
    ]) {
      const updates = [];
      const env = {JWT_SECRET, DB:{prepare(sql) {
        return {bind(...args) {
          return {
            async first() {
              if (sql.includes('FROM users')) return {id:1,role:'Chairperson'};
              return {id:71,author_id:1,status:'approved',title:'old',grade:'八上',type:'zhengshi',content:'old',revision:1};
            },
            async all() { return {results:args.filter(id => id === 2).map(id => ({id}))}; },
            async run() { if (sql.startsWith('UPDATE records')) updates.push({sql,args}); return {}; }
          };
        }};
      }}};
      const request = new Request('https://test.invalid/api/records/71', {
        method:'PUT',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},
        body:JSON.stringify({related_character_ids:ids})
      });
      assert.equal((await handleUpdateRecord(request,env,71)).status,expected);
      if (expected === 200) {
        assert.equal(updates.length,1);
        assert.match(updates[0].sql,/related_character_ids=\?/);
        assert.match(updates[0].sql,/revision=revision\+1/);
        assert.equal(updates[0].args.at(-2),stored);
      } else assert.equal(updates.length,0);
    }
  });
}
