// Step 7 proof: people check in and out only for themselves, one shop at a time, with server times;
// managers see their reps' visits, reps see only their own, companies never see each other's,
// and visit photos stay inside the company folder rules.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

import { createDb } from './db.mjs';

const ids = {};
let db, signUp, as, asService;

const checkIn = (who, customer, lat = 9.93, lng = 76.26) =>
  as(who, 'select public.check_in($1, $2, $3, 12) as id', [customer, lat, lng]).then((r) => r[0].id);
const checkOut = (who, visit, outcome = 'Order taken', notes = null, photo = null) =>
  as(who, 'select public.check_out($1, $2, $3, $4, 9.931, 76.261, 8)', [visit, outcome, notes, photo]);
const visitsSeenBy = (who) => as(who, 'select id, rep_id from visits order by check_in_at');

before(async () => {
  ({ db, signUp, as, asService } = await createDb());
  ids.adminA = await signUp('admin@acme.test', { company_name: 'Acme Traders', full_name: 'Asha' });
  ids.adminB = await signUp('admin@beta.test', { company_name: 'Beta Foods', full_name: 'Bala' });
  ids.companyA = (await db.query('select company_id from profiles where user_id = $1', [ids.adminA])).rows[0].company_id;
  const invite = async (admin, email, role, manager = null) => {
    const id = await signUp(email);
    await asService('select public.invite_profile($1, $2, $3, $4, $5, $6)', [admin, id, email, email, role, manager]);
    return id;
  };
  ids.managerA = await invite(ids.adminA, 'manu@acme.test', 'manager');
  ids.manager2A = await invite(ids.adminA, 'meera@acme.test', 'manager');
  ids.repA = await invite(ids.adminA, 'ravi@acme.test', 'rep', ids.managerA);
  ids.rep2A = await invite(ids.adminA, 'rani@acme.test', 'rep', ids.manager2A);

  const add = async (who, name, assigned = null) =>
    (await as(who, 'insert into customers (name, assigned_to) values ($1, $2) returning id', [name, assigned]))[0].id;
  ids.sharma = await add(ids.adminA, 'Sharma Stores', ids.repA);
  ids.gupta = await add(ids.adminA, 'Gupta Traders');
  ids.patel = await add(ids.adminA, 'Patel Medicals', ids.rep2A);
  ids.betaShop = await add(ids.adminB, 'Beta Mart');
});

test('a rep checks in and out of their own shop; the server sets the times', async () => {
  const v = await checkIn(ids.repA, ids.sharma);
  const [open] = await as(ids.repA, 'select rep_id, check_in_at, check_out_at, check_in_lat from visits where id = $1', [v]);
  assert.equal(open.rep_id, ids.repA);
  assert.ok(open.check_in_at);
  assert.equal(open.check_out_at, null);
  assert.equal(open.check_in_lat, 9.93);

  await checkOut(ids.repA, v, 'Order taken', 'Wants more soap next week');
  const [done] = await as(ids.repA, 'select outcome, notes, check_out_at, check_out_lat from visits where id = $1', [v]);
  assert.equal(done.outcome, 'Order taken');
  assert.equal(done.notes, 'Wants more soap next week');
  assert.ok(done.check_out_at);
  await assert.rejects(checkOut(ids.repA, v), /no open visit/);
  ids.visitSharma = v;
});

test('one open visit at a time, and an outcome is required', async () => {
  const v = await checkIn(ids.repA, ids.sharma);
  await assert.rejects(checkIn(ids.repA, ids.sharma), /already checked in at Sharma Stores/);
  await assert.rejects(checkOut(ids.repA, v, '  '), /choose an outcome/);
  await checkOut(ids.repA, v, 'Shop closed');
});

test("a rep cannot visit shops they can't see, nor touch anyone else's visit", async () => {
  await assert.rejects(checkIn(ids.repA, ids.gupta), /customer not found/); // not assigned, not planned
  await assert.rejects(checkIn(ids.repA, ids.betaShop), /customer not found/);

  // Once Gupta is on Ravi's plan for today, he can check in there, and the visit links to the plan.
  const [{ today }] = await as(ids.adminA, "select (now() at time zone 'Asia/Kolkata')::date::text as today");
  await as(ids.managerA, 'select public.save_visit_plan($1, $2, $3)', [ids.repA, today, [ids.gupta]]);
  const v = await checkIn(ids.repA, ids.gupta);
  const [linked] = await as(ids.repA, 'select plan_item_id from visits where id = $1', [v]);
  assert.ok(linked.plan_item_id);

  await assert.rejects(checkOut(ids.rep2A, v), /no open visit/);
  await assert.rejects(checkOut(ids.managerA, v), /no open visit/);
  await checkOut(ids.repA, v, 'Payment collected');
});

test('visits cannot be written directly, only through check in/out', async () => {
  await assert.rejects(
    as(ids.repA, "insert into visits (company_id, rep_id, customer_id, check_in_at) values ($1, $2, $3, '2020-01-01')", [
      ids.companyA,
      ids.repA,
      ids.sharma,
    ]),
    /permission denied/,
  );
  await assert.rejects(as(ids.repA, "update visits set outcome = 'Faked'"), /permission denied/);
  await assert.rejects(as(ids.adminA, 'delete from visits'), /permission denied/);
  await assert.rejects(as(null, 'select public.check_in($1)', [ids.sharma]), /permission denied/);
});

test("managers see their reps' visits, reps only their own, admins all", async () => {
  const v2 = await checkIn(ids.rep2A, ids.patel);
  await checkOut(ids.rep2A, v2, 'Not interested');

  const reps = async (who) => [...new Set((await visitsSeenBy(who)).map((r) => r.rep_id))].sort();
  assert.deepEqual(await reps(ids.repA), [ids.repA]);
  assert.deepEqual(await reps(ids.rep2A), [ids.rep2A]);
  assert.deepEqual(await reps(ids.managerA), [ids.repA]);
  assert.deepEqual(await reps(ids.manager2A), [ids.rep2A]);
  assert.deepEqual(await reps(ids.adminA), [ids.repA, ids.rep2A].sort());
  assert.equal((await visitsSeenBy(ids.adminB)).length, 0);
  assert.equal((await as(null, 'select 1 from visits').catch(() => [])).length, 0);
});

test('a customer with visit history cannot be deleted', async () => {
  await assert.rejects(as(ids.adminA, 'delete from customers where id = $1', [ids.sharma]), /foreign key/);
});

test('photos: upload only to your own folder; managers and admins can open their reps’ photos', async () => {
  const mine = `${ids.companyA}/${ids.repA}/${ids.visitSharma}.jpg`;
  const put = (who, name) =>
    as(who, "insert into storage.objects (bucket_id, name) values ('visit-photos', $1) returning id", [name]);
  await put(ids.repA, mine);
  await assert.rejects(put(ids.repA, `${ids.companyA}/${ids.rep2A}/x.jpg`), /row-level security/);
  await assert.rejects(put(ids.adminB, `${ids.companyA}/${ids.adminB}/x.jpg`), /row-level security/);

  const sees = async (who) => (await as(who, 'select 1 from storage.objects where name = $1', [mine])).length === 1;
  assert.equal(await sees(ids.repA), true);
  assert.equal(await sees(ids.managerA), true);
  assert.equal(await sees(ids.adminA), true);
  assert.equal(await sees(ids.rep2A), false);
  assert.equal(await sees(ids.manager2A), false);
  assert.equal(await sees(ids.adminB), false);

  // Check-out only accepts a photo from the caller's own folder.
  const v = await checkIn(ids.repA, ids.sharma);
  await assert.rejects(checkOut(ids.repA, v, 'Order taken', null, `${ids.companyA}/${ids.rep2A}/x.jpg`), /photo must be/);
  await checkOut(ids.repA, v, 'Order taken', null, `${ids.companyA}/${ids.repA}/${v}.jpg`);
});
