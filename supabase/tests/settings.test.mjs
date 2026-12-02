// Step 11 proof: only admins change settings, settings are checked and cleaned, and the database
// applies them: switched-off modules, payment methods, collections without approval, required
// visit photos, visit outcome lists, and typed custom fields. Companies never see each other's settings.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

import { createDb } from './db.mjs';

const ids = {};
let signUp, as, asService;

const save = (who, settings, tax = null) =>
  as(who, 'select public.save_company_settings($1, $2) as s', [JSON.stringify(settings), tax]).then((r) => r[0].s);
const settingsOf = (who) => as(who, 'select settings, tax_label from companies').then((r) => r[0]);

const FIELDS = {
  customers: [
    { key: 'shop_size', label: 'Shop size', type: 'dropdown', options: ['Small', 'Medium', 'Large'], required: true },
    { key: 'monthly_buy', label: 'Monthly purchase', type: 'number' },
    { key: 'since', label: 'Customer since', type: 'date' },
  ],
  leads: [{ key: 'budget', label: 'Budget', type: 'number' }],
  visits: [{ key: 'stock', label: 'Stock on shelf', type: 'text' }],
};

before(async () => {
  ({ signUp, as, asService } = await createDb());
  ids.adminA = await signUp('admin@acme.test', { company_name: 'Acme Traders', full_name: 'Asha' });
  ids.adminB = await signUp('admin@beta.test', { company_name: 'Beta Foods', full_name: 'Bala' });
  const invite = async (admin, email, role, manager = null) => {
    const id = await signUp(email);
    await asService('select public.invite_profile($1, $2, $3, $4, $5, $6)', [admin, id, email, email, role, manager]);
    return id;
  };
  ids.managerA = await invite(ids.adminA, 'manu@acme.test', 'manager');
  ids.repA = await invite(ids.adminA, 'ravi@acme.test', 'rep', ids.managerA);
  ids.repB = await invite(ids.adminB, 'bob@beta.test', 'rep');
  [{ id: ids.shop }] = await as(ids.adminA, "insert into customers (name, assigned_to) values ('Sharma Stores', $1) returning id", [ids.repA]);
  [{ id: ids.betaShop }] = await as(ids.adminB, "insert into customers (name, assigned_to) values ('Beta Mart', $1) returning id", [ids.repB]);
  [{ id: ids.soap }] = await as(ids.adminA, "insert into products (sku, name, unit, price, tax_rate) values ('S1', 'Soap', 'box', 100, 18) returning id");
  await as(ids.adminA, 'select public.import_bills($1)', [
    JSON.stringify([
      { customer: 'Sharma Stores', bill_no: 'INV-1', bill_date: '2026-11-01', amount: 1000 },
      { customer: 'Sharma Stores', bill_no: 'INV-2', bill_date: '2026-11-01', amount: 500 },
    ]),
  ]);
  [{ id: ids.bill1 }] = await as(ids.adminA, "select id from bills where bill_no = 'INV-1'");
  [{ id: ids.bill2 }] = await as(ids.adminA, "select id from bills where bill_no = 'INV-2'");
});

test('only an admin changes settings, and only through the function', async () => {
  await assert.rejects(save(ids.managerA, {}), /only admins/);
  await assert.rejects(save(ids.repA, {}), /only admins/);
  await assert.rejects(as(ids.adminA, "update companies set settings = '{}', tax_label = 'VAT'"), /permission denied/);
  // The name can still be changed directly.
  await as(ids.adminA, "update companies set name = 'Acme Traders Pvt Ltd'");
  assert.equal((await as(ids.adminA, 'select name from companies'))[0].name, 'Acme Traders Pvt Ltd');
});

test('settings are checked and cleaned before they are stored', async () => {
  await assert.rejects(save(ids.adminA, { lists: { visit_outcomes: [] } }), /visit outcomes needs at least 1/);
  await assert.rejects(save(ids.adminA, { lists: { lead_sources: ['Walk-in', 'walk-in'] } }), /"walk-in" is in lead sources twice/);
  await assert.rejects(save(ids.adminA, { lists: { payment_methods: ['Cash', 'Bitcoin'] } }), /only be Cash, Cheque/);
  await assert.rejects(save(ids.adminA, { lists: { lead_stage_names: { closed: 'x' } } }), /unknown lead stage/);
  await assert.rejects(
    save(ids.adminA, { custom_fields: { customers: [{ key: 'Bad Key', label: 'x', type: 'text' }] } }),
    /key "Bad Key" is not valid/,
  );
  await assert.rejects(
    save(ids.adminA, { custom_fields: { leads: [{ key: 'a', label: 'Size', type: 'dropdown', options: [] }] } }),
    /choices for "Size" needs at least 1/,
  );
  await assert.rejects(
    save(ids.adminA, { custom_fields: { leads: [{ key: 'a', label: 'A', type: 'colour' }] } }),
    /unknown type/,
  );
  await assert.rejects(save(ids.adminA, {}, 'SALES TAX 2026'), /12 characters/);

  const stored = await save(
    ids.adminA,
    {
      modules: { leads: true },
      lists: {
        customer_categories: ['  Kirana ', 'Medical', ''],
        lead_stage_names: { new: ' Fresh ', lost: '' },
        payment_methods: ['Cash', 'UPI'],
      },
      custom_fields: FIELDS,
      junk: 'ignored',
    },
    'VAT',
  );
  assert.deepEqual(stored.modules, { leads: true, orders: true, collections: true });
  assert.deepEqual(stored.rules, { collections_need_approval: true, visit_photo_required: false });
  assert.deepEqual(stored.lists.customer_categories, ['Kirana', 'Medical']);
  assert.deepEqual(stored.lists.lead_stage_names, { new: 'Fresh' });
  assert.equal(stored.lists.visit_outcomes.length, 7); // not sent: defaults kept
  assert.equal(stored.custom_fields.customers[1].required, false);
  assert.equal(stored.junk, undefined);
  const row = await settingsOf(ids.adminA);
  assert.equal(row.tax_label, 'VAT');
  assert.deepEqual(row.settings, stored);
  // Everyone in the company can read the settings; another company sees only its own.
  assert.equal((await settingsOf(ids.repA)).tax_label, 'VAT');
  assert.equal((await settingsOf(ids.repB)).tax_label, 'GST');
  assert.deepEqual((await settingsOf(ids.repB)).settings, {});
});

test('custom field values are type-checked; removed fields keep old values', async () => {
  const setCustom = (who, custom) =>
    as(who, 'update customers set custom = $2 where id = $1 returning custom', [ids.shop, JSON.stringify(custom)]).then(
      (r) => r[0].custom,
    );
  await assert.rejects(setCustom(ids.repA, { monthly_buy: 'lots' }), /"Monthly purchase" must be a number/);
  await assert.rejects(setCustom(ids.repA, { shop_size: 'Huge' }), /"Shop size" must be one of its choices/);
  await assert.rejects(setCustom(ids.repA, { since: '2026-02-30' }), /"Customer since" must be a date/);
  await assert.rejects(setCustom(ids.repA, { shop_size: ['Small'] }), /single value/);

  assert.deepEqual(await setCustom(ids.repA, { shop_size: 'Large', monthly_buy: '25000', since: '', made_up: 1 }), {
    shop_size: 'Large',
    monthly_buy: 25000,
  });

  // The admin removes "Monthly purchase": the value stays on the record when it is edited again.
  await save(ids.adminA, { custom_fields: { ...FIELDS, customers: FIELDS.customers.filter((f) => f.key !== 'monthly_buy') } });
  assert.deepEqual(await setCustom(ids.repA, { shop_size: 'Small', monthly_buy: 25000 }), {
    shop_size: 'Small',
    monthly_buy: 25000,
  });
  // A new customer can't carry values for fields that don't exist.
  const [c] = await as(ids.adminA, "insert into customers (name, custom) values ('New', '{\"monthly_buy\": 5}') returning custom");
  assert.deepEqual(c.custom, {});

  // Leads take custom values through save_lead; null keeps them.
  const lead = (await as(ids.repA, "select public.save_lead(null, 'Anil', p_custom => '{\"budget\": \"90000\"}') as id"))[0].id;
  await as(ids.repA, "select public.save_lead($1, 'Anil K')", [lead]);
  assert.deepEqual((await as(ids.repA, 'select custom from leads where id = $1', [lead]))[0].custom, { budget: 90000 });
  await assert.rejects(as(ids.repA, "select public.save_lead(null, 'B', p_custom => '{\"budget\": \"a lot\"}')"), /"Budget" must be a number/);
});

test('check-out follows the outcome list, the photo rule and visit custom fields', async () => {
  const checkIn = () => as(ids.repA, 'select public.check_in($1, 9.93, 76.26, 12) as id', [ids.shop]).then((r) => r[0].id);
  const checkOut = (v, outcome, photo = null, custom = null) =>
    as(ids.repA, 'select public.check_out($1, $2, null, $3, 9.93, 76.26, 8, $4)', [v, outcome, photo, custom && JSON.stringify(custom)]);

  const v = await checkIn();
  await assert.rejects(checkOut(v, 'Had chai'), /choose one of the visit outcomes/);
  await save(ids.adminA, {
    custom_fields: FIELDS,
    rules: { visit_photo_required: true },
    lists: { visit_outcomes: ['Order taken', 'Had chai'] },
  });
  await assert.rejects(checkOut(v, 'Had chai'), /a photo is required/);
  const photo = `${(await as(ids.repA, 'select company_id from profiles'))[0].company_id}/${ids.repA}/p.jpg`;
  await checkOut(v, 'Had chai', photo, { stock: ' Half full ' });
  const [row] = await as(ids.repA, 'select outcome, custom from visits where id = $1', [v]);
  assert.deepEqual(row, { outcome: 'Had chai', custom: { stock: 'Half full' } });
  // The old 7-word list no longer applies.
  const v2 = await checkIn();
  await assert.rejects(checkOut(v2, 'Shop closed', photo), /visit outcomes/);
  await checkOut(v2, 'Order taken', photo);
});

test('collections follow payment methods and the approval rule', async () => {
  const record = (bill, amount, method, ref = null) =>
    as(ids.repA, 'select public.record_collection($1, $2, $3, $4) as id', [bill, amount, method, ref]).then((r) => r[0].id);
  await save(ids.adminA, { lists: { payment_methods: ['Cash', 'UPI'] } });
  await assert.rejects(record(ids.bill1, 100, 'Cheque', 'CHQ-1'), /Cheque is not accepted/);

  const pending = await record(ids.bill1, 100, 'Cash');
  assert.equal((await as(ids.repA, 'select status from collections where id = $1', [pending]))[0].status, 'pending');

  await save(ids.adminA, { rules: { collections_need_approval: false }, lists: { payment_methods: ['Cash', 'UPI'] } });
  const auto = await record(ids.bill2, 200, 'UPI', 'UTR123');
  const [c] = await as(ids.repA, 'select status, review_note, reviewed_at from collections where id = $1', [auto]);
  assert.equal(c.status, 'approved');
  assert.equal(c.review_note, 'Approved automatically');
  assert.ok(c.reviewed_at);
  assert.equal(Number((await as(ids.adminA, 'select outstanding from bills where id = $1', [ids.bill2]))[0].outstanding), 300);
  // The amount can still not go over what is due (100 pending on INV-1 leaves 900).
  await assert.rejects(record(ids.bill1, 950, 'Cash'), /only 900.00 is still due/);
});

test('switched-off modules refuse new work but keep records readable', async () => {
  await save(ids.adminA, { modules: { leads: false, orders: false, collections: false } });
  await assert.rejects(
    as(ids.repA, 'select public.place_order($1, $2)', [ids.shop, JSON.stringify([{ product_id: ids.soap, qty: 1 }])]),
    /Orders are switched off/,
  );
  await assert.rejects(as(ids.repA, "select public.save_lead(null, 'X')"), /Leads are switched off/);
  await assert.rejects(as(ids.repA, 'select public.record_collection($1, 10, $2)', [ids.bill1, 'Cash']), /Collections are switched off/);
  const [{ n }] = await as(ids.repA, 'select count(*)::int as n from leads');
  assert.equal(n, 1);
  // Another company is not affected.
  await as(ids.repB, "select public.save_lead(null, 'Beta lead')");
  await save(ids.adminA, { modules: { leads: true, orders: true, collections: true } });
  await as(ids.repA, 'select public.place_order($1, $2)', [ids.shop, JSON.stringify([{ product_id: ids.soap, qty: 1 }])]);
});
