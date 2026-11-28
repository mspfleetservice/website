/**
 * Readies the builds before the tests of the built project run, for the
 * environment in SITE_ENV (msp-prod when it is not set), the same default
 * astro.config.mjs reads:
 * - the three builds of section 6 of the portal specification, the site, the
 *   customer app and the admin app, each handed to the tests by its name in
 *   inject('appDistDirs'), and the site's also as inject('distDir'). With
 *   TEST_DIST_DIR set (CI), they are that folder's site/, portal/ and admin/,
 *   the builds that are deployed; otherwise each is built with its SITE_APP
 *   into a new temporary folder, as dist/<app>;
 * - the options build with both switches on (test/astro.options.config.mjs),
 *   a build of the site, always built into the temporary folder, handed to
 *   the tests as inject('optionsDistDir');
 * - the environment's name, handed to them as inject('siteEnv').
 * The builds never touch dist/, and the temporary folder is deleted afterward.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TestProject } from 'vitest/node';
import { SITE_APPS, type SiteApp } from '../src/lib/site-app.ts';
import { readSiteEnv, type SiteEnvName } from '../src/lib/site-env.ts';

declare module 'vitest' {
  export interface ProvidedContext {
    /** Absolute path of the site's build, built for the tests or named by TEST_DIST_DIR. */
    distDir: string;
    /** Absolute path of each app's build (the site, the customer app, the admin app), by its SITE_APP name. */
    appDistDirs: Record<SiteApp, string>;
    /** Absolute path of the site built with both switches on. */
    optionsDistDir: string;
    /** The site environment every build is for. */
    siteEnv: SiteEnvName;
  }
}

const siteRoot = fileURLToPath(new URL('..', import.meta.url));

function build(app: SiteApp, args: string[], what: string): void {
  try {
    execFileSync(process.execPath, [join(siteRoot, 'node_modules/astro/bin/astro.mjs'), 'build', ...args], {
      cwd: siteRoot,
      // Tests make no network request, so Astro's anonymous telemetry is off.
      env: { ...process.env, SITE_APP: app, ASTRO_TELEMETRY_DISABLED: '1' },
      encoding: 'utf8',
      stdio: 'pipe',
    });
  } catch (error) {
    const { stdout = '', stderr = '' } = error as { stdout?: string; stderr?: string };
    if (!stdout && !stderr) throw error;
    throw new Error(`The ${what} build failed:\n${stdout}\n${stderr}`);
  }
}

export default function setup(project: TestProject): () => void {
  // Checks the name and the environment file before anything is built.
  const { environment } = readSiteEnv(process.env.SITE_ENV ?? 'msp-prod');
  const shipped = process.env.TEST_DIST_DIR;
  if (shipped) {
    for (const app of SITE_APPS) {
      if (!existsSync(join(resolve(siteRoot, shipped), app, 'index.html'))) {
        throw new Error(`TEST_DIST_DIR names ${shipped}, which holds no built ${app} (no ${app}/index.html).`);
      }
    }
  }
  const tmp = mkdtempSync(join(tmpdir(), 'mspfleetservice-test-'));
  const cleanup = (): void => rmSync(tmp, { recursive: true, force: true });
  const dist = shipped ? resolve(siteRoot, shipped) : join(tmp, 'dist');
  const dirs = Object.fromEntries(SITE_APPS.map((app) => [app, join(dist, app)])) as Record<SiteApp, string>;
  const optionsDist = join(tmp, 'dist-options');
  try {
    if (!shipped) for (const app of SITE_APPS) build(app, ['--outDir', dirs[app]], app);
    build('site', ['--config', 'test/astro.options.config.mjs', '--outDir', optionsDist], 'options');
  } catch (error) {
    cleanup();
    throw error;
  }
  project.provide('distDir', dirs.site);
  project.provide('appDistDirs', dirs);
  project.provide('optionsDistDir', optionsDist);
  project.provide('siteEnv', environment);
  return cleanup;
}
