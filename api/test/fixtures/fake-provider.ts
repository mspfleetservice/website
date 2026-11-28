/**
 * Test doubles for the AWS adapters (section 9.1 of the specification): a
 * fake OpenID provider for both Cognito pools, a fake HTTP handler for the
 * AWS SDK clients, and the configuration the tests run with.
 *
 * Nothing here makes a network call. The provider answers the token request
 * through openid-client's `customFetch` (E-L1) and signs its ID tokens with
 * an RSA key made here with `node:crypto`; the SDK clients send their
 * requests to a fake handler instead of the network. Every key, secret and
 * credential is random and lives only in memory for one test run.
 */
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import { CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';
import { S3Client } from '@aws-sdk/client-s3';
import { readConfig, type Config, type ConfigVariable, type PoolConfig } from '../../src/config.ts';
import type { SessionRole } from '../../src/contract.ts';

const readJson = (path: string): Record<string, unknown> =>
  JSON.parse(readFileSync(new URL(`../../../infra/env/${path}`, import.meta.url), 'utf8')) as Record<string, unknown>;

/**
 * The configuration of a deployment, built from the environment files as the
 * template sets the variables (section 8.1): the two app origins, and the
 * login hosts, which are the prefix domains while the file still names their
 * prefixes and the custom login domains once it does not.
 */
export function testConfig(file: 'msp-dev.json' | 'msp-prod.json' = 'msp-dev.json'): Config {
  const region = readJson('shared.json').region as string;
  const env = readJson(file);
  const loginHost = (prefix: unknown, custom: unknown): string =>
    typeof prefix === 'string' ? `${prefix}.auth.${region}.amazoncognito.com` : (custom as string);
  const variables: Record<ConfigVariable, string> = {
    TABLE_NAME: 'site-data',
    RECEIPTS_BUCKET: `site-receipts-${env.accountId as string}`,
    PORTAL_ORIGIN: `https://${env.portalDomain as string}`,
    ADMIN_ORIGIN: `https://${env.adminDomain as string}`,
    API_ORIGIN: `https://${env.apiDomain as string}`,
    CUSTOMER_POOL_ID: `${region}_CustPool1`,
    CUSTOMER_CLIENT_ID: '1example23456789customer',
    CUSTOMER_LOGIN_DOMAIN: loginHost(env.customerLoginPrefix, env.customerLoginDomain),
    ADMIN_POOL_ID: `${region}_StaffPool2`,
    ADMIN_CLIENT_ID: '1example23456789staff',
    ADMIN_LOGIN_DOMAIN: loginHost(env.adminLoginPrefix, env.adminLoginDomain),
    AWS_REGION: region,
  };
  return readConfig(variables);
}

/** Static credentials made at random for one test, so a signature never matches a real account. */
export function randomCredentials(): { accessKeyId: string; secretAccessKey: string } {
  return {
    accessKeyId: `AKIA${randomBytes(8).toString('hex').toUpperCase()}`,
    secretAccessKey: randomBytes(30).toString('base64'),
  };
}

// ---------------------------------------------------------------------------
// The AWS SDK's HTTP layer
// ---------------------------------------------------------------------------

/** A request as an SDK client sent it, with its body read in full. */
export interface FakeHttpRequest {
  method: string;
  hostname: string;
  path: string;
  query: Record<string, string | string[] | null>;
  /** The headers, by lowercase name. */
  headers: Record<string, string>;
  body: Buffer;
}

/** The answer the fake handler gives, or the error it throws as a network failure. */
export type FakeHttpAnswer = { statusCode: number; headers?: Record<string, string>; body?: string | Uint8Array } | { throws: Error };

/** The part of an SDK HttpRequest the fake handler reads. */
interface SdkRequest {
  method: string;
  hostname: string;
  path: string;
  query?: Record<string, string | string[] | null>;
  headers: Record<string, string>;
  body?: unknown;
}

async function readBody(body: unknown): Promise<Buffer> {
  if (body === undefined || body === null) return Buffer.alloc(0);
  if (typeof body === 'string') return Buffer.from(body, 'utf8');
  if (body instanceof Uint8Array) return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  const chunks: Buffer[] = [];
  for await (const chunk of body as AsyncIterable<Uint8Array | string>) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

/**
 * A request handler for an SDK client (its `requestHandler` option): it
 * records each request and answers with `respond`, so no request leaves the
 * process.
 */
export function fakeHttpHandler(respond: (request: FakeHttpRequest) => FakeHttpAnswer | Promise<FakeHttpAnswer>) {
  const requests: FakeHttpRequest[] = [];
  const handler = {
    metadata: { handlerProtocol: 'http/1.1' },
    async handle(request: SdkRequest) {
      const headers: Record<string, string> = {};
      for (const [name, value] of Object.entries(request.headers)) headers[name.toLowerCase()] = value;
      const recorded: FakeHttpRequest = {
        method: request.method,
        hostname: request.hostname,
        path: request.path,
        query: { ...request.query },
        headers,
        body: await readBody(request.body),
      };
      requests.push(recorded);
      const answer = await respond(recorded);
      if ('throws' in answer) throw answer.throws;
      const body = Buffer.from(answer.body ?? '');
      return { response: { statusCode: answer.statusCode, headers: answer.headers ?? {}, body: Readable.from([body]) } };
    },
    updateHttpClientConfig(): void {},
    httpHandlerConfigs(): Record<string, never> {
      return {};
    },
    destroy(): void {},
  };
  return { handler, requests };
}

/** An S3 client of the Region that sends every request to the fake handler, with one attempt and random credentials. */
export function fakeS3(region: string, respond: (request: FakeHttpRequest) => FakeHttpAnswer | Promise<FakeHttpAnswer>) {
  const { handler, requests } = fakeHttpHandler(respond);
  const client = new S3Client({ region, credentials: randomCredentials(), maxAttempts: 1, requestHandler: handler });
  return { client, requests };
}

/** An S3 error response, as S3 writes it (https://docs.aws.amazon.com/AmazonS3/latest/API/ErrorResponses.html). */
export function s3Error(statusCode: number, code: string, message: string): FakeHttpAnswer {
  return {
    statusCode,
    headers: { 'content-type': 'application/xml', 'x-amz-request-id': 'EXAMPLE0REQUEST0ID' },
    body: `<?xml version="1.0" encoding="UTF-8"?>\n<Error><Code>${code}</Code><Message>${message}</Message><RequestId>EXAMPLE0REQUEST0ID</RequestId><HostId>EXAMPLE0HOST0ID</HostId></Error>`,
  };
}

/** A Cognito operation as the fake client received it: its name, such as `ListUsers`, and its input. */
export interface CognitoCall {
  operation: string;
  input: Record<string, unknown>;
}

/** A Cognito answer: the operation's output, or the exception Cognito would name. */
export type CognitoAnswer = { output: Record<string, unknown> } | { error: string; message?: string; statusCode?: number } | { throws: Error };

const COGNITO_TARGET = 'AWSCognitoIdentityProviderService.';
const COGNITO_JSON = 'application/x-amz-json-1.1';

/**
 * A Cognito client of the Region whose requests go to `respond`, through the
 * service's JSON 1.1 protocol, so the SDK's own serializers and error
 * parsing run. It makes one attempt and has random credentials.
 */
export function fakeCognito(region: string, respond: (call: CognitoCall) => CognitoAnswer | Promise<CognitoAnswer>) {
  const calls: CognitoCall[] = [];
  const { handler } = fakeHttpHandler(async (request): Promise<FakeHttpAnswer> => {
    const target = request.headers['x-amz-target'] ?? '';
    const call: CognitoCall = {
      operation: target.startsWith(COGNITO_TARGET) ? target.slice(COGNITO_TARGET.length) : target,
      input: JSON.parse(request.body.toString('utf8') || '{}') as Record<string, unknown>,
    };
    calls.push(call);
    const answer = await respond(call);
    if ('throws' in answer) return answer;
    if ('error' in answer) {
      return {
        statusCode: answer.statusCode ?? 400,
        headers: { 'content-type': COGNITO_JSON, 'x-amzn-errortype': answer.error },
        body: JSON.stringify({ __type: answer.error, message: answer.message ?? 'The request failed.' }),
      };
    }
    return { statusCode: 200, headers: { 'content-type': COGNITO_JSON }, body: JSON.stringify(answer.output) };
  });
  const client = new CognitoIdentityProviderClient({ region, credentials: randomCredentials(), maxAttempts: 1, requestHandler: handler });
  return { client, calls };
}

// ---------------------------------------------------------------------------
// The OpenID provider
// ---------------------------------------------------------------------------

/** The user a sign-in is for, and what to change in the ID token. */
export interface FakeSignIn {
  sub: string;
  email?: string;
  /** Claims to set in the ID token, or to remove with `undefined`, such as `iss`, `aud`, `exp` or `token_use`. */
  claims?: Record<string, unknown>;
}

/** A token request as the provider received it. */
export interface TokenRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  /** The form body, decoded. */
  form: Record<string, string>;
}

/** A failure the token endpoint answers the next request with. */
export type TokenFailure =
  | { kind: 'oauth'; error: string; status?: number }
  | { kind: 'challenge' }
  | { kind: 'server' }
  | { kind: 'not_json' }
  | { kind: 'network' }
  | { kind: 'timeout' }
  /** The fetch rejects with this reason, as a Fetch API that fails in a way the other kinds do not cover. */
  | { kind: 'reject'; reason: unknown }
  /** A 200 answer whose body is an empty JSON object: no token at all. */
  | { kind: 'empty' }
  | { kind: 'no_id_token' };

interface Grant {
  app: SessionRole;
  redirectUri: string;
  codeChallenge: string;
  nonce: string | null;
  signIn: FakeSignIn;
}

const base64url = (value: string | Buffer): string => Buffer.from(value).toString('base64url');

/** A JSON response with the headers a token endpoint sends. */
function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json;charset=UTF-8', 'cache-control': 'no-store', ...headers } });
}

/** RFC 6749 section 2.3.1: client ID and secret are form-encoded before they are joined and base64-encoded. */
function basicCredentials(header: string | undefined): { id: string; secret: string } | undefined {
  if (header === undefined || !header.startsWith('Basic ')) return undefined;
  const decoded = Buffer.from(header.slice('Basic '.length), 'base64').toString('utf8');
  const colon = decoded.indexOf(':');
  if (colon < 0) return undefined;
  const formDecode = (value: string): string => decodeURIComponent(value.replace(/\+/g, ' '));
  return { id: formDecode(decoded.slice(0, colon)), secret: formDecode(decoded.slice(colon + 1)) };
}

/**
 * A fake of both pools' `/oauth2/authorize` and `/oauth2/token`, and of
 * DescribeUserPoolClient for their clients. `authorize` plays the user who
 * signs in at managed login: it reads the authorization URL and returns the
 * `code` and `state` the callback receives. `fetch` is the token endpoint.
 */
export function createFakeProvider(config: Config) {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pools: Record<SessionRole, PoolConfig> = { customer: config.customer, admin: config.admin };
  const secrets: Record<SessionRole, string> = { customer: randomBytes(32).toString('base64url'), admin: randomBytes(32).toString('base64url') };
  const grants = new Map<string, Grant>();
  const tokenRequests: TokenRequest[] = [];
  const failures: TokenFailure[] = [];

  const appOfHost = (host: string): SessionRole | undefined =>
    (Object.keys(pools) as SessionRole[]).find((app) => pools[app].loginDomain === host);

  /** Signs an RS256 JWT with the provider's key. */
  function signJwt(claims: Record<string, unknown>): string {
    const header = base64url(JSON.stringify({ alg: 'RS256', kid: 'fake-key-1', typ: 'JWT' }));
    const payload = base64url(JSON.stringify(claims));
    const signature = sign('sha256', Buffer.from(`${header}.${payload}`), privateKey);
    return `${header}.${payload}.${base64url(signature)}`;
  }

  /** The ID token Cognito would issue for the grant, with the test's changes. */
  function idToken(grant: Grant): string {
    const pool = pools[grant.app];
    const now = Math.floor(Date.now() / 1000);
    const claims: Record<string, unknown> = {
      sub: grant.signIn.sub,
      email_verified: true,
      iss: pool.issuer,
      'cognito:username': grant.signIn.sub,
      aud: pool.clientId,
      token_use: 'id',
      auth_time: now,
      iat: now,
      exp: now + 3600,
      jti: randomUUID(),
      origin_jti: randomUUID(),
    };
    if (grant.signIn.email !== undefined) claims.email = grant.signIn.email;
    if (grant.nonce !== null) claims.nonce = grant.nonce;
    for (const [name, value] of Object.entries(grant.signIn.claims ?? {})) {
      if (value === undefined) delete claims[name];
      else claims[name] = value;
    }
    return signJwt(claims);
  }

  /**
   * Plays a sign-in at managed login: checks the authorization request as
   * Cognito would and returns the callback's `code` and `state`.
   */
  function authorize(authorizeUrl: string, signIn: FakeSignIn): { code: string; state: string } {
    const url = new URL(authorizeUrl);
    const app = appOfHost(url.host);
    if (url.protocol !== 'https:' || app === undefined || url.pathname !== '/oauth2/authorize') {
      throw new Error('The authorization request is not for a pool of the configuration.');
    }
    const query = url.searchParams;
    const one = (name: string): string => {
      const values = query.getAll(name);
      if (values.length !== 1 || values[0] === '') throw new Error(`The authorization request needs exactly one ${name}.`);
      return values[0] as string;
    };
    if (one('client_id') !== pools[app].clientId) throw new Error('The client_id is not the pool client.');
    if (one('response_type') !== 'code') throw new Error('The response_type is not code.');
    if (one('code_challenge_method') !== 'S256') throw new Error('Cognito supports only S256.');
    const code = randomUUID();
    grants.set(code, {
      app,
      redirectUri: one('redirect_uri'),
      codeChallenge: one('code_challenge'),
      nonce: query.get('nonce'),
      signIn,
    });
    return { code, state: one('state') };
  }

  /** The token endpoint of both pools, as openid-client's `customFetch`. */
  async function fetch(url: string, options: { method: string; headers: Record<string, string>; body?: unknown; signal?: AbortSignal }): Promise<Response> {
    const headers: Record<string, string> = {};
    for (const [name, value] of Object.entries(options.headers)) headers[name.toLowerCase()] = value;
    const form = Object.fromEntries(new URLSearchParams(String(options.body ?? '')));
    tokenRequests.push({ url, method: options.method, headers, form });

    const failure = failures.shift();
    switch (failure?.kind) {
      case 'network':
        throw new TypeError('fetch failed');
      case 'timeout':
        throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
      case 'reject':
        throw failure.reason;
      case 'empty':
        return json(200, {});
      case 'oauth':
        return json(failure.status ?? 400, { error: failure.error });
      case 'challenge':
        return new Response('', { status: 401, headers: { 'www-authenticate': 'Basic realm="token"' } });
      case 'server':
        return new Response('<html><body>Internal Server Error</body></html>', { status: 500, headers: { 'content-type': 'text/html' } });
      case 'not_json':
        return new Response('access_token=a', { status: 200, headers: { 'content-type': 'text/plain' } });
      default:
        break;
    }

    const target = new URL(url);
    const app = appOfHost(target.host);
    if (options.method !== 'POST' || app === undefined || target.pathname !== '/oauth2/token' || target.search !== '') {
      return json(404, { error: 'not_found' });
    }
    const client = basicCredentials(headers.authorization);
    if (client === undefined || client.id !== pools[app].clientId || client.secret !== secrets[app] || 'client_secret' in form) {
      return json(400, { error: 'invalid_client' });
    }
    if (form.grant_type !== 'authorization_code') return json(400, { error: 'unsupported_grant_type' });
    const grant = form.code === undefined ? undefined : grants.get(form.code);
    if (form.code !== undefined) grants.delete(form.code);
    const verifierHash = base64url(createHash('sha256').update(form.code_verifier ?? '').digest());
    if (grant === undefined || grant.app !== app || grant.redirectUri !== form.redirect_uri || grant.codeChallenge !== verifierHash) {
      return json(400, { error: 'invalid_grant' });
    }
    const answer: Record<string, unknown> = {
      access_token: randomBytes(24).toString('base64url'),
      refresh_token: randomBytes(24).toString('base64url'),
      token_type: 'Bearer',
      expires_in: 3600,
    };
    if (failure?.kind !== 'no_id_token') answer.id_token = idToken(grant);
    return json(200, answer);
  }

  /** DescribeUserPoolClient of a pool client: its secret, as Cognito answers for a client with a generated secret (E37). */
  function describeUserPoolClient(input: Record<string, unknown>): CognitoAnswer {
    const app = (Object.keys(pools) as SessionRole[]).find((name) => pools[name].poolId === input.UserPoolId && pools[name].clientId === input.ClientId);
    if (app === undefined) return { error: 'ResourceNotFoundException', message: 'User pool client does not exist.' };
    return {
      output: { UserPoolClient: { UserPoolId: pools[app].poolId, ClientId: pools[app].clientId, ClientName: `site-${app}`, ClientSecret: secrets[app] } },
    };
  }

  /** A Cognito client that answers DescribeUserPoolClient for both pools, and `other` for every other operation. */
  function cognito(other: (call: CognitoCall) => CognitoAnswer | Promise<CognitoAnswer> = () => ({ error: 'InvalidParameterException' })) {
    return fakeCognito(config.region, (call) => (call.operation === 'DescribeUserPoolClient' ? describeUserPoolClient(call.input) : other(call)));
  }

  return {
    authorize,
    fetch,
    cognito,
    describeUserPoolClient,
    /** Signs any claims with the provider's key, for a token the test builds itself. */
    signJwt,
    /** The token requests, in order. */
    tokenRequests,
    /** Makes the next token request fail this way; several are used in order. */
    failNext(failure: TokenFailure): void {
      failures.push(failure);
    },
    /** The client secret of an app's pool client. */
    secretOf(app: SessionRole): string {
      return secrets[app];
    },
  };
}

export type FakeProvider = ReturnType<typeof createFakeProvider>;
