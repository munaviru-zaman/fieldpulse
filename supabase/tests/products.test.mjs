// Step 5 proof: everyone in a company reads its catalogue, only admins/managers change it,
// companies never see each other's products, and the CSV import adds new and updates known SKUs.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

import { createDb } from './db.mjs';

const ids = {};
let db, signUp, as, asService;

const addProduct = (who, sku, name, price = 100) =>
  as(who, 'insert into products (sku, name, price, tax_rate) values ($1, $2, $3, 18) returning id, company_id', [
    sku,
    name,
    price,
  ]).then((rows) => rows[0]);

const importAs = (who, rows) =>
  as(who, 'select public.import_products($1) as result', [JSON.stringify(rows)]).then((r) => r[0].result);

before(async () => {
  ({ db, signUp, as, asService } = await createDb());
  ids.adminA = await signUp('admin@acme.test', { company_name: 'Acme Traders', full_name: 'Asha' });
  ids.adminB = await signUp('admin@beta.test', { company_name: 'Beta Foods', full_name: 'Bala' });
  ids.companyA = (await db.query('select company_id from profiles where user_id = $1', [ids.adminA])).rows[0].company_id;
  const invite = async (email, role) => {
    const id = await signUp(email);
    await asService('select public.invite_profile($1, $2, $3, $4, $5, $6)', [ids.adminA, id, email, email, role, null]);
    return id;
  };
  ids.managerA = await invite('manu@acme.test', 'manager');
  ids.repA = await invite('ravi@acme.test', 'rep');
});

test('admins and managers add products; everyone in the company can read them', async () => {
  const p = await addProduct(ids.adminA, 'SOAP-100', 'Neem Soap 100g', 35);
  ids.soap = p.id;
  assert.equal(p.company_id, ids.companyA);
  await addProduct(ids.managerA, 'OIL-1L', 'Coconut Oil 1L', 210);

  const names = (await as(ids.repA, 'select name from products order by name')).map((r) => r.name);
  assert.deepEqual(names, ['Coconut Oil 1L', 'Neem Soap 100g']);
  assert.equal((await as(ids.adminB, 'select 1 from products')).length, 0);
  assert.equal((await as(null, 'select 1 from products').catch(() => [])).length, 0);
});

test('reps cannot add, change or delete products', async () => {
  await assert.rejects(addProduct(ids.repA, 'X-1', 'Sneaky'), /row-level security/);
  assert.equal((await as(ids.repA, 'update products set price = 1 where id = $1 returning id', [ids.soap])).length, 0);
  assert.equal((await as(ids.repA, 'delete from products where id = $1 returning id', [ids.soap])).length, 0);
});

test('only admins delete; other companies cannot touch the catalogue', async () => {
  assert.equal((await as(ids.managerA, 'delete from products where id = $1 returning id', [ids.soap])).length, 0);
  assert.equal((await as(ids.adminB, 'update products set price = 1 where id = $1 returning id', [ids.soap])).length, 0);
  await assert.rejects(
    as(ids.adminB, 'insert into products (company_id, name) values ($1, $2)', [ids.companyA, 'Sneaky']),
    /row-level security/,
  );
  const tmp = await addProduct(ids.adminA, 'TMP', 'Temp');
  assert.equal((await as(ids.adminA, 'delete from products where id = $1 returning id', [tmp.id])).length, 1);
});

test('SKUs are unique per company, ignoring case, but two companies may share one', async () => {
  await assert.rejects(addProduct(ids.adminA, 'soap-100', 'Duplicate'), /duplicate key/);
  const other = await addProduct(ids.adminB, 'SOAP-100', 'Beta Soap');
  assert.ok(other.id);
});

test('bad prices and tax rates are refused', async () => {
  await assert.rejects(addProduct(ids.adminA, 'NEG', 'Negative', -5), /check constraint/);
  await assert.rejects(
    as(ids.adminA, "insert into products (name, tax_rate) values ('Weird', 150)"),
    /check constraint/,
  );
});

test('import adds 50 products and updates known SKUs with new prices', async () => {
  const rows = Array.from({ length: 50 }, (_, n) => ({
    sku: `ITEM-${n + 1}`,
    name: `Item ${n + 1}`,
    category: 'Grocery',
    unit: n % 2 ? 'box' : 'pcs',
    price: 10 + n,
    tax_rate: 5,
  }));
  rows.push({ sku: 'soap-100', name: 'Neem Soap 100g', price: 38 }); // price change, other fields kept
  const result = await importAs(ids.managerA, rows);
  assert.deepEqual(result, { inserted: 50, updated: 1 });

  const [soap] = await as(ids.repA, "select price, tax_rate from products where sku = 'SOAP-100'");
  assert.equal(Number(soap.price), 38);
  assert.equal(Number(soap.tax_rate), 18);
  const [{ n }] = await as(ids.repA, "select count(*)::int as n from products where category = 'Grocery'");
  assert.equal(n, 50);
  assert.equal((await as(ids.adminB, "select 1 from products where category = 'Grocery'")).length, 0);

  // Re-importing the same file changes nothing new.
  assert.deepEqual(await importAs(ids.managerA, rows), { inserted: 0, updated: 51 });
});

test('a bad row stops the whole import; reps cannot import', async () => {
  const before = (await as(ids.adminA, 'select count(*)::int as n from products'))[0].n;
  await assert.rejects(importAs(ids.adminA, [{ sku: 'OK-1', name: 'Fine' }, { sku: 'BAD', name: 'Bad', price: -1 }]), /Row 2:/);
  assert.equal((await as(ids.adminA, 'select count(*)::int as n from products'))[0].n, before);
  await assert.rejects(importAs(ids.repA, [{ name: 'X' }]), /only admins and managers/);
  await assert.rejects(as(null, 'select public.import_products($1)', ['[]']), /permission denied/);
});
