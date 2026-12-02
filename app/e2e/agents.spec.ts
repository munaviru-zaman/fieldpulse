import { expect, test } from '@playwright/test';

import { openModal, shot, signIn } from './helpers';
import type { SupabaseMock } from './supabase-mock';
import { CUSTOMERS, mockSupabase, USERS } from './supabase-mock';

let mock: SupabaseMock;

const tomorrowIso = () => {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

test.beforeEach(async ({ page, context }) => {
  mock = await mockSupabase(page);
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: 9.9312, longitude: 76.2673 });
  // WhatsApp opens in a new tab; answer it locally instead of going to the internet.
  await context.route('https://wa.me/**', (route) => route.fulfill({ status: 200, body: 'WhatsApp' }));
});

test('after checking out, the rep edits the drafted WhatsApp message and sends it themselves', async ({
  page,
  context,
}) => {
  await signIn(page, USERS.rep, /\/app\/rep$/);
  await page.goto(`/app/customers/${CUSTOMERS.sharma.id}`);
  await page.getByRole('button', { name: 'Check in here' }).click();
  await page.getByRole('button', { name: 'Check out' }).click();
  await openModal(page).getByRole('radio', { name: 'Follow-up needed' }).click();
  await openModal(page).getByRole('button', { name: 'Finish visit' }).click();
  await expect(openModal(page)).toHaveCount(0);

  // The draft is waiting; nothing has been sent.
  const card = page.locator('app-followup-card');
  const box = card.getByLabel('Message to the shop');
  await expect(box).toHaveValue(/^Hello Rakesh Sharma ji, thank you for your time today\./);
  expect(mock.suggestions()[0]).toMatchObject({ kind: 'visit_followup', status: 'pending' });
  await shot(page, 'followup-draft');

  await box.fill('Hello Rakesh ji, thanks for today. I will send the new price list tomorrow.\n– Ravi');
  const [wa] = await Promise.all([
    context.waitForEvent('page'),
    card.getByRole('button', { name: 'Send on WhatsApp' }).click(),
  ]);
  expect(decodeURIComponent(wa.url())).toBe(
    'https://wa.me/919845011111?text=Hello Rakesh ji, thanks for today. I will send the new price list tomorrow.\n– Ravi',
  );
  await wa.close();

  await expect(page.getByText('Follow-up recorded as sent.')).toBeVisible();
  await expect(card).toHaveCount(0);
  expect(mock.suggestions()[0]).toMatchObject({
    status: 'sent',
    payload: { sent_message: 'Hello Rakesh ji, thanks for today. I will send the new price list tomorrow.\n– Ravi' },
  });
  await expect(page.getByRole('list', { name: 'Recent visits' })).toContainText('Message sent');
});

test('a rep can skip the follow-up; the manager sees the visit summary', async ({ page }) => {
  await signIn(page, USERS.rep, /\/app\/rep$/);
  await page.goto(`/app/customers/${CUSTOMERS.sharma.id}`);
  await page.getByRole('button', { name: 'Check in here' }).click();
  await page.getByRole('button', { name: 'Check out' }).click();
  await openModal(page).getByRole('radio', { name: 'Shop closed' }).click();
  await openModal(page).getByRole('button', { name: 'Finish visit' }).click();
  await page.locator('app-followup-card').getByRole('button', { name: 'Skip' }).click();
  await expect(page.getByText('Follow-up skipped.')).toBeVisible();
  expect(mock.suggestions()[0]?.status).toBe('rejected');

  await page.evaluate(() => localStorage.clear());
  await signIn(page, USERS.manager, /\/app\/manager$/);
  await page.goto(`/app/customers/${CUSTOMERS.sharma.id}`);
  const history = page.getByRole('list', { name: 'Recent visits' });
  await expect(history).toContainText('Visited Sharma Stores. Outcome: Shop closed.');
  await expect(history).toContainText('No message');
  await expect(page.locator('app-followup-card')).toHaveCount(0); // drafts are only for the rep
});

test('a manager gets suggested plans, edits one and approves it into the real plan', async ({ page }) => {
  mock.customers().push({
    ...CUSTOMERS.gupta,
    id: 'c0000000-0000-4000-8000-000000000009',
    name: 'Kumar Agencies',
    assigned_to: USERS.rep.id,
    phone: null,
  });
  mock.bills().push({
    id: 'f0000000-0000-4000-8000-000000000001',
    companyName: 'Acme Traders',
    customer_id: CUSTOMERS.sharma.id,
    bill_no: 'INV-1',
    bill_date: '2026-11-01',
    due_date: '2026-11-10',
    amount: 4000,
    outstanding: 4000,
  });
  await signIn(page, USERS.manager, /\/app\/manager$/);
  await page.goto('/app/assistant');
  await expect(page.getByText('No plans waiting for you.')).toBeVisible();
  await page.getByRole('button', { name: 'Suggest plans for tomorrow' }).click();
  await expect(page.getByText('1 plan suggested for tomorrow.')).toBeVisible();

  const plan = page.getByRole('article', { name: 'Suggested plan for Ravi Kumar' });
  const shops = plan.getByRole('list', { name: 'Shops' });
  await expect(shops.getByRole('listitem')).toHaveCount(2);
  await expect(shops.getByRole('listitem').first()).toContainText('Sharma Stores');
  await expect(shops.getByRole('listitem').first()).toContainText('₹4,000 due');
  await shot(page, 'assistant-plans');

  // The dashboard points at it too.
  await page.goto('/app/manager');
  await expect(page.getByRole('region', { name: 'Needs you' })).toContainText('Approve 1 suggested visit plan');
  await page.getByRole('link', { name: 'Approve 1 suggested visit plan' }).click();
  await expect(page).toHaveURL(/\/app\/assistant$/);

  await plan.getByRole('button', { name: 'Move Kumar Agencies up' }).click();
  await expect(shops.getByRole('listitem').first()).toContainText('Kumar Agencies');
  await plan.getByRole('button', { name: 'Approve 2 shops' }).click();
  await expect(page.getByText(/Ravi Kumar's plan for tomorrow is set\./)).toBeVisible();
  const saved = mock.plans().find((p) => p.rep_id === USERS.rep.id && p.plan_date === tomorrowIso());
  expect(saved?.customerIds).toEqual(['c0000000-0000-4000-8000-000000000009', CUSTOMERS.sharma.id]);
  await expect(page.getByRole('list', { name: 'Decided plans' })).toContainText('Approved');
});

test('only an admin sees assistant setup, and switches assistants on and off', async ({ page }) => {
  await signIn(page, USERS.manager, /\/app\/manager$/);
  await page.goto('/app/assistant');
  await expect(page.locator('ion-segment-button[value="setup"]')).toHaveCount(0);

  await page.evaluate(() => localStorage.clear());
  await signIn(page, USERS.admin, /\/app\/admin$/);
  await page.goto('/app/assistant');
  await page.locator('ion-segment-button[value="setup"]').click();
  const setup = page.getByRole('region', { name: 'Assistant settings' });
  await expect(setup.getByRole('switch', { name: /^AI wording/ })).not.toBeChecked();
  await setup.getByRole('switch', { name: /^AI wording/ }).click();
  await expect(setup.getByLabel('Monthly limit (₹)')).toHaveValue('500');
  await expect(setup).toContainText('Used this month: ₹0');
  await setup.getByRole('switch', { name: /^Visit planner/ }).click();
  await expect(setup.getByLabel('Shops per day')).toHaveCount(0);
  await shot(page, 'assistant-setup');
});
