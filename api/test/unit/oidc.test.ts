/**
 * The OpenID Connect sign-in (sections 4.4 and 9.1 of the specification),
 * against a fake provider through openid-client's `customFetch` (E-L1). Its
 * ID tokens are signed with an RSA key made in the test; nothing leaves the
 * process.
 */
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionRole } from '../../src/contract.ts';
import { epochSeconds, manualClock, type ManualClock } from '../../src/lib/clock.ts';
import { LOGIN_MAX_AGE_S, UpstreamError, isAllowedRedirect, loginCookie, redirect } from '../../src/lib/http.ts';
import { sha256Hex } from '../../src/lib/keys.ts';
import {
  MISSING_CLIENT_SECRET,
  SIGN_IN_SCOPE,
  TOKEN_TIMEOUT_S,
  callbackUrl,
  createSignIn,
  type CallbackInput,
  type LoginState,
  type LoginStates,
  type SignIn,
} from '../../src/lib/oidc.ts';
import { createFakeProvider, testConfig, type FakeSignIn, type TokenFailure } from '../fixtures/fake-provider.ts';

const config = testConfig();
const provider = createFakeProvider(config);
const apiDomain = (JSON.parse(readFileSync(new URL('../../../infra/env/msp-dev.json', import.meta.url), 'utf8')) as { apiDomain: string }).apiDomain;
const apps: SessionRole[] = ['customer', 'admin'];
const customer: FakeSignIn = { sub: '5e2a8c4f-1b7d-4e9a-8c3f-6d1b9e4a7c25', email: 'dana.whitfield@northwind-freight.example' };
const BASE64URL_43 = /^[A-Za-z0-9_-]{43}$/;

/** The login states in memory, keyed by the hash of the state as the table keys them. */
function memoryLoginStates(): LoginStates & { items: Map<string, LoginState> } {
  const items = new Map<string, LoginState>();
  return {
    items,
    async putLoginState(state, loginState) {
      items.set(sha256Hex(state), { ...loginState });
    },
    async takeLoginState(state) {
      const hash = sha256Hex(state);
      const found = items.get(hash);
      items.delete(hash);
      return found;
    },
  };
}

let clock: ManualClock;
let loginStates: ReturnType<typeof memoryLoginStates>;
let cognito: ReturnType<typeof provider.cognito>;
let signIn: SignIn;

beforeEach(() => {
  // On a whole second, so the login state's expiry, kept in whole seconds, falls exactly 600,000 ms after the start.
  clock = manualClock(Math.floor(Date.now() / 1000) * 1000);
  loginStates = memoryLoginStates();
  cognito = provider.cognito();
  signIn = createSignIn({ config, cognito: cognito.client, loginStates, clock, fetch: provider.fetch });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Starts a login and plays the user's sign-in at managed login: the callback's input, with the login cookie. */
async function signedIn(app: SessionRole, user: FakeSignIn = customer, target: SignIn = signIn): Promise<CallbackInput & { code: string; state: string }> {
  const { state, authorizeUrl } = await target.startLogin(app);
  const returned = provider.authorize(authorizeUrl, user);
  return { code: returned.code, state: returned.state, cookieState: state };
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (thrown) {
    return thrown;
  }
  throw new Error('The promise did not reject.');
}

describe('callbackUrl', () => {
  it('is https://{ApiDomain}/api/auth/<app>/callback', () => {
    expect(callbackUrl(config, 'customer')).toBe(`https://${apiDomain}/api/auth/customer/callback`);
    expect(callbackUrl(config, 'admin')).toBe(`https://${apiDomain}/api/auth/admin/callback`);
  });
});

describe('startLogin', () => {
  it.each(apps)('writes a 600-second login state for %s and sends the browser to its pool with exactly the documented parameters', async (app) => {
    const pool = config[app];
    const { state, authorizeUrl } = await signIn.startLogin(app);

    expect(state).toMatch(BASE64URL_43);
    const stored = loginStates.items.get(sha256Hex(state)) as LoginState;
    expect(stored.app).toBe(app);
    expect(stored.expiresAt).toBe(epochSeconds(clock.now()) + 600);
    expect(LOGIN_MAX_AGE_S).toBe(600);
    expect(stored.codeVerifier).toMatch(BASE64URL_43);
    expect(stored.nonce).toMatch(BASE64URL_43);

    const url = new URL(authorizeUrl);
    expect(url.origin).toBe(`https://${pool.loginDomain}`);
    expect(url.pathname).toBe('/oauth2/authorize');
    const challenge = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(stored.codeVerifier))).toString('base64url');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: 'code',
      client_id: pool.clientId,
      redirect_uri: `https://${apiDomain}/api/auth/${app}/callback`,
      scope: 'openid email',
      state,
      nonce: stored.nonce,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      prompt: 'login',
    });
    expect([...url.searchParams.keys()]).toHaveLength(9);
    expect(SIGN_IN_SCOPE).toBe('openid email');

    // The handler's 302 accepts it, and nothing went over the network or to Cognito.
    expect(isAllowedRedirect(authorizeUrl, config)).toBe(true);
    expect(redirect(302, authorizeUrl, config, [loginCookie(app, state)]).statusCode).toBe(302);
    expect(provider.tokenRequests).toHaveLength(0);
    expect(cognito.calls).toHaveLength(0);
  });

  it('makes new values for every login', async () => {
    const first = await signIn.startLogin('customer');
    const second = await signIn.startLogin('customer');
    expect(first.state).not.toBe(second.state);
    const [a, b] = [...loginStates.items.values()] as [LoginState, LoginState];
    expect(a.nonce).not.toBe(b.nonce);
    expect(a.codeVerifier).not.toBe(b.codeVerifier);
  });
});

describe('finishLogin: a good sign-in', () => {
  it.each(apps)('exchanges the code of %s with client_secret_basic and answers the sub and email', async (app) => {
    const pool = config[app];
    const before = provider.tokenRequests.length;
    const input = await signedIn(app);

    await expect(signIn.finishLogin(app, input)).resolves.toEqual({ ok: true, sub: customer.sub, email: customer.email });

    expect(loginStates.items.size).toBe(0);
    expect(cognito.calls).toEqual([{ operation: 'DescribeUserPoolClient', input: { UserPoolId: pool.poolId, ClientId: pool.clientId } }]);
    const requests = provider.tokenRequests.slice(before);
    expect(requests).toHaveLength(1);
    const [request] = requests as [(typeof requests)[number]];
    expect(request.method).toBe('POST');
    expect(request.url).toBe(`https://${pool.loginDomain}/oauth2/token`);
    // RFC 6749 section 2.3.1: each part is form-encoded, then joined with a colon and base64-encoded.
    const [scheme, encoded] = (request.headers.authorization as string).split(' ') as [string, string];
    expect(scheme).toBe('Basic');
    const [id, secret] = Buffer.from(encoded, 'base64').toString('utf8').split(':').map(decodeURIComponent);
    expect({ id, secret }).toEqual({ id: pool.clientId, secret: provider.secretOf(app) });
    expect(request.form).not.toHaveProperty('client_secret');
    expect(request.form).toEqual({
      grant_type: 'authorization_code',
      code: input.code,
      redirect_uri: `https://${apiDomain}/api/auth/${app}/callback`,
      code_verifier: expect.stringMatching(BASE64URL_43) as unknown as string,
    });
  });

  it('reads the client secret once per app and keeps it', async () => {
    for (let round = 0; round < 2; round += 1) {
      for (const app of apps) {
        const result = await signIn.finishLogin(app, await signedIn(app));
        expect(result.ok).toBe(true);
      }
    }
    expect(cognito.calls.map((call) => call.input.ClientId)).toEqual([config.customer.clientId, config.admin.clientId]);
  });

  it('answers no email when the token has none', async () => {
    const input = await signedIn('admin', { sub: customer.sub });
    await expect(signIn.finishLogin('admin', input)).resolves.toEqual({ ok: true, sub: customer.sub });
  });

  it('uses the global fetch when no fetch is given', async () => {
    vi.stubGlobal('fetch', provider.fetch);
    const target = createSignIn({ config, cognito: cognito.client, loginStates, clock });
    const input = await signedIn('customer', customer, target);
    await expect(target.finishLogin('customer', input)).resolves.toMatchObject({ ok: true, sub: customer.sub });
  });

  it('gives the token request a 5-second timeout', async () => {
    expect(TOKEN_TIMEOUT_S).toBe(5);
    // openid-client always sends AbortSignal.timeout(timeout * 1000), 30 seconds by default, so the spy shows which one.
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    let signal: AbortSignal | undefined;
    const target = createSignIn({
      config,
      cognito: cognito.client,
      loginStates,
      clock,
      fetch: (url, options) => {
        signal = options.signal;
        return provider.fetch(url, options);
      },
    });
    const input = await signedIn('customer', customer, target);
    await expect(target.finishLogin('customer', input)).resolves.toMatchObject({ ok: true });
    expect(timeout.mock.calls).toEqual([[TOKEN_TIMEOUT_S * 1000]]);
    expect(signal).toBe(timeout.mock.results[0]?.value);
    expect(signal?.aborted).toBe(false);
  });
});

describe('finishLogin: the state', () => {
  it('fails on an error parameter, before the login state is touched', async () => {
    const input = await signedIn('customer');
    for (const error of ['access_denied', '']) {
      await expect(signIn.finishLogin('customer', { ...input, error })).resolves.toEqual({ ok: false, reason: 'provider_error' });
    }
    await expect(signIn.finishLogin('customer', { error: 'server_error', cookieState: input.cookieState })).resolves.toEqual({ ok: false, reason: 'provider_error' });
    expect(loginStates.items.size).toBe(1);
    expect(provider.tokenRequests.filter((request) => request.form.code === input.code)).toHaveLength(0);
  });

  it('fails on a missing state or a missing login cookie', async () => {
    const input = await signedIn('customer');
    for (const changed of [
      { ...input, state: undefined },
      { ...input, state: '' },
      { ...input, cookieState: undefined },
      { ...input, cookieState: '' },
      { code: input.code },
    ]) {
      await expect(signIn.finishLogin('customer', changed)).resolves.toEqual({ ok: false, reason: 'missing_state' });
    }
    expect(loginStates.items.size).toBe(1);
  });

  it('fails when the state is not the login cookie', async () => {
    const input = await signedIn('customer');
    const other = await signIn.startLogin('customer');
    for (const cookieState of [other.state, `${input.state}x`, input.state.slice(1), input.state.toUpperCase()]) {
      await expect(signIn.finishLogin('customer', { ...input, cookieState })).resolves.toEqual({ ok: false, reason: 'state_mismatch' });
    }
    expect(loginStates.items.size).toBe(2);
  });

  it('fails on a missing code', async () => {
    const input = await signedIn('customer');
    await expect(signIn.finishLogin('customer', { ...input, code: undefined })).resolves.toEqual({ ok: false, reason: 'missing_code' });
    await expect(signIn.finishLogin('customer', { ...input, code: '' })).resolves.toEqual({ ok: false, reason: 'missing_code' });
    expect(loginStates.items.size).toBe(1);
  });

  it('fails on a state it never made', async () => {
    const forged = 'b'.repeat(43);
    await expect(signIn.finishLogin('customer', { code: 'code', state: forged, cookieState: forged })).resolves.toEqual({
      ok: false,
      reason: 'unknown_state',
    });
  });

  it('uses a state only once', async () => {
    const input = await signedIn('customer');
    expect((await signIn.finishLogin('customer', input)).ok).toBe(true);
    await expect(signIn.finishLogin('customer', input)).resolves.toEqual({ ok: false, reason: 'unknown_state' });
  });

  it('fails on a state 600 seconds old, and uses it up', async () => {
    expect(clock.now() % 1000).toBe(0);
    const input = await signedIn('customer');
    clock.advance(600_000);
    await expect(signIn.finishLogin('customer', input)).resolves.toEqual({ ok: false, reason: 'expired_state' });
    expect(loginStates.items.size).toBe(0);
  });

  it('accepts a state in its last millisecond', async () => {
    expect(clock.now() % 1000).toBe(0);
    const input = await signedIn('customer');
    clock.advance(599_999);
    await expect(signIn.finishLogin('customer', input)).resolves.toMatchObject({ ok: true });
  });

  it('fails when the login was started for the other app', async () => {
    const customerLogin = await signedIn('customer');
    await expect(signIn.finishLogin('admin', customerLogin)).resolves.toEqual({ ok: false, reason: 'wrong_app' });
    const adminLogin = await signedIn('admin');
    await expect(signIn.finishLogin('customer', adminLogin)).resolves.toEqual({ ok: false, reason: 'wrong_app' });
    expect(loginStates.items.size).toBe(0);
  });
});

describe('finishLogin: the ID token', () => {
  const rejected = { ok: false, reason: 'token_rejected' };

  it.each<[string, SessionRole, Record<string, unknown>]>([
    ['a wrong issuer', 'customer', { iss: 'https://cognito-idp.us-east-1.amazonaws.com/us-east-1_Other9' }],
    ["the admin pool's issuer at the customer callback", 'customer', { iss: config.admin.issuer }],
    ["the customer pool's issuer at the admin callback", 'admin', { iss: config.customer.issuer }],
    ['a wrong audience', 'customer', { aud: 'another-client-id' }],
    ["the admin client's audience at the customer callback", 'customer', { aud: config.admin.clientId }],
    ['a token of the admin pool for the admin client, at the customer callback', 'customer', { iss: config.admin.issuer, aud: config.admin.clientId }],
    ['a token of the customer pool for the customer client, at the admin callback', 'admin', { iss: config.customer.issuer, aud: config.customer.clientId }],
    ['a wrong nonce', 'customer', { nonce: 'another-nonce' }],
    ['no nonce', 'customer', { nonce: undefined }],
    ['an expired token', 'customer', { exp: Math.floor(Date.now() / 1000) - 3600 }],
    ['token_use access', 'customer', { token_use: 'access' }],
    ['no token_use', 'admin', { token_use: undefined }],
    ['no sub', 'customer', { sub: undefined }],
  ])('rejects %s', async (_name, app, claims) => {
    const input = await signedIn(app, { ...customer, claims });
    await expect(signIn.finishLogin(app, input)).resolves.toEqual(rejected);
    expect(loginStates.items.size).toBe(0);
  });

  it('rejects a token response without an ID token', async () => {
    const input = await signedIn('customer');
    provider.failNext({ kind: 'no_id_token' });
    await expect(signIn.finishLogin('customer', input)).resolves.toEqual(rejected);
  });

  it('rejects a 200 answer that holds no token', async () => {
    const input = await signedIn('customer');
    provider.failNext({ kind: 'empty' });
    await expect(signIn.finishLogin('customer', input)).resolves.toEqual(rejected);
    expect(provider.tokenRequests.at(-1)?.form.code).toBe(input.code);
  });

  it('rejects a code the token endpoint refuses with invalid_grant', async () => {
    const input = await signedIn('customer');
    provider.failNext({ kind: 'oauth', error: 'invalid_grant' });
    await expect(signIn.finishLogin('customer', input)).resolves.toEqual(rejected);
  });

  it('rejects a code that was issued for another verifier', async () => {
    const input = await signedIn('customer');
    // The code of another login was issued for that login's code challenge, not this one's verifier.
    const other = await signedIn('customer');
    await expect(signIn.finishLogin('customer', { ...input, code: other.code })).resolves.toEqual(rejected);
  });
});

describe('finishLogin: Cognito failures', () => {
  it.each<[string, TokenFailure, string]>([
    ['a network failure', { kind: 'network' }, 'TypeError'],
    ['a timeout', { kind: 'timeout' }, 'ClientError'],
    ['a 500 page', { kind: 'server' }, 'ClientError'],
    ['a body that is not JSON', { kind: 'not_json' }, 'ClientError'],
    ['an authentication challenge', { kind: 'challenge' }, 'WWWAuthenticateChallengeError'],
    ['invalid_client', { kind: 'oauth', error: 'invalid_client' }, 'ResponseBodyError'],
    ['unauthorized_client', { kind: 'oauth', error: 'unauthorized_client' }, 'ResponseBodyError'],
    ['a 500 with an OAuth error body', { kind: 'oauth', error: 'server_error', status: 500 }, 'ClientError'],
    // The library wraps an AbortError as OAUTH_ABORT, and an error it does not know as a ClientError with no code.
    ['an aborted request', { kind: 'reject', reason: new DOMException('aborted', 'AbortError') }, 'ClientError'],
    ['an error the library does not know', { kind: 'reject', reason: new RangeError('x') }, 'ClientError'],
  ])('throws an upstream error on %s', async (_name, failure, causeName) => {
    const input = await signedIn('customer');
    provider.failNext(failure);
    const thrown = await rejection(signIn.finishLogin('customer', input));
    expect(thrown).toBeInstanceOf(UpstreamError);
    expect((thrown as UpstreamError).causeName).toBe(causeName);
  });

  it('throws an upstream error when DescribeUserPoolClient fails, and tries again at the next callback', async () => {
    let fail = true;
    const { client, calls } = provider.cognito();
    const send = client.send.bind(client) as (command: unknown) => Promise<unknown>;
    const flaky = {
      send: async (command: unknown) => {
        if (fail) {
          fail = false;
          throw Object.assign(new Error('Rate exceeded'), { name: 'TooManyRequestsException' });
        }
        return send(command);
      },
    } as typeof client;
    const target = createSignIn({ config, cognito: flaky, loginStates, clock, fetch: provider.fetch });

    const thrown = await rejection(target.finishLogin('customer', await signedIn('customer', customer, target)));
    expect(thrown).toBeInstanceOf(UpstreamError);
    expect((thrown as UpstreamError).causeName).toBe('TooManyRequestsException');

    await expect(target.finishLogin('customer', await signedIn('customer', customer, target))).resolves.toMatchObject({ ok: true });
    expect(calls).toHaveLength(1);
  });

  it.each<[string, Record<string, unknown>]>([
    ['no client', {}],
    ['a client without a secret', { UserPoolClient: { UserPoolId: config.customer.poolId, ClientId: config.customer.clientId } }],
    ['an empty secret', { UserPoolClient: { ClientSecret: '' } }],
  ])('throws an upstream error when DescribeUserPoolClient answers %s', async (_name, output) => {
    const { client } = provider.cognito();
    const empty = { send: async () => output } as unknown as typeof client;
    const target = createSignIn({ config, cognito: empty, loginStates, clock, fetch: provider.fetch });
    const thrown = await rejection(target.finishLogin('customer', await signedIn('customer', customer, target)));
    expect(thrown).toBeInstanceOf(UpstreamError);
    expect((thrown as UpstreamError).causeName).toBe(MISSING_CLIENT_SECRET);
  });

  it('keeps the name of the exception Cognito answers DescribeUserPoolClient with', async () => {
    const unknownPool = createSignIn({
      config: { ...config, customer: { ...config.customer, poolId: `${config.region}_Unknown1` } },
      cognito: cognito.client,
      loginStates,
      clock,
      fetch: provider.fetch,
    });
    const thrown = await rejection(unknownPool.finishLogin('customer', await signedIn('customer', customer, unknownPool)));
    expect(thrown).toBeInstanceOf(UpstreamError);
    expect((thrown as UpstreamError).causeName).toBe('ResourceNotFoundException');
    expect(cognito.calls).toEqual([
      { operation: 'DescribeUserPoolClient', input: { UserPoolId: `${config.region}_Unknown1`, ClientId: config.customer.clientId } },
    ]);
  });
});
