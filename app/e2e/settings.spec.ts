import { expect, test } from '@playwright/test';

import { openModal, shot, signIn } from './helpers';
import type { SupabaseMock } from './supabase-mock';
import { CUSTOMERS, mockSupabase, USERS } from './supabase-mock';

let mock: SupabaseMock;

const PHOTO = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAGCAIAAABxZ0isAAAAEUlEQVR4nGP4nySGFTEMpAQAxuJGUZSIedgAAAAASUVORK5CYII=',
  'base64',
);

test.beforeEach(async ({ page, context }) => {
  mock = await mockSupabase(page);
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: 9.9312, longitude: 76.2673 });
});

test('an admin switches off leads, edits lists, adds a custom field and renames the tax', async ({ page }) => {
  await signIn(page, USERS.admin, /\/app\/admin$/);
  await expect(page.locator('ion-menu a[href="/app/leads"]')).toHaveCount(1);
  await page.goto('/app/settings');

  await page.getByRole('switch', { name: /^Leads/ }).click();
  // Lead-only settings disappear with the module.
  await expect(page.getByRole('heading', { name: 'Lead sources' })).toHaveCount(0);

  const outcomes = page.locator('app-list-editor#outcomes');
  await outcomes.getByLabel('New outcome').first().fill('Order taken');
  await outcomes.getByRole('button', { name: 'Add' }).click();
  await expect(outcomes.getByRole('alert')).toHaveText('"Order taken" is already in the list.');
  await outcomes.getByLabel('New outcome').first().fill('Stock checked');
  await outcomes.getByRole('button', { name: 'Add' }).click();
  await outcomes.getByRole('button', { name: 'Remove Shop closed' }).click();

  await page.getByRole('checkbox', { name: 'Cheque' }).click();
  await page.getByLabel('Tax name on orders').fill('VAT');

  // A required choice field for customers.
  await page.getByLabel('Field name').fill('Shop size');
  await page.locator('ion-select[label="Type"]').click();
  await page.locator('ion-popover').getByRole('radio', { name: 'Choice list' }).click();
  await page.getByLabel('Choices, separated by commas').fill('Small, Medium, Large, Small');
  await page.getByRole('group', { name: 'Add a field' }).getByRole('switch', { name: 'Required' }).click();
  await page.getByRole('button', { name: 'Add field' }).click();
  const fields = page.getByRole('list', { name: 'Custom fields for Customers' });
  await expect(fields).toContainText('Shop size');
  await expect(fields).toContainText('Choice list: Small, Medium, Large');
  await shot(page, 'settings');

  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByText('Settings saved for everyone.')).toBeVisible();
  const stored = mock.company();
  expect(stored.tax_label).toBe('VAT');
  expect(stored.settings).toMatchObject({
    modules: { leads: false, orders: true, collections: true },
    lists: {
      visit_outcomes: expect.arrayContaining(['Stock checked']) as unknown,
      payment_methods: ['Cash', 'UPI', 'Bank transfer'],
    },
    custom_fields: {
      customers: [
        {
          key: 'shop_size',
          label: 'Shop size',
          type: 'dropdown',
          required: true,
          options: ['Small', 'Medium', 'Large'],
        },
      ],
    },
  });
  expect((stored.settings['lists'] as { visit_outcomes: string[] }).visit_outcomes).not.toContain('Shop closed');

  // Leads are gone from the menu and their pages send people home.
  await expect(page.locator('ion-menu a[href="/app/leads"]')).toHaveCount(0);
  await page.goto('/app/leads');
  await expect(page).toHaveURL(/\/app\/admin$/);

  // The new field shows on the customer form, and is required.
  await page.goto(`/app/customers/${CUSTOMERS.gupta.id}`);
  await page.getByRole('button', { name: 'Edit' }).click();
  await openModal(page).getByRole('button', { name: 'Save changes' }).click();
  await expect(openModal(page).getByRole('alert')).toHaveText('Fill in "Shop size".');
  await openModal(page).locator('app-custom-fields ion-select').click();
  await page.locator('ion-popover').getByRole('radio', { name: 'Medium' }).click();
  await expect(page.locator('ion-popover')).toHaveCount(0);
  await openModal(page).getByRole('button', { name: 'Save changes' }).click();
  await expect(openModal(page)).toHaveCount(0);
  await expect(page.getByLabel('More details')).toContainText('Medium');
  expect(mock.customers().find((c) => c.id === CUSTOMERS.gupta.id)?.custom).toEqual({ shop_size: 'Medium' });
});

test('managers and reps cannot open settings', async ({ page }) => {
  await signIn(page, USERS.manager, /\/app\/manager$/);
  await page.goto('/app/settings');
  await expect(page).toHaveURL(/\/app\/manager$/);
  await expect(page.locator('ion-menu a[href="/app/settings"]')).toHaveCount(0);
});

test("a rep's visit and collection follow the company's rules", async ({ page }) => {
  const c = mock.company();
  c.settings = {
    modules: { leads: true, orders: false, collections: true },
    rules: { collections_need_approval: false, visit_photo_required: true },
    lists: { visit_outcomes: ['Order taken', 'Stock checked'], payment_methods: ['Cash', 'UPI'] },
    custom_fields: { visits: [{ key: 'stock', label: 'Stock on shelf', type: 'number', required: true }] },
  };
  mock.bills().push({
    id: 'f0000000-0000-4000-8000-000000000001',
    companyName: 'Acme Traders',
    customer_id: CUSTOMERS.sharma.id,
    bill_no: 'INV-9',
    bill_date: '2026-11-01',
    due_date: null,
    amount: 1000,
    outstanding: 1000,
  });
  await signIn(page, USERS.rep, /\/app\/rep$/);
  await expect(page.locator('ion-menu a[href="/app/orders"]')).toHaveCount(0);
  await page.goto(`/app/customers/${CUSTOMERS.sharma.id}`);
  await page.getByRole('button', { name: 'Check in here' }).click();
  await expect(page.getByText(/^Checked in at \d/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Take an order' })).toHaveCount(0);

  // Collect: only the accepted methods, and no approval step.
  await page.getByRole('button', { name: 'Collect on bill INV-9' }).click();
  const sheet = openModal(page);
  await expect(sheet.getByRole('radio')).toHaveText(['Cash', 'UPI']);
  await expect(sheet.getByText("The bill's balance goes down as soon as you record it.")).toBeVisible();
  await sheet.getByLabel('Amount collected (₹)').fill('400');
  await sheet.getByRole('radio', { name: 'Cash' }).click();
  await sheet.getByRole('button', { name: /Record/ }).click();
  await expect(page.getByText('Collected ₹400.00. Bill updated.')).toBeVisible();
  expect(mock.collections()[0]).toMatchObject({ status: 'approved', amount: 400 });
  expect(mock.bills()[0]?.outstanding).toBe(600);

  // Check out: the company's outcomes, a required number field, and a required photo.
  await page.getByRole('button', { name: 'Check out' }).click();
  const out = openModal(page);
  await expect(out.getByRole('radiogroup', { name: 'How did it go?' }).getByRole('radio')).toHaveText([
    'Order taken',
    'Stock checked',
  ]);
  await out.getByRole('radio', { name: 'Stock checked' }).click();
  await out.getByRole('button', { name: 'Finish visit' }).click();
  await expect(out.getByRole('alert')).toHaveText('Your company needs a photo for every visit. Add one.');
  await out.getByLabel('Visit photo').setInputFiles({ name: 'shelf.png', mimeType: 'image/png', buffer: PHOTO });
  await out.getByRole('button', { name: 'Finish visit' }).click();
  await expect(out.getByRole('alert')).toHaveText('Fill in "Stock on shelf".');
  await out.getByLabel('Stock on shelf *').fill('24');
  await out.getByRole('button', { name: 'Finish visit' }).click();
  await expect(openModal(page)).toHaveCount(0);
  expect(mock.visits()[0]).toMatchObject({ outcome: 'Stock checked', custom: { stock: 24 } });
  await expect(page.getByRole('list', { name: 'Recent visits' })).toContainText('Stock on shelf');
});
