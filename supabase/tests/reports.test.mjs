// Step 12 proof: the report and dashboard numbers add up, use the company's time zone,
// and follow the same visibility rules as the rest of the app.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

import { createDb } from './db.mjs';

const ids = {};
let signUp, as, asService, raw;

const report = (who, from, to, rep = null) =>
  as(who, 'select public.report($1, $2, $3) as r', [from, to, rep]).then((r) => r[0].r);
const stats = (who) => as(who, 'select public.dashboard_stats() as s').then((r) => r[0].s);
const names = (r) => r.by_rep.map((x) => x.rep_name);
const row = (r, name) => r.by_rep.find((x) => x.rep_name === name);

before(async () => {
  let db;
  ({ db, signUp, as, asService } = await createDb());
  // Seeds data with fixed timestamps, as the database owner.
  raw = (sql, params = []) => db.query(sql, params).then((r) => r.rows);
  ids.adminA = await signUp('admin@acme.test', { company_name: 'Acme Traders', full_name: 'Asha' });
  ids.adminB = await signUp('admin@beta.test', { company_name: 'Beta Foods', full_name: 'Bala' });
  const invite = async (admin, email, name, role, manager = null) => {
    const id = await signUp(email);
    await asService('select public.invite_profile($1, $2, $3, $4, $5, $6)', [admin, id, email, name, role, manager]);
    return id;
  };
  ids.managerA = await invite(ids.adminA, 'manu@acme.test', 'Manu', 'manager');
  ids.manager2A = await invite(ids.adminA, 'meera@acme.test', 'Meera', 'manager');
  ids.ravi = await invite(ids.adminA, 'ravi@acme.test', 'Ravi', 'rep', ids.managerA);
  ids.rani = await invite(ids.adminA, 'rani@acme.test', 'Rani', 'rep', ids.manager2A);
  ids.bob = await invite(ids.adminB, 'bob@beta.test', 'Bob', 'rep');
  [ids.companyA] = (await as(ids.adminA, 'select company_id from profiles where user_id = $1', [ids.adminA])).map((r) => r.company_id);
  [ids.companyB] = (await as(ids.adminB, 'select company_id from profiles where user_id = $1', [ids.adminB])).map((r) => r.company_id);

  const shop = async (who, name, rep) =>
    (await as(who, 'insert into customers (name, assigned_to) values ($1, $2) returning id', [name, rep]))[0].id;
  ids.sharma = await shop(ids.adminA, 'Sharma Stores', ids.ravi);
  ids.gupta = await shop(ids.adminA, 'Gupta Medicals', ids.ravi);
  ids.patel = await shop(ids.adminA, 'Patel Mart', ids.rani);
  ids.beta = await shop(ids.adminB, 'Beta Mart', ids.bob);
  [{ id: ids.soap }] = await as(ids.adminA, "insert into products (sku, name, unit, price, tax_rate) values ('S', 'Soap', 'box', 100, 0) returning id");

  // Visits on 1 Dec 2026 (India time). 20:00 UTC on 30 Nov is 01:30 on 1 Dec in India.
  const visit = (company, rep, customer, inAt, outAt, planItem = null) =>
    raw(
      'insert into visits (company_id, rep_id, customer_id, check_in_at, check_out_at, outcome, plan_item_id) values ($1, $2, $3, $4, $5, $6, $7)',
      [company, rep, customer, inAt, outAt, outAt ? 'Order taken' : null, planItem],
    );
  await as(ids.managerA, 'select public.save_visit_plan($1, $2, $3)', [ids.ravi, '2026-12-01', [ids.sharma, ids.gupta]]);
  const [{ id: item }] = await as(
    ids.managerA,
    'select i.id from visit_plan_items i join visit_plans p on p.id = i.plan_id where p.rep_id = $1 and i.customer_id = $2',
    [ids.ravi, ids.sharma],
  );
  await visit(ids.companyA, ids.ravi, ids.sharma, '2026-11-30T20:00:00Z', '2026-11-30T20:30:00Z', item);
  await visit(ids.companyA, ids.ravi, ids.sharma, '2026-12-01T06:00:00Z', '2026-12-01T06:15:00Z');
  await visit(ids.companyA, ids.ravi, ids.gupta, '2026-12-02T05:00:00Z', '2026-12-02T05:45:00Z');
  await visit(ids.companyA, ids.rani, ids.patel, '2026-12-01T05:00:00Z', '2026-12-01T05:10:00Z');
  await visit(ids.companyB, ids.bob, ids.beta, '2026-12-01T05:00:00Z', '2026-12-01T05:10:00Z');

  // Orders: two by Ravi (one cancelled), one by Rani; dated 1 Dec.
  const order = async (rep, customer, qty) =>
    (await as(rep, 'select public.place_order($1, $2) as id', [customer, JSON.stringify([{ product_id: ids.soap, qty }])]))[0].id;
  const o1 = await order(ids.ravi, ids.sharma, 10);
  const o2 = await order(ids.ravi, ids.gupta, 3);
  const o3 = await order(ids.rani, ids.patel, 5);
  await raw("update orders set created_at = '2026-12-01T07:00:00Z' where id = any($1)", [[o1, o2, o3]]);
  await raw("update orders set status = 'cancelled' where id = $1", [o2]);

  // Collections: Ravi collects 300 (approved) and 200 (pending) on 1 Dec.
  await as(ids.adminA, 'select public.import_bills($1)', [
    JSON.stringify([{ customer: 'Sharma Stores', bill_no: 'B1', bill_date: '2026-11-01', due_date: '2026-11-15', amount: 1000 }]),
  ]);
  const [{ id: bill }] = await as(ids.adminA, "select id from bills where bill_no = 'B1'");
  const c1 = (await as(ids.ravi, "select public.record_collection($1, 300, 'Cash') as id", [bill]))[0].id;
  const c2 = (await as(ids.ravi, "select public.record_collection($1, 200, 'Cash') as id", [bill]))[0].id;
  await as(ids.managerA, 'select public.review_collection($1, true)', [c1]);
  await raw("update collections set created_at = '2026-12-01T08:00:00Z' where id = any($1)", [[c1, c2]]);
});

test('the report adds up visits, time, orders and money per rep', async () => {
  const r = await report(ids.adminA, '2026-12-01', '2026-12-01');
  assert.deepEqual(names(r), ['Rani', 'Ravi']);
  assert.deepEqual(row(r, 'Ravi'), {
    rep_id: ids.ravi,
    rep_name: 'Ravi',
    planned: 2,
    planned_done: 1,
    visits: 2, // the 01:30 India-time visit counts on 1 Dec; the 2 Dec one does not
    shops: 1,
    minutes: 45,
    orders: 1, // the cancelled order is left out
    order_value: 1000,
    collected: 300,
    pending: 200,
  });
  assert.equal(row(r, 'Rani').orders, 1);
  assert.equal(row(r, 'Rani').minutes, 10);
});

test('the report splits by day in the company time zone', async () => {
  const r = await report(ids.adminA, '2026-11-30', '2026-12-02');
  assert.deepEqual(
    r.by_day.map((d) => [d.day, d.visits, d.orders, Number(d.order_value), Number(d.collected)]),
    [
      ['2026-11-30', 0, 0, 0, 0],
      ['2026-12-01', 3, 2, 1500, 300],
      ['2026-12-02', 1, 0, 0, 0],
    ],
  );
  assert.equal(row(r, 'Ravi').visits, 3);
});

test('each person sees only their own people in the report', async () => {
  const day = ['2026-12-01', '2026-12-01'];
  assert.deepEqual(names(await report(ids.managerA, ...day)), ['Ravi']);
  assert.deepEqual(names(await report(ids.manager2A, ...day)), ['Rani']);
  assert.deepEqual(names(await report(ids.ravi, ...day)), ['Ravi']);
  assert.deepEqual(names(await report(ids.adminB, ...day)), ['Bob']);
  // Asking for someone outside your team gives nothing, not their numbers.
  assert.deepEqual((await report(ids.managerA, ...day, ids.rani)).by_rep, []);
  assert.equal((await report(ids.managerA, ...day, ids.rani)).by_day[0].visits, 0);
  assert.equal((await report(ids.adminA, ...day, ids.rani)).by_rep[0].visits, 1);
  // Day totals follow the same rules.
  assert.equal((await report(ids.ravi, ...day)).by_day[0].visits, 2);
});

test('bad date ranges are refused', async () => {
  await assert.rejects(report(ids.adminA, '2026-12-02', '2026-12-01'), /start date on or before/);
  await assert.rejects(report(ids.adminA, '2025-01-01', '2026-12-01'), /one year at most/);
  await assert.rejects(as(null, "select public.report('2026-12-01', '2026-12-01')"), /permission denied/);
});

test('dashboard numbers follow the role', async () => {
  const admin = await stats(ids.adminA);
  assert.equal(admin.team_members, 4);
  assert.equal(admin.customers, 3);
  assert.equal(admin.collections_to_review, 1);
  assert.equal(Number(admin.outstanding), 700);
  assert.equal(admin.overdue_bills, 1);
  assert.equal(admin.orders_to_confirm, 2);

  const manager = await stats(ids.managerA);
  assert.equal(manager.collections_to_review, 1); // Ravi's pending 200
  assert.equal((await stats(ids.manager2A)).collections_to_review, 0);

  const rep = await stats(ids.ravi);
  assert.equal(rep.collections_to_review, 0);
  assert.equal(rep.customers, 2);
  assert.equal((await stats(ids.adminB)).customers, 1);
});
