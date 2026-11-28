/**
 * The routes of the function `site-app-admin` (section 4.4 of the
 * specification, "Admin routes"): the customer list, a new customer, one
 * customer, the invitation, turning a login off and on, and a customer's
 * receipts.
 *
 * Every route needs an administrator session that passes section 4.2, an
 * active `ADMIN#` record included; a customer session gets 404 before any
 * other read or write (the router). Every write logs its audit event with
 * the administrator's `sub` as `actorSub`.
 *
 * The order of the writes makes a retry safe (section 3.3): a receipt is
 * deleted in S3 before DynamoDB; a login is turned off in DynamoDB before
 * Cognito and on in Cognito before DynamoDB; a customer is created in
 * Cognito before the DynamoDB transaction, and an upload in S3 before its
 * record, each with its clean-up when the second step fails.
 */
import { CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';
import { S3Client } from '@aws-sdk/client-s3';
import { getConfig, type Config } from '../config.ts';
import type {
  AdminCustomer,
  AdminCustomerResponse,
  AdminCustomersResponse,
  AdminReceipt,
  CreateCustomerResponse,
  LoginStatus,
  UploadReceiptResponse,
} from '../contract.ts';
import { createReceiptFiles, isObjectExists, type ReceiptFiles } from '../lib/files.ts';
import { UpstreamError, apiError, conflict, errorResponse, json, noContent, redirect, sitePage, type Handler, type HttpResponse } from '../lib/http.ts';
import { newId } from '../lib/keys.ts';
import { readPdfUpload } from '../lib/pdf.ts';
import type { AdminSession } from '../lib/session.ts';
import { newCustomerProfile, newReceiptRecord, type CustomerProfile, type ReceiptRecord } from '../lib/store.ts';
import { createCustomerLogins, isUnsupportedUserState, isUsernameExists, type CustomerLogins } from '../lib/users.ts';
import { dispositionOf, pathId, readJsonBody, validateCustomer, validateUploadQuery } from '../lib/validate.ts';
import { audit, createRouter, lazyRouter, liveDeps, mayPresign, type RouteHandler, type RouteRequest, type RouterDeps } from './router.ts';

export interface AdminDeps extends RouterDeps {
  readonly files: ReceiptFiles;
  readonly logins: CustomerLogins;
  /** Makes the IDs of new customers and receipts; the tests may pass their own. */
  readonly newId?: () => string;
}

/** A customer as an administrator sees it: a `disabled` profile shows as `off`, and an absent phone as `null`. */
export function adminCustomer(profile: CustomerProfile, login: LoginStatus): AdminCustomer {
  return {
    id: profile.customerId,
    companyName: profile.companyName,
    contactName: profile.contactName,
    email: profile.email,
    phone: profile.phone ?? null,
    status: profile.status === 'active' ? 'active' : 'off',
    login,
  };
}

/** A receipt as an administrator sees it. */
export function adminReceipt(record: ReceiptRecord): AdminReceipt {
  return {
    id: record.receiptId,
    title: record.title,
    date: record.receiptDate,
    sizeBytes: record.sizeBytes,
    uploadedAt: record.uploadedAt,
  };
}

/** The customer list's Cognito read, whose failure leaves every login state `unknown` (section 4.4); any other error is thrown on. */
async function unknownOnUpstream<T>(read: Promise<T>): Promise<T | undefined> {
  try {
    return await read;
  } catch (thrown) {
    if (thrown instanceof UpstreamError) return undefined;
    throw thrown;
  }
}

/** 404 `not_found`: a missing item, an ID that is not a UUID v4, or a route of the other role. */
const notFound = (): HttpResponse => errorResponse(apiError('not_found'));

/** The router of the admin function. */
export function createAdminRouter(deps: AdminDeps): Handler {
  const { config, store, clock, logger, files, logins } = deps;
  const makeId = deps.newId ?? newId;

  /** Logs an administrator's write with the administrator's `sub`. */
  const auditWrite = (
    request: RouteRequest<AdminSession>,
    event: 'customer_create' | 'login_off' | 'login_on' | 'invite_resend' | 'receipt_add' | 'receipt_delete',
    customerId: string,
    receiptId?: string,
  ): void => audit(logger, request, event, 'info', { actorSub: request.session.record.sub, customerId, receiptId });

  /** The profile of the path's customer, or undefined when the ID is not a UUID v4 or has no profile. */
  async function pathCustomer(request: RouteRequest<AdminSession>): Promise<CustomerProfile | undefined> {
    const customerId = pathId(request.event, 'customerId');
    return customerId === undefined ? undefined : store.getCustomer(customerId);
  }

  /** `GET /api/admin/customers`: every customer, with its login state from Cognito, or `unknown` when Cognito fails. */
  const list: RouteHandler<AdminSession> = {
    query: [],
    async handle() {
      const [profiles, statuses] = await Promise.all([store.listCustomers(), unknownOnUpstream(logins.statuses())]);
      const body: AdminCustomersResponse = {
        customers: profiles.map((profile) => adminCustomer(profile, statuses?.get(profile.cognitoSub) ?? 'unknown')),
      };
      return json(200, body);
    },
  };

  /**
   * `POST /api/admin/customers`: the Cognito user first, then the
   * transaction of the profile and its login link. When the transaction
   * fails, the Cognito user is deleted again; when that fails too, the answer
   * is 500 `partial_create` and the log names the user's `sub` only.
   */
  const create: RouteHandler<AdminSession> = {
    query: [],
    async handle(request) {
      const body = readJsonBody(request.event, ['companyName', 'contactName', 'email', 'phone']);
      if (!body.ok) return errorResponse(body.error);
      const fields = validateCustomer(body.value);
      if (!fields.ok) return errorResponse(fields.error);
      let sub: string;
      try {
        ({ sub } = await logins.create(fields.value.email));
      } catch (thrown) {
        if (isUsernameExists(thrown)) return errorResponse(conflict('email_in_use'));
        throw thrown;
      }
      const profile = newCustomerProfile({ customerId: makeId(), ...fields.value, cognitoSub: sub }, clock.now());
      try {
        await store.createCustomer(profile);
      } catch (thrown) {
        try {
          await logins.delete(profile.email);
        } catch {
          audit(logger, request, 'partial_create', 'error', {
            actorSub: request.session.record.sub,
            customerId: profile.customerId,
            cognitoSub: sub,
            errorCode: 'partial_create',
          });
          return errorResponse(apiError('partial_create'));
        }
        throw thrown;
      }
      auditWrite(request, 'customer_create', profile.customerId);
      // AdminCreateUser leaves a new user in FORCE_CHANGE_PASSWORD, which the list shows as invited.
      const created: CreateCustomerResponse = { customer: adminCustomer(profile, 'invited') };
      return json(201, created);
    },
  };

  /**
   * `GET /api/admin/customers/{customerId}`: the customer, its login state
   * and its receipts with `uploadedAt`. Only the list falls back to
   * `unknown`; here a Cognito failure answers 502 `upstream_error`, as every
   * Cognito failure does (section 4.1).
   */
  const detail: RouteHandler<AdminSession> = {
    query: [],
    async handle(request) {
      const profile = await pathCustomer(request);
      if (profile === undefined) return notFound();
      const [login, records] = await Promise.all([logins.statusOf(profile.cognitoSub), store.listReceipts(profile.customerId)]);
      const body: AdminCustomerResponse = { customer: adminCustomer(profile, login), receipts: records.map(adminReceipt) };
      return json(200, body);
    },
  };

  /** A route whose body is `{}`: the customer of the path, or the answer to a bad ID, a bad body or a missing profile. */
  async function emptyBodyCustomer(request: RouteRequest<AdminSession>): Promise<CustomerProfile | HttpResponse> {
    const customerId = pathId(request.event, 'customerId');
    if (customerId === undefined) return notFound();
    const body = readJsonBody(request.event, []);
    if (!body.ok) return errorResponse(body.error);
    return (await store.getCustomer(customerId)) ?? notFound();
  }

  const isResponse = (value: CustomerProfile | HttpResponse): value is HttpResponse => 'statusCode' in value;

  /**
   * `POST /api/admin/customers/{customerId}/invitation`: only for an active
   * customer whose login is still `invited`. A refused RESEND counts as a
   * customer who has set a password: whether RESEND works for a confirmed
   * user is not documented (E10).
   */
  const invitation: RouteHandler<AdminSession> = {
    query: [],
    async handle(request) {
      const profile = await emptyBodyCustomer(request);
      if (isResponse(profile)) return profile;
      if (profile.status !== 'active') return errorResponse(conflict('login_off'));
      const login = await logins.statusOf(profile.cognitoSub);
      if (login === 'off') return errorResponse(conflict('login_off'));
      if (login !== 'invited') return errorResponse(conflict('already_signed_in'));
      try {
        await logins.resendInvitation(profile.email);
      } catch (thrown) {
        if (isUnsupportedUserState(thrown)) return errorResponse(conflict('already_signed_in'));
        throw thrown;
      }
      auditWrite(request, 'invite_resend', profile.customerId);
      return noContent();
    },
  };

  /** `POST /api/admin/customers/{customerId}/disable`: DynamoDB first, so the API blocks the customer at once; then Cognito. */
  const disable: RouteHandler<AdminSession> = {
    query: [],
    async handle(request) {
      const profile = await emptyBodyCustomer(request);
      if (isResponse(profile)) return profile;
      await store.disableCustomer(profile.customerId, clock.now());
      await logins.disable(profile.email);
      auditWrite(request, 'login_off', profile.customerId);
      return noContent();
    },
  };

  /** `POST /api/admin/customers/{customerId}/enable`: Cognito first, then DynamoDB. `sessionsValidAfter` stays. */
  const enable: RouteHandler<AdminSession> = {
    query: [],
    async handle(request) {
      const profile = await emptyBodyCustomer(request);
      if (isResponse(profile)) return profile;
      await logins.enable(profile.email);
      await store.enableCustomer(profile.customerId, clock.now());
      auditWrite(request, 'login_on', profile.customerId);
      return noContent();
    },
  };

  /**
   * `POST /api/admin/customers/{customerId}/receipts?date=…&title=…`: the
   * key is built only from the path's customer, which must have a profile,
   * and a receipt ID made here. The file is stored first, with
   * `If-None-Match: *`; when its record cannot be written, the file is
   * deleted again, best effort, and the answer is 500.
   */
  const upload: RouteHandler<AdminSession> = {
    query: ['date', 'title'],
    async handle(request) {
      const customerId = pathId(request.event, 'customerId');
      if (customerId === undefined) return notFound();
      const query = validateUploadQuery(request.event.rawQueryString, clock.now());
      if (!query.ok) return errorResponse(query.error);
      const profile = await store.getCustomer(customerId);
      if (profile === undefined) return notFound();
      const pdf = readPdfUpload(request.event);
      if (!pdf.ok) return errorResponse(pdf.error);
      const receiptId = makeId();
      let key: string;
      try {
        key = await files.put(profile.customerId, receiptId, pdf.value);
      } catch (thrown) {
        if (isObjectExists(thrown)) return errorResponse(conflict('already_saved'));
        throw thrown;
      }
      const record = newReceiptRecord(
        {
          receiptId,
          customerId: profile.customerId,
          title: query.value.title,
          receiptDate: query.value.date,
          sizeBytes: pdf.value.byteLength,
          uploadedBy: request.session.record.sub,
        },
        clock.now(),
      );
      try {
        await store.putReceipt(record);
      } catch (thrown) {
        try {
          await files.delete(profile.customerId, key);
        } catch {
          // Best effort: an orphan file stays, which no link reaches, because every link starts from a record (section 3.3).
        }
        throw thrown;
      }
      auditWrite(request, 'receipt_add', profile.customerId, receiptId);
      const body: UploadReceiptResponse = { receipt: adminReceipt(record) };
      return json(201, body);
    },
  };

  /** `DELETE /api/admin/customers/{customerId}/receipts/{receiptId}`: S3 first, then DynamoDB, so a retry is safe. */
  const remove: RouteHandler<AdminSession> = {
    query: [],
    async handle(request) {
      const customerId = pathId(request.event, 'customerId');
      const receiptId = pathId(request.event, 'receiptId');
      if (customerId === undefined || receiptId === undefined) return notFound();
      const record = await store.getReceipt(customerId, receiptId);
      if (record === undefined) return notFound();
      await files.delete(customerId, record.s3Key);
      await store.deleteReceipt(customerId, receiptId);
      auditWrite(request, 'receipt_delete', customerId, receiptId);
      return noContent();
    },
  };

  /**
   * `GET /api/admin/customers/{customerId}/receipts/{receiptId}/file`: like
   * the customer's file route, scoped by the path's customer. A receipt that
   * is missing, a receipt ID that is not a UUID v4 and a bad `disposition` go
   * back to the customer's page with its notice,
   * `https://{SiteDomain}/admin/customer/?id={customerId}&error=file`. A
   * customer ID that is not a UUID v4 names no customer page, so it gets
   * 404 `not_found` (section 4.1).
   */
  const file: RouteHandler<AdminSession> = {
    query: ['disposition'],
    async handle({ event, query }) {
      const customerId = pathId(event, 'customerId');
      if (customerId === undefined) return notFound();
      const fileMissing = redirect(303, sitePage(config.siteOrigin, '/admin/customer/', { id: customerId, error: 'file' }), config);
      const receiptId = pathId(event, 'receiptId');
      const disposition = dispositionOf(query.disposition);
      if (receiptId === undefined || disposition === undefined) return fileMissing;
      const record = await store.getReceipt(customerId, receiptId);
      if (record === undefined || !mayPresign(record, customerId)) return fileMissing;
      const url = await files.downloadUrl(customerId, record.s3Key, disposition, record.receiptDate);
      return redirect(302, url, config);
    },
  };

  return createRouter(
    'admin',
    {
      'GET /api/admin/customers': list,
      'POST /api/admin/customers': create,
      'GET /api/admin/customers/{customerId}': detail,
      'POST /api/admin/customers/{customerId}/invitation': invitation,
      'POST /api/admin/customers/{customerId}/disable': disable,
      'POST /api/admin/customers/{customerId}/enable': enable,
      'POST /api/admin/customers/{customerId}/receipts': upload,
      'DELETE /api/admin/customers/{customerId}/receipts/{receiptId}': remove,
      'GET /api/admin/customers/{customerId}/receipts/{receiptId}/file': file,
    },
    deps,
  );
}

/** The admin function's dependencies in the running function. */
export function liveAdminDeps(config: Config): AdminDeps {
  const shared = liveDeps(config);
  const s3 = new S3Client({ region: config.region });
  const cognito = new CognitoIdentityProviderClient({ region: config.region });
  return {
    ...shared,
    files: createReceiptFiles({ s3, bucket: config.receiptsBucket, clock: shared.clock }),
    logins: createCustomerLogins({ cognito, poolId: config.customer.poolId }),
  };
}

/** The admin function's router, built from the environment on its first request. */
export const router: Handler = lazyRouter(() => createAdminRouter(liveAdminDeps(getConfig())));
