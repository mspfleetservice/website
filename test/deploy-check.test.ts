/**
 * src/lib/deploy-check.ts and scripts/deploy-hosts.ts (section 8.5 of the
 * portal specification): the build marker that every app's build carries,
 * with the commit the workflow gives the build or the word local without
 * one, and the hosts file that the last step of each deploy job reads.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { AstroIntegration } from 'astro';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOCAL_BUILD, MARKER_FILE, buildCommit, buildMarker, checkHosts, hostsFileFor, markerText } from '../src/lib/deploy-check';
import { SITE_APPS } from '../src/lib/site-app';
import { SITE_ENV_NAMES, readSiteEnv, type SiteEnv } from '../src/lib/site-env';

const root = fileURLToPath(new URL('..', import.meta.url));

/** Two invented commit IDs, in the form github.sha gives. */
const commit = '0123456789abcdef0123456789abcdef01234567';
const otherCommit = 'fedcba9876543210fedcba9876543210fedcba98';

type BuildDone = Extract<NonNullable<AstroIntegration['hooks']['astro:build:done']>, (...args: never[]) => unknown>;

/** Runs an integration's astro:build:done hook on the folder out, as Astro does once the pages are written. */
async function buildDone(integration: AstroIntegration, out: string): Promise<void> {
  const hook = integration.hooks['astro:build:done'] as BuildDone;
  await hook({ dir: pathToFileURL(`${out}/`), pages: [], assets: new Map(), logger: undefined as never });
}

let out = '';

beforeEach(() => {
  out = mkdtempSync(join(tmpdir(), 'deploy-check-'));
});

afterEach(() => {
  rmSync(out, { recursive: true, force: true });
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('buildCommit', () => {
  it('is local without SITE_COMMIT, or with an empty one', () => {
    expect(LOCAL_BUILD).toBe('local');
    expect(buildCommit(undefined)).toBe('local');
    expect(buildCommit('')).toBe('local');
  });

  it.each([commit, otherCommit, '0'.repeat(40)])('is the commit for the full commit ID %s', (value) => {
    expect(buildCommit(value)).toBe(value);
  });

  it.each([
    commit.toUpperCase(),
    commit.slice(1),
    `${commit}0`,
    `${commit}\n`,
    ` ${commit}`,
    `${commit.slice(0, 39)}g`,
    'local',
    'main',
    'refs/heads/main',
    '${{ github.sha }}',
  ])('fails for "%s", naming the value', (value) => {
    expect(() => buildCommit(value)).toThrow(`SITE_COMMIT must be a full commit ID, 40 lowercase hexadecimal digits, not "${value}"`);
  });
});

describe('the marker', () => {
  it('is version.txt', () => {
    expect(MARKER_FILE).toBe('version.txt');
  });

  it('holds the commit and a newline, or local and a newline', () => {
    expect(markerText(commit)).toBe(`${commit}\n`);
    expect(markerText(buildCommit(undefined))).toBe('local\n');
  });

  it('is written by the integration at the root of the output folder, once the build is done', async () => {
    const integration = buildMarker(commit);
    expect(integration.name).toBe('build-marker');
    expect(Object.keys(integration.hooks)).toEqual(['astro:build:done']);
    writeFileSync(join(out, 'index.html'), '<!doctype html><title>Page</title>\n');
    await buildDone(integration, out);
    expect(readdirSync(out).sort()).toEqual(['index.html', 'version.txt']);
    expect(readFileSync(join(out, 'version.txt'), 'utf8')).toBe(`${commit}\n`);
    expect(readFileSync(join(out, 'index.html'), 'utf8')).toBe('<!doctype html><title>Page</title>\n');
  });

  it('holds local when the build has no commit', async () => {
    await buildDone(buildMarker(buildCommit(undefined)), out);
    expect(readFileSync(join(out, 'version.txt'), 'utf8')).toBe('local\n');
  });

  it('replaces a marker the folder already holds', async () => {
    writeFileSync(join(out, 'version.txt'), `${otherCommit}\n`);
    await buildDone(buildMarker(commit), out);
    expect(readFileSync(join(out, 'version.txt'), 'utf8')).toBe(`${commit}\n`);
  });
});

describe('astro.config.mjs', () => {
  /** The build marker integration of the config, as SITE_COMMIT is now set. */
  async function configMarker(): Promise<AstroIntegration> {
    const config = (await import('../astro.config.mjs')).default;
    const integrations = (config.integrations ?? []) as AstroIntegration[];
    expect(integrations.map((integration) => integration.name)).toEqual(['build-marker']);
    return integrations[0] as AstroIntegration;
  }

  // Each app's build loads the config afresh with its own SITE_APP; afterEach resets the module cache.
  it.each(SITE_APPS)('writes the commit of SITE_COMMIT into the marker of the %s build', async (app) => {
    vi.stubEnv('SITE_APP', app);
    vi.stubEnv('SITE_COMMIT', commit);
    await buildDone(await configMarker(), out);
    expect(readFileSync(join(out, 'version.txt'), 'utf8')).toBe(`${commit}\n`);
  });

  it.each(SITE_APPS)('writes local into the marker of the %s build without SITE_COMMIT', async (app) => {
    vi.stubEnv('SITE_APP', app);
    vi.stubEnv('SITE_COMMIT', undefined);
    await buildDone(await configMarker(), out);
    expect(readFileSync(join(out, 'version.txt'), 'utf8')).toBe('local\n');
  });

  it('fails the build for a SITE_COMMIT that is not a full commit ID', async () => {
    vi.stubEnv('SITE_COMMIT', 'main');
    await expect(import('../astro.config.mjs')).rejects.toThrow('SITE_COMMIT must be a full commit ID');
  });
});

describe('checkHosts', () => {
  it('lists the site, the customer app, the admin app and the API, one "<name> <host>" line each, in that order', () => {
    const env: SiteEnv = {
      ...readSiteEnv('msp-dev'),
      siteDomain: 'site.example.test',
      portalDomain: 'portal.example.test',
      adminDomain: 'admin.example.test',
      apiDomain: 'api.example.test',
    };
    expect(checkHosts(env)).toBe('site site.example.test\nportal portal.example.test\nadmin admin.example.test\napi api.example.test\n');
  });

  it.each(SITE_ENV_NAMES)('names the hosts of the environment file of %s', (name) => {
    const env = readSiteEnv(name);
    expect(checkHosts(env)).toBe(`site ${env.siteDomain}\nportal ${env.portalDomain}\nadmin ${env.adminDomain}\napi ${env.apiDomain}\n`);
  });
});

describe('hostsFileFor', () => {
  it.each(SITE_ENV_NAMES)('is the hosts file of %s for its name', (name) => {
    expect(hostsFileFor(name)).toBe(checkHosts(readSiteEnv(name)));
  });

  it.each([undefined, '', 'msp-staging', 'MSP-DEV'])('fails for the name %s: it has no default', (name) => {
    expect(() => hostsFileFor(name)).toThrow(`Unknown site environment "${name ?? ''}"`);
  });
});

describe('scripts/deploy-hosts.ts', () => {
  const script = join(root, 'scripts', 'deploy-hosts.ts');
  const run = (siteEnv: string | undefined) => {
    const env: NodeJS.ProcessEnv = { ...process.env };
    delete env['SITE_ENV'];
    if (siteEnv !== undefined) env['SITE_ENV'] = siteEnv;
    return spawnSync(process.execPath, [script], { cwd: root, env, encoding: 'utf8' });
  };

  it.each(SITE_ENV_NAMES)('prints the hosts file of %s', (name) => {
    expect(execFileSync(process.execPath, [script], { cwd: root, env: { ...process.env, SITE_ENV: name }, encoding: 'utf8' })).toBe(
      checkHosts(readSiteEnv(name)),
    );
  });

  it.each([undefined, '', 'msp-staging'])('fails, printing nothing, for SITE_ENV %s', (value) => {
    const result = run(value);
    expect(result.status).not.toBe(0);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain(`Unknown site environment "${value ?? ''}"`);
  });
});
