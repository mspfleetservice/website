/**
 * The routers the three functions export, built from the environment on
 * their first request (the entry files wrap exactly these). Each request
 * here is answered before any AWS call: a sign-out without a cookie, and a
 * route that needs a session asked without one. The SDK clients are made
 * but never send, and the shared credential files point nowhere.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { router as adminRouter } from '../../src/handlers/admin.ts';
import { router as authRouter } from '../../src/handlers/auth.ts';
import { router as customerRouter } from '../../src/handlers/customer.ts';
import type { HttpEvent } from '../../src/lib/http.ts';
import { routeKey, type Route } from '../../src/routes.ts';
import { bodyOf, errorCodeOf, route } from './harness.ts';

const environment = {
  TABLE_NAME: 'site-data',
  RECEIPTS_BUCKET: 'site-receipts-000000000000',
  PORTAL_ORIGIN: 'https://portal.example.com',
  ADMIN_ORIGIN: 'https://admin.example.com',
  API_ORIGIN: 'https://api.example.com',
  CUSTOMER_POOL_ID: 'us-east-1_SampleCust',
  CUSTOMER_CLIENT_ID: '1example23456789customer',
  CUSTOMER_LOGIN_DOMAIN: 'sample-customers.auth.us-east-1.amazoncognito.com',
  ADMIN_POOL_ID: 'us-east-1_SampleStaff',
  ADMIN_CLIENT_ID: '1example23456789staff',
  ADMIN_LOGIN_DOMAIN: 'sample-staff.auth.us-east-1.amazoncognito.com',
  AWS_REGION: 'us-east-1',
  // No profile, and credential files that do not exist, so no live sign-in could be used.
  AWS_PROFILE: '',
  AWS_CONFIG_FILE: '/nonexistent/aws-config',
  AWS_SHARED_CREDENTIALS_FILE: '/nonexistent/aws-credentials',
  AWS_EC2_METADATA_DISABLED: 'true',
};

beforeAll(() => {
  for (const [name, value] of Object.entries(environment)) vi.stubEnv(name, value);
});

afterAll(() => {
  vi.unstubAllEnvs();
});

/** The request for a route, from a page of the app at `origin` when one is given. */
function eventFor(target: Route, origin?: string): HttpEvent {
  return {
    routeKey: routeKey(target),
    rawPath: target.path,
    rawQueryString: '',
    headers: origin === undefined ? {} : { origin },
    requestContext: { requestId: 'req-live', http: { method: target.method, path: target.path, sourceIp: '203.0.113.24' } },
    isBase64Encoded: false,
  };
}

describe('the exported routers', () => {
  it('auth: a sign-out without a cookie answers the signed-out page of the configured app that asked, twice', async () => {
    for (let round = 0; round < 2; round += 1) {
      const portal = await authRouter(eventFor(route('POST /api/auth/logout'), 'https://portal.example.com'));
      expect(portal.statusCode).toBe(200);
      expect(bodyOf(portal)).toEqual({ location: 'https://portal.example.com/signed-out/' });
      const admin = await authRouter(eventFor(route('POST /api/auth/logout'), 'https://admin.example.com'));
      expect(bodyOf(admin)).toEqual({ location: 'https://admin.example.com/signed-out/' });
    }
  });

  it('auth: a sign-out whose Origin names no configured app is 400', async () => {
    for (const origin of [undefined, 'https://example.com']) {
      const response = await authRouter(eventFor(route('POST /api/auth/logout'), origin));
      expect(response.statusCode).toBe(400);
      expect(errorCodeOf(response)).toBe('bad_request');
    }
  });

  it('customer: the receipts without a session are 401, and the file link goes to the configured portal', async () => {
    expect((await customerRouter(eventFor(route('GET /api/receipts')))).statusCode).toBe(401);
    const file = await customerRouter(eventFor(route('GET /api/receipts/{receiptId}/file')));
    expect(file.headers.Location).toBe('https://portal.example.com/');
  });

  it('admin: the customer list without a session is 401, and a customer route is 404', async () => {
    const response = await adminRouter(eventFor(route('GET /api/admin/customers')));
    expect(response.statusCode).toBe(401);
    expect(errorCodeOf(response)).toBe('signed_out');
    expect((await adminRouter(eventFor(route('GET /api/receipts')))).statusCode).toBe(404);
    const file = await adminRouter(eventFor(route('GET /api/admin/customers/{customerId}/receipts/{receiptId}/file')));
    expect(file.headers.Location).toBe('https://admin.example.com/');
  });
});
