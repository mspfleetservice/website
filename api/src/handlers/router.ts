/**
 * The router each function runs (section 4.1 of the specification): it
 * dispatches on the event's `routeKey` through the route table,
 * `api/src/routes.ts`, and runs the steps every route shares, in this order:
 *
 * 1. A routeKey that is not one of this function's routes → 404 `not_found`,
 *    the answer a route of the other role gets too (D23). So is each
 *    catch-all routeKey of routes.ts, such as `GET /{proxy+}`, which no row
 *    has: a request no route matches gets it before the body, a cookie or
 *    the store is read.
 * 2. The authorization rule of `authorize.ts`: a route of role `none` reads
 *    nothing; every other route runs the session check of section 4.2 first,
 *    and a refused session is answered before anything else is read or
 *    written.
 * 3. The query string may carry only the route's own parameters; any other,
 *    or one given twice → 400 `bad_request`.
 * 4. The route's own handler.
 *
 * The CSRF header checks and the top-level catch are not here: `wrapHandler`
 * in `http.ts` runs them around this router, in the entry files.
 *
 * It also holds what the three handler modules share: the audit line every
 * sign-in and every administrator write logs (section 7, "Logging of personal
 * data"), and the dependencies the running functions are built from.
 */
import type { Config } from '../config.ts';
import { authorize, objectKeyAllowed, type AuthorizeDeps } from '../lib/authorize.ts';
import { systemClock, type Clock } from '../lib/clock.ts';
import { apiError, errorResponse, type Handler, type HttpEvent, type HttpResponse } from '../lib/http.ts';
import { receiptObjectKey } from '../lib/keys.ts';
import { isLoggable, logger, type AuditEvent, type LogFields, type LogLevel, type Logger } from '../lib/log.ts';
import type { ValidSession } from '../lib/session.ts';
import { dynamoDbStore } from '../lib/store-dynamodb.ts';
import type { ReceiptRecord, Store } from '../lib/store.ts';
import { parseQuery } from '../lib/validate.ts';
import { routeKey, routesOf, type Route, type RouteFunction, type RouteKey } from '../routes.ts';

/** What every function's handlers use. */
export interface RouterDeps {
  readonly config: Config;
  readonly store: Store;
  readonly clock: Clock;
  readonly logger: Logger;
}

/** One request, as a route's handler gets it after the shared steps. */
export interface RouteRequest<S extends ValidSession | undefined> {
  readonly event: HttpEvent;
  readonly route: Route;
  /** The session the route's role asked for; undefined for a route of role `none`. */
  readonly session: S;
  /** The query parameters, each at most once and only those the route lists. */
  readonly query: Readonly<Partial<Record<string, string>>>;
}

/** A route's own part: the query parameters it accepts, and what it does. */
export interface RouteHandler<S extends ValidSession | undefined = ValidSession | undefined> {
  readonly query: readonly string[];
  // A method, so a handler typed for one kind of session fits the table.
  handle(request: RouteRequest<S>): Promise<HttpResponse>;
}

/** A function's handlers, by routeKey. */
export type RouteTable = Readonly<Partial<Record<RouteKey, RouteHandler>>>;

/**
 * The router of one function. The table must hold exactly that function's
 * routes of the route table, so a route added there without a handler, or a
 * handler for another function's route, fails when the function starts.
 */
export function createRouter(fn: RouteFunction, table: RouteTable, deps: RouterDeps): Handler {
  const entries = new Map<string, { route: Route; handler: RouteHandler }>();
  for (const route of routesOf(fn)) {
    const handler = table[routeKey(route) as RouteKey];
    if (handler === undefined) throw new TypeError(`The ${fn} function has no handler for ${routeKey(route)}.`);
    entries.set(routeKey(route), { route, handler });
  }
  for (const key of Object.keys(table)) {
    if (!entries.has(key)) throw new TypeError(`${key} is not a route of the ${fn} function.`);
  }
  const authorizeDeps: AuthorizeDeps = { store: deps.store, clock: deps.clock, targets: deps.config };

  return async (event) => {
    const entry = entries.get(event.routeKey);
    if (entry === undefined) return errorResponse(apiError('not_found'));
    const { route, handler } = entry;
    const authorization = await authorize(route, event, authorizeDeps);
    if (!authorization.ok) return authorization.response;
    const query = parseQuery(event.rawQueryString, handler.query);
    if (!query.ok) return errorResponse(query.error);
    return handler.handle({ event, route, session: authorization.session, query: query.value });
  };
}

/**
 * True when a stored receipt's file may be presigned for `customerId`, the
 * session's customer or the admin route's path customer: the record's S3 key
 * lies under `receipts/{customerId}/` (section 4.4) and is exactly the key
 * built from the two IDs, `receipts/{customerId}/{receiptId}.pdf`. A file is
 * never presigned for a key that fails it.
 */
export function mayPresign(record: Pick<ReceiptRecord, 'receiptId' | 's3Key'>, customerId: string): boolean {
  return objectKeyAllowed(record.s3Key, customerId) && record.s3Key === receiptObjectKey(customerId, record.receiptId);
}

/** The fields an audit line may add to the request's own. */
export type AuditDetails = Pick<LogFields, 'role' | 'customerId' | 'receiptId' | 'actorSub' | 'cognitoSub' | 'errorCode'>;

/**
 * Writes one audit line: the event, the request ID, the route template and
 * the viewer's IP (section 7), and the details. A value the logger would
 * refuse, such as a request ID of an unknown shape, is left out rather than
 * losing the line, and a writer that fails never fails the request, whose
 * change is already made.
 */
export function audit(
  log: Logger,
  request: Pick<RouteRequest<ValidSession | undefined>, 'event' | 'route'>,
  event: AuditEvent | 'partial_create',
  level: LogLevel,
  details: AuditDetails,
): void {
  const { requestId, http } = request.event.requestContext;
  const values: Record<string, unknown> = { requestId, route: routeKey(request.route), viewerIp: http.sourceIp, ...details };
  const line: Record<string, unknown> = { level, event };
  for (const [field, value] of Object.entries(values)) {
    if (isLoggable(field as keyof LogFields, value)) line[field] = value;
  }
  try {
    log.write(line as unknown as LogFields);
  } catch {
    // The writer itself failed; the answer does not depend on the log line.
  }
}

/** The dependencies every running function shares: the DynamoDB table, the system clock and the standard output logger. */
export function liveDeps(config: Config): RouterDeps {
  return { config, store: dynamoDbStore(config), clock: systemClock, logger };
}

/**
 * A handler that builds its router on the first request and keeps it for the
 * function's later requests, so importing a handler module reads no
 * environment variable and makes no client.
 */
export function lazyRouter(build: () => Handler): Handler {
  let built: Handler | undefined;
  return (event) => {
    built ??= build();
    return built(event);
  };
}
