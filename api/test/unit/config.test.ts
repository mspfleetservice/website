/**
 * The configuration (sections 8.4 and 9.1): every variable is read, each
 * missing, empty or malformed one fails with its name and never its value,
 * and the result is frozen. The origins come from the environment files, so
 * the test follows them: the two app origins, `PORTAL_ORIGIN` and
 * `ADMIN_ORIGIN`, replace the marketing site's, which is no longer read.
 */
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CONFIG_VARIABLES, ConfigError, readConfig, type ConfigVariable } from '../../src/config.ts';

const readJson = (path: string): Record<string, unknown> =>
  JSON.parse(readFileSync(new URL(`../../../infra/env/${path}`, import.meta.url), 'utf8')) as Record<string, unknown>;

const shared = readJson('shared.json');
const region = shared.region as string;

/** The variable the first build read for the marketing site's origin, written so that a search for it finds no reader. */
const OLD_SITE_VARIABLE = ['SITE', 'ORIGIN'].join('_');

/**
 * The managed-login host of a pool as the template sets it (section 8.1): the
 * prefix domain while the environment file still names a prefix, otherwise
 * the custom login domain.
 */
const loginHost = (prefix: unknown, custom: unknown): string =>
  typeof prefix === 'string' ? `${prefix}.auth.${region}.amazoncognito.com` : (custom as string);

/** A complete environment as the template sets it for one deployment. */
function environment(file: 'msp-dev.json' | 'msp-prod.json'): Record<ConfigVariable, string> {
  const env = readJson(file);
  return {
    TABLE_NAME: 'site-data',
    RECEIPTS_BUCKET: 'site-receipts-111122223333',
    PORTAL_ORIGIN: `https://${env.portalDomain as string}`,
    ADMIN_ORIGIN: `https://${env.adminDomain as string}`,
    API_ORIGIN: `https://${env.apiDomain as string}`,
    CUSTOMER_POOL_ID: `${region}_CustPool1`,
    CUSTOMER_CLIENT_ID: '1example23456789customer',
    CUSTOMER_LOGIN_DOMAIN: loginHost(env.customerLoginPrefix, env.customerLoginDomain),
    ADMIN_POOL_ID: `${region}_StaffPool2`,
    ADMIN_CLIENT_ID: '1example23456789staff',
    ADMIN_LOGIN_DOMAIN: loginHost(env.adminLoginPrefix, env.adminLoginDomain),
    AWS_REGION: region,
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('readConfig', () => {
  it.each(['msp-dev.json', 'msp-prod.json'] as const)('reads every variable of %s', (file) => {
    const env = environment(file);
    const config = readConfig(env);
    expect(config).toEqual({
      region,
      tableName: 'site-data',
      receiptsBucket: 'site-receipts-111122223333',
      portalOrigin: env.PORTAL_ORIGIN,
      adminOrigin: env.ADMIN_ORIGIN,
      apiOrigin: env.API_ORIGIN,
      customer: {
        poolId: env.CUSTOMER_POOL_ID,
        clientId: env.CUSTOMER_CLIENT_ID,
        loginDomain: env.CUSTOMER_LOGIN_DOMAIN,
        issuer: `https://cognito-idp.${region}.amazonaws.com/${env.CUSTOMER_POOL_ID}`,
      },
      admin: {
        poolId: env.ADMIN_POOL_ID,
        clientId: env.ADMIN_CLIENT_ID,
        loginDomain: env.ADMIN_LOGIN_DOMAIN,
        issuer: `https://cognito-idp.${region}.amazonaws.com/${env.ADMIN_POOL_ID}`,
      },
    });
  });

  it('lists every variable it reads', () => {
    expect(Object.keys(environment('msp-dev.json')).sort()).toEqual([...CONFIG_VARIABLES].sort());
  });

  it('reads the two app origins of each environment, and they are the apps of the environment files', () => {
    for (const file of ['msp-dev.json', 'msp-prod.json'] as const) {
      const env = readJson(file);
      const config = readConfig(environment(file));
      expect(config.portalOrigin).toBe(`https://${env.portalDomain as string}`);
      expect(config.adminOrigin).toBe(`https://${env.adminDomain as string}`);
      expect([config.portalOrigin, config.adminOrigin]).not.toContain(`https://${env.siteDomain as string}`);
    }
    expect(readConfig(environment('msp-dev.json')).portalOrigin).toBe('https://portal.dev.mspfleetservice.com');
    expect(readConfig(environment('msp-prod.json')).adminOrigin).toBe('https://admin.mspfleetservice.com');
  });

  it("no longer reads the marketing site's origin variable", () => {
    expect(CONFIG_VARIABLES as readonly string[]).not.toContain(OLD_SITE_VARIABLE);
    expect(CONFIG_VARIABLES).toEqual(expect.arrayContaining(['PORTAL_ORIGIN', 'ADMIN_ORIGIN']));
    // A value of the old variable, valid or not, changes nothing.
    const base = environment('msp-prod.json');
    const expected = readConfig(base);
    for (const value of ['https://mspfleetservice.com', 'not an origin']) {
      const config = readConfig({ ...base, [OLD_SITE_VARIABLE]: value });
      expect(config).toEqual(expected);
      expect(JSON.stringify(config)).not.toContain(value);
    }
    // The old variable cannot stand in for the new ones.
    const { PORTAL_ORIGIN: portal, ...withoutPortal } = base;
    expect(() => readConfig({ ...withoutPortal, [OLD_SITE_VARIABLE]: portal })).toThrow(
      'The environment variable PORTAL_ORIGIN is missing or empty.',
    );
  });

  it('reads the custom login domains of each environment as the login hosts', () => {
    for (const file of ['msp-dev.json', 'msp-prod.json'] as const) {
      const env = readJson(file);
      const config = readConfig({
        ...environment(file),
        CUSTOMER_LOGIN_DOMAIN: env.customerLoginDomain as string,
        ADMIN_LOGIN_DOMAIN: env.adminLoginDomain as string,
      });
      expect(config.customer.loginDomain).toBe(env.customerLoginDomain);
      expect(config.admin.loginDomain).toBe(env.adminLoginDomain);
    }
  });

  it('fails when the two app origins are the same, naming both and neither value', () => {
    const base = environment('msp-dev.json');
    const env = { ...base, ADMIN_ORIGIN: base.PORTAL_ORIGIN };
    expect(() => readConfig(env)).toThrow(ConfigError);
    expect(() => readConfig(env)).toThrow('The environment variables PORTAL_ORIGIN and ADMIN_ORIGIN must differ.');
    try {
      readConfig(env);
    } catch (error) {
      expect((error as Error).message).not.toContain(base.PORTAL_ORIGIN);
    }
  });

  it('cannot be changed at run time', () => {
    const config = readConfig(environment('msp-prod.json'));
    expect(Object.isFrozen(config)).toBe(true);
    expect(Object.isFrozen(config.customer)).toBe(true);
    expect(Object.isFrozen(config.admin)).toBe(true);
  });

  for (const name of CONFIG_VARIABLES) {
    it(`fails with the name ${name} when it is missing, empty or blank`, () => {
      for (const value of [undefined, '', '   ']) {
        const env: Record<string, string | undefined> = { ...environment('msp-dev.json'), [name]: value };
        expect(() => readConfig(env)).toThrow(ConfigError);
        expect(() => readConfig(env)).toThrow(`The environment variable ${name} is missing or empty.`);
      }
    });
  }

  const malformed: [ConfigVariable, string][] = [
    ['TABLE_NAME', 'site data'],
    ['TABLE_NAME', 'q1'],
    ['RECEIPTS_BUCKET', 'Site_Receipts'],
    ['RECEIPTS_BUCKET', 'site-receipts-'],
    ['PORTAL_ORIGIN', 'http://portal.example.com'],
    ['PORTAL_ORIGIN', 'https://portal.example.com/'],
    ['PORTAL_ORIGIN', 'https://portal.example.com:8443'],
    ['PORTAL_ORIGIN', 'https://Portal.Example.com'],
    ['PORTAL_ORIGIN', 'https://localhost'],
    ['ADMIN_ORIGIN', 'admin.example.com'],
    ['ADMIN_ORIGIN', 'https://admin.example.com/'],
    ['ADMIN_ORIGIN', 'https://admin.example.com/customer/'],
    ['API_ORIGIN', 'api.example.com'],
    ['API_ORIGIN', ' https://api.example.com'],
    ['CUSTOMER_POOL_ID', 'us-east-1-nounderscore'],
    ['CUSTOMER_CLIENT_ID', 'client-id'],
    ['CUSTOMER_LOGIN_DOMAIN', 'https://login.example.com'],
    ['ADMIN_POOL_ID', 'us-east-1_bad!'],
    ['ADMIN_CLIENT_ID', 'client id'],
    ['ADMIN_LOGIN_DOMAIN', '-login.example.com'],
    ['AWS_REGION', 'US-EAST-1'],
    ['AWS_REGION', 'useast1'],
  ];

  it.each(malformed)('fails with the name %s when its value is %j, without the value', (name, value) => {
    const env = { ...environment('msp-dev.json'), [name]: value };
    expect(() => readConfig(env)).toThrow(`The environment variable ${name} is not valid.`);
    try {
      readConfig(env);
    } catch (error) {
      expect((error as Error).message).not.toContain(value.trim());
      expect((error as Error).name).toBe('ConfigError');
    }
  });
});

describe('getConfig', () => {
  it('reads process.env once and keeps the result', async () => {
    for (const [name, value] of Object.entries(environment('msp-prod.json'))) vi.stubEnv(name, value);
    const { getConfig } = await import('../../src/config.ts');
    const first = getConfig();
    expect(first.portalOrigin).toBe(environment('msp-prod.json').PORTAL_ORIGIN);
    expect(first.adminOrigin).toBe(environment('msp-prod.json').ADMIN_ORIGIN);
    vi.stubEnv('PORTAL_ORIGIN', 'https://changed.example.com');
    expect(getConfig()).toBe(first);
  });

  it('fails on the first call when a variable is missing', async () => {
    for (const [name, value] of Object.entries(environment('msp-dev.json'))) vi.stubEnv(name, value);
    vi.stubEnv('TABLE_NAME', '');
    const { getConfig } = await import('../../src/config.ts');
    expect(() => getConfig()).toThrow('TABLE_NAME');
  });
});
