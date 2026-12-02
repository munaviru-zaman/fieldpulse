import { expect, test } from '@playwright/test';

import { openModal, shot, signIn } from './helpers';
import type { FakeBill, SupabaseMock } from './supabase-mock';
import { CUSTOMERS, mockSupabase, USERS } from './supabase-mock';

let mock: SupabaseMock;

const PHOTO = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAGCAIAAABxZ0isAAAAEUlEQVR4nGP4nySGFTEMpAQAxuJGUZSIedgAAAAASUVORK5CYII=',
  'base64',
);

function seedBill(
  no: string,
  customerId: string,
  amount: number,
  outstanding: number,
  due: string | null = null,
): FakeBill {
  const b: FakeBill = {
    id: `f0000000-0000-4000-8000-00000000000${mock.bills().length + 1}`,
    companyName: 'Acme Traders',
    customer_id: customerId,
    bill_no: no,
    bill_date: '2026-11-01',
    due_date: due,
    amount,
    outstanding,
  };
  mock.bills().push(b);
  return b;
}

test.beforeEach(async ({ page, context }) => {
  mock = await mockSupabase(page);
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: 9.9312, longitude: 76.2673 });
});

test('an admin imports outstanding bills from a CSV file', async ({ page }) => {
  await signIn(page, USERS.admin, /\/app\/admin$/);
  await page.goto('/app/collections');
  await page.getByRole('link', { name: 'Import bills' }).first().click();
  await expect(page).toHaveURL(/\/app\/collections\/import$/);

  await page.getByLabel('CSV file').setInputFiles({
    name: 'bills.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      'Party Name,Voucher No,Date,Due on,Bill Amount,Pending Amount\n' +
        'Sharma Stores,INV-1041,01-11-2026,15-11-2026,"12,400.00","4,400.00"\n' +
        'gupta  medicals,INV-1052,05-11-2026,,8600,\n' +
        'Nobody Traders,INV-1060,05-11-2026,,500,\n' +
        'Sharma Stores,INV-1099,next week,,100,\n',
    ),
  });
  const check = page.getByRole('region', { name: 'Import check' });
  await expect(check.getByText('3 ready to import')).toBeVisible();
  await expect(check.getByRole('list', { name: 'Problems' })).toContainText(
    'Line 5 Bill date "next week" is not a date',
  );
  await shot(page, 'bills-import');

  await page.getByRole('button', { name: 'Import 3 bills' }).click();
  await expect(page.getByRole('heading', { name: 'Imported 2 new bills' })).toBeVisible();
  await expect(page.getByText('1 rows not imported (line 4: no customer called "Nobody Traders")')).toBeVisible();
  expect(mock.bills().map((b) => [b.bill_no, b.outstanding])).toEqual([
    ['INV-1041', 4400],
    ['INV-1052', 8600],
  ]);

  await page.getByRole('link', { name: 'See bills' }).click();
  await page.locator('ion-segment-button[value="dues"]').click();
  await expect(page.getByRole('region', { name: 'Total due' })).toContainText('₹13,000.00');
  const dues = page.getByRole('list', { name: 'Bills due' });
  await expect(dues.getByRole('listitem').first()).toContainText('Sharma Stores');
  await expect(dues.getByRole('listitem').first()).toContainText('overdue');
});

test('a rep collects a cheque during a visit; it waits for approval', async ({ page }) => {
  seedBill('INV-1041', CUSTOMERS.sharma.id, 12400, 4400, '2026-11-15');
  seedBill('INV-1052', CUSTOMERS.gupta.id, 8600, 8600); // not Ravi's customer
  await signIn(page, USERS.rep, /\/app\/rep$/);
  await page.goto(`/app/customers/${CUSTOMERS.sharma.id}`);
  await page.getByRole('button', { name: 'Check in here' }).click();

  const dues = page.getByRole('region', { name: 'Dues' });
  await expect(dues).toContainText('₹4,400.00 outstanding');
  await dues.getByRole('button', { name: 'Collect on bill INV-1041' }).click();

  const sheet = openModal(page);
  await expect(sheet.getByRole('region', { name: 'Bill' })).toContainText('₹4,400.00');
  await sheet.getByLabel('Amount collected (₹)').fill('5000');
  await sheet.getByRole('radio', { name: 'Cheque' }).click();
  await sheet.getByRole('button', { name: 'Record ₹5,000.00' }).click();
  await expect(sheet.getByRole('alert')).toHaveText('Only ₹4,400.00 is still due on this bill.');
  await sheet.getByLabel('Amount collected (₹)').fill('4000');
  await sheet.getByRole('button', { name: 'Record ₹4,000.00' }).click();
  await expect(sheet.getByRole('alert')).toHaveText('Add the cheque number.');
  await sheet.getByLabel('Cheque number').fill('CHQ 112233');
  await sheet.getByLabel('Notes').fill('Post-dated for Monday');
  await sheet
    .getByLabel('Payment proof photo')
    .setInputFiles({ name: 'cheque.png', mimeType: 'image/png', buffer: PHOTO });
  await expect(sheet.getByAltText('Payment proof to attach')).toBeVisible();
  await shot(page, 'collect-sheet');
  await sheet.getByRole('button', { name: 'Record ₹4,000.00' }).click();

  await expect(dues.getByRole('list', { name: 'Recent collections' })).toContainText('₹4,000.00 Cheque · INV-1041');
  await expect(dues.getByRole('list', { name: 'Recent collections' })).toContainText('Waiting for approval');
  await expect(dues.getByRole('list', { name: 'Outstanding bills' })).toContainText('₹4,000.00 waiting for approval');
  const c = mock.collections()[0];
  expect(c).toMatchObject({ amount: 4000, method: 'Cheque', reference: 'CHQ 112233', status: 'pending' });
  expect(c?.visit_id).toBe(mock.visits()[0]?.id);
  expect(c?.attachment_path).toMatch(new RegExp(`^company-Acme Traders/${USERS.rep.id}/.+\\.jpg$`));
  expect(mock.bills()[0]?.outstanding).toBe(4400); // unchanged until approved
  await shot(page, 'dues-panel');

  // Only ₹400 is left to collect now; the rep sees only their own customer's bill.
  await page.goto('/app/collections');
  const list = page.getByRole('list', { name: 'Bills due' });
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await expect(list).toContainText('₹4,000.00 waiting for approval');
  await expect(page.getByRole('button', { name: /Approve/ })).toHaveCount(0);
});

test('the manager approves one collection and rejects another with a reason', async ({ page }) => {
  const bill = seedBill('INV-1041', CUSTOMERS.sharma.id, 12400, 4400);
  const base = {
    companyName: 'Acme Traders',
    bill_id: bill.id,
    customer_id: CUSTOMERS.sharma.id,
    rep_id: USERS.rep.id,
    notes: null,
    attachment_path: null,
    status: 'pending' as const,
    reviewed_by: null,
    reviewed_at: null,
    review_note: null,
    visit_id: null,
  };
  mock.collections().push(
    {
      ...base,
      id: 'a0000000-0000-4000-8000-000000000001',
      amount: 4000,
      method: 'Cheque',
      reference: 'CHQ 1',
      created_at: '2026-12-02T05:00:00Z',
    },
    {
      ...base,
      id: 'a0000000-0000-4000-8000-000000000002',
      amount: 400,
      method: 'Cash',
      reference: null,
      created_at: '2026-12-02T06:00:00Z',
    },
  );

  await signIn(page, USERS.manager, /\/app\/manager$/);
  await page.getByRole('button', { name: 'menu' }).click();
  await page.getByRole('list', { name: 'Main menu' }).getByText('Collections').click();
  const list = page.getByRole('list', { name: 'Collection list' });
  await expect(list.getByRole('listitem')).toHaveCount(2);
  await expect(list.getByRole('listitem').first()).toContainText('Ravi Kumar');
  await shot(page, 'collections-approve');

  await list.getByRole('button', { name: 'Approve ₹4,000.00 from Sharma Stores' }).click();
  await expect(list.getByRole('listitem')).toHaveCount(1);
  expect(mock.bills()[0]?.outstanding).toBe(400);

  await list.getByRole('button', { name: 'Reject ₹400.00 from Sharma Stores' }).click();
  const alert = page.locator('ion-alert');
  await alert.getByLabel('Reason').fill('Cash not received at office');
  await alert.getByRole('button', { name: 'Reject' }).click();
  await expect(page.getByText('Nothing waiting for approval.')).toBeVisible();
  expect(mock.bills()[0]?.outstanding).toBe(400);

  await page.locator('ion-segment-button[value="rejected"]').click();
  await expect(list).toContainText('Rejected by Manu Nair: “Cash not received at office”');
  await page.locator('ion-segment-button[value="approved"]').click();
  await expect(list).toContainText('Approved by Manu Nair');
});
