import { defineConfig } from 'vitest/config'

// The storage contract through the API of a running `wisch ui`:
//   cargo build -p wisch-cli && npm run test:ui
export default defineConfig({
  test: { include: ['scripts/ui-contract.test.ts'] },
})
