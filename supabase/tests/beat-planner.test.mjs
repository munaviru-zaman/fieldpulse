// Step 16 proof: the planner picks the right shops for the right reasons, puts them in route order,
// respects max stops and the on/off switch; only the rep's manager or an admin approves, edits or rejects;
// an approved list becomes the real visit plan; the nightly run covers every company; B never sees A.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

import { createDb } from './db.mjs';

const ids = {};
let db, signUp, as, asService;
const sys = (sql, params = []) => db.query(sql, params).then((r) => r.rows);
const istToday = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const TODAY = istToday();
const TOMORROW = addDays(TODAY, 1);
const ago = (days) => new Date(Date.parse(`${TOMORROW}T06:00:00Z`) - days * 864e5).toISOString();

const run = (who, date = TOMORROW) => as(who, 'select public.run_beat_planner($1) as r', [date]).then((r) => r[0].r);
const plans = (who) =>
  as(who, "select * from agent_suggestions where kind = 'beat_plan' order by created_at, rep_id");
const decide = (who, id, approve, customers = null, note = null) =>
  as(who, 'select public.decide_plan($1, $2, $3, $4)', [id, approve, customers, note]);
const names = (p) => p.payload.stops.map((s) => s.name);

before(async () => {
  ({ db, signUp, as, asService } = await createDb());
  const invite = async (admin, email, name, role, manager = null) => {
    const id = await signUp(email);
    await asService('select public.invite_profile($1, $2, $3, $4, $5, $6)', [admin, id, email, name, role, manager]);
    return id;
  };
  ids.adminA = await signUp('admin@acme.test', { company_name: 'Acme Traders', full_name: 'Asha' });
  ids.manu = await invite(ids.adminA, 'manu@acme.test', 'Manu', 'manager');
  ids.meera = await invite(ids.adminA, 'meera@acme.test', 'Meera', 'manager');
  ids.ravi = await invite(ids.adminA, 'ravi@acme.test', 'Ravi', 'rep', ids.manu);
  ids.rani = await invite(ids.adminA, 'rani@acme.test', 'Rani', 'rep', ids.meera);
  ids.adminB = await signUp('admin@beta.test', { company_name: 'Beta Foods', full_name: 'Bala' });
  ids.bob = await invite(ids.adminB, 'bob@beta.test', 'Bob', 'rep');
  [{ company_id: ids.companyA }] = await sys('select company_id from profiles where user_id = $1', [ids.adminA]);

  // Ravi's shops, on a line going east: Overdue (0.00), Stale (0.01), Reorder (0.02), Never (0.03).
  const shop = async (name, rep, lng = null, active = true, admin = ids.adminA) =>
    (
      await as(admin, 'insert into customers (name, assigned_to, lat, lng, active) values ($1, $2, $3, $4, $5) returning id', [
        name,
        rep,
        lng === null ? null : 10,
        lng === null ? null : 76 + lng,
        active,
      ])
    )[0].id;
  ids.overdue = await shop('Overdue Mart', ids.ravi, 0.0);
  ids.stale = await shop('Stale Stores', ids.ravi, 0.01);
  ids.reorder = await shop('Reorder Agency', ids.ravi, 0.02);
  ids.never = await shop('Never Visited', ids.ravi, 0.03);
  ids.follow = await shop('Follow Up Traders', ids.ravi); // no pin: goes last
  ids.fresh = await shop('Fresh Visit', ids.ravi, 0.04);
  ids.yesterday = await shop('Seen Yesterday', ids.ravi, 0.05);
  ids.closed = await shop('Closed Shop', ids.ravi, 0.06, false);
  ids.raniShop = await shop('Rani Shop', ids.rani, 0.1);
  ids.betaShop = await shop('Beta Mart', ids.bob, null, true, ids.adminB);

  const visit = (customer, daysAgo, outcome = 'Order taken', rep = ids.ravi) =>
    sys(
      'insert into visits (company_id, rep_id, customer_id, check_in_at, check_out_at, outcome) values ($1, $2, $3, $4, $4, $5)',
      [ids.companyA, rep, customer, ago(daysAgo), outcome],
    );
  await visit(ids.overdue, 5);
  await visit(ids.stale, 20);
  await visit(ids.reorder, 6);
  await visit(ids.follow, 5, 'Follow-up needed');
  await visit(ids.fresh, 3);
  await visit(ids.yesterday, 1);
  await visit(ids.raniShop, 30, 'Order taken', ids.rani);

  // Reorder Agency orders every 20 days; last order 20 days ago.
  const [{ id: soap }] = await as(ids.adminA, "insert into products (sku, name, unit, price, tax_rate) values ('S', 'Soap', 'box', 100, 0) returning id");
  for (const days of [40, 20]) {
    const [{ id }] = await as(ids.ravi, 'select public.place_order($1, $2) as id', [ids.reorder, JSON.stringify([{ product_id: soap, qty: 1 }])]);
    await sys('update orders set created_at = $2 where id = $1', [id, ago(days)]);
  }
  // Overdue Mart owes ₹4,000, due 30 days before tomorrow; Seen Yesterday owes too but was just visited.
  await as(ids.adminA, 'select public.import_bills($1)', [
    JSON.stringify([
      { customer: 'Overdue Mart', bill_no: 'B1', bill_date: addDays(TOMORROW, -60), due_date: addDays(TOMORROW, -30), amount: 4000 },
      { customer: 'Seen Yesterday', bill_no: 'B2', bill_date: addDays(TOMORROW, -60), due_date: addDays(TOMORROW, -30), amount: 900 },
    ]),
  ]);
});

test("a manager's run suggests the right shops, with reasons, in route order", async () => {
  await assert.rejects(run(ids.ravi), /only admins and managers/);
  assert.deepEqual(await run(ids.manu), { created: 1, reps: 1 }); // only Manu's rep
  const [p] = await plans(ids.manu);
  assert.equal(p.rep_id, ids.ravi);
  assert.equal(p.for_date.toISOString?.().slice(0, 10) ?? p.for_date, TOMORROW);
  assert.equal(p.status, 'pending');
  // Most urgent pinned shop first, then nearest each time; the unpinned shop last.
  assert.deepEqual(names(p), ['Overdue Mart', 'Stale Stores', 'Reorder Agency', 'Never Visited', 'Follow Up Traders']);
  const why = Object.fromEntries(p.payload.stops.map((s) => [s.name, s.reasons]));
  assert.deepEqual(why['Overdue Mart'], ['₹4,000 overdue (30 days)']);
  assert.deepEqual(why['Stale Stores'], ['Not visited for 20 days']);
  assert.deepEqual(why['Reorder Agency'], ['Usually orders every 20 days; last order 20 days ago']);
  assert.deepEqual(why['Never Visited'], ['Never visited']);
  assert.deepEqual(why['Follow Up Traders'], ['Follow-up from the last visit']);
  assert.equal(p.payload.replaces_plan, false);
});

test('who sees and decides plans', async () => {
  const [p] = await plans(ids.ravi); // the rep can see their suggested day
  assert.ok(p);
  assert.equal((await plans(ids.meera)).length, 0);
  assert.equal((await plans(ids.adminB)).length, 0);
  await assert.rejects(decide(ids.ravi, p.id, true), /plan not found/); // not their own
  await assert.rejects(decide(ids.meera, p.id, true), /plan not found/); // not her team
  await assert.rejects(decide(ids.manu, p.id, true, []), /at least one shop/);
  await assert.rejects(decide(ids.manu, p.id, true, [ids.closed]), /not an active customer/);
});

test('approving with edits writes the real plan in the chosen order', async () => {
  const [p] = await plans(ids.manu);
  await decide(ids.manu, p.id, true, [ids.never, ids.overdue], 'Short day: van service');
  const items = await as(
    ids.ravi,
    `select c.name from visit_plans vp join visit_plan_items i on i.plan_id = vp.id join customers c on c.id = i.customer_id
     where vp.rep_id = $1 and vp.plan_date = $2 order by i.sequence`,
    [ids.ravi, TOMORROW],
  );
  assert.deepEqual(items.map((r) => r.name), ['Never Visited', 'Overdue Mart']);
  const [after] = await plans(ids.manu);
  assert.equal(after.status, 'approved');
  assert.equal(after.payload.edited, true);
  assert.equal(after.note, 'Short day: van service');
  await assert.rejects(decide(ids.manu, p.id, false), /already approved/);
  const actions = (await as(ids.adminA, 'select action, actor_kind from audit_log order by id')).map((r) => `${r.actor_kind}:${r.action}`);
  assert.deepEqual(actions, ['agent:beat_planner_run', 'user:plan_approved']);
});

test('a new run replaces a pending plan, marks an existing plan, and can be rejected', async () => {
  await run(ids.manu);
  await run(ids.manu); // the second run replaces the first pending one
  const pending = (await plans(ids.manu)).filter((p) => p.status === 'pending');
  assert.equal(pending.length, 1);
  assert.equal(pending[0].payload.replaces_plan, true);
  await decide(ids.manu, pending[0].id, false, null, 'Plan is fine as it is');
  assert.equal((await plans(ids.manu)).filter((p) => p.status === 'rejected').length, 1);
});

test('max stops, date range and the on/off switch are respected', async () => {
  await as(ids.adminA, "select public.save_agent_setting('beat_planner', true, '{\"max_stops\": 2, \"revisit_days\": 14}')");
  await run(ids.adminA); // admin plans for every rep
  const pending = (await plans(ids.adminA)).filter((p) => p.status === 'pending');
  const ravi = pending.find((p) => p.rep_id === ids.ravi);
  assert.equal(ravi.payload.stops.length, 2);
  assert.deepEqual(names(ravi).sort(), ['Never Visited', 'Overdue Mart']); // the two most urgent
  assert.ok(pending.find((p) => p.rep_id === ids.rani)); // Rani's shop: not visited for 30 days

  await assert.rejects(run(ids.manu, addDays(TODAY, -1)), /up to 7 days ahead/);
  await assert.rejects(run(ids.manu, addDays(TODAY, 8)), /up to 7 days ahead/);
  await as(ids.adminA, "select public.save_agent_setting('beat_planner', false, '{}')");
  await assert.rejects(run(ids.manu), /switched off/);
});

test('the nightly run is for the scheduler only and covers companies with the planner on', async () => {
  await assert.rejects(as(ids.adminA, 'select public.run_nightly_beat_planner()'), /permission denied/);
  const r = (await sys('select public.run_nightly_beat_planner() as r'))[0].r;
  assert.equal(r.created, 1); // company A has it off now; Beta's rep gets one
  const [beta] = await plans(ids.adminB);
  assert.equal(beta.rep_id, ids.bob);
  assert.deepEqual(names(beta), ['Beta Mart']);
  assert.equal((await as(ids.adminB, 'select trigger from agent_runs'))[0].trigger, 'schedule');
});
