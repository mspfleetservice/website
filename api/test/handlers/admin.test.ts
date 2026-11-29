/**
 * The admin function's routes (section 4.4 of the specification, "Admin
 * routes"), each with its successes and its failures, through the real
 * router inside `wrapHandler`, as administrator D. The write order and the
 * clean-up of section 3.3 are checked with failures of the fakes.
 */
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { adminCustomer, adminReceipt } from '../../src/handlers/admin.ts';
import { utcDate } from '../../src/lib/clock.ts';
import type { CustomerLogins } from '../../src/lib/users.ts';
import { s3Error } from '../fixtures/fake-provider.ts';
import {
  bodyOf,
  createWorld,
  errorCodeOf,
  locationOf,
  NEW_CUSTOMER,
  NEW_RECEIPT_TITLE,
  PDF,
  randomBase64,
  route,
  storeWith,
  type RequestOptions,
  type World,
} from './harness.ts';

/** The pages of each app in msp-dev, the world's environment. */
const portal = 'https://portal.dev.mspfleetservice.com';
const adminApp = 'https://admin.dev.mspfleetservice.com';

/** The audit lines a world logged, parsed. */
const audits = (w: World): Record<string, unknown>[] =>
  w.lines.map((line) => JSON.parse(line) as Record<string, unknown>).filter((line) => line.event !== undefined && line.event !== 'request');

/** The body of a conflict. */
const conflictOf = (response: { body?: string }) => (bodyOf(response as never) as { error: { code: string; reason: string; message: string } }).error;

/** A request of D to a route of the customer in the path. */
function asD(w: World, key: string, customerId: string, extra: RequestOptions = {}): RequestOptions {
  return { ...w.validRequest(route(key), w.sessions.S_D), pathParameters: { customerId }, ...extra };
}

/** A Cognito failure that is not one of the documented refusals. */
const cognitoDown = { error: 'InternalErrorException', message: 'Internal error.', statusCode: 500 } as const;

describe('adminCustomer and adminReceipt', () => {
  it('shows a disabled profile as off, an absent phone as null, and a receipt with its upload time', async () => {
    const w = await createWorld();
    expect(adminCustomer({ ...w.C.profile, status: 'disabled' }, 'off')).toEqual({
      id: w.C.profile.customerId,
      companyName: w.C.profile.companyName,
      contactName: w.C.profile.contactName,
      email: w.C.profile.email,
      phone: null,
      status: 'off',
      login: 'off',
    });
    expect(adminCustomer(w.B.profile, 'active')).toMatchObject({ phone: w.B.profile.phone, status: 'active', login: 'active' });
    expect(adminReceipt(w.A.receipt)).toEqual({
      id: w.A.receipt.receiptId,
      title: w.A.receipt.title,
      date: w.A.receipt.receiptDate,
      sizeBytes: w.A.receipt.sizeBytes,
      uploadedAt: w.A.receipt.uploadedAt,
    });
  });
});

describe('GET /api/admin/customers', () => {
  it('lists every customer with its login state from Cognito', async () => {
    const w = await createWorld();
    w.pool.users.get(w.B.profile.email)!.status = 'RESET_REQUIRED';
    const response = await w.call('GET /api/admin/customers', { session: w.sessions.S_D });
    expect(response.statusCode).toBe(200);
    const customers = (bodyOf(response) as { customers: { id: string; status: string; login: string }[] }).customers;
    expect(customers.map((each) => [each.id, each.status, each.login])).toEqual([
      [w.A.profile.customerId, 'active', 'active'],
      [w.B.profile.customerId, 'active', 'reset_required'],
      [w.C.profile.customerId, 'off', 'off'],
    ]);
    expect(w.pool.calls.map((call) => call.operation)).toEqual(['ListUsers']);
  });

  it('shows unknown for a customer whose user is missing from the pool', async () => {
    const w = await createWorld();
    w.pool.users.delete(w.A.profile.email);
    const customers = (bodyOf(await w.call('GET /api/admin/customers', { session: w.sessions.S_D })) as { customers: { login: string }[] }).customers;
    expect(customers.map((each) => each.login)).toEqual(['unknown', 'active', 'off']);
  });

  it('answers the list with every login unknown when Cognito fails', async () => {
    const w = await createWorld();
    w.pool.failNext('ListUsers', cognitoDown);
    const response = await w.call('GET /api/admin/customers', { session: w.sessions.S_D });
    expect(response.statusCode).toBe(200);
    expect((bodyOf(response) as { customers: { login: string }[] }).customers.map((each) => each.login)).toEqual(['unknown', 'unknown', 'unknown']);
  });

  it('a failure that is not Cognito’s is not hidden: 500', async () => {
    const w = await createWorld();
    const logins: CustomerLogins = { ...w.logins, statuses: () => Promise.reject(new RangeError('A programming error.')) };
    const response = await w.adminWith({ logins })(w.event('GET /api/admin/customers', { session: w.sessions.S_D }));
    expect(response.statusCode).toBe(500);
    expect(errorCodeOf(response)).toBe('server_error');
  });
});

describe('POST /api/admin/customers', () => {
  const create = (w: World, body: string, contentType = 'application/json') =>
    w.call('POST /api/admin/customers', { session: w.sessions.S_D, headers: w.pageHeaders('admin', contentType), body });

  it('creates the Cognito user, then the profile and login link; 201 with the new customer, invited', async () => {
    const w = await createWorld();
    const customerId = randomUUID();
    const handler = w.adminWith({ newId: () => customerId });
    const response = await handler(
      w.event('POST /api/admin/customers', {
        session: w.sessions.S_D,
        headers: w.pageHeaders('admin', 'application/json'),
        body: JSON.stringify({ ...NEW_CUSTOMER, email: `  ${NEW_CUSTOMER.email.toUpperCase()} ` }),
      }),
    );
    expect(response.statusCode).toBe(201);
    expect(bodyOf(response)).toEqual({
      customer: { id: customerId, ...NEW_CUSTOMER, status: 'active', login: 'invited' },
    });
    const [createUser] = w.pool.calls;
    expect(createUser).toEqual({
      operation: 'AdminCreateUser',
      input: {
        UserPoolId: w.config.customer.poolId,
        Username: NEW_CUSTOMER.email,
        UserAttributes: [
          { Name: 'email', Value: NEW_CUSTOMER.email },
          { Name: 'email_verified', Value: 'true' },
        ],
        DesiredDeliveryMediums: ['EMAIL'],
      },
    });
    const sub = w.pool.users.get(NEW_CUSTOMER.email)!.sub;
    expect(await w.store.getLoginLink(sub)).toEqual(expect.objectContaining({ customerId }));
    expect(await w.store.getCustomer(customerId)).toEqual(expect.objectContaining({ cognitoSub: sub, status: 'active', sessionsValidAfter: 0 }));
    expect(audits(w)).toEqual([expect.objectContaining({ event: 'customer_create', actorSub: w.adminD.sub, customerId })]);
  });

  it('a phone left empty is stored as absent and shown as null', async () => {
    const w = await createWorld();
    const response = await create(w, JSON.stringify({ ...NEW_CUSTOMER, phone: '  ' }));
    expect(response.statusCode).toBe(201);
    expect((bodyOf(response) as { customer: { phone: unknown } }).customer.phone).toBeNull();
  });

  it.each([
    ['a body that is not JSON', '{"companyName":', 'application/json'],
    ['a body with an unknown field', JSON.stringify({ ...NEW_CUSTOMER, status: 'active' }), 'application/json'],
    ['a body that is not application/json', JSON.stringify(NEW_CUSTOMER), 'text/plain'],
  ])('%s is 400 bad_request, and nothing is created', async (_name, body, contentType) => {
    const w = await createWorld();
    const response = await create(w, body, contentType);
    expect(response.statusCode).toBe(400);
    expect(errorCodeOf(response)).toBe('bad_request');
    expect(w.pool.calls).toEqual([]);
    expect(w.store.writeCalls()).toEqual([]);
  });

  it('a field that fails validation is 400 invalid_request naming it', async () => {
    const w = await createWorld();
    const response = await create(w, JSON.stringify({ ...NEW_CUSTOMER, email: 'not-an-email' }));
    expect(response.statusCode).toBe(400);
    expect(bodyOf(response)).toEqual({
      error: { code: 'invalid_request', message: expect.any(String), fields: { email: 'Enter a valid email address, like name@example.com.' } },
    });
    expect(w.pool.calls).toEqual([]);
  });

  it('an email Cognito already has is 409 email_in_use, and nothing is stored', async () => {
    const w = await createWorld();
    const response = await create(w, JSON.stringify({ ...NEW_CUSTOMER, email: w.A.profile.email }));
    expect(response.statusCode).toBe(409);
    expect(conflictOf(response)).toEqual({ code: 'conflict', reason: 'email_in_use', message: 'A login with this email already exists.' });
    expect(w.store.writeCalls()).toEqual([]);
    expect(audits(w)).toEqual([]);
  });

  it('a Cognito failure is 502 upstream_error', async () => {
    const w = await createWorld();
    w.pool.failNext('AdminCreateUser', cognitoDown);
    const response = await create(w, JSON.stringify(NEW_CUSTOMER));
    expect(response.statusCode).toBe(502);
    expect(errorCodeOf(response)).toBe('upstream_error');
    expect(w.store.writeCalls()).toEqual([]);
  });

  it('when the transaction fails, the Cognito user is deleted again and the error is answered as 500', async () => {
    const w = await createWorld();
    w.store.failNext('createCustomer', new Error(`Transaction failed for ${NEW_CUSTOMER.email}`));
    const response = await create(w, JSON.stringify(NEW_CUSTOMER));
    expect(response.statusCode).toBe(500);
    expect(errorCodeOf(response)).toBe('server_error');
    expect(w.pool.calls.map((call) => call.operation)).toEqual(['AdminCreateUser', 'AdminDeleteUser']);
    expect(w.pool.users.has(NEW_CUSTOMER.email)).toBe(false);
    expect(audits(w).map((line) => line.event)).not.toContain('customer_create');
    expect(w.lines.join('\n')).not.toContain(NEW_CUSTOMER.email);
  });

  it('when the clean-up fails too, the answer is 500 partial_create and the log names only the user’s sub', async () => {
    const w = await createWorld();
    const customerId = randomUUID();
    w.store.failNext('createCustomer', new Error('Transaction failed.'));
    w.pool.failNext('AdminDeleteUser', cognitoDown);
    const response = await w.adminWith({ newId: () => customerId })(
      w.event('POST /api/admin/customers', { session: w.sessions.S_D, headers: w.pageHeaders('admin', 'application/json'), body: JSON.stringify(NEW_CUSTOMER) }),
    );
    expect(response.statusCode).toBe(500);
    expect(errorCodeOf(response)).toBe('partial_create');
    const sub = w.pool.users.get(NEW_CUSTOMER.email)!.sub;
    expect(audits(w)).toEqual([
      expect.objectContaining({
        level: 'error',
        event: 'partial_create',
        actorSub: w.adminD.sub,
        customerId,
        cognitoSub: sub,
        errorCode: 'partial_create',
      }),
    ]);
    expect(w.lines.join('\n')).not.toContain(NEW_CUSTOMER.email);
  });
});

describe('GET /api/admin/customers/{customerId}', () => {
  it('answers the customer, its login state and its receipts with uploadedAt', async () => {
    const w = await createWorld();
    const response = await w.call('GET /api/admin/customers/{customerId}', asD(w, 'GET /api/admin/customers/{customerId}', w.B.profile.customerId));
    expect(response.statusCode).toBe(200);
    expect(bodyOf(response)).toEqual({ customer: adminCustomer(w.B.profile, 'active'), receipts: [adminReceipt(w.B.receipt)] });
    expect(w.pool.calls).toEqual([{ operation: 'ListUsers', input: expect.objectContaining({ Filter: `sub = "${w.B.profile.cognitoSub}"` }) }]);
  });

  it('a Cognito failure reading the login state is 502 upstream_error, with nothing of the customer', async () => {
    const w = await createWorld();
    w.pool.failNext('ListUsers', cognitoDown);
    const response = await w.call('GET /api/admin/customers/{customerId}', asD(w, 'GET /api/admin/customers/{customerId}', w.A.profile.customerId));
    expect(response.statusCode).toBe(502);
    expect(errorCodeOf(response)).toBe('upstream_error');
    expect(response.body).not.toContain(w.A.profile.companyName);
  });

  it.each([
    ['an ID that is not a UUID v4', 'customer-1'],
    ['an ID with no profile', randomUUID()],
  ])('%s is 404 not_found', async (_name, customerId) => {
    const w = await createWorld();
    const response = await w.call('GET /api/admin/customers/{customerId}', asD(w, 'GET /api/admin/customers/{customerId}', customerId));
    expect(response.statusCode).toBe(404);
    expect(errorCodeOf(response)).toBe('not_found');
    expect(w.pool.calls).toEqual([]);
  });
});

describe('the routes whose body is {}', () => {
  const keys = [
    'POST /api/admin/customers/{customerId}/invitation',
    'POST /api/admin/customers/{customerId}/disable',
    'POST /api/admin/customers/{customerId}/enable',
  ];

  it.each(keys)('%s: a customer ID that is not a UUID v4 is 404, before the body is read', async (key) => {
    const w = await createWorld();
    const response = await w.call(key, asD(w, key, 'not-a-uuid', { body: 'not json' }));
    expect(response.statusCode).toBe(404);
    expect(w.store.writeCalls()).toEqual([]);
  });

  it.each(keys)('%s: a body other than {} is 400 bad_request', async (key) => {
    const w = await createWorld();
    for (const body of ['{"customerId":"x"}', '[]', '']) {
      const response = await w.call(key, asD(w, key, w.A.profile.customerId, { body }));
      expect(response.statusCode, body).toBe(400);
      expect(errorCodeOf(response)).toBe('bad_request');
    }
    expect(w.store.writeCalls()).toEqual([]);
    expect(w.pool.calls).toEqual([]);
  });

  it.each(keys)('%s: a customer with no profile is 404', async (key) => {
    const w = await createWorld();
    const response = await w.call(key, asD(w, key, randomUUID()));
    expect(response.statusCode).toBe(404);
    expect(errorCodeOf(response)).toBe('not_found');
    expect(w.pool.calls).toEqual([]);
  });
});

describe('POST /api/admin/customers/{customerId}/invitation', () => {
  const key = 'POST /api/admin/customers/{customerId}/invitation';

  /** A new customer of the world whose pool user is still invited. */
  async function invited(w: World): Promise<string> {
    const response = await w.call('POST /api/admin/customers', {
      session: w.sessions.S_D,
      headers: w.pageHeaders('admin', 'application/json'),
      body: JSON.stringify(NEW_CUSTOMER),
    });
    w.pool.calls.length = 0;
    w.lines.length = 0;
    return (bodyOf(response) as { customer: { id: string } }).customer.id;
  }

  it('sends the invitation again for an invited login: RESEND by email, invite_resend, 204', async () => {
    const w = await createWorld();
    const customerId = await invited(w);
    const response = await w.call(key, asD(w, key, customerId));
    expect(response.statusCode).toBe(204);
    expect(response.body).toBeUndefined();
    expect(w.pool.calls.map((call) => call.operation)).toEqual(['ListUsers', 'AdminCreateUser']);
    expect(w.pool.calls[1]?.input).toEqual({
      UserPoolId: w.config.customer.poolId,
      Username: NEW_CUSTOMER.email,
      MessageAction: 'RESEND',
      DesiredDeliveryMediums: ['EMAIL'],
    });
    expect(audits(w)).toEqual([expect.objectContaining({ event: 'invite_resend', actorSub: w.adminD.sub, customerId })]);
  });

  it('a customer turned off is 409 login_off, with no Cognito call', async () => {
    const w = await createWorld();
    const response = await w.call(key, asD(w, key, w.C.profile.customerId));
    expect(response.statusCode).toBe(409);
    expect(conflictOf(response)).toEqual({ code: 'conflict', reason: 'login_off', message: "This customer's login is turned off. Turn it back on first." });
    expect(w.pool.calls).toEqual([]);
  });

  it('an active customer whose pool user is disabled is 409 login_off', async () => {
    const w = await createWorld();
    const customerId = await invited(w);
    w.pool.users.get(NEW_CUSTOMER.email)!.enabled = false;
    const response = await w.call(key, asD(w, key, customerId));
    expect(conflictOf(response).reason).toBe('login_off');
    expect(w.pool.calls.map((call) => call.operation)).toEqual(['ListUsers']);
  });

  it.each([
    ['a confirmed login', 'CONFIRMED'],
    ['a login that must reset its password', 'RESET_REQUIRED'],
  ])('%s is 409 already_signed_in, with no RESEND', async (_name, status) => {
    const w = await createWorld();
    w.pool.users.get(w.A.profile.email)!.status = status;
    const response = await w.call(key, asD(w, key, w.A.profile.customerId));
    expect(response.statusCode).toBe(409);
    expect(conflictOf(response)).toEqual({
      code: 'conflict',
      reason: 'already_signed_in',
      message: 'This customer has already set a password. They can use Forgot password on the sign-in page.',
    });
    expect(w.pool.calls.map((call) => call.operation)).toEqual(['ListUsers']);
  });

  it('a RESEND that Cognito refuses for the user’s state is 409 already_signed_in', async () => {
    const w = await createWorld();
    const customerId = await invited(w);
    w.pool.failNext('AdminCreateUser', { error: 'UnsupportedUserStateException', message: 'The user is not in a state that allows this.' });
    const response = await w.call(key, asD(w, key, customerId));
    expect(conflictOf(response).reason).toBe('already_signed_in');
    expect(audits(w)).toEqual([]);
  });

  it('a RESEND that fails otherwise is 502', async () => {
    const w = await createWorld();
    const customerId = await invited(w);
    w.pool.failNext('AdminCreateUser', cognitoDown);
    const response = await w.call(key, asD(w, key, customerId));
    expect(response.statusCode).toBe(502);
    expect(audits(w)).toEqual([]);
  });

  it('a Cognito failure reading the login state is 502', async () => {
    const w = await createWorld();
    w.pool.failNext('ListUsers', cognitoDown);
    const response = await w.call(key, asD(w, key, w.A.profile.customerId));
    expect(response.statusCode).toBe(502);
    expect(errorCodeOf(response)).toBe('upstream_error');
  });
});

describe('POST /api/admin/customers/{customerId}/disable and /enable', () => {
  const off = 'POST /api/admin/customers/{customerId}/disable';
  const on = 'POST /api/admin/customers/{customerId}/enable';

  it('disable: the profile first, sessionsValidAfter now, then Cognito; login_off; 204; twice does no harm', async () => {
    const w = await createWorld();
    const now = w.clock.now();
    const response = await w.call(off, asD(w, off, w.A.profile.customerId));
    expect(response.statusCode).toBe(204);
    expect(await w.store.getCustomer(w.A.profile.customerId)).toEqual(expect.objectContaining({ status: 'disabled', sessionsValidAfter: now }));
    expect(w.pool.users.get(w.A.profile.email)?.enabled).toBe(false);
    expect(w.pool.calls.map((call) => call.operation)).toEqual(['AdminDisableUser']);
    expect(audits(w)).toEqual([expect.objectContaining({ event: 'login_off', actorSub: w.adminD.sub, customerId: w.A.profile.customerId })]);
    expect((await w.call(off, asD(w, off, w.A.profile.customerId))).statusCode).toBe(204);
  });

  it('disable: when Cognito fails the profile is already off, so the API blocks the customer; 502', async () => {
    const w = await createWorld();
    w.pool.failNext('AdminDisableUser', cognitoDown);
    const response = await w.call(off, asD(w, off, w.A.profile.customerId));
    expect(response.statusCode).toBe(502);
    expect((await w.store.getCustomer(w.A.profile.customerId))?.status).toBe('disabled');
    expect((await w.call('GET /api/receipts', { session: w.sessions.S_A })).statusCode).toBe(401);
  });

  it('enable: Cognito first, then the profile; sessionsValidAfter stays; login_on; 204', async () => {
    const w = await createWorld();
    const before = await w.store.getCustomer(w.C.profile.customerId);
    w.clock.advance(5_000);
    const response = await w.call(on, asD(w, on, w.C.profile.customerId));
    expect(response.statusCode).toBe(204);
    const after = await w.store.getCustomer(w.C.profile.customerId);
    expect(after?.status).toBe('active');
    expect(after?.sessionsValidAfter).toBe(before?.sessionsValidAfter);
    expect(w.pool.users.get(w.C.profile.email)?.enabled).toBe(true);
    expect(audits(w)).toEqual([expect.objectContaining({ event: 'login_on', actorSub: w.adminD.sub, customerId: w.C.profile.customerId })]);
    // The session from before the "off" still has to sign in (AC14).
    expect((await w.call('GET /api/receipts', { session: w.sessions.S_C })).statusCode).toBe(401);
  });

  it('enable: when Cognito fails the profile stays off; 502', async () => {
    const w = await createWorld();
    w.pool.failNext('AdminEnableUser', cognitoDown);
    const response = await w.call(on, asD(w, on, w.C.profile.customerId));
    expect(response.statusCode).toBe(502);
    expect((await w.store.getCustomer(w.C.profile.customerId))?.status).toBe('disabled');
    expect(audits(w)).toEqual([]);
  });
});

describe('POST /api/admin/customers/{customerId}/receipts', () => {
  const key = 'POST /api/admin/customers/{customerId}/receipts';
  const upload = (w: World, customerId: string, extra: RequestOptions = {}) => w.call(key, asD(w, key, customerId, extra));

  it('stores the file, then the record; receipt_add; 201 with the receipt', async () => {
    const w = await createWorld();
    const receiptId = randomUUID();
    const response = await w.adminWith({ newId: () => receiptId })(w.event(key, asD(w, key, w.B.profile.customerId)));
    expect(response.statusCode).toBe(201);
    const today = utcDate(w.clock.now());
    expect(bodyOf(response)).toEqual({
      receipt: { id: receiptId, title: NEW_RECEIPT_TITLE, date: today, sizeBytes: PDF.byteLength, uploadedAt: new Date(w.clock.now()).toISOString() },
    });
    const s3Key = `receipts/${w.B.profile.customerId}/${receiptId}.pdf`;
    expect(w.bucket.objects.get(s3Key)?.equals(PDF)).toBe(true);
    expect(w.bucket.requests[0]?.headers['content-type']).toBe('application/pdf');
    expect(await w.store.getReceipt(w.B.profile.customerId, receiptId)).toEqual(
      expect.objectContaining({ s3Key, uploadedBy: w.adminD.sub, title: NEW_RECEIPT_TITLE, receiptDate: today }),
    );
    expect(audits(w)).toEqual([expect.objectContaining({ event: 'receipt_add', actorSub: w.adminD.sub, customerId: w.B.profile.customerId, receiptId })]);
  });

  it('a customer ID that is not a UUID v4 is 404', async () => {
    const w = await createWorld();
    const response = await upload(w, 'B');
    expect(response.statusCode).toBe(404);
    expect(w.bucket.requests).toEqual([]);
  });

  it('a customer with no profile is 404, and nothing is stored', async () => {
    const w = await createWorld();
    const response = await upload(w, randomUUID());
    expect(response.statusCode).toBe(404);
    expect(errorCodeOf(response)).toBe('not_found');
    expect(w.bucket.requests).toEqual([]);
  });

  it('a customer with no profile is 404 before the body is decoded, even when the body is not a PDF', async () => {
    const w = await createWorld();
    const response = await upload(w, randomUUID(), { body: randomBase64(2048) });
    expect(response.statusCode).toBe(404);
    expect(errorCodeOf(response)).toBe('not_found');
    expect(w.filesCalls).toEqual([]);
    expect(w.bucket.requests).toEqual([]);
    expect(w.store.writeCalls()).toEqual([]);
  });

  it.each([
    ['no title', (w: World) => new URLSearchParams({ date: utcDate(w.clock.now()) }).toString(), 'title'],
    ['a title on two lines', (w: World) => new URLSearchParams({ date: utcDate(w.clock.now()), title: 'Line one\nLine two' }).toString(), 'title'],
    ['a date that is not a calendar date', () => new URLSearchParams({ date: '2030-02-30', title: 'Sample' }).toString(), 'date'],
  ])('%s is 400 invalid_request, before the customer is read', async (_name, queryOf, field) => {
    const w = await createWorld();
    const response = await upload(w, w.B.profile.customerId, { query: queryOf(w) });
    expect(response.statusCode).toBe(400);
    expect(errorCodeOf(response)).toBe('invalid_request');
    expect(Object.keys((bodyOf(response) as { error: { fields: object } }).error.fields)).toEqual([field]);
    expect(w.store.calls.map((call) => call.method)).not.toContain('getCustomer');
    expect(w.bucket.requests).toEqual([]);
  });

  it.each([
    ['a body that did not arrive as binary', { isBase64Encoded: false, body: PDF.toString('latin1') }, 'bad_request'],
    ['an empty body', { body: '' }, 'not_pdf'],
    ['a body that is not a PDF', { body: randomBase64(2048) }, 'not_pdf'],
    ['a body above 4,000,000 bytes', { body: Buffer.alloc(4_000_001, 0x25).toString('base64') }, 'too_large'],
  ])('%s is 400 %s, and nothing is stored', async (_name, extra, code) => {
    const w = await createWorld();
    const response = await upload(w, w.B.profile.customerId, extra);
    expect(response.statusCode).toBe(400);
    expect(errorCodeOf(response)).toBe(code);
    expect(w.bucket.requests).toEqual([]);
    expect(w.store.writeCalls()).toEqual([]);
  });

  it('a key that already holds a file (S3 answers 412) is 409 already_saved, and no record is written', async () => {
    const w = await createWorld();
    // The receipt ID of RB: its key already holds RB's file, so If-None-Match: * makes S3 refuse it.
    const response = await w.adminWith({ newId: () => w.B.receipt.receiptId })(w.event(key, asD(w, key, w.B.profile.customerId)));
    expect(response.statusCode).toBe(409);
    expect(conflictOf(response)).toEqual({ code: 'conflict', reason: 'already_saved', message: 'This receipt was already saved. Reload the page.' });
    expect(w.bucket.requests[0]?.headers['if-none-match']).toBe('*');
    expect(w.store.writeCalls()).toEqual([]);
    expect(w.bucket.objects.get(w.B.receipt.s3Key)?.equals(PDF)).toBe(true);
  });

  it('another S3 failure is 502 upstream_error', async () => {
    const w = await createWorld();
    w.bucket.failNext(s3Error(503, 'SlowDown', 'Please reduce your request rate.'), 'PUT');
    const response = await upload(w, w.B.profile.customerId);
    expect(response.statusCode).toBe(502);
    expect(errorCodeOf(response)).toBe('upstream_error');
    expect(w.store.writeCalls()).toEqual([]);
  });

  it('when the record cannot be written, the new file is deleted again and the answer is 500', async () => {
    const w = await createWorld();
    const receiptId = randomUUID();
    w.store.failNext('putReceipt', new Error('The table refused the item.'));
    const response = await w.adminWith({ newId: () => receiptId })(w.event(key, asD(w, key, w.B.profile.customerId)));
    expect(response.statusCode).toBe(500);
    expect(errorCodeOf(response)).toBe('server_error');
    expect(w.bucket.requests.map((request) => [request.method, request.path])).toEqual([
      ['PUT', `/receipts/${w.B.profile.customerId}/${receiptId}.pdf`],
      ['DELETE', `/receipts/${w.B.profile.customerId}/${receiptId}.pdf`],
    ]);
    expect(w.bucket.objects.has(`receipts/${w.B.profile.customerId}/${receiptId}.pdf`)).toBe(false);
    expect(audits(w)).toEqual([]);
  });

  it('when the clean-up fails too, the answer is still 500', async () => {
    const w = await createWorld();
    w.store.failNext('putReceipt', new Error('The table refused the item.'));
    w.bucket.failNext(s3Error(500, 'InternalError', 'We encountered an internal error.'), 'DELETE');
    const response = await upload(w, w.B.profile.customerId);
    expect(response.statusCode).toBe(500);
    expect(errorCodeOf(response)).toBe('server_error');
    expect(w.bucket.requests.map((request) => request.method)).toEqual(['PUT', 'DELETE']);
  });
});

describe('DELETE /api/admin/customers/{customerId}/receipts/{receiptId}', () => {
  const key = 'DELETE /api/admin/customers/{customerId}/receipts/{receiptId}';
  const remove = (w: World, customerId: string, receiptId: string) =>
    w.call(key, { session: w.sessions.S_D, headers: w.pageHeaders('admin'), pathParameters: { customerId, receiptId } });

  it('deletes the file, then the record; receipt_delete; 204; the old file link goes to the notice', async () => {
    const w = await createWorld();
    const response = await remove(w, w.B.profile.customerId, w.B.receipt.receiptId);
    expect(response.statusCode).toBe(204);
    expect(w.bucket.requests.map((request) => [request.method, request.path])).toEqual([['DELETE', `/${w.B.receipt.s3Key}`]]);
    expect(w.bucket.objects.has(w.B.receipt.s3Key)).toBe(false);
    expect(await w.store.getReceipt(w.B.profile.customerId, w.B.receipt.receiptId)).toBeUndefined();
    expect(audits(w)).toEqual([
      expect.objectContaining({ event: 'receipt_delete', actorSub: w.adminD.sub, customerId: w.B.profile.customerId, receiptId: w.B.receipt.receiptId }),
    ]);
    const link = await w.call('GET /api/receipts/{receiptId}/file', { session: w.sessions.S_B, pathParameters: { receiptId: w.B.receipt.receiptId } });
    expect(locationOf(link)).toBe(`${portal}/?error=file`);
  });

  it.each([
    ['a customer ID that is not a UUID v4', (w: World) => ['B', w.B.receipt.receiptId]],
    ['a receipt ID that is not a UUID v4', (w: World) => [w.B.profile.customerId, 'RB']],
    ['a receipt of another customer', (w: World) => [w.A.profile.customerId, w.B.receipt.receiptId]],
    ['a receipt that does not exist', (w: World) => [w.B.profile.customerId, randomUUID()]],
  ])('%s is 404, and nothing is deleted', async (_name, idsOf) => {
    const w = await createWorld();
    const [customerId, receiptId] = idsOf(w) as [string, string];
    const response = await remove(w, customerId, receiptId);
    expect(response.statusCode).toBe(404);
    expect(errorCodeOf(response)).toBe('not_found');
    expect(w.bucket.requests).toEqual([]);
    expect(w.store.writeCalls()).toEqual([]);
  });

  it('when S3 fails the record stays, so a retry is safe; 502', async () => {
    const w = await createWorld();
    w.bucket.failNext(s3Error(500, 'InternalError', 'We encountered an internal error.'));
    const response = await remove(w, w.B.profile.customerId, w.B.receipt.receiptId);
    expect(response.statusCode).toBe(502);
    expect(await w.store.getReceipt(w.B.profile.customerId, w.B.receipt.receiptId)).toBeDefined();
  });
});

describe('GET /api/admin/customers/{customerId}/receipts/{receiptId}/file', () => {
  const key = 'GET /api/admin/customers/{customerId}/receipts/{receiptId}/file';
  const file = (w: World, customerId: string, receiptId: string, query = '') =>
    w.call(key, { session: w.sessions.S_D, pathParameters: { customerId, receiptId }, query });
  const notice = (customerId: string) => `${adminApp}/customer/?id=${customerId}&error=file`;

  it('presigns the receipt of the path’s customer', async () => {
    const w = await createWorld();
    const response = await file(w, w.B.profile.customerId, w.B.receipt.receiptId, 'disposition=attachment');
    expect(response.statusCode).toBe(302);
    const url = new URL(locationOf(response));
    expect(url.host).toBe(`${w.config.receiptsBucket}.s3.${w.config.region}.amazonaws.com`);
    expect(url.pathname).toBe(`/${w.B.receipt.s3Key}`);
    expect(url.searchParams.get('response-content-disposition')).toBe(`attachment; filename="receipt-${w.B.receipt.receiptDate}.pdf"`);
    expect(url.searchParams.get('response-content-type')).toBe('application/octet-stream');
    expect(url.searchParams.get('response-cache-control')).toBe('no-store');
    expect(w.filesCalls).toEqual([
      { method: 'downloadUrl', args: [w.B.profile.customerId, w.B.receipt.s3Key, 'attachment', w.B.receipt.receiptDate] },
    ]);
  });

  it('Open, the default disposition, presigns a view of the PDF named by the receipt date', async () => {
    const w = await createWorld();
    const response = await file(w, w.B.profile.customerId, w.B.receipt.receiptId);
    expect(response.statusCode).toBe(302);
    const url = new URL(locationOf(response));
    expect(url.searchParams.get('response-content-disposition')).toBe(`inline; filename="receipt-${w.B.receipt.receiptDate}.pdf"`);
    expect(url.searchParams.get('response-content-type')).toBe('application/pdf');
    expect(url.searchParams.get('response-cache-control')).toBe('no-store');
    expect(w.filesCalls).toEqual([{ method: 'downloadUrl', args: [w.B.profile.customerId, w.B.receipt.s3Key, 'inline', w.B.receipt.receiptDate] }]);
  });

  it('a customer ID that is not a UUID v4 is 404 not_found', async () => {
    const w = await createWorld();
    const response = await file(w, 'B', w.B.receipt.receiptId);
    expect(response.statusCode).toBe(404);
    expect(errorCodeOf(response)).toBe('not_found');
  });

  it.each([
    ['a receipt ID that is not a UUID v4', (w: World) => [w.B.profile.customerId, 'RB', '']],
    ['a bad disposition', (w: World) => [w.B.profile.customerId, w.B.receipt.receiptId, 'disposition=save']],
    ['a receipt of another customer', (w: World) => [w.A.profile.customerId, w.B.receipt.receiptId, '']],
    ['a receipt that does not exist', (w: World) => [w.B.profile.customerId, randomUUID(), '']],
  ])('%s goes back to the customer’s page with the notice', async (_name, argsOf) => {
    const w = await createWorld();
    const [customerId, receiptId, query] = argsOf(w) as [string, string, string];
    const response = await file(w, customerId, receiptId, query);
    expect(response.statusCode).toBe(303);
    expect(locationOf(response)).toBe(notice(customerId));
    expect(w.filesCalls).toEqual([]);
  });

  it('without a session goes to the admin app’s home, never the marketing site', async () => {
    const w = await createWorld();
    const response = await w.call(key, { pathParameters: { customerId: w.B.profile.customerId, receiptId: w.B.receipt.receiptId } });
    expect(response.statusCode).toBe(303);
    expect(locationOf(response)).toBe(`${adminApp}/`);
    expect(w.filesCalls).toEqual([]);
  });

  it('a stored record whose key lies outside the path’s customer is never presigned', async () => {
    const w = await createWorld();
    const store = storeWith(w.store, { getReceipt: async () => ({ ...w.B.receipt, s3Key: w.A.receipt.s3Key }) });
    const response = await w.adminWith({ store })(
      w.event(key, { session: w.sessions.S_D, pathParameters: { customerId: w.B.profile.customerId, receiptId: w.B.receipt.receiptId } }),
    );
    expect(locationOf(response)).toBe(notice(w.B.profile.customerId));
    expect(w.filesCalls).toEqual([]);
  });
});
