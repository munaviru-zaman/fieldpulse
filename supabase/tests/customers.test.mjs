// Step 4 proof: customers and contacts stay inside their company, reps see only their own customers,
// and a 50-row CSV import works in one transaction.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

import { createDb } from './db.mjs';

const ids = {};
let db, signUp, as, asService;

const addCustomer = (who, name, extra = {}) =>
  as(
    who,
    'insert into customers (name, phone, assigned_to) values ($1, $2, $3) returning id, company_id, created_by',
    [name, extra.phone ?? null, extra.assignedTo ?? null],
  ).then((rows) => rows[0]);

before(async () => {
  ({ db, signUp, as, asService } = await createDb());
  ids.adminA = await signUp('admin@acme.test', { company_name: 'Acme Traders', full_name: 'Asha' });
  ids.adminB = await signUp('admin@beta.test', { company_name: 'Beta Foods', full_name: 'Bala' });
  ids.companyA = (await db.query('select company_id from profiles where user_id = $1', [ids.adminA])).rows[0].company_id;

  const invite = async (email, role, managerId = null) => {
    const id = await signUp(email);
    await asService('select public.invite_profile($1, $2, $3, $4, $5, $6)', [ids.adminA, id, email, email, role, managerId]);
    return id;
  };
  ids.managerA = await invite('manu@acme.test', 'manager');
  ids.repA = await invite('ravi@acme.test', 'rep', ids.managerA);
  ids.rep2A = await invite('priya@acme.test', 'rep', ids.managerA);
});

test('a customer gets the creator company automatically and is invisible to other companies', async () => {
  const c = await addCustomer(ids.adminA, 'Sharma Stores', { assignedTo: ids.repA, phone: '+91 98450 11111' });
  ids.sharma = c.id;
  assert.equal(c.company_id, ids.companyA);
  assert.equal(c.created_by, ids.adminA);

  assert.equal((await as(ids.adminB, 'select 1 from customers')).length, 0);
  assert.equal((await as(null, 'select 1 from customers').catch(() => [])).length, 0);
});

test('managers see every customer; reps see only their own', async () => {
  ids.gupta = (await addCustomer(ids.managerA, 'Gupta Medicals', { assignedTo: ids.rep2A })).id;
  ids.open = (await addCustomer(ids.adminA, 'Unassigned Mart')).id;

  const names = async (who) => (await as(who, 'select name from customers order by name')).map((r) => r.name);
  assert.deepEqual(await names(ids.managerA), ['Gupta Medicals', 'Sharma Stores', 'Unassigned Mart']);
  assert.deepEqual(await names(ids.repA), ['Sharma Stores']);
  assert.deepEqual(await names(ids.rep2A), ['Gupta Medicals']);
});

test('a rep can add customers only for themselves and cannot hand them off', async () => {
  const own = await addCustomer(ids.repA, 'Roadside Kirana', { assignedTo: ids.repA });
  assert.ok(own.id);
  await assert.rejects(addCustomer(ids.repA, 'Not Mine', { assignedTo: ids.rep2A }), /row-level security/);
  await assert.rejects(addCustomer(ids.repA, 'Nobody'), /row-level security/);
  await assert.rejects(
    as(ids.repA, 'update customers set assigned_to = $1 where id = $2', [ids.rep2A, own.id]),
    /row-level security/,
  );
});

test('a rep cannot edit or delete other customers; only admins delete', async () => {
  assert.equal((await as(ids.repA, "update customers set name = 'X' where id = $1 returning id", [ids.gupta])).length, 0);
  assert.equal((await as(ids.repA, 'delete from customers where id = $1 returning id', [ids.sharma])).length, 0);
  assert.equal((await as(ids.managerA, 'delete from customers where id = $1 returning id', [ids.sharma])).length, 0);
  const tmp = await addCustomer(ids.adminA, 'Temp Shop');
  assert.equal((await as(ids.adminA, 'delete from customers where id = $1 returning id', [tmp.id])).length, 1);
});

test('customers cannot be assigned to people from another company or moved between companies', async () => {
  await assert.rejects(addCustomer(ids.adminA, 'Bad', { assignedTo: ids.adminB }), /active member of this company/);
  const [bCompany] = await as(ids.adminB, 'select id from companies');
  await assert.rejects(
    as(ids.adminB, 'insert into customers (company_id, name) values ($1, $2)', [ids.companyA, 'Sneaky']),
    /row-level security/,
  );
  assert.equal(
    (await as(ids.adminB, "update customers set name = 'Hacked' where id = $1 returning id", [ids.sharma])).length,
    0,
  );
  await assert.rejects(
    as(ids.adminA, 'update customers set company_id = $1 where id = $2', [bCompany.id, ids.sharma]),
    /row-level security|company cannot be changed/,
  );
});

test('contacts follow their customer', async () => {
  await as(ids.repA, "insert into contacts (customer_id, name, designation) values ($1, 'Mr Sharma', 'Owner')", [
    ids.sharma,
  ]);
  await assert.rejects(
    as(ids.repA, "insert into contacts (customer_id, name) values ($1, 'Spy')", [ids.gupta]),
    /row-level security/,
  );
  await assert.rejects(
    as(ids.adminB, "insert into contacts (customer_id, name) values ($1, 'Spy')", [ids.sharma]),
    /row-level security|foreign key/,
  );
  assert.equal((await as(ids.managerA, 'select 1 from contacts')).length, 1);
  assert.equal((await as(ids.rep2A, 'select 1 from contacts')).length, 0);
  assert.equal((await as(ids.adminB, 'select 1 from contacts')).length, 0);
});

test('importing 50 customers with contacts, skipping phone duplicates', async () => {
  const rows = Array.from({ length: 50 }, (_, n) => ({
    name: `Store ${n + 1}`,
    category: n % 2 ? 'Retailer' : 'Wholesaler',
    phone: `98450${String(20000 + n)}`,
    city: 'Kochi',
    lat: 9.93 + n / 1000,
    lng: 76.26,
    assigned_to: n < 10 ? ids.repA : null,
    contact_name: `Owner ${n + 1}`,
    contact_phone: `90000${String(10000 + n)}`,
  }));
  rows.push({ name: 'Sharma again', phone: '9845011111' }); // same phone as Sharma Stores

  const [{ result }] = await as(ids.managerA, 'select public.import_customers($1) as result', [JSON.stringify(rows)]);
  assert.deepEqual(result, { inserted: 50, skipped: 1 });

  const [{ n }] = await as(ids.adminA, "select count(*)::int as n from customers where city = 'Kochi'");
  assert.equal(n, 50);
  const [{ c }] = await as(ids.adminA, "select count(*)::int as c from contacts where name like 'Owner %'");
  assert.equal(c, 50);
  const [{ mine }] = await as(ids.repA, "select count(*)::int as mine from customers where city = 'Kochi'");
  assert.equal(mine, 10);
  assert.equal((await as(ids.adminB, "select 1 from customers where city = 'Kochi'")).length, 0);
});

test('a bad row stops the whole import and names the row', async () => {
  const before = (await as(ids.adminA, 'select count(*)::int as n from customers'))[0].n;
  const rows = [{ name: 'Fine 1' }, { name: 'Fine 2' }, { name: '   ' }];
  await assert.rejects(
    as(ids.adminA, 'select public.import_customers($1)', [JSON.stringify(rows)]),
    /Row 3:/,
  );
  await assert.rejects(
    as(ids.adminA, 'select public.import_customers($1)', [JSON.stringify([{ name: 'X', assigned_to: ids.adminB }])]),
    /Row 1: assigned person/,
  );
  const after = (await as(ids.adminA, 'select count(*)::int as n from customers'))[0].n;
  assert.equal(after, before);
});

test('reps and anonymous users cannot import', async () => {
  await assert.rejects(
    as(ids.repA, 'select public.import_customers($1)', [JSON.stringify([{ name: 'X' }])]),
    /only admins and managers/,
  );
  await assert.rejects(as(null, 'select public.import_customers($1)', ['[]']), /permission denied/);
});
