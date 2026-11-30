/**
 * Coverage counts every logic file and fails below 100%, in the site's config
 * and in the API's. The lists of counted and excluded files are written out
 * here entry for entry, so widening an exclusion needs a change to this test
 * too. The site's two projects keep the site build to the tests that read it,
 * and the built project builds each app itself, so the root build scripts
 * (section 8.1 of the portal specification) are checked here as written.
 * The Playwright config's servers, engines and viewports are the ones section
 * 9.3 of the portal specification fixes.
 */
import { readFileSync } from 'node:fs';
import type { PlaywrightTestConfig } from '@playwright/test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configDefaults } from 'vitest/config';
import type { ViteUserConfig } from 'vitest/config';

const builtTests = [
  'test/page.test.ts',
  'test/options.test.ts',
  'test/not-found.test.ts',
  'test/csp.test.ts',
  'test/app-pages.test.ts',
  'test/site-build.test.ts',
  'test/public-app.test.ts',
];

const saved = process.env.COVERAGE_INCLUDE;

beforeEach(() => {
  delete process.env.COVERAGE_INCLUDE;
  vi.resetModules();
});

afterEach(() => {
  if (saved === undefined) delete process.env.COVERAGE_INCLUDE;
  else process.env.COVERAGE_INCLUDE = saved;
});

/** Evaluates a config file afresh, so it reads COVERAGE_INCLUDE as it is now. */
async function load(which: 'site' | 'api'): Promise<ViteUserConfig> {
  const module = which === 'site' ? await import('../vitest.config.ts') : await import('../api/vitest.config.ts');
  return module.default as ViteUserConfig;
}

interface CoverageShape {
  provider?: string;
  include?: string[];
  exclude?: string[];
  thresholds?: Record<string, unknown>;
}

function coverageOf(config: ViteUserConfig): CoverageShape {
  return (config.test?.coverage ?? {}) as CoverageShape;
}

interface ProjectShape {
  test?: { name?: string; include?: string[]; exclude?: string[]; globalSetup?: string[] };
}

describe('the site config', () => {
  it('counts the site and infrastructure logic, minus the listed exclusions, at 100%', async () => {
    const coverage = coverageOf(await load('site'));
    expect(coverage.provider).toBe('v8');
    expect(coverage.include).toEqual(['src/lib/**', 'src/scripts/**', 'src/data/**', 'infra/**/*.ts']);
    expect(coverage.exclude).toEqual([
      'src/scripts/entry/**',
      'src/scripts/no-js.mjs',
      '**/*.d.ts',
      'infra/render.ts',
      'infra/scripts/handler-permissions.ts',
      'infra/test/**',
    ]);
    expect(coverage.thresholds?.['100']).toBe(true);
    expect(Object.keys(coverage.thresholds ?? {})).toEqual(['100']);
  });

  it('counts only the files COVERAGE_INCLUDE names when it is set', async () => {
    process.env.COVERAGE_INCLUDE = 'src/lib/hours.ts, src/lib/text.ts,,';
    const coverage = coverageOf(await load('site'));
    expect(coverage.include).toEqual(['src/lib/hours.ts', 'src/lib/text.ts']);
    expect(coverage.exclude).toHaveLength(6);
    expect(coverage.thresholds?.['100']).toBe(true);
  });

  it('counts the default list when COVERAGE_INCLUDE is empty', async () => {
    process.env.COVERAGE_INCLUDE = '';
    expect(coverageOf(await load('site')).include).toEqual(['src/lib/**', 'src/scripts/**', 'src/data/**', 'infra/**/*.ts']);
  });

  it('has two projects, and only the built one builds the site', async () => {
    const config = await load('site');
    expect(config.test?.include).toBeUndefined();
    expect(config.test?.globalSetup).toBeUndefined();
    const projects = (config.test?.projects ?? []) as ProjectShape[];
    expect(projects.map((project) => project.test?.name)).toEqual(['built', 'unit']);
    const [built, unit] = projects;
    expect(built.test?.include).toEqual(builtTests);
    expect(built.test?.globalSetup).toEqual(['test/global-setup.ts']);
    expect(unit.test?.include).toEqual(['test/**/*.test.ts', 'infra/test/**/*.test.ts']);
    expect(unit.test?.exclude).toEqual([...configDefaults.exclude, ...builtTests]);
    expect(unit.test?.globalSetup).toBeUndefined();
  });
});

describe('the build scripts', () => {
  const { scripts } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
    scripts: Record<string, string>;
  };

  it('build all three apps, the site first, as section 8.1 writes them', () => {
    expect(scripts.build).toBe('pnpm build:site && pnpm build:portal && pnpm build:admin');
    for (const app of ['site', 'portal', 'admin']) {
      expect(scripts[`build:${app}`]).toBe(`SITE_APP=${app} ASTRO_TELEMETRY_DISABLED=1 astro build`);
    }
  });
});

describe('the API config', () => {
  it('counts every API source file except the types and the entry files, at 100%', async () => {
    const config = await load('api');
    const coverage = coverageOf(config);
    expect(config.test?.include).toEqual(['test/unit/**/*.test.ts', 'test/handlers/**/*.test.ts']);
    expect(coverage.provider).toBe('v8');
    expect(coverage.include).toEqual(['src/**/*.ts']);
    expect(coverage.exclude).toEqual(['src/contract.ts', 'src/entry/**', '**/*.d.ts']);
    expect(coverage.thresholds?.['100']).toBe(true);
    expect(Object.keys(coverage.thresholds ?? {})).toEqual(['100']);
  });

  it('counts only the files COVERAGE_INCLUDE names when it is set', async () => {
    process.env.COVERAGE_INCLUDE = 'src/routes.ts, src/lib/http.ts,,';
    expect(coverageOf(await load('api')).include).toEqual(['src/routes.ts', 'src/lib/http.ts']);
  });

  it('counts the default list when COVERAGE_INCLUDE is empty', async () => {
    process.env.COVERAGE_INCLUDE = '';
    expect(coverageOf(await load('api')).include).toEqual(['src/**/*.ts']);
  });

  it('keeps the contract tests out of the coverage run, in their own config with no coverage', async () => {
    const module = await import('../api/vitest.contract.config.ts');
    const config = module.default as ViteUserConfig;
    expect(config.test?.include).toEqual(['test/contract/**/*.test.ts']);
    expect(config.test?.coverage).toBeUndefined();
  });
});

describe('the Playwright config', () => {
  const savedCi = process.env.CI;
  /** Each server of the browser tests: the app it serves, its folder of specs and its port. */
  const servers = [
    { server: 'site', app: 'site', port: 4321 },
    { server: 'portal', app: 'portal', port: 4322 },
    { server: 'admin', app: 'admin', port: 4323 },
    // The full site's private preview, which `pnpm build:preview` builds first, whatever the fullSite switch says.
    { server: 'full-site', app: 'site', port: 4324 },
  ] as const;

  afterEach(() => {
    if (savedCi === undefined) delete process.env.CI;
    else process.env.CI = savedCi;
  });

  /** Evaluates the config afresh, so it reads CI as it is now. */
  async function loadPlaywright(): Promise<PlaywrightTestConfig> {
    vi.resetModules();
    const module = await import('../playwright.config.ts');
    return module.default;
  }

  /** The web servers the config starts: one for each app, from `build`, and the full site's preview, built first. */
  function serversFrom(build: string): unknown[] {
    return servers.map(({ server, app, port }) =>
      server === 'full-site'
        ? {
            command: `pnpm build:preview && node e2e/serve.mjs build/preview/site ${port}`,
            url: `http://localhost:${port}`,
            reuseExistingServer: false,
            timeout: 240_000,
          }
        : { command: `node e2e/serve.mjs ${build}/${app} ${port}`, url: `http://localhost:${port}`, reuseExistingServer: false },
    );
  }

  it('serves dist/<app> locally, each app on its own port, with test.only allowed', async () => {
    delete process.env.CI;
    const config = await loadPlaywright();
    expect(config.testDir).toBe('e2e');
    expect(config.forbidOnly).toBe(false);
    // With several web servers, each project sets its own base URL (https://playwright.dev/docs/test-webserver).
    expect(config.use?.baseURL).toBeUndefined();
    expect(config.webServer).toEqual(serversFrom('dist'));
  });

  it('serves the msp-prod builds in CI, where test.only fails the run', async () => {
    process.env.CI = 'true';
    const config = await loadPlaywright();
    expect(config.forbidOnly).toBe(true);
    expect(config.webServer).toEqual(serversFrom('build/site/msp-prod'));
  });

  it('runs each app\'s specs in Chromium and WebKit, at a phone and a desktop viewport, against its own server', async () => {
    delete process.env.CI;
    const config = await loadPlaywright();
    const projects = (config.projects ?? []).map((project) => ({
      name: project.name,
      testDir: project.testDir,
      engine: project.use?.defaultBrowserType,
      viewport: project.use?.viewport,
      baseURL: project.use?.baseURL,
      app: (project.use as { app?: unknown } | undefined)?.app,
    }));
    expect(projects).toEqual(
      servers.flatMap(({ server, app, port }) =>
        (['chromium', 'webkit'] as const).flatMap((engine) =>
          [
            { name: 'phone', viewport: { width: 390, height: 844 } },
            { name: 'desktop', viewport: { width: 1280, height: 800 } },
          ].map(({ name, viewport }) => ({
            name: `${server}-${engine}-${name}`,
            testDir: `e2e/${server}`,
            engine,
            viewport,
            baseURL: `http://localhost:${port}`,
            app,
          })),
        ),
      ),
    );
  });
});
