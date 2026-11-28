/**
 * The receipt files in the receipts bucket (sections 3.2, 3.3 and 4.4 of the
 * specification, D14 and D15): store a new PDF, delete one, and hand one out
 * through a presigned GET.
 *
 * Every key is `receipts/{customerId}/{receiptId}.pdf`. A new key is built
 * here from the two IDs and nothing else, so no request field can name a key,
 * a bucket or another customer. A stored key is used only when it lies under
 * the given customer's own prefix.
 *
 * Every S3 call goes through `callUpstream`, so a failure reaches the
 * top-level catch as an UpstreamError (502 `upstream_error`) that keeps the
 * name of its cause. A PutObject refused because the key already exists
 * (`If-None-Match: *` answered with 412) keeps the cause name
 * `PreconditionFailed`, which `isObjectExists` recognizes, so the upload
 * handler answers 409 `already_saved` instead
 * (https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes.html).
 */
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, type S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { FileDisposition } from '../contract.ts';
import type { Clock } from './clock.ts';
import { UpstreamError, callUpstream } from './http.ts';
import { RECEIPTS_PREFIX, UUID_V4, receiptObjectKey } from './keys.ts';

/** How long a presigned GET lasts, in seconds (D15). */
export const DOWNLOAD_EXPIRES_S = 300;

/** The media type every stored receipt carries, and every download is served with (D22). */
export const PDF_CONTENT_TYPE = 'application/pdf';

/**
 * The cause name of a PutObject that S3 refused with 412 Precondition Failed
 * because an object with the key already exists. It is S3's error code for
 * that status (https://docs.aws.amazon.com/AmazonS3/latest/API/ErrorResponses.html).
 */
export const OBJECT_EXISTS = 'PreconditionFailed';

/** True when a thrown value is the UpstreamError of a PutObject whose key already exists. */
export function isObjectExists(thrown: unknown): boolean {
  return thrown instanceof UpstreamError && thrown.causeName === OBJECT_EXISTS;
}

/** A UUID v4, as UUID_V4 matches it, without its anchors. */
const UUID = UUID_V4.source.slice(1, -1);

/** A receipt file key, `receipts/{customerId}/{receiptId}.pdf`, with the customer ID as its one group. */
const RECEIPT_KEY = new RegExp(`^${RECEIPTS_PREFIX}(${UUID})/${UUID}\\.pdf$`);

/** True when `key` is a receipt file key under the customer's own prefix, `receipts/{customerId}/{receiptId}.pdf`. */
export function isReceiptKeyOf(key: unknown, customerId: string): key is string {
  if (typeof key !== 'string') return false;
  const match = RECEIPT_KEY.exec(key);
  return match !== null && match[1] === customerId;
}

function ownKey(key: string, customerId: string): string {
  if (!isReceiptKeyOf(key, customerId)) throw new TypeError("A receipt key must lie under the customer's own prefix.");
  return key;
}

const RECEIPT_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The `Content-Disposition` a download is served with (section 4.4): `inline`,
 * or `attachment; filename="receipt-YYYY-MM-DD.pdf"` with the receipt date.
 */
export function contentDisposition(disposition: FileDisposition, receiptDate: string): string {
  if (disposition === 'inline') return 'inline';
  if (!RECEIPT_DATE.test(receiptDate)) throw new TypeError('A receipt date must be YYYY-MM-DD.');
  return `attachment; filename="receipt-${receiptDate}.pdf"`;
}

/** The receipt files, as the admin and customer handlers use them. */
export interface ReceiptFiles {
  /**
   * Stores a new receipt PDF at `receipts/{customerId}/{receiptId}.pdf` with
   * `Content-Type: application/pdf` and `If-None-Match: *`, so an existing
   * object is never replaced, and returns the key. A key that already exists
   * throws the UpstreamError that `isObjectExists` recognizes.
   */
  put(customerId: string, receiptId: string, bytes: Uint8Array): Promise<string>;
  /**
   * Deletes a stored record's file. No version ID is sent, so the versioned
   * bucket adds a delete marker and keeps the old version for 30 days
   * (section 3.3). A key outside the customer's prefix throws a TypeError.
   */
  delete(customerId: string, key: string): Promise<void>;
  /**
   * A presigned GET of a stored record's file that lasts 300 seconds, with
   * `response-content-type=application/pdf`, `response-cache-control=no-store`
   * and the disposition (D15). A key outside the customer's prefix throws a
   * TypeError.
   */
  downloadUrl(customerId: string, key: string, disposition: FileDisposition, receiptDate: string): Promise<string>;
}

export interface ReceiptFilesOptions {
  /** A client for the Region of the bucket. */
  s3: S3Client;
  /** `site-receipts-<account ID>`. */
  bucket: string;
  /** Sets the signing time of each presigned URL. */
  clock: Clock;
}

/** A PutObject refused with 412; `callUpstream` keeps its name as the cause name. */
class ObjectExistsError extends Error {
  override readonly name = OBJECT_EXISTS;
}

/** The HTTP status of a failed AWS SDK call, from the response metadata the SDK adds to its errors. */
function httpStatusOf(thrown: unknown): unknown {
  return (thrown as { $metadata?: { httpStatusCode?: unknown } } | null | undefined)?.$metadata?.httpStatusCode;
}

/** The receipt files in the bucket, through the AWS SDK. */
export function createReceiptFiles(options: ReceiptFilesOptions): ReceiptFiles {
  const { s3, bucket, clock } = options;
  return {
    async put(customerId, receiptId, bytes) {
      const key = receiptObjectKey(customerId, receiptId);
      await callUpstream(async () => {
        try {
          await s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: bytes, ContentType: PDF_CONTENT_TYPE, IfNoneMatch: '*' }));
        } catch (thrown) {
          // S3 documents the status, 412, for a key that exists, so the status decides, whatever name the SDK gives.
          throw httpStatusOf(thrown) === 412 ? new ObjectExistsError() : thrown;
        }
      });
      return key;
    },

    async delete(customerId, key) {
      const own = ownKey(key, customerId);
      await callUpstream(() => s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: own })));
    },

    async downloadUrl(customerId, key, disposition, receiptDate) {
      const command = new GetObjectCommand({
        Bucket: bucket,
        Key: ownKey(key, customerId),
        ResponseContentType: PDF_CONTENT_TYPE,
        ResponseCacheControl: 'no-store',
        ResponseContentDisposition: contentDisposition(disposition, receiptDate),
      });
      return callUpstream(() => getSignedUrl(s3, command, { expiresIn: DOWNLOAD_EXPIRES_S, signingDate: new Date(clock.now()) }));
    },
  };
}
