import { configDefaults, defineConfig } from 'vitest/config';

/**
 * The tests that read a build through inject(). Only the built project runs
 * the global setup, which builds the site, the customer app, the admin app
 * and the options build into a temporary folder first, so a run of the unit
 * project alone never starts a build.
 */
const builtTests = [
  'test/page.test.ts',
  'test/options.test.ts',
  'test/not-found.test.ts',
  'test/csp.test.ts',
  'test/app-pages.test.ts',
  'test/site-build.test.ts',
  'test/public-app.test.ts',
];

/**
 * The files coverage counts. COVERAGE_INCLUDE, a comma-separated list, narrows
 * it to one unit's own logic files for that unit's scoped check; without it,
 * coverage counts every logic file of the site and the infrastructure code.
 */
const coverageInclude = process.env.COVERAGE_INCLUDE
  ? process.env.COVERAGE_INCLUDE.split(',')
      .map((path) => path.trim())
      .filter((path) => path !== '')
  : ['src/lib/**', 'src/scripts/**', 'src/data/**', 'infra/**/*.ts'];

// Inline projects inherit the options of this root config, so the root's own
// test block sets neither include nor globalSetup
// (https://vitest.dev/guide/projects#configuration). Coverage is set here
// once, because it covers the whole run, not one project.
export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'built',
          include: builtTests,
          globalSetup: ['test/global-setup.ts'],
        },
      },
      {
        test: {
          name: 'unit',
          include: ['test/**/*.test.ts', 'infra/test/**/*.test.ts'],
          exclude: [...configDefaults.exclude, ...builtTests],
        },
      },
    ],
    coverage: {
      provider: 'v8',
      include: coverageInclude,
      exclude: [
        'src/scripts/entry/**',
        'src/scripts/no-js.mjs',
        '**/*.d.ts',
        'infra/render.ts',
        'infra/scripts/handler-permissions.ts',
        'infra/test/**',
      ],
      thresholds: { 100: true },
    },
  },
});
