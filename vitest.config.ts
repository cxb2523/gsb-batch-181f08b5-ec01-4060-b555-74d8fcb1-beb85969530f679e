import { defineConfig, configDefaults } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    setupFiles: ['./vitest.setup.ts'],
    globals: true,
    // tests/*.test.mjs are node:test runner suites (run via `node --test`),
    // not vitest files — keep them out of the vitest run.
    exclude: [...configDefaults.exclude, 'tests/**'],
  },
});
