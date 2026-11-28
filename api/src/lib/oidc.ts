/**
 * The OpenID Connect sign-in with Cognito managed login (sections 4.4 and 5
 * of the specification, D5 and D10): the login route's authorization request
 * and the callback's checks and code exchange, for the customer pool and the
 * admin pool alike.
 *
 * The login starts a single-use login state: a random `state`, which also
 * goes into the login cookie, a `nonce` and a PKCE verifier, stored for 600
 * seconds. The browser then goes to the pool's `/oauth2/authorize` with
 * `prompt=login`, so the user always signs in again (E40).
 *
 * The callback refuses a provider `error`, a missing or different state
 * (compared in constant time) and a missing code before it touches the table.
 * It then consumes the login state, which fails when the state is unknown,
 * already used, expired or started for the other app, and exchanges the code
 * with openid-client's `authorizationCodeGrant`, authenticating with
 * `client_secret_basic` (E36). The library checks the state, `iss`, `aud`,
 * `exp`, `iat` and the nonce (E56); this module also requires
 * `token_use = "id"` and the pool's own issuer. The ID token comes straight
 * from the token endpoint over TLS, so its signature is not checked, as
 * OpenID Connect allows (E56).
 *
 * A failed check is a SignInFailure, which the handler answers with 303 to
 * the app's own `/signed-out/?error=signin`. A token endpoint that cannot be reached, times
 * out, is aborted, asks for authentication, answers an OAuth error other than
 * `invalid_grant`, or answers a status other than 200 or a body that is not
 * JSON throws an UpstreamError through `callUpstream`, which the handler
 * answers with 502. `invalid_grant` (RFC 6749 section 5.2: the code is
 * invalid, expired, used or was issued for another redirect URI or verifier)
 * is a failed check, because a browser that comes back with a stale code
 * needs a new sign-in, not an error page. So is a 200 JSON answer whose
 * tokens are missing or malformed, the ID token included: there is no token
 * that passes the checks.
 *
 * The endpoints are set from the configuration, so the login route makes no
 * network call: Cognito serves `/oauth2/authorize` and `/oauth2/token` on the
 * pool's domain, a custom domain such as `{CustomerLoginDomain}` as well as
 * a prefix domain
 * (https://docs.aws.amazon.com/cognito/latest/developerguide/authorization-endpoint.html,
 * https://docs.aws.amazon.com/cognito/latest/developerguide/token-endpoint.html).
 * The client secret is read with DescribeUserPoolClient the first time a
 * callback of that app needs it and is kept only in this function's memory
 * (D10, E37).
 */
import { timingSafeEqual } from 'node:crypto';
import { DescribeUserPoolClientCommand, type CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';
import {
  ClientError,
  ClientSecretBasic,
  Configuration,
  ResponseBodyError,
  WWWAuthenticateChallengeError,
  authorizationCodeGrant,
  buildAuthorizationUrl,
  calculatePKCECodeChallenge,
  customFetch,
  randomNonce,
  randomPKCECodeVerifier,
  type CustomFetch,
  type IDToken,
  type ServerMetadata,
} from 'openid-client';
import type { Config, PoolConfig } from '../config.ts';
import type { SessionRole } from '../contract.ts';
import { epochSeconds, type Clock } from './clock.ts';
import { LOGIN_MAX_AGE_S, UpstreamError, callUpstream } from './http.ts';
import { newToken, sha256Hex } from './keys.ts';

/** The scopes of every sign-in: the ID token, with the user's email. */
export const SIGN_IN_SCOPE = 'openid email';

/**
 * How long the token request may take, in seconds. The functions time out
 * after 10 seconds (section 8.4), and the callback also reads the table, so
 * the library's default of 30 seconds would never fire.
 */
export const TOKEN_TIMEOUT_S = 5;

/** The cause name when DescribeUserPoolClient answers without the client secret. */
export const MISSING_CLIENT_SECRET = 'MissingClientSecret';

/** A login in progress, as the login-state item stores it (section 3.1). */
export interface LoginState {
  app: SessionRole;
  codeVerifier: string;
  nonce: string;
  /** Now plus 600 seconds, in epoch seconds. */
  expiresAt: number;
}

/** The table's login-state items, as the store keeps them under `sha256(state)`. */
export interface LoginStates {
  /** Writes a new login state. */
  putLoginState(state: string, loginState: LoginState): Promise<void>;
  /** Deletes a login state and answers it, if it was there, so it is used only once. */
  takeLoginState(state: string): Promise<LoginState | undefined>;
}

/** The callback's query values and the login cookie's value; a value that is absent is undefined. */
export interface CallbackInput {
  code?: string | undefined;
  state?: string | undefined;
  error?: string | undefined;
  /** The value of the app's login cookie, `__Host-Http-customer-login` or `__Host-Http-admin-login`. */
  cookieState?: string | undefined;
}

/** Why a callback made no session. The handler logs it as the `errorCode` of `signin_fail`. */
export type SignInFailure =
  /** Cognito came back with `error`, such as `access_denied`. */
  | 'provider_error'
  /** The query has no `state`, or the browser has no login cookie. */
  | 'missing_state'
  /** The query's `state` is not the login cookie's. */
  | 'state_mismatch'
  /** The query has no `code`. */
  | 'missing_code'
  /** No login state has this `state`: never made, already used, or removed by its TTL. */
  | 'unknown_state'
  /** The login state is older than 600 seconds. */
  | 'expired_state'
  /** The login was started for the other app. */
  | 'wrong_app'
  /** The token endpoint refused the code, or the ID token failed a check. */
  | 'token_rejected';

/** The result of a callback: the signed-in user, or why there is none. */
export type SignInResult = { ok: true; sub: string; email?: string } | { ok: false; reason: SignInFailure };

/** The sign-in of both apps. */
export interface SignIn {
  /**
   * Starts a login: writes a new login state for the app and answers its
   * `state`, for the login cookie, and the URL of the pool's
   * `/oauth2/authorize`, for the 302.
   */
  startLogin(app: SessionRole): Promise<{ state: string; authorizeUrl: string }>;
  /**
   * Finishes a login at the app's callback. A failed check, or a 200 answer
   * without a valid token, answers the failure; a token endpoint that cannot
   * be reached or fails throws an UpstreamError.
   */
  finishLogin(app: SessionRole, input: CallbackInput): Promise<SignInResult>;
}

export interface SignInOptions {
  config: Config;
  /** The client for DescribeUserPoolClient, in the Region of the pools. */
  cognito: Pick<CognitoIdentityProviderClient, 'send'>;
  loginStates: LoginStates;
  clock: Clock;
  /** Replaces the Fetch API for the token request (E-L1). The functions leave it unset; the tests pass a fake provider. */
  fetch?: CustomFetch;
}

/** The redirect URI of an app, `https://{ApiDomain}/api/auth/<app>/callback`. */
export function callbackUrl(config: Pick<Config, 'apiOrigin'>, app: SessionRole): string {
  return `${config.apiOrigin}/api/auth/${app}/callback`;
}

/** The pool's authorization server, from the configuration instead of discovery. */
function serverMetadata(pool: PoolConfig): ServerMetadata {
  return {
    issuer: pool.issuer,
    authorization_endpoint: `https://${pool.loginDomain}/oauth2/authorize`,
    token_endpoint: `https://${pool.loginDomain}/oauth2/token`,
  };
}

/** Compares two values in constant time, by their SHA-256 hashes, so a different length takes the same time. */
function sameValue(a: string, b: string): boolean {
  return timingSafeEqual(Buffer.from(sha256Hex(a), 'hex'), Buffer.from(sha256Hex(b), 'hex'));
}

/**
 * The library's error codes for a token endpoint that timed out, was aborted,
 * or answered with a status other than 200 and no OAuth error, or with a body
 * that is not JSON. No code means the library wrapped an error it does not
 * know. Any other code, such as OAUTH_INVALID_RESPONSE for a 200 answer
 * without an access token, is a refused token.
 */
const UNREACHABLE_CODES: ReadonlySet<string | undefined> = new Set([
  'OAUTH_TIMEOUT',
  'OAUTH_ABORT',
  'OAUTH_RESPONSE_IS_NOT_CONFORM',
  'OAUTH_RESPONSE_IS_NOT_JSON',
  undefined,
]);

/**
 * True when a failed code exchange is the token endpoint's failure rather
 * than a refused code or token: a network error (the Fetch API rejects with
 * a TypeError, https://fetch.spec.whatwg.org/#fetch-method), an
 * authentication challenge, an OAuth error other than `invalid_grant`, or one
 * of UNREACHABLE_CODES.
 */
function isUnreachable(thrown: unknown): boolean {
  if (thrown instanceof ResponseBodyError) return thrown.error !== 'invalid_grant';
  if (thrown instanceof ClientError) return UNREACHABLE_CODES.has(thrown.code);
  return thrown instanceof TypeError || thrown instanceof WWWAuthenticateChallengeError;
}

const failed = (reason: SignInFailure): SignInResult => ({ ok: false, reason });

/** The sign-in of both pools, through openid-client. */
export function createSignIn(options: SignInOptions): SignIn {
  const { config, cognito, loginStates, clock, fetch } = options;
  const pools: Readonly<Record<SessionRole, PoolConfig>> = { customer: config.customer, admin: config.admin };
  /** The configurations of the token requests, one for each app, made with the client secret. */
  const tokenConfigurations = new Map<SessionRole, Promise<Configuration>>();

  async function readClientSecret(pool: PoolConfig): Promise<string> {
    const output = await callUpstream(() => cognito.send(new DescribeUserPoolClientCommand({ UserPoolId: pool.poolId, ClientId: pool.clientId })));
    const secret = output.UserPoolClient?.ClientSecret;
    if (!secret) throw new UpstreamError(MISSING_CLIENT_SECRET);
    return secret;
  }

  /** The app's token configuration, made once; a failure is not kept, so the next callback tries again. */
  function tokenConfiguration(app: SessionRole): Promise<Configuration> {
    const known = tokenConfigurations.get(app);
    if (known !== undefined) return known;
    const pool = pools[app];
    const made = readClientSecret(pool).then((secret) => {
      const configuration = new Configuration(serverMetadata(pool), pool.clientId, undefined, ClientSecretBasic(secret));
      configuration.timeout = TOKEN_TIMEOUT_S;
      if (fetch !== undefined) configuration[customFetch] = fetch;
      return configuration;
    });
    tokenConfigurations.set(app, made);
    made.catch(() => tokenConfigurations.delete(app));
    return made;
  }

  return {
    async startLogin(app) {
      const pool = pools[app];
      const state = newToken();
      const codeVerifier = randomPKCECodeVerifier();
      const nonce = randomNonce();
      await loginStates.putLoginState(state, { app, codeVerifier, nonce, expiresAt: epochSeconds(clock.now()) + LOGIN_MAX_AGE_S });
      // The authorization request needs no secret, so this configuration has none.
      const url = buildAuthorizationUrl(new Configuration(serverMetadata(pool), pool.clientId), {
        response_type: 'code',
        redirect_uri: callbackUrl(config, app),
        scope: SIGN_IN_SCOPE,
        state,
        nonce,
        code_challenge: await calculatePKCECodeChallenge(codeVerifier),
        code_challenge_method: 'S256',
        prompt: 'login',
      });
      return { state, authorizeUrl: url.href };
    },

    async finishLogin(app, input) {
      const { code, state, error, cookieState } = input;
      if (error !== undefined) return failed('provider_error');
      if (!state || !cookieState) return failed('missing_state');
      if (!sameValue(state, cookieState)) return failed('state_mismatch');
      if (!code) return failed('missing_code');

      const loginState = await loginStates.takeLoginState(state);
      if (loginState === undefined) return failed('unknown_state');
      if (clock.now() >= loginState.expiresAt * 1000) return failed('expired_state');
      if (loginState.app !== app) return failed('wrong_app');

      const configuration = await tokenConfiguration(app);
      const currentUrl = new URL(callbackUrl(config, app));
      currentUrl.searchParams.set('code', code);
      currentUrl.searchParams.set('state', state);
      const tokens = await callUpstream(async () => {
        try {
          return await authorizationCodeGrant(configuration, currentUrl, {
            pkceCodeVerifier: loginState.codeVerifier,
            expectedState: state,
            expectedNonce: loginState.nonce,
            idTokenExpected: true,
          });
        } catch (thrown) {
          if (isUnreachable(thrown)) throw thrown;
          return undefined;
        }
      });
      if (tokens === undefined) return failed('token_rejected');

      // An expected nonce makes the library require an ID token, so there are claims.
      const claims = tokens.claims() as IDToken;
      // The library has compared `iss` with the same issuer; the check stays here as the rule's own statement.
      if (claims.token_use !== 'id' || claims.iss !== pools[app].issuer) return failed('token_rejected');
      return typeof claims.email === 'string' ? { ok: true, sub: claims.sub, email: claims.email } : { ok: true, sub: claims.sub };
    },
  };
}
