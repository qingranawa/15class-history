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
