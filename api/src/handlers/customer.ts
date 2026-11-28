/**
 * The routes of the function `site-app-customer` (section 4.4 of the
 * specification, "Customer routes"): the signed-in customer's receipts and
 * the link to one receipt's file.
 *
 * The customer comes only from the session, never from the URL or a query
 * parameter: every read uses the partition `CUSTOMER#{session.customerId}`
 * (section 7, "Reading another customer's data"). A receipt of another
 * customer is therefore not found in that partition, and gets exactly the
 * answer an ID that does not exist gets.
 */
import { S3Client } from '@aws-sdk/client-s3';
import { getConfig, type Config } from '../config.ts';
import type { Receipt, ReceiptsResponse } from '../contract.ts';
import { createReceiptFiles, type ReceiptFiles } from '../lib/files.ts';
import { json, redirect, sitePage, type Handler } from '../lib/http.ts';
import type { CustomerSession } from '../lib/session.ts';
import type { ReceiptRecord } from '../lib/store.ts';
import { dispositionOf, pathId } from '../lib/validate.ts';
import { createRouter, lazyRouter, liveDeps, mayPresign, type RouteHandler, type RouterDeps } from './router.ts';

export interface CustomerDeps extends RouterDeps {
  /** The presigner of the receipt files; the customer function never writes one. */
  readonly files: Pick<ReceiptFiles, 'downloadUrl'>;
}

/** A receipt as its customer sees it. */
export function customerReceipt(record: ReceiptRecord): Receipt {
  return { id: record.receiptId, title: record.title, date: record.receiptDate, sizeBytes: record.sizeBytes };
}

/** The router of the customer function. */
export function createCustomerRouter(deps: CustomerDeps): Handler {
  const { config, store, files } = deps;

  /** `GET /api/receipts`: the session's own receipts, newest receipt date first, then newest upload first. */
  const receipts: RouteHandler<CustomerSession> = {
    query: [],
    async handle({ session }) {
      const records = await store.listReceipts(session.record.customerId);
      const body: ReceiptsResponse = { receipts: records.map(customerReceipt) };
      return json(200, body);
    },
  };

  /**
   * `GET /api/receipts/{receiptId}/file`: 302 to a presigned GET of the
   * receipt's file. A receipt that is missing or not the customer's, an ID
   * that is not a UUID v4 and a bad `disposition` all go back to the portal's
   * notice, `https://{SiteDomain}/portal/?error=file`.
   */
  const file: RouteHandler<CustomerSession> = {
    query: ['disposition'],
    async handle({ event, session, query }) {
      const customerId = session.record.customerId;
      const fileMissing = redirect(303, sitePage(config.siteOrigin, '/portal/', { error: 'file' }), config);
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
    'customer',
    {
      'GET /api/receipts': receipts,
      'GET /api/receipts/{receiptId}/file': file,
    },
    deps,
  );
}

/** The customer function's dependencies in the running function. */
export function liveCustomerDeps(config: Config): CustomerDeps {
  const shared = liveDeps(config);
  const s3 = new S3Client({ region: config.region });
  return { ...shared, files: createReceiptFiles({ s3, bucket: config.receiptsBucket, clock: shared.clock }) };
}

/** The customer function's router, built from the environment on its first request. */
export const router: Handler = lazyRouter(() => createCustomerRouter(liveCustomerDeps(getConfig())));
