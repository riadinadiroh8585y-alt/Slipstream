import { defineConfig } from 'vitest/config'

// One test run for the whole repo. Tests never need an API key: they use synthetic fixtures.
export default defineConfig({
  test: {
    include: ['packages/*/src/**/*.test.ts', 'apps/slipstream/test/**/*.test.ts'],
    environment: 'node',
  },
})
