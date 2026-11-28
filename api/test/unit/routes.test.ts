/**
 * The route table holds exactly the routes of the API, each with its
 * function, role and kind, and its lookups find each route by the routeKey
 * API Gateway sends and nothing else. The six catch-all routes, one for each
 * of `GET`, `POST`, `PUT`, `PATCH`, `DELETE` and `HEAD` on `/{proxy+}`, are no
 * rows of it, and go to the auth function.
 */
import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  CATCH_ALL_FUNCTION,
  CATCH_ALL_METHODS,
  CATCH_ALL_PATH,
  CATCH_ALL_ROUTE_KEYS,
  findRoute,
  isCatchAllRouteKey,
  routeKey,
  routes,
  routesOf,
  type CatchAllRouteKey,
  type Route,
  type RouteFunction,
  type RouteKey,
} from '../../src/routes.ts';

/** Method, path, function, role and kind of every route, written out by hand. */
const expected: [string, string, string, string, string][] = [
  ['GET', '/api/auth/customer/login', 'auth', 'none', 'navigation'],
  ['GET', '/api/auth/admin/login', 'auth', 'none', 'navigation'],
  ['GET', '/api/auth/customer/callback', 'auth', 'none', 'navigation'],
  ['GET', '/api/auth/admin/callback', 'auth', 'none', 'navigation'],
  ['POST', '/api/auth/logout', 'auth', 'none', 'fetch'],
  ['GET', '/api/me', 'auth', 'any', 'fetch'],
  ['GET', '/api/receipts', 'customer', 'customer', 'fetch'],
  ['GET', '/api/receipts/{receiptId}/file', 'customer', 'customer', 'navigation'],
  ['GET', '/api/admin/customers', 'admin', 'admin', 'fetch'],
  ['POST', '/api/admin/customers', 'admin', 'admin', 'fetch'],
  ['GET', '/api/admin/customers/{customerId}', 'admin', 'admin', 'fetch'],
  ['POST', '/api/admin/customers/{customerId}/invitation', 'admin', 'admin', 'fetch'],
  ['POST', '/api/admin/customers/{customerId}/disable', 'admin', 'admin', 'fetch'],
  ['POST', '/api/admin/customers/{customerId}/enable', 'admin', 'admin', 'fetch'],
  ['POST', '/api/admin/customers/{customerId}/receipts', 'admin', 'admin', 'fetch'],
  ['DELETE', '/api/admin/customers/{customerId}/receipts/{receiptId}', 'admin', 'admin', 'fetch'],
  ['GET', '/api/admin/customers/{customerId}/receipts/{receiptId}/file', 'admin', 'admin', 'navigation'],
];

const row = (route: Route): string[] => [route.method, route.path, route.function, route.role, route.kind];

describe('the route table', () => {
  it('holds exactly the routes of the API, in order, with their function, role and kind', () => {
    expect(routes.map(row)).toEqual(expected);
  });

  it('has only the five fields on each row', () => {
    for (const route of routes) expect(Object.keys(route)).toEqual(['method', 'path', 'function', 'role', 'kind']);
  });

  it('has each routeKey once', () => {
    const keys = routes.map(routeKey);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('marks exactly the login, callback and file routes as navigation', () => {
    const navigation = routes.filter((route) => route.kind === 'navigation').map((route) => route.path);
    expect(navigation).toEqual([
      '/api/auth/customer/login',
      '/api/auth/admin/login',
      '/api/auth/customer/callback',
      '/api/auth/admin/callback',
      '/api/receipts/{receiptId}/file',
      '/api/admin/customers/{customerId}/receipts/{receiptId}/file',
    ]);
    for (const route of routes.filter((r) => r.kind === 'navigation')) expect(route.method).toBe('GET');
  });

  it('keeps every path under /api, with only the two ID parameters', () => {
    for (const route of routes) {
      expect(route.path).toMatch(/^\/api(\/[a-z]+|\/\{(customerId|receiptId)\})+$/);
    }
  });

  it('gives each function only the roles it serves', () => {
    const roles = (fn: RouteFunction): string[] => [...new Set(routesOf(fn).map((route) => route.role))];
    expect(roles('auth')).toEqual(['none', 'any']);
    expect(roles('customer')).toEqual(['customer']);
    expect(roles('admin')).toEqual(['admin']);
  });

  it('puts every route with role none or any in the auth function', () => {
    for (const route of routes.filter((r) => r.role === 'none' || r.role === 'any')) expect(route.function).toBe('auth');
  });

  it('cannot be changed at run time', () => {
    expect(Object.isFrozen(routes)).toBe(true);
    for (const route of routes) expect(Object.isFrozen(route)).toBe(true);
    expect(() => {
      (routes as Route[]).push(routes[0]);
    }).toThrow(TypeError);
    expect(() => {
      (routes[0] as { role: string }).role = 'admin';
    }).toThrow(TypeError);
    expect(routes[0].role).toBe('none');
  });
});

describe('routeKey', () => {
  it('types RouteKey as exactly the keys of the table (checked by tsc -p api)', () => {
    expectTypeOf<'GET /api/me'>().toExtend<RouteKey>();
    expectTypeOf<'GET /api/receipts/{receiptId}/file'>().toExtend<RouteKey>();
    expectTypeOf<'POST /api/me'>().not.toExtend<RouteKey>();
    expectTypeOf<'GET /api/admin/customers/{receiptId}'>().not.toExtend<RouteKey>();
    expectTypeOf<string>().not.toExtend<RouteKey>();
  });

  it('writes the method, one space and the path, as API Gateway does', () => {
    expect(routeKey({ method: 'DELETE', path: '/api/admin/customers/{customerId}/receipts/{receiptId}' })).toBe(
      'DELETE /api/admin/customers/{customerId}/receipts/{receiptId}',
    );
    expect(routes.map(routeKey)).toEqual(expected.map(([method, path]) => `${method} ${path}`));
  });
});

describe('findRoute', () => {
  it('finds every route by its routeKey', () => {
    for (const route of routes) expect(findRoute(routeKey(route))).toBe(route);
  });

  it.each([
    ['the default route', '$default'],
    ['an unknown path', 'GET /api/nothing'],
    ['the wrong method', 'DELETE /api/me'],
    ['a lowercase method', 'get /api/me'],
    ['a filled-in path parameter', 'GET /api/receipts/0b7f4a3e-2c1d-4e5f-8a9b-1c2d3e4f5a6b/file'],
    ['a trailing slash', 'GET /api/me/'],
    ['a path with no method', '/api/me'],
    ['an empty key', ''],
    ['an inherited property name', 'constructor'],
    ['the prototype key', '__proto__'],
  ])('finds nothing for %s', (_what, key) => {
    expect(findRoute(key)).toBeUndefined();
  });
});

describe('routesOf', () => {
  it('lists the routes of each function in table order, and together they are every route', () => {
    const auth = routesOf('auth');
    const customer = routesOf('customer');
    const admin = routesOf('admin');
    expect(auth.map(row)).toEqual(expected.filter(([, , fn]) => fn === 'auth'));
    expect(customer.map(row)).toEqual(expected.filter(([, , fn]) => fn === 'customer'));
    expect(admin.map(row)).toEqual(expected.filter(([, , fn]) => fn === 'admin'));
    expect([auth.length, customer.length, admin.length]).toEqual([6, 2, 9]);
    expect([...auth, ...customer, ...admin]).toEqual([...routes]);
  });

  it('returns a new list each time, so a caller cannot change the table', () => {
    const first = routesOf('admin');
    first.pop();
    expect(routesOf('admin')).toHaveLength(9);
  });
});

describe('the catch-all routes', () => {
  it('are one route for each of GET, POST, PUT, PATCH, DELETE and HEAD, on the greedy path /{proxy+}', () => {
    expect(CATCH_ALL_METHODS).toEqual(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD']);
    expect(CATCH_ALL_PATH).toBe('/{proxy+}');
    expect(CATCH_ALL_ROUTE_KEYS).toEqual(['GET /{proxy+}', 'POST /{proxy+}', 'PUT /{proxy+}', 'PATCH /{proxy+}', 'DELETE /{proxy+}', 'HEAD /{proxy+}']);
    expect(CATCH_ALL_METHODS).not.toContain('OPTIONS');
    expect(CATCH_ALL_METHODS).not.toContain('ANY');
  });

  it('cannot be changed by a caller', () => {
    expect(Object.isFrozen(CATCH_ALL_METHODS)).toBe(true);
    expect(Object.isFrozen(CATCH_ALL_ROUTE_KEYS)).toBe(true);
  });

  it('types CatchAllRouteKey as exactly the six keys (checked by tsc -p api)', () => {
    expectTypeOf<'GET /{proxy+}'>().toExtend<CatchAllRouteKey>();
    expectTypeOf<'HEAD /{proxy+}'>().toExtend<CatchAllRouteKey>();
    expectTypeOf<'OPTIONS /{proxy+}'>().not.toExtend<CatchAllRouteKey>();
    expectTypeOf<'ANY /{proxy+}'>().not.toExtend<CatchAllRouteKey>();
    expectTypeOf<'$default'>().not.toExtend<CatchAllRouteKey>();
  });

  it('have routeKeys that no row has', () => {
    for (const key of CATCH_ALL_ROUTE_KEYS) {
      expect(findRoute(key)).toBeUndefined();
      expect(routes.map(routeKey)).not.toContain(key);
    }
  });

  it('are found by exactly their six routeKeys', () => {
    for (const key of CATCH_ALL_ROUTE_KEYS) expect(isCatchAllRouteKey(key)).toBe(true);
    for (const key of [
      '$default',
      'OPTIONS /{proxy+}',
      'ANY /{proxy+}',
      'get /{proxy+}',
      'GET /{proxy+} ',
      'GET /{proxy}',
      'GET /api/{proxy+}',
      'GET /api/me',
      '/{proxy+}',
      '',
      'length',
      'constructor',
    ]) {
      expect(isCatchAllRouteKey(key), key).toBe(false);
    }
  });

  it('go to the auth function, the one that already takes signed-out requests', () => {
    expect(CATCH_ALL_FUNCTION).toBe('auth');
    expect(routesOf(CATCH_ALL_FUNCTION).some((route) => route.role === 'none')).toBe(true);
    expect(routes.filter((route) => route.role === 'none').every((route) => route.function === CATCH_ALL_FUNCTION)).toBe(true);
  });
});
