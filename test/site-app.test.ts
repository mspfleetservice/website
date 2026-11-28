/**
 * src/lib/site-app.ts and src/lib/build-env.ts (section 9.1 of the portal
 * specification): the three app names, the host and the folders of each app
 * in each environment, and the build's environment and app read from
 * SITE_ENV and SITE_APP with the defaults of astro.config.mjs.
 */
import { join, sep } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BUILD_ENV_DIR, app, env, readBuildValues } from '../src/lib/build-env';
import { SITE_APPS, appHost, appPaths, readSiteApp, type SiteApp } from '../src/lib/site-app';
import { SITE_ENV_DIR, SITE_ENV_NAMES, readSiteEnv, type SiteEnv } from '../src/lib/site-env';

describe('the app names', () => {
  it('are site, portal and admin, in that order', () => {
    expect(SITE_APPS).toEqual(['site', 'portal', 'admin']);
  });

  it.each(['site', 'portal', 'admin'])('reads "%s"', (name) => {
    expect(readSiteApp(name)).toBe(name);
  });

  it.each(['', 'Site', 'PORTAL', 'admin ', ' portal', 'shop', 'customer', 'portal/', '../site', 'msp-dev'])(
    'fails for "%s", naming the value',
    (name) => {
      expect(() => readSiteApp(name)).toThrow(`Unknown site app "${name}": use site, portal, admin`);
    },
  );
});

describe('appHost', () => {
  it('gives the three hosts of msp-dev', () => {
    const dev = readSiteEnv('msp-dev');
    expect(SITE_APPS.map((name) => appHost(dev, name))).toEqual([
      'dev.mspfleetservice.com',
      'portal.dev.mspfleetservice.com',
      'admin.dev.mspfleetservice.com',
    ]);
  });

  it('gives the three hosts of msp-prod', () => {
    const prod = readSiteEnv('msp-prod');
    expect(SITE_APPS.map((name) => appHost(prod, name))).toEqual([
      'mspfleetservice.com',
      'portal.mspfleetservice.com',
      'admin.mspfleetservice.com',
    ]);
  });

  it('takes each host from its own field of the environment', () => {
    const invented = { siteDomain: 'site.test', portalDomain: 'receipts.test', adminDomain: 'office.test', apiDomain: 'data.test' } as SiteEnv;
    const hosts: Record<SiteApp, string> = { site: 'site.test', portal: 'receipts.test', admin: 'office.test' };
    for (const name of SITE_APPS) expect(appHost(invented, name), name).toBe(hosts[name]);
  });
});

describe('appPaths', () => {
  it("gives the site's folders", () => {
    expect(appPaths('site')).toEqual({ srcDir: './src', publicDir: './public', outDir: './dist/site' });
  });

  it("gives the customer app's folders", () => {
    expect(appPaths('portal')).toEqual({ srcDir: './src/apps/portal', publicDir: './public-app', outDir: './dist/portal' });
  });

  it("gives the admin app's folders", () => {
    expect(appPaths('admin')).toEqual({ srcDir: './src/apps/admin', publicDir: './public-app', outDir: './dist/admin' });
  });

  it('gives each app its own source and output folder, and the two apps one public folder', () => {
    const paths = SITE_APPS.map((name) => appPaths(name));
    expect(new Set(paths.map(({ srcDir }) => srcDir)).size).toBe(3);
    expect(new Set(paths.map(({ outDir }) => outDir)).size).toBe(3);
    expect(paths.map(({ publicDir }) => publicDir)).toEqual(['./public', './public-app', './public-app']);
  });
});

describe('the build values (src/lib/build-env.ts)', () => {
  it('read msp-prod and the site when neither variable is set, as astro.config.mjs does', () => {
    expect(readBuildValues({})).toEqual({ env: readSiteEnv('msp-prod'), app: 'site' });
    expect(readBuildValues({ SITE_ENV: undefined, SITE_APP: undefined })).toEqual({ env: readSiteEnv('msp-prod'), app: 'site' });
  });

  it('read the environment and the app the variables name', () => {
    for (const name of SITE_ENV_NAMES) {
      for (const appName of SITE_APPS) {
        expect(readBuildValues({ SITE_ENV: name, SITE_APP: appName })).toEqual({ env: readSiteEnv(name), app: appName });
      }
    }
    expect(readBuildValues({ SITE_ENV: 'msp-dev' })).toEqual({ env: readSiteEnv('msp-dev'), app: 'site' });
    expect(readBuildValues({ SITE_APP: 'admin' })).toEqual({ env: readSiteEnv('msp-prod'), app: 'admin' });
  });

  it('fail for an environment or an app that is not known, naming it', () => {
    expect(() => readBuildValues({ SITE_ENV: 'msp-test' })).toThrow('Unknown site environment "msp-test": use msp-dev or msp-prod');
    expect(() => readBuildValues({ SITE_ENV: '' })).toThrow('Unknown site environment "": use msp-dev or msp-prod');
    expect(() => readBuildValues({ SITE_ENV: 'msp-dev', SITE_APP: 'shop' })).toThrow('Unknown site app "shop": use site, portal, admin');
    // The default stands in only for a variable that is not set (section 6.1): an empty one is a value, and it fails.
    expect(() => readBuildValues({ SITE_APP: '' })).toThrow('Unknown site app "": use site, portal, admin');
  });

  it('read the environment files of infra/env/ under the folder the build runs in', () => {
    expect(BUILD_ENV_DIR).toBe(join(process.cwd(), 'infra', 'env'));
    // The tests run from the project root, as the build does, so both ways to the folder meet.
    expect(join(BUILD_ENV_DIR, sep)).toBe(SITE_ENV_DIR);
  });

  it("export this run's values, from SITE_ENV and SITE_APP of the process", () => {
    expect({ env, app }).toEqual(readBuildValues(process.env));
    expect(env).toEqual(readSiteEnv(process.env.SITE_ENV ?? 'msp-prod'));
    expect(app).toBe(process.env.SITE_APP ?? 'site');
  });
});

describe('the build values of a run that sets both variables', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('come from SITE_ENV and SITE_APP of the process, not from the defaults', async () => {
    vi.stubEnv('SITE_ENV', 'msp-dev');
    vi.stubEnv('SITE_APP', 'admin');
    vi.resetModules();
    const fresh = await import('../src/lib/build-env');
    expect(fresh.env.environment).toBe('msp-dev');
    expect(fresh.env).toEqual(readSiteEnv('msp-dev'));
    expect(fresh.app).toBe('admin');
  });
});
