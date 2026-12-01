// Step 3 proof: only an admin can invite, only into their own company, and invitees can mark themselves joined.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

import { createDb } from './db.mjs';

const ids = {};
let db, signUp, as, asService;

const invite = (caller, userId, role, managerId = null, name = 'New Person', email = 'new@x.test') =>
  asService('select public.invite_profile($1, $2, $3, $4, $5, $6)', [caller, userId, email, name, role, managerId]);

before(async () => {
  ({ db, signUp, as, asService } = await createDb());
  ids.adminA = await signUp('admin@acme.test', { company_name: 'Acme Traders', full_name: 'Asha' });
  ids.adminB = await signUp('admin@beta.test', { company_name: 'Beta Foods', full_name: 'Bala' });
  ids.companyA = (await db.query('select company_id from profiles where user_id = $1', [ids.adminA])).rows[0].company_id;
});

test('founders are marked joined at sign-up', async () => {
  const [row] = await as(ids.adminA, 'select joined_at, invited_at from profiles where user_id = auth.uid()');
  assert.ok(row.joined_at);
  assert.equal(row.invited_at, null);
});

test('admin invites a manager and a rep into their own company', async () => {
  ids.managerA = await signUp('manu@acme.test', { full_name: 'Manu' });
  await invite(ids.adminA, ids.managerA, 'manager', null, 'Manu Nair', 'Manu@Acme.test');
  ids.repA = await signUp('ravi@acme.test', { full_name: 'Ravi' });
  await invite(ids.adminA, ids.repA, 'rep', ids.managerA, 'Ravi Kumar', 'ravi@acme.test');

  const team = await as(ids.adminA, 'select full_name, role, email, manager_id, invited_at, joined_at from profiles order by full_name');
  assert.deepEqual(
    team.map((r) => [r.full_name, r.role, r.email]),
    [['Asha', 'admin', 'admin@acme.test'], ['Manu Nair', 'manager', 'manu@acme.test'], ['Ravi Kumar', 'rep', 'ravi@acme.test']],
  );
  const rep = team.find((r) => r.role === 'rep');
  assert.equal(rep.manager_id, ids.managerA);
  assert.ok(rep.invited_at);
  assert.equal(rep.joined_at, null);

  const bView = await as(ids.adminB, 'select 1 from profiles where company_id = $1', [ids.companyA]);
  assert.equal(bView.length, 0);
});

test('non-admins cannot invite', async () => {
  const id = await signUp('x1@acme.test');
  await assert.rejects(invite(ids.managerA, id, 'rep'), /only an active admin/);
  await assert.rejects(invite(ids.repA, id, 'rep'), /only an active admin/);
});

test('invites cannot create admins, use a manager from another company, or reuse a profile', async () => {
  const id = await signUp('x2@acme.test');
  await assert.rejects(invite(ids.adminA, id, 'admin'), /managers and field reps only/);
  await assert.rejects(invite(ids.adminA, id, 'rep', ids.adminB), /manager must be/);
  await assert.rejects(invite(ids.adminA, id, 'rep', ids.repA), /manager must be/);
  await assert.rejects(invite(ids.adminA, id, 'rep', null, '   '), /name is required/);
  await assert.rejects(invite(ids.adminA, ids.adminB, 'rep'), /already belongs/);
});

test('logged-in users and visitors cannot call the invite function directly', async () => {
  const id = await signUp('x3@acme.test');
  const sql = `select public.invite_profile($1, $2, 'x3@acme.test', 'X', 'rep', null)`;
  await assert.rejects(as(ids.adminA, sql, [ids.adminA, id]), /permission denied/);
  await assert.rejects(as(null, sql, [ids.adminA, id]), /permission denied/);
});

test('an invited person marks themselves joined, once, and only themselves', async () => {
  await as(ids.repA, 'select public.mark_joined()');
  const [rep] = await db.query('select joined_at from profiles where user_id = $1', [ids.repA]).then((r) => r.rows);
  assert.ok(rep.joined_at);

  await as(ids.repA, 'select public.mark_joined()');
  const [again] = await db.query('select joined_at from profiles where user_id = $1', [ids.repA]).then((r) => r.rows);
  assert.deepEqual(again.joined_at, rep.joined_at);

  const [manager] = await db.query('select joined_at from profiles where user_id = $1', [ids.managerA]).then((r) => r.rows);
  assert.equal(manager.joined_at, null);
  await assert.rejects(as(null, 'select public.mark_joined()'), /permission denied/);
});

test('admin can deactivate a rep, which removes their access', async () => {
  await as(ids.adminA, 'update profiles set active = false where user_id = $1', [ids.repA]);
  assert.deepEqual(await as(ids.repA, 'select id from companies'), []);
});
