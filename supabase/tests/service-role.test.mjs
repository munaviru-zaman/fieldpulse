// What the Edge Functions' service_role may touch directly. The test database, like newer Supabase projects,
// gives service_role no table rights by default, so every right here comes from a migration.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

import { createDb } from './db.mjs';

let ctx;

before(async () => {
  ctx = await createDb();
});

test('invite-user can read the caller profile with service_role', async () => {
  const adminId = await ctx.signUp('boss@a.test', { company_name: 'A Co', full_name: 'Boss' });
  const rows = await ctx.asService('select role, active from public.profiles where user_id = $1', [adminId]);
  assert.deepEqual(rows, [{ role: 'admin', active: true }]);
});

test('service_role gets read only on profiles, nothing more', async () => {
  const { rows } = await ctx.db.query(`select
      has_table_privilege('service_role', 'public.profiles', 'insert') as ins,
      has_table_privilege('service_role', 'public.profiles', 'update') as upd,
      has_table_privilege('service_role', 'public.profiles', 'delete') as del`);
  assert.deepEqual(rows[0], { ins: false, upd: false, del: false });
});
