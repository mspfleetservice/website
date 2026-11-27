/**
 * Builds the site twice into one new temporary folder before the tests run:
 * the shipped site, handed to the tests as inject('distDir'), and the options
 * build with both switches on (test/astro.options.config.mjs), handed to them
 * as inject('optionsDistDir'). The builds never touch dist/, and the folder is
 * deleted afterward.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    /** Absolute path of the shipped site, built for the tests. */
    distDir: string;
    /** Absolute path of the site built with both switches on. */
    optionsDistDir: string;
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
  const tmp = mkdtempSync(join(tmpdir(), 'mspfleetservice-test-'));
  const cleanup = (): void => rmSync(tmp, { recursive: true, force: true });
  const dist = join(tmp, 'dist');
  const optionsDist = join(tmp, 'dist-options');
  try {
    build(['--outDir', dist], 'site');
    build(['--config', 'test/astro.options.config.mjs', '--outDir', optionsDist], 'options');
  } catch (error) {
    cleanup();
    throw error;
  }
  project.provide('distDir', dist);
  project.provide('optionsDistDir', optionsDist);
  return cleanup;
}
