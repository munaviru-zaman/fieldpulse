// Steps 14-15 proof: assistant settings are admin-only and checked; a rep checking out gets a
// follow-up draft built from that visit's facts; only the rep decides it; nothing is "sent" without
// them; AI wording is off by default, respects the monthly limit, and only the server may write it;
// other companies see nothing.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

import { createDb } from './db.mjs';

const ids = {};
let db, signUp, as, asService;
const sys = (sql, params = []) => db.query(sql, params).then((r) => r.rows);
const overview = (who) => as(who, 'select public.agent_overview() as o').then((r) => r[0].o);
const setAgent = (who, agent, enabled, options = {}) =>
  as(who, 'select public.save_agent_setting($1, $2, $3) as s', [agent, enabled, JSON.stringify(options)]).then((r) => r[0].s);
const followups = (who) =>
  as(who, "select * from agent_suggestions where kind = 'visit_followup' order by created_at");
const decide = (who, id, decision, message = null) =>
  as(who, 'select public.decide_followup($1, $2, $3)', [id, decision, message]);

async function visitWith({ rep, shop, order = null, collect = null, outcome = 'Order taken', notes = null }) {
  const [{ id: v }] = await as(rep, 'select public.check_in($1, 9.93, 76.26, 10) as id', [shop]);
  if (order) await as(rep, 'select public.place_order($1, $2, $3)', [shop, JSON.stringify(order), v]);
  if (collect) {
    await as(rep, 'select public.record_collection($1, $2, $3, $4, null, null, $5)', [
      collect.bill,
      collect.amount,
      collect.method,
      collect.reference ?? null,
      v,
    ]);
  }
  await as(rep, 'select public.check_out($1, $2, $3)', [v, outcome, notes]);
  return v;
}

before(async () => {
  ({ db, signUp, as, asService } = await createDb());
  const invite = async (admin, email, name, role, manager = null) => {
    const id = await signUp(email);
    await asService('select public.invite_profile($1, $2, $3, $4, $5, $6)', [admin, id, email, name, role, manager]);
    return id;
  };
  ids.adminA = await signUp('admin@acme.test', { company_name: 'Acme Traders', full_name: 'Asha' });
  ids.managerA = await invite(ids.adminA, 'manu@acme.test', 'Manu Nair', 'manager');
  ids.ravi = await invite(ids.adminA, 'ravi@acme.test', 'Ravi Kumar', 'rep', ids.managerA);
  ids.rani = await invite(ids.adminA, 'rani@acme.test', 'Rani', 'rep');
  ids.adminB = await signUp('admin@beta.test', { company_name: 'Beta Foods', full_name: 'Bala' });

  [{ id: ids.sharma }] = await as(ids.adminA, "insert into customers (name, phone, assigned_to) values ('Sharma Stores', '98450 11111', $1) returning id", [ids.ravi]);
  await as(ids.adminA, "insert into contacts (customer_id, name) values ($1, 'Rakesh')", [ids.sharma]);
  [{ id: ids.gupta }] = await as(ids.adminA, "insert into customers (name, assigned_to) values ('Gupta Medicals', $1) returning id", [ids.ravi]);
  [{ id: ids.soap }] = await as(ids.adminA, "insert into products (sku, name, unit, price, tax_rate) values ('S1', 'Soap', 'box', 1000, 18) returning id");
  await as(ids.adminA, 'select public.import_bills($1)', [
    JSON.stringify([{ customer: 'Sharma Stores', bill_no: 'B1', bill_date: '2026-11-01', amount: 5000 }]),
  ]);
  [{ id: ids.bill }] = await as(ids.adminA, "select id from bills where bill_no = 'B1'");
});

test('assistant settings: defaults, admin-only, checked, audited', async () => {
  const o = await overview(ids.ravi);
  assert.equal(o.visit_followup.enabled, true);
  assert.equal(o.beat_planner.enabled, true);
  assert.deepEqual(o.beat_planner.options, { max_stops: 8, revisit_days: 14 });
  assert.equal(o.ai_wording.enabled, false);
  assert.equal(Number(o.ai_wording.spent_this_month), 0);

  await assert.rejects(setAgent(ids.managerA, 'beat_planner', false), /only admins/);
  await assert.rejects(setAgent(ids.adminA, 'beat_planner', true, { max_stops: 0 }), /between 1 and 30/);
  await assert.rejects(setAgent(ids.adminA, 'ai_wording', true, { monthly_cap_inr: -1 }), /monthly limit/);
  await assert.rejects(setAgent(ids.adminA, 'spy', true), /unknown assistant/);
  const s = await setAgent(ids.adminA, 'beat_planner', true, { max_stops: 6, revisit_days: 10, junk: 1 });
  assert.deepEqual(s.options, { max_stops: 6, revisit_days: 10 });
  await assert.rejects(as(ids.adminA, "insert into agent_settings (company_id, agent, enabled) values ($1, 'ai_wording', true)", [ids.adminA]), /permission denied/);

  const log = await as(ids.adminA, 'select action, actor_kind from audit_log');
  assert.deepEqual(log, [{ action: 'assistant_settings_changed', actor_kind: 'user' }]);
  assert.deepEqual(await as(ids.managerA, 'select * from audit_log'), []); // admins only
  assert.equal((await overview(ids.adminB)).beat_planner.options.max_stops, 8); // B unaffected
});

test('checking out drafts a summary and a WhatsApp message from the visit facts', async () => {
  const v = await visitWith({
    rep: ids.ravi,
    shop: ids.sharma,
    order: [{ product_id: ids.soap, qty: 2 }],
    collect: { bill: ids.bill, amount: 1500, method: 'Cash' },
    notes: 'Wants a new display stand',
  });
  const [f] = await followups(ids.ravi);
  assert.equal(f.visit_id, v);
  assert.equal(f.status, 'pending');
  assert.equal(f.ai_written, false);
  assert.match(f.payload.summary, /^Visited Sharma Stores for \d+ min\. Outcome: Order taken\. Order #1 for ₹2,360 \(1 item\)\. Collected ₹1,500 by Cash, waiting for approval\. Still due: ₹3,500\. Notes: Wants a new display stand$/);
  assert.equal(
    f.payload.message,
    'Hello Rakesh ji, thank you for your time today. We have noted your order #1 for ₹2,360 and will arrange delivery. Received ₹1,500 by Cash, thank you. Balance due on your account: ₹3,500.\n– Ravi, Acme Traders',
  );
  assert.equal(f.payload.phone, '98450 11111');
  const runs = await as(ids.managerA, "select agent, status, items from agent_runs where agent = 'visit_followup'");
  assert.deepEqual(runs, [{ agent: 'visit_followup', status: 'ok', items: 1 }]);
});

test('a visit with nothing sold still gets a short, polite draft', async () => {
  await visitWith({ rep: ids.ravi, shop: ids.gupta, outcome: 'Follow-up needed' });
  const f = (await followups(ids.ravi)).at(-1);
  assert.equal(
    f.payload.message,
    'Hello Gupta Medicals, thank you for your time today. I will get back to you with the details we discussed.\n– Ravi, Acme Traders',
  );
  assert.equal(f.payload.summary, f.payload.summary.replace(/Order|Collected|due/, '')); // no money lines
});

test('only the rep decides; sending records the exact text; decisions are final and audited', async () => {
  const [f, g] = await followups(ids.ravi);
  await assert.rejects(decide(ids.managerA, f.id, 'sent', 'x'), /follow-up not found/);
  await assert.rejects(decide(ids.rani, f.id, 'sent', 'x'), /follow-up not found/);
  await assert.rejects(decide(ids.ravi, f.id, 'approved'), /choose send or skip/);
  await assert.rejects(decide(ids.ravi, f.id, 'sent', '  '), /1 to 1500/);
  await decide(ids.ravi, f.id, 'sent', 'Hello Rakesh ji, thanks! Order #1 noted.');
  await decide(ids.ravi, g.id, 'rejected');
  await assert.rejects(decide(ids.ravi, f.id, 'rejected'), /already sent/);

  const [sent] = await as(ids.managerA, 'select status, payload, decided_by from agent_suggestions where id = $1', [f.id]);
  assert.equal(sent.status, 'sent');
  assert.equal(sent.payload.sent_message, 'Hello Rakesh ji, thanks! Order #1 noted.');
  assert.equal(sent.payload.edited, true);
  assert.equal(sent.decided_by, ids.ravi);
  const actions = (await as(ids.adminA, 'select action from audit_log order by id')).map((r) => r.action);
  assert.deepEqual(actions.filter((a) => a.startsWith('followup_')), ['followup_drafted', 'followup_drafted', 'followup_sent', 'followup_rejected']);
});

test('who sees follow-ups: the rep, their manager, admins; never other companies', async () => {
  assert.equal((await followups(ids.ravi)).length, 2);
  assert.equal((await followups(ids.managerA)).length, 2);
  assert.equal((await followups(ids.adminA)).length, 2);
  assert.equal((await followups(ids.rani)).length, 0);
  assert.equal((await followups(ids.adminB)).length, 0);
  assert.deepEqual(await as(ids.ravi, 'select * from agent_runs'), []); // runs: admins and managers
  assert.deepEqual(await as(ids.adminB, 'select * from agent_runs'), []);
});

test('switching the follow-up assistant off stops new drafts', async () => {
  await setAgent(ids.adminA, 'visit_followup', false);
  await visitWith({ rep: ids.ravi, shop: ids.gupta });
  assert.equal((await followups(ids.ravi)).length, 2);
  await setAgent(ids.adminA, 'visit_followup', true);
});

test('AI wording: off by default, capped monthly, written only by the server function', async () => {
  await visitWith({ rep: ids.ravi, shop: ids.gupta, outcome: 'Order taken' });
  const f = (await followups(ids.ravi)).at(-1);
  const input = (id, who = ids.ravi) => as(who, 'select public.ai_followup_input($1) as i', [id]).then((r) => r[0].i);

  assert.deepEqual(await input(f.id), { allowed: false, reason: 'AI wording is off' });
  await setAgent(ids.adminA, 'ai_wording', true, { monthly_cap_inr: 1 });
  const ok = await input(f.id);
  assert.equal(ok.allowed, true);
  assert.equal(ok.company, 'Acme Traders');
  assert.equal(ok.facts.phone, undefined); // the shop's phone number never goes to the AI
  await assert.rejects(input(f.id, ids.managerA), /follow-up not found/);

  // Only the service role may write the AI text.
  await assert.rejects(as(ids.ravi, "select public.set_ai_draft($1, 's', 'm', 1, 1, 0)", [f.id]), /permission denied/);
  await sys('select public.set_ai_draft($1, $2, $3, 900, 200, 1.2)', [f.id, 'AI summary', 'AI message']);
  const [after] = await as(ids.ravi, 'select ai_written, payload from agent_suggestions where id = $1', [f.id]);
  assert.equal(after.ai_written, true);
  assert.equal(after.payload.message, 'AI message');
  assert.match(after.payload.template_message, /^Hello Gupta Medicals/);
  assert.deepEqual(await input(f.id), { allowed: false, reason: 'already done' });

  // ₹1.20 spent against a ₹1 cap: the next draft stays template-only.
  await visitWith({ rep: ids.ravi, shop: ids.gupta });
  const next = (await followups(ids.ravi)).at(-1);
  assert.deepEqual(await input(next.id), { allowed: false, reason: 'monthly AI limit reached' });
  assert.equal(Number((await overview(ids.adminA)).ai_wording.spent_this_month), 1.2);

  // A thrown-away AI draft still counts its cost, and leaves the template untouched.
  await sys('select public.set_ai_draft($1, null, null, 500, 100, 0.4)', [next.id]);
  const [kept] = await as(ids.ravi, 'select ai_written, payload from agent_suggestions where id = $1', [next.id]);
  assert.equal(kept.ai_written, false);
  assert.match(kept.payload.message, /^Hello Gupta Medicals/);
  assert.equal(Number((await overview(ids.adminA)).ai_wording.spent_this_month), 1.6);
  const [run] = await as(ids.adminA, "select status, summary from agent_runs where agent = 'ai_wording' order by started_at desc limit 1");
  assert.deepEqual(run, { status: 'skipped', summary: 'AI draft discarded; template kept' });
});
