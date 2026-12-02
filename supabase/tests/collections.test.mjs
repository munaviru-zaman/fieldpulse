// Step 9 proof: admins import outstanding bills, reps record collections only on bills they can see,
// managers approve their own reps' collections, only approved money lowers the bill,
// and companies never see each other's bills or collections.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

import { createDb } from './db.mjs';

const ids = {};
let signUp, as, asService;

const importBills = (who, rows) =>
  as(who, 'select public.import_bills($1) as r', [JSON.stringify(rows)]).then((r) => r[0].r);
const record = (who, bill, amount, method = 'Cash', reference = null, extra = {}) =>
  as(who, 'select public.record_collection($1, $2, $3, $4, $5, $6, $7) as id', [
    bill,
    amount,
    method,
    reference,
    extra.notes ?? null,
    extra.attachment ?? null,
    extra.visit ?? null,
  ]).then((r) => r[0].id);
const review = (who, id, approve, note = null) =>
  as(who, 'select public.review_collection($1, $2, $3)', [id, approve, note]);
const bill = (who, no) => as(who, 'select * from bills where bill_no = $1', [no]).then((r) => r[0]);
const outstanding = async (no) => Number((await bill(ids.adminA, no)).outstanding);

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
  ids.manager2A = await invite(ids.adminA, 'meera@acme.test', 'manager');
  ids.repA = await invite(ids.adminA, 'ravi@acme.test', 'rep', ids.managerA);
  ids.rep2A = await invite(ids.adminA, 'rani@acme.test', 'rep', ids.manager2A);
  ids.repB = await invite(ids.adminB, 'bob@beta.test', 'rep');

  const customer = async (who, name, assigned, gstin = null) =>
    (
      await as(who, 'insert into customers (name, assigned_to, gstin) values ($1, $2, $3) returning id', [
        name,
        assigned,
        gstin,
      ])
    )[0].id;
  ids.sharma = await customer(ids.adminA, 'Sharma Stores', ids.repA, '32ABCDE1234F1Z5');
  ids.patel = await customer(ids.adminA, 'Patel Medicals', ids.rep2A);
  ids.twin1 = await customer(ids.adminA, 'Twin Mart', null);
  ids.twin2 = await customer(ids.adminA, 'Twin Mart', null);
  ids.betaShop = await customer(ids.adminB, 'Beta Mart', ids.repB);
});

test('an admin imports bills; rows that cannot be matched are reported, not guessed', async () => {
  const r = await importBills(ids.adminA, [
    { customer: ' sharma  stores ', bill_no: 'INV-1', bill_date: '2026-11-01', due_date: '2026-11-30', amount: 1200, outstanding: 800 },
    { customer: 'Anything', gstin: '32abcde1234f1z5', bill_no: 'INV-2', bill_date: '2026-11-05', amount: 500 },
    { customer: 'Patel Medicals', bill_no: 'INV-3', bill_date: '2026-11-07', amount: 300 },
    { customer: 'Patel Medicals', bill_no: 'INV-PAID', bill_date: '2026-11-07', amount: 300, outstanding: 0 },
    { customer: 'Twin Mart', bill_no: 'INV-4', bill_date: '2026-11-07', amount: 10 },
    { customer: 'Nobody', bill_no: 'INV-5', bill_date: '2026-11-07', amount: 10 },
    { customer: 'Sharma Stores', bill_no: 'INV-6', bill_date: 'not a date', amount: 10 },
    { customer: 'Sharma Stores', bill_no: 'INV-7', bill_date: '2026-11-07', amount: 10, outstanding: 20 },
  ]);
  assert.equal(r.added, 3);
  assert.equal(r.updated, 0);
  assert.deepEqual(
    r.errors.map((e) => e.row),
    [5, 6, 7, 8],
  );
  assert.match(r.errors[0].error, /more than one customer is called "Twin Mart"/);
  assert.match(r.errors[1].error, /no customer called "Nobody"/);
  assert.equal(await outstanding('INV-1'), 800);
  assert.equal(await outstanding('INV-2'), 500); // matched on GSTIN, outstanding defaults to the amount
  assert.equal((await bill(ids.adminA, 'INV-PAID')), undefined); // fully paid bills are not added

  // Re-importing updates the same bill.
  const again = await importBills(ids.adminA, [
    { customer: 'Sharma Stores', bill_no: 'INV-1', bill_date: '2026-11-01', amount: 1200, outstanding: 700 },
    { customer: 'Patel Medicals', bill_no: 'INV-1', bill_date: '2026-11-01', amount: 1200 },
  ]);
  assert.equal(again.updated, 1);
  assert.match(again.errors[0].error, /belongs to another customer/);
  assert.equal(await outstanding('INV-1'), 700);
});

test('only admins import bills, and nobody writes bills directly', async () => {
  for (const who of [ids.managerA, ids.repA]) {
    await assert.rejects(importBills(who, []), /only admins can import bills/);
  }
  await assert.rejects(
    as(ids.adminA, "insert into bills (company_id, customer_id, bill_no, bill_date, amount, outstanding) values ((select company_id from customers limit 1), $1, 'X', now(), 1, 1)", [ids.sharma]),
    /permission denied/,
  );
  await assert.rejects(as(ids.adminA, "update bills set outstanding = 0 where bill_no = 'INV-1'"), /permission denied/);
});

test('reps see bills only for their customers; other companies see none', async () => {
  const nos = async (who) => (await as(who, 'select bill_no from bills order by bill_no')).map((b) => b.bill_no);
  assert.deepEqual(await nos(ids.repA), ['INV-1', 'INV-2']);
  assert.deepEqual(await nos(ids.rep2A), ['INV-3']);
  assert.deepEqual(await nos(ids.managerA), ['INV-1', 'INV-2', 'INV-3']);
  assert.deepEqual(await nos(ids.adminB), []);
  assert.deepEqual(await nos(ids.repB), []);
});

test('a rep records a collection; it cannot exceed what is still due', async () => {
  const b1 = (await bill(ids.repA, 'INV-1')).id;
  ids.b1 = b1;
  ids.c1 = await record(ids.repA, b1, 500, 'Cheque', 'CHQ 112233', { notes: 'Post-dated Monday' });
  // 700 outstanding, 500 pending: only 200 more can be collected.
  await assert.rejects(record(ids.repA, b1, 250), /only 200.00 is still due on this bill/);
  ids.c2 = await record(ids.repA, b1, 200);
  assert.equal(await outstanding('INV-1'), 700); // nothing changes until approved

  await assert.rejects(record(ids.repA, (await bill(ids.repA, 'INV-2')).id, 10, 'UPI'), /payment reference/);
  await assert.rejects(record(ids.repA, (await bill(ids.repA, 'INV-2')).id, 0), /more than 0/);
  // A bill for someone else's customer, or another company's, is invisible.
  const inv3 = (await bill(ids.adminA, 'INV-3')).id;
  await assert.rejects(record(ids.repA, inv3, 10), /bill not found/);
  await assert.rejects(record(ids.repB, b1, 10), /bill not found/);
  // Proof photos must be in the rep's own folder.
  const company = (await as(ids.repA, 'select company_id from profiles where user_id = $1', [ids.repA]))[0].company_id;
  await assert.rejects(
    record(ids.repA, (await bill(ids.repA, 'INV-2')).id, 10, 'Cash', null, { attachment: `${company}/${ids.rep2A}/x.jpg` }),
    /own folder/,
  );
  const c = await as(ids.repA, 'select status, method, reference, rep_id, customer_id from collections where id = $1', [ids.c1]);
  assert.deepEqual(c, [{ status: 'pending', method: 'Cheque', reference: 'CHQ 112233', rep_id: ids.repA, customer_id: ids.sharma }]);
});

test('the rep\'s manager approves and rejects; approval lowers the bill', async () => {
  await assert.rejects(review(ids.repA, ids.c1, true), /only an admin or the rep's manager/);
  await assert.rejects(review(ids.manager2A, ids.c1, true), /collection not found/); // not their rep
  await assert.rejects(review(ids.adminB, ids.c1, true), /collection not found/);

  await review(ids.managerA, ids.c1, true);
  assert.equal(await outstanding('INV-1'), 200);
  await assert.rejects(review(ids.managerA, ids.c1, false, 'oops'), /already approved/);

  await assert.rejects(review(ids.managerA, ids.c2, false), /reason for rejecting/);
  await review(ids.managerA, ids.c2, false, 'Cash not received at office');
  assert.equal(await outstanding('INV-1'), 200);
  const rows = await as(ids.repA, 'select status, review_note, reviewed_by from collections order by created_at');
  assert.deepEqual(rows, [
    { status: 'approved', review_note: null, reviewed_by: ids.managerA },
    { status: 'rejected', review_note: 'Cash not received at office', reviewed_by: ids.managerA },
  ]);
  // The rejected money can be collected again.
  ids.c3 = await record(ids.repA, ids.b1, 200);
});

test('a manager cannot approve their own collection; an admin can approve anything', async () => {
  const own = await record(ids.managerA, ids.b1, 0, 'Cash').catch((e) => e);
  assert.match(String(own), /more than 0/);
  const inv2 = (await bill(ids.managerA, 'INV-2')).id;
  const mine = await record(ids.managerA, inv2, 100);
  await assert.rejects(review(ids.managerA, mine, true), /only an admin or the rep's manager/);
  await review(ids.adminA, mine, true);
  await review(ids.adminA, ids.c3, true);
  assert.equal(await outstanding('INV-1'), 0);
  assert.equal(await outstanding('INV-2'), 400);
  await assert.rejects(record(ids.repA, ids.b1, 1), /only 0.00 is still due/);
});

test('collections are visible to the rep, their manager and admin only', async () => {
  const count = async (who) => (await as(who, 'select count(*)::int as n from collections'))[0].n;
  assert.equal(await count(ids.repA), 3);
  assert.equal(await count(ids.managerA), 4); // Ravi's three + Manu's own
  assert.equal(await count(ids.manager2A), 0);
  assert.equal(await count(ids.rep2A), 0);
  assert.equal(await count(ids.adminA), 4);
  assert.equal(await count(ids.adminB), 0);
  await assert.rejects(as(ids.adminA, "update collections set status = 'approved'"), /permission denied/);
});

test('payment proof photos: upload to your own folder; the manager can open them', async () => {
  const company = (await as(ids.repA, 'select company_id from profiles where user_id = $1', [ids.repA]))[0].company_id;
  const mine = `${company}/${ids.repA}/proof.jpg`;
  await as(ids.repA, "insert into storage.objects (bucket_id, name) values ('collection-proofs', $1)", [mine]);
  await assert.rejects(
    as(ids.repA, "insert into storage.objects (bucket_id, name) values ('collection-proofs', $1)", [
      `${company}/${ids.rep2A}/proof.jpg`,
    ]),
    /row-level security/,
  );
  const sees = async (who) =>
    (await as(who, "select 1 from storage.objects where bucket_id = 'collection-proofs' and name = $1", [mine])).length === 1;
  assert.equal(await sees(ids.repA), true);
  assert.equal(await sees(ids.managerA), true);
  assert.equal(await sees(ids.manager2A), false);
  assert.equal(await sees(ids.adminB), false);
});
