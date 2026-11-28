/**
 * The HTTP API's six catch-all routes, `GET /{proxy+}` and the same for
 * `POST`, `PUT`, `PATCH`, `DELETE` and `HEAD`: every request of those methods
 * that matches no route of `api/src/routes.ts` reaches the function routes.ts
 * names for them with the routeKey of its method, because API Gateway picks
 * a full match before a greedy match
 * (https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-develop-routes.html).
 * It gets the same 404 `not_found`, with the same body and the same headers,
 * as a session on a route of the other role (D23): the error shape of the
 * contract, the security headers and `Cache-Control: no-store`, which the
 * OWASP REST Security Cheat Sheet asks of "all API responses that may be
 * consumed by browser clients"
 * (https://cheatsheetseries.owasp.org/cheatsheets/REST_Security_Cheat_Sheet.html#security-headers).
 *
 * No route has the method `OPTIONS`, so API Gateway answers every CORS
 * preflight itself and none reaches a function
 * (https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-cors.html).
 * The function has no answer of its own for `OPTIONS`: it answers it like
 * any other method it does not serve.
 *
 * The request runs through the real router inside the real `wrapHandler`. It
 * reads no header, cookie, path parameter, query or body, touches no fake,
 * and logs one request line whose route is the routeKey, a template, never
 * the path or the query.
 */
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { JSON_CONTENT_TYPE, SECURITY_HEADERS, SESSION_COOKIES, appOrigin, type HttpEvent, type HttpResponse } from '../../src/lib/http.ts';
import {
  CATCH_ALL_FUNCTION,
  CATCH_ALL_METHODS,
  CATCH_ALL_PATH,
  CATCH_ALL_ROUTE_KEYS,
  routes,
  type RouteFunction,
} from '../../src/routes.ts';
import { testConfig } from '../fixtures/fake-provider.ts';
import { createWorld, errorCodeOf, forgedSession, type World } from './harness.ts';

const RECEIPT_ID = '6f1d2c3b-4a59-4e8d-9c7b-1a2b3c4d5e6f';
const CUSTOMER_ID = '2b3c4d5e-6f70-4182-a3b4-c5d6e7f80912';

/** A route path with each parameter filled in, as a browser asks for it. */
const filled = (path: string): string => path.replace('{receiptId}', RECEIPT_ID).replace('{customerId}', CUSTOMER_ID);

/** The catch-all routeKey of a method, as API Gateway writes it into the event. */
const keyOf = (method: string): string => `${method} ${CATCH_ALL_PATH}`;

/**
 * Paths no route has: unknown, near misses of a route, and outside `/api`.
 * The root `/` is not here: whether `/{proxy+}` matches it is not
 * documented, so it is a live check on the deployed API.
 */
const UNKNOWN_PATHS: readonly [string, string][] = [
  ['an unknown path', '/api/no-such'],
  ['the API prefix alone', '/api'],
  ['a path one segment longer than GET /api/me', '/api/me/extra'],
  ['a route path with a trailing slash', '/api/me/'],
  ['a route path in other letter case', '/API/ME'],
  ['a path one segment longer than a file route', filled('/api/receipts/{receiptId}/file/extra')],
  ['a path one segment shorter than the customer login', '/api/auth/customer'],
  ['a path one segment shorter than a file route', filled('/api/receipts/{receiptId}')],
  ['the path template itself', '/{proxy+}'],
  ['a path outside /api', '/robots.txt'],
];

/** Each route path with every catch-all method no route of that path has. */
const WRONG_METHODS: readonly [string, string][] = [...new Set(routes.map((route) => route.path))].flatMap((path) =>
  CATCH_ALL_METHODS.filter((method) => !routes.some((route) => route.path === path && route.method === method)).map(
    (method): [string, string] => [method, filled(path)],
  ),
);

/** What a request may carry besides its method and path. */
interface Carried {
  headers?: Record<string, string>;
  cookies?: string[];
  query?: string;
  body?: string;
  isBase64Encoded?: boolean;
}

/**
 * The event API Gateway sends for a request that took the catch-all route of
 * its method (payload format 2.0), and the names of the event's parts the
 * function read: a getter records each read of a header, a cookie, the path,
 * the path parameters, the query or the body. `routeKey` sets another
 * routeKey than the method's own.
 */
function catchAllEvent(method: string, path: string, carried: Carried = {}, routeKey = keyOf(method)): { event: HttpEvent; reads: string[] } {
  const reads: string[] = [];
  const event = {
    routeKey,
    requestContext: { requestId: 'req-catch-all', http: { method, path, sourceIp: '203.0.113.24' } },
  } as HttpEvent;
  const parts: Record<string, unknown> = {
    rawPath: path,
    rawQueryString: carried.query ?? '',
    headers: carried.headers ?? {},
    cookies: carried.cookies,
    pathParameters: { proxy: path.slice(1) },
    body: carried.body,
    isBase64Encoded: carried.isBase64Encoded ?? false,
  };
  for (const [name, value] of Object.entries(parts)) {
    Object.defineProperty(event, name, {
      enumerable: true,
      get: () => {
        reads.push(name);
        return value;
      },
    });
  }
  return { event, reads };
}

/** The calls every fake and the store recorded. */
function recordedCalls(w: World): Record<string, readonly unknown[]> {
  return {
    store: w.store.calls,
    files: w.filesCalls,
    bucket: w.bucket.requests,
    customerPool: w.pool.calls,
    managedLogin: w.provider.tokenRequests,
    appClients: w.providerCognito.calls,
  };
}

const NO_CALLS = { store: [], files: [], bucket: [], customerPool: [], managedLogin: [], appClients: [] };

let w: World;
/** The answer a customer session gets on an admin route (AZ4): the 404 of D23. */
let wrongRole: HttpResponse;

/** The 404 every request that matches no route gets: byte for byte the answer of a wrong role. */
function expectNotFound(response: HttpResponse): void {
  expect(response.statusCode).toBe(404);
  expect(errorCodeOf(response)).toBe('not_found');
  expect(response.headers).toEqual({ 'Content-Type': JSON_CONTENT_TYPE, ...SECURITY_HEADERS });
  expect(response.headers['Cache-Control']).toBe('no-store');
  expect(response).not.toHaveProperty('cookies');
  expect(response).toEqual(wrongRole);
}

beforeAll(async () => {
  w = await createWorld();
  wrongRole = await w.call('GET /api/admin/customers', { session: w.sessions.S_A });
});

beforeEach(() => {
  w.store.clearCalls();
  for (const calls of Object.values(recordedCalls(w))) (calls as unknown[]).length = 0;
  w.lines.length = 0;
});

describe('the catch-all routes', () => {
  const take = (event: HttpEvent): Promise<HttpResponse> => w.handlers[CATCH_ALL_FUNCTION](event);

  it('are answered by the auth function, and the answer they share is the 404 of a wrong role', () => {
    expect(CATCH_ALL_FUNCTION).toBe('auth');
    expect(wrongRole.statusCode).toBe(404);
    expect(errorCodeOf(wrongRole)).toBe('not_found');
    expect(CATCH_ALL_ROUTE_KEYS).toEqual(CATCH_ALL_METHODS.map(keyOf));
  });

  describe.each(UNKNOWN_PATHS)('on %s', (_what, path) => {
    it.each(CATCH_ALL_METHODS)('answers %s with 404 not_found, every header and no-store, and reads nothing', async (method) => {
      const { event, reads } = catchAllEvent(method, path);
      expectNotFound(await take(event));
      expect(reads).toEqual([]);
      expect(recordedCalls(w)).toEqual(NO_CALLS);
    });
  });

  it.each(WRONG_METHODS)('answers %s on the path of a route with 404 not_found, and reads nothing', async (method, path) => {
    const { event, reads } = catchAllEvent(method, path);
    expectNotFound(await take(event));
    expect(reads).toEqual([]);
    expect(recordedCalls(w)).toEqual(NO_CALLS);
  });

  it('covers every catch-all method that some route path lacks', () => {
    expect(WRONG_METHODS).toContainEqual(['PUT', '/api/me']);
    expect(WRONG_METHODS).toContainEqual(['HEAD', '/api/me']);
    expect(WRONG_METHODS).toContainEqual(['GET', '/api/auth/logout']);
    expect(WRONG_METHODS).toContainEqual(['DELETE', '/api/receipts']);
    expect(WRONG_METHODS).toContainEqual(['PATCH', filled('/api/admin/customers/{customerId}/receipts')]);
    expect(WRONG_METHODS).not.toContainEqual(['GET', '/api/me']);
    expect(WRONG_METHODS.map(([method]) => method)).not.toContain('OPTIONS');
  });

  it.each<[string, Carried]>([
    ['no header at all', {}],
    ['the CSRF headers of the customer app', { headers: { 'x-portal-request': '1', origin: testConfig().portalOrigin, 'sec-fetch-site': 'same-site' } }],
    ['a foreign Origin', { headers: { origin: 'https://attacker.example', 'sec-fetch-site': 'cross-site' } }],
    ['a forged session cookie', { cookies: [`${SESSION_COOKIES.customer}=${forgedSession()}`] }],
    ['a query string', { query: 'disposition=inline&next=%2Fapi%2Fme' }],
    ['a JSON body', { headers: { 'content-type': 'application/json' }, body: '{"companyName":"Juniper Freight Sample"}' }],
    ['a base64 body that is no PDF', { headers: { 'content-type': 'application/pdf' }, body: 'bm90IGEgUERG', isBase64Encoded: true }],
  ])('answers the same whatever the request carries: %s', async (_what, carried) => {
    const { event, reads } = catchAllEvent('PUT', '/api/admin/customers/upload', carried);
    expectNotFound(await take(event));
    expect(reads).toEqual([]);
    expect(recordedCalls(w)).toEqual(NO_CALLS);
  });

  it('answers the same with the valid sessions of a customer and an administrator, and looks neither up', async () => {
    const cookies = [`${SESSION_COOKIES.customer}=${w.sessions.S_A}`, `${SESSION_COOKIES.admin}=${w.sessions.S_D}`];
    for (const app of ['customer', 'admin'] as const) {
      const headers = { 'x-portal-request': '1', origin: appOrigin(w.config, app), 'sec-fetch-site': 'same-site' };
      const { event, reads } = catchAllEvent('GET', '/api/admin', { headers, cookies });
      expectNotFound(await take(event));
      expect(reads).toEqual([]);
    }
    expect(recordedCalls(w)).toEqual(NO_CALLS);
  });

  it.each(CATCH_ALL_METHODS)('logs one request line for %s whose route is the routeKey, with no part of the path or the query', async (method) => {
    const { event } = catchAllEvent(method, '/api/quokka-ledger/walrus-7f3a', {
      query: 'kestrel=marmot',
      cookies: [`${SESSION_COOKIES.admin}=${w.sessions.S_D}`],
    });
    await take(event);
    expect(w.lines.map((line) => JSON.parse(line) as unknown)).toEqual([
      { level: 'info', event: 'request', requestId: 'req-catch-all', route: keyOf(method), status: 404, latencyMs: 0, viewerIp: '203.0.113.24' },
    ]);
    for (const part of ['quokka-ledger', 'walrus-7f3a', 'kestrel', 'marmot', w.sessions.S_D]) {
      expect(w.lines.join('\n')).not.toContain(part);
    }
  });

  it('has no answer of its own for OPTIONS: a catch-all request of that method gets the same 404', async () => {
    const headers = {
      origin: appOrigin(w.config, 'customer'),
      'access-control-request-method': 'GET',
      'access-control-request-headers': 'content-type,x-portal-request',
    };
    for (const key of CATCH_ALL_ROUTE_KEYS) {
      const { event, reads } = catchAllEvent('OPTIONS', '/api/me', { headers }, key);
      expectNotFound(await take(event));
      expect(reads).toEqual([]);
    }
    expect(recordedCalls(w)).toEqual(NO_CALLS);
  });

  it.each(['OPTIONS /{proxy+}', 'ANY /{proxy+}', '$default'])(
    'gives the routeKey %s, which no deployed route has, the checks of any routeKey no route has: 400 bad_request without them',
    async (key) => {
      const { event } = catchAllEvent('OPTIONS', '/api/no-such', {}, key);
      const response = await take(event);
      expect(response.statusCode).toBe(400);
      expect(errorCodeOf(response)).toBe('bad_request');
      expect(response.headers).toEqual({ 'Content-Type': JSON_CONTENT_TYPE, ...SECURITY_HEADERS });
      expect(recordedCalls(w)).toEqual(NO_CALLS);
      expect(w.lines.map((line) => JSON.parse(line) as Record<string, unknown>)[0]).not.toHaveProperty('route');
    },
  );

  it.each<RouteFunction>(['customer', 'admin'])('gets the same answer from the %s function, so a misrouted request reads nothing either', async (fn) => {
    for (const method of CATCH_ALL_METHODS) {
      const { event, reads } = catchAllEvent(method, '/api/no-such');
      expectNotFound(await w.handlers[fn](event));
      expect(reads).toEqual([]);
    }
    expect(recordedCalls(w)).toEqual(NO_CALLS);
  });
});
