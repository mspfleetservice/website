/**
 * The shared router (section 4.1 of the specification): dispatch on the
 * routeKey, the route table check when a function starts, the query rule,
 * the audit line, the receipt key rule and the lazily built routers.
 */
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { audit, createRouter, lazyRouter, liveDeps, mayPresign, type RouteHandler, type RouterDeps } from '../../src/handlers/router.ts';
import { systemClock } from '../../src/lib/clock.ts';
import { json, type HttpEvent } from '../../src/lib/http.ts';
import { createLogger, logger } from '../../src/lib/log.ts';
import { routeKey, routesOf } from '../../src/routes.ts';
import { testConfig } from '../fixtures/fake-provider.ts';
import { bodyOf, createWorld, errorCodeOf, route } from './harness.ts';

/** A handler that answers 200 with what it was given. */
const echo = (query: string[] = []): RouteHandler => ({
  query,
  async handle(request) {
    return json(200, { route: routeKey(request.route), query: request.query, session: request.session?.role ?? null });
  },
});

/** A table of echo handlers for every route of the customer function. */
const customerTable = () => Object.fromEntries(routesOf('customer').map((each) => [routeKey(each), echo(['disposition'])]));

async function deps(): Promise<RouterDeps> {
  const w = await createWorld();
  return { config: w.config, store: w.store, clock: w.clock, logger: w.logger };
}

/** An event for a routeKey, as API Gateway sends it. */
function eventFor(key: string, extra: Partial<HttpEvent> = {}): HttpEvent {
  return {
    routeKey: key,
    rawPath: '/api/x',
    rawQueryString: '',
    requestContext: { requestId: 'req-1', http: { method: 'GET', path: '/api/x', sourceIp: '203.0.113.24' } },
    isBase64Encoded: false,
    ...extra,
  };
}

describe('createRouter', () => {
  it('refuses a table without a handler for one of the function’s routes', async () => {
    const table = customerTable();
    delete table['GET /api/receipts'];
    expect(() => createRouter('customer', table, {} as RouterDeps)).toThrow(new TypeError('The customer function has no handler for GET /api/receipts.'));
  });

  it('refuses a handler for a route of another function', async () => {
    const table = { ...customerTable(), 'GET /api/me': echo() };
    expect(() => createRouter('customer', table, {} as RouterDeps)).toThrow(new TypeError('GET /api/me is not a route of the customer function.'));
  });

  it.each([
    ['a routeKey no route has', 'GET /api/receipts/all'],
    ['the route of another function', 'GET /api/me'],
    ['the $default route', '$default'],
    ['the catch-all route of GET', 'GET /{proxy+}'],
    ['the catch-all route of HEAD', 'HEAD /{proxy+}'],
  ])('answers %s with 404 not_found and reads nothing', async (_name, key) => {
    const d = await deps();
    const response = await createRouter('customer', customerTable(), d)(eventFor(key));
    expect(response.statusCode).toBe(404);
    expect(errorCodeOf(response)).toBe('not_found');
    expect((d.store as unknown as { calls: unknown[] }).calls).toEqual([]);
  });

  it('runs the session check before the handler, and passes the session it found', async () => {
    const w = await createWorld();
    const router = createRouter('customer', customerTable(), w);
    const signedOut = await router(eventFor('GET /api/receipts'));
    expect(signedOut.statusCode).toBe(401);
    const signedIn = await router(w.event('GET /api/receipts', { session: w.sessions.S_A }));
    expect(bodyOf(signedIn)).toEqual({ route: 'GET /api/receipts', query: {}, session: 'customer' });
  });

  it.each([
    ['an unknown parameter', 'disposition=inline&x=1'],
    ['a parameter given twice', 'disposition=inline&disposition=attachment'],
  ])('answers %s with 400 bad_request before the handler', async (_name, rawQueryString) => {
    const w = await createWorld();
    const router = createRouter('customer', customerTable(), w);
    const response = await router(w.event(route('GET /api/receipts/{receiptId}/file'), { session: w.sessions.S_A, query: rawQueryString }));
    expect(response.statusCode).toBe(400);
    expect(errorCodeOf(response)).toBe('bad_request');
  });

  it('passes the listed parameters to the handler', async () => {
    const w = await createWorld();
    const router = createRouter('customer', customerTable(), w);
    const response = await router(w.event(route('GET /api/receipts/{receiptId}/file'), { session: w.sessions.S_A, query: 'disposition=attachment' }));
    expect((bodyOf(response) as { query: object }).query).toEqual({ disposition: 'attachment' });
  });
});

describe('mayPresign', () => {
  const customerId = randomUUID();
  const receiptId = randomUUID();

  it('allows exactly receipts/{customerId}/{receiptId}.pdf', () => {
    expect(mayPresign({ receiptId, s3Key: `receipts/${customerId}/${receiptId}.pdf` }, customerId)).toBe(true);
  });

  it.each([
    ['another customer’s key', `receipts/${randomUUID()}/${receiptId}.pdf`],
    ['another receipt’s key under the prefix', `receipts/${customerId}/${randomUUID()}.pdf`],
    ['a key that climbs out of the prefix', `receipts/${customerId}/../${randomUUID()}/${receiptId}.pdf`],
    ['a key outside receipts/', `${customerId}/${receiptId}.pdf`],
  ])('refuses %s', (_name, s3Key) => {
    expect(mayPresign({ receiptId, s3Key }, customerId)).toBe(false);
  });
});

describe('audit', () => {
  const request = (requestId: string) => ({ event: eventFor('GET /api/me', { requestContext: { requestId, http: { method: 'GET', path: '/api/me', sourceIp: '203.0.113.24' } } }), route: route('GET /api/me') });

  it('writes the event, the request’s ID, route template and IP, and the details', () => {
    const lines: string[] = [];
    const sub = randomUUID();
    audit(createLogger((line) => lines.push(line), { now: () => 0 }), request('JKJaXmPLvHcESHA='), 'signout', 'info', { role: 'admin', actorSub: sub });
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]!)).toMatchObject({
      level: 'info',
      event: 'signout',
      requestId: 'JKJaXmPLvHcESHA=',
      route: 'GET /api/me',
      viewerIp: '203.0.113.24',
      role: 'admin',
      actorSub: sub,
    });
  });

  it('leaves out a value the logger would refuse, and an absent detail, and keeps the line', () => {
    const lines: string[] = [];
    audit(createLogger((line) => lines.push(line), { now: () => 0 }), request('not a request id'), 'receipt_add', 'info', {
      customerId: randomUUID(),
      receiptId: undefined,
    });
    const line = JSON.parse(lines[0]!) as Record<string, unknown>;
    expect(line).not.toHaveProperty('requestId');
    expect(line).not.toHaveProperty('receiptId');
    expect(line.event).toBe('receipt_add');
  });

  it('never fails the request when the writer fails', () => {
    const failing = createLogger(() => {
      throw new Error('The log stream is closed.');
    });
    expect(() => audit(failing, request('req-2'), 'signin_fail', 'warn', { role: 'customer', errorCode: 'state_mismatch' })).not.toThrow();
  });
});

describe('liveDeps and lazyRouter', () => {
  it('liveDeps holds the configuration, a DynamoDB store, the system clock and the standard logger', () => {
    const config = testConfig();
    const live = liveDeps(config);
    expect(live.config).toBe(config);
    expect(live.clock).toBe(systemClock);
    expect(live.logger).toBe(logger);
    expect(live.store.constructor.name).toBe('DynamoDbStore');
  });

  it('lazyRouter builds the router on the first request only', async () => {
    let builds = 0;
    const handler = lazyRouter(() => {
      builds += 1;
      return async () => json(200, { builds });
    });
    expect(builds).toBe(0);
    await handler(eventFor('GET /api/me'));
    const second = await handler(eventFor('GET /api/me'));
    expect(builds).toBe(1);
    expect(bodyOf(second)).toEqual({ builds: 1 });
  });
});
