import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { business } from '../../src/data/business.ts';
import { SITE_ENV_DIR, SITE_ENV_NAMES, readSharedEnv, readSiteEnv, type SiteEnvName } from '../../src/lib/site-env.ts';
import { render, renderTemplate, SOURCE_DIR, TEMPLATE_NAMES, tokenValues, type TemplateName } from '../lib/render.ts';
import { holdsWhole, loadTemplates, parseTemplate, resource, resourcesOfType, type EnvTemplates } from './cfn-yaml.ts';

const scratch = await mkdtemp(join(tmpdir(), 'site-render-test-'));
afterAll(() => rm(scratch, { recursive: true, force: true }));

let rendered: Record<SiteEnvName, EnvTemplates>;
beforeAll(async () => {
  rendered = await loadTemplates('');
});

const shared = readSharedEnv();
const other = (name: SiteEnvName): SiteEnvName => (name === 'msp-dev' ? 'msp-prod' : 'msp-dev');

/** The certificate names of section 8.1, written out. */
const CERTIFICATE_NAMES: Record<SiteEnvName, string[]> = {
  'msp-prod': ['mspfleetservice.com', 'www.mspfleetservice.com', 'api.mspfleetservice.com'],
  'msp-dev': ['dev.mspfleetservice.com', 'api.dev.mspfleetservice.com'],
};

/** The sender of each environment's invitations (section 9.1), written out. */
const MAIL_FROM: Record<SiteEnvName, string> = {
  'msp-prod': `${business.name} <service@mspfleetservice.com>`,
  'msp-dev': `${business.name} <service@dev.mspfleetservice.com>`,
};

/** The four invitation texts of section 8.4 for one site host. */
const invitationTexts = (siteDomain: string) => ({
  customerSubject: `Your receipts login for ${business.name}`,
  customerMessage:
    `Hello. ${business.name} has set up a login for your company so you can see your repair receipts online. ` +
    `Go to https://${siteDomain}/portal/ and sign in with this email: {username} and this temporary password: {####}. ` +
    'You will choose your own password the first time you sign in. The temporary password works for 7 days. ' +
    `If it has expired, call us at ${business.phone.display} and we will send a new one.`,
  adminSubject: `Your staff login for the ${business.name} website`,
  adminMessage:
    `Go to https://${siteDomain}/admin/ and sign in with {username} and the temporary password {####}. ` +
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

  it('writes the invitation texts of section 8.4 with this environment host', () => {
    const texts = invitationTexts(env.siteDomain);
    const [customer, admin] = pools().map((pool) => pool.AdminCreateUserConfig.InviteMessageTemplate);
    expect(customer).toEqual({ EmailSubject: texts.customerSubject, EmailMessage: texts.customerMessage });
    expect(admin).toEqual({ EmailSubject: texts.adminSubject, EmailMessage: texts.adminMessage });
    for (const [message, page] of [
      [customer.EmailMessage, 'portal'],
      [admin.EmailMessage, 'admin'],
    ]) {
      expect(message).toContain(`https://${env.siteDomain}/${page}/`);
      expect(message).toContain('{username}');
      expect(message).toContain('{####}');
    }
    expect(customer.EmailMessage).toContain(business.name);
    expect(customer.EmailMessage).toContain(business.phone.display);
    expect(admin.EmailSubject).toContain(business.name);
  });

  it('puts the callback URLs on the API host and the logout URLs on the site host', () => {
    for (const [id, kind] of [
      ['CustomerClient', 'customer'],
      ['AdminClient', 'admin'],
    ] as const) {
      const client = resource(app(), id).Properties;
      expect(client.CallbackURLs).toEqual([`https://${env.apiDomain}/api/auth/${kind}/callback`]);
      expect(client.LogoutURLs).toEqual([
        `https://${env.siteDomain}/signed-out/`,
        `https://${env.siteDomain}/signed-out/no-access/`,
      ]);
    }
  });

  it('names exactly the certificate hosts of section 8.1', () => {
    const certificate = resource(rendered[envName].templates.identity.doc, 'Certificate').Properties;
    expect([certificate.DomainName, ...certificate.SubjectAlternativeNames]).toEqual(CERTIFICATE_NAMES[envName]);
    expect(tokenValues(env, shared).CERTIFICATE_NAMES).toEqual(CERTIFICATE_NAMES[envName]);
  });

  it('trusts only the deploy job of this environment and alerts its own address', () => {
    const { doc } = rendered[envName].templates.bootstrap;
    const trust = resource(doc, 'DeployRole').Properties.AssumeRolePolicyDocument.Statement[0];
    expect(trust.Condition.StringEquals['token.actions.githubusercontent.com:sub']).toMatch(
      new RegExp(`:environment:${envName}$`),
    );
    expect(resource(doc, 'AlertSubscription').Properties.Endpoint).toBe(env.alertEmail);
  });

  it('leaves no token and no value of the other environment', () => {
    const theirs = readSiteEnv(other(envName));
    const values = [
      theirs.environment,
      theirs.accountId,
      theirs.siteDomain,
      theirs.apiDomain,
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

describe('render errors', () => {
  /** A source folder with the four templates, plain unless given, and an environment folder. */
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

  it('gives an environment without the login prefixes no prefix and no login domain, and fails on their tokens', async () => {
    const { outDir, ...options } = await fixture(
      { app: 'Resources:\n  Domain: @@CUSTOMER_LOGIN_PREFIX@@\n' },
      { customerLoginPrefix: undefined, adminLoginPrefix: undefined },
    );
    await expect(render(outDir, options)).rejects.toThrow(
      'msp-prod: app.yaml line 2: the token @@CUSTOMER_LOGIN_PREFIX@@ has no value',
    );
    expect(existsSync(outDir)).toBe(false);
    const values = tokenValues(readSiteEnv('msp-prod', options.envDir), shared);
    for (const key of ['CUSTOMER_LOGIN_PREFIX', 'ADMIN_LOGIN_PREFIX', 'CUSTOMER_LOGIN_DOMAIN', 'ADMIN_LOGIN_DOMAIN']) {
      expect(values[key], key).toBeUndefined();
    }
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
        `Origin: @@SITE_ORIGIN@@\nOrigins:\n  - @@CORS_ORIGINS@@\nResources:\n  @@SES_TEST_RECIPIENTS@@\n`,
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
      'Origin: "https://dev.mspfleetservice.com"\nOrigins:\n  - ["https://dev.mspfleetservice.com"]\nResources:\n' +
        '  TestRecipientDeveloper: {"Type":"AWS::SES::EmailIdentity","Properties":{"EmailIdentity":"developer@mspfleetservice.com"}}\n' +
        '  TestRecipientAwsDev: {"Type":"AWS::SES::EmailIdentity","Properties":{"EmailIdentity":"aws-dev@mspfleetservice.com"}}\n' +
        '  TestRecipientAdmin: {"Type":"AWS::SES::EmailIdentity","Properties":{"EmailIdentity":"admin@mspfleetservice.com"}}\n',
    );
    const prod = await readFile(join(outDir, 'msp-prod', 'app.yaml'), 'utf8');
    expect(prod).toBe('Origin: "https://mspfleetservice.com"\nOrigins:\n  - ["https://mspfleetservice.com"]\nResources:\n');
    expect(parseTemplate(prod)).toEqual({
      Origin: 'https://mspfleetservice.com',
      Origins: [['https://mspfleetservice.com']],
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

  it('reads the four sources from infra/', () => {
    expect(relative(process.cwd(), SOURCE_DIR)).toBe('infra');
    expect(TEMPLATE_NAMES).toEqual(['bootstrap', 'identity', 'app', 'domain']);
  });

  it('builds the custom headers of section 8.4 as Amplify custom-header YAML', () => {
    const headers = (searchIndexing: boolean) =>
      [
        'customHeaders:',
        "  - pattern: '**'",
        '    headers:',
        '      - key: Strict-Transport-Security',
        '        value: max-age=31536000',
        '      - key: X-Content-Type-Options',
        '        value: nosniff',
        '      - key: X-Frame-Options',
        '        value: DENY',
        '      - key: Content-Security-Policy',
        `        value: "frame-ancestors 'none'"`,
        '      - key: Referrer-Policy',
        '        value: strict-origin-when-cross-origin',
        ...(searchIndexing ? [] : ['      - key: X-Robots-Tag', '        value: noindex']),
        "  - pattern: '_astro/**'",
        '    headers:',
        '      - key: Cache-Control',
        '        value: public, max-age=31536000, immutable',
        '',
      ].join('\n');
    for (const envName of SITE_ENV_NAMES) {
      const env = readSiteEnv(envName);
      expect(tokenValues(env, shared).AMPLIFY_HEADERS).toBe(headers(env.searchIndexing));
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
