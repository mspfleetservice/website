/**
 * Requests and responses of the HTTP API (section 4.1 of the specification):
 * the payload 2.0 event and response, the security headers every response
 * carries, the two cookies, the CSRF checks of the fetch routes, redirects,
 * error bodies and the top-level catch.
 *
 * Payload format 2.0: header names arrive in lowercase and repeated headers
 * are joined with commas; cookies arrive in `cookies`, and a response sets
 * them through `cookies`
 * (https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-develop-integrations-lambda.html).
 */
import type {
  ApiError,
  ApiErrorBody,
  ConflictError,
  ConflictReason,
  ErrorStatusByCode,
  InvalidRequestError,
  PlainError,
  ValidatedField,
} from '../contract.ts';
import type { Config, PoolConfig } from '../config.ts';
import { findRoute, routeKey, type Route } from '../routes.ts';
import { systemClock, type Clock } from './clock.ts';
import { errorNameOf, isLoggable, logger as defaultLogger, type LogFields, type Logger } from './log.ts';

/** The parts of an API Gateway HTTP API event (payload format 2.0) the functions read. */
export interface HttpEvent {
  /** `"<METHOD> <path template>"`, such as `GET /api/receipts/{receiptId}/file`. */
  routeKey: string;
  rawPath: string;
  rawQueryString: string;
  cookies?: string[];
  headers?: Record<string, string | undefined>;
  pathParameters?: Record<string, string | undefined>;
  requestContext: {
    requestId: string;
    http: { method: string; path: string; sourceIp: string };
  };
  body?: string;
  isBase64Encoded: boolean;
}

/** A payload 2.0 response. */
export interface HttpResponse {
  statusCode: number;
  headers: Record<string, string>;
  /** Each entry becomes one `Set-Cookie` header. */
  cookies?: string[];
  body?: string;
  isBase64Encoded?: boolean;
}

/** The headers every response carries, whatever its status. */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  'Cache-Control': 'no-store',
  'Strict-Transport-Security': 'max-age=31536000',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "frame-ancestors 'none'",
  'Referrer-Policy': 'strict-origin-when-cross-origin',
});

/** The security header names in lowercase. Header names are case-insensitive (https://www.rfc-editor.org/rfc/rfc9110#section-5.1). */
const SECURITY_HEADER_NAMES: ReadonlySet<string> = new Set(Object.keys(SECURITY_HEADERS).map((name) => name.toLowerCase()));

/**
 * The headers with the security headers set last. A header that names one of
 * them in another letter case is dropped, so no response carries two values.
 */
function withSecurityHeaders(headers: Readonly<Record<string, string>> | undefined): Record<string, string> {
  const own = Object.entries(headers ?? {}).filter(([name]) => !SECURITY_HEADER_NAMES.has(name.toLowerCase()));
  return { ...Object.fromEntries(own), ...SECURITY_HEADERS };
}

export const JSON_CONTENT_TYPE = 'application/json; charset=utf-8';
export const HTML_CONTENT_TYPE = 'text/html; charset=utf-8';

/** The session cookie. The `__Host-Http-` prefix keeps it host-only, secure and HTTP-only. */
export const SESSION_COOKIE = '__Host-Http-session';
/** The cookie that ties a login to the browser that started it. */
export const LOGIN_COOKIE = '__Host-Http-login';

/** The session cookie's lifetime: 8 hours, the session's absolute limit. */
export const SESSION_MAX_AGE_S = 28_800;
/** The login cookie's lifetime: 10 minutes, the login state's expiry. */
export const LOGIN_MAX_AGE_S = 600;

/** The value of a request header, by its lowercase name. */
export function header(event: HttpEvent, name: string): string | undefined {
  return event.headers?.[name.toLowerCase()];
}

/**
 * The media type of the request's `Content-Type`, in lowercase and without
 * parameters, so `application/json; charset=utf-8` gives `application/json`.
 * Media types are case-insensitive (https://www.rfc-editor.org/rfc/rfc9110#section-8.3.1).
 */
export function mediaType(event: HttpEvent): string | undefined {
  const value = header(event, 'content-type');
  if (value === undefined) return undefined;
  return value.split(';', 1)[0].trim().toLowerCase();
}

/** The value of a request cookie, or undefined when it is missing or empty. The first of two with one name wins. */
export function readCookie(event: HttpEvent, name: string): string | undefined {
  for (const entry of event.cookies ?? []) {
    for (const pair of entry.split(';')) {
      const equals = pair.indexOf('=');
      if (equals === -1 || pair.slice(0, equals).trim() !== name) continue;
      const value = pair.slice(equals + 1).trim();
      return value === '' ? undefined : value;
    }
  }
  return undefined;
}

const COOKIE_VALUE = /^[A-Za-z0-9_-]+$/;

function cookie(name: string, value: string, sameSite: 'Strict' | 'Lax', maxAge: number): string {
  return `${name}=${value}; Secure; HttpOnly; SameSite=${sameSite}; Path=/; Max-Age=${maxAge}`;
}

function cookieValue(value: string): string {
  if (!COOKIE_VALUE.test(value)) throw new TypeError('A cookie value must be base64url.');
  return value;
}

/** Sets the session cookie (section 4.4, callback step 6). */
export function sessionCookie(sessionId: string): string {
  return cookie(SESSION_COOKIE, cookieValue(sessionId), 'Strict', SESSION_MAX_AGE_S);
}

/** Clears the session cookie. */
export function clearSessionCookie(): string {
  return cookie(SESSION_COOKIE, '', 'Strict', 0);
}

/** Sets the login cookie. Lax, so it comes back on Cognito's cross-site redirect to the callback. */
export function loginCookie(state: string): string {
  return cookie(LOGIN_COOKIE, cookieValue(state), 'Lax', LOGIN_MAX_AGE_S);
}

/** Clears the login cookie. */
export function clearLoginCookie(): string {
  return cookie(LOGIN_COOKIE, '', 'Lax', 0);
}

/**
 * The CSRF checks of a fetch route (section 4.1): `X-Portal-Request: 1`, an
 * `Origin` exactly equal to the site's origin, and a `Sec-Fetch-Site` of
 * `same-site` when the browser sends one. Navigation routes skip them,
 * because a top-level navigation carries no custom header. A request for no
 * known route gets the checks of a fetch route.
 */
export function passesRequestChecks(event: HttpEvent, route: Route | undefined, siteOrigin: string): boolean {
  if (route?.kind === 'navigation') return true;
  const fetchSite = header(event, 'sec-fetch-site');
  return (
    header(event, 'x-portal-request') === '1' &&
    header(event, 'origin') === siteOrigin &&
    (fetchSite === undefined || fetchSite === 'same-site')
  );
}

function response(statusCode: number, headers: Record<string, string>, body?: string, cookies?: string[]): HttpResponse {
  const result: HttpResponse = { statusCode, headers: withSecurityHeaders(headers) };
  if (body !== undefined) result.body = body;
  if (cookies !== undefined && cookies.length > 0) result.cookies = [...cookies];
  return result;
}

/** A JSON response. */
export function json(statusCode: number, body: unknown, cookies?: string[]): HttpResponse {
  return response(statusCode, { 'Content-Type': JSON_CONTENT_TYPE }, JSON.stringify(body), cookies);
}

/** A 204 response with no body. */
export function noContent(cookies?: string[]): HttpResponse {
  return response(204, {}, undefined, cookies);
}

/** An absolute `https:` URL with nothing a header could not carry. */
function isAbsoluteHttpsUrl(location: string): boolean {
  return /^https:\/\/[^\s\p{Cc}]+$/u.test(location) && URL.canParse(location);
}

/** The parts of the configuration that say where a redirect may go; a whole Config passes. */
export type RedirectTargets = Pick<Config, 'region' | 'receiptsBucket' | 'siteOrigin'> & {
  readonly customer: Pick<PoolConfig, 'loginDomain'>;
  readonly admin: Pick<PoolConfig, 'loginDomain'>;
};

/**
 * The bases a redirect `Location` may start with (section 4.1): a page of the
 * site, the managed login of either pool, and the receipts bucket in the
 * virtual-hosted form the S3 presigner gives,
 * `https://<bucket>.s3.<Region>.amazonaws.com/`
 * (https://docs.aws.amazon.com/AmazonS3/latest/userguide/VirtualHosting.html).
 * Each base ends with the slash after its host, so a look-alike host such as
 * `https://{SiteDomain}.example.net/` or a user-info part cannot pass.
 */
export function redirectBases(targets: RedirectTargets): string[] {
  return [
    `${targets.siteOrigin}/`,
    `https://${targets.customer.loginDomain}/`,
    `https://${targets.admin.loginDomain}/`,
    `https://${targets.receiptsBucket}.s3.${targets.region}.amazonaws.com/`,
  ];
}

/** True when `location` is an absolute https URL that starts with one of the redirect bases. */
export function isAllowedRedirect(location: string, targets: RedirectTargets): boolean {
  return isAbsoluteHttpsUrl(location) && redirectBases(targets).some((base) => location.startsWith(base));
}

/**
 * A redirect, to a page of the site, a Cognito managed login or the receipts
 * bucket only; any other `Location` throws. It must be absolute, because a
 * browser resolves a relative one against the API's own host
 * (https://www.rfc-editor.org/rfc/rfc9110#section-10.2.2). Callers pass the
 * function's Config as `targets`.
 */
export function redirect(statusCode: 302 | 303, location: string, targets: RedirectTargets, cookies?: string[]): HttpResponse {
  if (!isAllowedRedirect(location, targets)) {
    throw new TypeError('A redirect Location must be an absolute https URL of the site, a login domain or the receipts bucket.');
  }
  return response(statusCode, { Location: location }, undefined, cookies);
}

/**
 * The absolute URL of a page of the site, such as
 * `sitePage(origin, '/portal/', { error: 'file' })` for `https://{SiteDomain}/portal/?error=file`.
 */
export function sitePage(siteOrigin: string, path: string, query?: Record<string, string>): string {
  if (!path.startsWith('/') || path.startsWith('//')) throw new TypeError('A site page path must start with one slash.');
  const search = query === undefined ? '' : new URLSearchParams(query).toString();
  return `${siteOrigin}${path}${search === '' ? '' : `?${search}`}`;
}

const errorStatus = {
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

/** The page and body text of an unexpected failure (section 4.1). */
export const SERVER_ERROR_MESSAGE = 'Something went wrong on our side. Try again in a few minutes.';

const plainMessages: Record<PlainError['code'], string> = {
  bad_request: 'The request could not be read.',
  not_pdf: 'This file is not a PDF. Choose a PDF file.',
  too_large: 'The file must be 4 MB or smaller.',
  signed_out: 'You are signed out. Sign in again.',
  not_found: 'This item was not found.',
  server_error: SERVER_ERROR_MESSAGE,
  partial_create: 'The login was made, but the customer was not saved. Ask for the login to be removed, then add the customer again.',
  upstream_error: 'A service the site depends on did not answer. Try again in a few minutes.',
};

const conflictMessages: Record<ConflictReason, string> = {
  email_in_use: 'A login with this email already exists.',
  already_signed_in: 'This customer has already set a password. They can use Forgot password on the sign-in page.',
  login_off: "This customer's login is turned off. Turn it back on first.",
  already_saved: 'This receipt was already saved. Reload the page.',
};

/** An error with its standard message. */
export function apiError(code: PlainError['code']): PlainError {
  return { code, message: plainMessages[code] };
}

/** A validation error naming each failed field and why. */
export function invalidRequest(fields: Partial<Record<ValidatedField, string>>): InvalidRequestError {
  return { code: 'invalid_request', message: 'Check the entries and try again.', fields: { ...fields } };
}

/** A conflict with its reason. */
export function conflict(reason: ConflictReason): ConflictError {
  return { code: 'conflict', reason, message: conflictMessages[reason] };
}

/** The JSON error response of an error, with the status of its code. */
export function errorResponse(error: ApiError, cookies?: string[]): HttpResponse {
  const body: ApiErrorBody = { error };
  return json(errorStatus[error.code], body, cookies);
}

/** The status of an error code. */
export function statusOf(code: ApiError['code']): number {
  return errorStatus[code];
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

/** A link of the error page: where it goes and what it says. */
export interface PageLink {
  href: string;
  text: string;
}

/** The minimal HTML page a navigation route answers when it fails: the message and one link back. */
export function errorPage(statusCode: 500 | 502, home: PageLink): HttpResponse {
  const body = [
    '<!doctype html>',
    '<html lang="en-US">',
    '<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Something went wrong</title></head>',
    `<body><main><p>${SERVER_ERROR_MESSAGE}</p><p><a href="${escapeHtml(home.href)}">${escapeHtml(home.text)}</a></p></main></body>`,
    '</html>',
  ].join('\n');
  return response(statusCode, { 'Content-Type': HTML_CONTENT_TYPE }, body);
}

/**
 * A failure of Cognito or S3. The handlers throw it (through `callUpstream`)
 * so the top-level catch answers 502 `upstream_error`. It keeps only the
 * failed call's error name, so a handler can still tell, for example,
 * `UsernameExistsException` apart. A name that is not a plain identifier is
 * kept as `Error`, so `causeName` can always be logged.
 */
export class UpstreamError extends Error {
  override readonly name = 'UpstreamError';
  readonly causeName: string;

  constructor(causeName: string) {
    super('A Cognito or S3 call failed.');
    this.causeName = errorNameOf({ name: causeName });
  }
}

/** Runs a Cognito or S3 call and turns its failure into an UpstreamError. */
export async function callUpstream<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (thrown) {
    throw new UpstreamError(errorNameOf(thrown));
  }
}

/** The page a navigation route's error page links back to: the admin page for admin routes, else the portal. */
export function homeOf(route: Route, siteOrigin: string): PageLink {
  const admin = route.path.startsWith('/api/admin/') || route.path.startsWith('/api/auth/admin/');
  return admin
    ? { href: sitePage(siteOrigin, '/admin/'), text: 'Go to the staff page' }
    : { href: sitePage(siteOrigin, '/portal/'), text: 'Go to your receipts' };
}

export type Handler = (event: HttpEvent) => Promise<HttpResponse>;

export interface HandlerOptions {
  /** `https://{SiteDomain}`. */
  siteOrigin: string;
  logger?: Logger;
  clock?: Clock;
}

/** The line written in place of one the logger refused. */
const LOG_FAILED: LogFields = Object.freeze({ level: 'error', errorCode: 'log_failed' });

/**
 * Writes one line, adding 1 to `ServerErrors` when `serverError` is true.
 * When the logger refuses the line, it writes `LOG_FAILED` the same way
 * instead; when that fails too, it writes nothing. It never throws, so no
 * error reaches the Lambda runtime's own error log, which would hold its
 * message and stack (https://docs.aws.amazon.com/lambda/latest/dg/nodejs-logging.html).
 */
function writeLine(log: Logger, fields: LogFields, serverError: boolean): void {
  const write = (line: LogFields): void => (serverError ? log.serverError(line) : log.write(line));
  try {
    write(fields);
  } catch {
    try {
      write(LOG_FAILED);
    } catch {
      // The writer itself failed, so nothing more can be written.
    }
  }
}

/**
 * Wraps a function's handler in the rules every request follows:
 *
 * 1. A fetch route whose CSRF headers fail answers 400 `bad_request` before
 *    the handler runs.
 * 2. One `try`/`catch` around the handler. The catch logs only
 *    `errorCode` and the error's `name`, never its message or stack, and adds
 *    1 to `ServerErrors`. A fetch route then answers 500 `server_error`, a
 *    navigation route the HTML error page; an UpstreamError answers 502 the
 *    same way. A handler answer whose status is not a whole number from 100
 *    to 599 (https://www.rfc-editor.org/rfc/rfc9110#section-15) counts as
 *    thrown.
 * 3. Every response carries the security headers.
 * 4. One `request` line per request, with the route template, status and
 *    latency; a 5xx answer adds 1 to `ServerErrors`, unless the catch already
 *    counted it.
 *
 * Logging cannot make it fail (see `writeLine`), so it always answers.
 */
export function wrapHandler(handler: Handler, options: HandlerOptions): Handler {
  const log = options.logger ?? defaultLogger;
  const clock = options.clock ?? systemClock;
  return async (event) => {
    const started = clock.now();
    const route = findRoute(event.routeKey);
    let result: HttpResponse;
    let counted = false;
    if (!passesRequestChecks(event, route, options.siteOrigin)) {
      result = errorResponse(apiError('bad_request'));
    } else {
      try {
        result = await handler(event);
        if (!isLoggable('status', result.statusCode)) throw new TypeError('A handler answered with a status that is not an HTTP status.');
      } catch (thrown) {
        const upstream = thrown instanceof UpstreamError;
        writeLine(
          log,
          {
            level: 'error',
            errorCode: upstream ? 'upstream_error' : 'unhandled',
            errorName: upstream ? thrown.causeName : errorNameOf(thrown),
          },
          true,
        );
        counted = true;
        const code = upstream ? 'upstream_error' : 'server_error';
        result =
          route?.kind === 'navigation'
            ? errorPage(errorStatus[code], homeOf(route, options.siteOrigin))
            : errorResponse(apiError(code));
      }
    }
    result = { ...result, headers: withSecurityHeaders(result.headers) };
    const { requestId, http } = event.requestContext;
    const line = {
      level: result.statusCode >= 500 ? 'error' : 'info',
      event: 'request',
      requestId: isLoggable('requestId', requestId) ? requestId : undefined,
      route: route === undefined ? undefined : routeKey(route),
      status: result.statusCode,
      latencyMs: Math.max(0, clock.now() - started),
      viewerIp: isLoggable('viewerIp', http.sourceIp) ? http.sourceIp : undefined,
    } as const;
    writeLine(log, line, result.statusCode >= 500 && !counted);
    return result;
  };
}
