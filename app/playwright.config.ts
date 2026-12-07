import { defineConfig, devices } from '@playwright/test';

// Own port and the e2e build: tests never reuse a dev server that talks to the real Supabase project.
const baseURL = 'http://localhost:4310'; // not 4300: that is the dev preview, wired to the live project

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  // More parallel browsers overload the dev server on a laptop and cause flaky timeouts.
  workers: 2,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL,
    trace: 'on-first-retry',
  },
  projects: [
    {
      name: 'Mobile Chrome',
      use: { ...devices['Pixel 7'] },
    },
  ],
  webServer: {
    command: 'npx ng serve --configuration e2e --port 4310',
    url: baseURL,
    reuseExistingServer: !process.env.CI,
    timeout: 300_000,
  },
});
