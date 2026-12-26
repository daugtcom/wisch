import { defineConfig, devices } from '@playwright/test'

// `wisch ui` itself, which starts its own server per test:
//   mise run build:wisch && mise exec -- npm run test:e2e:ui
export default defineConfig({
  testDir: '.',
  timeout: 90_000,
  reporter: process.env.CI ? 'github' : 'list',
  outputDir: '../test-results',
  use: { trace: 'retain-on-failure' },
  projects: [
    { name: 'chromium', use: devices['Desktop Chrome'] },
    ...(process.env.ALL_BROWSERS
      ? [
          { name: 'firefox', use: devices['Desktop Firefox'] },
          { name: 'webkit', use: devices['Desktop Safari'] },
        ]
      : []),
  ],
})
