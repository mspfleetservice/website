/**
 * The route table: every route of the API, with the function that serves it,
 * the role it needs and its kind. The router dispatches on the event's
 * routeKey through findRoute, the template test checks the HttpApi events of
 * the rendered template against this table, and the authorization tests loop
 * over it, so a new route is added here and nowhere else by hand.
 *
 * Role `none` needs no session, `any` needs a session of either role, and
 * `customer` and `admin` need a session of that role. A fetch route must pass
 * the CSRF header checks; a navigation route is a top-level navigation, which
 * carries no custom header, and skips them.
 */
import type { SessionRole } from './contract.ts';

export type RouteMethod = 'GET' | 'POST' | 'DELETE';

/** The three functions, named as their entry files and bundle folders are. */
export type RouteFunction = 'auth' | 'customer' | 'admin';

export type RouteRole = 'none' | 'any' | SessionRole;

export type RouteKind = 'fetch' | 'navigation';

export interface Route {
  readonly method: RouteMethod;
  /** The API Gateway route path, with `{name}` for each path parameter. */
  readonly path: string;
  readonly function: RouteFunction;
  readonly role: RouteRole;
  readonly kind: RouteKind;
}

const table = [
  { method: 'GET', path: '/api/auth/customer/login', function: 'auth', role: 'none', kind: 'navigation' },
  { method: 'GET', path: '/api/auth/admin/login', function: 'auth', role: 'none', kind: 'navigation' },
  { method: 'GET', path: '/api/auth/customer/callback', function: 'auth', role: 'none', kind: 'navigation' },
  { method: 'GET', path: '/api/auth/admin/callback', function: 'auth', role: 'none', kind: 'navigation' },
  { method: 'POST', path: '/api/auth/logout', function: 'auth', role: 'none', kind: 'fetch' },
  { method: 'GET', path: '/api/me', function: 'auth', role: 'any', kind: 'fetch' },
  { method: 'GET', path: '/api/receipts', function: 'customer', role: 'customer', kind: 'fetch' },
  {
    method: 'GET',
    path: '/api/receipts/{receiptId}/file',
    function: 'customer',
    role: 'customer',
    kind: 'navigation',
  },
  { method: 'GET', path: '/api/admin/customers', function: 'admin', role: 'admin', kind: 'fetch' },
  { method: 'POST', path: '/api/admin/customers', function: 'admin', role: 'admin', kind: 'fetch' },
  { method: 'GET', path: '/api/admin/customers/{customerId}', function: 'admin', role: 'admin', kind: 'fetch' },
  {
    method: 'POST',
    path: '/api/admin/customers/{customerId}/invitation',
    function: 'admin',
    role: 'admin',
    kind: 'fetch',
  },
  {
    method: 'POST',
    path: '/api/admin/customers/{customerId}/disable',
    function: 'admin',
    role: 'admin',
    kind: 'fetch',
  },
  {
    method: 'POST',
    path: '/api/admin/customers/{customerId}/enable',
    function: 'admin',
    role: 'admin',
    kind: 'fetch',
  },
  {
    method: 'POST',
    path: '/api/admin/customers/{customerId}/receipts',
    function: 'admin',
    role: 'admin',
    kind: 'fetch',
  },
  {
    method: 'DELETE',
    path: '/api/admin/customers/{customerId}/receipts/{receiptId}',
    function: 'admin',
    role: 'admin',
    kind: 'fetch',
  },
  {
    method: 'GET',
    path: '/api/admin/customers/{customerId}/receipts/{receiptId}/file',
    function: 'admin',
    role: 'admin',
    kind: 'navigation',
  },
] as const satisfies readonly Route[];

for (const route of table) Object.freeze(route);

/** Every route, in a fixed order: the auth routes, then the customer routes, then the admin routes. */
export const routes: readonly Route[] = Object.freeze(table);

type KeyOf<R> = R extends { readonly method: infer M extends string; readonly path: infer P extends string }
  ? `${M} ${P}`
  : never;

/** The routeKey of each route, as API Gateway writes it into the event: `<METHOD> <path>`. */
export type RouteKey = KeyOf<(typeof table)[number]>;

/** The routeKey of a route. */
export function routeKey(route: Pick<Route, 'method' | 'path'>): string {
  return `${route.method} ${route.path}`;
}

const byKey: ReadonlyMap<string, Route> = new Map(routes.map((route) => [routeKey(route), route]));

/** The route for an event's routeKey, or undefined for any key the table does not hold. */
export function findRoute(key: string): Route | undefined {
  return byKey.get(key);
}

/** The routes one function serves, in table order. */
export function routesOf(fn: RouteFunction): Route[] {
  return routes.filter((route) => route.function === fn);
}
