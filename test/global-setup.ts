/**
 * Readies the built sites before the tests of the built project run, for the
 * environment in SITE_ENV (msp-prod when it is not set), the same default
 * astro.config.mjs reads:
 * - the shipped site, handed to the tests as inject('distDir'). With
 *   TEST_DIST_DIR set (CI), it is that folder, the site that is deployed;
 *   otherwise it is built into a new temporary folder;
 * - the options build with both switches on (test/astro.options.config.mjs),
 *   always built into the temporary folder, handed to the tests as
 *   inject('optionsDistDir');
 * - the environment's name, handed to them as inject('siteEnv').
 * The builds never touch dist/, and the temporary folder is deleted afterward.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TestProject } from 'vitest/node';
import { readSiteEnv, type SiteEnvName } from '../src/lib/site-env.ts';

declare module 'vitest' {
  export interface ProvidedContext {
    /** Absolute path of the shipped site, built for the tests or named by TEST_DIST_DIR. */
    distDir: string;
    /** Absolute path of the site built with both switches on. */
    optionsDistDir: string;
    /** The site environment both builds are for. */
    siteEnv: SiteEnvName;
  }
}

const siteRoot = fileURLToPath(new URL('..', import.meta.url));

function build(args: string[], what: string): void {
  try {
    execFileSync(process.execPath, [join(siteRoot, 'node_modules/astro/bin/astro.mjs'), 'build', ...args], {
      cwd: siteRoot,
      // Tests make no network request, so Astro's anonymous telemetry is off.
      env: { ...process.env, ASTRO_TELEMETRY_DISABLED: '1' },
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
  if (shipped && !existsSync(join(resolve(siteRoot, shipped), 'index.html'))) {
    throw new Error(`TEST_DIST_DIR names ${shipped}, which holds no built site (no index.html).`);
  }
  const tmp = mkdtempSync(join(tmpdir(), 'mspfleetservice-test-'));
  const cleanup = (): void => rmSync(tmp, { recursive: true, force: true });
  const dist = shipped ? resolve(siteRoot, shipped) : join(tmp, 'dist');
  const optionsDist = join(tmp, 'dist-options');
  try {
    if (!shipped) build(['--outDir', dist], 'site');
    build(['--config', 'test/astro.options.config.mjs', '--outDir', optionsDist], 'options');
  } catch (error) {
    cleanup();
    throw error;
  }
  project.provide('distDir', dist);
  project.provide('optionsDistDir', optionsDist);
  project.provide('siteEnv', environment);
  return cleanup;
}
