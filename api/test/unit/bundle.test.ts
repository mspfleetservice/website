/**
 * The bundles `api/build.mjs` writes (section 8.1 of the specification):
 * exactly the layout `infra/app.yaml` expects, `<out>/<name>/index.mjs` for
 * the three functions with the handler `index.handler`, the `handler`
 * export of `index.mjs` (https://docs.aws.amazon.com/lambda/latest/dg/nodejs-handler.html),
 * and in each bundle only what its function needs.
 *
 * The build runs once, into a temporary folder, with the same Node.js as the
 * tests. Each bundle is then started in its own Node.js process, as Lambda
 * starts it, with an invented configuration and no AWS credentials, and
 * answers requests that need no AWS call.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const apiRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const FUNCTIONS = ['auth', 'customer', 'admin'] as const;
type FunctionName = (typeof FUNCTIONS)[number];

let out = '';
const bundles = {} as Record<FunctionName, string>;

beforeAll(() => {
  out = mkdtempSync(join(tmpdir(), 'site-app-bundle-'));
  const build = spawnSync(process.execPath, ['build.mjs', out], { cwd: apiRoot, encoding: 'utf8', timeout: 180_000 });
  if (build.status !== 0) throw new Error(`build.mjs failed with ${String(build.status)}: ${build.stderr}`);
  for (const name of FUNCTIONS) bundles[name] = readFileSync(join(out, name, 'index.mjs'), 'utf8');
}, 200_000);

afterAll(() => {
  if (out !== '') rmSync(out, { recursive: true, force: true });
});

/** The modules a bundle holds, by the path comments esbuild writes before each one. */
function modulesOf(text: string): Set<string> {
  const modules = new Set<string>();
  for (const [, path] of text.matchAll(/^\/\/ (\S+)$/gm)) {
    const pkg = /node_modules\/\.pnpm\/[^/]+\/node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(path!);
    modules.add(pkg === null ? path! : `package:${pkg[1]}`);
  }
  return modules;
}

/** The package names a bundle includes. */
const packagesOf = (text: string): string[] =>
  [...modulesOf(text)].filter((module) => module.startsWith('package:')).map((module) => module.slice('package:'.length));

/** The source modules of this project a bundle includes. */
const sourcesOf = (text: string): string[] => [...modulesOf(text)].filter((module) => module.startsWith('src/'));

describe('the layout', () => {
  it('writes exactly one folder per function, each holding only index.mjs', () => {
    expect(readdirSync(out).sort()).toEqual(['admin', 'auth', 'customer']);
    for (const name of FUNCTIONS) expect(readdirSync(join(out, name))).toEqual(['index.mjs']);
  });

  it('a second build into the same folder leaves the same layout', () => {
    const again = spawnSync(process.execPath, ['build.mjs', out], { cwd: apiRoot, encoding: 'utf8', timeout: 180_000 });
    expect(again.status).toBe(0);
    for (const name of FUNCTIONS) expect(readdirSync(join(out, name))).toEqual(['index.mjs']);
  }, 200_000);
});

describe.each(FUNCTIONS)('the %s bundle', (name) => {
  it('is one ES module whose only export is handler', () => {
    const text = bundles[name];
    expect(text).toMatch(/^export \{\n {2}handler\n\};\n?$/m);
    expect(text.match(/^export\b/gm)).toHaveLength(1);
    expect(text).toContain(`// src/entry/${name}.ts\n`);
  });

  it('imports nothing but Node.js built-in modules, and needs no require', () => {
    const text = bundles[name];
    const specifiers = [
      ...[...text.matchAll(/^import\s[^;]*?from\s*"([^"]+)";$/gm)].map((match) => match[1]),
      ...[...text.matchAll(/^import\s*"([^"]+)";$/gm)].map((match) => match[1]),
      ...[...text.matchAll(/\bimport\(\s*"([^"]+)"\s*\)/g)].map((match) => match[1]),
    ];
    expect(specifiers.length).toBeGreaterThan(0);
    for (const specifier of specifiers) expect(specifier).toMatch(/^node:/);
    expect(text).not.toContain('Dynamic require of');
    expect(text).not.toMatch(/\bcreateRequire\b/);
  });

  it('holds no test code and no source map', () => {
    const text = bundles[name];
    for (const marker of ['MemoryStore', 'store-memory', 'fake-provider', 'createFakeProvider', '// test/', 'sourceMappingURL']) {
      expect(text).not.toContain(marker);
    }
    // The SDK's own package.json files are inlined for their versions, and their scripts name vitest, so the
    // test tooling is checked by the modules the bundle holds, not by its text.
    const packages = packagesOf(text);
    expect(packages.filter((pkg) => pkg === 'vitest' || pkg.startsWith('@vitest/') || pkg === 'esbuild')).toEqual([]);
    expect(packages.length).toBeGreaterThan(5);
    expect(sourcesOf(text).every((source) => !source.startsWith('src/contract'))).toBe(true);
  });

  it('holds the table store, the router and the shared rules', () => {
    const sources = sourcesOf(bundles[name]);
    for (const source of ['src/handlers/router.ts', 'src/lib/http.ts', 'src/lib/session.ts', 'src/lib/authorize.ts', 'src/lib/store-dynamodb.ts', 'src/routes.ts']) {
      expect(sources).toContain(source);
    }
    expect(packagesOf(bundles[name])).toEqual(expect.arrayContaining(['@aws-sdk/client-dynamodb', '@aws-sdk/lib-dynamodb']));
  });
});

describe('what each function holds and must not hold', () => {
  it('auth: the sign-in through openid-client and Cognito, and nothing of S3, the files, the users or the PDF check', () => {
    const packages = packagesOf(bundles.auth);
    const sources = sourcesOf(bundles.auth);
    expect(packages).toEqual(expect.arrayContaining(['openid-client', 'oauth4webapi', '@aws-sdk/client-cognito-identity-provider']));
    expect(sources).toEqual(expect.arrayContaining(['src/handlers/auth.ts', 'src/lib/oidc.ts']));
    for (const pkg of ['@aws-sdk/client-s3', '@aws-sdk/s3-request-presigner']) expect(packages).not.toContain(pkg);
    for (const source of ['src/handlers/customer.ts', 'src/handlers/admin.ts', 'src/lib/files.ts', 'src/lib/users.ts', 'src/lib/pdf.ts']) {
      expect(sources).not.toContain(source);
    }
  });

  it('customer: S3 and its presigner, and nothing of Cognito, openid-client, the users or the PDF check', () => {
    const packages = packagesOf(bundles.customer);
    const sources = sourcesOf(bundles.customer);
    expect(packages).toEqual(expect.arrayContaining(['@aws-sdk/client-s3', '@aws-sdk/s3-request-presigner']));
    expect(sources).toEqual(expect.arrayContaining(['src/handlers/customer.ts', 'src/lib/files.ts']));
    for (const pkg of ['@aws-sdk/client-cognito-identity-provider', 'openid-client', 'oauth4webapi']) expect(packages).not.toContain(pkg);
    for (const source of ['src/handlers/auth.ts', 'src/handlers/admin.ts', 'src/lib/oidc.ts', 'src/lib/users.ts', 'src/lib/pdf.ts']) {
      expect(sources).not.toContain(source);
    }
  });

  it('admin: S3, its presigner, Cognito, the users and the PDF check, and nothing of openid-client', () => {
    const packages = packagesOf(bundles.admin);
    const sources = sourcesOf(bundles.admin);
    expect(packages).toEqual(
      expect.arrayContaining(['@aws-sdk/client-s3', '@aws-sdk/s3-request-presigner', '@aws-sdk/client-cognito-identity-provider']),
    );
    expect(sources).toEqual(expect.arrayContaining(['src/handlers/admin.ts', 'src/lib/files.ts', 'src/lib/users.ts', 'src/lib/pdf.ts']));
    for (const pkg of ['openid-client', 'oauth4webapi']) expect(packages).not.toContain(pkg);
    for (const source of ['src/handlers/auth.ts', 'src/handlers/customer.ts', 'src/lib/oidc.ts']) expect(sources).not.toContain(source);
  });
});

/** The configuration the functions read, invented: no request in this file reaches AWS. */
const configuration = {
  TABLE_NAME: 'site-data',
  RECEIPTS_BUCKET: 'site-receipts-000000000000',
  PORTAL_ORIGIN: 'https://portal.example.com',
  ADMIN_ORIGIN: 'https://admin.example.com',
  API_ORIGIN: 'https://api.example.com',
  CUSTOMER_POOL_ID: 'us-east-1_SampleCust',
  CUSTOMER_CLIENT_ID: '1example23456789customer',
  CUSTOMER_LOGIN_DOMAIN: 'sample-customers.auth.us-east-1.amazoncognito.com',
  ADMIN_POOL_ID: 'us-east-1_SampleStaff',
  ADMIN_CLIENT_ID: '1example23456789staff',
  ADMIN_LOGIN_DOMAIN: 'sample-staff.auth.us-east-1.amazoncognito.com',
  AWS_REGION: 'us-east-1',
};

/**
 * Where a request comes from: a page of the portal or of the admin app, with that app's CSRF headers, the marketing
 * site with the same headers, or nowhere, with none of them.
 */
type Sender = 'portal' | 'admin' | 'site' | null;

/** The requests each bundle answers in its own process: [routeKey, path, sender]. */
const requests: Record<FunctionName, [string, string, Sender][]> = {
  auth: [
    ['POST /api/auth/logout', '/api/auth/logout', 'portal'],
    ['GET /api/me', '/api/me', 'portal'],
    ['GET /api/receipts', '/api/receipts', 'portal'],
    ['POST /api/auth/logout', '/api/auth/logout', null],
    ['POST /api/auth/logout', '/api/auth/logout', 'site'],
    ['POST /api/auth/logout', '/api/auth/logout', 'admin'],
  ],
  customer: [
    ['GET /api/receipts', '/api/receipts', 'portal'],
    ['GET /api/receipts/{receiptId}/file', '/api/receipts/x/file', null],
    ['GET /api/me', '/api/me', 'portal'],
    ['GET /api/receipts', '/api/receipts', null],
    ['GET /api/receipts', '/api/receipts', 'admin'],
  ],
  admin: [
    ['GET /api/admin/customers', '/api/admin/customers', 'admin'],
    ['GET /api/admin/customers/{customerId}/receipts/{receiptId}/file', '/api/admin/customers/x/receipts/y/file', null],
    ['GET /api/receipts', '/api/receipts', 'portal'],
    ['POST /api/admin/customers', '/api/admin/customers', null],
    ['GET /api/admin/customers', '/api/admin/customers', 'portal'],
  ],
};

/** A child script: imports the bundle, sends each request through `handler`, and prints the answers on stderr. */
const script = `
const { handler } = await import(process.argv[1]);
const requests = JSON.parse(process.argv[2]);
const answers = [];
const origins = { portal: process.env.PORTAL_ORIGIN, admin: process.env.ADMIN_ORIGIN, site: 'https://example.com' };
for (const [routeKey, path, sender] of requests) {
  const [method] = routeKey.split(' ');
  const headers = sender === null ? {} : { 'x-portal-request': '1', origin: origins[sender], 'sec-fetch-site': 'same-site' };
  const response = await handler({
    routeKey, rawPath: path, rawQueryString: '', headers,
    requestContext: { requestId: 'bundle-test', http: { method, path, sourceIp: '203.0.113.24' } },
    isBase64Encoded: false,
  });
  answers.push({ status: response.statusCode, location: response.headers.Location ?? null, body: response.body ?? null, hsts: response.headers['Strict-Transport-Security'] ?? null });
}
process.stderr.write('ANSWERS ' + JSON.stringify(answers) + '\\n');
`;

type Answer = { status: number; location: string | null; body: string | null; hsts: string | null };

/**
 * What only the entry file's `wrapHandler` adds around a router (section 4.1): the CSRF checks aside, the security
 * headers on every answer, and one `request` JSON line per answer on standard output, the function's log, with its status.
 */
function expectWrapped(child: { stdout: string }, answers: Answer[]): void {
  expect(answers.every((answer) => answer.hsts === 'max-age=31536000; includeSubDomains')).toBe(true);
  const lines = child.stdout.trim().split('\n').map((each) => JSON.parse(each) as Record<string, unknown>);
  expect(lines.map((each) => [each.event, each.status])).toEqual(answers.map((answer) => ['request', answer.status]));
}

/** The error code of a JSON error answer. */
const errorCodeOf = (answer: Answer): unknown => (JSON.parse(answer.body!) as { error: { code: string } }).error.code;

/** Runs a bundle in a new Node.js process with only the configuration, no AWS profile and credential files that do not exist. */
function runBundle(name: FunctionName, env: Record<string, string> = configuration) {
  const child = spawnSync(
    process.execPath,
    ['--input-type=module', '--eval', script, pathToFileURL(join(out, name, 'index.mjs')).href, JSON.stringify(requests[name])],
    {
      encoding: 'utf8',
      timeout: 60_000,
      env: {
        PATH: process.env.PATH ?? '',
        HOME: out,
        AWS_CONFIG_FILE: join(out, 'no-aws-config'),
        AWS_SHARED_CREDENTIALS_FILE: join(out, 'no-aws-credentials'),
        AWS_EC2_METADATA_DISABLED: 'true',
        ...env,
      },
    },
  );
  const line = child.stderr.split('\n').find((each) => each.startsWith('ANSWERS '));
  const answers = line === undefined ? undefined : (JSON.parse(line.slice('ANSWERS '.length)) as Answer[]);
  return { child, answers };
}

describe('each bundle, started as Lambda starts it', () => {
  it('auth: sign-out without a session answers the signed-out page of the app that asked; another function’s route is 404; a fetch without the CSRF headers or from the marketing site is 400', () => {
    const { child, answers } = runBundle('auth');
    expect(child.status, child.stderr).toBe(0);
    expect(answers?.map((answer) => answer.status)).toEqual([200, 401, 404, 400, 400, 200]);
    expect(JSON.parse(answers![0]!.body!)).toEqual({ location: 'https://portal.example.com/signed-out/' });
    expect(JSON.parse(answers![5]!.body!)).toEqual({ location: 'https://admin.example.com/signed-out/' });
    expect(errorCodeOf(answers![3]!)).toBe('bad_request');
    expect(errorCodeOf(answers![4]!)).toBe('bad_request');
    expectWrapped(child, answers!);
  });

  it('customer: the receipts without a session are 401, the file link goes to the portal, /api/me is 404, and a fetch without the CSRF headers or from the admin app is 400', () => {
    const { child, answers } = runBundle('customer');
    expect(child.status, child.stderr).toBe(0);
    expect(answers?.map((answer) => [answer.status, answer.location])).toEqual([
      [401, null],
      [303, 'https://portal.example.com/'],
      [404, null],
      [400, null],
      [400, null],
    ]);
    expect(errorCodeOf(answers![3]!)).toBe('bad_request');
    expect(errorCodeOf(answers![4]!)).toBe('bad_request');
    expectWrapped(child, answers!);
  });

  it('admin: the customer list without a session is 401, the file link goes to the admin app, a customer route is 404, and a write without the CSRF headers or a read from the portal is 400', () => {
    const { child, answers } = runBundle('admin');
    expect(child.status, child.stderr).toBe(0);
    expect(answers?.map((answer) => [answer.status, answer.location])).toEqual([
      [401, null],
      [303, 'https://admin.example.com/'],
      [404, null],
      [400, null],
      [400, null],
    ]);
    expect(errorCodeOf(answers![3]!)).toBe('bad_request');
    expect(errorCodeOf(answers![4]!)).toBe('bad_request');
    expectWrapped(child, answers!);
  });

  it('a bundle started without its configuration fails at once, naming the missing variable', () => {
    const { PORTAL_ORIGIN: _portalOrigin, ...missing } = configuration;
    const { child, answers } = runBundle('customer', missing);
    expect(child.status).not.toBe(0);
    expect(answers).toBeUndefined();
    expect(child.stderr).toContain('PORTAL_ORIGIN');
  });
});
