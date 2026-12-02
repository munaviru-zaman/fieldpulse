// Step 13 security audit, as tests that keep running for every future table and function:
// - schema rules: RLS on every table, company_id on every business table, no anonymous access,
//   writes only where intended, security-definer functions pin their search_path;
// - a two-company sweep: company A gets a row in EVERY table, and company B (admin and rep) must not
//   read, change or delete any of them. A new table with company_id fails here until it is seeded.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

import { createDb } from './db.mjs';

const ids = {};
let db, signUp, as, asService;
const sys = (sql, params = []) => db.query(sql, params).then((r) => r.rows);

/** Tables the app may write to directly (all others only through checked functions). */
const DIRECT_WRITES = {
  contacts: 'DELETE,INSERT,UPDATE',
  customers: 'DELETE,INSERT,UPDATE',
  products: 'DELETE,INSERT,UPDATE',
  profiles: 'UPDATE',
  visit_plan_items: 'DELETE,INSERT,UPDATE',
  visit_plans: 'DELETE,INSERT,UPDATE',
};

before(async () => {
  ({ db, signUp, as, asService } = await createDb());
  const invite = async (admin, email, role, manager = null) => {
    const id = await signUp(email);
    await asService('select public.invite_profile($1, $2, $3, $4, $5, $6)', [admin, id, email, email, role, manager]);
    return id;
  };
  ids.adminA = await signUp('admin@acme.test', { company_name: 'Acme Traders', full_name: 'Asha' });
  ids.managerA = await invite(ids.adminA, 'manu@acme.test', 'manager');
  ids.repA = await invite(ids.adminA, 'ravi@acme.test', 'rep', ids.managerA);
  ids.adminB = await signUp('admin@beta.test', { company_name: 'Beta Foods', full_name: 'Bala' });
  ids.managerB = await invite(ids.adminB, 'mira@beta.test', 'manager');
  ids.repB = await invite(ids.adminB, 'bob@beta.test', 'rep', ids.managerB);
  [{ company_id: ids.companyA }] = await sys('select company_id from profiles where user_id = $1', [ids.adminA]);

  // One of everything in company A, made the way the app makes it.
  const [{ id: shop }] = await as(ids.adminA, "insert into customers (name, phone, assigned_to) values ('Sharma Stores', '9845011111', $1) returning id", [ids.repA]);
  await as(ids.adminA, "insert into contacts (customer_id, name) values ($1, 'Rakesh')", [shop]);
  const [{ id: soap }] = await as(ids.adminA, "insert into products (sku, name, unit, price, tax_rate) values ('S1', 'Soap', 'box', 100, 18) returning id");
  const today = new Date().toISOString().slice(0, 10);
  await as(ids.managerA, 'select public.save_visit_plan($1, $2, $3)', [ids.repA, today, [shop]]);
  const [{ id: visit }] = await as(ids.repA, 'select public.check_in($1, 9.93, 76.26, 10) as id', [shop]);
  await as(ids.repA, "select public.check_out($1, 'Order taken')", [visit]);
  const [{ id: order }] = await as(ids.repA, 'select public.place_order($1, $2, $3) as id', [shop, JSON.stringify([{ product_id: soap, qty: 2 }]), visit]);
  await as(ids.managerA, "select public.set_order_status($1, 'confirmed')", [order]);
  await as(ids.adminA, 'select public.import_bills($1)', [JSON.stringify([{ customer: 'Sharma Stores', bill_no: 'B1', bill_date: '2026-11-01', amount: 900 }])]);
  const [{ id: bill }] = await as(ids.adminA, "select id from bills where bill_no = 'B1'");
  await as(ids.repA, "select public.record_collection($1, 100, 'Cash')", [bill]);
  await as(ids.repA, "select public.save_lead(null, 'Anil', p_phone => '9000000009')");
  await as(ids.adminA, "select public.save_agent_setting('beat_planner', true, '{}')");
});

test('every table has RLS, and every business table has company_id', async () => {
  const noRls = await sys(
    "select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and relkind = 'r' and not relrowsecurity",
  );
  assert.deepEqual(noRls, []);
  const noCompany = await sys(
    `select table_name from information_schema.tables t where table_schema = 'public' and table_type = 'BASE TABLE'
     and not exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = t.table_name and c.column_name = 'company_id')`,
  );
  assert.deepEqual(noCompany.map((r) => r.table_name), ['companies']); // the tenant itself
});

test('no anonymous access, and direct writes only where intended', async () => {
  assert.deepEqual(
    await sys("select table_name from information_schema.role_table_grants where table_schema = 'public' and grantee = 'anon'"),
    [],
  );
  const anonFns = await sys(
    "select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'private') and has_function_privilege('anon', p.oid, 'execute')",
  );
  assert.deepEqual(anonFns, []);
  // Signed-in users may run only these private helpers (used inside RLS policies and reports).
  const privateFns = await sys(
    "select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and has_function_privilege('authenticated', p.oid, 'execute') order by 1",
  );
  assert.deepEqual(
    privateFns.map((r) => r.proname),
    ['can_plan_for', 'can_see_customer', 'can_see_lead_owner', 'can_see_visit_photo', 'my_company_id', 'my_manager_id', 'my_role', 'my_timezone', 'on_my_plan'],
  );
  const writes = await sys(
    `select table_name, string_agg(privilege_type, ',' order by privilege_type) as p
     from information_schema.role_table_grants
     where table_schema = 'public' and grantee = 'authenticated' and privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')
     group by table_name order by table_name`,
  );
  assert.deepEqual(Object.fromEntries(writes.map((r) => [r.table_name, r.p])), DIRECT_WRITES);
});

test('every security-definer function pins its search_path', async () => {
  const loose = await sys(
    `select n.nspname || '.' || proname as fn from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname in ('public', 'private') and prosecdef
       and not coalesce(array_to_string(proconfig, ',') like '%search_path=%', false)`,
  );
  assert.deepEqual(loose, []);
});

test("company B cannot read, change or delete any of company A's rows, in any table", async () => {
  const tables = (
    await sys(
      `select table_name from information_schema.columns where table_schema = 'public' and column_name = 'company_id'
       and table_name in (select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE')
       order by table_name`,
    )
  ).map((r) => r.table_name);
  assert.ok(tables.length >= 14, `expected all business tables, got ${tables.join(', ')}`);

  for (const t of tables) {
    const [{ n: seeded }] = await sys(`select count(*)::int as n from public.${t} where company_id = $1`, [ids.companyA]);
    assert.ok(seeded > 0, `seed a row of ${t} for company A in this test`);
    const [{ n: seenByAdminA }] = await as(ids.adminA, `select count(*)::int as n from public.${t}`);
    assert.ok(seenByAdminA > 0, `company A's admin should see their own ${t}`);

    for (const who of ['adminB', 'managerB', 'repB']) {
      const [{ n }] = await as(ids[who], `select count(*)::int as n from public.${t} where company_id = $1`, [ids.companyA]);
      assert.equal(n, 0, `${who} read company A's ${t}`);
      for (const sql of [
        `update public.${t} set company_id = company_id where company_id = $1 returning 1`,
        `delete from public.${t} where company_id = $1 returning 1`,
      ]) {
        const rows = await as(ids[who], sql, [ids.companyA]).catch((e) => {
          assert.match(String(e.message), /permission denied|violates|cannot/, `${who} on ${t}: ${e.message}`);
          return [];
        });
        assert.equal(rows.length, 0, `${who} changed company A's ${t}`);
      }
    }
  }
  // And nothing in A changed.
  const [{ n }] = await sys('select count(*)::int as n from public.customers where company_id = $1', [ids.companyA]);
  assert.equal(n, 1);
});

test('people can only edit their own name, phone and photo', async () => {
  await as(ids.repA, "update profiles set full_name = 'Ravi K', phone = '98450 00000' where user_id = $1", [ids.repA]);
  await assert.rejects(as(ids.repA, "update profiles set email = 'boss@acme.test' where user_id = $1", [ids.repA]), /only an admin/);
  await assert.rejects(as(ids.repA, "update profiles set role = 'admin' where user_id = $1", [ids.repA]), /only an admin/);
  await as(ids.repA, 'select public.mark_joined()');
  await assert.rejects(as(ids.repA, 'update profiles set joined_at = null where user_id = $1', [ids.repA]), /joined date/);
  // A rep's update of someone else's row matches nothing.
  assert.deepEqual(await as(ids.repA, "update profiles set full_name = 'x' where user_id = $1 returning 1", [ids.managerA]), []);
  // The admin may correct an email.
  await as(ids.adminA, "update profiles set email = 'ravi.k@acme.test' where user_id = $1", [ids.repA]);
});

test('a manager chain cannot loop', async () => {
  const m2 = await signUp('meera@acme.test');
  await asService('select public.invite_profile($1, $2, $3, $4, $5, $6)', [ids.adminA, m2, 'meera@acme.test', 'Meera', 'manager', ids.managerA]);
  await assert.rejects(
    as(ids.adminA, 'update profiles set manager_id = $2 where user_id = $1', [ids.managerA, m2]),
    /report to themselves/,
  );
});
