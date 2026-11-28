/**
 * The auth function's routes (section 4.4 of the specification, "Auth
 * routes", and section 5): the two logins, the two callbacks with every way
 * a callback ends, sign-out and `GET /api/me`, through the real router
 * inside `wrapHandler`.
 */
import { describe, expect, it } from 'vitest';
import { poolLogout } from '../../src/handlers/auth.ts';
import { LOGIN_COOKIE, SESSION_COOKIE } from '../../src/lib/http.ts';
import { bodyOf, createWorld, errorCodeOf, locationOf, storeWith, type World } from './harness.ts';

const site = 'https://dev.mspfleetservice.com';
const clearedLogin = `${LOGIN_COOKIE}=; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`;
const clearedSession = `${SESSION_COOKIE}=; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`;

/** The audit lines a world logged, parsed. */
const audits = (w: World): Record<string, unknown>[] =>
  w.lines.map((line) => JSON.parse(line) as Record<string, unknown>).filter((line) => line.event !== undefined && line.event !== 'request');

describe('poolLogout', () => {
  it('names the pool’s /logout with its client and the page to return to', () => {
    expect(poolLogout({ loginDomain: 'example-pool.auth.us-east-1.amazoncognito.com', clientId: 'client1' }, `${site}/signed-out/`)).toBe(
      'https://example-pool.auth.us-east-1.amazoncognito.com/logout?client_id=client1&logout_uri=https%3A%2F%2Fdev.mspfleetservice.com%2Fsigned-out%2F',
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
      expect(response.cookies).toEqual([`${LOGIN_COOKIE}=${state}; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=600`]);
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
    expect(locationOf(run.response)).toBe(`${site}/portal/`);
    expect(run.response.cookies?.[0]).toBe(clearedLogin);
    expect(run.response.cookies?.[1]).toBe(`${SESSION_COOKIE}=${run.session}; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800`);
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

  it('admin: makes an admin session with the token’s email and goes to the staff page', async () => {
    const w = await createWorld();
    const run = await w.signInAs('admin', { sub: w.adminD.sub, email: w.adminD.email });
    expect(locationOf(run.response)).toBe(`${site}/admin/`);
    expect(run.session).toBeDefined();
    const me = await w.call('GET /api/me', { session: run.session! });
    expect(bodyOf(me)).toEqual({ role: 'admin', email: w.adminD.email });
    const [line] = audits(w);
    expect(line).toMatchObject({ event: 'signin_ok', role: 'admin', actorSub: w.adminD.sub });
    expect(line).not.toHaveProperty('customerId');
  });

  it('replaces the session the browser already had', async () => {
    const w = await createWorld();
    const run = await w.signInAs('customer', { sub: w.A.profile.cognitoSub }, { session: w.sessions.S_A });
    expect(run.session).not.toBe(w.sessions.S_A);
    expect(w.hasSession(w.sessions.S_A)).toBe(false);
    expect(w.hasSession(run.session!)).toBe(true);
  });

  it('an admin token without an email is refused as missing_email, with no session', async () => {
    const w = await createWorld();
    const run = await w.signInAs('admin', { sub: w.adminD.sub });
    expect(locationOf(run.response)).toBe(`${site}/signed-out/?error=signin`);
    expect(run.response.cookies).toEqual([clearedLogin]);
    expect(run.session).toBeUndefined();
    expect(audits(w)).toEqual([expect.objectContaining({ level: 'warn', event: 'signin_fail', role: 'admin', errorCode: 'missing_email' })]);
  });

  it('an administrator whose ADMIN# record is disabled goes to the admin pool’s logout', async () => {
    const w = await createWorld();
    w.store.seedAdmin({ sub: w.adminE.sub, status: 'disabled', sessionsValidAfter: 0, createdAt: '2000-01-01T00:00:00.000Z' });
    const run = await w.signInAs('admin', { sub: w.adminE.sub, email: w.adminE.email });
    expect(new URL(locationOf(run.response)).host).toBe(w.config.admin.loginDomain);
    expect(run.response.cookies).toEqual([clearedLogin]);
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
      cookies: [`${LOGIN_COOKIE}=abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG`],
    });
    expect(response.statusCode).toBe(303);
    expect(locationOf(response)).toBe(`${site}/signed-out/?error=signin`);
    expect(audits(w)).toEqual([expect.objectContaining({ event: 'signin_fail', role: 'customer', errorCode: 'provider_error' })]);
  });

  it('a callback with no login cookie is refused as missing_state', async () => {
    const w = await createWorld();
    const login = await w.call('GET /api/auth/admin/login');
    const { code, state } = w.provider.authorize(locationOf(login), { sub: w.adminD.sub, email: w.adminD.email });
    const response = await w.call('GET /api/auth/admin/callback', { query: new URLSearchParams({ code, state }).toString() });
    expect(locationOf(response)).toBe(`${site}/signed-out/?error=signin`);
    expect(audits(w)).toEqual([expect.objectContaining({ errorCode: 'missing_state' })]);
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
      expect(run.response.body).toContain(app === 'customer' ? `href="${site}/portal/"` : `href="${site}/admin/"`);
      expect(run.session).toBeUndefined();
      const failure = w.lines.map((line) => JSON.parse(line) as Record<string, unknown>).find((line) => line.errorCode === 'upstream_error');
      expect(failure).toMatchObject({ level: 'error', errorName: expect.any(String) });
    });
  }
});

describe('POST /api/auth/logout', () => {
  const logout = (w: World, options: { session?: string; cookies?: string[] } = {}) =>
    w.call('POST /api/auth/logout', { ...options, headers: w.pageHeaders('application/json'), body: '{}' });

  it('with no cookie: 200 to the signed-out page, no cookie, nothing read', async () => {
    const w = await createWorld();
    const response = await logout(w);
    expect(response.statusCode).toBe(200);
    expect(bodyOf(response)).toEqual({ location: `${site}/signed-out/` });
    expect(response.cookies).toBeUndefined();
    expect(w.store.calls).toEqual([]);
    expect(audits(w)).toEqual([]);
  });

  it('with a cookie that names no session: 200 to the signed-out page, and the cookie is cleared', async () => {
    const w = await createWorld();
    const response = await logout(w, { cookies: [`${SESSION_COOKIE}=abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG`] });
    expect(bodyOf(response)).toEqual({ location: `${site}/signed-out/` });
    expect(response.cookies).toEqual([clearedSession]);
  });

  it('customer: deletes the session, clears the cookie, logs signout and answers the customer pool’s logout', async () => {
    const w = await createWorld();
    const response = await logout(w, { session: w.sessions.S_A });
    expect(response.statusCode).toBe(200);
    expect(bodyOf(response)).toEqual({
      location: `https://${w.config.customer.loginDomain}/logout?client_id=${w.config.customer.clientId}&logout_uri=https%3A%2F%2Fdev.mspfleetservice.com%2Fsigned-out%2F`,
    });
    expect(response.cookies).toEqual([clearedSession]);
    expect(w.hasSession(w.sessions.S_A)).toBe(false);
    expect(audits(w)).toEqual([expect.objectContaining({ event: 'signout', role: 'customer', customerId: w.A.profile.customerId })]);
    expect((await w.call('GET /api/me', { session: w.sessions.S_A, headers: w.pageHeaders() })).statusCode).toBe(401);
  });

  it('admin: answers the admin pool’s logout and logs signout with actorSub', async () => {
    const w = await createWorld();
    const response = await logout(w, { session: w.sessions.S_D });
    expect((bodyOf(response) as { location: string }).location).toBe(
      `https://${w.config.admin.loginDomain}/logout?client_id=${w.config.admin.clientId}&logout_uri=https%3A%2F%2Fdev.mspfleetservice.com%2Fsigned-out%2F`,
    );
    expect(w.hasSession(w.sessions.S_D)).toBe(false);
    expect(audits(w)).toEqual([expect.objectContaining({ event: 'signout', role: 'admin', actorSub: w.adminD.sub })]);
  });

  it('ends the session whatever the body holds', async () => {
    const w = await createWorld();
    const response = await w.call('POST /api/auth/logout', { session: w.sessions.S_A, headers: w.pageHeaders('text/plain'), body: 'x' });
    expect(response.statusCode).toBe(200);
    expect(w.hasSession(w.sessions.S_A)).toBe(false);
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

  it('no session: 401 signed_out', async () => {
    const w = await createWorld();
    const response = await w.call('GET /api/me');
    expect(response.statusCode).toBe(401);
    expect(errorCodeOf(response)).toBe('signed_out');
  });
});
