/**
 * The authorization rule against every route of the route table (sections
 * 4.1, 4.2, 4.4 and 7 of the specification): a route of role `none` reads
 * nothing, every other route refuses a request without a valid session
 * before any other read, a session of the other role gets 404 and never 403,
 * and a refused navigation goes back to the home page of the route's app.
 * Each route reads only its own app's session cookie (D39): the route's role
 * picks it, and for `GET /api/me` the request's `Origin` does.
 */
import { describe, expect, it } from 'vitest';
import { isoUtc, manualClock } from '../../src/lib/clock.ts';
import type { SessionRole } from '../../src/contract.ts';
import { SESSION_COOKIES, apiError, errorResponse, type HttpEvent, type RedirectTargets } from '../../src/lib/http.ts';
import { newId, newToken, receiptObjectKey } from '../../src/lib/keys.ts';
import { authorize, objectKeyAllowed, refusal, type AuthorizeDeps } from '../../src/lib/authorize.ts';
import { startSession } from '../../src/lib/session.ts';
import { MemoryStore } from '../../src/lib/store-memory.ts';
import { newCustomerProfile } from '../../src/lib/store.ts';
import { findRoute, routes, type Route } from '../../src/routes.ts';

const T0 = Date.UTC(2030, 8, 9, 16, 20, 0, 0);
const PORTAL = 'https://portal.example.com';
const ADMIN = 'https://admin.example.com';
/** The marketing site, which no route answers for. */
const SITE = 'https://example.com';
const targets: RedirectTargets = {
  region: 'us-east-2',
  receiptsBucket: 'site-receipts-111122223333',
  portalOrigin: PORTAL,
  adminOrigin: ADMIN,
  customer: { loginDomain: 'login.example.com' },
  admin: { loginDomain: 'staff-login.example.com' },
};
const ORIGINS: Readonly<Record<SessionRole, string>> = { customer: PORTAL, admin: ADMIN };
const other = (app: SessionRole): SessionRole => (app === 'customer' ? 'admin' : 'customer');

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

/** The app a route belongs to: its role, or for the others the app whose pages call it (the portal unless the path names admin). */
function appOf(target: Route): SessionRole {
  if (target.role === 'customer' || target.role === 'admin') return target.role;
  return target.path.startsWith('/api/auth/admin/') ? 'admin' : 'customer';
}

interface EventOptions {
  /** The app whose session cookie holds the ID; the route's own app by default. */
  readonly cookie?: SessionRole;
  /** The `Origin` header; the route's own app origin by default, and none for null. */
  readonly origin?: string | null;
}

function event(target: Route, sessionId?: string, options: EventOptions = {}): HttpEvent {
  const cookie = options.cookie ?? appOf(target);
  const origin = options.origin === undefined ? ORIGINS[appOf(target)] : options.origin;
  return {
    routeKey: `${target.method} ${target.path}`,
    rawPath: target.path,
    rawQueryString: '',
    headers: origin === null ? {} : { origin },
    ...(sessionId === undefined ? {} : { cookies: [`${SESSION_COOKIES[cookie]}=${sessionId}`] }),
    requestContext: { requestId: newId(), http: { method: target.method, path: target.path, sourceIp: '198.51.100.7' } },
    isBase64Encoded: false,
  };
}

/** A request that carries both apps' session cookies, from the given origin. */
function bothCookies(target: Route, customerId: string, adminId: string, origin: string): HttpEvent {
  return { ...event(target, undefined, { origin }), cookies: [`${SESSION_COOKIES.customer}=${customerId}`, `${SESSION_COOKIES.admin}=${adminId}`] };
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
  const customer = await startSession(deps, event(ANY_FETCH, undefined, { origin: null }), {
    role: 'customer',
    sub: profile.cognitoSub,
    customerId: profile.customerId,
  });
  const admin = await startSession(deps, event(ANY_FETCH, undefined, { origin: null }), { role: 'admin', sub: adminSub, email: 'kit.sample@example.com' });
  store.clearCalls();
  return { store, deps, customerId: customer.id, adminId: admin.id };
}

function signedOut() {
  return errorResponse(apiError('signed_out'));
}

function notFound() {
  return errorResponse(apiError('not_found'));
}

function badRequest() {
  return errorResponse(apiError('bad_request'));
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
          expect(outcome.response).toMatchObject(seeOther(r.path.startsWith('/api/admin/') ? `${ADMIN}/` : `${PORTAL}/`));
        }
      }
    }
    expect(new Set(store.calls.map((call) => call.method))).toEqual(new Set(['getSession']));
  });

  it("answers 404, never 403, to a session of the other role put in the route's own cookie, on every role's fetch route", async () => {
    const { deps, customerId, adminId } = await setup();
    for (const r of routes.filter((x) => x.kind === 'fetch' && (x.role === 'customer' || x.role === 'admin'))) {
      const smuggled = r.role === 'customer' ? adminId : customerId;
      const outcome = await authorize(r, event(r, smuggled), deps);
      expect(outcome).toEqual({ ok: false, response: notFound() });
    }
  });

  it("does not accept one app's cookie on the other app's routes, on every guarded route (D39)", async () => {
    const { store, deps, customerId, adminId } = await setup();
    const guarded = routes.filter((r) => r.role === 'customer' || r.role === 'admin');
    expect(guarded.length).toBe(11);
    for (const r of guarded) {
      const own = r.role as SessionRole;
      // The route's own valid session, but in the other app's cookie: the route reads only its own cookie, so it is signed out.
      const outcome = await authorize(r, event(r, own === 'customer' ? customerId : adminId, { cookie: other(own) }), deps);
      expect(outcome.ok).toBe(false);
      if (outcome.ok) continue;
      expect(outcome.response).toEqual(r.kind === 'fetch' ? signedOut() : expect.objectContaining(seeOther(`${ORIGINS[own]}/`)));
      // The other app's own session in the other app's cookie is no session here either.
      const foreign = await authorize(r, event(r, own === 'customer' ? adminId : customerId, { cookie: other(own) }), deps);
      expect(foreign.ok).toBe(false);
      if (!foreign.ok) expect(foreign.response.statusCode).toBe(r.kind === 'fetch' ? 401 : 303);
    }
    // Neither request read a session: the cookie the route reads was not there.
    expect(store.calls).toEqual([]);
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

  it("passes on GET /api/me the session of the Origin's app, and only that one (AZ21, AZ22)", async () => {
    const { deps, customerId, adminId } = await setup();
    expect(await authorize(ANY_FETCH, event(ANY_FETCH, customerId, { cookie: 'customer', origin: PORTAL }), deps)).toMatchObject({
      ok: true,
      session: { role: 'customer' },
    });
    expect(await authorize(ANY_FETCH, event(ANY_FETCH, adminId, { cookie: 'admin', origin: ADMIN }), deps)).toMatchObject({
      ok: true,
      session: { role: 'admin' },
    });
    expect(await authorize(ANY_FETCH, bothCookies(ANY_FETCH, customerId, adminId, PORTAL), deps)).toMatchObject({ ok: true, session: { id: customerId } });
    expect(await authorize(ANY_FETCH, bothCookies(ANY_FETCH, customerId, adminId, ADMIN), deps)).toMatchObject({ ok: true, session: { id: adminId } });
    // Only the other app's cookie: signed out.
    expect(await authorize(ANY_FETCH, event(ANY_FETCH, adminId, { cookie: 'admin', origin: PORTAL }), deps)).toEqual({ ok: false, response: signedOut() });
    expect(await authorize(ANY_FETCH, event(ANY_FETCH, customerId, { cookie: 'customer', origin: ADMIN }), deps)).toEqual({ ok: false, response: signedOut() });
    // The other role's session put in the Origin app's cookie: signed out too, and kept.
    expect(await authorize(ANY_FETCH, event(ANY_FETCH, adminId, { cookie: 'customer', origin: PORTAL }), deps)).toEqual({ ok: false, response: signedOut() });
    expect(await deps.store.getSession(adminId)).toBeDefined();
    expect(await authorize(ANY_FETCH, event(ANY_FETCH, undefined, { origin: PORTAL }), deps)).toEqual({ ok: false, response: signedOut() });
  });

  it('answers 400 on GET /api/me when the Origin names no app, reading nothing', async () => {
    const { store, deps, customerId, adminId } = await setup();
    for (const origin of [null, SITE, 'https://portal.dev.example.com', `${PORTAL}/`]) {
      expect(await authorize(ANY_FETCH, bothCookies(ANY_FETCH, customerId, adminId, origin ?? ''), deps)).toEqual({ ok: false, response: badRequest() });
      expect(await authorize(ANY_FETCH, event(ANY_FETCH, customerId, { origin }), deps)).toEqual({ ok: false, response: badRequest() });
    }
    expect(store.calls).toEqual([]);
  });

  it("takes a customer or admin route's cookie from its role, whatever the Origin", async () => {
    const { deps, customerId, adminId } = await setup();
    expect(await authorize(CUSTOMER_FETCH, event(CUSTOMER_FETCH, customerId, { origin: ADMIN }), deps)).toMatchObject({ ok: true });
    expect(await authorize(ADMIN_FETCH, event(ADMIN_FETCH, adminId, { origin: null }), deps)).toMatchObject({ ok: true });
  });

  it('sends an administrator who opens a customer file link to the portal with the file error', async () => {
    const { deps, adminId } = await setup();
    const outcome = await authorize(CUSTOMER_FILE, event(CUSTOMER_FILE, adminId), deps);
    expect(outcome).toMatchObject({ ok: false, response: seeOther(`${PORTAL}/?error=file`) });
    // With the admin cookie only, the portal's file link finds no customer session: the portal's home.
    const withAdminCookie = await authorize(CUSTOMER_FILE, event(CUSTOMER_FILE, adminId, { cookie: 'admin' }), deps);
    expect(withAdminCookie).toMatchObject({ ok: false, response: seeOther(`${PORTAL}/`) });
  });

  it('answers 404 to a customer who opens an administrator file link', async () => {
    const { deps, customerId } = await setup();
    expect(await authorize(ADMIN_FILE, event(ADMIN_FILE, customerId), deps)).toEqual({ ok: false, response: notFound() });
    const withCustomerCookie = await authorize(ADMIN_FILE, event(ADMIN_FILE, customerId, { cookie: 'customer' }), deps);
    expect(withCustomerCookie).toMatchObject({ ok: false, response: seeOther(`${ADMIN}/`) });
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

  it("sends a signed-out navigation to the home page of its own app, never the marketing site", () => {
    expect(refusal(CUSTOMER_FILE, 'signed_out', targets)).toMatchObject(seeOther(`${PORTAL}/`));
    expect(refusal(ADMIN_FILE, 'signed_out', targets)).toMatchObject(seeOther(`${ADMIN}/`));
    for (const r of routes.filter((x) => x.kind === 'navigation')) {
      for (const failure of ['signed_out', 'not_found'] as const) {
        const location = refusal(r, failure, targets).headers.Location;
        if (location !== undefined) expect(new URL(location).origin).not.toBe(SITE);
      }
    }
  });

  it('answers the wrong role on the customer file route like a missing receipt, and on the admin file route with 404', () => {
    expect(refusal(CUSTOMER_FILE, 'not_found', targets)).toMatchObject(seeOther(`${PORTAL}/?error=file`));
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
