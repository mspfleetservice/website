/**
 * The authorization tests of section 9.2 of the specification, AZ1 to
 * AZ19, against the real routers inside the real `wrapHandler`, with the
 * in-memory store and the fakes of S3, Cognito and managed login. Every
 * "every route" row loops over `api/src/routes.ts`, so a new route is tested
 * without editing this file. The harness fails any test whose response
 * redirects to a host other than the site, a login domain or the bucket.
 */
import { describe, expect, it } from 'vitest';
import { isoUtc } from '../../src/lib/clock.ts';
import { SESSION_COOKIE } from '../../src/lib/http.ts';
import { routeKey, routes, type Route } from '../../src/routes.ts';
import { testConfig } from '../fixtures/fake-provider.ts';
import {
  allLogLines,
  bodyOf,
  createWorld,
  errorCodeOf,
  forgedSession,
  locationOf,
  NEW_CUSTOMER,
  PDF,
  sensitiveValues,
  type RequestOptions,
  type World,
} from './harness.ts';

/** True when the world's Cognito, S3 and store saw no write; the store's reads are allowed. */
function noWrites(w: World): void {
  expect(w.store.writeCalls()).toEqual([]);
  expect(w.bucket.requests).toEqual([]);
  expect(w.pool.calls).toEqual([]);
  expect(w.filesCalls).toEqual([]);
}

const site = 'https://dev.mspfleetservice.com';

/** The same request with one query parameter no route lists added, which the router would answer 400 `bad_request`. */
const withUnknownParameter = (options: RequestOptions): RequestOptions => ({
  ...options,
  query: options.query === undefined || options.query === '' ? 'x=1' : `${options.query}&x=1`,
});

describe('AZ1: GET /api/receipts as S_A', () => {
  it('answers only RA; nothing of B appears', async () => {
    const w = await createWorld();
    const response = await w.call('GET /api/receipts', { session: w.sessions.S_A });
    expect(response.statusCode).toBe(200);
    expect(bodyOf(response)).toEqual({
      receipts: [{ id: w.A.receipt.receiptId, title: w.A.receipt.title, date: w.A.receipt.receiptDate, sizeBytes: w.A.receipt.sizeBytes }],
    });
    for (const value of [w.B.receipt.receiptId, w.B.receipt.title, w.B.profile.customerId, w.B.profile.companyName]) {
      expect(response.body).not.toContain(value);
    }
    expect(w.store.calls.filter((call) => call.method === 'listReceipts').map((call) => call.args)).toEqual([[w.A.profile.customerId]]);
  });
});

describe('AZ2 and AZ3: B’s receipt on the customer file route as S_A', () => {
  it('AZ2: 303 to the portal notice, and the presigner is not called', async () => {
    const w = await createWorld();
    const response = await w.call('GET /api/receipts/{receiptId}/file', {
      session: w.sessions.S_A,
      pathParameters: { receiptId: w.B.receipt.receiptId },
    });
    expect(response.statusCode).toBe(303);
    expect(locationOf(response)).toBe(`${site}/portal/?error=file`);
    expect(w.filesCalls).toEqual([]);
    expect(w.bucket.requests).toEqual([]);
  });

  it('AZ3: answers byte for byte what a random unknown ID gets', async () => {
    const w = await createWorld();
    const ask = (receiptId: string) =>
      w.call('GET /api/receipts/{receiptId}/file', { session: w.sessions.S_A, pathParameters: { receiptId } });
    const other = await ask(w.B.receipt.receiptId);
    const unknown = await ask(crypto.randomUUID());
    expect(JSON.stringify(other)).toBe(JSON.stringify(unknown));
    expect(w.filesCalls).toEqual([]);
  });
});

describe('AZ4: every route with role admin, as S_A', () => {
  const adminRoutes = routes.filter((route) => route.role === 'admin');

  it('covers every admin route of the table', () => {
    expect(adminRoutes.length).toBeGreaterThan(0);
    expect(adminRoutes.every((route) => route.function === 'admin')).toBe(true);
  });

  it.each(adminRoutes.map((route) => [routeKey(route), route] as const))('%s answers 404 not_found and writes nothing', async (_key, route: Route) => {
    const w = await createWorld();
    const response = await w.call(route, w.validRequest(route, w.sessions.S_A));
    expect(response.statusCode).toBe(404);
    expect(errorCodeOf(response)).toBe('not_found');
    expect(response.headers.Location).toBeUndefined();
    noWrites(w);
    // No read beyond the session check either (section 4.4, "Rule for every route below").
    expect(w.store.calls.map((call) => call.method)).toEqual(['getSession']);
    expect(w.hasSession(w.sessions.S_A)).toBe(true);
  });

  it.each(adminRoutes.map((route) => [routeKey(route), route] as const))(
    '%s with an unknown query parameter still answers 404 not_found: the role is checked before the query',
    async (_key, route: Route) => {
      const w = await createWorld();
      const response = await w.call(route, withUnknownParameter(w.validRequest(route, w.sessions.S_A)));
      expect(response.statusCode).toBe(404);
      expect(errorCodeOf(response)).toBe('not_found');
      noWrites(w);
      expect(w.store.calls.map((call) => call.method)).toEqual(['getSession']);
    },
  );

  it('AC11: the admin file link of B’s receipt, opened as A, is 404 with no PDF, and a console fetch of the customer list is 404', async () => {
    const w = await createWorld();
    const file = await w.call('GET /api/admin/customers/{customerId}/receipts/{receiptId}/file', {
      session: w.sessions.S_A,
      pathParameters: { customerId: w.B.profile.customerId, receiptId: w.B.receipt.receiptId },
    });
    expect(file.statusCode).toBe(404);
    expect(errorCodeOf(file)).toBe('not_found');
    const list = await w.call('GET /api/admin/customers', { session: w.sessions.S_A });
    expect(list.statusCode).toBe(404);
    expect(list.body).not.toContain(w.B.profile.email);
    noWrites(w);
  });
});

describe('AZ5: the customer routes as S_D', () => {
  it('GET /api/receipts is 404, and RA’s file route is 303 to the portal notice with no presign', async () => {
    const w = await createWorld();
    const list = await w.call('GET /api/receipts', { session: w.sessions.S_D });
    expect(list.statusCode).toBe(404);
    expect(errorCodeOf(list)).toBe('not_found');
    const file = await w.call('GET /api/receipts/{receiptId}/file', {
      session: w.sessions.S_D,
      pathParameters: { receiptId: w.A.receipt.receiptId },
    });
    expect(file.statusCode).toBe(303);
    expect(locationOf(file)).toBe(`${site}/portal/?error=file`);
    noWrites(w);
  });
});

describe('AZ6: every route whose role is not none, with no cookie', () => {
  const guarded = routes.filter((route) => route.role !== 'none');

  it.each(guarded.map((route) => [routeKey(route), route] as const))('%s answers 401, or 303 for a navigation route, and writes nothing', async (_key, route: Route) => {
    const w = await createWorld();
    const response = await w.call(route, w.validRequest(route));
    if (route.kind === 'navigation') {
      expect(response.statusCode).toBe(303);
      expect(locationOf(response)).toBe(route.role === 'admin' ? `${site}/admin/` : `${site}/portal/`);
    } else {
      expect(response.statusCode).toBe(401);
      expect(errorCodeOf(response)).toBe('signed_out');
    }
    noWrites(w);
    expect(w.store.calls).toEqual([]);
  });

  it.each(guarded.map((route) => [routeKey(route), route] as const))(
    '%s with an unknown query parameter still answers as signed out: the session is checked before the query',
    async (_key, route: Route) => {
      const w = await createWorld();
      const response = await w.call(route, withUnknownParameter(w.validRequest(route)));
      if (route.kind === 'navigation') {
        expect(response.statusCode).toBe(303);
        expect(locationOf(response)).toBe(route.role === 'admin' ? `${site}/admin/` : `${site}/portal/`);
      } else {
        expect(response.statusCode).toBe(401);
        expect(errorCodeOf(response)).toBe('signed_out');
      }
      noWrites(w);
      expect(w.store.calls).toEqual([]);
    },
  );
});

describe('AZ7: a forged cookie value', () => {
  const guarded = routes.filter((route) => route.role !== 'none');

  it.each(guarded.map((route) => [routeKey(route), route] as const))('%s answers 401, or 303 for a navigation route', async (_key, route: Route) => {
    const w = await createWorld();
    const response = await w.call(route, w.validRequest(route, forgedSession()));
    if (route.kind === 'navigation') expect(response.statusCode).toBe(303);
    else {
      expect(response.statusCode).toBe(401);
      expect(errorCodeOf(response)).toBe('signed_out');
    }
    noWrites(w);
  });
});

describe('AZ8: an expired session', () => {
  it('S_old, past its absolute expiry while never idle, answers 401 and is deleted', async () => {
    const w = await createWorld();
    const S_old = await w.customerSession(w.A);
    const start = w.clock.now();
    let status = 200;
    for (let step = 0; step < 40 && status === 200; step += 1) {
      w.clock.advance(25 * 60_000);
      status = (await w.call('GET /api/receipts', { session: S_old })).statusCode;
    }
    expect(status).toBe(401);
    expect(w.clock.now() - start).toBeGreaterThanOrEqual(8 * 3_600_000);
    expect(w.clock.now() - start).toBeLessThan(8 * 3_600_000 + 25 * 60_000);
    expect(w.hasSession(S_old)).toBe(false);
  });

  it('a session idle for 31 minutes answers 401 and is deleted', async () => {
    const w = await createWorld();
    w.clock.advance(31 * 60_000);
    const response = await w.call('GET /api/receipts', { session: w.sessions.S_A });
    expect(response.statusCode).toBe(401);
    expect(errorCodeOf(response)).toBe('signed_out');
    expect(w.hasSession(w.sessions.S_A)).toBe(false);
  });
});

describe('AZ9: the customer routes as S_C, a customer turned off', () => {
  it('GET /api/receipts answers 401 and the session is deleted', async () => {
    const w = await createWorld();
    const response = await w.call('GET /api/receipts', { session: w.sessions.S_C });
    expect(response.statusCode).toBe(401);
    expect(w.hasSession(w.sessions.S_C)).toBe(false);
    expect(response.body).not.toContain(w.C.receipt.receiptId);
  });

  it('the file route answers as signed out, 303 to the portal, and the session is deleted', async () => {
    const w = await createWorld();
    const response = await w.call('GET /api/receipts/{receiptId}/file', {
      session: w.sessions.S_C,
      pathParameters: { receiptId: w.C.receipt.receiptId },
    });
    expect(response.statusCode).toBe(303);
    expect(locationOf(response)).toBe(`${site}/portal/`);
    expect(w.hasSession(w.sessions.S_C)).toBe(false);
    expect(w.filesCalls).toEqual([]);
  });

  it('GET /api/me answers 401 too', async () => {
    const w = await createWorld();
    expect((await w.call('GET /api/me', { session: w.sessions.S_C })).statusCode).toBe(401);
  });
});

describe('AZ10: GET /api/receipts?customerId=<B> as S_A', () => {
  it('answers 400 bad_request and never B’s data', async () => {
    const w = await createWorld();
    const response = await w.call('GET /api/receipts', { session: w.sessions.S_A, query: `customerId=${w.B.profile.customerId}` });
    expect(response.statusCode).toBe(400);
    expect(errorCodeOf(response)).toBe('bad_request');
    expect(response.body).not.toContain(w.B.receipt.receiptId);
    expect(w.store.calls.map((call) => call.method)).not.toContain('listReceipts');
  });
});

describe('AZ11: every fetch route as S_D, each with one CSRF fault', () => {
  const fetchRoutes = routes.filter((route) => route.kind === 'fetch');

  for (const env of ['msp-dev.json', 'msp-prod.json'] as const) {
    const siteOrigin = testConfig(env).siteOrigin;
    const otherOrigin = testConfig(env === 'msp-dev.json' ? 'msp-prod.json' : 'msp-dev.json').siteOrigin;
    const faults: Record<string, Record<string, string>> = {
      'no X-Portal-Request': { origin: siteOrigin, 'sec-fetch-site': 'same-site' },
      'no Origin': { 'x-portal-request': '1', 'sec-fetch-site': 'same-site' },
      [`the other environment’s Origin ${otherOrigin}`]: { 'x-portal-request': '1', origin: otherOrigin, 'sec-fetch-site': 'same-site' },
      'an Amplify Origin': { 'x-portal-request': '1', origin: 'https://main.d1.amplifyapp.com', 'sec-fetch-site': 'same-site' },
      'Sec-Fetch-Site: cross-site': { 'x-portal-request': '1', origin: siteOrigin, 'sec-fetch-site': 'cross-site' },
      'Sec-Fetch-Site: same-origin': { 'x-portal-request': '1', origin: siteOrigin, 'sec-fetch-site': 'same-origin' },
    };

    it.each(fetchRoutes.map((route) => [routeKey(route), route] as const))(`${env}: %s answers 400 bad_request to each fault and changes nothing`, async (_key, route: Route) => {
      const w = await createWorld(env);
      const before = w.store.snapshot();
      for (const [fault, headers] of Object.entries(faults)) {
        const valid = w.validRequest(route, w.sessions.S_D);
        const contentType = valid.headers?.['content-type'];
        const response = await w.call(route, { ...valid, headers: { ...headers, ...(contentType === undefined ? {} : { 'content-type': contentType }) } });
        expect(response.statusCode, fault).toBe(400);
        expect(errorCodeOf(response), fault).toBe('bad_request');
      }
      expect(w.store.calls).toEqual([]);
      expect(w.store.snapshot()).toEqual(before);
      noWrites(w);
    });
  }

  it('the same requests with the right headers pass the checks (the control)', async () => {
    const w = await createWorld();
    const response = await w.call('GET /api/admin/customers', w.validRequest(route('GET /api/admin/customers'), w.sessions.S_D));
    expect(response.statusCode).toBe(200);
  });
});

/** The route of a key, for the control above. */
function route(key: string): Route {
  return routes.find((each) => routeKey(each) === key)!;
}

describe('AZ12: a valid PDF uploaded to A’s path as S_D', () => {
  it('stores the file under receipts/<A>/ and the record in A’s partition', async () => {
    const w = await createWorld();
    const upload = route('POST /api/admin/customers/{customerId}/receipts');
    const response = await w.call(upload, {
      ...w.validRequest(upload, w.sessions.S_D),
      pathParameters: { customerId: w.A.profile.customerId },
    });
    expect(response.statusCode).toBe(201);
    const receiptId = (bodyOf(response) as { receipt: { id: string } }).receipt.id;
    const [put] = w.bucket.requests;
    expect(put?.method).toBe('PUT');
    expect(put?.hostname).toBe(`${w.config.receiptsBucket}.s3.${w.config.region}.amazonaws.com`);
    expect(put?.path).toBe(`/receipts/${w.A.profile.customerId}/${receiptId}.pdf`);
    expect(put?.headers['if-none-match']).toBe('*');
    expect(Buffer.compare(put!.body, PDF)).toBe(0);
    const items = w.store.snapshot().filter((item) => item.sk === `RECEIPT#${receiptId}`);
    expect(items).toHaveLength(1);
    expect(items[0]?.pk).toBe(`CUSTOMER#${w.A.profile.customerId}`);
    expect(String(items[0]?.s3Key).startsWith(`receipts/${w.A.profile.customerId}/`)).toBe(true);
  });

  it.each([
    ['customerId', 'B'],
    ['key', 'receipts/B/x.pdf'],
    ['s3Key', 'receipts/B/x.pdf'],
    ['bucket', 'another-bucket'],
    ['receiptId', 'RB'],
  ])('a %s query parameter is refused with 400 and nothing is stored', async (name, sample) => {
    const w = await createWorld();
    const upload = route('POST /api/admin/customers/{customerId}/receipts');
    const valid = w.validRequest(upload, w.sessions.S_D);
    const value = sample.replace('B', w.B.profile.customerId).replace('RB', w.B.receipt.receiptId);
    const response = await w.call(upload, {
      ...valid,
      pathParameters: { customerId: w.A.profile.customerId },
      query: `${valid.query}&${new URLSearchParams({ [name]: value }).toString()}`,
    });
    expect(response.statusCode).toBe(400);
    expect(errorCodeOf(response)).toBe('bad_request');
    noWrites(w);
  });

  it('a JSON body naming another customer is refused with 400 and nothing is stored', async () => {
    const w = await createWorld();
    const upload = route('POST /api/admin/customers/{customerId}/receipts');
    const valid = w.validRequest(upload, w.sessions.S_D);
    const response = await w.call(upload, {
      ...valid,
      pathParameters: { customerId: w.A.profile.customerId },
      headers: { ...valid.headers, 'content-type': 'application/json' },
      body: JSON.stringify({ customerId: w.B.profile.customerId, s3Key: `receipts/${w.B.profile.customerId}/x.pdf` }),
      isBase64Encoded: false,
    });
    expect(response.statusCode).toBe(400);
    expect(errorCodeOf(response)).toBe('bad_request');
    noWrites(w);
  });
});

describe('AZ13: a token of the other pool', () => {
  it('the customer callback rejects an admin-pool token and makes no session', async () => {
    const w = await createWorld();
    const run = await w.signInAs('customer', {
      sub: w.A.profile.cognitoSub,
      claims: { iss: w.config.admin.issuer, aud: w.config.admin.clientId },
    });
    expect(run.response.statusCode).toBe(303);
    expect(locationOf(run.response)).toBe(`${site}/signed-out/?error=signin`);
    expect(run.session).toBeUndefined();
    expect(w.store.calls.map((call) => call.method)).not.toContain('putSession');
  });

  it('the admin callback rejects a customer-pool token and makes no session', async () => {
    const w = await createWorld();
    const run = await w.signInAs('admin', {
      sub: w.adminD.sub,
      email: w.adminD.email,
      claims: { iss: w.config.customer.issuer, aud: w.config.customer.clientId },
    });
    expect(run.response.statusCode).toBe(303);
    expect(locationOf(run.response)).toBe(`${site}/signed-out/?error=signin`);
    expect(run.session).toBeUndefined();
    expect(w.store.calls.map((call) => call.method)).not.toContain('putSession');
  });

  it('a login started for one app is refused at the other app’s callback', async () => {
    const w = await createWorld();
    const login = await w.call('GET /api/auth/customer/login');
    const cookie = (login.cookies ?? [])[0] ?? '';
    const { code, state } = w.provider.authorize(locationOf(login), { sub: w.adminD.sub, email: w.adminD.email });
    const response = await w.call('GET /api/auth/admin/callback', {
      query: new URLSearchParams({ code, state }).toString(),
      cookies: [cookie.slice(0, cookie.indexOf(';'))],
    });
    expect(locationOf(response)).toBe(`${site}/signed-out/?error=signin`);
    expect(w.store.calls.map((call) => call.method)).not.toContain('putSession');
    expect(w.provider.tokenRequests).toEqual([]);
  });
});

describe('AZ14: a pool user with no access', () => {
  const noAccess = (w: World, app: 'customer' | 'admin') =>
    `https://${w.config[app].loginDomain}/logout?client_id=${w.config[app].clientId}&logout_uri=${encodeURIComponent(`${site}/signed-out/no-access/`)}`;

  it('a customer whose sub has no login link goes to the customer pool’s logout, with no session', async () => {
    const w = await createWorld();
    const run = await w.signInAs('customer', { sub: crypto.randomUUID(), email: 'nobody.sample@example.com' });
    expect(run.response.statusCode).toBe(303);
    expect(locationOf(run.response)).toBe(noAccess(w, 'customer'));
    const url = new URL(locationOf(run.response));
    expect(url.searchParams.get('logout_uri')).toBe(`${site}/signed-out/no-access/`);
    expect(run.session).toBeUndefined();
    expect(w.store.calls.map((call) => call.method)).not.toContain('putSession');
  });

  it('customer C, turned off, goes to the customer pool’s logout, with no session', async () => {
    const w = await createWorld();
    const run = await w.signInAs('customer', { sub: w.C.profile.cognitoSub, email: w.C.profile.email });
    expect(locationOf(run.response)).toBe(noAccess(w, 'customer'));
    expect(run.session).toBeUndefined();
    expect(w.store.calls.map((call) => call.method)).not.toContain('putSession');
  });

  it('administrator E, with no ADMIN# record, goes to the admin pool’s logout, with no session', async () => {
    const w = await createWorld();
    const run = await w.signInAs('admin', { sub: w.adminE.sub, email: w.adminE.email });
    expect(locationOf(run.response)).toBe(noAccess(w, 'admin'));
    expect(run.session).toBeUndefined();
    expect(w.store.calls.map((call) => call.method)).not.toContain('putSession');
  });
});

describe('AZ15: the file route as S_A for RA', () => {
  it('presigns exactly receipts/<A>/<RA>.pdf', async () => {
    const w = await createWorld();
    const response = await w.call('GET /api/receipts/{receiptId}/file', {
      session: w.sessions.S_A,
      pathParameters: { receiptId: w.A.receipt.receiptId },
    });
    expect(response.statusCode).toBe(302);
    const key = `receipts/${w.A.profile.customerId}/${w.A.receipt.receiptId}.pdf`;
    expect(w.filesCalls).toEqual([{ method: 'downloadUrl', args: [w.A.profile.customerId, key, 'inline', w.A.receipt.receiptDate] }]);
    const url = new URL(locationOf(response));
    expect(url.host).toBe(`${w.config.receiptsBucket}.s3.${w.config.region}.amazonaws.com`);
    expect(url.pathname).toBe(`/${key}`);
    expect(url.searchParams.get('X-Amz-Expires')).toBe('300');
  });
});

describe('AZ16: every route as {none, S_A, S_D}', () => {
  for (const who of ['none', 'S_A', 'S_D'] as const) {
    it(`no response to ${who} has status 403`, async () => {
      const w = await createWorld();
      // A new session for each route, so sign-out or a turned-off login on one route does not change the next.
      const sessionFor = async (): Promise<string | undefined> => {
        if (who === 'none') return undefined;
        if (who === 'S_A') return w.customerSession(w.A);
        return w.newSession({ role: 'admin', sub: w.adminD.sub, email: w.adminD.email });
      };
      const statuses = new Map<string, number>();
      for (const each of routes) {
        const response = await w.call(each, w.validRequest(each, await sessionFor()));
        statuses.set(routeKey(each), response.statusCode);
      }
      expect(statuses.size).toBe(routes.length);
      expect([...statuses.values()]).not.toContain(403);
      if (who === 'S_D') expect(statuses.get('GET /api/admin/customers')).toBe(200);
      if (who === 'S_A') expect(statuses.get('GET /api/receipts')).toBe(200);
    });
  }
});

describe('AZ18: A turned off and on again, with no request from S_A in between', () => {
  it('S_A answers 401 and is deleted, and a new sign-in works', async () => {
    const w = await createWorld();
    const off = route('POST /api/admin/customers/{customerId}/disable');
    const on = route('POST /api/admin/customers/{customerId}/enable');
    const target = { pathParameters: { customerId: w.A.profile.customerId } };
    expect((await w.call(off, { ...w.validRequest(off, w.sessions.S_D), ...target })).statusCode).toBe(204);
    w.clock.advance(1_000);
    expect((await w.call(on, { ...w.validRequest(on, w.sessions.S_D), ...target })).statusCode).toBe(204);
    w.clock.advance(1_000);
    const stale = await w.call('GET /api/receipts', { session: w.sessions.S_A });
    expect(stale.statusCode).toBe(401);
    expect(w.hasSession(w.sessions.S_A)).toBe(false);

    const run = await w.signInAs('customer', { sub: w.A.profile.cognitoSub, email: w.A.profile.email });
    expect(locationOf(run.response)).toBe(`${site}/portal/`);
    expect(run.session).toBeDefined();
    const fresh = await w.call('GET /api/receipts', { session: run.session! });
    expect(fresh.statusCode).toBe(200);
    expect((bodyOf(fresh) as { receipts: { id: string }[] }).receipts.map((each) => each.id)).toEqual([w.A.receipt.receiptId]);
  });
});

describe('AZ19: D’s ADMIN# record set to disabled', () => {
  it('S_D answers 401 and is deleted', async () => {
    const w = await createWorld();
    w.store.seedAdmin({ sub: w.adminD.sub, status: 'disabled', sessionsValidAfter: 0, createdAt: isoUtc(w.clock.now() - 60_000) });
    const response = await w.call('GET /api/admin/customers', { session: w.sessions.S_D });
    expect(response.statusCode).toBe(401);
    expect(errorCodeOf(response)).toBe('signed_out');
    expect(w.hasSession(w.sessions.S_D)).toBe(false);
    expect(w.pool.calls).toEqual([]);
  });
});

describe('AZ17: the logs', () => {
  it('every admin write logs its event with actorSub', async () => {
    const w = await createWorld();
    const json = { 'x-portal-request': '1', origin: site, 'sec-fetch-site': 'same-site', 'content-type': 'application/json' };
    const created = await w.call('POST /api/admin/customers', { session: w.sessions.S_D, headers: json, body: JSON.stringify(NEW_CUSTOMER) });
    expect(created.statusCode).toBe(201);
    const customerId = (bodyOf(created) as { customer: { id: string } }).customer.id;
    const path = { customerId };
    const empty = { session: w.sessions.S_D, headers: json, body: '{}', pathParameters: path };
    expect((await w.call('POST /api/admin/customers/{customerId}/invitation', empty)).statusCode).toBe(204);
    expect((await w.call('POST /api/admin/customers/{customerId}/disable', empty)).statusCode).toBe(204);
    expect((await w.call('POST /api/admin/customers/{customerId}/enable', empty)).statusCode).toBe(204);
    const upload = route('POST /api/admin/customers/{customerId}/receipts');
    const added = await w.call(upload, { ...w.validRequest(upload, w.sessions.S_D), pathParameters: path });
    expect(added.statusCode).toBe(201);
    const receiptId = (bodyOf(added) as { receipt: { id: string } }).receipt.id;
    expect(
      (await w.call('DELETE /api/admin/customers/{customerId}/receipts/{receiptId}', { session: w.sessions.S_D, pathParameters: { customerId, receiptId } }))
        .statusCode,
    ).toBe(204);

    const audits = w.lines.map((line) => JSON.parse(line) as Record<string, unknown>).filter((line) => line.event !== 'request');
    expect(audits.map((line) => line.event)).toEqual(['customer_create', 'invite_resend', 'login_off', 'login_on', 'receipt_add', 'receipt_delete']);
    for (const line of audits) {
      expect(line.actorSub).toBe(w.adminD.sub);
      expect(line.customerId).toBe(customerId);
      expect(line.level).toBe('info');
    }
    expect(audits.find((line) => line.event === 'receipt_add')?.receiptId).toBe(receiptId);
  });

  it('a forced failure whose message holds a seeded email logs only the error name', async () => {
    const w = await createWorld();
    w.store.failNext('listReceipts', new Error(`No receipts for ${w.A.profile.email} (${w.A.profile.contactName})`));
    const response = await w.call('GET /api/receipts', { session: w.sessions.S_A });
    expect(response.statusCode).toBe(500);
    expect(errorCodeOf(response)).toBe('server_error');
    expect(response.body).not.toContain(w.A.profile.email);
    const failure = w.lines.map((line) => JSON.parse(line) as Record<string, unknown>).find((line) => line.errorCode === 'unhandled');
    expect(failure).toMatchObject({ level: 'error', errorCode: 'unhandled', errorName: 'Error' });
  });

  it('no line of AZ1 to AZ19 holds a seeded email, name, phone, title, cookie value, state, code or URL signature', () => {
    expect(allLogLines.length).toBeGreaterThan(100);
    expect([...sensitiveValues].some((value) => value.length >= 40)).toBe(true);
    for (const line of allLogLines) {
      for (const value of sensitiveValues) expect(line, value).not.toContain(value);
      expect(line).not.toContain('X-Amz-Signature');
      expect(line).not.toContain(SESSION_COOKIE);
    }
  });
});
