/**
 * The store: every read and write of the table `site-data` (section 3.1 of
 * the specification), as one interface with two implementations. The
 * functions use the DynamoDB store (store-dynamodb.ts); the handler tests use
 * the in-memory store (store-memory.ts); the contract tests in
 * api/test/contract run one suite against both, so the fake cannot drift from
 * the real table.
 *
 * This module also holds what both implementations share, so they cannot
 * differ in it: the record types, the store's own errors, the mapping between
 * records and table items, and the order of a customer's receipts.
 *
 * Every method takes the IDs an item is keyed by and builds the key itself
 * through keys.ts, so no caller can name a key, a prefix or another item
 * type. Session IDs and OAuth states are passed in the clear and stored only
 * as their SHA-256 hashes.
 *
 * Every write that creates an item is create-only and every update needs the
 * item to exist, so a put never replaces an item and an update never makes a
 * partial one: DynamoDB's UpdateItem otherwise "adds a new item to the table
 * if it does not already exist"
 * (https://docs.aws.amazon.com/amazondynamodb/latest/APIReference/API_UpdateItem.html).
 */
import { isoUtc } from './clock.ts';
import {
  adminKey,
  customerIndexKeys,
  loginLinkKey,
  loginStateKey,
  profileKey,
  receiptKey,
  receiptObjectKey,
  sessionKey,
} from './keys.ts';

/** The stored state of a customer's login. The API shows `disabled` as `off`. */
export type CustomerState = 'active' | 'disabled';

/** The stored state of an administrator. */
export type AdminState = 'active' | 'disabled';

/** The two apps a sign-in can be for, one per user pool. */
export type LoginApp = 'customer' | 'admin';

/** A customer profile, `CUSTOMER#{customerId}` / `PROFILE`. */
export interface CustomerProfile {
  customerId: string;
  companyName: string;
  contactName: string;
  /** Lowercase. */
  email: string;
  /** Absent when the customer has no phone number. */
  phone?: string;
  status: CustomerState;
  /** Epoch milliseconds: every session made at or before this moment is refused. `0` at creation. */
  sessionsValidAfter: number;
  /** The `sub` of the customer's user in the customer pool. */
  cognitoSub: string;
  /** ISO 8601 UTC. */
  createdAt: string;
  /** ISO 8601 UTC. */
  updatedAt: string;
}

/** An administrator record, `ADMIN#{sub}` / `ADMIN`. It holds no name or email. */
export interface AdminRecord {
  /** The `sub` of the user in the admin pool, from the item's key. */
  sub: string;
  status: AdminState;
  /** Epoch milliseconds, as for a customer. */
  sessionsValidAfter: number;
  createdAt: string;
}

/** The link from a customer pool user to its customer, `LOGIN#{sub}` / `LOGIN`. */
export interface LoginLink {
  /** From the item's key. */
  cognitoSub: string;
  customerId: string;
  createdAt: string;
}

/** A receipt record, `CUSTOMER#{customerId}` / `RECEIPT#{receiptId}`. */
export interface ReceiptRecord {
  receiptId: string;
  customerId: string;
  title: string;
  /** `YYYY-MM-DD`. */
  receiptDate: string;
  /** Always `receipts/{customerId}/{receiptId}.pdf`. */
  s3Key: string;
  sizeBytes: number;
  /** ISO 8601 UTC. */
  uploadedAt: string;
  /** The `sub` of the administrator who uploaded it. */
  uploadedBy: string;
}

interface SessionTimes {
  /** The user's `sub` in the pool of the session's role. */
  sub: string;
  /** When the session was made, epoch milliseconds. */
  createdAtMs: number;
  /** The last recorded activity, epoch milliseconds. */
  lastSeenAt: number;
  /** Creation plus 8 hours, epoch seconds. The item's `ttl` is the same value. */
  expiresAt: number;
}

export interface CustomerSessionRecord extends SessionTimes {
  role: 'customer';
  customerId: string;
}

export interface AdminSessionRecord extends SessionTimes {
  role: 'admin';
  /** Shown as "Signed in as". */
  email: string;
}

/** A session, `SESSION#{sha256hex(sessionId)}` / `SESSION`. */
export type SessionRecord = CustomerSessionRecord | AdminSessionRecord;

/** A login in progress, `LOGINSTATE#{sha256hex(state)}` / `LOGINSTATE`. */
export interface LoginStateRecord {
  app: LoginApp;
  codeVerifier: string;
  nonce: string;
  /** Now plus 600 seconds, epoch seconds. The item's `ttl` is the same value. */
  expiresAt: number;
}

/**
 * Every read and write of the table. Reads of a missing item answer
 * `undefined`; a write whose item must be new and is not throws
 * ItemExistsError, and an update or a one-time read whose item must exist and
 * does not throws ItemMissingError, except `takeLoginState`, which answers
 * `undefined`.
 */
export interface Store {
  /** PutItem of a new session. */
  putSession(sessionId: string, session: SessionRecord): Promise<void>;
  /** GetItem of a session. */
  getSession(sessionId: string): Promise<SessionRecord | undefined>;
  /** UpdateItem `lastSeenAt` of an existing session. */
  touchSession(sessionId: string, lastSeenAt: number): Promise<void>;
  /** DeleteItem of a session; answers the deleted session, if there was one. */
  deleteSession(sessionId: string): Promise<SessionRecord | undefined>;

  /** PutItem of a new login state. */
  putLoginState(state: string, loginState: LoginStateRecord): Promise<void>;
  /** DeleteItem of a login state with `attribute_exists(pk)`, so it is used once; answers it, if it was there. */
  takeLoginState(state: string): Promise<LoginStateRecord | undefined>;

  /** GetItem of the login link of a customer pool user. */
  getLoginLink(cognitoSub: string): Promise<LoginLink | undefined>;
  /** GetItem of a customer profile. */
  getCustomer(customerId: string): Promise<CustomerProfile | undefined>;
  /** Query of the index `gsi1`, all pages: every customer, by company name. */
  listCustomers(): Promise<CustomerProfile[]>;
  /** One transaction: the new profile and its new login link. */
  createCustomer(profile: CustomerProfile): Promise<void>;
  /** UpdateItem of an existing profile: `status = "disabled"`, `sessionsValidAfter = nowMs`. */
  disableCustomer(customerId: string, nowMs: number): Promise<void>;
  /** UpdateItem of an existing profile: `status = "active"`; `sessionsValidAfter` stays. */
  enableCustomer(customerId: string, nowMs: number): Promise<void>;

  /** GetItem of an administrator record. No method writes one (section 5.1). */
  getAdmin(cognitoSub: string): Promise<AdminRecord | undefined>;

  /** Query of a customer's partition, all pages: its receipts, in receipt order. */
  listReceipts(customerId: string): Promise<ReceiptRecord[]>;
  /** GetItem of one receipt in the partition of `customerId`. */
  getReceipt(customerId: string, receiptId: string): Promise<ReceiptRecord | undefined>;
  /** PutItem of a new receipt. */
  putReceipt(receipt: ReceiptRecord): Promise<void>;
  /** DeleteItem of one receipt. */
  deleteReceipt(customerId: string, receiptId: string): Promise<void>;
}

/** Every method of the store, in the interface's order. */
export const STORE_METHODS = [
  'putSession',
  'getSession',
  'touchSession',
  'deleteSession',
  'putLoginState',
  'takeLoginState',
  'getLoginLink',
  'getCustomer',
  'listCustomers',
  'createCustomer',
  'disableCustomer',
  'enableCustomer',
  'getAdmin',
  'listReceipts',
  'getReceipt',
  'putReceipt',
  'deleteReceipt',
] as const satisfies readonly (keyof Store)[];

export type StoreMethod = (typeof STORE_METHODS)[number];

/** The methods that write to the table, a one-time read of the login state among them. */
export const STORE_WRITE_METHODS: ReadonlySet<StoreMethod> = new Set<StoreMethod>([
  'putSession',
  'touchSession',
  'deleteSession',
  'putLoginState',
  'takeLoginState',
  'createCustomer',
  'disableCustomer',
  'enableCustomer',
  'putReceipt',
  'deleteReceipt',
]);

/** A write whose item must be new found it already there. Nothing was written. */
export class ItemExistsError extends Error {
  override readonly name = 'ItemExistsError';

  constructor() {
    super('The item already exists.');
  }
}

/** An update whose item must exist did not find it. Nothing was written. */
export class ItemMissingError extends Error {
  override readonly name = 'ItemMissingError';

  constructor() {
    super('The item does not exist.');
  }
}

/** A stored item does not have the documented shape. The message names the attribute, never its value. */
export class StoreDataError extends Error {
  override readonly name = 'StoreDataError';

  constructor(attribute: string) {
    super(`A stored item has no valid "${attribute}".`);
  }
}

/** A table item as the DynamoDB document client reads and writes it. */
export type Item = Record<string, unknown>;

const CUSTOMER_STATES = ['active', 'disabled'] as const satisfies readonly CustomerState[];
const ADMIN_STATES = ['active', 'disabled'] as const satisfies readonly AdminState[];
const LOGIN_APPS = ['customer', 'admin'] as const satisfies readonly LoginApp[];

function text(item: Item, name: string): string {
  const value = item[name];
  if (typeof value !== 'string') throw new StoreDataError(name);
  return value;
}

function optionalText(item: Item, name: string): string | undefined {
  return item[name] === undefined ? undefined : text(item, name);
}

function integer(item: Item, name: string): number {
  const value = item[name];
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) throw new StoreDataError(name);
  return value;
}

function oneOf<T extends string>(item: Item, name: string, values: readonly T[]): T {
  const value = item[name];
  if (!(values as readonly unknown[]).includes(value)) throw new StoreDataError(name);
  return value as T;
}

/**
 * A new customer's profile: `status: "active"`, `sessionsValidAfter: 0`, and
 * `createdAt` and `updatedAt` at `nowMs` (section 3.1).
 */
export function newCustomerProfile(
  fields: Pick<CustomerProfile, 'customerId' | 'companyName' | 'contactName' | 'email' | 'phone' | 'cognitoSub'>,
  nowMs: number,
): CustomerProfile {
  const at = isoUtc(nowMs);
  const profile: CustomerProfile = {
    customerId: fields.customerId,
    companyName: fields.companyName,
    contactName: fields.contactName,
    email: fields.email,
    status: 'active',
    sessionsValidAfter: 0,
    cognitoSub: fields.cognitoSub,
    createdAt: at,
    updatedAt: at,
  };
  if (fields.phone !== undefined) profile.phone = fields.phone;
  return profile;
}

/**
 * A new receipt record: its S3 key is built from the two IDs only, and
 * `uploadedAt` is `nowMs` (sections 3.1 and 4.4).
 */
export function newReceiptRecord(
  fields: Pick<ReceiptRecord, 'receiptId' | 'customerId' | 'title' | 'receiptDate' | 'sizeBytes' | 'uploadedBy'>,
  nowMs: number,
): ReceiptRecord {
  return {
    receiptId: fields.receiptId,
    customerId: fields.customerId,
    title: fields.title,
    receiptDate: fields.receiptDate,
    s3Key: receiptObjectKey(fields.customerId, fields.receiptId),
    sizeBytes: fields.sizeBytes,
    uploadedAt: isoUtc(nowMs),
    uploadedBy: fields.uploadedBy,
  };
}

/** The item of a session. Only the named attributes are written. */
export function sessionItem(sessionId: string, session: SessionRecord): Item {
  const owner = session.role === 'customer' ? { customerId: session.customerId } : { email: session.email };
  return {
    ...sessionKey(sessionId),
    role: session.role,
    sub: session.sub,
    ...owner,
    createdAtMs: session.createdAtMs,
    lastSeenAt: session.lastSeenAt,
    expiresAt: session.expiresAt,
    ttl: session.expiresAt,
  };
}

export function sessionFromItem(item: Item): SessionRecord {
  const role = oneOf(item, 'role', LOGIN_APPS);
  const times: SessionTimes = {
    sub: text(item, 'sub'),
    createdAtMs: integer(item, 'createdAtMs'),
    lastSeenAt: integer(item, 'lastSeenAt'),
    expiresAt: integer(item, 'expiresAt'),
  };
  return role === 'customer'
    ? { role, ...times, customerId: text(item, 'customerId') }
    : { role, ...times, email: text(item, 'email') };
}

export function loginStateItem(state: string, loginState: LoginStateRecord): Item {
  return {
    ...loginStateKey(state),
    app: loginState.app,
    codeVerifier: loginState.codeVerifier,
    nonce: loginState.nonce,
    expiresAt: loginState.expiresAt,
    ttl: loginState.expiresAt,
  };
}

export function loginStateFromItem(item: Item): LoginStateRecord {
  return {
    app: oneOf(item, 'app', LOGIN_APPS),
    codeVerifier: text(item, 'codeVerifier'),
    nonce: text(item, 'nonce'),
    expiresAt: integer(item, 'expiresAt'),
  };
}

/** The item of a profile, with the index keys that sort the customer list by company name. */
export function profileItem(profile: CustomerProfile): Item {
  const item: Item = {
    ...profileKey(profile.customerId),
    type: 'customer',
    customerId: profile.customerId,
    companyName: profile.companyName,
    contactName: profile.contactName,
    email: profile.email,
    status: profile.status,
    sessionsValidAfter: profile.sessionsValidAfter,
    cognitoSub: profile.cognitoSub,
    createdAt: profile.createdAt,
    updatedAt: profile.updatedAt,
    ...customerIndexKeys(profile.companyName, profile.customerId),
  };
  if (profile.phone !== undefined) item.phone = profile.phone;
  return item;
}

export function profileFromItem(item: Item): CustomerProfile {
  const profile: CustomerProfile = {
    customerId: text(item, 'customerId'),
    companyName: text(item, 'companyName'),
    contactName: text(item, 'contactName'),
    email: text(item, 'email'),
    status: oneOf(item, 'status', CUSTOMER_STATES),
    sessionsValidAfter: integer(item, 'sessionsValidAfter'),
    cognitoSub: text(item, 'cognitoSub'),
    createdAt: text(item, 'createdAt'),
    updatedAt: text(item, 'updatedAt'),
  };
  const phone = optionalText(item, 'phone');
  if (phone !== undefined) profile.phone = phone;
  return profile;
}

/** The login link written with a new profile. */
export function loginLinkItem(profile: CustomerProfile): Item {
  return { ...loginLinkKey(profile.cognitoSub), customerId: profile.customerId, createdAt: profile.createdAt };
}

export function loginLinkFromItem(cognitoSub: string, item: Item): LoginLink {
  return { cognitoSub, customerId: text(item, 'customerId'), createdAt: text(item, 'createdAt') };
}

/**
 * The item of an administrator record, as the developer writes it by hand
 * (section 5.1). No function writes one; the in-memory store and the contract
 * tests use it to seed an administrator.
 */
export function adminItem(admin: AdminRecord): Item {
  return {
    ...adminKey(admin.sub),
    status: admin.status,
    sessionsValidAfter: admin.sessionsValidAfter,
    createdAt: admin.createdAt,
  };
}

export function adminFromItem(sub: string, item: Item): AdminRecord {
  return {
    sub,
    status: oneOf(item, 'status', ADMIN_STATES),
    sessionsValidAfter: integer(item, 'sessionsValidAfter'),
    createdAt: text(item, 'createdAt'),
  };
}

/** The item of a receipt. Its S3 key must be the one its two IDs make, or it throws. */
export function receiptItem(receipt: ReceiptRecord): Item {
  if (receipt.s3Key !== receiptObjectKey(receipt.customerId, receipt.receiptId)) {
    throw new TypeError('A receipt s3Key must be receipts/{customerId}/{receiptId}.pdf.');
  }
  return {
    ...receiptKey(receipt.customerId, receipt.receiptId),
    type: 'receipt',
    receiptId: receipt.receiptId,
    customerId: receipt.customerId,
    title: receipt.title,
    receiptDate: receipt.receiptDate,
    s3Key: receipt.s3Key,
    sizeBytes: receipt.sizeBytes,
    uploadedAt: receipt.uploadedAt,
    uploadedBy: receipt.uploadedBy,
  };
}

export function receiptFromItem(item: Item): ReceiptRecord {
  return {
    receiptId: text(item, 'receiptId'),
    customerId: text(item, 'customerId'),
    title: text(item, 'title'),
    receiptDate: text(item, 'receiptDate'),
    s3Key: text(item, 's3Key'),
    sizeBytes: integer(item, 'sizeBytes'),
    uploadedAt: text(item, 'uploadedAt'),
    uploadedBy: text(item, 'uploadedBy'),
  };
}

function descending(a: string, b: string): number {
  return a < b ? 1 : a > b ? -1 : 0;
}

/**
 * A customer's receipts in the order the API lists them: `receiptDate`
 * descending, then `uploadedAt` descending (section 3.1), then `receiptId`
 * ascending, so two receipts uploaded in the same millisecond still have one
 * order in both stores. Both dates are fixed-width, so comparing the strings
 * compares the dates. Returns a new array.
 */
export function sortReceipts(receipts: readonly ReceiptRecord[]): ReceiptRecord[] {
  return [...receipts].sort(
    (a, b) =>
      descending(a.receiptDate, b.receiptDate) ||
      descending(a.uploadedAt, b.uploadedAt) ||
      descending(b.receiptId, a.receiptId),
  );
}
