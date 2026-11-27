import { defineConfig } from 'vitest/config';

/**
 * The files coverage counts, relative to api/. COVERAGE_INCLUDE, a
 * comma-separated list, narrows it to one unit's own logic files for that
 * unit's scoped check; without it, coverage counts every source file.
 */
const coverageInclude = process.env.COVERAGE_INCLUDE
  ? process.env.COVERAGE_INCLUDE.split(',')
      .map((path) => path.trim())
      .filter((path) => path !== '')
  : ['src/**/*.ts'];

// The unit and authorization tests. The store contract tests need DynamoDB
// local and have their own config, vitest.contract.config.ts.
export default defineConfig({
  test: {
    include: ['test/unit/**/*.test.ts', 'test/handlers/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: coverageInclude,
      exclude: ['src/contract.ts', 'src/entry/**', '**/*.d.ts'],
      thresholds: { 100: true },
    },
  },
});
