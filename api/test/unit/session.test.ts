/**
 * The session check of section 4.2 of the specification, on the in-memory
 * store and a manual clock: absolute expiry, idle expiry at both edges, the
 * 5-minute write limit, `sessionsValidAfter` (a session made in the same
 * millisecond is refused), the role check and the hashed storage. Each app
 * reads only its own session cookie (D39), so one browser may hold a customer
 * and an administrator session at once, and neither touches the other.
 */
import { describe, expect, it } from 'vitest';
import { isoUtc, manualClock, type ManualClock } from '../../src/lib/clock.ts';
import { LOGIN_COOKIES, SESSION_COOKIES, sessionCookie, type HttpEvent } from '../../src/lib/http.ts';
import type { SessionRole } from '../../src/contract.ts';
import { newId, newToken } from '../../src/lib/keys.ts';
import {
  SESSION_IDLE_LIMIT_MS,
  SESSION_LIFETIME_S,
  SESSION_TOUCH_INTERVAL_MS,
  endSession,
  isSessionOver,
  recordAllows,
  requireSession,
  sessionIdOf,
  startSession,
  type SessionIdentity,
} from '../../src/lib/session.ts';
import { MemoryStore } from '../../src/lib/store-memory.ts';
import {
  ItemMissingError,
  newCustomerProfile,
  type AdminRecord,
  type CustomerProfile,
  type SessionRecord,
} from '../../src/lib/store.ts';

const T0 = Date.UTC(2030, 6, 1, 13, 0, 0, 0);
const MINUTE = 60_000;

function event(cookies?: string[]): HttpEvent {
  return {
    routeKey: 'GET /api/me',
    rawPath: '/api/me',
    rawQueryString: '',
    ...(cookies === undefined ? {} : { cookies }),
    requestContext: { requestId: newId(), http: { method: 'GET', path: '/api/me', sourceIp: '192.0.2.10' } },
    isBase64Encoded: false,
  };
}

/** The one shared session cookie of the time before each app had its own: no app reads it (section 4.2). */
const LEFTOVER_SESSION_COOKIE = '__Host-Http-session';

/** A request whose session cookie of `app` holds `id`. */
function withSession(id: string, app: SessionRole = 'customer'): HttpEvent {
  return event([`${SESSION_COOKIES[app]}=${id}`]);
}

/** A request that carries both apps' session cookies, as a browser signed in to both apps does. */
function withBoth(customerId: string, adminId: string): HttpEvent {
  return event([`${SESSION_COOKIES.customer}=${customerId}`, `${SESSION_COOKIES.admin}=${adminId}`]);
}

interface World {
  store: MemoryStore;
  clock: ManualClock;
  profile: CustomerProfile;
  admin: AdminRecord;
  customer: SessionIdentity;
  staff: SessionIdentity;
}

async function world(): Promise<World> {
  const store = new MemoryStore();
  const clock = manualClock(T0);
  const profile = newCustomerProfile(
    {
      customerId: newId(),
      companyName: 'Harbor Bend Couriers',
      contactName: 'Dana Example',
      email: 'dana@example.com',
      cognitoSub: newId(),
    },
    T0 - 86_400_000,
  );
  await store.createCustomer(profile);
  const admin: AdminRecord = { sub: newId(), status: 'active', sessionsValidAfter: 0, createdAt: isoUtc(T0 - 86_400_000) };
  store.seedAdmin(admin);
  store.clearCalls();
  return {
    store,
    clock,
    profile,
    admin,
    customer: { role: 'customer', sub: profile.cognitoSub, customerId: profile.customerId },
    staff: { role: 'admin', sub: admin.sub, email: 'robin.sample@example.com' },
  };
}

describe('the limits', () => {
  it('are 8 hours, 30 minutes and 5 minutes', () => {
    expect(SESSION_LIFETIME_S).toBe(28_800);
    expect(SESSION_IDLE_LIMIT_MS).toBe(30 * MINUTE);
    expect(SESSION_TOUCH_INTERVAL_MS).toBe(5 * MINUTE);
  });
});

describe('sessionIdOf', () => {
  it.each(['customer', 'admin'] as const)("reads a session ID from the %s app's session cookie", (app) => {
    const id = newToken();
    expect(sessionIdOf(withSession(id, app), app)).toBe(id);
    expect(sessionIdOf(event([`theme=dark; ${SESSION_COOKIES[app]}=${id}`]), app)).toBe(id);
    expect(sessionIdOf(event(['theme=dark', `${SESSION_COOKIES[app]}=${id}`]), app)).toBe(id);
  });

  it("reads only its own app's cookie, never the other app's", () => {
    const id = newToken();
    expect(sessionIdOf(withSession(id, 'customer'), 'admin')).toBeUndefined();
    expect(sessionIdOf(withSession(id, 'admin'), 'customer')).toBeUndefined();
    const customerId = newToken();
    const adminId = newToken();
    expect(sessionIdOf(withBoth(customerId, adminId), 'customer')).toBe(customerId);
    expect(sessionIdOf(withBoth(customerId, adminId), 'admin')).toBe(adminId);
  });

  it('never reads a leftover cookie of the one shared session of before (section 4.2)', () => {
    const leftover = event([`${LEFTOVER_SESSION_COOKIE}=${newToken()}`]);
    expect(sessionIdOf(leftover, 'customer')).toBeUndefined();
    expect(sessionIdOf(leftover, 'admin')).toBeUndefined();
  });

  it('names no session without the cookie or with a value that is not a session ID', () => {
    for (const app of ['customer', 'admin'] as const) {
      expect(sessionIdOf(event(), app)).toBeUndefined();
      expect(sessionIdOf(event(['theme=dark']), app)).toBeUndefined();
      expect(sessionIdOf(event([`${LOGIN_COOKIES[app]}=${newToken()}`]), app)).toBeUndefined();
      const id = newToken();
      for (const value of [id.slice(1), `${id}A`, `${id.slice(1)}+`, `${id.slice(1)}/`, `${id.slice(1)}=`, `${id.slice(1)}.`, '']) {
        expect(sessionIdOf(withSession(value, app), app)).toBeUndefined();
      }
    }
  });
});

describe('isSessionOver', () => {
  const session = { expiresAt: Math.floor(T0 / 1000) + SESSION_LIFETIME_S, lastSeenAt: T0 };

  it('ends a session at its absolute expiry, to the millisecond', () => {
    const fresh = { ...session, lastSeenAt: T0 + 28_800_000 - MINUTE };
    expect(isSessionOver(fresh, T0 + 28_800_000 - 1)).toBe(false);
    expect(isSessionOver(fresh, T0 + 28_800_000)).toBe(true);
  });

  it('ends a session idle for more than 30 minutes, and not one idle for exactly 30', () => {
    expect(isSessionOver(session, T0 + SESSION_IDLE_LIMIT_MS)).toBe(false);
    expect(isSessionOver(session, T0 + SESSION_IDLE_LIMIT_MS + 1)).toBe(true);
  });
});

describe('recordAllows', () => {
  const record = { status: 'active', sessionsValidAfter: T0 } as const;

  it('allows a session made after the record cut sessions off', () => {
    expect(recordAllows(record, { createdAtMs: T0 + 1 })).toBe(true);
    expect(recordAllows({ status: 'active', sessionsValidAfter: 0 }, { createdAtMs: T0 })).toBe(true);
  });

  it('refuses a session made in the same millisecond or before, a record turned off, and no record', () => {
    expect(recordAllows(record, { createdAtMs: T0 })).toBe(false);
    expect(recordAllows(record, { createdAtMs: T0 - 1 })).toBe(false);
    expect(recordAllows({ status: 'disabled', sessionsValidAfter: 0 }, { createdAtMs: T0 })).toBe(false);
    expect(recordAllows(undefined, { createdAtMs: T0 })).toBe(false);
  });
});

describe('startSession', () => {
  it('puts a customer session that starts now and ends in 8 hours, and answers its cookie', async () => {
    const { store, clock, customer, profile } = await world();
    const started = await startSession({ store, clock }, event(), customer);
    expect(started.id).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(started.cookie).toBe(sessionCookie('customer', started.id));
    expect(started.cookie.startsWith('__Host-Http-customer-session=')).toBe(true);
    expect(store.calls.map((call) => call.method)).toEqual(['putSession']);
    expect(await store.getSession(started.id)).toEqual({
      role: 'customer',
      sub: profile.cognitoSub,
      customerId: profile.customerId,
      createdAtMs: T0,
      lastSeenAt: T0,
      expiresAt: Math.floor(T0 / 1000) + 28_800,
    });
  });

  it('puts an administrator session with the email to show, and answers the admin cookie', async () => {
    const { store, clock, staff, admin } = await world();
    clock.advance(1234);
    const started = await startSession({ store, clock }, event(), staff);
    expect(started.cookie).toBe(sessionCookie('admin', started.id));
    expect(await store.getSession(started.id)).toEqual({
      role: 'admin',
      sub: admin.sub,
      email: 'robin.sample@example.com',
      createdAtMs: T0 + 1234,
      lastSeenAt: T0 + 1234,
      expiresAt: Math.floor((T0 + 1234) / 1000) + 28_800,
    });
  });

  it.each(['customer', 'admin'] as const)("deletes the session the %s app's cookie named before making a new one", async (app) => {
    const w = await world();
    const { store, clock } = w;
    const identity = app === 'customer' ? w.customer : w.staff;
    const first = await startSession({ store, clock }, event(), identity);
    store.clearCalls();
    const second = await startSession({ store, clock }, withSession(first.id, app), identity);
    expect(second.id).not.toBe(first.id);
    expect(store.calls).toEqual([
      { method: 'deleteSession', args: [first.id] },
      { method: 'putSession', args: [second.id, expect.objectContaining({ role: app })] },
    ]);
    expect(await store.getSession(first.id)).toBeUndefined();
  });

  it("leaves the other app's session alone when one app signs in", async () => {
    const { store, clock, customer, staff } = await world();
    const mine = await startSession({ store, clock }, event(), customer);
    const theirs = await startSession({ store, clock }, event(), staff);
    store.clearCalls();
    const newAdmin = await startSession({ store, clock }, withBoth(mine.id, theirs.id), staff);
    expect(store.calls).toEqual([
      { method: 'deleteSession', args: [theirs.id] },
      { method: 'putSession', args: [newAdmin.id, expect.objectContaining({ role: 'admin' })] },
    ]);
    expect(await store.getSession(mine.id)).toBeDefined();
    store.clearCalls();
    // A customer sign-in reads the customer cookie only, so the admin session named by the admin cookie stays.
    const newCustomer = await startSession({ store, clock }, withSession(newAdmin.id, 'admin'), customer);
    expect(store.calls).toEqual([{ method: 'putSession', args: [newCustomer.id, expect.objectContaining({ role: 'customer' })] }]);
    expect(await store.getSession(newAdmin.id)).toBeDefined();
  });

  it('deletes nothing for a cookie that is not a session ID', async () => {
    const { store, clock, customer } = await world();
    await startSession({ store, clock }, withSession('not-a-session'), customer);
    expect(store.calls.map((call) => call.method)).toEqual(['putSession']);
  });

  it('keeps only the hash of the session ID in the table', async () => {
    const { store, clock, customer } = await world();
    const started = await startSession({ store, clock }, event(), customer);
    expect(JSON.stringify(store.snapshot())).not.toContain(started.id);
  });
});

describe('endSession', () => {
  it("deletes the session the app's cookie names and answers it", async () => {
    const { store, clock, staff } = await world();
    const started = await startSession({ store, clock }, event(), staff);
    const ended = await endSession({ store }, withSession(started.id, 'admin'), 'admin');
    expect(ended).toMatchObject({ role: 'admin', sub: staff.sub });
    expect(await store.getSession(started.id)).toBeUndefined();
    expect(await endSession({ store }, withSession(started.id, 'admin'), 'admin')).toBeUndefined();
  });

  it("ends only the session of its own app when the browser holds both (AZ21)", async () => {
    const { store, clock, customer, staff } = await world();
    const mine = await startSession({ store, clock }, event(), customer);
    const theirs = await startSession({ store, clock }, event(), staff);
    store.clearCalls();
    expect(await endSession({ store }, withBoth(mine.id, theirs.id), 'customer')).toMatchObject({ role: 'customer' });
    expect(store.writeCalls()).toEqual([{ method: 'deleteSession', args: [mine.id] }]);
    expect(await store.getSession(mine.id)).toBeUndefined();
    expect(await store.getSession(theirs.id)).toBeDefined();
  });

  it("reads and writes nothing without a session ID in the app's own cookie", async () => {
    const { store, clock, staff } = await world();
    const theirs = await startSession({ store, clock }, event(), staff);
    store.clearCalls();
    expect(await endSession({ store }, event(), 'customer')).toBeUndefined();
    expect(await endSession({ store }, withSession('short'), 'customer')).toBeUndefined();
    expect(await endSession({ store }, withSession(theirs.id, 'admin'), 'customer')).toBeUndefined();
    expect(await endSession({ store }, event([`${LEFTOVER_SESSION_COOKIE}=${theirs.id}`]), 'admin')).toBeUndefined();
    expect(store.calls).toEqual([]);
    expect(await store.getSession(theirs.id)).toBeDefined();
  });
});

describe('requireSession', () => {
  it('refuses a request without a session cookie, reading nothing', async () => {
    const { store, clock } = await world();
    expect(await requireSession({ store, clock }, event(), 'customer')).toEqual({ ok: false, failure: 'signed_out' });
    expect(await requireSession({ store, clock }, withSession('x'.repeat(42)), 'any', 'customer')).toEqual({ ok: false, failure: 'signed_out' });
    expect(store.calls).toEqual([]);
  });

  it("refuses a request that carries only the other app's cookie, reading nothing (D39)", async () => {
    const { store, clock, customer, staff } = await world();
    const mine = await startSession({ store, clock }, event(), customer);
    const theirs = await startSession({ store, clock }, event(), staff);
    store.clearCalls();
    expect(await requireSession({ store, clock }, withSession(mine.id, 'customer'), 'admin')).toEqual({ ok: false, failure: 'signed_out' });
    expect(await requireSession({ store, clock }, withSession(theirs.id, 'admin'), 'customer')).toEqual({ ok: false, failure: 'signed_out' });
    expect(await requireSession({ store, clock }, withSession(mine.id, 'customer'), 'any', 'admin')).toEqual({ ok: false, failure: 'signed_out' });
    expect(await requireSession({ store, clock }, withSession(theirs.id, 'admin'), 'any', 'customer')).toEqual({ ok: false, failure: 'signed_out' });
    expect(store.calls).toEqual([]);
  });

  it('refuses a route of role any when the request names no app, reading nothing', async () => {
    const { store, clock, customer } = await world();
    const mine = await startSession({ store, clock }, event(), customer);
    store.clearCalls();
    expect(await requireSession({ store, clock }, withBoth(mine.id, mine.id), 'any')).toEqual({ ok: false, failure: 'signed_out' });
    expect(store.calls).toEqual([]);
  });

  it('never reads a leftover cookie of the one shared session of before', async () => {
    const { store, clock, customer } = await world();
    const mine = await startSession({ store, clock }, event(), customer);
    store.clearCalls();
    const leftover = event([`${LEFTOVER_SESSION_COOKIE}=${mine.id}`]);
    expect(await requireSession({ store, clock }, leftover, 'customer')).toEqual({ ok: false, failure: 'signed_out' });
    expect(await requireSession({ store, clock }, leftover, 'any', 'customer')).toEqual({ ok: false, failure: 'signed_out' });
    expect(store.calls).toEqual([]);
  });

  it('refuses an unknown session without writing', async () => {
    const { store, clock } = await world();
    expect(await requireSession({ store, clock }, withSession(newToken(), 'admin'), 'admin')).toEqual({ ok: false, failure: 'signed_out' });
    expect(store.calls.map((call) => call.method)).toEqual(['getSession']);
  });

  it('accepts a customer session with its profile, and an administrator session with its record', async () => {
    const { store, clock, customer, staff, profile, admin } = await world();
    const mine = await startSession({ store, clock }, event(), customer);
    const theirs = await startSession({ store, clock }, event(), staff);
    store.clearCalls();
    const customerCheck = await requireSession({ store, clock }, withSession(mine.id), 'customer');
    expect(customerCheck).toEqual({
      ok: true,
      session: { role: 'customer', id: mine.id, record: await store.getSession(mine.id), profile },
    });
    const adminCheck = await requireSession({ store, clock }, withSession(theirs.id, 'admin'), 'admin');
    expect(adminCheck).toEqual({ ok: true, session: { role: 'admin', id: theirs.id, record: await store.getSession(theirs.id), admin } });
    expect(store.writeCalls()).toEqual([]);
  });

  it("accepts, where the route asks for any, the session of the request's app and only that one", async () => {
    const { store, clock, customer, staff } = await world();
    const mine = await startSession({ store, clock }, event(), customer);
    const theirs = await startSession({ store, clock }, event(), staff);
    const both = withBoth(mine.id, theirs.id);
    expect(await requireSession({ store, clock }, both, 'any', 'customer')).toMatchObject({ ok: true, session: { role: 'customer', id: mine.id } });
    expect(await requireSession({ store, clock }, both, 'any', 'admin')).toMatchObject({ ok: true, session: { role: 'admin', id: theirs.id } });
    expect(await requireSession({ store, clock }, both, 'customer')).toMatchObject({ ok: true, session: { id: mine.id } });
    expect(await requireSession({ store, clock }, both, 'admin')).toMatchObject({ ok: true, session: { id: theirs.id } });
  });

  it('answers not_found for a session of the other role under the route\'s cookie, keeping the session and writing nothing', async () => {
    const { store, clock, customer, staff } = await world();
    const mine = await startSession({ store, clock }, event(), customer);
    const theirs = await startSession({ store, clock }, event(), staff);
    store.clearCalls();
    clock.advance(10 * MINUTE);
    expect(await requireSession({ store, clock }, withSession(mine.id, 'admin'), 'admin')).toEqual({ ok: false, failure: 'not_found' });
    expect(await requireSession({ store, clock }, withSession(theirs.id, 'customer'), 'customer')).toEqual({ ok: false, failure: 'not_found' });
    expect(store.calls.map((call) => call.method)).toEqual(['getSession', 'getSession']);
    expect(await store.getSession(mine.id)).toBeDefined();
    expect(await store.getSession(theirs.id)).toBeDefined();
  });

  it("answers signed_out where the route asks for any and the app's cookie names a session of the other role, keeping it", async () => {
    const { store, clock, customer, staff } = await world();
    const mine = await startSession({ store, clock }, event(), customer);
    const theirs = await startSession({ store, clock }, event(), staff);
    store.clearCalls();
    expect(await requireSession({ store, clock }, withSession(mine.id, 'admin'), 'any', 'admin')).toEqual({ ok: false, failure: 'signed_out' });
    expect(await requireSession({ store, clock }, withSession(theirs.id, 'customer'), 'any', 'customer')).toEqual({ ok: false, failure: 'signed_out' });
    expect(store.calls.map((call) => call.method)).toEqual(['getSession', 'getSession']);
    expect(await store.getSession(mine.id)).toBeDefined();
    expect(await store.getSession(theirs.id)).toBeDefined();
  });

  it('ends a session idle for more than 30 minutes, and keeps one idle for exactly 30', async () => {
    const { store, clock, customer } = await world();
    const kept = await startSession({ store, clock }, event(), customer);
    clock.advance(SESSION_IDLE_LIMIT_MS);
    expect(await requireSession({ store, clock }, withSession(kept.id), 'customer')).toMatchObject({ ok: true });

    const dropped = await startSession({ store, clock }, event(), customer);
    clock.advance(SESSION_IDLE_LIMIT_MS + 1);
    store.clearCalls();
    expect(await requireSession({ store, clock }, withSession(dropped.id), 'customer')).toEqual({ ok: false, failure: 'signed_out' });
    expect(store.calls.map((call) => call.method)).toEqual(['getSession', 'deleteSession']);
    expect(await store.getSession(dropped.id)).toBeUndefined();
  });

  it('ends an expired session even on a route of the other role', async () => {
    const { store, clock, staff } = await world();
    const theirs = await startSession({ store, clock }, event(), staff);
    clock.advance(SESSION_IDLE_LIMIT_MS + 1);
    expect(await requireSession({ store, clock }, withSession(theirs.id, 'customer'), 'customer')).toEqual({ ok: false, failure: 'signed_out' });
    expect(await store.getSession(theirs.id)).toBeUndefined();
  });

  it('keeps an active session for 8 hours and ends it at the 8th, however active', async () => {
    const { store, clock, customer } = await world();
    const started = await startSession({ store, clock }, event(), customer);
    for (let elapsed = 0; elapsed < 28_800_000 - 20 * MINUTE; elapsed += 20 * MINUTE) {
      clock.advance(20 * MINUTE);
      expect(await requireSession({ store, clock }, withSession(started.id), 'customer')).toMatchObject({ ok: true });
    }
    clock.set(T0 + 28_800_000 - 1);
    expect(await requireSession({ store, clock }, withSession(started.id), 'customer')).toMatchObject({ ok: true });
    clock.set(T0 + 28_800_000);
    expect(await requireSession({ store, clock }, withSession(started.id), 'customer')).toEqual({ ok: false, failure: 'signed_out' });
    expect(await store.getSession(started.id)).toBeUndefined();
  });

  it('records activity only when the last record is more than 5 minutes old', async () => {
    const { store, clock, staff } = await world();
    const started = await startSession({ store, clock }, event(), staff);
    store.clearCalls();
    clock.advance(SESSION_TOUCH_INTERVAL_MS);
    await requireSession({ store, clock }, withSession(started.id, 'admin'), 'admin');
    expect(store.writeCalls()).toEqual([]);
    clock.advance(1);
    await requireSession({ store, clock }, withSession(started.id, 'admin'), 'admin');
    expect(store.writeCalls()).toEqual([{ method: 'touchSession', args: [started.id, T0 + SESSION_TOUCH_INTERVAL_MS + 1] }]);
    expect((await store.getSession(started.id))?.lastSeenAt).toBe(T0 + SESSION_TOUCH_INTERVAL_MS + 1);
  });

  it('counts the idle time from the last recorded activity, not the last request', async () => {
    const { store, clock, customer } = await world();
    const started = await startSession({ store, clock }, event(), customer);
    clock.advance(SESSION_TOUCH_INTERVAL_MS);
    expect(await requireSession({ store, clock }, withSession(started.id), 'customer')).toMatchObject({ ok: true });
    clock.set(T0 + SESSION_IDLE_LIMIT_MS + 1);
    expect(await requireSession({ store, clock }, withSession(started.id), 'customer')).toEqual({ ok: false, failure: 'signed_out' });
  });

  it('answers signed_out when the session is deleted between the check and the touch', async () => {
    const { store, clock, customer } = await world();
    const started = await startSession({ store, clock }, event(), customer);
    clock.advance(SESSION_TOUCH_INTERVAL_MS + 1);
    store.failNext('touchSession', new ItemMissingError());
    expect(await requireSession({ store, clock }, withSession(started.id), 'customer')).toEqual({ ok: false, failure: 'signed_out' });
  });

  it('throws any other failure of the touch as it is', async () => {
    const { store, clock, customer } = await world();
    const started = await startSession({ store, clock }, event(), customer);
    clock.advance(SESSION_TOUCH_INTERVAL_MS + 1);
    const outage = new Error('throttled');
    store.failNext('touchSession', outage);
    await expect(requireSession({ store, clock }, withSession(started.id), 'customer')).rejects.toBe(outage);
  });

  describe('a customer session whose profile no longer allows it', () => {
    async function refusedAfter(change: (w: World) => Promise<void>): Promise<void> {
      const w = await world();
      const started = await startSession({ store: w.store, clock: w.clock }, event(), w.customer);
      await change(w);
      w.store.clearCalls();
      expect(await requireSession({ store: w.store, clock: w.clock }, withSession(started.id), 'customer')).toEqual({
        ok: false,
        failure: 'signed_out',
      });
      expect(w.store.calls.map((call) => call.method)).toEqual(['getSession', 'getCustomer', 'deleteSession']);
      expect(await w.store.getSession(started.id)).toBeUndefined();
    }

    it('ends when the login is turned off in the same millisecond the session was made', async () => {
      await refusedAfter(({ store, profile }) => store.disableCustomer(profile.customerId, T0));
    });

    it('ends when the login is turned off and on again, because the cut-off stays', async () => {
      await refusedAfter(async ({ store, profile, clock }) => {
        clock.advance(MINUTE);
        await store.disableCustomer(profile.customerId, clock.now());
        await store.enableCustomer(profile.customerId, clock.now());
      });
    });

    it('ends when the profile is gone', async () => {
      const w = await world();
      const orphan: SessionRecord = {
        role: 'customer',
        sub: newId(),
        customerId: newId(),
        createdAtMs: T0,
        lastSeenAt: T0,
        expiresAt: Math.floor(T0 / 1000) + SESSION_LIFETIME_S,
      };
      const id = newToken();
      await w.store.putSession(id, orphan);
      w.store.clearCalls();
      expect(await requireSession({ store: w.store, clock: w.clock }, withSession(id), 'any', 'customer')).toEqual({ ok: false, failure: 'signed_out' });
      expect(w.store.calls.map((call) => call.method)).toEqual(['getSession', 'getCustomer', 'deleteSession']);
    });

    it('lasts when the cut-off is before the session was made', async () => {
      const w = await world();
      await w.store.disableCustomer(w.profile.customerId, T0 - 1);
      await w.store.enableCustomer(w.profile.customerId, T0 - 1);
      const started = await startSession({ store: w.store, clock: w.clock }, event(), w.customer);
      expect(await requireSession({ store: w.store, clock: w.clock }, withSession(started.id), 'customer')).toMatchObject({ ok: true });
    });
  });

  describe('an administrator session whose record no longer allows it', () => {
    async function refusedWith(admin: AdminRecord | undefined): Promise<void> {
      const w = await world();
      const store = new MemoryStore();
      if (admin !== undefined) store.seedAdmin({ ...admin, sub: w.admin.sub });
      const started = await startSession({ store, clock: w.clock }, event(), w.staff);
      store.clearCalls();
      expect(await requireSession({ store, clock: w.clock }, withSession(started.id, 'admin'), 'admin')).toEqual({
        ok: false,
        failure: 'signed_out',
      });
      expect(store.calls.map((call) => call.method)).toEqual(['getSession', 'getAdmin', 'deleteSession']);
      expect(await store.getSession(started.id)).toBeUndefined();
    }

    it('ends without an administrator record', async () => {
      await refusedWith(undefined);
    });

    it('ends when the record is turned off', async () => {
      await refusedWith({ sub: '', status: 'disabled', sessionsValidAfter: 0, createdAt: isoUtc(T0) });
    });

    it('ends when the record cuts sessions off in the same millisecond the session was made', async () => {
      await refusedWith({ sub: '', status: 'active', sessionsValidAfter: T0, createdAt: isoUtc(T0) });
    });
  });

  it('throws a failed read as it is', async () => {
    const { store, clock } = await world();
    const outage = new Error('down');
    store.failNext('getSession', outage);
    await expect(requireSession({ store, clock }, withSession(newToken()), 'any', 'customer')).rejects.toBe(outage);
  });
});
