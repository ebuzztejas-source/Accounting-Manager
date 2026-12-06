import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  timeout: 180_000,
  expect: { timeout: 20_000 },
  retries: 1,
  workers: 1, // single worker: shared test DB, sequential flows stay deterministic
  reporter: [
    ['html', { outputFolder: 'logs/e2e-report', open: 'never' }],
    ['line'],
    ['json', { outputFile: 'logs/e2e-results.json' }],
  ],
  outputDir: 'logs/e2e-artifacts',
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3000',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    actionTimeout: 20_000,
    navigationTimeout: 30_000,
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
});
