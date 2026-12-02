// Step 10 proof: reps keep their own leads, managers see their team's, duplicates are caught,
// stage rules hold (deal value, lost reason, won only by converting), every change lands on the
// timeline, converting makes a customer, and companies never see each other's leads.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

import { createDb } from './db.mjs';

const ids = {};
let signUp, as, asService;

const save = (who, id, name, extra = {}) =>
  as(who, 'select public.save_lead($1, $2, $3, $4, $5, $6, $7, $8, $9) as id', [
    id,
    name,
    extra.business ?? null,
    extra.phone ?? null,
    extra.email ?? null,
    extra.city ?? null,
    extra.source ?? null,
    extra.notes ?? null,
    extra.owner ?? null,
  ]).then((r) => r[0].id);
const status = (who, lead, s, note = null) => as(who, 'select public.set_lead_status($1, $2, $3)', [lead, s, note]);
const deal = (who, lead, value, close = null) =>
  as(who, 'select public.set_lead_deal($1, $2, $3)', [lead, value, close]);
const activity = (who, lead, kind, body = null, next = null) =>
  as(who, 'select public.add_lead_activity($1, $2, $3, $4)', [lead, kind, body, next]);
const convert = (who, lead) => as(who, 'select public.convert_lead($1) as id', [lead]).then((r) => r[0].id);
const lead = (who, id) => as(who, 'select * from leads where id = $1', [id]).then((r) => r[0]);
const names = (who) => as(who, 'select name from leads order by name').then((r) => r.map((x) => x.name));
const timeline = (who, id) =>
  as(who, 'select kind, body, from_status, to_status from lead_activities where lead_id = $1 order by created_at, kind', [
    id,
  ]);
const inDays = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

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
  await as(ids.adminA, "insert into customers (name, phone) values ('Old Customer', '080-4000 1111')");
});

test('a rep adds a lead for themself; the timeline starts with "created"', async () => {
  ids.kumar = await save(ids.repA, null, 'Kumar', {
    business: 'Kumar Agencies',
    phone: '+91 98450 12345',
    source: 'Walk-in',
    owner: ids.rep2A, // ignored: a rep's new lead is always theirs
  });
  const l = await lead(ids.repA, ids.kumar);
  assert.equal(l.owner_id, ids.repA);
  assert.equal(l.status, 'new');
  assert.equal(l.created_by, ids.repA);
  assert.deepEqual(
    (await timeline(ids.repA, ids.kumar)).map((a) => a.kind),
    ['created'],
  );
  await assert.rejects(save(ids.repA, ids.kumar, 'Kumar', { owner: ids.rep2A }), /only give leads to yourself/);
  await save(ids.repA, ids.kumar, 'Kumar', { business: 'Kumar Agencies', phone: '+91 98450 12345' });
  assert.equal((await lead(ids.repA, ids.kumar)).owner_id, ids.repA); // no owner given: kept
  await assert.rejects(save(ids.repA, null, '  '), /add the person's name/);
});

test('each role sees only the leads it should, and other companies see none', async () => {
  ids.rani = await save(ids.rep2A, null, 'Rani lead');
  ids.unassigned = await save(ids.adminA, null, 'Walk-in nobody');
  ids.managerOwn = await save(ids.managerA, null, 'Manu own', { owner: ids.managerA });
  ids.beta = await save(ids.repB, null, 'Beta lead');

  assert.deepEqual(await names(ids.repA), ['Kumar']);
  assert.deepEqual(await names(ids.rep2A), ['Rani lead']);
  assert.deepEqual(await names(ids.managerA), ['Kumar', 'Manu own', 'Walk-in nobody']);
  assert.deepEqual(await names(ids.manager2A), ['Rani lead', 'Walk-in nobody']);
  assert.deepEqual(await names(ids.adminA), ['Kumar', 'Manu own', 'Rani lead', 'Walk-in nobody']);
  assert.deepEqual(await names(ids.adminB), ['Beta lead']);
  assert.deepEqual(await timeline(ids.adminB, ids.kumar), []);
  assert.deepEqual(await timeline(ids.rep2A, ids.kumar), []);

  // Nobody writes the tables directly.
  await assert.rejects(as(ids.adminA, "insert into leads (company_id, name) values ($1, 'x')", [ids.adminA]));
  await assert.rejects(as(ids.repA, "update leads set status = 'won' where id = $1", [ids.kumar]));
  await assert.rejects(as(ids.repA, "insert into lead_activities (company_id, lead_id, kind) values ($1, $2, 'note')", [ids.adminA, ids.kumar]));

  // Functions refuse leads the caller can't see.
  await assert.rejects(status(ids.rep2A, ids.kumar, 'contacted'), /lead not found/);
  await assert.rejects(convert(ids.adminB, ids.kumar), /lead not found/);
  await assert.rejects(activity(ids.manager2A, ids.kumar, 'note', 'hi'), /lead not found/);
});

test('managers assign within their team; admins assign anyone; assignment is logged', async () => {
  await assert.rejects(save(ids.managerA, ids.unassigned, 'Walk-in nobody', { owner: ids.rep2A }), /your own team/);
  await save(ids.managerA, ids.unassigned, 'Walk-in nobody', { owner: ids.repA });
  assert.equal((await lead(ids.repA, ids.unassigned)).owner_id, ids.repA);
  assert.equal(await lead(ids.manager2A, ids.unassigned), undefined); // no longer unassigned
  await save(ids.adminA, ids.unassigned, 'Walk-in nobody', { owner: ids.rep2A });
  const log = await timeline(ids.adminA, ids.unassigned);
  assert.deepEqual(
    log.filter((a) => a.kind === 'assigned').map((a) => a.body),
    ['ravi@acme.test', 'rani@acme.test'],
  );
  await assert.rejects(save(ids.adminA, ids.unassigned, 'Walk-in nobody', { owner: ids.repB }), /not an active member/);
});

test('the same phone on another open lead or a customer is refused', async () => {
  await assert.rejects(save(ids.repA, null, 'Kumar again', { phone: '9845012345' }), /the lead "Kumar" already has/);
  await assert.rejects(save(ids.rep2A, null, 'Kumar again', { phone: '09845012345' }), /another rep already has a lead/);
  await assert.rejects(save(ids.adminA, null, 'Old', { phone: '08040001111' }), /"Old Customer" is already a customer/);
  await assert.rejects(save(ids.repA, null, 'Old', { phone: '080 4000 1111' }), /a customer already has this phone/);
  // Editing a lead without changing its phone is fine; another company may have the same number.
  await save(ids.repA, ids.kumar, 'Kumar K', { business: 'Kumar Agencies', phone: '+91 98450 12345' });
  await save(ids.repB, null, 'Beta Kumar', { phone: '9845012345' });
});

test('stage rules: deal value before proposal, a reason for lost, won only by converting', async () => {
  await assert.rejects(status(ids.repA, ids.kumar, 'proposal'), /add the deal value first/);
  await assert.rejects(status(ids.repA, ids.kumar, 'won'), /convert the lead/);
  await assert.rejects(status(ids.repA, ids.kumar, 'lost'), /say why/);
  await assert.rejects(status(ids.repA, ids.kumar, 'maybe'), /unknown stage/);
  await assert.rejects(deal(ids.repA, ids.kumar, 0), /more than 0/);
  await assert.rejects(deal(ids.repA, ids.kumar, 5000, '2020-01-01'), /in the past/);

  await deal(ids.repA, ids.kumar, 125000);
  await status(ids.repA, ids.kumar, 'proposal');
  await status(ids.repA, ids.kumar, 'lost', 'Went with a cheaper supplier');
  let l = await lead(ids.repA, ids.kumar);
  assert.equal(l.status, 'lost');
  assert.equal(l.lost_reason, 'Went with a cheaper supplier');
  await assert.rejects(deal(ids.repA, ids.kumar, 1000), /closed/);
  await assert.rejects(convert(ids.repA, ids.kumar), /reopen the lead/);

  await status(ids.repA, ids.kumar, 'negotiation', 'They called back');
  l = await lead(ids.repA, ids.kumar);
  assert.equal(l.lost_reason, null);
  const log = await timeline(ids.repA, ids.kumar);
  assert.deepEqual(
    log.filter((a) => a.kind === 'status').map((a) => `${a.from_status}>${a.to_status}`),
    ['new>proposal', 'proposal>lost', 'lost>negotiation'],
  );
  assert.equal(log.find((a) => a.kind === 'deal').body, 'Deal value ₹1,25,000');
});

test('logging a call moves a new lead to contacted and sets the next follow-up', async () => {
  const id = await save(ids.repA, null, 'Follow me', { phone: '9000000001' });
  await assert.rejects(activity(ids.repA, id, 'note'), /write the note/);
  await assert.rejects(activity(ids.repA, id, 'call', null, '2020-01-01'), /in the past/);
  await assert.rejects(activity(ids.repA, id, 'email', 'x'), /unknown activity/);
  await activity(ids.repA, id, 'note', 'Saw their shop sign');
  assert.equal((await lead(ids.repA, id)).status, 'new');
  await activity(ids.repA, id, 'call', 'Asked for the price list', inDays(3));
  const l = await lead(ids.repA, id);
  assert.equal(l.status, 'contacted');
  assert.equal(l.next_follow_up.toISOString?.().slice(0, 10) ?? l.next_follow_up, inDays(3));
  // The manager can add to the rep's timeline too.
  await activity(ids.managerA, id, 'meeting', 'Joint visit with Ravi');
  assert.deepEqual(
    (await timeline(ids.managerA, id)).map((a) => a.kind).sort(),
    ['call', 'created', 'meeting', 'note', 'status'],
  );
});

test('converting makes a customer assigned to the owner, with the person as its contact', async () => {
  const custId = await convert(ids.repA, ids.kumar);
  const l = await lead(ids.repA, ids.kumar);
  assert.equal(l.status, 'won');
  assert.equal(l.converted_customer_id, custId);
  assert.equal(l.next_follow_up, null);

  const [c] = await as(ids.repA, 'select name, phone, assigned_to from customers where id = $1', [custId]);
  assert.deepEqual(c, { name: 'Kumar Agencies', phone: '+91 98450 12345', assigned_to: ids.repA });
  const contacts = await as(ids.repA, 'select name from contacts where customer_id = $1', [custId]);
  assert.deepEqual(contacts, [{ name: 'Kumar K' }]);
  assert.equal((await timeline(ids.repA, ids.kumar)).at(-1).kind, 'converted');

  await assert.rejects(convert(ids.repA, ids.kumar), /already a customer/);
  await assert.rejects(save(ids.repA, ids.kumar, 'Kumar'), /already a customer/);
  await assert.rejects(status(ids.repA, ids.kumar, 'new'), /already a customer/);
  // The converted phone now belongs to a customer, so a new lead with it is refused.
  await assert.rejects(save(ids.repA, null, 'Dup', { phone: '9845012345' }), /"Kumar Agencies" is already a customer/);
  // A lead without a business becomes a customer under the person's name, with no extra contact.
  const solo = await convert(ids.managerA, ids.managerOwn);
  const [c2] = await as(ids.managerA, 'select name, assigned_to from customers where id = $1', [solo]);
  assert.deepEqual(c2, { name: 'Manu own', assigned_to: ids.managerA });
  assert.deepEqual(await as(ids.managerA, 'select 1 from contacts where customer_id = $1', [solo]), []);
});
