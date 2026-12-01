import type { Page } from '@playwright/test';
import { expect, test } from '@playwright/test';

import type { SupabaseMock } from './supabase-mock';
import { CUSTOMERS, mockSupabase, USERS } from './supabase-mock';

const SHOTS = 'test-results/shots';
let mock: SupabaseMock;

const openModal = (page: Page) => page.locator('ion-modal.show-modal');

/** Waits for Ionic page transitions to finish so the screenshot is not a blend of two pages. */
async function shot(page: Page, name: string) {
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'));
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

async function signIn(page: Page, user: { email: string; password: string }, home: RegExp) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(user.email);
  await page.getByLabel('Password', { exact: true }).fill(user.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(home);
}

async function pickOption(page: Page, label: string, option: string) {
  await openModal(page).locator(`ion-select[label="${label}"]`).click();
  await page.locator('ion-popover').getByRole('radio', { name: option }).click();
  await expect(page.locator('ion-popover')).toHaveCount(0);
}

/** A 50-customer sheet plus one duplicate of an existing phone and one broken row. */
function sampleCsv(): string {
  const lines = [
    'Shop Name,Category,Mobile,City,Latitude,Longitude,Rep email,Contact person,Designation,Contact phone',
  ];
  for (let n = 1; n <= 50; n++) {
    const rep = n <= 10 ? USERS.rep.email : '';
    lines.push(
      `Store ${n},${n % 2 ? 'Retailer' : 'Wholesaler'},98460 ${String(10000 + n)},Kochi,${(9.93 + n / 1000).toFixed(4)},76.2673,${rep},Owner ${n},Owner,90000 ${String(10000 + n)}`,
    );
  }
  lines.push('Sharma duplicate,Retailer,+91 98450 11111,Kochi,,,,,,');
  lines.push(',Retailer,98460 99999,Kochi,,,,,,');
  return lines.join('\n');
}

test.beforeEach(async ({ page }) => {
  mock = await mockSupabase(page);
});

test('admin imports 50 customers from a CSV file', async ({ page }) => {
  await signIn(page, USERS.admin, /\/app\/admin$/);
  await page.goto('/app/customers');
  await page.getByRole('link', { name: 'Import from CSV' }).click();
  await expect(page).toHaveURL(/\/app\/customers\/import$/);

  await page.getByLabel('CSV file').setInputFiles({
    name: 'customers.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(sampleCsv()),
  });
  const check = page.getByRole('region', { name: 'Import check' });
  await expect(check.getByText('51 ready to import')).toBeVisible();
  await expect(check.getByText('1 with problems')).toBeVisible();
  await expect(check.getByRole('list', { name: 'Problems' })).toContainText('Line 53 Name is missing.');
  await shot(page, 'customers-import');

  await page.getByRole('button', { name: 'Import 51 customers' }).click();
  await expect(page.getByRole('heading', { name: 'Imported 50 customers' })).toBeVisible();
  await expect(page.getByText('Skipped 1 already in your list')).toBeVisible();
  expect(mock.customers().filter((c) => c.name.startsWith('Store '))).toHaveLength(50);
  expect(mock.customers().filter((c) => c.assigned_to === USERS.rep.id)).toHaveLength(11);
  expect(mock.contacts().filter((k) => k.name.startsWith('Owner '))).toHaveLength(50);

  await page.getByRole('link', { name: 'See customers' }).click();
  const list = page.getByRole('list', { name: 'Customer list' });
  await expect(list.getByText('Store 12', { exact: true })).toBeVisible();
  await shot(page, 'customers-list');

  await page.getByPlaceholder('Search name, city or phone').locator('input').fill('Gupta');
  await expect(list.locator('ion-item')).toHaveCount(1);
  await expect(list.getByText('Gupta Medicals')).toBeVisible();
});

test('an Excel file gets a clear "save as CSV" message', async ({ page }) => {
  await signIn(page, USERS.manager, /\/app\/manager$/);
  await page.goto('/app/customers/import');
  await page.getByLabel('CSV file').setInputFiles({
    name: 'customers.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from('PK'),
  });
  await expect(page.getByRole('alert')).toContainText('Save As');
});

test('admin adds a customer with a location pin, assigns a rep and adds a contact', async ({ page, context }) => {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: 9.9658, longitude: 76.2421 });
  await signIn(page, USERS.admin, /\/app\/admin$/);
  await page.goto('/app/customers');

  await page.getByRole('button', { name: 'Add' }).click();
  const form = openModal(page);
  await form.getByLabel('Customer name').fill('Lakshmi Agencies');
  await form.getByLabel('Category').fill('Wholesaler');
  await form.getByLabel('Phone').fill('98470 55555');
  await form.getByLabel('City').fill('Thrissur');
  await form.getByRole('button', { name: 'Pin my current location' }).click();
  await expect(form.getByText('Pinned at 9.96580, 76.24210')).toBeVisible();
  await pickOption(page, 'Assigned rep', 'Ravi Kumar');
  await form.getByRole('button', { name: 'Add customer' }).click();

  await expect(page).toHaveURL(/\/app\/customers\/c0000000-/);
  await expect(page.getByRole('heading', { name: 'Lakshmi Agencies' })).toBeVisible();
  await expect(page.getByText('Rep: Ravi Kumar')).toBeVisible();
  const added = mock.customers().find((c) => c.name === 'Lakshmi Agencies');
  expect(added).toMatchObject({ assigned_to: USERS.rep.id, lat: 9.9658, lng: 76.2421, city: 'Thrissur' });

  await page.getByRole('button', { name: 'Add contact' }).click();
  await openModal(page).getByLabel('Name').fill('Lakshmi Menon');
  await openModal(page).getByLabel('Designation').fill('Purchase manager');
  await openModal(page).getByLabel('Phone').fill('98470 66666');
  await openModal(page).getByRole('button', { name: 'Save contact' }).click();
  await expect(page.getByRole('list', { name: 'Contact persons' }).getByText('Lakshmi Menon')).toBeVisible();
  await expect(page.getByRole('link', { name: 'WhatsApp Lakshmi Menon' })).toBeVisible();
});

test('a rep sees only their customers, with call, WhatsApp and directions links', async ({ page }) => {
  await signIn(page, USERS.rep, /\/app\/rep$/);
  await page.goto('/app/customers');
  const list = page.getByRole('list', { name: 'Customer list' });
  await expect(list.locator('ion-item')).toHaveCount(1);
  await expect(list.getByText('Sharma Stores')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Import from CSV' })).toHaveCount(0);

  await list.getByText('Sharma Stores').click();
  const actions = page.getByRole('navigation', { name: 'Contact this customer' });
  await expect(actions.getByRole('link', { name: 'Call' })).toHaveAttribute('href', 'tel:9845011111');
  await expect(actions.getByRole('link', { name: 'WhatsApp' })).toHaveAttribute('href', 'https://wa.me/919845011111');
  await expect(actions.getByRole('link', { name: 'Directions' })).toHaveAttribute(
    'href',
    'https://www.google.com/maps/dir/?api=1&destination=9.9312,76.2673',
  );
  await expect(page.getByRole('list', { name: 'Contact persons' }).getByText('Rakesh Sharma')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Delete customer' })).toHaveCount(0);
  await shot(page, 'customer-detail');

  // Another rep's (or an unassigned) customer is not reachable by URL.
  await page.goto(`/app/customers/${CUSTOMERS.gupta.id}`);
  await expect(page.getByText("doesn't exist or isn't assigned to you")).toBeVisible();

  // Reps cannot open the import page.
  await page.goto('/app/customers/import');
  await expect(page).toHaveURL(/\/app\/rep$/);
});

test('a rep adds a shop they visit and it is assigned to them', async ({ page }) => {
  await signIn(page, USERS.rep, /\/app\/rep$/);
  await page.goto('/app/customers');
  await page.getByRole('button', { name: 'Add' }).click();
  await expect(openModal(page).locator('ion-select[label="Assigned rep"]')).toHaveCount(0);
  await openModal(page).getByLabel('Customer name').fill('New Corner Shop');
  await openModal(page).getByRole('button', { name: 'Add customer' }).click();
  await expect(page.getByRole('heading', { name: 'New Corner Shop' })).toBeVisible();
  expect(mock.customers().find((c) => c.name === 'New Corner Shop')?.assigned_to).toBe(USERS.rep.id);
});

test('manager edits and assigns a customer; admin deletes one', async ({ page }) => {
  await signIn(page, USERS.manager, /\/app\/manager$/);
  await page.goto(`/app/customers/${CUSTOMERS.gupta.id}`);
  await page.getByRole('button', { name: 'Edit' }).click();
  await openModal(page).getByLabel('GSTIN').fill('32abcde1234f1z5');
  await pickOption(page, 'Assigned rep', 'Ravi Kumar');
  await openModal(page).getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Rep: Ravi Kumar')).toBeVisible();
  await expect(page.getByText('32ABCDE1234F1Z5')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Delete customer' })).toHaveCount(0);

  await page.evaluate(() => localStorage.clear());
  await signIn(page, USERS.admin, /\/app\/admin$/);
  await page.goto(`/app/customers/${CUSTOMERS.gupta.id}`);
  await page.getByRole('button', { name: 'Delete customer' }).click();
  await page.locator('ion-alert').getByRole('button', { name: 'Delete' }).click();
  await expect(page).toHaveURL(/\/app\/customers$/);
  expect(mock.customers().some((c) => c.id === CUSTOMERS.gupta.id)).toBe(false);
});
