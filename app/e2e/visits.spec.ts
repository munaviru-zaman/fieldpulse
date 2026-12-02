import { expect, test } from '@playwright/test';

import { openModal, shot, signIn } from './helpers';
import type { SupabaseMock } from './supabase-mock';
import { CUSTOMERS, mockSupabase, USERS } from './supabase-mock';

let mock: SupabaseMock;

// A tiny real PNG, so the app can read and shrink it like a camera photo.
const PHOTO = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAGCAIAAABxZ0isAAAAEUlEQVR4nGP4nySGFTEMpAQAxuJGUZSIedgAAAAASUVORK5CYII=',
  'base64',
);

const today = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

test.beforeEach(async ({ page, context }) => {
  mock = await mockSupabase(page);
  // Ravi's manager planned two shops for today.
  mock.plans().push({
    id: 'f0000000-0000-4000-8000-000000000001',
    companyName: 'Acme Traders',
    rep_id: USERS.rep.id,
    plan_date: today(),
    note: null,
    customerIds: [CUSTOMERS.sharma.id, CUSTOMERS.gupta.id],
  });
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: 9.9313, longitude: 76.2674, accuracy: 15 }); // at Sharma Stores
});

test('a rep checks in, checks out with an outcome and photo, and the manager sees the day', async ({
  page,
  context,
}) => {
  await signIn(page, USERS.rep, /\/app\/rep$/);
  const route = page.getByRole('list', { name: 'Route' });
  await expect(page.getByText('2 visits planned today')).toBeVisible();

  // Check in at the first shop.
  await route.getByText('Sharma Stores').click();
  await page.getByRole('button', { name: 'Check in here' }).click();
  await expect(page.getByText(/^Checked in at \d/)).toBeVisible();
  const first = mock.visits()[0];
  expect(first).toMatchObject({ customer_id: CUSTOMERS.sharma.id, check_in_lat: 9.9313, check_in_lng: 76.2674 });
  expect(first?.plan_item_id).not.toBeNull();

  // Today shows where the rep is.
  await page.goto('/app/rep');
  await expect(page.getByRole('link', { name: /Checked in at Sharma Stores/ })).toBeVisible();
  await expect(route.getByRole('listitem').first()).toContainText('Checked in');

  // A second check-in elsewhere is refused until this one is closed.
  await route.getByText('Gupta Medicals').click();
  await expect(page.getByText(/You are checked in at\s+Sharma Stores/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Check in here' })).toHaveCount(0);

  // Check out with outcome, notes and a photo.
  await page.getByRole('link', { name: 'Sharma Stores', exact: true }).click();
  await page.getByRole('button', { name: 'Check out' }).click();
  const sheet = openModal(page);
  await sheet.getByRole('button', { name: 'Finish visit' }).click();
  await expect(sheet.getByRole('alert')).toHaveText('Choose how the visit went.');
  await sheet.getByRole('radio', { name: 'Order taken' }).click();
  await sheet.getByLabel('Notes').fill('Wants 2 more cases of soap next week');
  await sheet.getByLabel('Visit photo').setInputFiles({ name: 'shelf.png', mimeType: 'image/png', buffer: PHOTO });
  await expect(sheet.getByRole('img', { name: 'Photo to attach' })).toBeVisible();
  await shot(page, 'visit-checkout');
  await sheet.getByRole('button', { name: 'Finish visit' }).click();
  await expect(openModal(page)).toHaveCount(0);

  const history = page.getByRole('list', { name: 'Recent visits' });
  await expect(history).toContainText('Order taken');
  await expect(history).toContainText('Wants 2 more cases of soap next week');
  await expect(history).toContainText('20 m from the shop pin');
  await expect(history.getByRole('link', { name: /Photo from/ })).toBeVisible();
  expect(mock.files().size).toBe(1);
  expect(mock.visits()[0]).toMatchObject({ outcome: 'Order taken', photo_path: expect.stringMatching(/\.jpg$/) });
  await shot(page, 'visit-customer');

  // Second shop: not pinned, and checked in from far away.
  await context.setGeolocation({ latitude: 9.98, longitude: 76.3 });
  await page.goto(`/app/customers/${CUSTOMERS.gupta.id}`);
  await page.getByRole('button', { name: 'Check in here' }).click();
  await page.getByRole('button', { name: 'Check out' }).click();
  await openModal(page).getByRole('radio', { name: 'Shop closed' }).click();
  await openModal(page).getByRole('button', { name: 'Finish visit' }).click();
  await expect(page.getByRole('list', { name: 'Recent visits' })).toContainText('Shop closed');

  await page.goto('/app/rep');
  await expect(page.getByRole('region', { name: 'Day progress' })).toContainText('2 of 2');
  await page.getByRole('link', { name: 'See my route for the day' }).click();
  await expect(page).toHaveURL(/\/app\/route$/);
  await expect(page.getByRole('list', { name: 'Visits in order' }).getByRole('listitem')).toHaveText([
    /Sharma Stores.*Order taken/,
    /Gupta Medicals.*Shop closed/,
  ]);
  await expect(page.getByRole('link', { name: 'Open route in Google Maps' })).toHaveAttribute(
    'href',
    /origin=9\.9313,76\.2674&destination=9\.98,76\.3/,
  );

  // The manager sees Ravi's day from Visits.
  await page.evaluate(() => localStorage.clear());
  await signIn(page, USERS.manager, /\/app\/manager$/);
  await page.getByRole('button', { name: 'menu' }).click();
  await page.getByRole('list', { name: 'Main menu' }).getByText('Visits', { exact: true }).click();
  const reps = page.getByRole('list', { name: 'Reps' });
  await expect(reps.locator('ion-item', { hasText: 'Ravi Kumar' })).toContainText('2 visits');
  await expect(reps.locator('ion-item', { hasText: 'Ravi Kumar' })).toContainText('2 of 2 planned');
  await shot(page, 'visits-day');

  await reps.getByText('Ravi Kumar').click();
  await expect(page).toHaveURL(new RegExp(`/app/visits/${USERS.rep.id}/\\d{4}-\\d{2}-\\d{2}$`));
  const day = page.getByRole('list', { name: 'Visits in order' });
  await expect(day.getByRole('listitem').first()).toContainText('20 m from pin');
  await expect(day.getByRole('link', { name: 'Photo at Sharma Stores' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Day summary' })).toContainText('2 of 2');
  await shot(page, 'visits-route');
});

test('reps cannot open the team visits pages', async ({ page }) => {
  await signIn(page, USERS.rep, /\/app\/rep$/);
  await page.goto('/app/visits');
  await expect(page).toHaveURL(/\/app\/rep$/);
  await page.goto(`/app/visits/${USERS.manager.id}/${today()}`);
  await expect(page).toHaveURL(/\/app\/rep$/);
  await page.goto('/app/route');
  await expect(page.getByText('No visits on this day.')).toBeVisible();
});
