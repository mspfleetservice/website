/**
 * The template render (section 8.1 of the portal specification). The four
 * CloudFormation sources in infra/ hold @@KEY@@ tokens where a value differs
 * between the environments; render() replaces them with each environment's
 * values from infra/env/ and src/data/business.ts and writes
 * <outDir>/<env>/{bootstrap,identity,app,domain}.yaml for msp-dev and
 * msp-prod. The module has no code that runs on import: infra/render.ts is
 * the one-line entry that `pnpm render` starts, and the tests call render()
 * in-process. It runs under plain Node, so it holds only erasable TypeScript
 * and writes every import with its extension.
 *
 * A token is always a whole YAML value: it ends a line, right after a plain
 * "key: " or "- ", and becomes JSON.stringify(value), which is a valid YAML
 * scalar, list or mapping. A token that stands alone on its line, inside a mapping,
 * becomes one "name: value" line for each entry of its value, or no line when
 * the value has none; that is how the msp-dev SES test identities are written
 * out in full, without Fn::ForEach. The render fails, naming the cause, when a
 * token has no value, when "@@" is left anywhere in the output, and when the
 * msp-prod sender address is not the shop's own address.
 */
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { business } from '../../src/data/business.ts';
import { SITE_ENV_DIR, SITE_ENV_NAMES, readSharedEnv, readSiteEnv, type SharedEnv, type SiteEnv } from '../../src/lib/site-env.ts';

/** The four sources, each infra/<name>.yaml, and each rendered to <outDir>/<env>/<name>.yaml. */
export const TEMPLATE_NAMES = ['bootstrap', 'identity', 'app', 'domain'] as const;
export type TemplateName = (typeof TEMPLATE_NAMES)[number];

/** The folder of the four sources: infra/. */
export const SOURCE_DIR = fileURLToPath(new URL('../', import.meta.url));

/** Where render() reads from. The tests pass fixture folders; the defaults are the real ones. */
export interface RenderOptions {
  /** The folder of the four sources; infra/ by default. */
  readonly sourceDir?: string;
  /** The folder of the environment files; infra/env/ by default. */
  readonly envDir?: string;
}

/** The token values of one environment, by key. */
export type TokenValues = Readonly<Record<string, unknown>>;

/**
 * A line that ends in a token right after "key: " (a plain key, with no space
 * or quote) or "- ", after the indent and at most one "- ": the token is the
 * line's whole value. A token anywhere else, such as "Name: site-@@KEY@@" or
 * "Name: a - @@KEY@@", is part of a longer string, so the line is left as it
 * is and the "@@" check refuses it.
 */
const VALUE_TOKEN = /^( *(?:- )?(?:- |[^\s"'#][^\s"'#]*: ))@@([A-Z][A-Z0-9_]*)@@$/;
/** A line that holds only a token: it becomes one line for each entry of the value. */
const ENTRIES_TOKEN = /^( *)@@([A-Z][A-Z0-9_]*)@@$/;

/** The name of the Amplify branch that serves the site. */
const BRANCH = 'main';

/** The part of an address before its last "@". */
const localPart = (address: string): string => address.slice(0, address.lastIndexOf('@'));

/** The words of a text, each with its first letter in upper case, joined: "aws-dev" gives "AwsDev". */
const pascalCase = (text: string): string =>
  text
    .split(/[^A-Za-z0-9]+/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join('');

/**
 * One AWS::SES::EmailIdentity resource for each test recipient, by logical
 * ID. The ID comes from the address, not from its place in the list, so
 * reordering the list never replaces an identity. Throws when two addresses
 * give the same ID.
 */
function testRecipientIdentities(recipients: readonly string[]): Record<string, unknown> {
  const identities: Record<string, unknown> = {};
  for (const address of recipients) {
    const id = `TestRecipient${pascalCase(localPart(address))}`;
    if (Object.hasOwn(identities, id)) {
      throw new Error(`sesTestRecipients: ${address} gives the logical ID ${id}, which an earlier address already gives`);
    }
    identities[id] = { Type: 'AWS::SES::EmailIdentity', Properties: { EmailIdentity: address } };
  }
  return identities;
}

/** One header of the Amplify custom-header YAML, at the depth of section 8.4. */
const header = (key: string, value: string): string[] => [`      - key: ${key}`, `        value: ${value}`];

/**
 * The app's custom headers in Amplify's custom-header YAML format (section
 * 8.4). X-Robots-Tag is added only where search indexing is off (msp-dev).
 */
function amplifyHeaders(searchIndexing: boolean): string {
  return [
    'customHeaders:',
    "  - pattern: '**'",
    '    headers:',
    ...header('Strict-Transport-Security', 'max-age=31536000'),
    ...header('X-Content-Type-Options', 'nosniff'),
    ...header('X-Frame-Options', 'DENY'),
    ...header('Content-Security-Policy', `"frame-ancestors 'none'"`),
    ...header('Referrer-Policy', 'strict-origin-when-cross-origin'),
    ...(searchIndexing ? [] : header('X-Robots-Tag', 'noindex')),
    "  - pattern: '_astro/**'",
    '    headers:',
    ...header('Cache-Control', 'public, max-age=31536000, immutable'),
    '',
  ].join('\n');
}

/** The invitation subject and body of one user pool (section 8.4). */
function invitations(siteOrigin: string): Record<string, string> {
  const { name } = business;
  return {
    CUSTOMER_INVITE_SUBJECT: `Your receipts login for ${name}`,
    CUSTOMER_INVITE_MESSAGE:
      `Hello. ${name} has set up a login for your company so you can see your repair receipts online. ` +
      `Go to ${siteOrigin}/portal/ and sign in with this email: {username} and this temporary password: {####}. ` +
      'You will choose your own password the first time you sign in. The temporary password works for 7 days. ' +
      `If it has expired, call us at ${business.phone.display} and we will send a new one.`,
    ADMIN_INVITE_SUBJECT: `Your staff login for the ${name} website`,
    ADMIN_INVITE_MESSAGE:
      `Go to ${siteOrigin}/admin/ and sign in with {username} and the temporary password {####}. ` +
      'You will set a new password and add an authenticator app.',
  };
}

/**
 * Every token value of one environment (the key table of section 8.1).
 * Throws when the msp-prod sender address is not exactly the shop's address.
 */
export function tokenValues(env: SiteEnv, shared: SharedEnv): TokenValues {
  const siteOrigin = `https://${env.siteDomain}`;
  const apiOrigin = `https://${env.apiDomain}`;
  const certificateNames = [env.siteDomain, ...env.redirectDomains, env.apiDomain];
  const mailFrom = `${business.name} <${localPart(business.email)}@${env.mailDomain}>`;
  if (env.environment === 'msp-prod' && !mailFrom.includes(`<${business.email}>`)) {
    throw new Error(`msp-prod: MAIL_FROM ${JSON.stringify(mailFrom)} must send from the shop's address, ${business.email}`);
  }
  const loginDomain = (prefix: string | undefined): string | undefined =>
    prefix === undefined ? undefined : `${prefix}.auth.${shared.region}.amazoncognito.com`;
  const callbacks = (app: string): string[] => [`${apiOrigin}/api/auth/${app}/callback`];
  const logouts = [`${siteOrigin}/signed-out/`, `${siteOrigin}/signed-out/no-access/`];
  const subdomain = (domain: string): string => domain.slice(0, -`.${env.siteDomain}`.length);

  return {
    ENVIRONMENT: env.environment,
    ACCOUNT_ID: env.accountId,
    SITE_DOMAIN: env.siteDomain,
    API_DOMAIN: env.apiDomain,
    SITE_ORIGIN: siteOrigin,
    API_ORIGIN: apiOrigin,
    CORS_ORIGINS: [siteOrigin],
    CERTIFICATE_NAMES: certificateNames,
    CERTIFICATE_DOMAIN_NAME: certificateNames[0],
    CERTIFICATE_ALTERNATIVE_NAMES: certificateNames.slice(1),
    CUSTOMER_CALLBACK_URLS: callbacks('customer'),
    ADMIN_CALLBACK_URLS: callbacks('admin'),
    CUSTOMER_LOGOUT_URLS: logouts,
    ADMIN_LOGOUT_URLS: logouts,
    CUSTOMER_LOGIN_PREFIX: env.customerLoginPrefix,
    ADMIN_LOGIN_PREFIX: env.adminLoginPrefix,
    CUSTOMER_LOGIN_DOMAIN: loginDomain(env.customerLoginPrefix),
    ADMIN_LOGIN_DOMAIN: loginDomain(env.adminLoginPrefix),
    MAIL_DOMAIN: env.mailDomain,
    MAIL_FROM: mailFrom,
    REPLY_TO: business.email,
    SES_TEST_RECIPIENTS: testRecipientIdentities(env.sesTestRecipients),
    ALERT_EMAIL: env.alertEmail,
    AMPLIFY_RULES: [
      ...env.redirectDomains.map((domain) => ({ Source: `https://${domain}`, Target: siteOrigin, Status: '301' })),
      { Source: '/<*>', Target: '/404.html', Status: '404' },
    ],
    AMPLIFY_HEADERS: amplifyHeaders(env.searchIndexing),
    SUBDOMAIN_SETTINGS: [
      { Prefix: '', BranchName: BRANCH },
      ...env.redirectDomains.map((domain) => ({ Prefix: subdomain(domain), BranchName: BRANCH })),
    ],
    GITHUB_SUB:
      `repo:${shared.githubOwner}@${shared.githubOwnerId}/${shared.githubRepo}@${shared.githubRepoId}` +
      `:environment:${env.environment}`,
    ...invitations(siteOrigin),
  };
}

/** The value of a token. Throws, naming the token and its place, when it has none. */
function valueOf(values: TokenValues, key: string, where: string): unknown {
  if (!Object.hasOwn(values, key) || values[key] === undefined) {
    throw new Error(`${where}: the token @@${key}@@ has no value`);
  }
  return values[key];
}

/** The lines one source line renders to. */
function renderLine(line: string, values: TokenValues, where: string): string[] {
  const alone = ENTRIES_TOKEN.exec(line);
  if (alone) {
    const [, indent, key] = alone as unknown as [string, string, string];
    const value = valueOf(values, key, where);
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new Error(`${where}: the token @@${key}@@ stands alone on its line, so its value must be a mapping`);
    }
    return Object.entries(value).map(([name, entry]) => `${indent}${name}: ${JSON.stringify(entry)}`);
  }
  const ending = VALUE_TOKEN.exec(line);
  if (!ending) return [line];
  const [, head, key] = ending as unknown as [string, string, string];
  return [head + JSON.stringify(valueOf(values, key, where))];
}

/**
 * One source with every token replaced. `file` names the source in errors.
 * Throws when a token has no value, or when a rendered line still holds "@@":
 * a token inside a longer string, or a value that itself holds "@@".
 */
export function renderTemplate(source: string, values: TokenValues, file: string): string {
  return source
    .split('\n')
    .flatMap((line, index) => {
      const where = `${file} line ${index + 1}`;
      const rendered = renderLine(line, values, where);
      for (const text of rendered) {
        if (text.includes('@@')) throw new Error(`${where}: "@@" is left in the output: ${text.trim()}`);
      }
      return rendered;
    })
    .join('\n');
}

/**
 * Renders the four sources for msp-dev and msp-prod into
 * <outDir>/<env>/<name>.yaml. Every file is rendered before any is written,
 * so a failure writes nothing, and each environment's folder is emptied
 * first, so it holds only this render's files.
 */
export async function render(outDir: string, options: RenderOptions = {}): Promise<void> {
  const sourceDir = options.sourceDir ?? SOURCE_DIR;
  const envDir = options.envDir ?? SITE_ENV_DIR;
  const shared = readSharedEnv(envDir);
  const sources = await Promise.all(TEMPLATE_NAMES.map((name) => readFile(join(sourceDir, `${name}.yaml`), 'utf8')));
  const rendered = SITE_ENV_NAMES.map((envName) => {
    const values = tokenValues(readSiteEnv(envName, envDir), shared);
    const files = TEMPLATE_NAMES.map((name, index) => ({
      name,
      text: renderTemplate(sources[index] as string, values, `${envName}: ${name}.yaml`),
    }));
    return { envName, files };
  });
  for (const { envName, files } of rendered) {
    const dir = join(outDir, envName);
    await rm(dir, { recursive: true, force: true });
    await mkdir(dir, { recursive: true });
    for (const { name, text } of files) await writeFile(join(dir, `${name}.yaml`), text);
  }
}
