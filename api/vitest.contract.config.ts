import { defineConfig } from 'vitest/config';

// The store contract tests: one suite run against the in-memory store and
// against DynamoDB local, which runs in CI. They measure no coverage; the
// unit tests in vitest.config.ts do.
export default defineConfig({
  test: {
    include: ['test/contract/**/*.test.ts'],
  },
});
