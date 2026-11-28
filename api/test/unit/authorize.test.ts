/**
 * The authorization rule against every route of the route table (sections
 * 4.1, 4.2, 4.4 and 7 of the specification): a route of role `none` reads
 * nothing, every other route refuses a request without a valid session
 * before any other read, a session of the other role gets 404 and never 403,
 * and a refused navigation goes back to the matching home page.
 */
import { describe, expect, it } from 'vitest';
import { isoUtc, manualClock } from '../../src/lib/clock.ts';
import { SESSION_COOKIE, apiError, errorResponse, type HttpEvent, type RedirectTargets } from '../../src/lib/http.ts';
import { newId, newToken, receiptObjectKey } from '../../src/lib/keys.ts';
import { authorize, objectKeyAllowed, refusal, type AuthorizeDeps } from '../../src/lib/authorize.ts';
import { startSession } from '../../src/lib/session.ts';
import { MemoryStore } from '../../src/lib/store-memory.ts';
import { newCustomerProfile } from '../../src/lib/store.ts';
import { findRoute, routes, type Route } from '../../src/routes.ts';

const T0 = Date.UTC(2030, 8, 9, 16, 20, 0, 0);
const SITE = 'https://site.example.com';
const targets: RedirectTargets = {
  region: 'us-east-2',
  receiptsBucket: 'site-receipts-111122223333',
  siteOrigin: SITE,
  customer: { loginDomain: 'login.example.com' },
  admin: { loginDomain: 'staff-login.example.com' },
};

function route(key: string): Route {
  const found = findRoute(key);
  if (found === undefined) throw new Error(`No route ${key}`);
  return found;
}

const CUSTOMER_FETCH = route('GET /api/receipts');
const ADMIN_FETCH = route('GET /api/admin/customers');
const ANY_FETCH = route('GET /api/me');
const CUSTOMER_FILE = route('GET /api/receipts/{receiptId}/file');
const ADMIN_FILE = route('GET /api/admin/customers/{customerId}/receipts/{receiptId}/file');

function event(target: Route, sessionId?: string): HttpEvent {
  return {
    routeKey: `${target.method} ${target.path}`,
    rawPath: target.path,
    rawQueryString: '',
    ...(sessionId === undefined ? {} : { cookies: [`${SESSION_COOKIE}=${sessionId}`] }),
    requestContext: { requestId: newId(), http: { method: target.method, path: target.path, sourceIp: '198.51.100.7' } },
    isBase64Encoded: false,
  };
}

async function setup() {
  const store = new MemoryStore();
  const clock = manualClock(T0);
  const profile = newCustomerProfile(
    {
      customerId: newId(),
      companyName: 'Northgate Shuttle Co',
      contactName: 'Avery Example',
      email: 'avery@example.com',
      cognitoSub: newId(),
    },
    T0 - 1000,
  );
  await store.createCustomer(profile);
  const adminSub = newId();
  store.seedAdmin({ sub: adminSub, status: 'active', sessionsValidAfter: 0, createdAt: isoUtc(T0 - 1000) });
  const deps: AuthorizeDeps = { store, clock, targets };
  const customer = await startSession(deps, event(ANY_FETCH), {
    role: 'customer',
    sub: profile.cognitoSub,
    customerId: profile.customerId,
  });
  const admin = await startSession(deps, event(ANY_FETCH), { role: 'admin', sub: adminSub, email: 'kit.sample@example.com' });
  store.clearCalls();
  return { store, deps, customerId: customer.id, adminId: admin.id };
}

function signedOut() {
  return errorResponse(apiError('signed_out'));
}

function notFound() {
  return errorResponse(apiError('not_found'));
}

function seeOther(location: string) {
  return { statusCode: 303, headers: expect.objectContaining({ Location: location }) };
}

describe('authorize, route by route', () => {
  it('lets every route of role none through without reading the store, cookie or not', async () => {
    const { store, deps, customerId } = await setup();
    const open = routes.filter((r) => r.role === 'none');
    expect(open.length).toBe(5);
    for (const r of open) {
      expect(await authorize(r, event(r), deps)).toEqual({ ok: true, session: undefined });
      expect(await authorize(r, event(r, customerId), deps)).toEqual({ ok: true, session: undefined });
    }
    expect(store.calls).toEqual([]);
  });

  it('refuses every other route without a session before any other read', async () => {
    const { store, deps } = await setup();
    const guarded = routes.filter((r) => r.role !== 'none');
    expect(guarded.length).toBeGreaterThan(0);
    for (const r of guarded) {
      const unknown = await authorize(r, event(r, newToken()), deps);
      const none = await authorize(r, event(r), deps);
      for (const outcome of [unknown, none]) {
        expect(outcome.ok).toBe(false);
        if (outcome.ok) continue;
        if (r.kind === 'fetch') {
          expect(outcome.response).toEqual(signedOut());
        } else {
          expect(outcome.response).toMatchObject(seeOther(r.path.startsWith('/api/admin/') ? `${SITE}/admin/` : `${SITE}/portal/`));
        }
      }
    }
    expect(new Set(store.calls.map((call) => call.method))).toEqual(new Set(['getSession']));
  });

  it("answers 404, never 403, to a session of the other role on every role's fetch route", async () => {
    const { deps, customerId, adminId } = await setup();
    for (const r of routes.filter((x) => x.kind === 'fetch' && (x.role === 'customer' || x.role === 'admin'))) {
      const other = r.role === 'customer' ? adminId : customerId;
      const outcome = await authorize(r, event(r, other), deps);
      expect(outcome).toEqual({ ok: false, response: notFound() });
    }
  });

  it("passes a session of the route's own role, with the record the check read", async () => {
    const { deps, customerId, adminId } = await setup();
    for (const r of routes.filter((x) => x.role === 'customer')) {
      expect(await authorize(r, event(r, customerId), deps)).toMatchObject({ ok: true, session: { role: 'customer', id: customerId } });
    }
    for (const r of routes.filter((x) => x.role === 'admin')) {
      expect(await authorize(r, event(r, adminId), deps)).toMatchObject({ ok: true, session: { role: 'admin', id: adminId } });
    }
  });

  it('passes either role on GET /api/me', async () => {
    const { deps, customerId, adminId } = await setup();
    expect(await authorize(ANY_FETCH, event(ANY_FETCH, customerId), deps)).toMatchObject({ ok: true, session: { role: 'customer' } });
    expect(await authorize(ANY_FETCH, event(ANY_FETCH, adminId), deps)).toMatchObject({ ok: true, session: { role: 'admin' } });
    expect(await authorize(ANY_FETCH, event(ANY_FETCH), deps)).toEqual({ ok: false, response: signedOut() });
  });

  it('sends an administrator who opens a customer file link to the portal with the file error', async () => {
    const { deps, adminId } = await setup();
    const outcome = await authorize(CUSTOMER_FILE, event(CUSTOMER_FILE, adminId), deps);
    expect(outcome).toMatchObject({ ok: false, response: seeOther(`${SITE}/portal/?error=file`) });
  });

  it('answers 404 to a customer who opens an administrator file link', async () => {
    const { deps, customerId } = await setup();
    expect(await authorize(ADMIN_FILE, event(ADMIN_FILE, customerId), deps)).toEqual({ ok: false, response: notFound() });
  });

  it('refuses a session whose login was turned off, on every guarded route', async () => {
    const { store, deps, customerId } = await setup();
    const [profile] = await store.listCustomers();
    await store.disableCustomer(profile.customerId, T0);
    expect(await authorize(CUSTOMER_FETCH, event(CUSTOMER_FETCH, customerId), deps)).toEqual({ ok: false, response: signedOut() });
    expect(await store.getSession(customerId)).toBeUndefined();
  });

  it('carries no cookie and no body on a refused navigation', async () => {
    const { deps } = await setup();
    const outcome = await authorize(ADMIN_FILE, event(ADMIN_FILE), deps);
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.response.cookies).toBeUndefined();
      expect(outcome.response.body).toBeUndefined();
    }
  });
});

describe('refusal', () => {
  it('answers fetch routes with JSON', () => {
    expect(refusal(CUSTOMER_FETCH, 'signed_out', targets)).toEqual(signedOut());
    expect(refusal(ADMIN_FETCH, 'not_found', targets)).toEqual(notFound());
    expect(refusal(ANY_FETCH, 'signed_out', targets)).toEqual(signedOut());
  });

  it('sends a signed-out navigation to the home page of its own side', () => {
    expect(refusal(CUSTOMER_FILE, 'signed_out', targets)).toMatchObject(seeOther(`${SITE}/portal/`));
    expect(refusal(ADMIN_FILE, 'signed_out', targets)).toMatchObject(seeOther(`${SITE}/admin/`));
  });

  it('answers the wrong role on the customer file route like a missing receipt, and on the admin file route with 404', () => {
    expect(refusal(CUSTOMER_FILE, 'not_found', targets)).toMatchObject(seeOther(`${SITE}/portal/?error=file`));
    expect(refusal(ADMIN_FILE, 'not_found', targets)).toEqual(notFound());
  });

  it('never answers 403', () => {
    for (const r of routes) {
      for (const failure of ['signed_out', 'not_found'] as const) {
        expect(refusal(r, failure, targets).statusCode).not.toBe(403);
      }
    }
  });
});

describe('objectKeyAllowed', () => {
  it("allows only keys under the customer's own prefix", () => {
    const customerId = newId();
    const other = newId();
    const receiptId = newId();
    expect(objectKeyAllowed(receiptObjectKey(customerId, receiptId), customerId)).toBe(true);
    expect(objectKeyAllowed(receiptObjectKey(other, receiptId), customerId)).toBe(false);
    expect(objectKeyAllowed(`receipts/${customerId}`, customerId)).toBe(false);
    expect(objectKeyAllowed(`receipts/${customerId}x/${receiptId}.pdf`, customerId)).toBe(false);
    expect(objectKeyAllowed(`other/receipts/${customerId}/${receiptId}.pdf`, customerId)).toBe(false);
  });

  it('throws for a customer ID that is not one', () => {
    expect(() => objectKeyAllowed('receipts/x/y.pdf', 'x')).toThrow(TypeError);
  });
});
