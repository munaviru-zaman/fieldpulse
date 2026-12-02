// Step 8 proof: reps book orders only for customers they can see, prices come from the database,
// managers move their reps' orders through the statuses, and companies never see each other's orders.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

import { createDb } from './db.mjs';

const ids = {};
let signUp, as, asService;

const place = (who, customer, items, visit = null, notes = null) =>
  as(who, 'select public.place_order($1, $2, $3, $4) as id', [customer, JSON.stringify(items), visit, notes]).then(
    (r) => r[0].id,
  );
const setStatus = (who, order, status, note = null) =>
  as(who, 'select public.set_order_status($1, $2, $3)', [order, status, note]);
const order = (who, id) => as(who, 'select * from orders where id = $1', [id]).then((r) => r[0]);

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

  const customer = async (who, name, assigned) =>
    (await as(who, 'insert into customers (name, assigned_to) values ($1, $2) returning id', [name, assigned]))[0].id;
  ids.sharma = await customer(ids.adminA, 'Sharma Stores', ids.repA);
  ids.patel = await customer(ids.adminA, 'Patel Medicals', ids.rep2A);
  ids.betaShop = await customer(ids.adminB, 'Beta Mart', ids.repB);

  const product = async (who, sku, price, tax, active = true) =>
    (
      await as(
        who,
        'insert into products (sku, name, unit, price, tax_rate, active) values ($1, $1, $2, $3, $4, $5) returning id',
        [sku, 'box', price, tax, active],
      )
    )[0].id;
  ids.soap = await product(ids.adminA, 'SOAP', 32.5, 18);
  ids.rice = await product(ids.adminA, 'RICE', 320, 5);
  ids.old = await product(ids.adminA, 'OLD', 10, 0, false);
  ids.betaSoap = await product(ids.adminB, 'BSOAP', 1, 0);
});

test('a rep places an order; prices, tax and totals come from the product list', async () => {
  const v = (await as(ids.repA, 'select public.check_in($1) as id', [ids.sharma]))[0].id;
  // The phone sends only products and quantities; a sneaky "price" is ignored.
  const id = await place(ids.repA, ids.sharma, [{ product_id: ids.soap, qty: 10, price: 1 }, { product_id: ids.rice, qty: 2 }], v, 'Deliver Friday');
  const o = await order(ids.repA, id);
  assert.equal(o.status, 'placed');
  assert.equal(o.rep_id, ids.repA);
  assert.equal(o.visit_id, v);
  assert.equal(o.order_no, 1);
  assert.equal(Number(o.subtotal), 965); // 10 × 32.50 + 2 × 320
  assert.equal(Number(o.tax_total), 90.5); // 58.50 + 32.00
  assert.equal(Number(o.total), 1055.5);

  const lines = await as(ids.repA, 'select name, qty, price, line_total from order_items where order_id = $1 order by position', [id]);
  assert.deepEqual(lines.map((l) => [l.name, Number(l.qty), Number(l.price), Number(l.line_total)]), [
    ['SOAP', 10, 32.5, 325],
    ['RICE', 2, 320, 640],
  ]);
  const events = await as(ids.repA, 'select status, by_user from order_events where order_id = $1', [id]);
  assert.deepEqual(events, [{ status: 'placed', by_user: ids.repA }]);
  ids.order1 = id;

  // Later price changes don't touch the order.
  await as(ids.adminA, 'update products set price = 99 where id = $1', [ids.soap]);
  assert.equal(Number((await order(ids.repA, id)).total), 1055.5);
  await as(ids.adminA, 'update products set price = 32.5 where id = $1', [ids.soap]);
});

test('order numbers count up per company', async () => {
  const second = await place(ids.repA, ids.sharma, [{ product_id: ids.soap, qty: 1 }]);
  assert.equal((await order(ids.repA, second)).order_no, 2);
  const beta = await place(ids.repB, ids.betaShop, [{ product_id: ids.betaSoap, qty: 1 }]);
  assert.equal((await order(ids.repB, beta)).order_no, 1);
  ids.order2 = second;
});

test('bad orders are refused and leave nothing behind', async () => {
  const count = async () => (await as(ids.adminA, 'select count(*)::int as n from orders'))[0].n;
  const before = await count();
  await assert.rejects(place(ids.repA, ids.sharma, []), /at least one product/);
  await assert.rejects(place(ids.repA, ids.sharma, [{ product_id: ids.old, qty: 1 }]), /line 1: product not found/);
  await assert.rejects(place(ids.repA, ids.sharma, [{ product_id: ids.soap, qty: 0 }]), /line 1: quantity/);
  await assert.rejects(place(ids.repA, ids.sharma, [{ product_id: ids.betaSoap, qty: 1 }]), /product not found/);
  await assert.rejects(place(ids.repA, ids.patel, [{ product_id: ids.soap, qty: 1 }]), /customer not found/);
  await assert.rejects(place(ids.repA, ids.betaShop, [{ product_id: ids.soap, qty: 1 }]), /customer not found/);
  assert.equal(await count(), before);
  await assert.rejects(
    as(ids.repA, "insert into orders (company_id, order_no, customer_id, rep_id, subtotal, tax_total, total) values (gen_random_uuid(), 9, $1, $2, 0, 0, 0)", [ids.sharma, ids.repA]),
    /permission denied/,
  );
  await assert.rejects(as(ids.repA, "update orders set total = 1"), /permission denied/);
  await assert.rejects(as(null, 'select public.place_order($1, $2)', [ids.sharma, '[]']), /permission denied/);
});

test('who sees which orders', async () => {
  await place(ids.rep2A, ids.patel, [{ product_id: ids.rice, qty: 1 }]);
  const reps = async (who) => [...new Set((await as(who, 'select rep_id from orders')).map((r) => r.rep_id))].sort();
  assert.deepEqual(await reps(ids.repA), [ids.repA]);
  assert.deepEqual(await reps(ids.managerA), [ids.repA]);
  assert.deepEqual(await reps(ids.manager2A), [ids.rep2A]);
  assert.deepEqual(await reps(ids.adminA), [ids.repA, ids.rep2A].sort());
  assert.deepEqual(await reps(ids.adminB), [ids.repB]);
  assert.equal((await as(ids.adminB, 'select 1 from order_items where order_id = $1', [ids.order1])).length, 0);
  assert.equal((await as(ids.rep2A, 'select 1 from order_events where order_id = $1', [ids.order1])).length, 0);
});

test("the rep's manager moves the order along; other managers and reps cannot", async () => {
  await assert.rejects(setStatus(ids.repA, ids.order1, 'confirmed'), /only a manager or admin/);
  await assert.rejects(setStatus(ids.manager2A, ids.order1, 'confirmed'), /order not found/);
  await assert.rejects(setStatus(ids.adminB, ids.order1, 'confirmed'), /order not found/);
  await assert.rejects(setStatus(ids.managerA, ids.order1, 'delivered'), /cannot change an order from placed to delivered/);

  await setStatus(ids.managerA, ids.order1, 'confirmed');
  await setStatus(ids.adminA, ids.order1, 'dispatched', 'Van 2');
  await setStatus(ids.managerA, ids.order1, 'delivered');
  await assert.rejects(setStatus(ids.managerA, ids.order1, 'cancelled', 'x'), /cannot change an order from delivered/);

  const events = await as(ids.repA, 'select status, note, by_user from order_events where order_id = $1 order by at, status', [ids.order1]);
  assert.deepEqual(events.map((e) => e.status).sort(), ['confirmed', 'delivered', 'dispatched', 'placed']);
  assert.equal(events.find((e) => e.status === 'dispatched').note, 'Van 2');
});

test('a rep can cancel their own order only while it is still placed, with a reason', async () => {
  await assert.rejects(setStatus(ids.repA, ids.order2, 'cancelled'), /give a reason/);
  await setStatus(ids.repA, ids.order2, 'cancelled', 'Customer changed mind');
  assert.equal((await order(ids.repA, ids.order2)).status, 'cancelled');
});

test('a customer with orders cannot be deleted', async () => {
  await assert.rejects(as(ids.adminA, 'delete from customers where id = $1', [ids.sharma]), /foreign key/);
});
