/**
 * Responses, headers, cookies, the CSRF and origin checks, redirects and the
 * top-level catch (section 4.1, tests in section 9.1, D39). The origins come
 * from the environment files, so the cross-environment cases follow them.
 */
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Config } from '../../src/config.ts';
import type { SessionRole } from '../../src/contract.ts';
import { CATCH_ALL_ROUTE_KEYS, routeKey, routes, type Route } from '../../src/routes.ts';
import { manualClock } from '../../src/lib/clock.ts';
import { createLogger, serverErrorMetric, type Logger } from '../../src/lib/log.ts';
import {
  HTML_CONTENT_TYPE,
  JSON_CONTENT_TYPE,
  LOGIN_COOKIES,
  SECURITY_HEADERS,
  SERVER_ERROR_MESSAGE,
  SESSION_COOKIES,
  UpstreamError,
  apiError,
  appOrigin,
  appPage,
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
  navigationApp,
  noContent,
  originApp,
  passesRequestChecks,
  readCookie,
  redirect,
  redirectBases,
  requestApp,
  sessionCookie,
  statusOf,
  wrapHandler,
  type HttpEvent,
  type HttpResponse,
  type RedirectTargets,
} from '../../src/lib/http.ts';
import { testConfig } from '../fixtures/fake-provider.ts';

const envFile = <T>(file: string): T => JSON.parse(readFileSync(new URL(`../../../infra/env/${file}`, import.meta.url), 'utf8')) as T;
const region = envFile<{ region: string }>('shared.json').region;

/** The configuration of each environment, as the template sets it: the two app origins, both login hosts and the bucket. */
const devConfig = testConfig('msp-dev.json');
const prodConfig = testConfig('msp-prod.json');
const prodPortal = prodConfig.portalOrigin;
const prodAdmin = prodConfig.adminOrigin;
const devPortal = devConfig.portalOrigin;
const devAdmin = devConfig.adminOrigin;
/** The marketing site of each environment, which calls no API and gets no redirect (D36, D39). */
const prodSite = `https://${envFile<{ siteDomain: string }>('msp-prod.json').siteDomain}`;
const devSite = `https://${envFile<{ siteDomain: string }>('msp-dev.json').siteDomain}`;
const seededEmail = 'maria.lopez@example.com';

const fetchRoutes = routes.filter((route) => route.kind === 'fetch');
const navigationRoutes = routes.filter((route) => route.kind === 'navigation');
const byKey = (key: string): Route => routes.find((route) => routeKey(route) === key) as Route;
const APPS: readonly SessionRole[] = ['customer', 'admin'];
const other = (app: SessionRole): SessionRole => (app === 'customer' ? 'admin' : 'customer');

/** The apps whose origin a fetch route accepts: its own for a `customer` or `admin` route, either for `none` and `any`. */
const appsOf = (route: Route): SessionRole[] => (route.role === 'customer' || route.role === 'admin' ? [route.role] : [...APPS]);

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

/** The headers a page of an app sends with its fetch calls. */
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
    'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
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
  it('names the cookies of each app as D39 does, and none can be changed', () => {
    expect(SESSION_COOKIES).toEqual({ customer: '__Host-Http-customer-session', admin: '__Host-Http-admin-session' });
    expect(LOGIN_COOKIES).toEqual({ customer: '__Host-Http-customer-login', admin: '__Host-Http-admin-login' });
    expect(Object.isFrozen(SESSION_COOKIES)).toBe(true);
    expect(Object.isFrozen(LOGIN_COOKIES)).toBe(true);
  });

  it('writes each session cookie exactly, Strict, for 8 hours and with no Domain', () => {
    expect(sessionCookie('customer', 'c2Vzc2lvbi1pZA_-')).toBe(
      '__Host-Http-customer-session=c2Vzc2lvbi1pZA_-; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800',
    );
    expect(sessionCookie('admin', 'c2Vzc2lvbi1pZA_-')).toBe(
      '__Host-Http-admin-session=c2Vzc2lvbi1pZA_-; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800',
    );
    for (const app of APPS) expect(sessionCookie(app, 'abc')).not.toMatch(/domain/i);
  });

  it('writes each login cookie exactly, Lax and for 10 minutes', () => {
    expect(loginCookie('customer', 'c3RhdGU')).toBe('__Host-Http-customer-login=c3RhdGU; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=600');
    expect(loginCookie('admin', 'c3RhdGU')).toBe('__Host-Http-admin-login=c3RhdGU; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=600');
    for (const app of APPS) expect(loginCookie(app, 'abc')).not.toMatch(/domain/i);
  });

  it('clears each cookie with Max-Age=0 and the same attributes', () => {
    expect(clearSessionCookie('customer')).toBe('__Host-Http-customer-session=; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
    expect(clearSessionCookie('admin')).toBe('__Host-Http-admin-session=; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
    expect(clearLoginCookie('customer')).toBe('__Host-Http-customer-login=; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
    expect(clearLoginCookie('admin')).toBe('__Host-Http-admin-login=; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
  });

  it("names only its own app's cookie in each Set-Cookie value", () => {
    for (const app of APPS) {
      for (const value of [sessionCookie(app, 'abc'), clearSessionCookie(app), loginCookie(app, 'abc'), clearLoginCookie(app)]) {
        expect(value.startsWith(`__Host-Http-${app}-`)).toBe(true);
        expect(value).not.toContain(other(app));
      }
    }
  });

  it.each(['', 'a;b', 'a=b', 'a b', 'a,b', 'abc\r\nSet-Cookie: x=y', 'a+b/c=='])('refuses the cookie value %j', (value) => {
    for (const app of APPS) {
      expect(() => sessionCookie(app, value)).toThrow(TypeError);
      expect(() => loginCookie(app, value)).toThrow(TypeError);
    }
  });

  const SESSION = SESSION_COOKIES.customer;
  const LOGIN = LOGIN_COOKIES.admin;

  it('reads a cookie from the cookies list', () => {
    const event = request('GET /api/me', {}, { cookies: ['theme=dark', `${SESSION}=abc123`, `${LOGIN}=state1`] });
    expect(readCookie(event, SESSION)).toBe('abc123');
    expect(readCookie(event, LOGIN)).toBe('state1');
    expect(readCookie(event, SESSION_COOKIES.admin)).toBeUndefined();
    expect(readCookie(event, LOGIN_COOKIES.customer)).toBeUndefined();
  });

  it('reads a cookie from an entry that holds several, and trims spaces', () => {
    const event = request('GET /api/me', {}, { cookies: [`theme=dark; ${SESSION} = abc123 ;x=1`] });
    expect(readCookie(event, SESSION)).toBe('abc123');
  });

  it('takes the first of two cookies with one name', () => {
    const event = request('GET /api/me', {}, { cookies: [`${SESSION}=first`, `${SESSION}=second`] });
    expect(readCookie(event, SESSION)).toBe('first');
  });

  it('finds nothing for a missing, empty or look-alike cookie', () => {
    expect(readCookie(request('GET /api/me'), SESSION)).toBeUndefined();
    expect(readCookie(request('GET /api/me', {}, { cookies: [`${SESSION}=`] }), SESSION)).toBeUndefined();
    expect(readCookie(request('GET /api/me', {}, { cookies: [`${SESSION}2=abc`, 'novalue'] }), SESSION)).toBeUndefined();
    expect(readCookie(request('GET /api/me', {}, { cookies: [`x${SESSION}=abc`] }), SESSION)).toBeUndefined();
  });
});

describe('the app of an origin', () => {
  it.each([
    ['msp-prod', prodConfig],
    ['msp-dev', devConfig],
  ] as const)('maps the %s portal origin to customer and its admin origin to admin', (_env, config) => {
    expect(originApp(config.portalOrigin, config)).toBe('customer');
    expect(originApp(config.adminOrigin, config)).toBe('admin');
    expect(appOrigin(config, 'customer')).toBe(config.portalOrigin);
    expect(appOrigin(config, 'admin')).toBe(config.adminOrigin);
  });

  it.each([
    ['a missing Origin', undefined],
    ['an empty Origin', ''],
    ["the marketing site's origin", prodSite],
    ["the dev marketing site's origin", devSite],
    ["the other environment's portal", devPortal],
    ["the other environment's admin app", devAdmin],
    ['an Amplify default domain', 'https://main.d1.amplifyapp.com'],
    ['the portal with a trailing slash', `${prodPortal}/`],
    ['the portal over http', prodPortal.replace('https:', 'http:')],
    ['the portal in capitals', prodPortal.toUpperCase()],
    ['the null Origin', 'null'],
  ])('maps %s to no app', (_what, origin) => {
    expect(originApp(origin, prodConfig)).toBeUndefined();
  });

  it("takes a customer or admin route's app from the route, and the others' from the Origin", () => {
    for (const route of routes) {
      for (const origin of [prodPortal, prodAdmin, prodSite, undefined]) {
        const event = request(routeKey(route), origin === undefined ? {} : { origin });
        const expected = route.role === 'customer' || route.role === 'admin' ? route.role : originApp(origin, prodConfig);
        expect(requestApp(event, route, prodConfig), `${routeKey(route)} ${String(origin)}`).toBe(expected);
      }
    }
    expect(requestApp(request('GET /api/me', { origin: prodAdmin }), byKey('GET /api/me'), prodConfig)).toBe('admin');
    expect(requestApp(request('GET /api/receipts', { origin: prodAdmin }), byKey('GET /api/receipts'), prodConfig)).toBe('customer');
  });
});

describe('the CSRF and origin checks of the fetch routes', () => {
  /** One fault: the configuration the function runs with and the headers, for a route and an app whose origin it accepts. */
  type Fault = (route: Route, app: SessionRole) => { configured: Config; headers: Record<string, string> };
  const own = (configured: Config, app: SessionRole): string => appOrigin(configured, app);
  const faults: [string, Fault][] = [
    ['a missing X-Portal-Request', (_route, app) => ({ configured: prodConfig, headers: { origin: own(prodConfig, app), 'sec-fetch-site': 'same-site' } })],
    ['an X-Portal-Request other than 1', (_route, app) => ({ configured: prodConfig, headers: { ...goodHeaders(own(prodConfig, app)), 'x-portal-request': 'true' } })],
    ['a repeated X-Portal-Request', (_route, app) => ({ configured: prodConfig, headers: { ...goodHeaders(own(prodConfig, app)), 'x-portal-request': '1,1' } })],
    ['a missing Origin', () => ({ configured: prodConfig, headers: { 'x-portal-request': '1', 'sec-fetch-site': 'same-site' } })],
    ["the marketing site's Origin", () => ({ configured: prodConfig, headers: goodHeaders(prodSite) })],
    ["the dev marketing site's Origin against the dev configuration", () => ({ configured: devConfig, headers: goodHeaders(devSite) })],
    ['the dev app Origin against the prod configuration', (_route, app) => ({ configured: prodConfig, headers: goodHeaders(own(devConfig, app)) })],
    ['the prod app Origin against the dev configuration', (_route, app) => ({ configured: devConfig, headers: goodHeaders(own(prodConfig, app)) })],
    ['the dev portal Origin against the prod configuration', () => ({ configured: prodConfig, headers: goodHeaders('https://portal.dev.mspfleetservice.com') })],
    ['the dev admin Origin against the prod configuration', () => ({ configured: prodConfig, headers: goodHeaders('https://admin.dev.mspfleetservice.com') })],
    ['an Amplify default domain Origin', () => ({ configured: prodConfig, headers: goodHeaders('https://main.d1.amplifyapp.com') })],
    ['the Origin with a trailing slash', (_route, app) => ({ configured: prodConfig, headers: goodHeaders(`${own(prodConfig, app)}/`) })],
    ['the Origin over http', (_route, app) => ({ configured: prodConfig, headers: goodHeaders(own(prodConfig, app).replace('https:', 'http:')) })],
    ['the null Origin', () => ({ configured: prodConfig, headers: goodHeaders('null') })],
    ['Sec-Fetch-Site cross-site', (_route, app) => ({ configured: prodConfig, headers: { ...goodHeaders(own(prodConfig, app)), 'sec-fetch-site': 'cross-site' } })],
    ['Sec-Fetch-Site same-origin', (_route, app) => ({ configured: prodConfig, headers: { ...goodHeaders(own(prodConfig, app)), 'sec-fetch-site': 'same-origin' } })],
    ['Sec-Fetch-Site none', (_route, app) => ({ configured: prodConfig, headers: { ...goodHeaders(own(prodConfig, app)), 'sec-fetch-site': 'none' } })],
  ];

  for (const [what, fault] of faults) {
    it(`gives 400 bad_request on every fetch route for ${what}`, async () => {
      for (const route of fetchRoutes) {
        for (const app of appsOf(route)) {
          const { configured, headers } = fault(route, app);
          const key = routeKey(route);
          expect(passesRequestChecks(request(key, headers), route, configured), `${key} ${app}`).toBe(false);
          const handler = vi.fn(async () => json(200, {}));
          const { logger, clock } = collector();
          const response = await wrapHandler(handler, { origins: configured, logger, clock })(request(key, headers));
          expect(response.statusCode).toBe(400);
          expect(JSON.parse(response.body as string)).toEqual({ error: { code: 'bad_request', message: 'The request could not be read.' } });
          expectSecurityHeaders(response);
          expect(handler).not.toHaveBeenCalled();
        }
      }
    });
  }

  it("gives 400 bad_request on every customer and admin fetch route for the other app's Origin", async () => {
    const bound = fetchRoutes.filter((route) => route.role === 'customer' || route.role === 'admin');
    expect(bound.length).toBeGreaterThan(0);
    for (const configured of [prodConfig, devConfig]) {
      for (const route of bound) {
        const headers = goodHeaders(appOrigin(configured, other(route.role as SessionRole)));
        expect(passesRequestChecks(request(routeKey(route), headers), route, configured), routeKey(route)).toBe(false);
        const handler = vi.fn(async () => json(200, {}));
        const { logger, clock } = collector();
        const response = await wrapHandler(handler, { origins: configured, logger, clock })(request(routeKey(route), headers));
        expect(response.statusCode).toBe(400);
        expect(handler).not.toHaveBeenCalled();
      }
    }
  });

  it.each([
    ['prod', prodConfig],
    ['dev', devConfig],
  ] as const)("passes the route's own %s app Origin with Sec-Fetch-Site same-site, or with none", (_env, configured) => {
    for (const route of fetchRoutes) {
      for (const app of appsOf(route)) {
        const origin = appOrigin(configured, app);
        expect(passesRequestChecks(request(routeKey(route), goodHeaders(origin)), route, configured)).toBe(true);
        expect(passesRequestChecks(request(routeKey(route), { 'x-portal-request': '1', origin }), route, configured)).toBe(true);
      }
    }
  });

  it('lets sign-out and GET /api/me pass from either app, and binds every other fetch route to one', () => {
    expect(appsOf(byKey('POST /api/auth/logout'))).toEqual(['customer', 'admin']);
    expect(appsOf(byKey('GET /api/me'))).toEqual(['customer', 'admin']);
    expect(fetchRoutes.filter((route) => appsOf(route).length === 2).map(routeKey)).toEqual(['POST /api/auth/logout', 'GET /api/me']);
    expect(passesRequestChecks(request('GET /api/receipts', goodHeaders(prodPortal)), byKey('GET /api/receipts'), prodConfig)).toBe(true);
    expect(passesRequestChecks(request('GET /api/admin/customers', goodHeaders(prodAdmin)), byKey('GET /api/admin/customers'), prodConfig)).toBe(true);
  });

  it('lets navigation routes skip the checks', async () => {
    for (const route of navigationRoutes) {
      for (const event of [
        request(routeKey(route), { origin: 'https://main.d1.amplifyapp.com', 'sec-fetch-site': 'cross-site' }),
        request(routeKey(route), { origin: prodSite }),
        request(routeKey(route)),
      ]) {
        expect(passesRequestChecks(event, route, prodConfig)).toBe(true);
        const { logger, clock } = collector();
        const response = await wrapHandler(async () => noContent(), { origins: prodConfig, logger, clock })(event);
        expect(response.statusCode).toBe(204);
      }
    }
  });

  it('checks a request for no known route like sign-out: either app Origin, nothing else', () => {
    expect(passesRequestChecks(request('$default'), undefined, prodConfig)).toBe(false);
    expect(passesRequestChecks(request('$default', goodHeaders(prodSite)), undefined, prodConfig)).toBe(false);
    expect(passesRequestChecks(request('$default', goodHeaders(prodPortal)), undefined, prodConfig)).toBe(true);
    expect(passesRequestChecks(request('$default', goodHeaders(prodAdmin)), undefined, prodConfig)).toBe(true);
  });
});

describe('responses', () => {
  it('sends JSON with its content type and the security headers', () => {
    const response = json(200, { role: 'admin', email: seededEmail }, [sessionCookie('admin', 'abc')]);
    expect(response).toEqual({
      statusCode: 200,
      headers: { 'Content-Type': JSON_CONTENT_TYPE, ...SECURITY_HEADERS },
      body: JSON.stringify({ role: 'admin', email: seededEmail }),
      cookies: [sessionCookie('admin', 'abc')],
    });
    expect(JSON_CONTENT_TYPE).toBe('application/json; charset=utf-8');
  });

  it('sends no cookies field when there are none', () => {
    expect(Object.keys(json(200, {}))).toEqual(['statusCode', 'headers', 'body']);
    expect(Object.keys(json(200, {}, []))).toEqual(['statusCode', 'headers', 'body']);
  });

  it('sends 204 with no body', () => {
    expect(noContent()).toEqual({ statusCode: 204, headers: { ...SECURITY_HEADERS } });
    expect(noContent([clearSessionCookie('customer')]).cookies).toEqual([clearSessionCookie('customer')]);
  });

  it('does not let a body header replace a security header', () => {
    expect(json(200, {}).headers['Cache-Control']).toBe('no-store');
  });

  it('cannot change the security headers', () => {
    expect(Object.isFrozen(SECURITY_HEADERS)).toBe(true);
  });

  it('sends HSTS for a year with includeSubDomains, exactly (ASVS 3.4.1)', () => {
    expect(SECURITY_HEADERS['Strict-Transport-Security']).toBe('max-age=31536000; includeSubDomains');
    expect(Object.keys(SECURITY_HEADERS)).toEqual([
      'Cache-Control',
      'Strict-Transport-Security',
      'X-Content-Type-Options',
      'X-Frame-Options',
      'Content-Security-Policy',
      'Referrer-Policy',
    ]);
  });
});

describe('redirects', () => {
  const bucketUrl = (targets: RedirectTargets): string =>
    `https://${targets.receiptsBucket}.s3.${targets.region}.amazonaws.com/receipts/a.pdf?X-Amz-Expires=300`;

  it.each([
    ['the prod portal', prodConfig, appPage(prodConfig, 'customer', '/')],
    ['the prod admin app with a query', prodConfig, appPage(prodConfig, 'admin', '/customer/', { id: 'x', error: 'file' })],
    ['a page of the dev portal with a query', devConfig, appPage(devConfig, 'customer', '/signed-out/', { error: 'signin' })],
    ['a page of the dev admin app', devConfig, appPage(devConfig, 'admin', '/signed-out/no-access/')],
    ['the customer Cognito logout', prodConfig, `https://${prodConfig.customer.loginDomain}/logout?client_id=abc&logout_uri=https%3A%2F%2Fexample.com%2F`],
    ['the admin Cognito authorize endpoint', devConfig, `https://${devConfig.admin.loginDomain}/oauth2/authorize?response_type=code`],
    ['a presigned S3 URL', prodConfig, bucketUrl(prodConfig)],
  ])('sends an absolute Location to %s', (_what, targets, location) => {
    expect(isAllowedRedirect(location, targets)).toBe(true);
    for (const status of [302, 303] as const) {
      const response = redirect(status, location, targets, [clearLoginCookie('customer')]);
      expect(response).toEqual({ statusCode: status, headers: { Location: location, ...SECURITY_HEADERS }, cookies: [clearLoginCookie('customer')] });
    }
  });

  it('allows exactly the two apps, the two login hosts and the bucket, each ending with the slash after the host', () => {
    expect(redirectBases(prodConfig)).toEqual([
      `${prodPortal}/`,
      `${prodAdmin}/`,
      `https://${prodConfig.customer.loginDomain}/`,
      `https://${prodConfig.admin.loginDomain}/`,
      `https://${prodConfig.receiptsBucket}.s3.${region}.amazonaws.com/`,
    ]);
    for (const base of [...redirectBases(prodConfig), ...redirectBases(devConfig)]) {
      expect(base.startsWith(`${prodSite}/`) || base.startsWith(`${devSite}/`)).toBe(false);
    }
  });

  it.each([
    ['a relative path', '/signed-out/'],
    ['a scheme-relative URL', '//example.com/signed-out/'],
    ['plain http', 'http://example.com/signed-out/'],
    ['a script URL', 'javascript:alert(1)'],
    ['a URL with a space', 'https://example.com/a b'],
    ['a URL with a line break', 'https://example.com/\r\nSet-Cookie: x=y'],
    ['a scheme with no host', 'https://'],
    ['a URL that does not parse', 'https://exa[mple.com/'],
    ['a foreign host', 'https://evil.example.net/signed-out/'],
    ["the marketing site's root", `${prodSite}/`],
    ["an old app path on the marketing site", `${prodSite}/signed-out/`],
    ['a look-alike of the portal host', `${prodPortal}.evil.example/`],
    ['a look-alike of the admin host', `${prodAdmin}.evil.example/customer/`],
    ['a look-alike of a login host', `https://${prodConfig.customer.loginDomain}.evil.example/logout`],
    ['the portal host as user info', `https://${prodPortal.slice('https://'.length)}@evil.example/`],
    ['a portal page with a user-info part', `https://user@${prodPortal.slice('https://'.length)}/`],
    ['the portal origin with no path', prodPortal],
    ['the admin origin with no path', prodAdmin],
    ['the portal over http', `${prodPortal.replace('https:', 'http:')}/`],
    ['the admin app with a port', `${prodAdmin}:8443/`],
    ["the other environment's portal", appPage(devConfig, 'customer', '/')],
    ["the other environment's admin app", appPage(devConfig, 'admin', '/')],
    ['the bucket over the global endpoint', `https://${prodConfig.receiptsBucket}.s3.amazonaws.com/receipts/a.pdf`],
    ['the bucket in the path style', `https://s3.${region}.amazonaws.com/${prodConfig.receiptsBucket}/receipts/a.pdf`],
    ['another bucket', `https://site-receipts-999999999999.s3.${region}.amazonaws.com/receipts/a.pdf`],
  ])('refuses %s', (_what, location) => {
    expect(isAllowedRedirect(location, prodConfig)).toBe(false);
    expect(() => redirect(303, location, prodConfig)).toThrow(TypeError);
  });

  it('builds the absolute URL of a page of each app, with an encoded query', () => {
    expect(appPage(prodConfig, 'customer', '/')).toBe(`${prodPortal}/`);
    expect(appPage(prodConfig, 'customer', '/', {})).toBe(`${prodPortal}/`);
    expect(appPage(prodConfig, 'customer', '/', { error: 'file' })).toBe(`${prodPortal}/?error=file`);
    expect(appPage(devConfig, 'admin', '/customer/', { id: 'a b&c', error: 'file' })).toBe(`${devAdmin}/customer/?id=a+b%26c&error=file`);
    expect(appPage(devConfig, 'admin', '/signed-out/no-access/')).toBe('https://admin.dev.mspfleetservice.com/signed-out/no-access/');
    expect(appPage(prodConfig, 'customer', '/signed-out/')).toBe('https://portal.mspfleetservice.com/signed-out/');
  });

  it.each(['signed-out/', '//example.com/', ''])('refuses the app path %j', (path) => {
    for (const app of APPS) expect(() => appPage(prodConfig, app, path)).toThrow(TypeError);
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
    const response = errorResponse(conflict(reason), [clearSessionCookie('admin')]);
    expect(response.statusCode).toBe(409);
    expect(JSON.parse(response.body as string)).toEqual({ error: { code: 'conflict', reason, message } });
    expect(response.cookies).toEqual([clearSessionCookie('admin')]);
    expectSecurityHeaders(response);
  });

  it('writes the HTML error page with escaped text and the security headers', () => {
    const page = errorPage(502, { href: `${prodPortal}/?a=1&b="2"`, text: 'Go <back>' });
    expect(page.statusCode).toBe(502);
    expect(page.headers['Content-Type']).toBe(HTML_CONTENT_TYPE);
    expectSecurityHeaders(page);
    expect(page.body).toContain('<p>Something went wrong on our side. Try again in a few minutes.</p>');
    expect(page.body).toContain(`<a href="${prodPortal}/?a=1&#38;b=&#34;2&#34;">Go &#60;back&#62;</a>`);
    expect(page.body).toContain('<html lang="en-US">');
  });

  it("links the error page of admin routes to the admin app's home, and the others to the portal's (section 6.8)", () => {
    for (const route of navigationRoutes) {
      const admin = route.path.startsWith('/api/admin/') || route.path.startsWith('/api/auth/admin/');
      expect(navigationApp(route)).toBe(admin ? 'admin' : 'customer');
      expect(homeOf(route, prodConfig)).toEqual(
        admin ? { href: `${prodAdmin}/`, text: 'Go to the customer list' } : { href: `${prodPortal}/`, text: 'Go to your receipts' },
      );
    }
    expect(homeOf(byKey('GET /api/auth/admin/login'), devConfig).href).toBe('https://admin.dev.mspfleetservice.com/');
    expect(homeOf(byKey('GET /api/auth/admin/callback'), devConfig).href).toBe(`${devAdmin}/`);
    expect(homeOf(byKey('GET /api/admin/customers/{customerId}/receipts/{receiptId}/file'), prodConfig).href).toBe(`${prodAdmin}/`);
    expect(homeOf(byKey('GET /api/auth/customer/callback'), devConfig).href).toBe('https://portal.dev.mspfleetservice.com/');
    expect(homeOf(byKey('GET /api/receipts/{receiptId}/file'), prodConfig).href).toBe(`${prodPortal}/`);
    for (const route of navigationRoutes) {
      expect(homeOf(route, prodConfig).href.startsWith(`${prodSite}/`)).toBe(false);
    }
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
    const event = request(me, goodHeaders(prodPortal));
    const response = await wrapHandler(handler, { origins: prodConfig, logger, clock })(event);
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
    const response = await wrapHandler(handler, { origins: prodConfig, logger, clock })(request(me, goodHeaders(prodPortal)));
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
    const response = await wrapHandler(handler, { origins: prodConfig, logger, clock })(request(me, goodHeaders(prodPortal)));
    expect(response.headers).toEqual({ 'Content-Type': JSON_CONTENT_TYPE, ...SECURITY_HEADERS });
  });

  it('sets the security headers on an answer that has no headers object', async () => {
    const { clock, logger } = collector();
    const handler = async (): Promise<HttpResponse> => ({ statusCode: 204 }) as HttpResponse;
    const response = await wrapHandler(handler, { origins: prodConfig, logger, clock })(request(me, goodHeaders(prodPortal)));
    expect(response).toEqual({ statusCode: 204, headers: { ...SECURITY_HEADERS } });
  });

  it('logs the route template, never the filled-in path, and leaves out values it cannot log', async () => {
    const { clock, logger, parsed } = collector();
    const event = request(file, {}, {
      rawPath: '/api/receipts/3c2b1a09-8f7e-4d6c-9b5a-4e3d2c1b0a99/file',
      requestContext: { requestId: `id ${seededEmail}`, http: { method: 'GET', path: '/x', sourceIp: seededEmail } },
    });
    await wrapHandler(async () => redirect(303, appPage(prodConfig, 'customer', '/', { error: 'file' }), prodConfig), { origins: prodConfig, logger, clock })(
      event,
    );
    expect(parsed()).toEqual([{ level: 'info', event: 'request', route: file, status: 303, latencyMs: 0 }]);
  });

  it('logs no route for a request outside the table', async () => {
    const { clock, logger, parsed } = collector();
    await wrapHandler(async () => errorResponse(apiError('not_found')), { origins: prodConfig, logger, clock })(
      request('GET /api/nothing', goodHeaders(prodPortal)),
    );
    expect(parsed()[0]).not.toHaveProperty('route');
    expect(parsed()[0]).toMatchObject({ level: 'info', status: 404 });
  });

  describe('the catch-all routes', () => {
    /** An event with this routeKey and method and none of the CSRF headers: no Origin, no X-Portal-Request. */
    const bare = (key: string, method = 'GET'): HttpEvent => ({ ...request(`${method} /api/no-such`), routeKey: key });

    it.each([
      '$default',
      'OPTIONS /{proxy+}',
      'ANY /{proxy+}',
      'TRACE /{proxy+}',
      'get /{proxy+}',
      'Get /{proxy+}',
      'GET /{proxy+} ',
      ' GET /{proxy+}',
      'GET  /{proxy+}',
      'GET /{proxy}',
      'GET /{proxy+}/x',
      'GET /api/{proxy+}',
      'GET /api/no-such',
      'GET',
      '/{proxy+}',
      '',
    ])('gives the routeKey %j the checks of every other request: 400 bad_request, and the handler is not called', async (key) => {
      for (const method of ['GET', 'OPTIONS']) {
        const { clock, logger, parsed } = collector();
        const handler = vi.fn(async () => errorResponse(apiError('not_found')));
        const response = await wrapHandler(handler, { origins: prodConfig, logger, clock })(bare(key, method));
        expect(response.statusCode).toBe(400);
        expect(JSON.parse(response.body as string)).toEqual({ error: { code: 'bad_request', message: 'The request could not be read.' } });
        expect(handler).not.toHaveBeenCalled();
        expect(parsed()).toHaveLength(1);
        expect(parsed()[0]).not.toHaveProperty('route');
      }
    });

    it.each(CATCH_ALL_ROUTE_KEYS)('passes a request whose routeKey is exactly %s to the handler without the checks, and logs that routeKey', async (key) => {
      const { clock, logger, parsed } = collector();
      const handler = vi.fn(async () => errorResponse(apiError('not_found')));
      const event = bare(key, key.split(' ')[0]);
      const response = await wrapHandler(handler, { origins: prodConfig, logger, clock })(event);
      expect(handler).toHaveBeenCalledWith(event);
      expect(response.statusCode).toBe(404);
      expectSecurityHeaders(response);
      expect(parsed()).toEqual([
        { level: 'info', event: 'request', requestId: 'JKJaXmPLvHcESHA=', route: key, status: 404, latencyMs: 0, viewerIp: '203.0.113.7' },
      ]);
    });

    it.each(['OPTIONS', 'options', 'HEAD', 'POST'])('has no answer of its own for a catch-all request of the method %s: the handler answers it', async (method) => {
      const { clock, logger, parsed } = collector();
      const handler = vi.fn(async () => errorResponse(apiError('not_found')));
      const response = await wrapHandler(handler, { origins: prodConfig, logger, clock })(bare('GET /{proxy+}', method));
      expect(handler).toHaveBeenCalledOnce();
      expect(response.statusCode).toBe(404);
      expect(JSON.parse(response.body as string)).toEqual({ error: { code: 'not_found', message: 'This item was not found.' } });
      expect(parsed()[0]).toMatchObject({ route: 'GET /{proxy+}', status: 404 });
    });

    it('logs the routeKey, never the path, of a catch-all request whose handler fails', async () => {
      const { clock, logger, parsed } = collector();
      const response = await wrapHandler(throwing(new RangeError('x')), { origins: prodConfig, logger, clock })({
        ...bare('DELETE /{proxy+}', 'DELETE'),
        rawPath: '/api/quokka-ledger',
      });
      expect(response.statusCode).toBe(500);
      expect(response.headers['Content-Type']).toBe(JSON_CONTENT_TYPE);
      expect(parsed().map((line) => line.route)).toEqual([undefined, 'DELETE /{proxy+}']);
      expect(JSON.stringify(parsed())).not.toContain('quokka');
    });

    it('runs the checks for an OPTIONS request on a route of the table, and the handler of a route that passes them', async () => {
      const { clock, logger } = collector();
      const handler = vi.fn(async () => noContent());
      const wrapped = wrapHandler(handler, { origins: prodConfig, logger, clock });
      const event = (headers: Record<string, string>): HttpEvent => ({ ...request(me, headers), requestContext: { ...request(me).requestContext, http: { method: 'OPTIONS', path: '/api/me', sourceIp: '203.0.113.7' } } });
      expect((await wrapped(event({}))).statusCode).toBe(400);
      expect(handler).not.toHaveBeenCalled();
      expect((await wrapped(event(goodHeaders(prodPortal)))).statusCode).toBe(204);
      expect(handler).toHaveBeenCalledOnce();
    });
  });

  it('adds 1 to ServerErrors once for a 5xx answer the handler returns', async () => {
    const { clock, logger, parsed } = collector(1_800_000_000_500);
    const response = await wrapHandler(async () => errorResponse(apiError('partial_create')), { origins: prodConfig, logger, clock })(
      request('POST /api/admin/customers', goodHeaders(prodAdmin)),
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
      const response = await wrapHandler(throwing(error), { origins: prodConfig, logger, clock })(request(me, goodHeaders(prodPortal)));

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
        const response = await wrapHandler(throwing(new Error(seededEmail)), { origins: devConfig, logger, clock })(request(routeKey(route)));
        expect(response.statusCode).toBe(500);
        expect(response.headers['Content-Type']).toBe(HTML_CONTENT_TYPE);
        expect(response.body).toContain(SERVER_ERROR_MESSAGE);
        expect(response.body).toContain(`href="${homeOf(route, devConfig).href}"`);
        expect(response.body).not.toContain(seededEmail);
        expectSecurityHeaders(response);
        expect(parsed()[0]).toMatchObject({ errorCode: 'unhandled', errorName: 'Error', ServerErrors: 1 });
      }
    });

    it('answers 502 upstream_error for a Cognito or S3 failure, the same way', async () => {
      const fetchCase = collector();
      const failure = new UpstreamError('InternalErrorException');
      const fetchResponse = await wrapHandler(throwing(failure), { origins: prodConfig, logger: fetchCase.logger, clock: fetchCase.clock })(
        request('GET /api/admin/customers', goodHeaders(prodAdmin)),
      );
      expect(fetchResponse.statusCode).toBe(502);
      expect(JSON.parse(fetchResponse.body as string)).toEqual({
        error: { code: 'upstream_error', message: 'A service the site depends on did not answer. Try again in a few minutes.' },
      });
      expect(fetchCase.parsed()[0]).toMatchObject({ level: 'error', errorCode: 'upstream_error', errorName: 'InternalErrorException', ServerErrors: 1 });
      expect(fetchCase.parsed().filter((line) => 'ServerErrors' in line)).toHaveLength(1);

      const navigationCase = collector();
      const page = await wrapHandler(throwing(failure), { origins: prodConfig, logger: navigationCase.logger, clock: navigationCase.clock })(
        request('GET /api/admin/customers/{customerId}/receipts/{receiptId}/file'),
      );
      expect(page.statusCode).toBe(502);
      expect(page.headers['Content-Type']).toBe(HTML_CONTENT_TYPE);
      expect(page.body).toContain(`href="${prodAdmin}/"`);
      expect(page.body).toContain('Go to the customer list');
    });

    it('answers JSON for a request outside the table', async () => {
      const { clock, logger } = collector();
      const response = await wrapHandler(throwing(new RangeError('x')), { origins: prodConfig, logger, clock })(
        request('$default', goodHeaders(prodPortal)),
      );
      expect(response.statusCode).toBe(500);
      expect(response.headers['Content-Type']).toBe(JSON_CONTENT_TYPE);
    });

    it('names a thrown value that is not an Error', async () => {
      const { clock, logger, parsed } = collector();
      await wrapHandler(throwing(seededEmail), { origins: prodConfig, logger, clock })(request(me, goodHeaders(prodPortal)));
      expect(parsed()[0]).toMatchObject({ errorCode: 'unhandled', errorName: 'Error' });
      expect(JSON.stringify(parsed())).not.toContain(seededEmail);
    });

    it('answers 502 for an UpstreamError whose cause name is not an identifier, and logs it as Error', async () => {
      const { clock, logger, lines, parsed } = collector();
      const response = await wrapHandler(throwing(new UpstreamError('not a name!')), { origins: prodConfig, logger, clock })(
        request('GET /api/admin/customers', goodHeaders(prodAdmin)),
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
      const response = await wrapHandler(handler, { origins: prodConfig, logger, clock })(request(me, goodHeaders(prodPortal)));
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
      const response = await wrapHandler(handler, { origins: prodConfig, logger, clock })(request('GET /api/auth/customer/login'));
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
      const response = await wrapHandler(throwing(new Error(seededEmail)), { origins: prodConfig, logger, clock })(request(me, goodHeaders(prodPortal)));
      expect(response.statusCode).toBe(500);
      expectSecurityHeaders(response);
      expect(parsed()[0]).toMatchObject({ level: 'error', errorCode: 'log_failed', ServerErrors: 1 });
      expect(parsed()[1]).toMatchObject({ event: 'request', status: 500 });
      expect(parsed().filter((line) => 'ServerErrors' in line)).toHaveLength(1);
    });

    it('writes log_failed with the metric in place of a refused 5xx request line', async () => {
      const { clock, logger, parsed } = refusing((fields) => fields.event === 'request');
      const response = await wrapHandler(async () => errorResponse(apiError('partial_create')), { origins: prodConfig, logger, clock })(
        request('POST /api/admin/customers', goodHeaders(prodAdmin)),
      );
      expect(response.statusCode).toBe(500);
      expect(parsed()).toEqual([{ level: 'error', errorCode: 'log_failed', ...serverErrorMetric(clock.now()) }]);
    });

    it('writes log_failed without the metric in place of a refused 2xx request line', async () => {
      const { clock, logger, parsed } = refusing((fields) => fields.event === 'request');
      const response = await wrapHandler(async () => noContent(), { origins: prodConfig, logger, clock })(request(me, goodHeaders(prodPortal)));
      expect(response.statusCode).toBe(204);
      expect(parsed()).toEqual([{ level: 'error', errorCode: 'log_failed' }]);
    });

    it('still answers when the writer itself fails', async () => {
      const clock = manualClock(1_800_000_000_000);
      const logger = createLogger(() => {
        throw new Error('EPIPE');
      }, clock);
      const thrown = await wrapHandler(throwing(new Error(seededEmail)), { origins: prodConfig, logger, clock })(request(me, goodHeaders(prodPortal)));
      expect(thrown.statusCode).toBe(500);
      expectSecurityHeaders(thrown);
      const passed = await wrapHandler(async () => noContent(), { origins: prodConfig, logger, clock })(request(me, goodHeaders(prodPortal)));
      expect(passed.statusCode).toBe(204);
    });
  });

  it('logs to standard output and reads the system clock by default', async () => {
    const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const response = await wrapHandler(async () => noContent(), { origins: prodConfig })(request(me, goodHeaders(prodPortal)));
    expect(response.statusCode).toBe(204);
    expect(write).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(write.mock.calls[0][0]))).toMatchObject({ event: 'request', status: 204 });
  });
});
