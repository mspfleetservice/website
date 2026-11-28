/**
 * Coverage counts every logic file and fails below 100%, in the site's config
 * and in the API's. The lists of counted and excluded files are written out
 * here entry for entry, so widening an exclusion needs a change to this test
 * too. The site's two projects keep the site build to the tests that read it,
 * and the built project builds each app itself, so the root build scripts
 * (section 8.1 of the portal specification) are checked here as written.
 * The Playwright config's server, engines and viewports are the ones section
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
  const origin = 'http://localhost:4321';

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

  it('tests dist/ locally, in Chromium and WebKit, at a phone and a desktop viewport', async () => {
    delete process.env.CI;
    const config = await loadPlaywright();
    expect(config.testDir).toBe('e2e');
    expect(config.forbidOnly).toBe(false);
    expect(config.use?.baseURL).toBe(origin);
    expect(config.webServer).toEqual({ command: 'node e2e/serve.mjs dist', url: origin, reuseExistingServer: false });
    const projects = (config.projects ?? []).map((project) => ({
      name: project.name,
      engine: project.use?.defaultBrowserType,
      viewport: project.use?.viewport,
    }));
    expect(projects).toEqual([
      { name: 'chromium-phone', engine: 'chromium', viewport: { width: 390, height: 844 } },
      { name: 'chromium-desktop', engine: 'chromium', viewport: { width: 1280, height: 800 } },
      { name: 'webkit-phone', engine: 'webkit', viewport: { width: 390, height: 844 } },
      { name: 'webkit-desktop', engine: 'webkit', viewport: { width: 1280, height: 800 } },
    ]);
  });

  it('tests the msp-prod build in CI, where test.only fails the run', async () => {
    process.env.CI = 'true';
    const config = await loadPlaywright();
    expect(config.forbidOnly).toBe(true);
    expect(config.webServer).toEqual({
      command: 'node e2e/serve.mjs build/site/msp-prod',
      url: origin,
      reuseExistingServer: false,
    });
  });
});
