import type { Page } from '@playwright/test';
import { expect, test } from '@playwright/test';

import { shot } from './helpers';
import { mockSupabase, USERS } from './supabase-mock';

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
  await shot(page, 'login');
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
  await shot(page, 'admin-mobile');

  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.getByRole('list', { name: 'Main menu' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Main menu' }).getByText('Settings')).toBeVisible();
  await shot(page, 'admin-desktop');

  // Tablet: the menu becomes an icon rail; names stay available to screen readers.
  await page.setViewportSize({ width: 834, height: 1194 });
  await expect(page.locator('ion-menu')).toHaveCSS('--width', '88px');
  await expect(page.getByRole('navigation', { name: 'Tabs' })).toBeHidden();
  await shot(page, 'admin-tablet');
});

test('manager gets the manager dashboard', async ({ page }) => {
  await signIn(page, USERS.manager.email, USERS.manager.password);
  await expect(page).toHaveURL(/\/app\/manager$/);
  await expect(page.getByText('Reps in the field')).toBeVisible();
  await shot(page, 'manager-mobile');
});

test('rep gets Today, a short menu, and cannot open admin pages', async ({ page }) => {
  await signIn(page, USERS.rep.email, USERS.rep.password);
  await expect(page).toHaveURL(/\/app\/rep$/);
  await expect(page.getByText('Visits planned')).toBeVisible();
  await shot(page, 'rep-mobile');

  await page.getByRole('button', { name: 'menu' }).click();
  const menu = page.getByRole('list', { name: 'Main menu' });
  await expect(menu.getByText('Today')).toBeVisible();
  await expect(menu.getByText('Settings')).toHaveCount(0);
  await expect(page.getByText('Field rep')).toBeVisible();
  await shot(page, 'rep-menu');

  await page.goto('/app/admin');
  await expect(page).toHaveURL(/\/app\/rep$/);
});

test('sign-up creates a company and opens the admin dashboard', async ({ page }) => {
  await page.goto('/signup');
  await page.getByLabel('Company name').fill('Kerala Spices Co');
  await page.getByLabel('Your name').fill('Zara Ali');
  await page.getByLabel('Work email').fill('zara@spices.test');
  await page.getByLabel('Password', { exact: true }).fill('long-enough-1');
  await shot(page, 'signup');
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
