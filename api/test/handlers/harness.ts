/**
 * The world the handler and authorization tests run in (section 9.2 of the
 * specification): the real routers of the three functions inside the real
 * `wrapHandler`, the in-memory store, a manual clock, a logger that collects
 * its lines, and fakes of S3, the customer pool and both pools' managed
 * login that answer in the process. The S3 and Cognito clients are the real
 * SDK clients, so the SDK's own serializers run; nothing leaves the process.
 *
 * Seed data (section 9.2): customers A and B, each with one receipt (RA, RB);
 * customer C, turned off; administrator D with an active `ADMIN#` record;
 * administrator E, a pool user with no `ADMIN#` record; sessions S_A, S_B,
 * S_C and S_D. Every name, address and title is invented.
 *
 * Each app has its own session cookie and origin (D39). A request goes, by
 * default, from the page of the route's own app with that app's session
 * cookie: the role of a `customer` or `admin` route, the app a login or
 * callback path names, and for sign-out and `GET /api/me` the app of the
 * session's role. So "as S_A" on an admin route presents S_A's ID in the
 * admin cookie, the case step 4 of section 4.2 answers with 404; the options
 * `app` and `cookieApp` send a request from another app or with another
 * app's cookie, for the D39 rows.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { Config } from '../../src/config.ts';
import type { SessionRole } from '../../src/contract.ts';
import { createAdminRouter, type AdminDeps } from '../../src/handlers/admin.ts';
import { createAuthRouter, type AuthDeps } from '../../src/handlers/auth.ts';
import { createCustomerRouter, type CustomerDeps } from '../../src/handlers/customer.ts';
import type { RouterDeps } from '../../src/handlers/router.ts';
import { isoUtc, manualClock, utcDate, type ManualClock } from '../../src/lib/clock.ts';
import { createReceiptFiles, type ReceiptFiles } from '../../src/lib/files.ts';
import {
  LOGIN_COOKIES,
  SESSION_COOKIES,
  appOrigin,
  originApp,
  wrapHandler,
  type Handler,
  type HttpEvent,
  type HttpResponse,
} from '../../src/lib/http.ts';
import { newToken, sessionKey } from '../../src/lib/keys.ts';
import { createLogger, type Logger } from '../../src/lib/log.ts';
import { createSignIn, type SignIn } from '../../src/lib/oidc.ts';
import { startSession, type SessionIdentity } from '../../src/lib/session.ts';
import { MemoryStore } from '../../src/lib/store-memory.ts';
import {
  STORE_METHODS,
  newCustomerProfile,
  newReceiptRecord,
  type CustomerProfile,
  type ReceiptRecord,
  type Store,
  type StoreMethod,
} from '../../src/lib/store.ts';
import { createCustomerLogins, type CustomerLogins } from '../../src/lib/users.ts';
import { findRoute, routeKey, type Route, type RouteFunction } from '../../src/routes.ts';
import {
  createFakeProvider,
  fakeCognito,
  fakeS3,
  s3Error,
  testConfig,
  type CognitoAnswer,
  type FakeHttpAnswer,
  type FakeProvider,
  type FakeSignIn,
} from '../fixtures/fake-provider.ts';

/** A valid receipt PDF of the U3 fixtures. */
export const PDF = readFileSync(new URL('../fixtures/pdf/receipt.pdf', import.meta.url));

/** The body of a new customer, as the "Add customer" form sends it. */
export const NEW_CUSTOMER = Object.freeze({
  companyName: 'Dogwood Transit Sample',
  contactName: 'Drew Sample',
  email: 'drew.contact@example.com',
  phone: '612-555-0199',
});

/** The title of an upload. */
export const NEW_RECEIPT_TITLE = 'Dogwood fuel pump sample';

/** The route of a routeKey; a key the table does not hold fails the test. */
export function route(key: string): Route {
  const found = findRoute(key);
  if (found === undefined) throw new Error(`No route ${key}`);
  return found;
}

// ---------------------------------------------------------------------------
// The customer pool
// ---------------------------------------------------------------------------

interface PoolUser {
  username: string;
  sub: string;
  status: string;
  enabled: boolean;
}

/**
 * A fake of the customer pool's admin API, holding its users: AdminCreateUser
 * (with and without `MessageAction: RESEND`), AdminDisableUser,
 * AdminEnableUser, AdminDeleteUser and ListUsers with an optional
 * `sub = "…"` filter, answering as the API reference documents
 * (https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_Operations.html).
 */
export function fakeUserPool(region: string) {
  const users = new Map<string, PoolUser>();
  const failures = new Map<string, CognitoAnswer[]>();
  const view = (user: PoolUser) => ({
    Username: user.username,
    Attributes: [{ Name: 'sub', Value: user.sub }],
    UserStatus: user.status,
    Enabled: user.enabled,
  });
  const { client, calls } = fakeCognito(region, (call): CognitoAnswer => {
    const failure = failures.get(call.operation)?.shift();
    if (failure !== undefined) return failure;
    const username = String(call.input.Username ?? '');
    const user = users.get(username);
    switch (call.operation) {
      case 'AdminCreateUser': {
        if (call.input.MessageAction === 'RESEND') {
          if (user === undefined) return { error: 'UserNotFoundException' };
          if (user.status !== 'FORCE_CHANGE_PASSWORD') return { error: 'UnsupportedUserStateException' };
          return { output: { User: view(user) } };
        }
        if (user !== undefined) return { error: 'UsernameExistsException', message: 'User account already exists.' };
        const created: PoolUser = { username, sub: randomUUID(), status: 'FORCE_CHANGE_PASSWORD', enabled: true };
        users.set(username, created);
        return { output: { User: view(created) } };
      }
      case 'AdminDisableUser':
      case 'AdminEnableUser':
      case 'AdminDeleteUser': {
        if (user === undefined) return { error: 'UserNotFoundException' };
        if (call.operation === 'AdminDeleteUser') users.delete(username);
        else user.enabled = call.operation === 'AdminEnableUser';
        return { output: {} };
      }
      case 'ListUsers': {
        const filter = typeof call.input.Filter === 'string' ? /^sub = "(.*)"$/.exec(call.input.Filter)?.[1] : undefined;
        return { output: { Users: [...users.values()].filter((each) => filter === undefined || each.sub === filter).map(view) } };
      }
      default:
        return { error: 'InvalidParameterException' };
    }
  });
  return {
    client,
    calls,
    users,
    /** Adds a user, as an earlier AdminCreateUser did, and answers its `sub`. */
    add(username: string, status = 'CONFIRMED', enabled = true): string {
      const sub = randomUUID();
      users.set(username, { username, sub, status, enabled });
      return sub;
    },
    /** Makes the next call of an operation answer this way; several are used in order. */
    failNext(operation: string, answer: CognitoAnswer): void {
      failures.set(operation, [...(failures.get(operation) ?? []), answer]);
    },
  };
}

// ---------------------------------------------------------------------------
// The receipts bucket
// ---------------------------------------------------------------------------

/**
 * A fake of the receipts bucket: PutObject with `If-None-Match: *` answers
 * 412 for a key that exists (https://docs.aws.amazon.com/AmazonS3/latest/API/API_PutObject.html),
 * DeleteObject answers 204.
 */
export function fakeBucket(region: string) {
  const objects = new Map<string, Buffer>();
  const failures: { method: string | undefined; answer: FakeHttpAnswer }[] = [];
  const { client, requests } = fakeS3(region, (request): FakeHttpAnswer => {
    const index = failures.findIndex((failure) => failure.method === undefined || failure.method === request.method);
    if (index !== -1) return failures.splice(index, 1)[0]!.answer;
    const key = decodeURIComponent(request.path.slice(1));
    if (request.method === 'PUT') {
      if (request.headers['if-none-match'] === '*' && objects.has(key)) {
        return s3Error(412, 'PreconditionFailed', 'At least one of the pre-conditions you specified did not hold');
      }
      objects.set(key, request.body);
      return { statusCode: 200, headers: { etag: '"0123456789abcdef"' } };
    }
    if (request.method === 'DELETE') {
      objects.delete(key);
      return { statusCode: 204 };
    }
    return s3Error(405, 'MethodNotAllowed', 'The specified method is not allowed against this resource.');
  });
  return {
    client,
    requests,
    objects,
    /** Makes the next request, or the next of one HTTP method, answer this way; several are used in order. */
    failNext(answer: FakeHttpAnswer, method?: 'PUT' | 'DELETE'): void {
      failures.push({ method, answer });
    },
  };
}

/** A store that delegates every method to `base`, except the ones `overrides` replaces. */
export function storeWith(base: Store, overrides: Partial<Store>): Store {
  const store: Partial<Record<StoreMethod, unknown>> = {};
  for (const method of STORE_METHODS) store[method] = overrides[method] ?? base[method].bind(base);
  return store as Store;
}

/** One call of the receipt files, as the spy recorded it. */
export interface FilesCall {
  method: keyof ReceiptFiles;
  args: unknown[];
}

/** Wraps the receipt files so every call is recorded, the presigner's among them. */
function spyFiles(files: ReceiptFiles, calls: FilesCall[]): ReceiptFiles {
  return {
    put: (...args) => (calls.push({ method: 'put', args }), files.put(...args)),
    delete: (...args) => (calls.push({ method: 'delete', args }), files.delete(...args)),
    downloadUrl: (...args) => (calls.push({ method: 'downloadUrl', args }), files.downloadUrl(...args)),
  };
}

// ---------------------------------------------------------------------------
// The world
// ---------------------------------------------------------------------------

/** A seeded customer. */
export interface SeededCustomer {
  profile: CustomerProfile;
  receipt: ReceiptRecord;
}

/** What a request carries besides its route. */
export interface RequestOptions {
  /** A session ID, sent in the session cookie of `cookieApp`. */
  session?: string;
  /**
   * The app the request comes from: on a fetch route the `Origin` of its
   * page, and the app whose session cookie carries `session`. By default
   * the route's own app (see the file comment).
   */
  app?: SessionRole;
  /** The app whose session cookie carries `session`, when it is not `app`. */
  cookieApp?: SessionRole;
  /** More cookie entries, as API Gateway passes them. */
  cookies?: string[];
  pathParameters?: Record<string, string>;
  query?: string;
  /** Replaces the default headers: for a fetch route, the three CSRF headers of the app's own page. */
  headers?: Record<string, string>;
  body?: string;
  isBase64Encoded?: boolean;
}

/** A sign-in that reached the callback: its answer, the callback's code and state, and the new session ID. */
export interface SignInRun {
  response: HttpResponse;
  code: string;
  state: string;
  session: string | undefined;
}

/** Every log line written in any world of the test file, for the log check of AZ17. */
export const allLogLines: string[] = [];

/**
 * Every value no log line may hold (AZ17): the seeded emails, names, phones
 * and titles, every session ID, login state and code, and every URL
 * signature a response carried.
 */
export const sensitiveValues = new Set<string>([...Object.values(NEW_CUSTOMER), NEW_RECEIPT_TITLE]);

/** Records the values of a response that no log may hold: a session cookie's value and a presigned URL's signature. */
function recordSensitive(response: HttpResponse): void {
  for (const cookie of response.cookies ?? []) {
    const value = cookie.slice(cookie.indexOf('=') + 1, cookie.indexOf(';'));
    if (value !== '') sensitiveValues.add(value);
  }
  const location = response.headers.Location;
  const signature = location === undefined ? null : new URL(location).searchParams.get('X-Amz-Signature');
  if (signature !== null) sensitiveValues.add(signature);
}

/** Builds a fresh world with the seed data. */
export async function createWorld(env: 'msp-dev.json' | 'msp-prod.json' = 'msp-dev.json') {
  const config: Config = testConfig(env);
  const clock: ManualClock = manualClock(Date.now());
  const store = new MemoryStore();
  const lines: string[] = [];
  const logger: Logger = createLogger((line) => {
    lines.push(line);
    allLogLines.push(line);
  }, clock);
  const bucket = fakeBucket(config.region);
  const filesCalls: FilesCall[] = [];
  const files = spyFiles(createReceiptFiles({ s3: bucket.client, bucket: config.receiptsBucket, clock }), filesCalls);
  const pool = fakeUserPool(config.region);
  const logins: CustomerLogins = createCustomerLogins({ cognito: pool.client, poolId: config.customer.poolId });
  const provider: FakeProvider = createFakeProvider(config);
  const providerCognito = provider.cognito();
  const signIn: SignIn = createSignIn({ config, cognito: providerCognito.client, loginStates: store, clock, fetch: provider.fetch });
  const shared: RouterDeps = { config, store, clock, logger };
  const routers: Record<RouteFunction, Handler> = {
    auth: createAuthRouter({ ...shared, signIn }),
    customer: createCustomerRouter({ ...shared, files }),
    admin: createAdminRouter({ ...shared, files, logins }),
  };
  const wrap = (router: Handler): Handler => wrapHandler(router, { origins: config, logger, clock });
  const handlers: Record<RouteFunction, Handler> = {
    auth: wrap(routers.auth),
    customer: wrap(routers.customer),
    admin: wrap(routers.admin),
  };
  /** The wrapped handlers of one function built with some dependencies replaced, for the failure paths. */
  const authWith = (overrides: Partial<AuthDeps>): Handler => wrap(createAuthRouter({ ...shared, signIn, ...overrides }));
  const customerWith = (overrides: Partial<CustomerDeps>): Handler => wrap(createCustomerRouter({ ...shared, files, ...overrides }));
  const adminWith = (overrides: Partial<AdminDeps>): Handler => wrap(createAdminRouter({ ...shared, files, logins, ...overrides }));

  // Seed data.
  const seedCustomer = async (letter: string, companyName: string, contactName: string, phone?: string): Promise<SeededCustomer> => {
    const email = `${letter.toLowerCase()}.contact@example.com`;
    const cognitoSub = pool.add(email);
    const profile = newCustomerProfile(
      { customerId: randomUUID(), companyName, contactName, email, cognitoSub, ...(phone === undefined ? {} : { phone }) },
      clock.now() - 60_000,
    );
    await store.createCustomer(profile);
    const receipt = newReceiptRecord(
      {
        receiptId: randomUUID(),
        customerId: profile.customerId,
        title: `${companyName} brake service`,
        receiptDate: utcDate(clock.now() - 86_400_000),
        sizeBytes: PDF.byteLength,
        uploadedBy: randomUUID(),
      },
      clock.now() - 30_000,
    );
    await store.putReceipt(receipt);
    bucket.objects.set(receipt.s3Key, PDF);
    for (const value of [email, companyName, contactName, phone, receipt.title]) if (value !== undefined) sensitiveValues.add(value);
    return { profile, receipt };
  };
  const A = await seedCustomer('A', 'Alder Freight Sample', 'Avery Sample', '+1 612 555 0101');
  const B = await seedCustomer('B', 'Birch Haulage Sample', 'Blake Sample', '(651) 555-0102');
  const C = await seedCustomer('C', 'Cedar Movers Sample', 'Casey Sample');
  const adminD = { sub: randomUUID(), email: 'dana.staff@example.com' };
  store.seedAdmin({ sub: adminD.sub, status: 'active', sessionsValidAfter: 0, createdAt: isoUtc(clock.now() - 60_000) });
  const adminE = { sub: randomUUID(), email: 'eli.staff@example.com' };
  sensitiveValues.add(adminD.email).add(adminE.email);

  const bare: HttpEvent = {
    routeKey: 'GET /api/me',
    rawPath: '/api/me',
    rawQueryString: '',
    requestContext: { requestId: 'seed', http: { method: 'GET', path: '/api/me', sourceIp: '198.51.100.7' } },
    isBase64Encoded: false,
  };
  /** The role of every session this world made, so a request can send it from its own app by default. */
  const sessionRoles = new Map<string, SessionRole>();
  /** A new session, as a callback would make it. */
  const newSession = async (identity: SessionIdentity): Promise<string> => {
    const { id } = await startSession({ store, clock }, bare, identity);
    sensitiveValues.add(id);
    sessionRoles.set(id, identity.role);
    return id;
  };
  const customerSession = (customer: SeededCustomer): Promise<string> =>
    newSession({ role: 'customer', sub: customer.profile.cognitoSub, customerId: customer.profile.customerId });
  const S_A = await customerSession(A);
  const S_B = await customerSession(B);
  const S_C = await customerSession(C);
  const S_D = await newSession({ role: 'admin', sub: adminD.sub, email: adminD.email });
  // C is turned off after its session was made, as an administrator does (section 5.6).
  clock.advance(1);
  await store.disableCustomer(C.profile.customerId, clock.now());
  pool.users.get(C.profile.email)!.enabled = false;
  clock.advance(1);

  store.clearCalls();
  lines.length = 0;
  let requestNumber = 0;

  /**
   * The app a request for the route comes from, unless `app` names one: the
   * role of a `customer` or `admin` route, the app a login or callback path
   * names, and otherwise the app of the session's role, or the portal.
   */
  function appOf(found: Route, options: Pick<RequestOptions, 'app' | 'session'>): SessionRole {
    if (options.app !== undefined) return options.app;
    if (found.role === 'customer' || found.role === 'admin') return found.role;
    if (found.path.startsWith('/api/auth/admin/')) return 'admin';
    if (found.path.startsWith('/api/auth/customer/')) return 'customer';
    return (options.session === undefined ? undefined : sessionRoles.get(options.session)) ?? 'customer';
  }

  /** The three CSRF headers the page of `app` sends on a fetch route. */
  const csrfHeaders = (app: SessionRole): Record<string, string> => ({
    'x-portal-request': '1',
    origin: appOrigin(config, app),
    'sec-fetch-site': 'same-site',
  });

  /** The event API Gateway would send for the route (payload format 2.0). */
  function event(target: Route | string, options: RequestOptions = {}): HttpEvent {
    const found = typeof target === 'string' ? route(target) : target;
    const pathParameters = options.pathParameters;
    const rawPath = found.path.replace(/\{(\w+)\}/g, (_, name: string) => encodeURIComponent(pathParameters?.[name] ?? ''));
    const app = appOf(found, options);
    const headers = options.headers ?? (found.kind === 'fetch' ? csrfHeaders(app) : {});
    const sessionCookie = options.session === undefined ? [] : [`${SESSION_COOKIES[options.cookieApp ?? app]}=${options.session}`];
    const cookies = [...sessionCookie, ...(options.cookies ?? [])];
    requestNumber += 1;
    return {
      routeKey: `${found.method} ${found.path}`,
      rawPath,
      rawQueryString: options.query ?? '',
      ...(cookies.length === 0 ? {} : { cookies }),
      headers,
      ...(pathParameters === undefined ? {} : { pathParameters }),
      requestContext: {
        requestId: `req-${requestNumber}`,
        http: { method: found.method, path: rawPath, sourceIp: '203.0.113.24' },
      },
      ...(options.body === undefined ? {} : { body: options.body }),
      isBase64Encoded: options.isBase64Encoded ?? false,
    };
  }

  /**
   * The hosts a page sent on by a route of `app` may name (section 4.1): the
   * app's own host, its pool's managed-login domain and the receipts bucket.
   * Never the marketing site, and never the other app.
   */
  const redirectHosts = (app: SessionRole): ReadonlySet<string> =>
    new Set([new URL(appOrigin(config, app)).host, config[app].loginDomain, `${config.receiptsBucket}.s3.${config.region}.amazonaws.com`]);

  /** Fails the test unless `location` is an absolute `https:` URL on one of the hosts of `app`. */
  function checkTarget(location: string, app: SessionRole): void {
    const url = new URL(location);
    if (url.protocol !== 'https:' || !redirectHosts(app).has(url.host) || url.username !== '' || url.port !== '') {
      throw new Error(`A redirect to ${url.origin} is not to the ${app} app, its login domain or the bucket.`);
    }
  }

  /**
   * Sends a request to the function that serves the route, through its
   * wrapped handler. Every `Location` it answers, and the `location` a
   * sign-out answers, must be an absolute `https:` URL on a host of the
   * route's app (the app the path names, or for sign-out the app of the
   * request's `Origin`), or the test fails here.
   */
  async function call(target: Route | string, options: RequestOptions = {}): Promise<HttpResponse> {
    const found = typeof target === 'string' ? route(target) : target;
    const request = event(found, options);
    const response = await handlers[found.function](request);
    recordSensitive(response);
    const location = response.headers.Location;
    if (location !== undefined) {
      const app = found.path.startsWith('/api/admin/') || found.path.startsWith('/api/auth/admin/') ? 'admin' : 'customer';
      checkTarget(location, app);
    }
    if (routeKey(found) === 'POST /api/auth/logout' && response.statusCode === 200) {
      const app = originApp(request.headers?.origin, config);
      if (app === undefined) throw new Error('A sign-out with no app origin answered 200.');
      checkTarget((bodyOf(response) as { location: string }).location, app);
    }
    return response;
  }

  /**
   * The request the page of the route's app (or of `app`) would send to the
   * route, aimed at customer B and its receipt RB: the CSRF headers on a
   * fetch route, the body each write sends, and a valid upload. A route that
   * answers anything but 404 to a customer session would therefore change
   * B's data.
   */
  function validRequest(target: Route, session?: string, app?: SessionRole): RequestOptions {
    const from = appOf(target, { ...(app === undefined ? {} : { app }), ...(session === undefined ? {} : { session }) });
    const csrf = csrfHeaders(from);
    const pathParameters: Record<string, string> = {};
    if (target.path.includes('{customerId}')) pathParameters.customerId = B.profile.customerId;
    if (target.path.includes('{receiptId}')) pathParameters.receiptId = B.receipt.receiptId;
    const base: RequestOptions = {
      app: from,
      ...(session === undefined ? {} : { session }),
      ...(Object.keys(pathParameters).length === 0 ? {} : { pathParameters }),
    };
    const key = routeKey(target);
    if (key === 'POST /api/admin/customers') {
      return { ...base, headers: { ...csrf, 'content-type': 'application/json' }, body: JSON.stringify(NEW_CUSTOMER) };
    }
    if (key === 'POST /api/admin/customers/{customerId}/receipts') {
      return {
        ...base,
        headers: { ...csrf, 'content-type': 'application/pdf' },
        query: new URLSearchParams({ date: utcDate(clock.now()), title: NEW_RECEIPT_TITLE }).toString(),
        body: PDF.toString('base64'),
        isBase64Encoded: true,
      };
    }
    if (target.method === 'POST') return { ...base, headers: { ...csrf, 'content-type': 'application/json' }, body: '{}' };
    return base;
  }

  /**
   * A whole sign-in: the login route, managed login (the fake provider) and
   * the callback with the app's login cookie, and any session or other
   * cookies the browser already holds.
   */
  async function signInAs(
    app: SessionRole,
    user: FakeSignIn,
    options: Pick<RequestOptions, 'session' | 'cookieApp' | 'cookies'> = {},
  ): Promise<SignInRun> {
    const login = await call(`GET /api/auth/${app}/login`);
    const loginCookie = (login.cookies ?? [])[0] ?? '';
    const cookieState = loginCookie.slice(`${LOGIN_COOKIES[app]}=`.length, loginCookie.indexOf(';'));
    const { code, state } = provider.authorize(login.headers.Location ?? '', user);
    const response = await call(`GET /api/auth/${app}/callback`, {
      query: new URLSearchParams({ code, state }).toString(),
      ...options,
      cookies: [`${LOGIN_COOKIES[app]}=${cookieState}`, ...(options.cookies ?? [])],
    });
    const set = (response.cookies ?? []).find((cookie) => cookie.startsWith(`${SESSION_COOKIES[app]}=`));
    const session = set === undefined ? undefined : set.slice(`${SESSION_COOKIES[app]}=`.length, set.indexOf(';'));
    if (session !== undefined) sessionRoles.set(session, app);
    for (const value of [code, state, cookieState]) sensitiveValues.add(value);
    return { response, code, state, session };
  }

  /** True when the store still holds the session. Not recorded as a call. */
  const hasSession = (sessionId: string): boolean => {
    const key = sessionKey(sessionId);
    return store.snapshot().some((item) => item.pk === key.pk && item.sk === key.sk);
  };

  return {
    config,
    clock,
    store,
    lines,
    logger,
    bucket,
    files,
    filesCalls,
    pool,
    logins,
    provider,
    providerCognito,
    signIn,
    routers,
    handlers,
    authWith,
    customerWith,
    adminWith,
    A,
    B,
    C,
    adminD,
    adminE,
    sessions: { S_A, S_B, S_C, S_D },
    newSession,
    customerSession,
    event,
    call,
    validRequest,
    /** The headers the page of `app` sends on a fetch route, with a `Content-Type` when a body goes with them. */
    pageHeaders: (app: SessionRole, contentType?: string): Record<string, string> => ({
      ...csrfHeaders(app),
      ...(contentType === undefined ? {} : { 'content-type': contentType }),
    }),
    signInAs,
    hasSession,
  };
}

export type World = Awaited<ReturnType<typeof createWorld>>;

/** A session ID that no session has: the shape of one, made at random. */
export const forgedSession = (): string => newToken();

/** Random base64 bytes, for a body that is not a PDF. */
export const randomBase64 = (size: number): string => randomBytes(size).toString('base64');

/** The parsed JSON body of a response. */
export function bodyOf(response: HttpResponse): unknown {
  return JSON.parse(response.body ?? 'null') as unknown;
}

/** The error code of a JSON error response. */
export function errorCodeOf(response: HttpResponse): unknown {
  return (bodyOf(response) as { error?: { code?: unknown } } | null)?.error?.code;
}

/** The `Location` of a redirect. */
export function locationOf(response: HttpResponse): string {
  return response.headers.Location ?? '';
}
