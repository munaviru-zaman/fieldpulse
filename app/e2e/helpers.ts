import type { Locator, Page } from '@playwright/test';
import { expect } from '@playwright/test';

const SHOTS = 'test-results/shots';

/** Ionic renders the dialog role inside its shadow root, so locate the open modal element itself. */
export const openModal = (page: Page): Locator => page.locator('ion-modal.show-modal');

export async function signIn(page: Page, user: { email: string; password: string }, home: RegExp): Promise<void> {
  await page.goto('/login');
  await page.getByLabel('Email').fill(user.email);
  await page.getByLabel('Password', { exact: true }).fill(user.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(home);
}

export async function pickOption(page: Page, label: string, option: string): Promise<void> {
  await openModal(page).locator(`ion-select[label="${label}"]`).click();
  await page.locator('ion-popover').getByRole('radio', { name: option }).click();
  await expect(page.locator('ion-popover')).toHaveCount(0);
}

/** Waits for Ionic page transitions to finish so the screenshot is not a blend of two pages. */
export async function shot(page: Page, name: string): Promise<void> {
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'));
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}
