/**
 * The keys of the table `site-data` and of the receipts bucket, and the IDs
 * the server makes (section 3 of the specification).
 *
 * Every builder takes the IDs a key is made of, never a ready-made key or a
 * prefix, and adds the fixed prefix itself. A customer or receipt ID must be
 * a UUID v4, so no input can reach into another item type or another
 * customer's partition. The session ID and the OAuth state are stored only as
 * their SHA-256 hashes, so reading the table never yields a usable cookie.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';

/** A table item's primary key. */
export interface ItemKey {
  readonly pk: string;
  readonly sk: string;
}

/** The pattern every path ID and every server-made ID matches (section 4.1). */
export const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** The sort-key prefix of a customer's receipts, for the Query `begins_with(sk, …)`. */
export const RECEIPT_SK_PREFIX = 'RECEIPT#';

/** The sparse index of customer profiles, and its one partition. */
export const CUSTOMERS_INDEX = Object.freeze({ name: 'gsi1', partition: 'CUSTOMERS' });

/** The one prefix of the receipts bucket. */
export const RECEIPTS_PREFIX = 'receipts/';

/** True when the value is a lowercase UUID v4. */
export function isUuidV4(value: unknown): value is string {
  return typeof value === 'string' && UUID_V4.test(value);
}

function uuid(value: string, what: string): string {
  if (!isUuidV4(value)) throw new TypeError(`${what} must be a UUID v4.`);
  return value;
}

/**
 * A Cognito `sub`. Its format is Cognito's own and is not to be validated
 * strictly (https://docs.aws.amazon.com/cognito/latest/developerguide/user-pool-settings-attributes.html),
 * so only what could never be a sub is refused: an empty value, whitespace,
 * control characters and the key separator `#`.
 */
function sub(value: string): string {
  if (typeof value !== 'string' || !/^[^\s#\p{Cc}]+$/u.test(value)) {
    throw new TypeError('A Cognito sub must be a non-empty string without spaces, control characters or #.');
  }
  return value;
}

function secret(value: string, what: string): string {
  if (typeof value !== 'string' || value === '') throw new TypeError(`${what} must be a non-empty string.`);
  return value;
}

/** The lowercase hexadecimal SHA-256 of a UTF-8 string. */
export function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/** A new customer or receipt ID: a UUID v4 that only the server makes. */
export function newId(): string {
  return randomUUID();
}

/** A new session ID or OAuth state: 32 random bytes, base64url (256 bits). */
export function newToken(): string {
  return randomBytes(32).toString('base64url');
}

/** The partition of one customer: its profile and its receipts. */
export function customerPartition(customerId: string): string {
  return `CUSTOMER#${uuid(customerId, 'A customer ID')}`;
}

export function profileKey(customerId: string): ItemKey {
  return { pk: customerPartition(customerId), sk: 'PROFILE' };
}

export function receiptKey(customerId: string, receiptId: string): ItemKey {
  return { pk: customerPartition(customerId), sk: `${RECEIPT_SK_PREFIX}${uuid(receiptId, 'A receipt ID')}` };
}

export function adminKey(cognitoSub: string): ItemKey {
  return { pk: `ADMIN#${sub(cognitoSub)}`, sk: 'ADMIN' };
}

export function loginLinkKey(cognitoSub: string): ItemKey {
  return { pk: `LOGIN#${sub(cognitoSub)}`, sk: 'LOGIN' };
}

/** The session item of a session ID, keyed by the ID's hash. */
export function sessionKey(sessionId: string): ItemKey {
  return { pk: `SESSION#${sha256Hex(secret(sessionId, 'A session ID'))}`, sk: 'SESSION' };
}

/** The login-state item of an OAuth state, keyed by the state's hash. */
export function loginStateKey(state: string): ItemKey {
  return { pk: `LOGINSTATE#${sha256Hex(secret(state, 'A login state'))}`, sk: 'LOGINSTATE' };
}

/** The index keys a customer profile carries, so the list sorts by company name. */
export function customerIndexKeys(companyName: string, customerId: string): { gsi1pk: string; gsi1sk: string } {
  return { gsi1pk: CUSTOMERS_INDEX.partition, gsi1sk: `${companyName.toLowerCase()}#${uuid(customerId, 'A customer ID')}` };
}

/** The S3 key prefix of one customer's receipt files. */
export function receiptObjectPrefix(customerId: string): string {
  return `${RECEIPTS_PREFIX}${uuid(customerId, 'A customer ID')}/`;
}

/** The S3 key of one receipt file. */
export function receiptObjectKey(customerId: string, receiptId: string): string {
  return `${receiptObjectPrefix(customerId)}${uuid(receiptId, 'A receipt ID')}.pdf`;
}
