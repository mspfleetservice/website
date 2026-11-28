/**
 * The template render (section 8.1 of the portal specification). The five
 * CloudFormation sources in infra/ hold @@KEY@@ tokens where a value differs
 * between the environments; render() replaces them with each environment's
 * values from infra/env/ and src/data/business.ts and writes
 * <outDir>/<env>/{bootstrap,identity,app,domain,login}.yaml for msp-dev and
 * msp-prod. The module has no code that runs on import: infra/render.ts is
 * the one-line entry that `pnpm render` starts, and the tests call render()
 * in-process. It runs under plain Node, so it holds only erasable TypeScript
 * and writes every import with its extension.
 *
 * A token is always a whole YAML value: it ends a line, right after a plain
 * "key: " or "- ", and becomes JSON.stringify(value), which is a valid YAML
 * scalar, list or mapping. A token that stands alone on its line, inside a
 * mapping, becomes one "name: value" line for each entry of its value, or no
 * line when the value has none; that is how the msp-dev SES test identities,
 * and the two prefix login domains of an environment file that still has the
 * prefixes, are written out in full, without Fn::ForEach or a condition. The
 * render fails, naming the cause, when a token has no value, when "@@" is left
 * anywhere in the output, and when the msp-prod sender address is not the
 * shop's own address.
 *
 * The look of the sign-in pages (D38) comes from two files that both
 * environments share: infra/branding/settings.json, Cognito's merged default
 * settings with the shop's colors, and public/favicon.svg, the shop's mark,
 * which the site serves too, so the mark has one source.
 */
import { Buffer } from 'node:buffer';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { business } from '../../src/data/business.ts';
import { originsOf } from '../../src/lib/origins.ts';
import { SITE_ENV_DIR, SITE_ENV_NAMES, readSharedEnv, readSiteEnv, type SharedEnv, type SiteEnv } from '../../src/lib/site-env.ts';

/** The five sources, each infra/<name>.yaml, and each rendered to <outDir>/<env>/<name>.yaml. */
export const TEMPLATE_NAMES = ['bootstrap', 'identity', 'app', 'domain', 'login'] as const;
export type TemplateName = (typeof TEMPLATE_NAMES)[number];

/** The folder of the five sources: infra/. */
export const SOURCE_DIR = fileURLToPath(new URL('../', import.meta.url));

/** The settings of both sign-in pages: Cognito's merged defaults with the shop's colors (D38). */
export const BRANDING_SETTINGS_FILE = fileURLToPath(new URL('../branding/settings.json', import.meta.url));

/** The shop's mark, the site's icon: the form logo and the favicon of both sign-in pages (D38). */
export const LOGIN_MARK_FILE = fileURLToPath(new URL('../../public/favicon.svg', import.meta.url));

/** The most base64 characters Cognito takes for one image of a branding style (AssetType Bytes). */
export const ASSET_BASE64_LIMIT = 1_000_000;

/** Where render() reads from. The tests pass fixture folders and files; the defaults are the real ones. */
export interface RenderOptions {
  /** The folder of the five sources; infra/ by default. */
  readonly sourceDir?: string;
  /** The folder of the environment files; infra/env/ by default. */
  readonly envDir?: string;
  /** The branding settings; infra/branding/settings.json by default. */
  readonly settingsFile?: string;
  /** The mark; public/favicon.svg by default. */
  readonly markFile?: string;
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

/** The name of the Amplify branch that serves each of the three apps. */
const BRANCH = 'main';

/**
 * Strict-Transport-Security of all three apps, the site's included (section
 * 8.4, question Q6 decided): every host under each app's host serves HTTPS.
 */
const HSTS = 'max-age=31536000; includeSubDomains';

/** The rule that answers a path with no file with /404.html and status 404 (D43). */
const NOT_FOUND_RULE = { Source: '/<*>', Target: '/404.html', Status: '404' } as const;

/** A redirect rule "intended for lasting changes" (D42). */
const moved = (source: string, target: string) => ({ Source: source, Target: target, Status: '301' });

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
 * An app's custom headers in Amplify's custom-header YAML format (section
 * 8.4). X-Robots-Tag is added only when `noindex` is true: on the site where
 * search indexing is off (msp-dev), and on the two apps always (D32, D36).
 */
function amplifyHeaders(noindex: boolean): string {
  return [
    'customHeaders:',
    "  - pattern: '**'",
    '    headers:',
    ...header('Strict-Transport-Security', HSTS),
    ...header('X-Content-Type-Options', 'nosniff'),
    ...header('X-Frame-Options', 'DENY'),
    ...header('Content-Security-Policy', `"frame-ancestors 'none'"`),
    ...header('Referrer-Policy', 'strict-origin-when-cross-origin'),
    ...(noindex ? header('X-Robots-Tag', 'noindex') : []),
    "  - pattern: '_astro/**'",
    '    headers:',
    ...header('Cache-Control', 'public, max-age=31536000, immutable'),
    '',
  ].join('\n');
}

/**
 * The invitation subject and body of both user pools (section 8.4): the
 * customers' point to the customer app, the staff's to the admin app.
 */
function invitations(portalOrigin: string, adminOrigin: string): Record<string, string> {
  const { name } = business;
  return {
    CUSTOMER_INVITE_SUBJECT: `Your receipts login for ${name}`,
    CUSTOMER_INVITE_MESSAGE:
      `Hello. ${name} has set up a login for your company so you can see your repair receipts online. ` +
      `Go to ${portalOrigin}/ and sign in with this email: {username} and this temporary password: {####}. ` +
      'You will choose your own password the first time you sign in. The temporary password works for 7 days. ' +
      `If it has expired, call us at ${business.phone.display} and we will send a new one.`,
    ADMIN_INVITE_SUBJECT: `Your staff login for the ${name} website`,
    ADMIN_INVITE_MESSAGE:
      `Go to ${adminOrigin}/ and sign in with {username} and the temporary password {####}. ` +
      'You will set a new password and add an authenticator app.',
  };
}

/**
 * The three tokens of one certificate: <name>_NAMES, every host it names;
 * <name>_DOMAIN_NAME, the first; and <name>_ALTERNATIVE_NAMES, the rest. A
 * token is always a whole YAML value, so DomainName and
 * SubjectAlternativeNames each get their own (section 8.3).
 */
function certificateTokens(name: string, names: readonly string[]): Record<string, unknown> {
  return {
    [`${name}_NAMES`]: names,
    [`${name}_DOMAIN_NAME`]: names[0],
    [`${name}_ALTERNATIVE_NAMES`]: names.slice(1),
  };
}

/**
 * The prefix domains of the two user pools (section 8.4), by logical ID: one
 * AWS::Cognito::UserPoolDomain for each prefix the environment file has, with
 * ManagedLoginVersion 2, and none once the file has no prefixes (section 15,
 * step M7). The logical IDs and properties are those of the first build, so
 * the live domains are kept as they are.
 */
function prefixDomains(env: SiteEnv): Record<string, unknown> {
  const domains: Record<string, unknown> = {};
  for (const [kind, prefix] of [
    ['Customer', env.customerLoginPrefix],
    ['Admin', env.adminLoginPrefix],
  ] as const) {
    if (prefix === undefined) continue;
    domains[`${kind}UserPoolDomain`] = {
      Type: 'AWS::Cognito::UserPoolDomain',
      Properties: { UserPoolId: { Ref: `${kind}UserPool` }, Domain: prefix, ManagedLoginVersion: 2 },
    };
  }
  return domains;
}

/**
 * Every token value of one environment (the key table of section 8.1).
 * Throws when the msp-prod sender address is not exactly the shop's address.
 */
export function tokenValues(env: SiteEnv, shared: SharedEnv): TokenValues {
  const { siteOrigin, portalOrigin, adminOrigin, apiOrigin } = originsOf(env);
  const mailFrom = `${business.name} <${localPart(business.email)}@${env.mailDomain}>`;
  if (env.environment === 'msp-prod' && !mailFrom.includes(`<${business.email}>`)) {
    throw new Error(`msp-prod: MAIL_FROM ${JSON.stringify(mailFrom)} must send from the shop's address, ${business.email}`);
  }
  // While the file has the prefixes, the API sends people to the prefix hosts,
  // as the first build does; without them, to the custom login hosts. One
  // switch, so the move and the removal of the prefix domains are one change.
  const loginDomain = (prefix: string | undefined, customHost: string): string =>
    prefix === undefined ? customHost : `${prefix}.auth.${shared.region}.amazoncognito.com`;
  const callbacks = (app: string): string[] => [`${apiOrigin}/api/auth/${app}/callback`];
  const logouts = (origin: string): string[] => [`${origin}/signed-out/`, `${origin}/signed-out/no-access/`];
  const subdomain = (domain: string): string => domain.slice(0, -`.${env.siteDomain}`.length);

  return {
    ENVIRONMENT: env.environment,
    ACCOUNT_ID: env.accountId,
    SITE_DOMAIN: env.siteDomain,
    API_DOMAIN: env.apiDomain,
    PORTAL_DOMAIN: env.portalDomain,
    ADMIN_DOMAIN: env.adminDomain,
    PORTAL_ORIGIN: portalOrigin,
    ADMIN_ORIGIN: adminOrigin,
    API_ORIGIN: apiOrigin,
    CORS_ORIGINS: [portalOrigin, adminOrigin],
    ...certificateTokens('CERTIFICATE', [env.siteDomain, ...env.redirectDomains, env.apiDomain]),
    ...certificateTokens('PORTAL_CERTIFICATE', [env.portalDomain, env.customerLoginDomain]),
    ...certificateTokens('ADMIN_CERTIFICATE', [env.adminDomain, env.adminLoginDomain]),
    CUSTOMER_CALLBACK_URLS: callbacks('customer'),
    ADMIN_CALLBACK_URLS: callbacks('admin'),
    CUSTOMER_LOGOUT_URLS: logouts(portalOrigin),
    ADMIN_LOGOUT_URLS: logouts(adminOrigin),
    CUSTOMER_LOGIN_HOST: env.customerLoginDomain,
    ADMIN_LOGIN_HOST: env.adminLoginDomain,
    CUSTOMER_LOGIN_DOMAIN: loginDomain(env.customerLoginPrefix, env.customerLoginDomain),
    ADMIN_LOGIN_DOMAIN: loginDomain(env.adminLoginPrefix, env.adminLoginDomain),
    CUSTOMER_LOGIN_PREFIX: env.customerLoginPrefix,
    ADMIN_LOGIN_PREFIX: env.adminLoginPrefix,
    LOGIN_PREFIX_DOMAINS: prefixDomains(env),
    MAIL_DOMAIN: env.mailDomain,
    MAIL_FROM: mailFrom,
    REPLY_TO: business.email,
    SES_TEST_RECIPIENTS: testRecipientIdentities(env.sesTestRecipients),
    ALERT_EMAIL: env.alertEmail,
    // Applied from the top down: the www host, then the old app paths (D42),
    // then the 404 rule.
    AMPLIFY_RULES: [
      ...env.redirectDomains.map((domain) => moved(`https://${domain}`, siteOrigin)),
      moved('/portal', `${portalOrigin}/`),
      moved('/portal/<*>', `${portalOrigin}/<*>`),
      moved('/admin', `${adminOrigin}/`),
      moved('/admin/<*>', `${adminOrigin}/<*>`),
      moved('/signed-out', `${portalOrigin}/signed-out/`),
      moved('/signed-out/<*>', `${portalOrigin}/signed-out/<*>`),
      NOT_FOUND_RULE,
    ],
    AMPLIFY_HEADERS: amplifyHeaders(!env.searchIndexing),
    PORTAL_RULES: [NOT_FOUND_RULE],
    ADMIN_RULES: [NOT_FOUND_RULE],
    PORTAL_HEADERS: amplifyHeaders(true),
    ADMIN_HEADERS: amplifyHeaders(true),
    SUBDOMAIN_SETTINGS: [
      { Prefix: '', BranchName: BRANCH },
      ...env.redirectDomains.map((domain) => ({ Prefix: subdomain(domain), BranchName: BRANCH })),
    ],
    GITHUB_SUB:
      `repo:${shared.githubOwner}@${shared.githubOwnerId}/${shared.githubRepo}@${shared.githubRepoId}` +
      `:environment:${env.environment}`,
    ...invitations(portalOrigin, adminOrigin),
  };
}

/**
 * The two branding tokens of section 8.1, the same in both environments:
 * BRANDING_SETTINGS, the settings object as it is, and LOGIN_MARK_B64, the
 * mark in base64. Throws, naming the file, when the settings are not JSON or
 * not a JSON object, or when the mark is empty or longer in base64 than
 * Cognito takes for an image.
 */
export function brandingValues(
  settingsText: string,
  settingsFile: string,
  mark: Uint8Array,
  markFile: string,
): TokenValues {
  let settings: unknown;
  try {
    settings = JSON.parse(settingsText);
  } catch (error) {
    throw new Error(`${settingsFile}: the branding settings are not JSON: ${(error as Error).message}`);
  }
  if (typeof settings !== 'object' || settings === null || Array.isArray(settings)) {
    throw new Error(`${settingsFile}: the branding settings must be a JSON object`);
  }
  const base64 = Buffer.from(mark).toString('base64');
  if (base64.length === 0 || base64.length > ASSET_BASE64_LIMIT) {
    throw new Error(
      `${markFile}: the mark is ${base64.length} base64 characters; Cognito takes 1 to ${ASSET_BASE64_LIMIT} for an image`,
    );
  }
  return { BRANDING_SETTINGS: settings, LOGIN_MARK_B64: base64 };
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
 * Renders the five sources for msp-dev and msp-prod into
 * <outDir>/<env>/<name>.yaml. Every file is rendered before any is written,
 * so a failure writes nothing, and each environment's folder is emptied
 * first, so it holds only this render's files.
 */
export async function render(outDir: string, options: RenderOptions = {}): Promise<void> {
  const sourceDir = options.sourceDir ?? SOURCE_DIR;
  const envDir = options.envDir ?? SITE_ENV_DIR;
  const settingsFile = options.settingsFile ?? BRANDING_SETTINGS_FILE;
  const markFile = options.markFile ?? LOGIN_MARK_FILE;
  const shared = readSharedEnv(envDir);
  const sources = await Promise.all(TEMPLATE_NAMES.map((name) => readFile(join(sourceDir, `${name}.yaml`), 'utf8')));
  const branding = brandingValues(await readFile(settingsFile, 'utf8'), settingsFile, await readFile(markFile), markFile);
  const rendered = SITE_ENV_NAMES.map((envName) => {
    const values = { ...tokenValues(readSiteEnv(envName, envDir), shared), ...branding };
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
