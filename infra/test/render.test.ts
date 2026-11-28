import { Buffer } from 'node:buffer';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { business } from '../../src/data/business.ts';
import { SITE_ENV_DIR, SITE_ENV_NAMES, readSharedEnv, readSiteEnv, type SiteEnvName } from '../../src/lib/site-env.ts';
import {
  ASSET_BASE64_LIMIT,
  BRANDING_SETTINGS_FILE,
  brandingValues,
  LOGIN_MARK_FILE,
  render,
  renderTemplate,
  SOURCE_DIR,
  TEMPLATE_NAMES,
  tokenValues,
  type TemplateName,
} from '../lib/render.ts';
import { holdsWhole, loadTemplates, parseTemplate, resource, resourcesOfType, type EnvTemplates } from './cfn-yaml.ts';

const scratch = await mkdtemp(join(tmpdir(), 'site-render-test-'));
afterAll(() => rm(scratch, { recursive: true, force: true }));

let rendered: Record<SiteEnvName, EnvTemplates>;
beforeAll(async () => {
  rendered = await loadTemplates('');
});

const shared = readSharedEnv();
const other = (name: SiteEnvName): SiteEnvName => (name === 'msp-dev' ? 'msp-prod' : 'msp-dev');

/** The fixture folders of environment files, with and without the login prefixes. */
const FIXTURE_ENV_DIR = fileURLToPath(new URL('./fixtures/env/', import.meta.url));

/** The three certificates' names of section 8.1, by token, written out. */
const CERTIFICATE_NAMES: Record<SiteEnvName, Record<string, string[]>> = {
  'msp-prod': {
    CERTIFICATE_NAMES: ['mspfleetservice.com', 'www.mspfleetservice.com', 'api.mspfleetservice.com'],
    PORTAL_CERTIFICATE_NAMES: ['portal.mspfleetservice.com', 'auth.portal.mspfleetservice.com'],
    ADMIN_CERTIFICATE_NAMES: ['admin.mspfleetservice.com', 'auth.admin.mspfleetservice.com'],
  },
  'msp-dev': {
    CERTIFICATE_NAMES: ['dev.mspfleetservice.com', 'api.dev.mspfleetservice.com'],
    PORTAL_CERTIFICATE_NAMES: ['portal.dev.mspfleetservice.com', 'auth.portal.dev.mspfleetservice.com'],
    ADMIN_CERTIFICATE_NAMES: ['admin.dev.mspfleetservice.com', 'auth.admin.dev.mspfleetservice.com'],
  },
};

/** The logical ID of each certificate token's resource in identity.yaml. */
const CERTIFICATE_IDS: Record<string, string> = {
  CERTIFICATE_NAMES: 'Certificate',
  PORTAL_CERTIFICATE_NAMES: 'PortalCertificate',
  ADMIN_CERTIFICATE_NAMES: 'AdminCertificate',
};

/** Strict-Transport-Security of all three apps in both environments (section 8.4, Q6 decided). */
const HSTS = 'max-age=31536000; includeSubDomains';

/** The sender of each environment's invitations (section 9.1), written out. */
const MAIL_FROM: Record<SiteEnvName, string> = {
  'msp-prod': `${business.name} <service@mspfleetservice.com>`,
  'msp-dev': `${business.name} <service@dev.mspfleetservice.com>`,
};

/** The four invitation texts of section 8.4 for one environment's app hosts. */
const invitationTexts = (portalDomain: string, adminDomain: string) => ({
  customerSubject: `Your receipts login for ${business.name}`,
  customerMessage:
    `Hello. ${business.name} has set up a login for your company so you can see your repair receipts online. ` +
    `Go to https://${portalDomain}/ and sign in with this email: {username} and this temporary password: {####}. ` +
    'You will choose your own password the first time you sign in. The temporary password works for 7 days. ' +
    `If it has expired, call us at ${business.phone.display} and we will send a new one.`,
  adminSubject: `Your staff login for the ${business.name} website`,
  adminMessage:
    `Go to https://${adminDomain}/ and sign in with {username} and the temporary password {####}. ` +
    'You will set a new password and add an authenticator app.',
});

describe.each(SITE_ENV_NAMES)('the render of %s', (envName) => {
  const env = readSiteEnv(envName);
  const app = () => rendered[envName].templates.app.doc;
  const pools = () => ['CustomerUserPool', 'AdminUserPool'].map((id) => resource(app(), id).Properties);

  it('sends from the shop address on its own mail domain and takes replies at the shop address', () => {
    for (const pool of pools()) {
      expect(pool.EmailConfiguration.From).toBe(MAIL_FROM[envName]);
      expect(pool.EmailConfiguration.ReplyToEmailAddress).toBe(business.email);
    }
  });

  it('writes the invitation texts of section 8.4 with this environment app hosts', () => {
    const texts = invitationTexts(env.portalDomain, env.adminDomain);
    const [customer, admin] = pools().map((pool) => pool.AdminCreateUserConfig.InviteMessageTemplate);
    expect(customer).toEqual({ EmailSubject: texts.customerSubject, EmailMessage: texts.customerMessage });
    expect(admin).toEqual({ EmailSubject: texts.adminSubject, EmailMessage: texts.adminMessage });
    for (const [message, host] of [
      [customer.EmailMessage, env.portalDomain],
      [admin.EmailMessage, env.adminDomain],
    ]) {
      expect(message).toContain(`https://${host}/`);
      expect(message).not.toContain(`${env.siteDomain}/portal`);
      expect(message).not.toContain('/admin/');
      expect(message).toContain('{username}');
      expect(message).toContain('{####}');
    }
    expect(customer.EmailMessage).toContain(business.name);
    expect(customer.EmailMessage).toContain(business.phone.display);
    expect(admin.EmailSubject).toContain(business.name);
  });

  it('puts the callback URLs on the API host and each client logout URLs on its own app host', () => {
    for (const [id, kind, host] of [
      ['CustomerClient', 'customer', env.portalDomain],
      ['AdminClient', 'admin', env.adminDomain],
    ] as const) {
      const client = resource(app(), id).Properties;
      expect(client.CallbackURLs).toEqual([`https://${env.apiDomain}/api/auth/${kind}/callback`]);
      expect(client.LogoutURLs).toEqual([`https://${host}/signed-out/`, `https://${host}/signed-out/no-access/`]);
    }
  });

  it('names exactly the hosts of the three certificates of section 8.1', () => {
    const values = tokenValues(env, shared);
    for (const [token, names] of Object.entries(CERTIFICATE_NAMES[envName])) {
      const certificate = resource(rendered[envName].templates.identity.doc, CERTIFICATE_IDS[token] as string).Properties;
      expect([certificate.DomainName, ...certificate.SubjectAlternativeNames], token).toEqual(names);
      expect(values[token], token).toEqual(names);
    }
  });

  it('sends Strict-Transport-Security with includeSubDomains from the site, the portal and the admin app', () => {
    for (const id of ['AmplifyApp', 'PortalApp', 'AdminApp']) {
      const [everyPath] = parse(resource(app(), id).Properties.CustomHeaders).customHeaders;
      expect(everyPath.pattern).toBe('**');
      const hsts = everyPath.headers.filter((entry: { key: string }) => entry.key === 'Strict-Transport-Security');
      expect(hsts, id).toEqual([{ key: 'Strict-Transport-Security', value: HSTS }]);
    }
  });

  it('trusts only the deploy job of this environment and alerts its own address', () => {
    const { doc } = rendered[envName].templates.bootstrap;
    const trust = resource(doc, 'DeployRole').Properties.AssumeRolePolicyDocument.Statement[0];
    expect(trust.Condition.StringEquals['token.actions.githubusercontent.com:sub']).toMatch(
      new RegExp(`:environment:${envName}$`),
    );
    expect(resource(doc, 'AlertSubscription').Properties.Endpoint).toBe(env.alertEmail);
  });

  it('writes the settings of infra/branding/settings.json and the mark of public/favicon.svg into both branding resources', async () => {
    const settings = JSON.parse(await readFile(BRANDING_SETTINGS_FILE, 'utf8'));
    const mark = await readFile(LOGIN_MARK_FILE);
    for (const id of ['CustomerBranding', 'AdminBranding']) {
      const { Settings, Assets } = resource(app(), id).Properties;
      expect(Settings, id).toEqual(settings);
      expect(Assets, id).toHaveLength(2);
      for (const asset of Assets) {
        expect(Buffer.from(asset.Bytes, 'base64'), `${id} ${asset.Category}`).toEqual(mark);
        expect(asset.Bytes, `${id} ${asset.Category}`).toBe(mark.toString('base64'));
      }
    }
  });

  it('leaves no token and no value of the other environment', () => {
    const theirs = readSiteEnv(other(envName));
    const values = [
      theirs.environment,
      theirs.accountId,
      theirs.siteDomain,
      theirs.apiDomain,
      theirs.portalDomain,
      theirs.adminDomain,
      theirs.customerLoginDomain,
      theirs.adminLoginDomain,
      theirs.alertEmail,
      theirs.mailDomain,
      ...[theirs.customerLoginPrefix, theirs.adminLoginPrefix].filter((prefix) => prefix !== undefined),
      ...theirs.redirectDomains,
      ...theirs.sesTestRecipients,
    ];
    for (const name of TEMPLATE_NAMES) {
      const { text } = rendered[envName].templates[name];
      expect(text, name).not.toContain('@@');
      for (const value of values) expect(holdsWhole(text, value), `${name} holds ${value}`).toBe(false);
    }
  });
});

describe('the environment differences', () => {
  it('gives msp-dev one SES identity per test recipient and the noindex header', () => {
    const { env, templates } = rendered['msp-dev'];
    const identities = resourcesOfType(templates.identity.doc, 'AWS::SES::EmailIdentity')
      .filter(([id]) => id.startsWith('TestRecipient'))
      .map(([, res]) => res.Properties.EmailIdentity);
    expect(identities).toHaveLength(3);
    expect(identities).toEqual(env.sesTestRecipients);
    expect(resource(templates.app.doc, 'AmplifyApp').Properties.CustomHeaders).toContain('X-Robots-Tag');
  });

  it('gives msp-prod neither, and the www redirect as its first rule', () => {
    const { templates } = rendered['msp-prod'];
    const identities = resourcesOfType(templates.identity.doc, 'AWS::SES::EmailIdentity').map(([id]) => id);
    expect(identities).toEqual(['MailDomainIdentity']);
    const app = resource(templates.app.doc, 'AmplifyApp').Properties;
    expect(app.CustomHeaders).not.toContain('X-Robots-Tag');
    expect(app.CustomRules[0]).toEqual({
      Source: 'https://www.mspfleetservice.com',
      Target: 'https://mspfleetservice.com',
      Status: '301',
    });
  });
});

/** The login hosts of the fixture environment files, written out. */
const FIXTURE_LOGIN = {
  'with-prefixes': {
    'msp-dev': {
      prefixes: ['brakes-test-customers', 'brakes-test-staff'],
      apiHosts: ['brakes-test-customers.auth.us-east-1.amazoncognito.com', 'brakes-test-staff.auth.us-east-1.amazoncognito.com'],
      customHosts: ['auth.portal.test.brakes.example', 'auth.admin.test.brakes.example'],
    },
    'msp-prod': {
      prefixes: ['brakes-customers', 'brakes-staff'],
      apiHosts: ['brakes-customers.auth.us-east-1.amazoncognito.com', 'brakes-staff.auth.us-east-1.amazoncognito.com'],
      customHosts: ['auth.portal.brakes.example', 'auth.admin.brakes.example'],
    },
  },
  'without-prefixes': {
    'msp-dev': {
      prefixes: [],
      apiHosts: ['auth.portal.test.brakes.example', 'auth.admin.test.brakes.example'],
      customHosts: ['auth.portal.test.brakes.example', 'auth.admin.test.brakes.example'],
    },
    'msp-prod': {
      prefixes: [],
      apiHosts: ['auth.portal.brakes.example', 'auth.admin.brakes.example'],
      customHosts: ['auth.portal.brakes.example', 'auth.admin.brakes.example'],
    },
  },
} as const satisfies Record<string, Record<SiteEnvName, { prefixes: readonly string[]; apiHosts: readonly string[]; customHosts: readonly string[] }>>;

describe.each(Object.keys(FIXTURE_LOGIN) as (keyof typeof FIXTURE_LOGIN)[])(
  'the login switch, with the fixture environment files %s',
  (folder) => {
    let fixture: Record<SiteEnvName, EnvTemplates>;
    beforeAll(async () => {
      fixture = await loadTemplates('', join(FIXTURE_ENV_DIR, folder));
    });

    it.each(SITE_ENV_NAMES)('sends the API of %s to the expected login hosts, with or without the prefix domains', (envName) => {
      const expected = FIXTURE_LOGIN[folder][envName];
      const { env, templates } = fixture[envName];
      expect([env.customerLoginPrefix, env.adminLoginPrefix].filter((prefix) => prefix !== undefined)).toEqual(
        expected.prefixes,
      );
      const variables = templates.app.doc.Globals.Function.Environment.Variables;
      expect([variables.CUSTOMER_LOGIN_DOMAIN, variables.ADMIN_LOGIN_DOMAIN]).toEqual(expected.apiHosts);
      const prefixDomains = Object.fromEntries(resourcesOfType(templates.app.doc, 'AWS::Cognito::UserPoolDomain'));
      const [customerPrefix, adminPrefix] = expected.prefixes;
      expect(prefixDomains).toEqual(
        customerPrefix === undefined
          ? {}
          : {
              CustomerUserPoolDomain: {
                Type: 'AWS::Cognito::UserPoolDomain',
                Properties: { UserPoolId: { Ref: 'CustomerUserPool' }, Domain: customerPrefix, ManagedLoginVersion: 2 },
              },
              AdminUserPoolDomain: {
                Type: 'AWS::Cognito::UserPoolDomain',
                Properties: { UserPoolId: { Ref: 'AdminUserPool' }, Domain: adminPrefix, ManagedLoginVersion: 2 },
              },
            },
      );
      // The custom login domains are in site-login whether or not the prefixes are.
      const login = templates.login.doc.Resources;
      expect([login.CustomerLoginDomain.Properties.Domain, login.AdminLoginDomain.Properties.Domain]).toEqual(
        expected.customHosts,
      );
      for (const name of TEMPLATE_NAMES) expect(templates[name].text, name).not.toContain('@@');
    });
  },
);

describe('render errors', () => {
  /** A source folder with the five templates, plain unless given, and an environment folder. */
  async function fixture(
    sources: Partial<Record<TemplateName, string>>,
    prodChanges: Record<string, unknown> = {},
  ): Promise<{ sourceDir: string; envDir: string; outDir: string }> {
    const dir = await mkdtemp(join(scratch, 'fixture-'));
    const sourceDir = join(dir, 'sources');
    const envDir = join(dir, 'env');
    await mkdir(sourceDir);
    await mkdir(envDir);
    for (const name of TEMPLATE_NAMES) {
      await writeFile(join(sourceDir, `${name}.yaml`), sources[name] ?? 'Resources: {}\n');
    }
    for (const file of ['msp-dev.json', 'msp-prod.json', 'shared.json']) {
      const data = JSON.parse(await readFile(join(SITE_ENV_DIR, file), 'utf8'));
      const changed = file === 'msp-prod.json' ? { ...data, ...prodChanges } : data;
      await writeFile(join(envDir, file), JSON.stringify(changed));
    }
    return { sourceDir, envDir, outDir: join(dir, 'out') };
  }

  it('fails on a token that has no value, naming it, and writes nothing', async () => {
    const { outDir, ...options } = await fixture({ app: 'Resources:\n  Name: @@NO_SUCH_KEY@@\n' });
    await expect(render(outDir, options)).rejects.toThrow(
      'msp-dev: app.yaml line 2: the token @@NO_SUCH_KEY@@ has no value',
    );
    expect(existsSync(outDir)).toBe(false);
  });

  it('gives an environment without the login prefixes no prefix, no prefix domain and the custom login hosts, and fails on the prefix tokens', async () => {
    const { outDir, ...options } = await fixture(
      { app: 'Resources:\n  Domain: @@CUSTOMER_LOGIN_PREFIX@@\n' },
      { customerLoginPrefix: undefined, adminLoginPrefix: undefined },
    );
    await expect(render(outDir, options)).rejects.toThrow(
      'msp-prod: app.yaml line 2: the token @@CUSTOMER_LOGIN_PREFIX@@ has no value',
    );
    expect(existsSync(outDir)).toBe(false);
    const env = readSiteEnv('msp-prod', options.envDir);
    const values = tokenValues(env, shared);
    for (const key of ['CUSTOMER_LOGIN_PREFIX', 'ADMIN_LOGIN_PREFIX']) expect(values[key], key).toBeUndefined();
    expect(values.LOGIN_PREFIX_DOMAINS).toEqual({});
    expect([values.CUSTOMER_LOGIN_DOMAIN, values.ADMIN_LOGIN_DOMAIN]).toEqual([env.customerLoginDomain, env.adminLoginDomain]);
    expect([values.CUSTOMER_LOGIN_HOST, values.ADMIN_LOGIN_HOST]).toEqual([env.customerLoginDomain, env.adminLoginDomain]);
  });

  it('fails on an "@@" left in the output, naming the line', async () => {
    const { outDir, ...options } = await fixture({ domain: 'Name: "site-@@ENVIRONMENT@@"\n' });
    await expect(render(outDir, options)).rejects.toThrow(
      'msp-dev: domain.yaml line 1: "@@" is left in the output: Name: "site-@@ENVIRONMENT@@"',
    );
  });

  it('fails on a token inside a longer string, naming the line', async () => {
    const { outDir, ...options } = await fixture({ app: 'Resources:\n  Name: prefix-@@SITE_DOMAIN@@\n' });
    await expect(render(outDir, options)).rejects.toThrow(
      'msp-dev: app.yaml line 2: "@@" is left in the output: Name: prefix-@@SITE_DOMAIN@@',
    );
    expect(existsSync(outDir)).toBe(false);
    for (const line of [
      'Name: prefix-@@X@@',
      'Name: a - @@X@@',
      'Name: see: @@X@@',
      'Name: a @@X@@',
      '# @@X@@',
      '  -@@X@@',
    ]) {
      expect(() => renderTemplate(line, { X: 'value' }, 'fixture.yaml'), line).toThrow(
        `fixture.yaml line 1: "@@" is left in the output: ${line.trim()}`,
      );
    }
  });

  it('replaces a token that is a whole value after a key or a list dash', () => {
    const lines = ['Name: @@X@@', '  a.b:c: @@X@@', '  - @@X@@', '  - Name: @@X@@', '- - @@X@@'];
    expect(renderTemplate(lines.join('\n'), { X: 'v' }, 'fixture.yaml')).toBe(
      ['Name: "v"', '  a.b:c: "v"', '  - "v"', '  - Name: "v"', '- - "v"'].join('\n'),
    );
  });

  it.each(['mail.mspfleetservice.com', 'mspfleetservice.com.example'])(
    'fails when the msp-prod sender is not exactly the shop address (mail domain %s), and writes nothing',
    async (mailDomain) => {
      const { outDir, ...options } = await fixture({}, { mailDomain });
      await expect(render(outDir, options)).rejects.toThrow(
        `msp-prod: MAIL_FROM "${business.name} <service@${mailDomain}>" must send from the shop's address, ${business.email}`,
      );
      expect(existsSync(outDir)).toBe(false);
    },
  );

  it('fails on a token alone on its line whose value is not a mapping', () => {
    for (const value of ['a host', ['a', 'list'], null]) {
      expect(() => renderTemplate('Resources:\n  @@X@@\n', { X: value }, 'fixture.yaml')).toThrow(
        'fixture.yaml line 2: the token @@X@@ stands alone on its line, so its value must be a mapping',
      );
    }
    expect(() => renderTemplate('  @@MISSING@@', {}, 'fixture.yaml')).toThrow(
      'fixture.yaml line 1: the token @@MISSING@@ has no value',
    );
  });

  it('fails on a value that itself holds "@@"', () => {
    expect(() => renderTemplate('Name: @@X@@', { X: 'a@@b' }, 'fixture.yaml')).toThrow(
      'fixture.yaml line 1: "@@" is left in the output: Name: "a@@b"',
    );
  });

  it('fails on branding settings that are not a JSON object, naming the file, and writes nothing', async () => {
    const { outDir, ...options } = await fixture({});
    const settingsFile = join(options.sourceDir, 'settings.json');
    await writeFile(settingsFile, '["not", "an", "object"]\n');
    await expect(render(outDir, { ...options, settingsFile })).rejects.toThrow(
      `${settingsFile}: the branding settings must be a JSON object`,
    );
    expect(existsSync(outDir)).toBe(false);
    const mark = Uint8Array.of(60, 115, 118, 103, 47, 62);
    for (const text of ['null', '"plain text"', '7', 'true']) {
      expect(() => brandingValues(text, 'settings.json', mark, 'mark.svg'), text).toThrow(
        'settings.json: the branding settings must be a JSON object',
      );
    }
    expect(() => brandingValues('{"components":', 'settings.json', mark, 'mark.svg')).toThrow(
      /^settings\.json: the branding settings are not JSON: /,
    );
  });

  it('takes a mark of 1 to 1,000,000 base64 characters, as Cognito takes for an image, and fails on any other', async () => {
    expect(ASSET_BASE64_LIMIT).toBe(1_000_000);
    expect(brandingValues('{}', 'settings.json', Uint8Array.of(1), 'mark.svg')).toEqual({
      BRANDING_SETTINGS: {},
      LOGIN_MARK_B64: 'AQ==',
    });
    expect(brandingValues('{}', 'settings.json', new Uint8Array(750_000), 'mark.svg').LOGIN_MARK_B64).toHaveLength(
      ASSET_BASE64_LIMIT,
    );
    expect(() => brandingValues('{}', 'settings.json', new Uint8Array(750_001), 'mark.svg')).toThrow(
      'mark.svg: the mark is 1000004 base64 characters; Cognito takes 1 to 1000000 for an image',
    );
    const { outDir, ...options } = await fixture({});
    const markFile = join(options.sourceDir, 'empty.svg');
    await writeFile(markFile, '');
    await expect(render(outDir, { ...options, markFile })).rejects.toThrow(
      `${markFile}: the mark is 0 base64 characters; Cognito takes 1 to 1000000 for an image`,
    );
    expect(existsSync(outDir)).toBe(false);
  });

  it('fails when two test recipients give the same logical ID', () => {
    const env = {
      ...readSiteEnv('msp-dev'),
      sesTestRecipients: ['front-desk@mspfleetservice.com', 'front.desk@mspfleetservice.com'],
    };
    expect(() => tokenValues(env, shared)).toThrow(
      'sesTestRecipients: front.desk@mspfleetservice.com gives the logical ID TestRecipientFrontDesk, which an earlier address already gives',
    );
  });
});

describe('render output', () => {
  it('replaces each token with its JSON value, writes each entry of a mapping, and empties each folder first', async () => {
    const dir = await mkdtemp(join(scratch, 'out-'));
    const sourceDir = join(dir, 'sources');
    await mkdir(sourceDir);
    for (const name of TEMPLATE_NAMES) {
      await writeFile(
        join(sourceDir, `${name}.yaml`),
        `Origin: @@PORTAL_ORIGIN@@\nOrigins:\n  - @@CORS_ORIGINS@@\nResources:\n  @@SES_TEST_RECIPIENTS@@\n`,
      );
    }
    const outDir = join(dir, 'out');
    await mkdir(join(outDir, 'msp-dev'), { recursive: true });
    await writeFile(join(outDir, 'msp-dev', 'stale.yaml'), 'stale\n');
    await render(outDir, { sourceDir });

    for (const envName of SITE_ENV_NAMES) {
      expect((await readdir(join(outDir, envName))).sort()).toEqual(TEMPLATE_NAMES.map((name) => `${name}.yaml`).sort());
    }
    const dev = await readFile(join(outDir, 'msp-dev', 'app.yaml'), 'utf8');
    expect(dev).toBe(
      'Origin: "https://portal.dev.mspfleetservice.com"\nOrigins:\n' +
        '  - ["https://portal.dev.mspfleetservice.com","https://admin.dev.mspfleetservice.com"]\nResources:\n' +
        '  TestRecipientDeveloper: {"Type":"AWS::SES::EmailIdentity","Properties":{"EmailIdentity":"developer@mspfleetservice.com"}}\n' +
        '  TestRecipientAwsDev: {"Type":"AWS::SES::EmailIdentity","Properties":{"EmailIdentity":"aws-dev@mspfleetservice.com"}}\n' +
        '  TestRecipientAdmin: {"Type":"AWS::SES::EmailIdentity","Properties":{"EmailIdentity":"admin@mspfleetservice.com"}}\n',
    );
    const prod = await readFile(join(outDir, 'msp-prod', 'app.yaml'), 'utf8');
    expect(prod).toBe(
      'Origin: "https://portal.mspfleetservice.com"\nOrigins:\n' +
        '  - ["https://portal.mspfleetservice.com","https://admin.mspfleetservice.com"]\nResources:\n',
    );
    expect(parseTemplate(prod)).toEqual({
      Origin: 'https://portal.mspfleetservice.com',
      Origins: [['https://portal.mspfleetservice.com', 'https://admin.mspfleetservice.com']],
      Resources: null,
    });
  });

  it('is read by a parser that knows the short forms and refuses any other tag', () => {
    expect(parseTemplate('A: !GetAtt Pool.Arn\nB: !Sub [x, {}]\nC: !Ref Table\n')).toEqual({
      A: { 'Fn::GetAtt': ['Pool', 'Arn'] },
      B: { 'Fn::Sub': ['x', {}] },
      C: { Ref: 'Table' },
    });
    expect(() => parseTemplate('A: !NoSuchFunction x\n')).toThrow();
  });

  it('reads the five sources from infra/', () => {
    expect(relative(process.cwd(), SOURCE_DIR)).toBe('infra');
    expect(TEMPLATE_NAMES).toEqual(['bootstrap', 'identity', 'app', 'domain', 'login']);
  });

  it('reads the branding settings from infra/branding/ and the mark the site serves as its icon', () => {
    expect(relative(process.cwd(), BRANDING_SETTINGS_FILE)).toBe(join('infra', 'branding', 'settings.json'));
    expect(relative(process.cwd(), LOGIN_MARK_FILE)).toBe(join('public', 'favicon.svg'));
  });

  it('writes the given branding settings and mark, the same in both environments', async () => {
    const dir = await mkdtemp(join(scratch, 'branding-'));
    const sourceDir = join(dir, 'sources');
    await mkdir(sourceDir);
    for (const name of TEMPLATE_NAMES) {
      await writeFile(join(sourceDir, `${name}.yaml`), 'Settings: @@BRANDING_SETTINGS@@\nBytes: @@LOGIN_MARK_B64@@\n');
    }
    const settingsFile = join(dir, 'settings.json');
    await writeFile(settingsFile, '{\n  "components": { "form": { "lightMode": { "backgroundColor": "ffffffff" } } }\n}\n');
    const markFile = join(dir, 'mark.svg');
    const mark = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2 2"><rect width="2" height="2"/></svg>';
    await writeFile(markFile, mark);
    const outDir = join(dir, 'out');
    await render(outDir, { sourceDir, settingsFile, markFile });

    const expected =
      'Settings: {"components":{"form":{"lightMode":{"backgroundColor":"ffffffff"}}}}\n' +
      `Bytes: "${Buffer.from(mark).toString('base64')}"\n`;
    for (const envName of SITE_ENV_NAMES) {
      for (const name of TEMPLATE_NAMES) {
        const text = await readFile(join(outDir, envName, `${name}.yaml`), 'utf8');
        expect(text, `${envName} ${name}`).toBe(expected);
        expect(Buffer.from(parseTemplate(text).Bytes, 'base64').toString('utf8')).toBe(mark);
      }
    }
  });

  it('builds the custom headers of section 8.4 as Amplify custom-header YAML', () => {
    const headers = (noindex: boolean) =>
      [
        'customHeaders:',
        "  - pattern: '**'",
        '    headers:',
        '      - key: Strict-Transport-Security',
        '        value: max-age=31536000; includeSubDomains',
        '      - key: X-Content-Type-Options',
        '        value: nosniff',
        '      - key: X-Frame-Options',
        '        value: DENY',
        '      - key: Content-Security-Policy',
        `        value: "frame-ancestors 'none'"`,
        '      - key: Referrer-Policy',
        '        value: strict-origin-when-cross-origin',
        ...(noindex ? ['      - key: X-Robots-Tag', '        value: noindex'] : []),
        "  - pattern: '_astro/**'",
        '    headers:',
        '      - key: Cache-Control',
        '        value: public, max-age=31536000, immutable',
        '',
      ].join('\n');
    for (const envName of SITE_ENV_NAMES) {
      const env = readSiteEnv(envName);
      const values = tokenValues(env, shared);
      // The site is noindex only where search indexing is off; the two apps always (D32, D36).
      expect(values.AMPLIFY_HEADERS, envName).toBe(headers(!env.searchIndexing));
      expect(values.PORTAL_HEADERS, envName).toBe(headers(true));
      expect(values.ADMIN_HEADERS, envName).toBe(headers(true));
    }
  });
});

describe.runIf(Boolean(process.env.TEST_INFRA_DIR))('the shipped templates', () => {
  it('are byte-equal to a fresh in-process render', async () => {
    const shipped = process.env.TEST_INFRA_DIR as string;
    const fresh = await mkdtemp(join(scratch, 'fresh-'));
    await render(fresh);
    const files = async (root: string): Promise<string[]> =>
      (await readdir(root, { recursive: true, withFileTypes: true }))
        .filter((entry) => entry.isFile())
        .map((entry) => relative(root, join(entry.parentPath, entry.name)))
        .sort();
    const names = await files(shipped);
    expect(names).toEqual(await files(fresh));
    for (const name of names) {
      expect(await readFile(join(shipped, name)), name).toEqual(await readFile(join(fresh, name)));
    }
  });
});
