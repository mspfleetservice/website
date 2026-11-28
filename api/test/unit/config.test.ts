/**
 * The configuration: every variable is read, each missing, empty or malformed
 * one fails with its name and never its value, and the result is frozen.
 * The origins come from the environment files, so the test follows them.
 */
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CONFIG_VARIABLES, ConfigError, readConfig, type ConfigVariable } from '../../src/config.ts';

const readJson = (path: string): Record<string, unknown> =>
  JSON.parse(readFileSync(new URL(`../../../infra/env/${path}`, import.meta.url), 'utf8')) as Record<string, unknown>;

const shared = readJson('shared.json');
const region = shared.region as string;

/** A complete environment as the template sets it for one deployment. */
function environment(file: 'msp-dev.json' | 'msp-prod.json'): Record<ConfigVariable, string> {
  const env = readJson(file);
  return {
    TABLE_NAME: 'site-data',
    RECEIPTS_BUCKET: 'site-receipts-111122223333',
    SITE_ORIGIN: `https://${env.siteDomain as string}`,
    API_ORIGIN: `https://${env.apiDomain as string}`,
    CUSTOMER_POOL_ID: `${region}_CustPool1`,
    CUSTOMER_CLIENT_ID: '1example23456789customer',
    CUSTOMER_LOGIN_DOMAIN: `${env.customerLoginPrefix as string}.auth.${region}.amazoncognito.com`,
    ADMIN_POOL_ID: `${region}_StaffPool2`,
    ADMIN_CLIENT_ID: '1example23456789staff',
    ADMIN_LOGIN_DOMAIN: `${env.adminLoginPrefix as string}.auth.${region}.amazoncognito.com`,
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
      siteOrigin: env.SITE_ORIGIN,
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
    ['SITE_ORIGIN', 'http://dev.example.com'],
    ['SITE_ORIGIN', 'https://dev.example.com/'],
    ['SITE_ORIGIN', 'https://dev.example.com:8443'],
    ['SITE_ORIGIN', 'https://Dev.Example.com'],
    ['SITE_ORIGIN', 'https://localhost'],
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
    expect(first.siteOrigin).toBe(environment('msp-prod.json').SITE_ORIGIN);
    vi.stubEnv('SITE_ORIGIN', 'https://changed.example.com');
    expect(getConfig()).toBe(first);
  });

  it('fails on the first call when a variable is missing', async () => {
    for (const [name, value] of Object.entries(environment('msp-dev.json'))) vi.stubEnv(name, value);
    vi.stubEnv('TABLE_NAME', '');
    const { getConfig } = await import('../../src/config.ts');
    expect(() => getConfig()).toThrow('TABLE_NAME');
  });
});
