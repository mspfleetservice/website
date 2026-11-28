/**
 * src/lib/site-env.ts: both real environment files and the shared file load
 * as written, with the hosts of section 1.5 of the portal specification; a
 * copy with one rule of section 1.5 broken fails with that field's name; the
 * two login prefixes load together or not at all; an unknown name fails.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  SITE_ENV_DIR,
  SITE_ENV_NAMES,
  checkSharedEnv,
  checkSiteEnv,
  isSiteEnvName,
  readSharedEnv,
  readSiteEnv,
  type SiteEnvName,
} from '../src/lib/site-env';

type Fields = Record<string, unknown>;

const original = (file: string): Fields => JSON.parse(readFileSync(join(SITE_ENV_DIR, file), 'utf8')) as Fields;

let dir = '';

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'site-env-test-'));
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** Writes text as <file> in the temporary folder. */
const put = (file: string, text: string): void => writeFileSync(join(dir, file), text);

/** A copy of the real file of name, changed by change, read through readSiteEnv. */
function readChanged(name: SiteEnvName, change: (env: Fields) => void): () => unknown {
  const env = original(`${name}.json`);
  change(env);
  put(`${name}.json`, JSON.stringify(env));
  return () => readSiteEnv(name, dir);
}

describe('the real files', () => {
  it('names the two environments', () => {
    expect(SITE_ENV_NAMES).toEqual(['msp-dev', 'msp-prod']);
    expect(isSiteEnvName('msp-dev')).toBe(true);
    expect(isSiteEnvName('msp-prod')).toBe(true);
    expect(isSiteEnvName('msp-test')).toBe(false);
  });

  it('loads msp-dev and msp-prod as written, from infra/env/', () => {
    expect(SITE_ENV_DIR.replaceAll('\\', '/')).toMatch(/\/infra\/env\/$/);
    for (const name of SITE_ENV_NAMES) expect(readSiteEnv(name)).toEqual(original(`${name}.json`));
  });

  it('holds the values of section 1.5', () => {
    const dev = readSiteEnv('msp-dev');
    const prod = readSiteEnv('msp-prod');
    expect([dev.environment, prod.environment]).toEqual(['msp-dev', 'msp-prod']);
    expect([dev.accountId, prod.accountId]).toEqual(['896370295939', '409880114366']);
    for (const env of [dev, prod]) expect(env.apiDomain).toBe(`api.${env.siteDomain}`);
    expect([dev.siteDomain, dev.apiDomain, dev.portalDomain, dev.adminDomain, dev.customerLoginDomain, dev.adminLoginDomain]).toEqual([
      'dev.mspfleetservice.com',
      'api.dev.mspfleetservice.com',
      'portal.dev.mspfleetservice.com',
      'admin.dev.mspfleetservice.com',
      'auth.portal.dev.mspfleetservice.com',
      'auth.admin.dev.mspfleetservice.com',
    ]);
    expect([prod.siteDomain, prod.apiDomain, prod.portalDomain, prod.adminDomain, prod.customerLoginDomain, prod.adminLoginDomain]).toEqual([
      'mspfleetservice.com',
      'api.mspfleetservice.com',
      'portal.mspfleetservice.com',
      'admin.mspfleetservice.com',
      'auth.portal.mspfleetservice.com',
      'auth.admin.mspfleetservice.com',
    ]);
    expect([dev.customerLoginPrefix, dev.adminLoginPrefix]).toEqual(['mspfleetservice-dev-customers', 'mspfleetservice-dev-staff']);
    expect('customerLoginPrefix' in prod || 'adminLoginPrefix' in prod).toBe(false);
    expect(dev.redirectDomains).toEqual([]);
    expect(prod.redirectDomains).toEqual([`www.${prod.siteDomain}`]);
    expect(dev.sesTestRecipients).toHaveLength(3);
    expect(prod.sesTestRecipients).toEqual([]);
    expect([dev.searchIndexing, prod.searchIndexing]).toEqual([false, true]);
    expect([dev.edgeFirewall, prod.edgeFirewall]).toEqual([false, false]);
  });

  it('loads shared.json as written', () => {
    expect(readSharedEnv()).toEqual(original('shared.json'));
    expect(readSharedEnv()).toEqual({
      region: 'us-east-1',
      githubOwner: 'mspfleetservice',
      githubOwnerId: 360893624,
      githubRepo: 'website',
      githubRepoId: 1471045375,
    });
  });
});

describe('a name', () => {
  it.each(['msp-test', 'prod', '', '../env/msp-dev', 'MSP-DEV'])('fails for the unknown name "%s", before reading a file', (name) => {
    expect(() => readSiteEnv(name, join(dir, 'no-such-folder'))).toThrow(`Unknown site environment "${name}": use msp-dev or msp-prod`);
  });
});

describe('a copy of an environment file', () => {
  it('loads when nothing is changed', () => {
    for (const name of SITE_ENV_NAMES) expect(readChanged(name, () => {})()).toEqual(original(`${name}.json`));
  });

  const cases: [string, SiteEnvName, (env: Fields) => void, string][] = [
    ['an environment that is not the file name', 'msp-dev', (env) => (env['environment'] = 'msp-prod'), 'environment'],
    ['no environment', 'msp-prod', (env) => delete env['environment'], 'environment'],
    ['an account ID of 11 digits', 'msp-dev', (env) => (env['accountId'] = '89637029593'), 'accountId'],
    ['an account ID of 13 digits', 'msp-dev', (env) => (env['accountId'] = '8963702959391'), 'accountId'],
    ['an account ID as a number', 'msp-prod', (env) => (env['accountId'] = 409880114366), 'accountId'],
    ['an account ID with letters', 'msp-prod', (env) => (env['accountId'] = '40988011436a'), 'accountId'],
    ['a site domain in capitals', 'msp-dev', (env) => (env['siteDomain'] = 'Shop.Example'), 'siteDomain'],
    ['a site domain with a slash', 'msp-prod', (env) => (env['siteDomain'] = 'shop.example/'), 'siteDomain'],
    ['a site domain that is not text', 'msp-prod', (env) => (env['siteDomain'] = ['shop.example']), 'siteDomain'],
    ['an API domain that is not "api." and the site domain', 'msp-dev', (env) => (env['apiDomain'] = `app.${String(env['siteDomain'])}`), 'apiDomain'],
    ['no API domain', 'msp-prod', (env) => delete env['apiDomain'], 'apiDomain'],
    ['a portal domain that is not "portal." and the site domain', 'msp-dev', (env) => (env['portalDomain'] = `customers.${String(env['siteDomain'])}`), 'portalDomain'],
    ['a portal domain under the API domain', 'msp-prod', (env) => (env['portalDomain'] = `portal.${String(env['apiDomain'])}`), 'portalDomain'],
    ['no portal domain', 'msp-prod', (env) => delete env['portalDomain'], 'portalDomain'],
    ['an admin domain that is not "admin." and the site domain', 'msp-prod', (env) => (env['adminDomain'] = `staff.${String(env['siteDomain'])}`), 'adminDomain'],
    ['the portal domain as the admin domain', 'msp-dev', (env) => (env['adminDomain'] = env['portalDomain']), 'adminDomain'],
    ['no admin domain', 'msp-dev', (env) => delete env['adminDomain'], 'adminDomain'],
    ['a customer login domain under the site domain', 'msp-dev', (env) => (env['customerLoginDomain'] = `auth.${String(env['siteDomain'])}`), 'customerLoginDomain'],
    ['a customer login domain under the admin domain', 'msp-prod', (env) => (env['customerLoginDomain'] = env['adminLoginDomain']), 'customerLoginDomain'],
    ['a customer login domain that is not "auth." and the portal domain', 'msp-prod', (env) => (env['customerLoginDomain'] = `login.${String(env['portalDomain'])}`), 'customerLoginDomain'],
    ['no customer login domain', 'msp-dev', (env) => delete env['customerLoginDomain'], 'customerLoginDomain'],
    ['an admin login domain under the portal domain', 'msp-dev', (env) => (env['adminLoginDomain'] = env['customerLoginDomain']), 'adminLoginDomain'],
    ['an admin login domain that is the admin domain', 'msp-prod', (env) => (env['adminLoginDomain'] = env['adminDomain']), 'adminLoginDomain'],
    ['no admin login domain', 'msp-prod', (env) => delete env['adminLoginDomain'], 'adminLoginDomain'],
    ['a redirect domain that is not "www." and the site domain', 'msp-prod', (env) => (env['redirectDomains'] = ['www2.shop.example']), 'redirectDomains'],
    ['a second, wrong redirect domain', 'msp-prod', (env) => (env['redirectDomains'] = [`www.${String(env['siteDomain'])}`, 'shop.example']), 'redirectDomains'],
    ['redirect domains that are not a list', 'msp-prod', (env) => (env['redirectDomains'] = `www.${String(env['siteDomain'])}`), 'redirectDomains'],
    ['a customer prefix that starts with a hyphen', 'msp-dev', (env) => (env['customerLoginPrefix'] = '-customers'), 'customerLoginPrefix'],
    ['a customer prefix that ends with a hyphen', 'msp-dev', (env) => (env['customerLoginPrefix'] = 'customers-'), 'customerLoginPrefix'],
    ['a customer prefix of 64 characters', 'msp-dev', (env) => (env['customerLoginPrefix'] = 'a'.repeat(64)), 'customerLoginPrefix'],
    ['an empty customer prefix', 'msp-dev', (env) => (env['customerLoginPrefix'] = ''), 'customerLoginPrefix'],
    ['an admin prefix with capitals', 'msp-dev', (env) => (env['adminLoginPrefix'] = 'Staff'), 'adminLoginPrefix'],
    ['an admin prefix with a dot', 'msp-dev', (env) => (env['adminLoginPrefix'] = 'shop.staff'), 'adminLoginPrefix'],
    ['no admin prefix', 'msp-dev', (env) => delete env['adminLoginPrefix'], 'adminLoginPrefix'],
    ['a customer prefix alone', 'msp-dev', (env) => delete env['adminLoginPrefix'], 'adminLoginPrefix'],
    ['an admin prefix alone', 'msp-dev', (env) => delete env['customerLoginPrefix'], 'customerLoginPrefix'],
    ['an admin prefix that is not text, alone', 'msp-prod', (env) => {
      delete env['customerLoginPrefix'];
      env['adminLoginPrefix'] = 7;
    }, 'customerLoginPrefix'],
    ['two equal prefixes', 'msp-dev', (env) => (env['adminLoginPrefix'] = env['customerLoginPrefix']), 'adminLoginPrefix'],
    ['an alert address at another domain', 'msp-dev', (env) => (env['alertEmail'] = 'alerts@example.com'), 'alertEmail'],
    ['an alert address with no local part', 'msp-prod', (env) => (env['alertEmail'] = String(env['alertEmail']).replace(/^[^@]+/, '')), 'alertEmail'],
    ['an alert address with a space', 'msp-prod', (env) => (env['alertEmail'] = `a b${String(env['alertEmail']).slice(String(env['alertEmail']).indexOf('@'))}`), 'alertEmail'],
    ['no alert address', 'msp-prod', (env) => delete env['alertEmail'], 'alertEmail'],
    ['a mail domain with an underscore', 'msp-dev', (env) => (env['mailDomain'] = 'mail_shop.example'), 'mailDomain'],
    ['no mail domain', 'msp-prod', (env) => delete env['mailDomain'], 'mailDomain'],
    ['a test recipient at another domain', 'msp-dev', (env) => (env['sesTestRecipients'] = [...(env['sesTestRecipients'] as string[]), 'avery@example.com']), 'sesTestRecipients'],
    ['a test recipient that is not text', 'msp-dev', (env) => (env['sesTestRecipients'] = [7]), 'sesTestRecipients'],
    ['test recipients that are not a list', 'msp-dev', (env) => (env['sesTestRecipients'] = (env['sesTestRecipients'] as string[])[0]), 'sesTestRecipients'],
    ['a test recipient in msp-prod', 'msp-prod', (env) => (env['sesTestRecipients'] = [String(env['alertEmail'])]), 'sesTestRecipients'],
    ['search indexing as text', 'msp-prod', (env) => (env['searchIndexing'] = 'true'), 'searchIndexing'],
    ['no search indexing', 'msp-dev', (env) => delete env['searchIndexing'], 'searchIndexing'],
    ['an edge firewall', 'msp-prod', (env) => (env['edgeFirewall'] = true), 'edgeFirewall'],
    ['no edge firewall field', 'msp-dev', (env) => delete env['edgeFirewall'], 'edgeFirewall'],
    ['another field', 'msp-dev', (env) => (env['region'] = 'us-east-1'), 'region'],
  ];

  it.each(cases)('fails for %s, naming the field', (_, name, change, field) => {
    expect(readChanged(name, change)).toThrow(new RegExp(`^infra/env/${name}\\.json: ${field} `));
  });

  /** Hyphenated domains, the redirect list kept as each environment writes it. */
  const hyphenated = (env: Fields): void => {
    env['siteDomain'] = 'shop-test.example';
    env['apiDomain'] = 'api.shop-test.example';
    env['portalDomain'] = 'portal.shop-test.example';
    env['adminDomain'] = 'admin.shop-test.example';
    env['customerLoginDomain'] = 'auth.portal.shop-test.example';
    env['adminLoginDomain'] = 'auth.admin.shop-test.example';
    env['redirectDomains'] = (env['redirectDomains'] as string[]).map(() => 'www.shop-test.example');
    env['mailDomain'] = 'mail-test.example';
  };

  /** No login prefixes, as a file has once its prefix domains are gone. */
  const noPrefixes = (env: Fields): void => {
    delete env['customerLoginPrefix'];
    delete env['adminLoginPrefix'];
  };

  const accepted: [string, SiteEnvName, (env: Fields) => void][] = [
    ['a customer prefix of 63 characters', 'msp-dev', (env) => (env['customerLoginPrefix'] = 'a'.repeat(63))],
    ['a customer prefix of 1 character', 'msp-dev', (env) => (env['customerLoginPrefix'] = 'a')],
    ['an admin prefix of 63 characters with inner hyphens', 'msp-dev', (env) => (env['adminLoginPrefix'] = `s${'-'.repeat(61)}9`)],
    ['an admin prefix of 1 digit', 'msp-dev', (env) => (env['adminLoginPrefix'] = '7')],
    ['hyphenated site, API, redirect and mail domains', 'msp-prod', hyphenated],
    ['hyphenated site, API and mail domains, no redirect', 'msp-dev', hyphenated],
    ['no login prefixes', 'msp-dev', noPrefixes],
    ['no login prefixes, in msp-prod', 'msp-prod', noPrefixes],
  ];

  it.each(accepted)('loads with %s', (_, name, change) => {
    const expected = original(`${name}.json`);
    change(expected);
    expect(readChanged(name, change)()).toEqual(expected);
  });

  it('covers a hyphenated redirect domain, since msp-prod has one', () => {
    const env = original('msp-prod.json');
    hyphenated(env);
    expect(env['redirectDomains']).toEqual(['www.shop-test.example']);
  });

  it('names the rule in the message', () => {
    expect(readChanged('msp-dev', (env) => (env['apiDomain'] = 'api.shop.example'))).toThrow(
      'infra/env/msp-dev.json: apiDomain must be "api." followed by siteDomain',
    );
    expect(readChanged('msp-prod', (env) => (env['portalDomain'] = 'portal.shop.example'))).toThrow(
      'infra/env/msp-prod.json: portalDomain must be "portal." followed by siteDomain',
    );
    expect(readChanged('msp-dev', (env) => (env['adminDomain'] = 'admin.shop.example'))).toThrow(
      'infra/env/msp-dev.json: adminDomain must be "admin." followed by siteDomain',
    );
    expect(readChanged('msp-prod', (env) => (env['customerLoginDomain'] = 'auth.shop.example'))).toThrow(
      'infra/env/msp-prod.json: customerLoginDomain must be "auth." followed by portalDomain',
    );
    expect(readChanged('msp-dev', (env) => (env['adminLoginDomain'] = 'auth.shop.example'))).toThrow(
      'infra/env/msp-dev.json: adminLoginDomain must be "auth." followed by adminDomain',
    );
    expect(readChanged('msp-dev', (env) => delete env['customerLoginPrefix'])).toThrow(
      'infra/env/msp-dev.json: customerLoginPrefix must be set while the other prefix is: a file has both prefixes or neither',
    );
    expect(readChanged('msp-prod', (env) => (env['edgeFirewall'] = true))).toThrow(
      'infra/env/msp-prod.json: edgeFirewall must be false: no template has an edge firewall',
    );
    expect(readChanged('msp-prod', (env) => (env['sesTestRecipients'] = [String(env['alertEmail'])]))).toThrow(
      'infra/env/msp-prod.json: sesTestRecipients must be empty in msp-prod',
    );
  });

  it('names the first field that breaks a rule, in file order', () => {
    const change = (env: Fields): void => {
      env['accountId'] = '1';
      env['edgeFirewall'] = true;
    };
    expect(readChanged('msp-dev', change)).toThrow(/: accountId /);
    const hosts = (env: Fields): void => {
      env['portalDomain'] = 'portal.shop.example';
      env['customerLoginDomain'] = 'auth.shop.example';
    };
    expect(readChanged('msp-prod', hosts)).toThrow(/: portalDomain /);
  });

  it('accepts a list of test recipients in msp-dev only', () => {
    const recipients = original('msp-dev.json')['sesTestRecipients'];
    expect(readChanged('msp-dev', () => {})()).toMatchObject({ sesTestRecipients: recipients });
    expect(readChanged('msp-prod', (env) => (env['sesTestRecipients'] = recipients))).toThrow(/sesTestRecipients/);
  });

  it.each([
    ['a list', '[]'],
    ['null', 'null'],
    ['a string', '"msp-dev"'],
  ])('fails when the file holds %s, not one object', (_, text) => {
    put('msp-dev.json', text);
    expect(() => readSiteEnv('msp-dev', dir)).toThrow('infra/env/msp-dev.json must hold one JSON object');
  });

  it('fails, naming the file, when it is not valid JSON', () => {
    put('msp-prod.json', '{"environment": "msp-prod",');
    expect(() => readSiteEnv('msp-prod', dir)).toThrow('infra/env/msp-prod.json is not valid JSON');
  });

  it('checks values handed to checkSiteEnv the same way', () => {
    expect(checkSiteEnv('msp-dev', original('msp-dev.json'))).toEqual(original('msp-dev.json'));
    expect(() => checkSiteEnv('msp-prod', original('msp-dev.json'))).toThrow(/^infra\/env\/msp-prod\.json: environment /);
  });
});

describe('a copy of shared.json', () => {
  const readShared = (change: (shared: Fields) => void): (() => unknown) => {
    const shared = original('shared.json');
    change(shared);
    put('shared.json', JSON.stringify(shared));
    return () => readSharedEnv(dir);
  };

  it('loads when nothing is changed', () => {
    expect(readShared(() => {})()).toEqual(original('shared.json'));
  });

  const cases: [string, (shared: Fields) => void, string][] = [
    ['a Region in capitals', (shared) => (shared['region'] = 'US-EAST-1'), 'region'],
    ['a Region with no number', (shared) => (shared['region'] = 'us-east'), 'region'],
    ['no Region', (shared) => delete shared['region'], 'region'],
    ['an owner with a space', (shared) => (shared['githubOwner'] = 'test owner'), 'githubOwner'],
    ['an owner that is not text', (shared) => (shared['githubOwner'] = 360893624), 'githubOwner'],
    ['an empty repository name', (shared) => (shared['githubRepo'] = ''), 'githubRepo'],
    ['no repository name', (shared) => delete shared['githubRepo'], 'githubRepo'],
    ['an owner ID of 0', (shared) => (shared['githubOwnerId'] = 0), 'githubOwnerId'],
    ['an owner ID as text', (shared) => (shared['githubOwnerId'] = '360893624'), 'githubOwnerId'],
    ['an owner ID with a fraction', (shared) => (shared['githubOwnerId'] = 1.5), 'githubOwnerId'],
    ['a negative repository ID', (shared) => (shared['githubRepoId'] = -1), 'githubRepoId'],
    ['no repository ID', (shared) => delete shared['githubRepoId'], 'githubRepoId'],
    ['another field', (shared) => (shared['environment'] = 'msp-dev'), 'environment'],
  ];

  it.each(cases)('fails for %s, naming the field', (_, change, field) => {
    expect(readShared(change)).toThrow(new RegExp(`^infra/env/shared\\.json: ${field} `));
  });

  it('fails when the file holds no object', () => {
    expect(() => checkSharedEnv([])).toThrow('infra/env/shared.json must hold one JSON object');
  });
});
