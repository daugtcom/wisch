import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: 'http://127.0.0.1:9999',
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: devices['Desktop Chrome'],
    },
    // Opt in with ALL_BROWSERS=1 after `npx playwright install firefox webkit`.
    ...(process.env.ALL_BROWSERS ? [
      { name: 'firefox', use: devices['Desktop Firefox'] },
      { name: 'webkit', use: devices['Desktop Safari'] },
    ] : []),
  ],
  webServer: {
    command: 'node e2e/serve.mjs',
    port: 9999,
    timeout: 120000,
    reuseExistingServer: false,
  },
})
