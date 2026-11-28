/**
 * Responses, headers, cookies, the CSRF checks and the top-level catch
 * (section 4.1, tests in section 9.1). The site origins come from the
 * environment files, so the cross-environment cases follow them.
 */
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { routeKey, routes, type Route } from '../../src/routes.ts';
import { manualClock } from '../../src/lib/clock.ts';
import { createLogger, serverErrorMetric, type Logger } from '../../src/lib/log.ts';
import {
  HTML_CONTENT_TYPE,
  JSON_CONTENT_TYPE,
  LOGIN_COOKIE,
  SECURITY_HEADERS,
  SERVER_ERROR_MESSAGE,
  SESSION_COOKIE,
  UpstreamError,
  apiError,
  callUpstream,
  clearLoginCookie,
  clearSessionCookie,
  conflict,
  errorPage,
  errorResponse,
  header,
  homeOf,
  invalidRequest,
  isAllowedRedirect,
  json,
  loginCookie,
  mediaType,
  noContent,
  passesRequestChecks,
  readCookie,
  redirect,
  redirectBases,
  sessionCookie,
  sitePage,
  statusOf,
  wrapHandler,
  type HttpEvent,
  type HttpResponse,
  type RedirectTargets,
} from '../../src/lib/http.ts';

interface EnvFile {
  siteDomain: string;
  accountId: string;
  customerLoginPrefix: string;
  adminLoginPrefix: string;
}

const envFile = <T>(file: string): T => JSON.parse(readFileSync(new URL(`../../../infra/env/${file}`, import.meta.url), 'utf8')) as T;
const region = envFile<{ region: string }>('shared.json').region;

/** Where a redirect of the environment may go, as the template sets it: the site, both managed-login hosts and the bucket. */
function targetsOf(file: string): RedirectTargets {
  const env = envFile<EnvFile>(file);
  return {
    siteOrigin: `https://${env.siteDomain}`,
    region,
    receiptsBucket: `site-receipts-${env.accountId}`,
    customer: { loginDomain: `${env.customerLoginPrefix}.auth.${region}.amazoncognito.com` },
    admin: { loginDomain: `${env.adminLoginPrefix}.auth.${region}.amazoncognito.com` },
  };
}

const devTargets = targetsOf('msp-dev.json');
const prodTargets = targetsOf('msp-prod.json');
const devOrigin = devTargets.siteOrigin;
const prodOrigin = prodTargets.siteOrigin;
const seededEmail = 'maria.lopez@example.com';

const fetchRoutes = routes.filter((route) => route.kind === 'fetch');
const navigationRoutes = routes.filter((route) => route.kind === 'navigation');
const byKey = (key: string): Route => routes.find((route) => routeKey(route) === key) as Route;

function request(key: string, headers: Record<string, string> = {}, extra: Partial<HttpEvent> = {}): HttpEvent {
  const [method, path] = key.split(' ');
  return {
    routeKey: key,
    rawPath: path,
    rawQueryString: '',
    headers,
    requestContext: { requestId: 'JKJaXmPLvHcESHA=', http: { method, path, sourceIp: '203.0.113.7' } },
    isBase64Encoded: false,
    ...extra,
  };
}

/** The headers a page of the site sends with its fetch calls. */
const goodHeaders = (origin: string): Record<string, string> => ({
  'x-portal-request': '1',
  origin,
  'sec-fetch-site': 'same-site',
});

function collector(start = 1_800_000_000_000) {
  const lines: string[] = [];
  const clock = manualClock(start);
  const logger = createLogger((line) => lines.push(line), clock);
  const parsed = (): Record<string, unknown>[] => lines.map((line) => JSON.parse(line) as Record<string, unknown>);
  return { lines, clock, logger, parsed };
}

function expectSecurityHeaders(response: HttpResponse): void {
  expect(response.headers).toMatchObject({
    'Cache-Control': 'no-store',
    'Strict-Transport-Security': 'max-age=31536000',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Content-Security-Policy': "frame-ancestors 'none'",
    'Referrer-Policy': 'strict-origin-when-cross-origin',
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('request headers', () => {
  it('reads a header by its lowercase name, as payload 2.0 sends it', () => {
    const event = request('GET /api/me', { 'x-portal-request': '1' });
    expect(header(event, 'X-Portal-Request')).toBe('1');
    expect(header(event, 'origin')).toBeUndefined();
    expect(header(request('GET /api/me', {}, { headers: undefined }), 'origin')).toBeUndefined();
  });

  it('gives the media type without parameters, in lowercase', () => {
    expect(mediaType(request('POST /api/admin/customers', { 'content-type': 'Application/JSON; charset=UTF-8' }))).toBe('application/json');
    expect(mediaType(request('POST /api/admin/customers'))).toBeUndefined();
  });
});

describe('cookies', () => {
  it('writes the session cookie exactly, with no Domain', () => {
    expect(sessionCookie('c2Vzc2lvbi1pZA_-')).toBe(
      '__Host-Http-session=c2Vzc2lvbi1pZA_-; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800',
    );
    expect(sessionCookie('abc')).not.toMatch(/domain/i);
    expect(SESSION_COOKIE).toBe('__Host-Http-session');
  });

  it('writes the login cookie exactly, Lax and for 10 minutes', () => {
    expect(loginCookie('c3RhdGU')).toBe('__Host-Http-login=c3RhdGU; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=600');
    expect(loginCookie('abc')).not.toMatch(/domain/i);
    expect(LOGIN_COOKIE).toBe('__Host-Http-login');
  });

  it('clears each cookie with Max-Age=0 and the same attributes', () => {
    expect(clearSessionCookie()).toBe('__Host-Http-session=; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
    expect(clearLoginCookie()).toBe('__Host-Http-login=; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
  });

  it.each(['', 'a;b', 'a=b', 'a b', 'a,b', 'abc\r\nSet-Cookie: x=y', 'a+b/c=='])('refuses the cookie value %j', (value) => {
    expect(() => sessionCookie(value)).toThrow(TypeError);
    expect(() => loginCookie(value)).toThrow(TypeError);
  });

  it('reads a cookie from the cookies list', () => {
    const event = request('GET /api/me', {}, { cookies: ['theme=dark', `${SESSION_COOKIE}=abc123`, `${LOGIN_COOKIE}=state1`] });
    expect(readCookie(event, SESSION_COOKIE)).toBe('abc123');
    expect(readCookie(event, LOGIN_COOKIE)).toBe('state1');
  });

  it('reads a cookie from an entry that holds several, and trims spaces', () => {
    const event = request('GET /api/me', {}, { cookies: [`theme=dark; ${SESSION_COOKIE} = abc123 ;x=1`] });
    expect(readCookie(event, SESSION_COOKIE)).toBe('abc123');
  });

  it('takes the first of two cookies with one name', () => {
    const event = request('GET /api/me', {}, { cookies: [`${SESSION_COOKIE}=first`, `${SESSION_COOKIE}=second`] });
    expect(readCookie(event, SESSION_COOKIE)).toBe('first');
  });

  it('finds nothing for a missing, empty or look-alike cookie', () => {
    expect(readCookie(request('GET /api/me'), SESSION_COOKIE)).toBeUndefined();
    expect(readCookie(request('GET /api/me', {}, { cookies: [`${SESSION_COOKIE}=`] }), SESSION_COOKIE)).toBeUndefined();
    expect(readCookie(request('GET /api/me', {}, { cookies: [`${SESSION_COOKIE}2=abc`, 'novalue'] }), SESSION_COOKIE)).toBeUndefined();
    expect(readCookie(request('GET /api/me', {}, { cookies: [`x${SESSION_COOKIE}=abc`] }), SESSION_COOKIE)).toBeUndefined();
  });
});

describe('the CSRF checks of the fetch routes', () => {
  const failures: [string, string, Record<string, string>][] = [
    ['a missing X-Portal-Request', prodOrigin, { origin: prodOrigin, 'sec-fetch-site': 'same-site' }],
    ['an X-Portal-Request other than 1', prodOrigin, { ...goodHeaders(prodOrigin), 'x-portal-request': 'true' }],
    ['a repeated X-Portal-Request', prodOrigin, { ...goodHeaders(prodOrigin), 'x-portal-request': '1,1' }],
    ['a missing Origin', prodOrigin, { 'x-portal-request': '1', 'sec-fetch-site': 'same-site' }],
    ['the dev Origin against the prod configuration', prodOrigin, goodHeaders(devOrigin)],
    ['the prod Origin against the dev configuration', devOrigin, goodHeaders(prodOrigin)],
    ['an Amplify default domain Origin', prodOrigin, goodHeaders('https://main.d1.amplifyapp.com')],
    ['the Origin with a trailing slash', prodOrigin, goodHeaders(`${prodOrigin}/`)],
    ['the Origin over http', prodOrigin, goodHeaders(prodOrigin.replace('https:', 'http:'))],
    ['the null Origin', prodOrigin, goodHeaders('null')],
    ['Sec-Fetch-Site cross-site', prodOrigin, { ...goodHeaders(prodOrigin), 'sec-fetch-site': 'cross-site' }],
    ['Sec-Fetch-Site same-origin', prodOrigin, { ...goodHeaders(prodOrigin), 'sec-fetch-site': 'same-origin' }],
    ['Sec-Fetch-Site none', prodOrigin, { ...goodHeaders(prodOrigin), 'sec-fetch-site': 'none' }],
  ];

  for (const [what, configured, headers] of failures) {
    it(`gives 400 bad_request on every fetch route for ${what}`, async () => {
      for (const route of fetchRoutes) {
        const key = routeKey(route);
        expect(passesRequestChecks(request(key, headers), route, configured), key).toBe(false);
        const handler = vi.fn(async () => json(200, {}));
        const { logger, clock } = collector();
        const response = await wrapHandler(handler, { siteOrigin: configured, logger, clock })(request(key, headers));
        expect(response.statusCode).toBe(400);
        expect(JSON.parse(response.body as string)).toEqual({ error: { code: 'bad_request', message: 'The request could not be read.' } });
        expectSecurityHeaders(response);
        expect(handler).not.toHaveBeenCalled();
      }
    });
  }

  it.each([
    ['prod', prodOrigin],
    ['dev', devOrigin],
  ])('passes the right %s Origin with Sec-Fetch-Site same-site, or with none', (_env, origin) => {
    for (const route of fetchRoutes) {
      expect(passesRequestChecks(request(routeKey(route), goodHeaders(origin)), route, origin)).toBe(true);
      expect(passesRequestChecks(request(routeKey(route), { 'x-portal-request': '1', origin }), route, origin)).toBe(true);
    }
  });

  it('lets navigation routes skip the checks', async () => {
    for (const route of navigationRoutes) {
      const event = request(routeKey(route), { origin: 'https://main.d1.amplifyapp.com', 'sec-fetch-site': 'cross-site' });
      expect(passesRequestChecks(event, route, prodOrigin)).toBe(true);
      expect(passesRequestChecks(request(routeKey(route)), route, prodOrigin)).toBe(true);
      const { logger, clock } = collector();
      const response = await wrapHandler(async () => noContent(), { siteOrigin: prodOrigin, logger, clock })(event);
      expect(response.statusCode).toBe(204);
    }
  });

  it('checks a request for no known route like a fetch route', () => {
    expect(passesRequestChecks(request('$default'), undefined, prodOrigin)).toBe(false);
    expect(passesRequestChecks(request('$default', goodHeaders(prodOrigin)), undefined, prodOrigin)).toBe(true);
  });
});

describe('responses', () => {
  it('sends JSON with its content type and the security headers', () => {
    const response = json(200, { role: 'admin', email: seededEmail }, [sessionCookie('abc')]);
    expect(response).toEqual({
      statusCode: 200,
      headers: { 'Content-Type': JSON_CONTENT_TYPE, ...SECURITY_HEADERS },
      body: JSON.stringify({ role: 'admin', email: seededEmail }),
      cookies: [sessionCookie('abc')],
    });
    expect(JSON_CONTENT_TYPE).toBe('application/json; charset=utf-8');
  });

  it('sends no cookies field when there are none', () => {
    expect(Object.keys(json(200, {}))).toEqual(['statusCode', 'headers', 'body']);
    expect(Object.keys(json(200, {}, []))).toEqual(['statusCode', 'headers', 'body']);
  });

  it('sends 204 with no body', () => {
    expect(noContent()).toEqual({ statusCode: 204, headers: { ...SECURITY_HEADERS } });
    expect(noContent([clearSessionCookie()]).cookies).toEqual([clearSessionCookie()]);
  });

  it('does not let a body header replace a security header', () => {
    expect(json(200, {}).headers['Cache-Control']).toBe('no-store');
  });

  it('cannot change the security headers', () => {
    expect(Object.isFrozen(SECURITY_HEADERS)).toBe(true);
  });
});

describe('redirects', () => {
  const bucketUrl = (targets: RedirectTargets): string =>
    `https://${targets.receiptsBucket}.s3.${targets.region}.amazonaws.com/receipts/a.pdf?X-Amz-Expires=300`;

  it.each([
    ['a page of the prod site', prodTargets, sitePage(prodOrigin, '/portal/')],
    ['a page of the dev site with a query', devTargets, sitePage(devOrigin, '/signed-out/', { error: 'signin' })],
    ['the customer Cognito logout', prodTargets, `https://${prodTargets.customer.loginDomain}/logout?client_id=abc&logout_uri=https%3A%2F%2Fexample.com%2F`],
    ['the admin Cognito authorize endpoint', devTargets, `https://${devTargets.admin.loginDomain}/oauth2/authorize?response_type=code`],
    ['a presigned S3 URL', prodTargets, bucketUrl(prodTargets)],
  ])('sends an absolute Location to %s', (_what, targets, location) => {
    expect(isAllowedRedirect(location, targets)).toBe(true);
    for (const status of [302, 303] as const) {
      const response = redirect(status, location, targets, [clearLoginCookie()]);
      expect(response).toEqual({ statusCode: status, headers: { Location: location, ...SECURITY_HEADERS }, cookies: [clearLoginCookie()] });
    }
  });

  it('allows exactly the site, the two login hosts and the bucket, each ending with the slash after the host', () => {
    expect(redirectBases(prodTargets)).toEqual([
      `${prodOrigin}/`,
      `https://${prodTargets.customer.loginDomain}/`,
      `https://${prodTargets.admin.loginDomain}/`,
      `https://${prodTargets.receiptsBucket}.s3.${region}.amazonaws.com/`,
    ]);
  });

  it.each([
    ['a relative path', '/portal/'],
    ['a scheme-relative URL', '//example.com/portal/'],
    ['plain http', 'http://example.com/portal/'],
    ['a script URL', 'javascript:alert(1)'],
    ['a URL with a space', 'https://example.com/a b'],
    ['a URL with a line break', 'https://example.com/\r\nSet-Cookie: x=y'],
    ['a scheme with no host', 'https://'],
    ['a URL that does not parse', 'https://exa[mple.com/'],
    ['a foreign host', 'https://evil.example.net/portal/'],
    ['a look-alike of the site host', `${prodOrigin}.evil.example/portal/`],
    ['a look-alike of a login host', `https://${prodTargets.customer.loginDomain}.evil.example/logout`],
    ['the site host as user info', `https://${prodTargets.siteOrigin.slice('https://'.length)}@evil.example/portal/`],
    ['a site page with a user-info part', `https://user@${prodTargets.siteOrigin.slice('https://'.length)}/portal/`],
    ['the site origin with no path', prodOrigin],
    ['the site over http', `${prodOrigin.replace('https:', 'http:')}/portal/`],
    ['the site with a port', `${prodOrigin}:8443/portal/`],
    ['the other environment', sitePage(devOrigin, '/portal/')],
    ['the bucket over the global endpoint', `https://${prodTargets.receiptsBucket}.s3.amazonaws.com/receipts/a.pdf`],
    ['the bucket in the path style', `https://s3.${region}.amazonaws.com/${prodTargets.receiptsBucket}/receipts/a.pdf`],
    ['another bucket', `https://site-receipts-999999999999.s3.${region}.amazonaws.com/receipts/a.pdf`],
  ])('refuses %s', (_what, location) => {
    expect(isAllowedRedirect(location, prodTargets)).toBe(false);
    expect(() => redirect(303, location, prodTargets)).toThrow(TypeError);
  });

  it('builds the absolute URL of a site page, with an encoded query', () => {
    expect(sitePage(prodOrigin, '/portal/')).toBe(`${prodOrigin}/portal/`);
    expect(sitePage(prodOrigin, '/portal/', {})).toBe(`${prodOrigin}/portal/`);
    expect(sitePage(devOrigin, '/admin/customer/', { id: 'a b&c', error: 'file' })).toBe(`${devOrigin}/admin/customer/?id=a+b%26c&error=file`);
    for (const url of [sitePage(prodOrigin, '/admin/'), sitePage(devOrigin, '/signed-out/no-access/')]) {
      expect(url.startsWith(`${prodOrigin}/`) || url.startsWith(`${devOrigin}/`)).toBe(true);
    }
  });

  it.each(['portal/', '//example.com/', ''])('refuses the site path %j', (path) => {
    expect(() => sitePage(prodOrigin, path)).toThrow(TypeError);
  });
});

describe('errors', () => {
  const statuses: [Parameters<typeof apiError>[0], number][] = [
    ['bad_request', 400],
    ['not_pdf', 400],
    ['too_large', 400],
    ['signed_out', 401],
    ['not_found', 404],
    ['server_error', 500],
    ['partial_create', 500],
    ['upstream_error', 502],
  ];

  it.each(statuses)('sends %s with status %i, the security headers and no fields', (code, status) => {
    const response = errorResponse(apiError(code));
    expect(response.statusCode).toBe(status);
    expect(statusOf(code)).toBe(status);
    expect(response.headers['Content-Type']).toBe(JSON_CONTENT_TYPE);
    expectSecurityHeaders(response);
    const body = JSON.parse(response.body as string) as { error: Record<string, unknown> };
    expect(Object.keys(body.error)).toEqual(['code', 'message']);
    expect(body.error.code).toBe(code);
    expect(body.error.message).toMatch(/^[A-Z].*\.$/);
  });

  it('uses the messages the pages show for not_pdf and too_large', () => {
    expect(apiError('not_pdf').message).toBe('This file is not a PDF. Choose a PDF file.');
    expect(apiError('too_large').message).toBe('The file must be 4 MB or smaller.');
    expect(apiError('server_error').message).toBe(SERVER_ERROR_MESSAGE);
  });

  it('sends invalid_request with 400 and its fields', () => {
    const fields = { email: 'Enter a valid email address, like name@example.com.' };
    const error = invalidRequest(fields);
    const response = errorResponse(error);
    expect(response.statusCode).toBe(400);
    expect(JSON.parse(response.body as string)).toEqual({ error: { code: 'invalid_request', message: 'Check the entries and try again.', fields } });
    expect(error.fields).not.toBe(fields);
  });

  it.each([
    ['email_in_use', 'A login with this email already exists.'],
    ['already_signed_in', 'This customer has already set a password. They can use Forgot password on the sign-in page.'],
    ['login_off', "This customer's login is turned off. Turn it back on first."],
    ['already_saved', 'This receipt was already saved. Reload the page.'],
  ] as const)('sends the conflict %s with 409, its reason and message', (reason, message) => {
    const response = errorResponse(conflict(reason), [clearSessionCookie()]);
    expect(response.statusCode).toBe(409);
    expect(JSON.parse(response.body as string)).toEqual({ error: { code: 'conflict', reason, message } });
    expect(response.cookies).toEqual([clearSessionCookie()]);
    expectSecurityHeaders(response);
  });

  it('writes the HTML error page with escaped text and the security headers', () => {
    const page = errorPage(502, { href: `${prodOrigin}/portal/?a=1&b="2"`, text: 'Go <back>' });
    expect(page.statusCode).toBe(502);
    expect(page.headers['Content-Type']).toBe(HTML_CONTENT_TYPE);
    expectSecurityHeaders(page);
    expect(page.body).toContain('<p>Something went wrong on our side. Try again in a few minutes.</p>');
    expect(page.body).toContain(`<a href="${prodOrigin}/portal/?a=1&#38;b=&#34;2&#34;">Go &#60;back&#62;</a>`);
    expect(page.body).toContain('<html lang="en-US">');
  });

  it('links the error page of admin routes to the admin page, and the others to the portal', () => {
    for (const route of navigationRoutes) {
      const admin = route.path.includes('/admin/');
      expect(homeOf(route, prodOrigin)).toEqual(
        admin ? { href: `${prodOrigin}/admin/`, text: 'Go to the staff page' } : { href: `${prodOrigin}/portal/`, text: 'Go to your receipts' },
      );
    }
    expect(homeOf(byKey('GET /api/auth/admin/login'), devOrigin).href).toBe(`${devOrigin}/admin/`);
    expect(homeOf(byKey('GET /api/auth/customer/callback'), devOrigin).href).toBe(`${devOrigin}/portal/`);
  });
});

describe('callUpstream', () => {
  it('passes a result through', async () => {
    await expect(callUpstream(async () => 'ok')).resolves.toBe('ok');
  });

  it('turns a failure into an UpstreamError that keeps only the name', async () => {
    const failure = Object.assign(new Error(`User ${seededEmail} exists`), { name: 'UsernameExistsException' });
    const thrown = await callUpstream(async () => {
      throw failure;
    }).catch((error: unknown) => error);
    expect(thrown).toBeInstanceOf(UpstreamError);
    expect((thrown as UpstreamError).causeName).toBe('UsernameExistsException');
    expect((thrown as UpstreamError).name).toBe('UpstreamError');
    expect((thrown as UpstreamError).message).not.toContain(seededEmail);
    expect((thrown as UpstreamError).cause).toBeUndefined();
  });

  it('names a thrown value that is not an Error', async () => {
    const thrown = await callUpstream(async () => {
      throw seededEmail;
    }).catch((error: unknown) => error);
    expect((thrown as UpstreamError).causeName).toBe('Error');
  });

  it.each(['not a name!', `User ${seededEmail} exists`, ''])('keeps the cause name %j, which is not an identifier, as Error', (name) => {
    expect(new UpstreamError(name).causeName).toBe('Error');
  });
});

describe('wrapHandler', () => {
  const me = 'GET /api/me';
  const file = 'GET /api/receipts/{receiptId}/file';
  const throwing = (error: unknown) => async (): Promise<HttpResponse> => {
    throw error;
  };

  it('passes the handler response through with the security headers, and logs one request line', async () => {
    const { clock, logger, parsed } = collector();
    const handler = vi.fn(async () => {
      clock.advance(42);
      return json(200, { role: 'admin', email: seededEmail });
    });
    const event = request(me, goodHeaders(prodOrigin));
    const response = await wrapHandler(handler, { siteOrigin: prodOrigin, logger, clock })(event);
    expect(handler).toHaveBeenCalledWith(event);
    expect(response.statusCode).toBe(200);
    expectSecurityHeaders(response);
    expect(parsed()).toEqual([
      { level: 'info', event: 'request', requestId: 'JKJaXmPLvHcESHA=', route: me, status: 200, latencyMs: 42, viewerIp: '203.0.113.7' },
    ]);
  });

  it('puts the security headers back when a handler leaves them out or changes them', async () => {
    const { clock, logger } = collector();
    const handler = async (): Promise<HttpResponse> => ({ statusCode: 200, headers: { 'Cache-Control': 'max-age=60', 'X-Extra': 'kept' }, body: '{}' });
    const response = await wrapHandler(handler, { siteOrigin: prodOrigin, logger, clock })(request(me, goodHeaders(prodOrigin)));
    expectSecurityHeaders(response);
    expect(response.headers['X-Extra']).toBe('kept');
  });

  it('drops a handler header that names a security header in another letter case', async () => {
    const { clock, logger } = collector();
    const handler = async (): Promise<HttpResponse> => ({
      statusCode: 200,
      headers: { 'cache-control': 'max-age=60', 'X-FRAME-OPTIONS': 'SAMEORIGIN', 'content-security-policy': 'frame-ancestors *', 'Content-Type': JSON_CONTENT_TYPE },
      body: '{}',
    });
    const response = await wrapHandler(handler, { siteOrigin: prodOrigin, logger, clock })(request(me, goodHeaders(prodOrigin)));
    expect(response.headers).toEqual({ 'Content-Type': JSON_CONTENT_TYPE, ...SECURITY_HEADERS });
  });

  it('sets the security headers on an answer that has no headers object', async () => {
    const { clock, logger } = collector();
    const handler = async (): Promise<HttpResponse> => ({ statusCode: 204 }) as HttpResponse;
    const response = await wrapHandler(handler, { siteOrigin: prodOrigin, logger, clock })(request(me, goodHeaders(prodOrigin)));
    expect(response).toEqual({ statusCode: 204, headers: { ...SECURITY_HEADERS } });
  });

  it('logs the route template, never the filled-in path, and leaves out values it cannot log', async () => {
    const { clock, logger, parsed } = collector();
    const event = request(file, {}, {
      rawPath: '/api/receipts/3c2b1a09-8f7e-4d6c-9b5a-4e3d2c1b0a99/file',
      requestContext: { requestId: `id ${seededEmail}`, http: { method: 'GET', path: '/x', sourceIp: seededEmail } },
    });
    await wrapHandler(async () => redirect(303, sitePage(prodOrigin, '/portal/', { error: 'file' }), prodTargets), { siteOrigin: prodOrigin, logger, clock })(
      event,
    );
    expect(parsed()).toEqual([{ level: 'info', event: 'request', route: file, status: 303, latencyMs: 0 }]);
  });

  it('logs no route for a request outside the table', async () => {
    const { clock, logger, parsed } = collector();
    await wrapHandler(async () => errorResponse(apiError('not_found')), { siteOrigin: prodOrigin, logger, clock })(
      request('GET /api/nothing', goodHeaders(prodOrigin)),
    );
    expect(parsed()[0]).not.toHaveProperty('route');
    expect(parsed()[0]).toMatchObject({ level: 'info', status: 404 });
  });

  it('adds 1 to ServerErrors once for a 5xx answer the handler returns', async () => {
    const { clock, logger, parsed } = collector(1_800_000_000_500);
    const response = await wrapHandler(async () => errorResponse(apiError('partial_create')), { siteOrigin: prodOrigin, logger, clock })(
      request('POST /api/admin/customers', goodHeaders(prodOrigin)),
    );
    expect(response.statusCode).toBe(500);
    expect(parsed()).toEqual([
      {
        level: 'error',
        event: 'request',
        requestId: 'JKJaXmPLvHcESHA=',
        route: 'POST /api/admin/customers',
        status: 500,
        latencyMs: 0,
        viewerIp: '203.0.113.7',
        _aws: {
          Timestamp: 1_800_000_000_500,
          CloudWatchMetrics: [{ Namespace: 'SiteApp', Dimensions: [[]], Metrics: [{ Name: 'ServerErrors', Unit: 'Count' }] }],
        },
        ServerErrors: 1,
      },
    ]);
  });

  describe('the top-level catch', () => {
    it('logs only errorCode unhandled, the name and the metric, and answers 500 with no message text', async () => {
      const { clock, logger, lines, parsed } = collector(1_800_000_000_000);
      const error = new TypeError(`Cannot save ${seededEmail}`);
      const response = await wrapHandler(throwing(error), { siteOrigin: prodOrigin, logger, clock })(request(me, goodHeaders(prodOrigin)));

      expect(parsed()[0]).toEqual({
        level: 'error',
        errorCode: 'unhandled',
        errorName: 'TypeError',
        _aws: {
          Timestamp: 1_800_000_000_000,
          CloudWatchMetrics: [{ Namespace: 'SiteApp', Dimensions: [[]], Metrics: [{ Name: 'ServerErrors', Unit: 'Count' }] }],
        },
        ServerErrors: 1,
      });
      expect(parsed()[1]).toEqual({
        level: 'error',
        event: 'request',
        requestId: 'JKJaXmPLvHcESHA=',
        route: me,
        status: 500,
        latencyMs: 0,
        viewerIp: '203.0.113.7',
      });
      expect(parsed().filter((line) => 'ServerErrors' in line)).toHaveLength(1);
      for (const line of lines) {
        expect(line).not.toContain(seededEmail);
        expect(line).not.toContain('Cannot save');
        expect(line).not.toContain('at ');
      }

      expect(response.statusCode).toBe(500);
      expect(JSON.parse(response.body as string)).toEqual({ error: { code: 'server_error', message: SERVER_ERROR_MESSAGE } });
      expect(response.body).not.toContain(seededEmail);
      expect(response.body).not.toContain('Cannot save');
      expectSecurityHeaders(response);
    });

    it('answers a navigation route with the HTML page linking back', async () => {
      for (const route of navigationRoutes) {
        const { clock, logger, parsed } = collector();
        const response = await wrapHandler(throwing(new Error(seededEmail)), { siteOrigin: devOrigin, logger, clock })(request(routeKey(route)));
        expect(response.statusCode).toBe(500);
        expect(response.headers['Content-Type']).toBe(HTML_CONTENT_TYPE);
        expect(response.body).toContain(SERVER_ERROR_MESSAGE);
        expect(response.body).toContain(`href="${homeOf(route, devOrigin).href}"`);
        expect(response.body).not.toContain(seededEmail);
        expectSecurityHeaders(response);
        expect(parsed()[0]).toMatchObject({ errorCode: 'unhandled', errorName: 'Error', ServerErrors: 1 });
      }
    });

    it('answers 502 upstream_error for a Cognito or S3 failure, the same way', async () => {
      const fetchCase = collector();
      const failure = new UpstreamError('InternalErrorException');
      const fetchResponse = await wrapHandler(throwing(failure), { siteOrigin: prodOrigin, logger: fetchCase.logger, clock: fetchCase.clock })(
        request('GET /api/admin/customers', goodHeaders(prodOrigin)),
      );
      expect(fetchResponse.statusCode).toBe(502);
      expect(JSON.parse(fetchResponse.body as string)).toEqual({
        error: { code: 'upstream_error', message: 'A service the site depends on did not answer. Try again in a few minutes.' },
      });
      expect(fetchCase.parsed()[0]).toMatchObject({ level: 'error', errorCode: 'upstream_error', errorName: 'InternalErrorException', ServerErrors: 1 });
      expect(fetchCase.parsed().filter((line) => 'ServerErrors' in line)).toHaveLength(1);

      const navigationCase = collector();
      const page = await wrapHandler(throwing(failure), { siteOrigin: prodOrigin, logger: navigationCase.logger, clock: navigationCase.clock })(
        request('GET /api/admin/customers/{customerId}/receipts/{receiptId}/file'),
      );
      expect(page.statusCode).toBe(502);
      expect(page.headers['Content-Type']).toBe(HTML_CONTENT_TYPE);
      expect(page.body).toContain(`href="${prodOrigin}/admin/"`);
    });

    it('answers JSON for a request outside the table', async () => {
      const { clock, logger } = collector();
      const response = await wrapHandler(throwing(new RangeError('x')), { siteOrigin: prodOrigin, logger, clock })(
        request('$default', goodHeaders(prodOrigin)),
      );
      expect(response.statusCode).toBe(500);
      expect(response.headers['Content-Type']).toBe(JSON_CONTENT_TYPE);
    });

    it('names a thrown value that is not an Error', async () => {
      const { clock, logger, parsed } = collector();
      await wrapHandler(throwing(seededEmail), { siteOrigin: prodOrigin, logger, clock })(request(me, goodHeaders(prodOrigin)));
      expect(parsed()[0]).toMatchObject({ errorCode: 'unhandled', errorName: 'Error' });
      expect(JSON.stringify(parsed())).not.toContain(seededEmail);
    });

    it('answers 502 for an UpstreamError whose cause name is not an identifier, and logs it as Error', async () => {
      const { clock, logger, lines, parsed } = collector();
      const response = await wrapHandler(throwing(new UpstreamError('not a name!')), { siteOrigin: prodOrigin, logger, clock })(
        request('GET /api/admin/customers', goodHeaders(prodOrigin)),
      );
      expect(response.statusCode).toBe(502);
      expect(response.headers['Content-Type']).toBe(JSON_CONTENT_TYPE);
      expect(JSON.parse(response.body as string)).toEqual({ error: apiError('upstream_error') });
      expectSecurityHeaders(response);
      expect(parsed()[0]).toMatchObject({ level: 'error', errorCode: 'upstream_error', errorName: 'Error', ServerErrors: 1 });
      expect(parsed()[1]).toMatchObject({ event: 'request', status: 502 });
      expect(parsed().filter((line) => 'ServerErrors' in line)).toHaveLength(1);
      expect(lines.join('\n')).not.toContain('not a name');
    });

    it.each([
      ['a fraction', 200.5],
      ['a number below 100', 99],
      ['a number above 599', 600],
      ['a string', '200'],
      ['nothing', undefined],
    ])('answers 500 server_error for a handler status that is %s, and counts it once', async (_what, statusCode) => {
      const { clock, logger, parsed } = collector();
      const handler = async (): Promise<HttpResponse> => ({ statusCode, headers: {} }) as unknown as HttpResponse;
      const response = await wrapHandler(handler, { siteOrigin: prodOrigin, logger, clock })(request(me, goodHeaders(prodOrigin)));
      expect(response.statusCode).toBe(500);
      expect(JSON.parse(response.body as string)).toEqual({ error: { code: 'server_error', message: SERVER_ERROR_MESSAGE } });
      expectSecurityHeaders(response);
      expect(parsed()[0]).toMatchObject({ level: 'error', errorCode: 'unhandled', errorName: 'TypeError', ServerErrors: 1 });
      expect(parsed()[1]).toMatchObject({ level: 'error', event: 'request', status: 500 });
      expect(parsed().filter((line) => 'ServerErrors' in line)).toHaveLength(1);
    });

    it('answers a navigation route with the HTML page when the handler answers nothing', async () => {
      const { clock, logger } = collector();
      const handler = async (): Promise<HttpResponse> => undefined as unknown as HttpResponse;
      const response = await wrapHandler(handler, { siteOrigin: prodOrigin, logger, clock })(request('GET /api/auth/customer/login'));
      expect(response.statusCode).toBe(500);
      expect(response.headers['Content-Type']).toBe(HTML_CONTENT_TYPE);
      expectSecurityHeaders(response);
    });
  });

  describe('when the logger refuses a line', () => {
    /** A logger that throws for the lines `refuse` picks, and passes the rest to a collector. */
    function refusing(refuse: (fields: Parameters<Logger['write']>[0]) => boolean) {
      const inner = collector();
      const logger: Logger = {
        write(fields) {
          if (refuse(fields)) throw new TypeError('refused');
          inner.logger.write(fields);
        },
        serverError(fields) {
          if (refuse(fields)) throw new TypeError('refused');
          inner.logger.serverError(fields);
        },
      };
      return { ...inner, logger };
    }

    it('writes log_failed with the metric in place of a refused catch line, and still answers', async () => {
      const { clock, logger, parsed } = refusing((fields) => fields.errorCode === 'unhandled');
      const response = await wrapHandler(throwing(new Error(seededEmail)), { siteOrigin: prodOrigin, logger, clock })(request(me, goodHeaders(prodOrigin)));
      expect(response.statusCode).toBe(500);
      expectSecurityHeaders(response);
      expect(parsed()[0]).toMatchObject({ level: 'error', errorCode: 'log_failed', ServerErrors: 1 });
      expect(parsed()[1]).toMatchObject({ event: 'request', status: 500 });
      expect(parsed().filter((line) => 'ServerErrors' in line)).toHaveLength(1);
    });

    it('writes log_failed with the metric in place of a refused 5xx request line', async () => {
      const { clock, logger, parsed } = refusing((fields) => fields.event === 'request');
      const response = await wrapHandler(async () => errorResponse(apiError('partial_create')), { siteOrigin: prodOrigin, logger, clock })(
        request('POST /api/admin/customers', goodHeaders(prodOrigin)),
      );
      expect(response.statusCode).toBe(500);
      expect(parsed()).toEqual([{ level: 'error', errorCode: 'log_failed', ...serverErrorMetric(clock.now()) }]);
    });

    it('writes log_failed without the metric in place of a refused 2xx request line', async () => {
      const { clock, logger, parsed } = refusing((fields) => fields.event === 'request');
      const response = await wrapHandler(async () => noContent(), { siteOrigin: prodOrigin, logger, clock })(request(me, goodHeaders(prodOrigin)));
      expect(response.statusCode).toBe(204);
      expect(parsed()).toEqual([{ level: 'error', errorCode: 'log_failed' }]);
    });

    it('still answers when the writer itself fails', async () => {
      const clock = manualClock(1_800_000_000_000);
      const logger = createLogger(() => {
        throw new Error('EPIPE');
      }, clock);
      const thrown = await wrapHandler(throwing(new Error(seededEmail)), { siteOrigin: prodOrigin, logger, clock })(request(me, goodHeaders(prodOrigin)));
      expect(thrown.statusCode).toBe(500);
      expectSecurityHeaders(thrown);
      const passed = await wrapHandler(async () => noContent(), { siteOrigin: prodOrigin, logger, clock })(request(me, goodHeaders(prodOrigin)));
      expect(passed.statusCode).toBe(204);
    });
  });

  it('logs to standard output and reads the system clock by default', async () => {
    const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const response = await wrapHandler(async () => noContent(), { siteOrigin: prodOrigin })(request(me, goodHeaders(prodOrigin)));
    expect(response.statusCode).toBe(204);
    expect(write).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(write.mock.calls[0][0]))).toMatchObject({ event: 'request', status: 204 });
  });
});
