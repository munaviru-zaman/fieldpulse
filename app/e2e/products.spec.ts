import { expect, test } from '@playwright/test';

import { openModal, shot, signIn } from './helpers';
import type { SupabaseMock } from './supabase-mock';
import { mockSupabase, PRODUCTS, USERS } from './supabase-mock';

let mock: SupabaseMock;

/** A 50-item price list, a new price for an existing SKU, and two broken rows. */
function priceList(): string {
  const lines = ['Item Code,Item Name,Category,UOM,Rate,MRP,GST %,HSN'];
  for (let n = 1; n <= 50; n++) {
    lines.push(`BIS-${n},Biscuit pack ${n},Snacks,box,"${(1000 + n * 10).toLocaleString('en-IN')}.00",,18,1905`);
  }
  lines.push('soap-100,Neem Soap 100g,Personal care,pcs,34.00,42,18,3401');
  lines.push('BAD-1,Broken price,Snacks,box,ten,,18,');
  lines.push('BIS-1,Repeated code,Snacks,box,10,,18,');
  return lines.join('\n');
}

test.beforeEach(async ({ page }) => {
  mock = await mockSupabase(page);
});

test('manager imports a 50-item price list and updates an existing price', async ({ page }) => {
  await signIn(page, USERS.manager, /\/app\/manager$/);
  await page.goto('/app/products');
  await page.getByRole('link', { name: 'Import from CSV' }).click();
  await expect(page).toHaveURL(/\/app\/products\/import$/);
  await expect(page.getByRole('heading', { name: '1. Get your list ready' })).toBeVisible();

  await page.getByLabel('CSV file').setInputFiles({
    name: 'price-list.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(priceList()),
  });
  const check = page.getByRole('region', { name: 'Import check' });
  await expect(check.getByText('51 ready to import')).toBeVisible();
  await expect(check.getByText('2 with problems')).toBeVisible();
  const problems = check.getByRole('list', { name: 'Problems' });
  await expect(problems).toContainText('Line 53 Price "ten" is not a valid amount.');
  await expect(problems).toContainText('Line 54 SKU "BIS-1" is already used on an earlier line.');
  await expect(check.getByRole('cell', { name: '₹1,010.00' })).toBeVisible();
  await shot(page, 'products-import');

  await page.getByRole('button', { name: 'Import 51 products' }).click();
  await expect(page.getByRole('heading', { name: 'Imported 50 new products' })).toBeVisible();
  await expect(page.getByText('Updated 1 existing products')).toBeVisible();
  const soap = mock.products().find((p) => p.sku === 'SOAP-100');
  expect(soap).toMatchObject({ price: 34, mrp: 42, tax_rate: 18 });
  expect(mock.products().filter((p) => p.sku?.startsWith('BIS-'))).toHaveLength(50);

  await page.getByRole('link', { name: 'See products' }).click();
  const list = page.getByRole('list', { name: 'Product list' });
  await expect(list.getByText('Biscuit pack 12', { exact: true })).toBeVisible();
  await expect(list.locator('ion-item', { hasText: 'Neem Soap 100g' })).toContainText('₹34.00');
  await shot(page, 'products-list');
});

test('admin adds, edits and deletes a product; duplicate SKUs are refused', async ({ page }) => {
  await signIn(page, USERS.admin, /\/app\/admin$/);
  await page.goto('/app/products');

  await page.getByRole('button', { name: 'Add' }).click();
  const form = openModal(page);
  await form.getByLabel('Product name').fill('Rice 5 kg');
  await form.getByLabel('SKU / code').fill('soap-100');
  await form.getByLabel('Unit').fill('bag');
  await form.getByLabel('Price (before tax)').fill('320');
  await form.getByLabel('GST %').fill('5');
  await form.getByRole('button', { name: 'Add product' }).click();
  await expect(form.getByRole('alert')).toHaveText('Another product already uses this SKU.');

  await form.getByLabel('SKU / code').fill('RICE-5');
  await form.getByRole('button', { name: 'Add product' }).click();
  await expect(page.getByText('Added Rice 5 kg')).toBeVisible();
  expect(mock.products().find((p) => p.sku === 'RICE-5')).toMatchObject({ price: 320, tax_rate: 5, unit: 'bag' });

  const list = page.getByRole('list', { name: 'Product list' });
  await list.getByText('Rice 5 kg').click();
  await openModal(page).getByLabel('Price (before tax)').fill('335.50');
  await shot(page, 'products-edit');
  await openModal(page).getByRole('button', { name: 'Save changes' }).click();
  await expect(list.locator('ion-item', { hasText: 'Rice 5 kg' })).toContainText('₹335.50');

  await list.getByText('Rice 5 kg').click();
  await openModal(page).getByRole('button', { name: 'Delete product' }).click();
  await page.locator('ion-alert').getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByText('Deleted Rice 5 kg')).toBeVisible();
  expect(mock.products().some((p) => p.sku === 'RICE-5')).toBe(false);
});

test('admins see inactive products marked; reps see only active ones, read-only', async ({ page }) => {
  await signIn(page, USERS.admin, /\/app\/admin$/);
  await page.goto('/app/products');
  await expect(
    page.getByRole('list', { name: 'Product list' }).locator('ion-item', { hasText: PRODUCTS.oldOil.name }),
  ).toContainText('Inactive');

  await page.evaluate(() => localStorage.clear());
  await signIn(page, USERS.rep, /\/app\/rep$/);
  await page.goto('/app/products');
  const list = page.getByRole('list', { name: 'Product list' });
  await expect(list.getByText('Neem Soap 100g')).toBeVisible();
  await expect(list.getByText(PRODUCTS.oldOil.name)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Add' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Import from CSV' })).toHaveCount(0);
  await list.getByText('Neem Soap 100g').click();
  await expect(openModal(page)).toHaveCount(0);

  await page.goto('/app/products/import');
  await expect(page).toHaveURL(/\/app\/rep$/);
});
