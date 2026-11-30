/**
 * Readies the builds before the tests of the built project run, for the
 * environment in SITE_ENV (msp-prod when it is not set), the same default
 * astro.config.mjs reads:
 * - the three builds of section 6 of the portal specification, the site as
 *   the shipped switches build it (the card while the fullSite switch is
 *   off), the customer app and the admin app, each handed to the tests by its name in
 *   inject('appDistDirs'), and the site's also as inject('distDir'). With
 *   TEST_DIST_DIR set (CI), they are that folder's site/, portal/ and admin/,
 *   the builds that are deployed; otherwise each is built with its SITE_APP
 *   into a new temporary folder, as dist/<app>;
 * - the site in each of its two designs, which the fullSite switch of
 *   src/data/options.ts picks between: the full site, handed to the tests as
 *   inject('fullSiteDistDir'), and the one-screen card, as
 *   inject('cardDistDir'). The design the switch picks is the site's build
 *   itself, so its tests read the shipped files; the other is built into the
 *   temporary folder (test/astro.full-site.config.mjs while the switch is
 *   off, test/astro.card.config.mjs while it is on), so both designs keep
 *   their tests whichever is published;
 * - the options build, the full site with both of its switches on
 *   (test/astro.options.config.mjs), also always built into the temporary
 *   folder, handed to the tests as inject('optionsDistDir');
 * - the environment's name, handed to them as inject('siteEnv').
 * The builds never touch dist/, and the temporary folder is deleted afterward.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TestProject } from 'vitest/node';
import { options } from '../src/data/options.ts';
import { SITE_APPS, type SiteApp } from '../src/lib/site-app.ts';
import { readSiteEnv, type SiteEnvName } from '../src/lib/site-env.ts';

declare module 'vitest' {
  export interface ProvidedContext {
    /** Absolute path of the site's build, built for the tests or named by TEST_DIST_DIR. */
    distDir: string;
    /** Absolute path of each app's build (the site, the customer app, the admin app), by its SITE_APP name. */
    appDistDirs: Record<SiteApp, string>;
    /** Absolute path of the full site's build: the site's build while fullSite is on, otherwise one built for the tests. */
    fullSiteDistDir: string;
    /** Absolute path of the card's build: the site's build while fullSite is off, otherwise one built for the tests. */
    cardDistDir: string;
    /** Absolute path of the full site built with both of its switches on. */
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
  // The design the switch does not pick, built from its own config.
  const other = options.fullSite
    ? { name: 'card', config: 'test/astro.card.config.mjs', dir: join(tmp, 'dist-card') }
    : { name: 'full-site', config: 'test/astro.full-site.config.mjs', dir: join(tmp, 'dist-full-site') };
  const fullSiteDist = options.fullSite ? dirs.site : other.dir;
  const cardDist = options.fullSite ? other.dir : dirs.site;
  const optionsDist = join(tmp, 'dist-options');
  try {
    if (!shipped) for (const app of SITE_APPS) build(app, ['--outDir', dirs[app]], app);
    build('site', ['--config', other.config, '--outDir', other.dir], other.name);
    build('site', ['--config', 'test/astro.options.config.mjs', '--outDir', optionsDist], 'options');
  } catch (error) {
    cleanup();
    throw error;
  }
  project.provide('distDir', dirs.site);
  project.provide('appDistDirs', dirs);
  project.provide('fullSiteDistDir', fullSiteDist);
  project.provide('cardDistDir', cardDist);
  project.provide('optionsDistDir', optionsDist);
  project.provide('siteEnv', environment);
  return cleanup;
}
