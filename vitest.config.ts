import { playwright } from '@vitest/browser-playwright'
import { defineConfig } from 'vitest/config'
import { enginePlugin } from './build/vite-plugin-engine.ts'
import { peerCommands } from './src/storage/test/commands.ts'

// Browser tests run in Chromium; set ALL_BROWSERS=1 to add Firefox and WebKit.
const browsers = process.env.ALL_BROWSERS ? ['chromium', 'firefox', 'webkit'] as const : ['chromium'] as const

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: ['src/**/*.test.{ts,tsx}'],
          exclude: ['src/**/*.browser.test.{ts,tsx}'],
        },
      },
      {
        // The Rust modules, built when a test imports one.
        plugins: [enginePlugin({ lazy: true })],
        test: {
          name: 'browser',
          include: ['src/**/*.browser.test.{ts,tsx}'],
          // A persistent context cannot be shared by parallel files.
          fileParallelism: false,
          browser: {
            enabled: true,
            headless: true,
            commands: peerCommands,
            instances: browsers.map(browser => ({
              browser,
              // Persistent profiles: Playwright's ephemeral WebKit contexts have no OPFS.
              provider: playwright({ persistentContext: `node_modules/.cache/vitest-playwright/${browser}` }),
            })),
          },
        },
      },
    ],
  },
})
