import type { Page } from '@playwright/test';
import { expect, test } from '@playwright/test';

import type { SupabaseMock } from './supabase-mock';
import { mockSupabase, USERS } from './supabase-mock';

const SHOTS = 'test-results/shots';
let mock: SupabaseMock;

/** Ionic renders the dialog role inside its shadow root, so locate the open modal element itself. */
const openModal = (page: Page) => page.locator('ion-modal.show-modal');

async function signIn(page: Page, email: string, password: string) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

async function pickOption(page: Page, label: string, option: string) {
  await openModal(page).locator(`ion-select[label="${label}"]`).click();
  await page.locator('ion-popover').getByRole('radio', { name: option }).click();
  await expect(page.locator('ion-popover')).toHaveCount(0);
}

test.beforeEach(async ({ page }) => {
  mock = await mockSupabase(page);
});

test('admin invites a rep, the rep sets a password and signs in', async ({ page }) => {
  await signIn(page, USERS.admin.email, USERS.admin.password);
  await expect(page).toHaveURL(/\/app\/admin$/);
  await page.goto('/app/team');
  const list = page.getByRole('list', { name: 'Team members' });
  await expect(list.getByText('Ravi Kumar')).toBeVisible();
  await expect(list.getByText('Reports to Manu Nair')).toBeVisible();

  await page.getByRole('button', { name: 'Invite' }).first().click();
  const dialog = openModal(page);
  await dialog.getByLabel('Full name').fill('Priya Menon');
  await dialog.getByLabel('Email').fill('priya@acme.test');
  await pickOption(page, 'Reports to', 'Manu Nair');
  await page.screenshot({ path: `${SHOTS}/team-invite.png` });
  await dialog.getByRole('button', { name: 'Send invite' }).click();

  await expect(page.getByText('Invite sent to priya@acme.test')).toBeVisible();
  await expect(list.getByText('Priya Menon')).toBeVisible();
  await expect(list.locator('ion-item', { hasText: 'Priya Menon' }).getByText('Invited')).toBeVisible();
  expect(mock.user('priya@acme.test')?.managerId).toBe(USERS.manager.id);
  await page.screenshot({ path: `${SHOTS}/team-list.png` });

  // Priya opens the link from her invite email (a fresh browser session).
  await page.evaluate(() => localStorage.clear());
  await page.goto(mock.inviteLink('priya@acme.test'));
  await expect(page.getByRole('heading', { name: 'Welcome, Priya' })).toBeVisible();
  await page.getByLabel('New password').fill('priya-pass-1');
  await page.getByLabel('Repeat password').fill('priya-pass-1');
  await page.screenshot({ path: `${SHOTS}/set-password.png` });
  await page.getByRole('button', { name: 'Set password and continue' }).click();
  await expect(page).toHaveURL(/\/app\/rep$/);
  expect(mock.user('priya@acme.test')?.joinedAt).not.toBeNull();

  // She can sign in normally afterwards.
  await page.getByRole('button', { name: 'menu' }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login$/); // let sign-out finish before reloading the page
  await signIn(page, 'priya@acme.test', 'priya-pass-1');
  await expect(page).toHaveURL(/\/app\/rep$/);
});

test('admin resends an invite to someone who has not joined', async ({ page }) => {
  await signIn(page, USERS.admin.email, USERS.admin.password);
  await expect(page).toHaveURL(/\/app\/admin$/);
  await page.goto('/app/team');
  await page.getByRole('button', { name: 'Invite' }).first().click();
  const invite = openModal(page);
  await invite.getByLabel('Full name').fill('Neha Joseph');
  await invite.getByLabel('Email').fill('neha@acme.test');
  await invite.getByRole('button', { name: 'Send invite' }).click();
  await expect(page.getByText('Invite sent to neha@acme.test')).toBeVisible();

  const list = page.getByRole('list', { name: 'Team members' });
  await list.getByText('Neha Joseph').click();
  const sheet = openModal(page);
  await expect(sheet.getByRole('button', { name: 'Resend invite' })).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/team-resend.png` });
  await sheet.getByRole('button', { name: 'Resend invite' }).click();
  await expect(page.getByText('New invite sent to neha@acme.test')).toBeVisible();
  expect(mock.resends()).toEqual(['neha@acme.test']);

  // Someone who has joined gets no resend button.
  await list.getByText('Ravi Kumar').click();
  await expect(openModal(page).getByRole('button', { name: 'Save' })).toBeVisible();
  await expect(openModal(page).getByRole('button', { name: 'Resend invite' })).toHaveCount(0);
});

test('inviting an existing email shows a clear error', async ({ page }) => {
  await signIn(page, USERS.admin.email, USERS.admin.password);
  await expect(page).toHaveURL(/\/app\/admin$/);
  await page.goto('/app/team');
  await page.getByRole('button', { name: 'Invite' }).first().click();
  const dialog = openModal(page);
  await dialog.getByLabel('Full name').fill('Ravi Again');
  await dialog.getByLabel('Email').fill(USERS.rep.email);
  await dialog.getByRole('button', { name: 'Send invite' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('This email already has a FieldPulse account.');
});

test('admin promotes a rep and deactivates someone', async ({ page }) => {
  await signIn(page, USERS.admin.email, USERS.admin.password);
  await expect(page).toHaveURL(/\/app\/admin$/);
  await page.goto('/app/team');
  const list = page.getByRole('list', { name: 'Team members' });

  await list.getByText('Ravi Kumar').click();
  await pickOption(page, 'Role', 'Manager');
  await openModal(page).getByRole('switch').click();
  await page.screenshot({ path: `${SHOTS}/team-edit.png` });
  await openModal(page).getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Saved changes for Ravi Kumar')).toBeVisible();
  const ravi = list.locator('ion-item', { hasText: 'Ravi Kumar' });
  await expect(ravi.getByText('Manager')).toBeVisible();
  await expect(ravi.getByText('Inactive')).toBeVisible();
  expect(mock.user(USERS.rep.email)?.active).toBe(false);
});

test('a deactivated person cannot sign in', async ({ page }) => {
  mock.user(USERS.rep.email)!.active = false;
  await signIn(page, USERS.rep.email, USERS.rep.password);
  await expect(page.getByRole('alert')).toContainText('no active FieldPulse account');
});

test('managers see the team but cannot invite or edit', async ({ page }) => {
  await signIn(page, USERS.manager.email, USERS.manager.password);
  await expect(page).toHaveURL(/\/app\/manager$/);
  await page.goto('/app/team');
  await expect(page.getByRole('list', { name: 'Team members' }).getByText('Ravi Kumar')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Invite' })).toHaveCount(0);
  await page.getByRole('list', { name: 'Team members' }).getByText('Ravi Kumar').click();
  await expect(page.locator('ion-modal.show-modal')).toHaveCount(0);
});

test('reps cannot open the team page', async ({ page }) => {
  await signIn(page, USERS.rep.email, USERS.rep.password);
  await expect(page).toHaveURL(/\/app\/rep$/);
  await page.goto('/app/team');
  await expect(page).toHaveURL(/\/app\/rep$/);
});

test('an expired invite link says so', async ({ page }) => {
  await page.goto('/set-password');
  await expect(page.getByRole('heading', { name: 'Link expired' })).toBeVisible();
});

// A failed link must not offer a password change to whoever is already signed in on this device.
test('a signed-in admin opening a failed or bare link cannot change their password', async ({ page }) => {
  await signIn(page, USERS.admin.email, USERS.admin.password);
  await expect(page).toHaveURL(/\/app\/admin$/);
  for (const url of [
    '/set-password#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired',
    '/set-password',
  ]) {
    await page.goto(url);
    await page.reload(); // start the app fresh on this URL, as opening an email link does
    await expect(page.getByRole('heading', { name: 'Link expired' })).toBeVisible();
    await expect(page.getByLabel('New password')).toHaveCount(0);
  }
});
