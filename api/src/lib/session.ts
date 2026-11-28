/**
 * Server-side sessions (decision D8 and section 4.2 of the specification).
 *
 * The browser holds only the session ID, a 256-bit random value in the
 * HttpOnly cookie of its app, `__Host-Http-customer-session` or
 * `__Host-Http-admin-session` (D39); the table holds the session under
 * the SHA-256 hash of that ID (keys.ts), so reading the table never yields a
 * usable cookie. A session ends on the server: at sign-out, 8 hours after it
 * was made, after 30 minutes without recorded activity, and when its customer
 * or administrator record is turned off or names a later
 * `sessionsValidAfter`. Each app reads only its own cookie, so a customer who
 * is also signed in as an administrator in the same browser keeps two
 * separate sessions (section 7, "One application attacking another"). OWASP asks for timeouts enforced on the server and
 * for sessions that end on the server
 * (https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html).
 *
 * Times: `createdAtMs` and `lastSeenAt` are epoch milliseconds, the clock's
 * unit; `expiresAt` is epoch seconds, because it is also the item's TTL,
 * which DynamoDB reads in seconds
 * (https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/time-to-live-ttl-before-you-start.html).
 */
import type { SessionRole } from '../contract.ts';
import { epochSeconds, type Clock } from './clock.ts';
import { SESSION_COOKIES, SESSION_MAX_AGE_S, readCookie, sessionCookie, type HttpEvent } from './http.ts';
import { newToken } from './keys.ts';
import {
  ItemMissingError,
  type AdminRecord,
  type AdminSessionRecord,
  type CustomerProfile,
  type CustomerSessionRecord,
  type SessionRecord,
  type Store,
} from './store.ts';

/** The absolute lifetime of a session: 8 hours, the same as the cookie's Max-Age. */
export const SESSION_LIFETIME_S = SESSION_MAX_AGE_S;
/** A session with no recorded activity for longer than this is over: 30 minutes. */
export const SESSION_IDLE_LIMIT_MS = 1_800_000;
/** `lastSeenAt` is written only when it is older than this, to limit writes: 5 minutes. */
export const SESSION_TOUCH_INTERVAL_MS = 300_000;

/** A session ID as newToken makes it: 32 bytes in base64url, 43 characters. */
const SESSION_ID = /^[A-Za-z0-9_-]{43}$/;

/** The store methods sessions use. */
export type SessionStore = Pick<
  Store,
  'putSession' | 'getSession' | 'touchSession' | 'deleteSession' | 'getCustomer' | 'getAdmin'
>;

export interface SessionDeps {
  readonly store: SessionStore;
  readonly clock: Clock;
}

/** Who a new session is for: a customer from the customer pool, or an administrator from the admin pool. */
export type SessionIdentity =
  | { readonly role: 'customer'; readonly sub: string; readonly customerId: string }
  | { readonly role: 'admin'; readonly sub: string; readonly email: string };

/** A customer session that passed every check, with the profile the check read. */
export interface CustomerSession {
  readonly role: 'customer';
  /** The session ID from the cookie. */
  readonly id: string;
  readonly record: CustomerSessionRecord;
  readonly profile: CustomerProfile;
}

/** An administrator session that passed every check, with the record the check read. */
export interface AdminSession {
  readonly role: 'admin';
  readonly id: string;
  readonly record: AdminSessionRecord;
  readonly admin: AdminRecord;
}

export type ValidSession = CustomerSession | AdminSession;

/** What a route asks of the session: one role, or `any` for either. */
export type SessionRequirement = 'any' | SessionRole;

export type SessionOf<R extends SessionRequirement> = R extends 'customer'
  ? CustomerSession
  : R extends 'admin'
    ? AdminSession
    : ValidSession;

/**
 * Why a session was refused: `signed_out` (401) when there is no valid
 * session, `not_found` (404) when it is valid but of the other role.
 */
export type SessionFailure = 'signed_out' | 'not_found';

export type SessionCheck<S> = { readonly ok: true; readonly session: S } | { readonly ok: false; readonly failure: SessionFailure };

const SIGNED_OUT = Object.freeze({ ok: false, failure: 'signed_out' } as const);
const NOT_FOUND = Object.freeze({ ok: false, failure: 'not_found' } as const);

/**
 * The session ID in the app's own session cookie, when it has the shape of
 * one; anything else names no session. No other cookie is read: neither the
 * other app's nor the one shared session cookie of the time before each app
 * had its own, which ends with its own `Max-Age` (section 4.2).
 */
export function sessionIdOf(event: HttpEvent, app: SessionRole): string | undefined {
  const value = readCookie(event, SESSION_COOKIES[app]);
  return value !== undefined && SESSION_ID.test(value) ? value : undefined;
}

/** True when the session is past its absolute expiry or has been idle too long, at `nowMs`. */
export function isSessionOver(session: Pick<SessionRecord, 'expiresAt' | 'lastSeenAt'>, nowMs: number): boolean {
  return nowMs >= session.expiresAt * 1000 || nowMs - session.lastSeenAt > SESSION_IDLE_LIMIT_MS;
}

/**
 * True when a customer or administrator record still allows a session: it is
 * `active`, and the session was made after its `sessionsValidAfter`; a
 * session made in that same millisecond is refused.
 */
export function recordAllows(
  record: Pick<CustomerProfile | AdminRecord, 'status' | 'sessionsValidAfter'> | undefined,
  session: Pick<SessionRecord, 'createdAtMs'>,
): boolean {
  return record !== undefined && record.status === 'active' && session.createdAtMs > record.sessionsValidAfter;
}

/**
 * Starts a session after a successful callback (section 4.4, steps 5 and 6):
 * deletes the session the request's cookie of the identity's app names, if
 * any, and no session of the other app; makes a new session ID; and puts the
 * session with `createdAtMs` and `lastSeenAt` now and `expiresAt` 8 hours
 * later. Answers the ID and the `Set-Cookie` value of that app's cookie.
 */
export async function startSession(
  deps: SessionDeps,
  event: HttpEvent,
  identity: SessionIdentity,
): Promise<{ id: string; cookie: string }> {
  const previous = sessionIdOf(event, identity.role);
  if (previous !== undefined) await deps.store.deleteSession(previous);
  const now = deps.clock.now();
  const id = newToken();
  const times = { sub: identity.sub, createdAtMs: now, lastSeenAt: now, expiresAt: epochSeconds(now) + SESSION_LIFETIME_S };
  const record: SessionRecord =
    identity.role === 'customer'
      ? { role: 'customer', customerId: identity.customerId, ...times }
      : { role: 'admin', email: identity.email, ...times };
  await deps.store.putSession(id, record);
  return { id, cookie: sessionCookie(identity.role, id) };
}

/**
 * Ends the session the app's own cookie names, if any (section 5.5), and
 * answers the session it deleted. The other app's session is not touched.
 * Without a session ID it reads and writes nothing.
 */
export async function endSession(deps: Pick<SessionDeps, 'store'>, event: HttpEvent, app: SessionRole): Promise<SessionRecord | undefined> {
  const id = sessionIdOf(event, app);
  return id === undefined ? undefined : deps.store.deleteSession(id);
}

/**
 * The session check of section 4.2, run before every route whose role is
 * not `none`:
 *
 * 1. Pick the app: the route's role for a `customer` or `admin` route,
 *    otherwise `originApp`, the app of the request's `Origin`. Read that
 *    app's session cookie and no other. No app, no cookie, or a value that
 *    is not a session ID → `signed_out`.
 * 2. GetItem of the session; missing → `signed_out`.
 * 3. Past `expiresAt`, or more than 30 minutes since `lastSeenAt` → delete it, `signed_out`.
 * 4. For a `customer` or `admin` route, a session of the other role → `not_found`; nothing is written.
 * 5. Customer session: its profile missing, not `active`, or with
 *    `createdAtMs ≤ sessionsValidAfter` → delete it, `signed_out`.
 * 6. Administrator session: the same with its `ADMIN#` record.
 * 7. More than 5 minutes since `lastSeenAt` → UpdateItem `lastSeenAt = now`.
 *    A session deleted in between, by a sign-out in another tab, is
 *    `signed_out`.
 *
 * `any` (`GET /api/me`) runs every step but the fourth. So that the portal's
 * origin can only answer the customer form and the admin app's only the
 * admin form (section 4.4), a session of the other role under the app's
 * cookie is no session of that app there: `signed_out`, and nothing is
 * written, because it is the other app's session.
 */
export async function requireSession<R extends SessionRequirement>(
  deps: SessionDeps,
  event: HttpEvent,
  role: R,
  originApp?: SessionRole,
): Promise<SessionCheck<SessionOf<R>>> {
  const { store, clock } = deps;
  const app = role === 'any' ? originApp : (role as SessionRole);
  if (app === undefined) return SIGNED_OUT;
  const id = sessionIdOf(event, app);
  if (id === undefined) return SIGNED_OUT;
  const record = await store.getSession(id);
  if (record === undefined) return SIGNED_OUT;
  const now = clock.now();
  if (isSessionOver(record, now)) {
    await store.deleteSession(id);
    return SIGNED_OUT;
  }
  if (record.role !== app) return role === 'any' ? SIGNED_OUT : NOT_FOUND;

  let session: ValidSession;
  if (record.role === 'customer') {
    const profile = await store.getCustomer(record.customerId);
    if (!recordAllows(profile, record)) {
      await store.deleteSession(id);
      return SIGNED_OUT;
    }
    session = { role: 'customer', id, record, profile: profile as CustomerProfile };
  } else {
    const admin = await store.getAdmin(record.sub);
    if (!recordAllows(admin, record)) {
      await store.deleteSession(id);
      return SIGNED_OUT;
    }
    session = { role: 'admin', id, record, admin: admin as AdminRecord };
  }

  if (now - record.lastSeenAt > SESSION_TOUCH_INTERVAL_MS) {
    try {
      await store.touchSession(id, now);
    } catch (thrown) {
      if (thrown instanceof ItemMissingError) return SIGNED_OUT;
      throw thrown;
    }
  }
  return { ok: true, session: session as SessionOf<R> };
}
