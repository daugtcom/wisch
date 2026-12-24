// npx vitest run --config scripts/interop.config.mjs (after cargo test)
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['scripts/interop.test.mjs'],
    fileParallelism: false,
    sequence: { concurrent: false },
  },
})
