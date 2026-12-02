// The ai-wording function's pure parts: the prompt never carries the phone number, replies are parsed
// defensively, drafts that invent or drop amounts/order numbers are thrown away, and cost is in rupees.
// (The Claude call itself needs a real API key; see docs/agents-setup.md.)
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { costInr, factsKept, parseDraft, userPrompt } from '../functions/ai-wording/draft.ts';

const facts = {
  summary: 'Visited Sharma Stores for 20 min. Outcome: Order taken. Order #12 for ₹2,360 (1 item). Still due: ₹3,500.',
  message: 'Hello Rakesh ji, thank you for your time today. We have noted your order #12 for ₹2,360 and will arrange delivery. Balance due on your account: ₹3,500.\n– Ravi, Acme Traders',
  customer_name: 'Sharma Stores',
  contact_name: 'Rakesh',
  outcome: 'Order taken',
  order_no: 12,
  order_total: 2360,
  collected: null,
  due: 3500,
};

test('the prompt carries the facts but never a phone number', () => {
  const p = userPrompt({ company: 'Acme Traders', rep: 'Ravi Kumar', facts });
  assert.match(p, /Sharma Stores/);
  assert.doesNotMatch(p, /phone|98450/);
});

test('replies are parsed defensively', () => {
  assert.deepEqual(parseDraft('{"summary": " a ", "message": "b"}'), { summary: 'a', message: 'b' });
  assert.equal(parseDraft('not json'), null);
  assert.equal(parseDraft('{"summary": "", "message": "b"}'), null);
  assert.equal(parseDraft('{"summary": 1, "message": "b"}'), null);
  assert.equal(parseDraft(JSON.stringify({ summary: 'a', message: 'x'.repeat(1501) })), null);
});

test('a draft must keep every amount and invent none', () => {
  const good = {
    summary: 'Ravi met Sharma Stores (20 min); order #12 for ₹2,360 taken; ₹3,500 still due.',
    message: 'Namaste Rakesh ji, thanks for meeting today. Your order #12 for ₹ 2,360 is noted and delivery will be arranged. Balance due: ₹3,500.\n– Ravi, Acme Traders',
  };
  assert.equal(factsKept(facts, good), true);
  assert.equal(factsKept(facts, { ...good, message: good.message.replace('₹3,500', '₹3,000') }), false); // changed
  assert.equal(factsKept(facts, { ...good, message: `${good.message} 10% off next time on ₹5,000+.` }), false); // invented
  assert.equal(factsKept(facts, { ...good, message: good.message.replace(' Balance due: ₹3,500.', '') }), false); // dropped
  assert.equal(factsKept(facts, { ...good, summary: good.summary.replace('#12', '#13') }), false);
});

test('cost is worked out in rupees', () => {
  // 1,000 input + 300 output tokens at $4/$20 per million = $0.01 -> ₹0.88 at 88/$.
  assert.equal(costInr(1000, 300, 88), 0.88);
});
