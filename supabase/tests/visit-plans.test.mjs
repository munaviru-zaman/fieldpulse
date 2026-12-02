// Step 6 proof: managers plan only their own reps' days, reps see only their own plans
// (and can open the shops on them), and companies never see each other's plans.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

import { createDb } from './db.mjs';

const ids = {};
let signUp, as, asService;
const day = '2026-12-03';

const save = (who, rep, date, customers, note = null) =>
  as(who, 'select public.save_visit_plan($1, $2, $3, $4) as id', [rep, date, customers, note]).then((r) => r[0].id);

const route = (who, rep, date) =>
  as(
    who,
    `select c.name from visit_plan_items i
       join visit_plans p on p.id = i.plan_id
       join customers c on c.id = i.customer_id
      where p.rep_id = $1 and p.plan_date = $2
      order by i.sequence`,
    [rep, date],
  ).then((rows) => rows.map((r) => r.name));

before(async () => {
  let db;
  ({ db, signUp, as, asService } = await createDb());
  ids.adminA = await signUp('admin@acme.test', { company_name: 'Acme Traders', full_name: 'Asha' });
  ids.adminB = await signUp('admin@beta.test', { company_name: 'Beta Foods', full_name: 'Bala' });
  const invite = async (admin, email, role, manager = null) => {
    const id = await signUp(email);
    await asService('select public.invite_profile($1, $2, $3, $4, $5, $6)', [admin, id, email, email, role, manager]);
    return id;
  };
  ids.managerA = await invite(ids.adminA, 'manu@acme.test', 'manager');
  ids.manager2A = await invite(ids.adminA, 'meera@acme.test', 'manager');
  ids.repA = await invite(ids.adminA, 'ravi@acme.test', 'rep', ids.managerA);
  ids.rep2A = await invite(ids.adminA, 'rani@acme.test', 'rep', ids.manager2A);
  ids.repB = await invite(ids.adminB, 'bob@beta.test', 'rep');

  const addCustomer = async (who, name, assigned = null) =>
    (await as(who, 'insert into customers (name, assigned_to) values ($1, $2) returning id', [name, assigned]))[0].id;
  ids.sharma = await addCustomer(ids.adminA, 'Sharma Stores', ids.repA);
  ids.gupta = await addCustomer(ids.adminA, 'Gupta Traders'); // not assigned to anyone
  ids.patel = await addCustomer(ids.adminA, 'Patel Medicals', ids.rep2A);
  ids.betaShop = await addCustomer(ids.adminB, 'Beta Mart');
  assert.ok(db);
});

test("a manager plans their rep's day in order; the rep sees it as their route", async () => {
  const plan = await save(ids.managerA, ids.repA, day, [ids.gupta, ids.sharma], 'Collect cheque at Gupta');
  assert.ok(plan);
  assert.deepEqual(await route(ids.repA, ids.repA, day), ['Gupta Traders', 'Sharma Stores']);
  const [p] = await as(ids.repA, 'select created_by, note from visit_plans where id = $1', [plan]);
  assert.equal(p.created_by, ids.managerA);
  assert.equal(p.note, 'Collect cheque at Gupta');

  // Saving again replaces the list and keeps the same plan.
  assert.equal(await save(ids.managerA, ids.repA, day, [ids.sharma, ids.gupta]), plan);
  assert.deepEqual(await route(ids.repA, ids.repA, day), ['Sharma Stores', 'Gupta Traders']);
});

test('a rep can open shops on their route that are not assigned to them, but not edit them', async () => {
  const [g] = await as(ids.repA, 'select name from customers where id = $1', [ids.gupta]);
  assert.equal(g.name, 'Gupta Traders');
  assert.equal(
    (await as(ids.repA, "update customers set name = 'Hacked' where id = $1 returning id", [ids.gupta])).length,
    0,
  );
  // Shops on someone else's route stay hidden.
  assert.equal((await as(ids.repA, 'select 1 from customers where id = $1', [ids.patel])).length, 0);
});

test("a rep cannot see or change anyone else's plan, nor plan their own day", async () => {
  await save(ids.manager2A, ids.rep2A, day, [ids.patel]);
  assert.deepEqual(await route(ids.repA, ids.rep2A, day), []);
  assert.equal((await as(ids.repA, 'select 1 from visit_plans where rep_id = $1', [ids.rep2A])).length, 0);

  await assert.rejects(save(ids.repA, ids.repA, '2026-12-04', [ids.sharma]), /cannot plan visits/);
  await assert.rejects(
    as(ids.repA, 'insert into visit_plans (rep_id, plan_date) values ($1, $2)', [ids.repA, '2026-12-05']),
    /row-level security/,
  );
  const [plan] = await as(ids.repA, 'select id from visit_plans where rep_id = $1', [ids.repA]);
  assert.equal((await as(ids.repA, 'delete from visit_plan_items where plan_id = $1 returning id', [plan.id])).length, 0);
  assert.equal((await as(ids.repA, 'delete from visit_plans where id = $1 returning id', [plan.id])).length, 0);
});

test("managers see and plan only their own team; admins plan anyone's", async () => {
  await assert.rejects(save(ids.managerA, ids.rep2A, day, [ids.sharma]), /cannot plan visits/);
  assert.deepEqual(await route(ids.managerA, ids.rep2A, day), []);
  assert.deepEqual(await route(ids.manager2A, ids.rep2A, day), ['Patel Medicals']);

  await save(ids.adminA, ids.rep2A, '2026-12-04', [ids.patel, ids.gupta]);
  assert.deepEqual(await route(ids.adminA, ids.rep2A, '2026-12-04'), ['Patel Medicals', 'Gupta Traders']);
  const [{ n }] = await as(ids.adminA, 'select count(*)::int as n from visit_plans');
  assert.equal(n, 3);
});

test('plans are only for active reps, with each customer once', async () => {
  await assert.rejects(save(ids.adminA, ids.managerA, day, [ids.sharma]), /active field rep/);
  await assert.rejects(save(ids.managerA, ids.repA, day, [ids.sharma, ids.sharma]), /appears twice/);
  assert.deepEqual(await route(ids.repA, ids.repA, day), ['Sharma Stores', 'Gupta Traders']);
});

test('companies never see or use each other’s plans and customers', async () => {
  assert.equal((await as(ids.adminB, 'select 1 from visit_plans')).length, 0);
  assert.equal((await as(ids.adminB, 'select 1 from visit_plan_items')).length, 0);
  await assert.rejects(save(ids.adminB, ids.repA, day, [ids.betaShop]), /cannot plan visits/);
  // Company A cannot put company B's shop on its route (composite key).
  await assert.rejects(save(ids.managerA, ids.repA, day, [ids.betaShop]), /foreign key/);
  // ...and B's own plan cannot include A's customers.
  await assert.rejects(save(ids.adminB, ids.repB, day, [ids.sharma]), /foreign key/);
  assert.equal((await as(null, 'select 1 from visit_plans').catch(() => [])).length, 0);
  await assert.rejects(as(null, 'select public.save_visit_plan($1, $2, $3)', [ids.repA, day, []]), /permission denied/);
});

test('an empty list clears the day', async () => {
  assert.equal(await save(ids.managerA, ids.repA, day, []), null);
  assert.equal((await as(ids.repA, 'select 1 from visit_plans where plan_date = $1', [day])).length, 0);
  // Gupta is no longer on Ravi's route, so Ravi can no longer open it.
  assert.equal((await as(ids.repA, 'select 1 from customers where id = $1', [ids.gupta])).length, 0);
});
