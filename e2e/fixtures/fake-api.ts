/**
 * The fake API of the browser tests (section 9.3 of the portal
 * specification). It answers every request the page makes to
 * https://{ApiDomain}/api/* through page.route, so no AWS is needed. It
 * knows the routes from api/src/routes.ts, the table the real router uses,
 * and answers only those: a request to any other path is recorded as
 * unknown and answered 404 `not_found`, as the function behind the API's
 * catch-all routes answers it, and a route the test gave no answer for is
 * recorded as unanswered; the test fixture fails the test on either.
 *
 * Each answer carries Access-Control-Allow-Origin with the origin of the app
 * under test, the calling page's own, and Access-Control-Allow-Credentials:
 * true, and a preflight OPTIONS request on any path gets 204 with the
 * allowed headers and methods of the API's CORS rule (section 8.4), as API
 * Gateway answers every preflight itself, so the browser's CORS checks pass
 * as they do against it. The answer bodies are typed with the response types of
 * api/src/contract.ts.
 */
import type { Page, Route as PlaywrightRoute } from '@playwright/test';
import type {
  AdminCustomerResponse,
  AdminCustomersResponse,
  ApiError,
  CreateCustomerResponse,
  ErrorStatusByCode,
  LogoutResponse,
  MeResponse,
  ReceiptsResponse,
  UploadReceiptResponse,
} from '../../api/src/contract.ts';
import { routeKey, routes, type RouteKey } from '../../api/src/routes.ts';

/** The body each fetch route answers with on success; null for the routes that answer 204. */
export interface SuccessBodies {
  'POST /api/auth/logout': LogoutResponse;
  'GET /api/me': MeResponse;
  'GET /api/receipts': ReceiptsResponse;
  'GET /api/admin/customers': AdminCustomersResponse;
  'POST /api/admin/customers': CreateCustomerResponse;
  'GET /api/admin/customers/{customerId}': AdminCustomerResponse;
  'POST /api/admin/customers/{customerId}/invitation': null;
  'POST /api/admin/customers/{customerId}/disable': null;
  'POST /api/admin/customers/{customerId}/enable': null;
  'POST /api/admin/customers/{customerId}/receipts': UploadReceiptResponse;
  'DELETE /api/admin/customers/{customerId}/receipts/{receiptId}': null;
}

/** The success body of a route: never for a navigation route, which answers with a redirect or a page. */
export type BodyOf<K extends RouteKey> = K extends keyof SuccessBodies ? SuccessBodies[K] : never;

/** One answer of the fake. */
export type Reply<B> =
  | { readonly kind: 'json'; readonly status: 200 | 201; readonly body: B }
  | { readonly kind: 'empty'; readonly status: 204 }
  | { readonly kind: 'error'; readonly status: ErrorStatusByCode[keyof ErrorStatusByCode]; readonly error: ApiError }
  | { readonly kind: 'redirect'; readonly status: 302 | 303; readonly location: string }
  | { readonly kind: 'page'; readonly status: 200; readonly html: string }
  | { readonly kind: 'file'; readonly status: 200; readonly pdf: Buffer; readonly disposition: string }
  | { readonly kind: 'no-answer' };

/** The status of each error code, from the contract's table. */
const statusOf = {
  bad_request: 400,
  invalid_request: 400,
  not_pdf: 400,
  too_large: 400,
  signed_out: 401,
  not_found: 404,
  conflict: 409,
  server_error: 500,
  partial_create: 500,
  upstream_error: 502,
} as const satisfies ErrorStatusByCode;

/** 200 with a JSON body. */
export const ok = <B>(body: B): Reply<B> => ({ kind: 'json', status: 200, body });
/** 201 with a JSON body. */
export const created = <B>(body: B): Reply<B> => ({ kind: 'json', status: 201, body });
/** 204 with no body. */
export const noContent: Reply<never> = { kind: 'empty', status: 204 };
/** An error body, `{"error":{…}}`, with the status its code carries. */
export const fail = (error: ApiError): Reply<never> => ({ kind: 'error', status: statusOf[error.code], error });
/** A redirect, as the navigation routes answer. */
export const redirect = (location: string, status: 302 | 303 = 303): Reply<never> => ({ kind: 'redirect', status, location });
/** A small HTML page, standing in for a page the browser tests may not reach, such as managed login. */
export const stubPage = (title: string): Reply<never> => ({
  kind: 'page',
  status: 200,
  // The data: icon keeps the browser from asking the host for a favicon.
  html: `<!DOCTYPE html><html lang="en-US"><head><meta charset="utf-8"><title>${title}</title><link rel="icon" href="data:,"></head><body><p>${title}</p></body></html>`,
});
/** A PDF answered directly, standing in for the presigned S3 link of the file routes. */
export const pdfFile = (pdf: Buffer, disposition: string): Reply<never> => ({ kind: 'file', status: 200, pdf, disposition });
/** No answer: the request fails as it does when the network is down. */
export const noAnswer: Reply<never> = { kind: 'no-answer' };

/** The errors the tests use most. */
export const errors = {
  signedOut: { code: 'signed_out', message: 'Sign in to continue.' },
  notFound: { code: 'not_found', message: 'This item was not found.' },
  server: { code: 'server_error', message: 'Something went wrong on our side.' },
} as const satisfies Record<string, ApiError>;

/** One request the page made to the API. */
export interface ApiCall {
  readonly key: RouteKey;
  readonly method: string;
  readonly url: URL;
  /** The path parameters, such as customerId. */
  readonly params: Readonly<Record<string, string>>;
  /** Whether the request is a navigation, as a link or location.assign makes, rather than a fetch. */
  readonly navigation: boolean;
  /** Every request header, the names in lowercase. */
  readonly headers: Readonly<Record<string, string>>;
  /** The request body, or null without one. */
  readonly body: Buffer | null;
  /** The body as JSON, or undefined when it is not JSON. */
  readonly json: unknown;
}

/** One visit to the stand-in managed-login logout. */
export interface ManagedLogout {
  readonly url: URL;
  /** Whether the visit is a navigation, as location.assign makes, rather than a fetch. */
  readonly navigation: boolean;
}

export type Handler<K extends RouteKey> = (call: ApiCall) => Reply<BodyOf<K>> | Promise<Reply<BodyOf<K>>>;

/** The request headers and methods the API's CORS rule allows (section 8.4). */
const corsAllowHeaders = 'x-portal-request, content-type';
const corsAllowMethods = 'GET, POST, DELETE';

/** Each route with a pattern for its path; `{name}` matches one path segment. */
const patterns = routes.map((route) => ({
  route,
  key: routeKey(route) as RouteKey,
  path: new RegExp(`^${route.path.replace(/\{(\w+)\}/g, '(?<$1>[^/]+)')}$`),
}));

/**
 * The stand-in for the managed-login logout of section 5.5. The real API
 * answers sign-out with the logout URL of a Cognito pool, which comes back to
 * the app's /signed-out/; the browser tests may reach only the app and the
 * API, so the fake's sign-out answers with this path on the API host, which
 * redirects to the app's /signed-out/ the same way.
 */
export const managedLogoutPath = '/__managed-login/logout';

export class FakeApi {
  /** Every request to a route of the table, in order. */
  readonly calls: ApiCall[] = [];
  /** Every visit to the stand-in managed-login logout, in order, so a test can see the page went there. */
  readonly managedLogouts: ManagedLogout[] = [];
  /** Requests the fake could not answer: an unknown path, or a route the test gave no answer for. */
  readonly problems: string[] = [];
  readonly #handlers = new Map<RouteKey, (call: ApiCall) => unknown>();

  /**
   * @param origin The API's origin, https://{ApiDomain}.
   * @param appOrigin The origin of the app under test, which the answers allow through CORS.
   * @param redirectByPage Whether a redirect is sent as a page that goes on at once rather than
   *   as a 3xx answer. Playwright cannot fulfill a request with a redirect status in WebKit (it
   *   fails with "Cannot fulfill with redirect status"), so the WebKit projects need it.
   */
  constructor(
    readonly origin: string,
    readonly appOrigin: string,
    readonly redirectByPage = false,
  ) {}

  /** Sets the answer of a route: a reply for every call, or a handler that makes one per call. */
  on<K extends RouteKey>(key: K, answer: Reply<BodyOf<K>> | Handler<K>): this {
    this.#handlers.set(key, typeof answer === 'function' ? answer : () => answer);
    return this;
  }

  /** The calls to one route, in order. */
  callsTo(key: RouteKey): ApiCall[] {
    return this.calls.filter((call) => call.key === key);
  }

  /** The URL of the stand-in managed-login logout, the location the fake's sign-out answers with. */
  get managedLogoutUrl(): string {
    return this.origin + managedLogoutPath;
  }

  /** Routes every request of the page to the API's origin through the fake. */
  async install(page: Page): Promise<void> {
    await page.route(
      (url) => url.origin === this.origin,
      (route) => this.#answer(route),
    );
  }

  /** The headers of every answer: CORS for the app under test, and no caching, as the API sends (section 4.1). */
  #headers(extra: Record<string, string> = {}): Record<string, string> {
    return {
      'Access-Control-Allow-Origin': this.appOrigin,
      'Access-Control-Allow-Credentials': 'true',
      'Cache-Control': 'no-store',
      ...extra,
    };
  }

  async #answer(route: PlaywrightRoute): Promise<void> {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    if (method === 'OPTIONS') {
      await route.fulfill({
        status: 204,
        headers: this.#headers({
          'Access-Control-Allow-Headers': corsAllowHeaders,
          'Access-Control-Allow-Methods': corsAllowMethods,
          'Access-Control-Max-Age': '600',
        }),
      });
      return;
    }
    if (method === 'GET' && url.pathname === managedLogoutPath) {
      this.managedLogouts.push({ url, navigation: request.isNavigationRequest() });
      await this.#send(route, redirect(`${this.appOrigin}/signed-out/`));
      return;
    }
    const match = patterns.map((pattern) => ({ pattern, found: pattern.path.exec(url.pathname) })).find(
      ({ pattern, found }) => found !== null && pattern.route.method === method,
    );
    if (!match?.found) {
      this.problems.push(`unknown route: ${method} ${url.pathname}`);
      await this.#send(route, fail(errors.notFound));
      return;
    }
    const body = request.postDataBuffer();
    let json: unknown;
    try {
      json = body ? (JSON.parse(body.toString('utf8')) as unknown) : undefined;
    } catch {
      json = undefined;
    }
    const call: ApiCall = {
      key: match.pattern.key,
      method,
      url,
      params: { ...match.found.groups },
      navigation: request.isNavigationRequest(),
      headers: await request.allHeaders(),
      body,
      json,
    };
    this.calls.push(call);
    const handler = this.#handlers.get(call.key);
    if (!handler) {
      this.problems.push(`no answer set for ${call.key}`);
      await this.#send(route, fail(errors.server));
      return;
    }
    await this.#send(route, (await handler(call)) as Reply<unknown>);
  }

  async #send(route: PlaywrightRoute, reply: Reply<unknown>): Promise<void> {
    switch (reply.kind) {
      case 'json':
        return route.fulfill({
          status: reply.status,
          headers: this.#headers({ 'Content-Type': 'application/json; charset=utf-8' }),
          body: JSON.stringify(reply.body),
        });
      case 'empty':
        return route.fulfill({ status: 204, headers: this.#headers() });
      case 'error':
        return route.fulfill({
          status: reply.status,
          headers: this.#headers({ 'Content-Type': 'application/json; charset=utf-8' }),
          body: JSON.stringify({ error: reply.error }),
        });
      case 'redirect':
        if (this.redirectByPage) {
          const target = reply.location.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
          return route.fulfill({
            status: 200,
            headers: this.#headers({ 'Content-Type': 'text/html; charset=utf-8' }),
            body: `<!DOCTYPE html><html lang="en-US"><head><meta charset="utf-8"><meta http-equiv="refresh" content="0; url=${target}"><title>Redirect</title><link rel="icon" href="data:,"></head><body></body></html>`,
          });
        }
        return route.fulfill({ status: reply.status, headers: this.#headers({ Location: reply.location }) });
      case 'page':
        return route.fulfill({
          status: 200,
          headers: this.#headers({ 'Content-Type': 'text/html; charset=utf-8' }),
          body: reply.html,
        });
      case 'file':
        return route.fulfill({
          status: 200,
          headers: this.#headers({ 'Content-Type': 'application/pdf', 'Content-Disposition': reply.disposition }),
          body: reply.pdf,
        });
      case 'no-answer':
        return route.abort('failed');
    }
  }
}

/** A promise the test settles when it chooses, to hold an answer while it looks at the page. */
export function deferred(): { promise: Promise<void>; release: () => void } {
  let release = (): void => {};
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}
