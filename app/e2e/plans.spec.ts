import { expect, test } from '@playwright/test';

import { openModal, shot, signIn } from './helpers';
import type { SupabaseMock } from './supabase-mock';
import { CUSTOMERS, mockSupabase, USERS } from './supabase-mock';

let mock: SupabaseMock;

test.beforeEach(async ({ page }) => {
  mock = await mockSupabase(page);
});

test("a manager plans a rep's day in order and the rep sees it as Today", async ({ page }) => {
  await signIn(page, USERS.manager, /\/app\/manager$/);
  await page.getByRole('button', { name: 'menu' }).click();
  await page.getByRole('list', { name: 'Main menu' }).getByText('Visit plans').click();
  await expect(page).toHaveURL(/\/app\/plans/);

  const reps = page.getByRole('list', { name: 'Reps' });
  await expect(page.getByText('0 of 1 reps have a plan')).toBeVisible();
  await expect(reps.locator('ion-item', { hasText: 'Ravi Kumar' })).toContainText('No plan');
  await reps.getByText('Ravi Kumar').click();
  await expect(page).toHaveURL(/\/app\/plans\/33333333-3333-4333-8333-333333333333\/\d{4}-\d{2}-\d{2}$/);
  await expect(page.getByText('Nothing planned for Ravi Kumar on this day.')).toBeVisible();

  // Ravi's own customers first, then a shop from the whole list.
  await page.getByRole('button', { name: 'Add customers' }).click();
  const picker = openModal(page);
  const choices = picker.getByRole('list', { name: 'Customers to add' });
  await expect(choices.getByText('Sharma Stores')).toBeVisible();
  await expect(choices.getByText('Gupta Medicals')).toHaveCount(0);
  await choices.getByRole('checkbox', { name: /Sharma Stores/ }).click();
  await picker.locator('ion-segment-button[value="all"]').click();
  await choices.getByRole('checkbox', { name: /Gupta Medicals/ }).click();
  await picker.getByRole('button', { name: 'Add 2 to plan' }).click();
  await expect(openModal(page)).toHaveCount(0);

  const stops = page.getByRole('list', { name: 'Planned visits' });
  await expect(stops.getByRole('listitem')).toHaveText([/Sharma Stores/, /Gupta Medicals/]);
  await page.getByRole('button', { name: 'Move Gupta Medicals up' }).click();
  await expect(stops.getByRole('listitem')).toHaveText([/Gupta Medicals/, /Sharma Stores/]);
  await page.getByLabel('Note for the rep').fill('Collect the cheque at Gupta Medicals');
  await shot(page, 'plan-editor');

  await page.getByRole('button', { name: 'Save plan' }).click();
  await expect(page).toHaveURL(/\/app\/plans\?date=/);
  await expect(reps.locator('ion-item', { hasText: 'Ravi Kumar' })).toContainText('2 visits');
  await expect(page.getByText('1 of 1 reps have a plan')).toBeVisible();
  expect(mock.plans()).toHaveLength(1);
  expect(mock.plans()[0]).toMatchObject({
    rep_id: USERS.rep.id,
    customerIds: [CUSTOMERS.gupta.id, CUSTOMERS.sharma.id],
    note: 'Collect the cheque at Gupta Medicals',
  });
  await shot(page, 'plans-day');

  // The rep's home screen is the route, in the manager's order.
  await page.evaluate(() => localStorage.clear());
  await signIn(page, USERS.rep, /\/app\/rep$/);
  await expect(page.getByText('2 visits planned today')).toBeVisible();
  await expect(page.getByRole('complementary', { name: 'Note from your manager' })).toHaveText(
    'Collect the cheque at Gupta Medicals',
  );
  const route = page.getByRole('list', { name: 'Route' });
  await expect(route.getByRole('listitem')).toHaveText([/Gupta Medicals/, /Sharma Stores.*12 MG Road, Kochi/]);
  await expect(route.getByRole('link', { name: 'Call Sharma Stores' })).toHaveAttribute('href', 'tel:9845011111');
  await expect(route.getByRole('link', { name: 'Directions to Sharma Stores' })).toHaveAttribute(
    'href',
    /destination=9\.9312,76\.2673/,
  );
  await shot(page, 'today-rep');

  // Gupta is not assigned to Ravi, but it is on his route, so he can open it.
  await route.getByText('Gupta Medicals').click();
  await expect(page).toHaveURL(new RegExp(`/app/customers/${CUSTOMERS.gupta.id}$`));
  await expect(page.getByRole('heading', { name: 'Gupta Medicals' })).toBeVisible();
});

test('a manager copies the last plan to the next day; the rep can look ahead', async ({ page }) => {
  await signIn(page, USERS.manager, /\/app\/manager$/);
  await page.goto('/app/plans');
  await page.getByRole('list', { name: 'Reps' }).getByText('Ravi Kumar').click();
  await page.getByRole('button', { name: 'Add customers' }).click();
  await openModal(page)
    .getByRole('checkbox', { name: /Sharma Stores/ })
    .click();
  await openModal(page).getByRole('button', { name: 'Add 1 to plan' }).click();
  await page.getByRole('button', { name: 'Save plan' }).click();
  await expect(page.getByRole('list', { name: 'Reps' })).toContainText('1 visit');

  await page.getByRole('button', { name: 'Next day' }).click();
  await expect(page.getByRole('group', { name: 'Day' })).toContainText('Tomorrow');
  await expect(page.getByRole('list', { name: 'Reps' })).toContainText('No plan');
  await page.getByRole('list', { name: 'Reps' }).getByText('Ravi Kumar').click();
  await page.getByRole('button', { name: /^Copy .* · 1 visit$/ }).click();
  await expect(page.getByRole('list', { name: 'Planned visits' })).toContainText('Sharma Stores');
  await page.getByRole('button', { name: 'Save plan' }).click();
  await expect(page.getByRole('list', { name: 'Reps' })).toContainText('1 visit');
  expect(mock.plans()).toHaveLength(2);

  // Clearing a day removes its plan.
  await page.getByRole('list', { name: 'Reps' }).getByText('Ravi Kumar').click();
  await page.getByRole('button', { name: 'Remove Sharma Stores' }).click();
  await page.getByRole('button', { name: 'Clear plan' }).click();
  await expect(page.getByRole('list', { name: 'Reps' })).toContainText('No plan');
  expect(mock.plans()).toHaveLength(1);

  // The rep has today's plan; tomorrow is empty and says so.
  await page.evaluate(() => localStorage.clear());
  await signIn(page, USERS.rep, /\/app\/rep$/);
  await expect(page.getByText('1 visit planned today')).toBeVisible();
  await page.getByRole('button', { name: 'Next day' }).click();
  await expect(page.getByText('No visits planned tomorrow')).toBeVisible();
});

test('admins plan any rep; reps cannot open the planner', async ({ page }) => {
  await signIn(page, USERS.admin, /\/app\/admin$/);
  await page.goto('/app/plans');
  await expect(page.getByRole('list', { name: 'Reps' }).locator('ion-item', { hasText: 'Ravi Kumar' })).toContainText(
    'Team: Manu Nair',
  );

  await page.evaluate(() => localStorage.clear());
  await signIn(page, USERS.rep, /\/app\/rep$/);
  await expect(page.getByText('No visits planned today')).toBeVisible();
  await page.goto('/app/plans');
  await expect(page).toHaveURL(/\/app\/rep$/);
  await page.goto(`/app/plans/${USERS.rep.id}/2026-12-03`);
  await expect(page).toHaveURL(/\/app\/rep$/);
});
