/**
 * The auth function's routes (section 4.4 of the specification, "Auth
 * routes", and section 5): the two logins, the two callbacks with every way
 * a callback ends, sign-out and `GET /api/me`, through the real router
 * inside `wrapHandler`. Each app has its own cookies and its own pages (D39):
 * nothing here goes to the marketing site.
 */
import { describe, expect, it } from 'vitest';
import { poolLogout } from '../../src/handlers/auth.ts';
import type { SessionRole } from '../../src/contract.ts';
import { LOGIN_COOKIES, SESSION_COOKIES } from '../../src/lib/http.ts';
import { bodyOf, createWorld, errorCodeOf, locationOf, storeWith, type World } from './harness.ts';

/** The pages of each app in msp-dev, the world's environment. */
const portal = 'https://portal.dev.mspfleetservice.com';
const adminApp = 'https://admin.dev.mspfleetservice.com';
const pagesOf: Record<SessionRole, string> = { customer: portal, admin: adminApp };
const clearedLogin = (app: SessionRole): string => `${LOGIN_COOKIES[app]}=; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`;
const clearedSession = (app: SessionRole): string => `${SESSION_COOKIES[app]}=; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`;

/** The audit lines a world logged, parsed. */
const audits = (w: World): Record<string, unknown>[] =>
  w.lines.map((line) => JSON.parse(line) as Record<string, unknown>).filter((line) => line.event !== undefined && line.event !== 'request');

describe('poolLogout', () => {
  it('names the pool’s /logout with its client and the page to return to', () => {
    expect(poolLogout({ loginDomain: 'example-pool.auth.us-east-1.amazoncognito.com', clientId: 'client1' }, `${portal}/signed-out/`)).toBe(
      'https://example-pool.auth.us-east-1.amazoncognito.com/logout?client_id=client1&logout_uri=https%3A%2F%2Fportal.dev.mspfleetservice.com%2Fsigned-out%2F',
    );
  });
});

describe('GET /api/auth/<app>/login', () => {
  for (const app of ['customer', 'admin'] as const) {
    it(`${app}: writes a login state, sets the Lax login cookie and answers 302 to the ${app} pool’s authorize endpoint`, async () => {
      const w = await createWorld();
      const response = await w.call(`GET /api/auth/${app}/login`);
      expect(response.statusCode).toBe(302);
      const url = new URL(locationOf(response));
      expect(url.host).toBe(w.config[app].loginDomain);
      expect(url.pathname).toBe('/oauth2/authorize');
      expect(url.searchParams.get('client_id')).toBe(w.config[app].clientId);
      expect(url.searchParams.get('redirect_uri')).toBe(`https://api.dev.mspfleetservice.com/api/auth/${app}/callback`);
      const state = url.searchParams.get('state') ?? '';
      expect(response.cookies).toEqual([`__Host-Http-${app}-login=${state}; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=600`]);
      expect(w.store.writeCalls().map((call) => call.method)).toEqual(['putLoginState']);
      expect(response.body).toBeUndefined();
    });
  }

  it('refuses a query parameter with 400 and writes no login state', async () => {
    const w = await createWorld();
    const response = await w.call('GET /api/auth/customer/login', { query: 'next=%2Fadmin%2F' });
    expect(response.statusCode).toBe(400);
    expect(errorCodeOf(response)).toBe('bad_request');
    expect(w.store.writeCalls()).toEqual([]);
  });
});

describe('GET /api/auth/<app>/callback', () => {
  it('customer: makes a customer session, clears the login cookie, logs signin_ok and goes to the portal', async () => {
    const w = await createWorld();
    const run = await w.signInAs('customer', { sub: w.A.profile.cognitoSub, email: w.A.profile.email });
    expect(run.response.statusCode).toBe(303);
    expect(locationOf(run.response)).toBe(`${portal}/`);
    expect(run.response.cookies).toHaveLength(2);
    expect(run.response.cookies?.[0]).toBe(clearedLogin('customer'));
    expect(run.response.cookies?.[1]).toBe(`__Host-Http-customer-session=${run.session}; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800`);
    expect(w.hasSession(run.session!)).toBe(true);
    const me = await w.call('GET /api/me', { session: run.session! });
    expect(bodyOf(me)).toEqual({ role: 'customer', customer: { companyName: w.A.profile.companyName } });
    expect(audits(w)).toEqual([
      expect.objectContaining({
        level: 'info',
        event: 'signin_ok',
        requestId: expect.stringMatching(/^req-\d+$/),
        route: 'GET /api/auth/customer/callback',
        viewerIp: '203.0.113.24',
        role: 'customer',
        customerId: w.A.profile.customerId,
      }),
    ]);
    expect(audits(w)[0]).not.toHaveProperty('actorSub');
  });

  it('admin: makes an admin session with the token’s email, sets only the admin cookies and goes to the admin app', async () => {
    const w = await createWorld();
    const run = await w.signInAs('admin', { sub: w.adminD.sub, email: w.adminD.email });
    expect(locationOf(run.response)).toBe(`${adminApp}/`);
    expect(run.session).toBeDefined();
    expect(run.response.cookies).toEqual([
      clearedLogin('admin'),
      `__Host-Http-admin-session=${run.session}; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800`,
    ]);
    const me = await w.call('GET /api/me', { session: run.session! });
    expect(bodyOf(me)).toEqual({ role: 'admin', email: w.adminD.email });
    const [line] = audits(w);
    expect(line).toMatchObject({ event: 'signin_ok', role: 'admin', actorSub: w.adminD.sub });
    expect(line).not.toHaveProperty('customerId');
  });

  it('replaces the session the browser already had in the same app', async () => {
    const w = await createWorld();
    const run = await w.signInAs('customer', { sub: w.A.profile.cognitoSub }, { session: w.sessions.S_A });
    expect(run.session).not.toBe(w.sessions.S_A);
    expect(w.hasSession(w.sessions.S_A)).toBe(false);
    expect(w.hasSession(run.session!)).toBe(true);
  });

  it('leaves the session of the other app alone, in the store and in the browser', async () => {
    const w = await createWorld();
    const admin = await w.signInAs('admin', { sub: w.adminD.sub, email: w.adminD.email }, { session: w.sessions.S_A, cookieApp: 'customer' });
    expect(w.hasSession(w.sessions.S_A)).toBe(true);
    expect((admin.response.cookies ?? []).join('\n')).not.toContain('customer');
    const customer = await w.signInAs('customer', { sub: w.A.profile.cognitoSub }, { session: w.sessions.S_D, cookieApp: 'admin' });
    expect(w.hasSession(w.sessions.S_D)).toBe(true);
    expect((customer.response.cookies ?? []).join('\n')).not.toContain('admin');
    expect(w.hasSession(admin.session!)).toBe(true);
    expect(w.hasSession(customer.session!)).toBe(true);
  });

  it('an admin token without an email is refused as missing_email, with no session', async () => {
    const w = await createWorld();
    const run = await w.signInAs('admin', { sub: w.adminD.sub });
    expect(locationOf(run.response)).toBe(`${adminApp}/signed-out/?error=signin`);
    expect(run.response.cookies).toEqual([clearedLogin('admin')]);
    expect(run.session).toBeUndefined();
    expect(audits(w)).toEqual([expect.objectContaining({ level: 'warn', event: 'signin_fail', role: 'admin', errorCode: 'missing_email' })]);
  });

  it('an administrator whose ADMIN# record is disabled goes to the admin pool’s logout', async () => {
    const w = await createWorld();
    w.store.seedAdmin({ sub: w.adminE.sub, status: 'disabled', sessionsValidAfter: 0, createdAt: '2000-01-01T00:00:00.000Z' });
    const run = await w.signInAs('admin', { sub: w.adminE.sub, email: w.adminE.email });
    expect(new URL(locationOf(run.response)).host).toBe(w.config.admin.loginDomain);
    expect(new URL(locationOf(run.response)).searchParams.get('logout_uri')).toBe(`${adminApp}/signed-out/no-access/`);
    expect(run.response.cookies).toEqual([clearedLogin('admin')]);
    expect(audits(w)).toEqual([expect.objectContaining({ event: 'signin_fail', role: 'admin', errorCode: 'no_access' })]);
  });

  it('a login link whose profile is missing gets no session', async () => {
    const w = await createWorld();
    const store = storeWith(w.store, { getCustomer: async () => undefined });
    const handler = w.authWith({ store });
    const login = await handler(w.event('GET /api/auth/customer/login'));
    const cookie = (login.cookies ?? [])[0] ?? '';
    const { code, state } = w.provider.authorize(locationOf(login), { sub: w.A.profile.cognitoSub });
    const response = await handler(
      w.event('GET /api/auth/customer/callback', { query: new URLSearchParams({ code, state }).toString(), cookies: [cookie.slice(0, cookie.indexOf(';'))] }),
    );
    expect(new URL(locationOf(response)).pathname).toBe('/logout');
    expect(w.store.writeCalls().map((call) => call.method)).not.toContain('putSession');
  });

  it('Cognito’s error parameter is refused as provider_error', async () => {
    const w = await createWorld();
    const response = await w.call('GET /api/auth/customer/callback', {
      query: 'error=access_denied&error_description=The%20user%20cancelled',
      cookies: [`${LOGIN_COOKIES.customer}=abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG`],
    });
    expect(response.statusCode).toBe(303);
    expect(locationOf(response)).toBe(`${portal}/signed-out/?error=signin`);
    expect(response.cookies).toEqual([clearedLogin('customer')]);
    expect(audits(w)).toEqual([expect.objectContaining({ event: 'signin_fail', role: 'customer', errorCode: 'provider_error' })]);
  });

  it('a callback with no login cookie is refused as missing_state', async () => {
    const w = await createWorld();
    const login = await w.call('GET /api/auth/admin/login');
    const { code, state } = w.provider.authorize(locationOf(login), { sub: w.adminD.sub, email: w.adminD.email });
    const response = await w.call('GET /api/auth/admin/callback', { query: new URLSearchParams({ code, state }).toString() });
    expect(locationOf(response)).toBe(`${adminApp}/signed-out/?error=signin`);
    expect(audits(w)).toEqual([expect.objectContaining({ errorCode: 'missing_state' })]);
  });

  it("a callback that carries only the other app's login cookie is refused as missing_state", async () => {
    const w = await createWorld();
    const login = await w.call('GET /api/auth/admin/login');
    const cookie = (login.cookies ?? [])[0] ?? '';
    const value = cookie.slice(cookie.indexOf('=') + 1, cookie.indexOf(';'));
    const { code, state } = w.provider.authorize(locationOf(login), { sub: w.adminD.sub, email: w.adminD.email });
    const response = await w.call('GET /api/auth/admin/callback', {
      query: new URLSearchParams({ code, state }).toString(),
      cookies: [`${LOGIN_COOKIES.customer}=${value}`],
    });
    expect(locationOf(response)).toBe(`${adminApp}/signed-out/?error=signin`);
    expect(response.cookies).toEqual([clearedLogin('admin')]);
    expect(audits(w)).toEqual([expect.objectContaining({ errorCode: 'missing_state' })]);
    expect(w.store.writeCalls().map((call) => call.method)).not.toContain('putSession');
  });

  it('a callback with a query parameter it does not list is refused with 400', async () => {
    const w = await createWorld();
    const response = await w.call('GET /api/auth/customer/callback', { query: 'code=a&state=b&redirect=x' });
    expect(response.statusCode).toBe(400);
    expect(errorCodeOf(response)).toBe('bad_request');
  });

  for (const app of ['customer', 'admin'] as const) {
    it(`${app}: a token endpoint that fails answers 502 with the error page and makes no session`, async () => {
      const w = await createWorld();
      w.provider.failNext({ kind: 'server' });
      const run = await w.signInAs(app, { sub: app === 'customer' ? w.A.profile.cognitoSub : w.adminD.sub, email: w.adminD.email });
      expect(run.response.statusCode).toBe(502);
      expect(run.response.headers['Content-Type']).toMatch(/^text\/html/);
      expect(run.response.body).toContain(`href="${pagesOf[app]}/"`);
      expect(run.response.body).toContain(app === 'customer' ? 'Go to your receipts' : 'Go to the customer list');
      expect(run.session).toBeUndefined();
      const failure = w.lines.map((line) => JSON.parse(line) as Record<string, unknown>).find((line) => line.errorCode === 'upstream_error');
      expect(failure).toMatchObject({ level: 'error', errorName: expect.any(String) });
    });
  }
});

describe('POST /api/auth/logout', () => {
  const logout = (w: World, app: SessionRole, options: { session?: string; cookieApp?: SessionRole; cookies?: string[] } = {}) =>
    w.call('POST /api/auth/logout', { ...options, app, headers: w.pageHeaders(app, 'application/json'), body: '{}' });

  for (const app of ['customer', 'admin'] as const) {
    it(`${app} app, with no cookie: 200 to the app's own signed-out page, no cookie, nothing read`, async () => {
      const w = await createWorld();
      const response = await logout(w, app);
      expect(response.statusCode).toBe(200);
      expect(bodyOf(response)).toEqual({ location: `${pagesOf[app]}/signed-out/` });
      expect(response.cookies).toBeUndefined();
      expect(w.store.calls).toEqual([]);
      expect(audits(w)).toEqual([]);
    });

    it(`${app} app, with a cookie that names no session: 200 to the signed-out page, and only that app's cookie is cleared`, async () => {
      const w = await createWorld();
      const response = await logout(w, app, { cookies: [`${SESSION_COOKIES[app]}=abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG`] });
      expect(bodyOf(response)).toEqual({ location: `${pagesOf[app]}/signed-out/` });
      expect(response.cookies).toEqual([clearedSession(app)]);
    });
  }

  it('customer: deletes the session, clears the customer cookie, logs signout and answers the customer pool’s logout back to the portal', async () => {
    const w = await createWorld();
    const response = await logout(w, 'customer', { session: w.sessions.S_A });
    expect(response.statusCode).toBe(200);
    expect(bodyOf(response)).toEqual({
      location: `https://${w.config.customer.loginDomain}/logout?client_id=${w.config.customer.clientId}&logout_uri=https%3A%2F%2Fportal.dev.mspfleetservice.com%2Fsigned-out%2F`,
    });
    expect(response.cookies).toEqual([clearedSession('customer')]);
    expect(w.hasSession(w.sessions.S_A)).toBe(false);
    expect(audits(w)).toEqual([expect.objectContaining({ event: 'signout', role: 'customer', customerId: w.A.profile.customerId })]);
    expect((await w.call('GET /api/me', { session: w.sessions.S_A, headers: w.pageHeaders('customer') })).statusCode).toBe(401);
  });

  it('admin: answers the admin pool’s logout back to the admin app and logs signout with actorSub', async () => {
    const w = await createWorld();
    const response = await logout(w, 'admin', { session: w.sessions.S_D });
    expect((bodyOf(response) as { location: string }).location).toBe(
      `https://${w.config.admin.loginDomain}/logout?client_id=${w.config.admin.clientId}&logout_uri=https%3A%2F%2Fadmin.dev.mspfleetservice.com%2Fsigned-out%2F`,
    );
    expect(response.cookies).toEqual([clearedSession('admin')]);
    expect(w.hasSession(w.sessions.S_D)).toBe(false);
    expect(audits(w)).toEqual([expect.objectContaining({ event: 'signout', role: 'admin', actorSub: w.adminD.sub })]);
  });

  it("from one app, does not end or clear the other app's session", async () => {
    const w = await createWorld();
    const fromPortal = await logout(w, 'customer', { session: w.sessions.S_D, cookieApp: 'admin' });
    expect(bodyOf(fromPortal)).toEqual({ location: `${portal}/signed-out/` });
    expect(fromPortal.cookies).toBeUndefined();
    expect(w.hasSession(w.sessions.S_D)).toBe(true);
    const fromAdmin = await logout(w, 'admin', { session: w.sessions.S_A, cookieApp: 'customer' });
    expect(bodyOf(fromAdmin)).toEqual({ location: `${adminApp}/signed-out/` });
    expect(fromAdmin.cookies).toBeUndefined();
    expect(w.hasSession(w.sessions.S_A)).toBe(true);
    expect(w.store.writeCalls()).toEqual([]);
    expect(audits(w)).toEqual([]);
  });

  it("a session of the other role in the app's cookie is ended as the app's sign-out, and goes to that app's pages", async () => {
    const w = await createWorld();
    const response = await logout(w, 'customer', { session: w.sessions.S_D, cookieApp: 'customer' });
    expect(response.statusCode).toBe(200);
    expect(new URL((bodyOf(response) as { location: string }).location).host).toBe(w.config.customer.loginDomain);
    expect(response.cookies).toEqual([clearedSession('customer')]);
    expect(w.hasSession(w.sessions.S_D)).toBe(false);
    expect(audits(w)).toEqual([expect.objectContaining({ event: 'signout', role: 'admin', actorSub: w.adminD.sub })]);
  });

  it('ends the session whatever the body holds', async () => {
    const w = await createWorld();
    const response = await w.call('POST /api/auth/logout', { session: w.sessions.S_A, headers: w.pageHeaders('customer', 'text/plain'), body: 'x' });
    expect(response.statusCode).toBe(200);
    expect(w.hasSession(w.sessions.S_A)).toBe(false);
  });

  it('answers 400 in the router itself when the Origin names no app, and ends nothing', async () => {
    const w = await createWorld();
    const event = w.event('POST /api/auth/logout', { session: w.sessions.S_A, headers: { 'x-portal-request': '1' } });
    const response = await w.routers.auth(event);
    expect(response.statusCode).toBe(400);
    expect(errorCodeOf(response)).toBe('bad_request');
    expect(w.hasSession(w.sessions.S_A)).toBe(true);
    expect(w.store.calls).toEqual([]);
  });
});

describe('GET /api/me', () => {
  it('customer: the company name only', async () => {
    const w = await createWorld();
    const response = await w.call('GET /api/me', { session: w.sessions.S_B });
    expect(response.statusCode).toBe(200);
    expect(bodyOf(response)).toEqual({ role: 'customer', customer: { companyName: w.B.profile.companyName } });
  });

  it('admin: the email of the session', async () => {
    const w = await createWorld();
    expect(bodyOf(await w.call('GET /api/me', { session: w.sessions.S_D }))).toEqual({ role: 'admin', email: w.adminD.email });
  });

  it('no session: 401 signed_out, from either app', async () => {
    const w = await createWorld();
    for (const app of ['customer', 'admin'] as const) {
      const response = await w.call('GET /api/me', { app });
      expect(response.statusCode).toBe(401);
      expect(errorCodeOf(response)).toBe('signed_out');
    }
  });

  it("from the portal answers only the customer form, and from the admin app only the admin form", async () => {
    const w = await createWorld();
    const portalAsAdmin = await w.call('GET /api/me', { session: w.sessions.S_D, app: 'customer', cookieApp: 'customer' });
    expect(portalAsAdmin.statusCode).toBe(401);
    const adminAsCustomer = await w.call('GET /api/me', { session: w.sessions.S_A, app: 'admin', cookieApp: 'admin' });
    expect(adminAsCustomer.statusCode).toBe(401);
    expect(w.hasSession(w.sessions.S_D)).toBe(true);
    expect(w.hasSession(w.sessions.S_A)).toBe(true);
  });
});
