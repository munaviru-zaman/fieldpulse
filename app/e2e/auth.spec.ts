import type { Page } from '@playwright/test';
import { expect, test } from '@playwright/test';

import { mockSupabase, USERS } from './supabase-mock';

const SHOTS = 'test-results/shots';

async function signIn(page: Page, email: string, password: string) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

test.beforeEach(async ({ page }) => {
  await mockSupabase(page);
});

test('signed-out visitors land on the login page', async ({ page }) => {
  await page.goto('/app/admin');
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/login.png` });
});

test('wrong password shows a clear error', async ({ page }) => {
  await signIn(page, USERS.admin.email, 'wrong-password');
  await expect(page.getByRole('alert')).toHaveText('Wrong email or password.');
  await expect(page).toHaveURL(/\/login$/);
});

test('admin gets the admin dashboard and full menu', async ({ page }) => {
  await signIn(page, USERS.admin.email, USERS.admin.password);
  await expect(page).toHaveURL(/\/app\/admin$/);
  await expect(page.getByText('Collections to approve')).toBeVisible();
  await expect(page.locator('p.sub')).toHaveText('Acme Traders');
  await page.screenshot({ path: `${SHOTS}/admin-mobile.png` });

  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.getByRole('list', { name: 'Main menu' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Main menu' }).getByText('Settings')).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/admin-desktop.png` });
});

test('manager gets the manager dashboard', async ({ page }) => {
  await signIn(page, USERS.manager.email, USERS.manager.password);
  await expect(page).toHaveURL(/\/app\/manager$/);
  await expect(page.getByText('Reps in the field')).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/manager-mobile.png` });
});

test('rep gets Today, a short menu, and cannot open admin pages', async ({ page }) => {
  await signIn(page, USERS.rep.email, USERS.rep.password);
  await expect(page).toHaveURL(/\/app\/rep$/);
  await expect(page.getByText('Visits planned')).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/rep-mobile.png` });

  await page.getByRole('button', { name: 'menu' }).click();
  const menu = page.getByRole('list', { name: 'Main menu' });
  await expect(menu.getByText('Today')).toBeVisible();
  await expect(menu.getByText('Settings')).toHaveCount(0);
  await expect(page.getByText('Field rep')).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/rep-menu.png` });

  await page.goto('/app/admin');
  await expect(page).toHaveURL(/\/app\/rep$/);
});

test('sign-up creates a company and opens the admin dashboard', async ({ page }) => {
  await page.goto('/signup');
  await page.getByLabel('Company name').fill('Kerala Spices Co');
  await page.getByLabel('Your name').fill('Zara Ali');
  await page.getByLabel('Work email').fill('zara@spices.test');
  await page.getByLabel('Password', { exact: true }).fill('long-enough-1');
  await page.screenshot({ path: `${SHOTS}/signup.png` });
  await page.getByRole('button', { name: 'Create company' }).click();
  await expect(page).toHaveURL(/\/app\/admin$/);
  await expect(page.locator('p.sub')).toHaveText('Kerala Spices Co');
});

test('sign out returns to login and protects pages again', async ({ page }) => {
  await signIn(page, USERS.manager.email, USERS.manager.password);
  await expect(page).toHaveURL(/\/app\/manager$/);
  await page.getByRole('button', { name: 'menu' }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto('/app/manager');
  await expect(page).toHaveURL(/\/login$/);
});
