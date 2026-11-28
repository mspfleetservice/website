/**
 * The values of the two site environments, msp-dev and msp-prod, and the
 * values both share. They live in infra/env/, the only files that write a
 * host name of the site: infra/env/<name>.json holds what differs between the
 * environments and infra/env/shared.json what both use. astro.config.mjs and
 * the template render read them through this module, which checks every rule
 * of section 1.5 of the portal specification and fails with a message that
 * names the field. It runs under plain Node too (the render), so it holds
 * only erasable TypeScript and writes every import with its extension.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { business } from '../data/business.ts';

/** The environment names, each the name of its file in infra/env/. */
export const SITE_ENV_NAMES = ['msp-dev', 'msp-prod'] as const;
export type SiteEnvName = (typeof SITE_ENV_NAMES)[number];

/** One environment's values (section 1.5). */
export interface SiteEnv {
  readonly environment: SiteEnvName;
  /** The AWS account ID, 12 digits. */
  readonly accountId: string;
  /** The host name the site is served at. */
  readonly siteDomain: string;
  /** The API's host name: "api." followed by siteDomain. */
  readonly apiDomain: string;
  /** The customer app's host name: "portal." followed by siteDomain. */
  readonly portalDomain: string;
  /** The admin app's host name: "admin." followed by siteDomain. */
  readonly adminDomain: string;
  /** The host of the customer sign-in pages: "auth." followed by portalDomain. */
  readonly customerLoginDomain: string;
  /** The host of the admin sign-in pages: "auth." followed by adminDomain. */
  readonly adminLoginDomain: string;
  /** Host names that redirect to siteDomain: each "www." followed by siteDomain. */
  readonly redirectDomains: readonly string[];
  /**
   * The Cognito domain prefixes of the customer and the admin login, both or
   * neither: a file has them only while its prefix domains exist.
   */
  readonly customerLoginPrefix?: string;
  readonly adminLoginPrefix?: string;
  /** Where the alarms and the budget mail go. */
  readonly alertEmail: string;
  /** The domain the invitations are sent from. */
  readonly mailDomain: string;
  /** The addresses the SES sandbox may send to; none in msp-prod. */
  readonly sesTestRecipients: readonly string[];
  /** Whether search engines may index the public pages. */
  readonly searchIndexing: boolean;
  /** Always false: no template has an edge firewall. */
  readonly edgeFirewall: false;
}

/** The values both environments use (infra/env/shared.json). */
export interface SharedEnv {
  readonly region: string;
  readonly githubOwner: string;
  readonly githubOwnerId: number;
  readonly githubRepo: string;
  readonly githubRepoId: number;
}

/** The folder of the environment files. */
export const SITE_ENV_DIR = fileURLToPath(new URL('../../infra/env/', import.meta.url));

const SITE_ENV_FIELDS = [
  'environment',
  'accountId',
  'siteDomain',
  'apiDomain',
  'portalDomain',
  'adminDomain',
  'customerLoginDomain',
  'adminLoginDomain',
  'redirectDomains',
  'customerLoginPrefix',
  'adminLoginPrefix',
  'alertEmail',
  'mailDomain',
  'sesTestRecipients',
  'searchIndexing',
  'edgeFirewall',
] as const satisfies readonly (keyof SiteEnv)[];

/** The two prefix fields, which a file has together or not at all. */
const PREFIX_FIELDS = ['customerLoginPrefix', 'adminLoginPrefix'] as const satisfies readonly (keyof SiteEnv)[];

const SHARED_ENV_FIELDS = ['region', 'githubOwner', 'githubOwnerId', 'githubRepo', 'githubRepoId'] as const satisfies readonly (keyof SharedEnv)[];

const ACCOUNT_ID = /^\d{12}$/;
const DOMAIN = /^[a-z0-9.-]+$/;
/** A Cognito domain prefix: lowercase letters, digits and inner hyphens, 1 to 63 characters. */
const PREFIX = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
/** An AWS Region code, such as us-east-1. */
const REGION = /^[a-z]{2}(?:-[a-z]+)+-\d+$/;
/** A GitHub account or repository name. */
const GITHUB_NAME = /^[A-Za-z0-9._-]+$/;
/** The company's mail domain with its "@", taken from the shop's own address. */
const COMPANY_MAIL = business.email.slice(business.email.indexOf('@'));

type Fields = Record<string, unknown>;

const isText = (value: unknown): value is string => typeof value === 'string';

/** True for an address at the company's mail domain, with a local part before the "@". */
const isCompanyAddress = (value: unknown): boolean =>
  isText(value) && value.endsWith(COMPANY_MAIL) && /^[^@\s]+$/.test(value.slice(0, -COMPANY_MAIL.length));

const isPositiveInteger = (value: unknown): boolean => Number.isSafeInteger(value) && (value as number) > 0;

/** The file's JSON, parsed. Throws, naming the file, when it is not valid JSON. */
function readJson(dir: string, file: string): unknown {
  const text = readFileSync(join(dir, file), 'utf8');
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    throw new Error(`infra/env/${file} is not valid JSON`, { cause: error });
  }
}

/** The object's fields. Throws when it is not one JSON object, or when it has a field not on the list. */
function fieldsOf(data: unknown, file: string, known: readonly string[]): Fields {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    throw new Error(`infra/env/${file} must hold one JSON object`);
  }
  for (const field of Object.keys(data)) {
    if (!known.includes(field)) throw new Error(`infra/env/${file}: ${field} is not a known field`);
  }
  return data as Fields;
}

/** True for a name of a site environment. */
export function isSiteEnvName(name: string): name is SiteEnvName {
  return (SITE_ENV_NAMES as readonly string[]).includes(name);
}

/**
 * Checks one environment's values against the rules of section 1.5 and
 * returns them. Throws with a message that names the first field that breaks
 * a rule.
 */
export function checkSiteEnv(name: SiteEnvName, data: unknown): SiteEnv {
  const file = `${name}.json`;
  const env = fieldsOf(data, file, SITE_ENV_FIELDS);
  const fail = (field: keyof SiteEnv, rule: string): never => {
    throw new Error(`infra/env/${file}: ${field} ${rule}`);
  };
  const { siteDomain } = env;

  if (env['environment'] !== name) fail('environment', `must be "${name}", the file's name`);
  if (!isText(env['accountId']) || !ACCOUNT_ID.test(env['accountId'])) fail('accountId', 'must be 12 digits');
  if (!isText(siteDomain) || !DOMAIN.test(siteDomain)) fail('siteDomain', 'must hold only a to z, 0 to 9, "." and "-"');
  if (env['apiDomain'] !== `api.${String(siteDomain)}`) fail('apiDomain', 'must be "api." followed by siteDomain');
  if (env['portalDomain'] !== `portal.${String(siteDomain)}`) fail('portalDomain', 'must be "portal." followed by siteDomain');
  if (env['adminDomain'] !== `admin.${String(siteDomain)}`) fail('adminDomain', 'must be "admin." followed by siteDomain');
  if (env['customerLoginDomain'] !== `auth.${String(env['portalDomain'])}`) {
    fail('customerLoginDomain', 'must be "auth." followed by portalDomain');
  }
  if (env['adminLoginDomain'] !== `auth.${String(env['adminDomain'])}`) fail('adminLoginDomain', 'must be "auth." followed by adminDomain');
  const redirects = env['redirectDomains'];
  if (!Array.isArray(redirects) || redirects.some((domain) => domain !== `www.${String(siteDomain)}`)) {
    fail('redirectDomains', 'must be a list in which each domain is "www." followed by siteDomain');
  }
  if (PREFIX_FIELDS.some((field) => field in env)) {
    for (const field of PREFIX_FIELDS) {
      if (!(field in env)) fail(field, 'must be set while the other prefix is: a file has both prefixes or neither');
      const prefix = env[field];
      if (!isText(prefix) || !PREFIX.test(prefix)) {
        fail(field, 'must be 1 to 63 of a to z, 0 to 9 and "-", starting and ending with a letter or a digit');
      }
    }
    if (env['adminLoginPrefix'] === env['customerLoginPrefix']) fail('adminLoginPrefix', 'must differ from customerLoginPrefix');
  }
  if (!isCompanyAddress(env['alertEmail'])) fail('alertEmail', `must be an address ending in ${COMPANY_MAIL}`);
  if (!isText(env['mailDomain']) || !DOMAIN.test(env['mailDomain'])) fail('mailDomain', 'must hold only a to z, 0 to 9, "." and "-"');
  const recipients = env['sesTestRecipients'];
  if (!Array.isArray(recipients) || !recipients.every(isCompanyAddress)) {
    fail('sesTestRecipients', `must be a list of addresses, each ending in ${COMPANY_MAIL}`);
  }
  if (name === 'msp-prod' && (recipients as unknown[]).length > 0) fail('sesTestRecipients', 'must be empty in msp-prod');
  if (typeof env['searchIndexing'] !== 'boolean') fail('searchIndexing', 'must be true or false');
  if (env['edgeFirewall'] !== false) fail('edgeFirewall', 'must be false: no template has an edge firewall');

  return env as unknown as SiteEnv;
}

/**
 * Reads infra/env/<name>.json, or <name>.json in dir, and checks it
 * (checkSiteEnv). Throws for a name that is not msp-dev or msp-prod.
 */
export function readSiteEnv(name: string, dir: string = SITE_ENV_DIR): SiteEnv {
  if (!isSiteEnvName(name)) {
    throw new Error(`Unknown site environment "${name}": use ${SITE_ENV_NAMES.join(' or ')}`);
  }
  return checkSiteEnv(name, readJson(dir, `${name}.json`));
}

/**
 * Checks the shared values: an AWS Region code, the GitHub owner and
 * repository names, and their numeric IDs. Throws, naming the field.
 */
export function checkSharedEnv(data: unknown): SharedEnv {
  const file = 'shared.json';
  const shared = fieldsOf(data, file, SHARED_ENV_FIELDS);
  const fail = (field: keyof SharedEnv, rule: string): never => {
    throw new Error(`infra/env/${file}: ${field} ${rule}`);
  };
  if (!isText(shared['region']) || !REGION.test(shared['region'])) fail('region', 'must be an AWS Region code, such as us-east-1');
  for (const field of ['githubOwner', 'githubRepo'] as const) {
    const value = shared[field];
    if (!isText(value) || !GITHUB_NAME.test(value)) fail(field, 'must be a GitHub name: A to Z, a to z, 0 to 9, ".", "_" and "-"');
  }
  for (const field of ['githubOwnerId', 'githubRepoId'] as const) {
    if (!isPositiveInteger(shared[field])) fail(field, 'must be a positive whole number');
  }
  return shared as unknown as SharedEnv;
}

/** Reads infra/env/shared.json, or shared.json in dir, and checks it (checkSharedEnv). */
export function readSharedEnv(dir: string = SITE_ENV_DIR): SharedEnv {
  return checkSharedEnv(readJson(dir, 'shared.json'));
}
