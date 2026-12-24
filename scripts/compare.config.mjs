// Used by scripts/compare-engines.mjs.
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: { include: ['scripts/compare.test.mjs'] },
})
