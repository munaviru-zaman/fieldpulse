import { expect, test } from '@playwright/test';

import { shot, signIn } from './helpers';
import type { FakeOrder, SupabaseMock } from './supabase-mock';
import { CUSTOMERS, mockSupabase, PRODUCTS, USERS } from './supabase-mock';

let mock: SupabaseMock;

const RICE = {
  id: 'e0000000-0000-4000-8000-000000000009',
  companyName: 'Acme Traders',
  sku: 'RICE-5',
  name: 'Rice 5 kg',
  category: 'Grocery',
  unit: 'bag',
  price: 320,
  mrp: null,
  tax_rate: 5,
  hsn: null,
  active: true,
};

function seedOrder(status: FakeOrder['status']): FakeOrder {
  const o: FakeOrder = {
    id: 'b0000000-0000-4000-8000-000000000001',
    companyName: 'Acme Traders',
    order_no: 7,
    customer_id: CUSTOMERS.sharma.id,
    rep_id: USERS.rep.id,
    visit_id: null,
    status,
    subtotal: 325,
    tax_total: 58.5,
    total: 383.5,
    notes: 'Deliver Friday',
    created_at: new Date().toISOString(),
    lines: [
      {
        product_id: PRODUCTS.soap.id,
        sku: 'SOAP-100',
        name: 'Neem Soap 100g',
        unit: 'pcs',
        qty: 10,
        price: 32.5,
        tax_rate: 18,
        line_total: 325,
        tax_amount: 58.5,
        position: 1,
      },
    ],
    events: [{ status: 'placed', note: null, by_user: USERS.rep.id, at: new Date().toISOString() }],
  };
  mock.orders().push(o);
  return o;
}

test.beforeEach(async ({ page, context }) => {
  mock = await mockSupabase(page);
  mock.products().push({ ...RICE });
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: 9.9312, longitude: 76.2673 });
});

test('a rep takes an order during a visit; the database prices it', async ({ page }) => {
  await signIn(page, USERS.rep, /\/app\/rep$/);
  await page.goto(`/app/customers/${CUSTOMERS.sharma.id}`);
  await page.getByRole('button', { name: 'Check in here' }).click();
  await page.getByRole('link', { name: 'Take an order' }).click();
  await expect(page).toHaveURL(/\/app\/orders\/new\?customer=.+&visit=.+/);
  await expect(page.getByRole('region', { name: 'Customer' })).toContainText('Sharma Stores');

  const products = page.getByRole('list', { name: 'Products to order' });
  await expect(products.getByText('Old Oil Pack')).toHaveCount(0); // inactive products are not sold
  await products.getByRole('button', { name: 'Add Neem Soap 100g' }).click();
  await products.getByRole('spinbutton', { name: 'Quantity of Neem Soap 100g' }).fill('10');
  await products.getByRole('button', { name: 'Add Rice 5 kg' }).click();
  await products.getByRole('button', { name: 'One more Rice 5 kg' }).click();

  const summary = page.getByRole('region', { name: 'Order summary' });
  await expect(summary).toContainText('10 × Neem Soap 100g');
  await expect(summary).toContainText('2 × Rice 5 kg');
  await expect(summary).toContainText('₹965.00');
  await expect(summary).toContainText('₹90.50');
  await page.getByLabel('Notes for the office').fill('Deliver before Friday');
  await shot(page, 'order-new');

  await page.getByRole('button', { name: 'Place order · ₹1,055.50' }).click();
  await expect(page).toHaveURL(/\/app\/orders\/b0000000-/);
  await expect(page.getByRole('heading', { name: '#1' })).toBeVisible();
  await expect(page.getByText('Placed').first()).toBeVisible();
  await expect(page.getByRole('table', { name: 'Items' })).toContainText('Rice 5 kg');
  await expect(page.getByText('during a visit')).toBeVisible();
  expect(mock.orders()[0]).toMatchObject({
    total: 1055.5,
    notes: 'Deliver before Friday',
    visit_id: mock.visits()[0]?.id,
  });
  // The rep can still cancel while it is only placed, but cannot confirm.
  await expect(page.getByRole('button', { name: 'Confirm order' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Cancel order' })).toBeVisible();
  await shot(page, 'order-detail-rep');

  await page.goto('/app/orders');
  const list = page.getByRole('list', { name: 'Order list' });
  await expect(list.locator('ion-item', { hasText: '#1 · Sharma Stores' })).toContainText('₹1,055.50');
});

test('the manager confirms, dispatches and delivers; history shows each step', async ({ page }) => {
  seedOrder('placed');
  await signIn(page, USERS.manager, /\/app\/manager$/);
  await page.getByRole('button', { name: 'menu' }).click();
  await page.getByRole('list', { name: 'Main menu' }).getByText('Orders').click();
  const list = page.getByRole('list', { name: 'Order list' });
  await expect(list.locator('ion-item', { hasText: '#7 · Sharma Stores' })).toContainText('Ravi Kumar');
  await shot(page, 'orders-list');
  await list.getByText('#7 · Sharma Stores').click();

  await page.getByRole('button', { name: 'Confirm order' }).click();
  await expect(page.getByRole('button', { name: 'Mark dispatched' })).toBeVisible();
  await page.getByRole('button', { name: 'Mark dispatched' }).click();
  await page.getByRole('button', { name: 'Mark delivered' }).click();
  await expect(page.getByRole('region', { name: 'Change status' })).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Order history' }).getByRole('listitem')).toHaveText([
    /Placed.*Ravi Kumar/,
    /Confirmed.*Manu Nair/,
    /Dispatched/,
    /Delivered/,
  ]);
  expect(mock.orders()[0]?.status).toBe('delivered');
  await shot(page, 'order-detail-manager');

  // Delivered orders show under Delivered, not Open.
  await page.goto('/app/orders');
  await expect(page.getByText('No orders here yet.')).toBeVisible();
  await page.locator('ion-segment-button[value="delivered"]').click();
  await expect(page.getByRole('list', { name: 'Order list' })).toContainText('#7 · Sharma Stores');
});

test('a rep cancels their own placed order with a reason', async ({ page }) => {
  const o = seedOrder('placed');
  await signIn(page, USERS.rep, /\/app\/rep$/);
  await page.goto(`/app/orders/${o.id}`);
  await page.getByRole('button', { name: 'Cancel order' }).click();
  const alert = page.locator('ion-alert');
  await alert.getByLabel('Reason').fill('Customer changed his mind');
  await alert.getByRole('button', { name: 'Cancel order' }).click();
  await expect(page.getByText('Cancelled').first()).toBeVisible();
  await expect(page.getByRole('list', { name: 'Order history' })).toContainText('Customer changed his mind');
  await expect(page.getByRole('region', { name: 'Change status' })).toHaveCount(0);
});
