/**
 * Builds the site into a new temporary folder before the tests run and hands
 * its path to the tests as inject('distDir'). The build never touches dist/,
 * and the folder is deleted afterward.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    /** Absolute path of the site built for the tests. */
    distDir: string;
  }
}

const siteRoot = fileURLToPath(new URL('..', import.meta.url));

export default function setup(project: TestProject): () => void {
  const tmp = mkdtempSync(join(tmpdir(), 'mspfleetservice-test-'));
  const cleanup = (): void => rmSync(tmp, { recursive: true, force: true });
  const dist = join(tmp, 'dist');
  try {
    execFileSync(process.execPath, [join(siteRoot, 'node_modules/astro/bin/astro.mjs'), 'build', '--outDir', dist], {
      cwd: siteRoot,
      // Tests make no network request, so Astro's anonymous telemetry is off.
      env: { ...process.env, ASTRO_TELEMETRY_DISABLED: '1' },
      encoding: 'utf8',
      stdio: 'pipe',
    });
  } catch (error) {
    cleanup();
    const { stdout = '', stderr = '' } = error as { stdout?: string; stderr?: string };
    if (!stdout && !stderr) throw error;
    throw new Error(`The site build failed:\n${stdout}\n${stderr}`);
  }
  project.provide('distDir', dist);
  return cleanup;
}
