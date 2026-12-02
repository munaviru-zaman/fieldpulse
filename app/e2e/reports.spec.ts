import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';


import { shot, signIn } from './helpers';
import type { SupabaseMock } from './supabase-mock';
import { CUSTOMERS, mockSupabase, USERS } from './supabase-mock';

let mock: SupabaseMock;

const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60000).toISOString();
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();

function seedActivity(): void {
  mock.visits().push(
    {
      id: 'v0000000-0000-4000-8000-000000000001',
      companyName: 'Acme Traders',
      rep_id: USERS.rep.id,
      customer_id: CUSTOMERS.sharma.id,
      plan_item_id: null,
      check_in_at: at(50),
      check_in_lat: 9.93,
      check_in_lng: 76.26,
      check_in_accuracy: 10,
      check_out_at: at(20),
      outcome: 'Order taken',
      notes: 'Wants, "more" soap',
      photo_path: null,
    },
    {
      id: 'v0000000-0000-4000-8000-000000000002',
      companyName: 'Acme Traders',
      rep_id: USERS.rep.id,
      customer_id: CUSTOMERS.gupta.id,
      plan_item_id: null,
      check_in_at: daysAgo(3),
      check_in_lat: null,
      check_in_lng: null,
      check_in_accuracy: null,
      check_out_at: daysAgo(3),
      outcome: 'Shop closed',
      notes: null,
      photo_path: null,
    },
  );
  const order = (id: string, total: number, created: string, status: 'placed' | 'delivered') =>
    mock.orders().push({
      id,
      companyName: 'Acme Traders',
      order_no: mock.orders().length + 1,
      customer_id: CUSTOMERS.sharma.id,
      rep_id: USERS.rep.id,
      visit_id: null,
      status,
      subtotal: total,
      tax_total: 0,
      total,
      notes: null,
      created_at: created,
      lines: [],
      events: [],
    });
  order('o0000000-0000-4000-8000-000000000001', 2360, at(30), 'placed');
  order('o0000000-0000-4000-8000-000000000002', 5000, daysAgo(3), 'delivered');
  mock.bills().push({
    id: 'f0000000-0000-4000-8000-000000000001',
    companyName: 'Acme Traders',
    customer_id: CUSTOMERS.sharma.id,
    bill_no: 'INV-1',
    bill_date: '2026-11-01',
    due_date: '2026-11-10',
    amount: 1000,
    outstanding: 1000,
  });
  mock.collections().push({
    id: 'a0000000-0000-4000-8000-000000000001',
    companyName: 'Acme Traders',
    bill_id: 'f0000000-0000-4000-8000-000000000001',
    customer_id: CUSTOMERS.sharma.id,
    rep_id: USERS.rep.id,
    amount: 400,
    method: 'Cash',
    reference: null,
    notes: null,
    attachment_path: null,
    status: 'pending',
    reviewed_by: null,
    reviewed_at: null,
    review_note: null,
    visit_id: null,
    created_at: at(25),
  });
}

test.beforeEach(async ({ page }) => {
  mock = await mockSupabase(page);
});

test("a manager's dashboard shows today's numbers and what needs them", async ({ page }) => {
  seedActivity();
  await signIn(page, USERS.manager, /\/app\/manager$/);
  const kpis = page.getByRole('region', { name: 'Key numbers' });
  await expect(kpis.getByRole('link', { name: /Visits today/ })).toContainText('1');
  await expect(kpis.getByRole('link', { name: /Orders today/ })).toContainText('₹2,360');
  await expect(kpis.getByRole('link', { name: /Collections to approve/ })).toContainText('1');
  const needs = page.getByRole('region', { name: 'Needs you' });
  await expect(needs.getByRole('list').getByRole('link')).toHaveText([
    'Approve 1 collection',
    'Confirm 1 new order',
    '1 bill is past the due date',
    "Plan today's visits for your reps",
  ]);
  await shot(page, 'dashboard-manager');
  await needs.getByRole('link', { name: 'Approve 1 collection' }).click();
  await expect(page).toHaveURL(/\/app\/collections$/);
});

test('reports add up by rep and by day, and download as CSV', async ({ page }) => {
  seedActivity();
  await signIn(page, USERS.manager, /\/app\/manager$/);
  await page.goto('/app/reports');

  const totals = page.getByRole('region', { name: 'Totals' });
  await expect(totals).toContainText('Visits');
  await expect(totals.locator('article').nth(0)).toContainText('1');
  await expect(totals.locator('article').nth(0)).toContainText('30 min in shops');
  await expect(totals.locator('article').nth(1)).toContainText('₹2,360');
  await expect(totals.locator('article').nth(2)).toContainText('₹400 waiting for approval');
  const ravi = page.getByRole('article', { name: 'Ravi Kumar' });
  await expect(ravi).toContainText('Shops1');

  // A longer range adds the older visit and order, a chart and a table by day.
  await page.locator('ion-segment-button[value="last30"]').click();
  await expect(totals.locator('article').nth(0)).toContainText('2');
  await expect(totals.locator('article').nth(1)).toContainText('₹7,360');
  await expect(page.getByRole('img', { name: /Order value by day, highest ₹5,000/ })).toBeVisible();
  await expect(page.getByRole('table', { name: 'By day' }).locator('tbody tr')).toHaveCount(30);
  await shot(page, 'reports');

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'All visits' }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^fieldpulse-visits-\d{4}-\d{2}-\d{2}-to-\d{4}-\d{2}-\d{2}\.csv$/);
  const csv = readFileSync((await download.path())!, 'utf8');
  expect(csv.charCodeAt(0)).toBe(0xfeff);
  const lines = csv.slice(1).trim().split('\r\n');
  expect(lines[0]).toBe('Date,Check in,Check out,Minutes,Rep,Customer,Outcome,Notes');
  expect(lines).toHaveLength(3);
  expect(lines[2]).toContain(',30,Ravi Kumar,Sharma Stores,Order taken,"Wants, ""more"" soap"');

  const [byRep] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'By rep' }).click(),
  ]);
  const repLines = readFileSync((await byRep.path())!, 'utf8')
    .slice(1)
    .trim()
    .split('\r\n');
  expect(repLines[1]).toBe('Ravi Kumar,0,0,2,2,30,2,7360,0,400');
});

test("an empty company's admin gets a setup checklist; a rep sees only their own numbers", async ({ page }) => {
  mock.customers().length = 0;
  await signIn(page, USERS.admin, /\/app\/admin$/);
  const setup = page.getByRole('region', { name: 'Get started' });
  await expect(setup.getByRole('listitem')).toHaveCount(3);
  await expect(setup.getByRole('link', { name: 'Invite your managers and field reps' })).toHaveCount(0); // has a team
  await expect(setup.getByRole('link', { name: 'Add your products and prices' })).toHaveCount(0); // has products
  await setup.getByRole('link', { name: 'Import your customers from Excel' }).click();
  await expect(page).toHaveURL(/\/app\/customers\/import$/);
  await page.goto('/app/admin');
  await expect(page.getByRole('region', { name: 'Needs you' })).toContainText('Nothing is waiting on you right now.');

  seedActivity();
  await page.evaluate(() => localStorage.clear());
  await signIn(page, USERS.rep, /\/app\/rep$/);
  await page.goto('/app/reports');
  await expect(page.locator('ion-select.rep')).toHaveCount(0);
  await expect(page.getByRole('article', { name: 'Ravi Kumar' })).toBeVisible();
  await expect(page.locator('.rep-card')).toHaveCount(1);
});
