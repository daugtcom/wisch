import { defineConfig, devices } from '@playwright/test'

// Set E2E_PORT to run several worktrees' e2e suites at once.
const port = Number(process.env.E2E_PORT ?? 9999)

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: devices['Desktop Chrome'],
    },
  ],
  webServer: {
    command: 'node e2e/serve.mjs',
    port,
    timeout: 120000,
    reuseExistingServer: false,
  },
})
