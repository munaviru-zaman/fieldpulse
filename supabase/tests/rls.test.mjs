// Step 1 proof: companies and profiles are isolated per company and per role.
// Runs the real migrations on PGlite (Postgres in Node) with a stub of Supabase's auth schema.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const here = new URL('.', import.meta.url);
const migrationsDir = new URL('../migrations/', import.meta.url);
const db = new PGlite();
const ids = {};

async function signUp(email, meta) {
  const { rows } = await db.query(
    'insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id',
    [email, JSON.stringify(meta)],
  );
  return rows[0].id;
}

// Runs sql as a logged-in user (role authenticated + JWT sub), like a request through the Supabase API.
async function as(userId, sql, params = []) {
  return db.transaction(async (tx) => {
    await tx.query(`set local role ${userId ? 'authenticated' : 'anon'}`);
    await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [userId ?? '']);
    return (await tx.query(sql, params)).rows;
  });
}

before(async () => {
  await db.exec(readFileSync(new URL('auth-stub.sql', here), 'utf8'));
  for (const file of readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort()) {
    await db.exec(readFileSync(new URL(file, migrationsDir), 'utf8'));
  }

  ids.adminA = await signUp('admin@acme.test', { company_name: 'Acme Traders', full_name: 'Asha' });
  ids.adminB = await signUp('admin@beta.test', { company_name: 'Beta Foods', full_name: 'Bala' });
  ids.companyA = (await db.query('select company_id from profiles where user_id = $1', [ids.adminA])).rows[0].company_id;
  ids.companyB = (await db.query('select company_id from profiles where user_id = $1', [ids.adminB])).rows[0].company_id;

  // Staff in company A, added directly (the invite flow arrives in step 3).
  ids.managerA = await signUp('manager@acme.test', {});
  ids.repA = await signUp('rep@acme.test', {});
  ids.rep2A = await signUp('rep2@acme.test', {});
  await db.query(
    `insert into profiles (user_id, company_id, role, full_name, manager_id) values
       ($1, $4, 'manager', 'Manu', null),
       ($2, $4, 'rep', 'Ravi', $1),
       ($3, $4, 'rep', 'Rita', null)`,
    [ids.managerA, ids.repA, ids.rep2A, ids.companyA],
  );
});

test('sign-up with a company name creates the company and makes the user its admin', async () => {
  const rows = await as(ids.adminA, 'select role, full_name, email from profiles where user_id = auth.uid()');
  assert.deepEqual(rows, [{ role: 'admin', full_name: 'Asha', email: 'admin@acme.test' }]);
  const [company] = await as(ids.adminA, 'select name, currency, tax_label, timezone from companies');
  assert.deepEqual(company, { name: 'Acme Traders', currency: 'INR', tax_label: 'GST', timezone: 'Asia/Kolkata' });
});

test('sign-up cannot join another company through metadata', async () => {
  const id = await signUp('sneaky@x.test', { company_id: ids.companyA, role: 'admin' });
  const { rows } = await db.query('select 1 from profiles where user_id = $1', [id]);
  assert.equal(rows.length, 0);
  assert.deepEqual(await as(id, 'select id from companies'), []);
  assert.deepEqual(await as(id, 'select user_id from profiles'), []);
});

test('company A cannot read company B (and the reverse)', async () => {
  const a = await as(ids.adminA, 'select id from companies');
  assert.deepEqual(a.map((r) => r.id), [ids.companyA]);
  const b = await as(ids.adminB, 'select id from companies');
  assert.deepEqual(b.map((r) => r.id), [ids.companyB]);

  const bProfiles = await as(ids.adminA, 'select 1 from profiles where company_id = $1', [ids.companyB]);
  assert.equal(bProfiles.length, 0);
  const aProfiles = await as(ids.adminB, 'select 1 from profiles where company_id = $1', [ids.companyA]);
  assert.equal(aProfiles.length, 0);
});

test('company A admin cannot update company B or its people', async () => {
  const c = await as(ids.adminA, `update companies set name = 'hacked' where id = $1 returning id`, [ids.companyB]);
  assert.equal(c.length, 0);
  const p = await as(ids.adminA, `update profiles set full_name = 'hacked' where user_id = $1 returning user_id`, [ids.adminB]);
  assert.equal(p.length, 0);
  const { rows } = await db.query('select name from companies where id = $1', [ids.companyB]);
  assert.equal(rows[0].name, 'Beta Foods');
});

test('roles: managers see the whole company, reps see only themselves and their manager', async () => {
  const mgr = await as(ids.managerA, 'select user_id from profiles');
  assert.equal(mgr.length, 4);
  const rep = await as(ids.repA, 'select user_id from profiles order by full_name');
  assert.deepEqual(rep.map((r) => r.user_id).sort(), [ids.managerA, ids.repA].sort());
});

test('clients cannot insert or delete companies or profiles', async () => {
  await assert.rejects(as(ids.adminA, `insert into companies (name) values ('New Co')`), /permission denied/);
  await assert.rejects(
    as(ids.adminA, `insert into profiles (user_id, company_id, role) values ($1, $2, 'admin')`, [ids.adminB, ids.companyA]),
    /permission denied/,
  );
  await assert.rejects(as(ids.adminA, 'delete from profiles where user_id = $1', [ids.repA]), /permission denied/);
});

test('anonymous visitors get nothing', async () => {
  await assert.rejects(as(null, 'select * from companies'), /permission denied/);
  await assert.rejects(as(null, 'select * from profiles'), /permission denied/);
});

test('reps can edit their own contact details but not their role', async () => {
  const ok = await as(ids.repA, `update profiles set phone = '9999999999' where user_id = auth.uid() returning phone`);
  assert.deepEqual(ok, [{ phone: '9999999999' }]);
  await assert.rejects(as(ids.repA, `update profiles set role = 'admin' where user_id = auth.uid()`), /only an admin/);
  const other = await as(ids.repA, `update profiles set full_name = 'x' where user_id = $1 returning 1`, [ids.managerA]);
  assert.equal(other.length, 0);
});

test('managers cannot change company settings or roles', async () => {
  const c = await as(ids.managerA, `update companies set name = 'x' returning 1`);
  assert.equal(c.length, 0);
  const p = await as(ids.managerA, `update profiles set role = 'admin' where user_id = $1 returning 1`, [ids.rep2A]);
  assert.equal(p.length, 0);
});

test('admins manage roles in their company, but not their own, and only with same-company managers', async () => {
  const promoted = await as(ids.adminA, `update profiles set role = 'manager' where user_id = $1 returning role`, [ids.rep2A]);
  assert.deepEqual(promoted, [{ role: 'manager' }]);
  await assert.rejects(as(ids.adminA, `update profiles set role = 'rep' where user_id = auth.uid()`), /own role/);
  await assert.rejects(
    as(ids.adminA, 'update profiles set manager_id = $1 where user_id = $2', [ids.adminB, ids.repA]),
    /same company/,
  );
  await assert.rejects(
    as(ids.adminA, 'update profiles set company_id = $1 where user_id = $2', [ids.companyB, ids.repA]),
    /row-level security|cannot change/,
  );
});

test('deactivated users lose access', async () => {
  await as(ids.adminA, 'update profiles set active = false where user_id = $1', [ids.rep2A]);
  assert.deepEqual(await as(ids.rep2A, 'select id from companies'), []);
  assert.deepEqual(await as(ids.rep2A, 'select user_id from profiles'), []);
});
