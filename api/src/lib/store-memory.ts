/**
 * The in-memory store: the same Store as the DynamoDB one, held in a Map, for
 * the handler and authorization tests (section 9.2 of the specification). The
 * contract tests run one suite against both stores, so this one keeps the
 * table's own rules:
 *
 * - items are the same items, built and read by the shared mapping in
 *   store.ts, and copied in and out, so a caller cannot change a stored item
 *   by changing an object it passed or got back;
 * - the same conditions: create-only puts, updates that need the item, the
 *   single use of a login state, and one atomic transaction per new customer;
 * - expired items stay until they are deleted, as they do before DynamoDB's
 *   background TTL deletion reaches them (section 3.1), so the code's own
 *   `expiresAt` checks are what the tests exercise;
 * - Query order: sort keys in the order of their UTF-8 bytes
 *   (https://docs.aws.amazon.com/amazondynamodb/latest/APIReference/API_Query.html).
 *
 * For the tests it also records every call with a copy of its arguments,
 * lists the calls that wrote, can make the next call of a method fail, seeds
 * administrator records (which no method writes) and shows a copy of every
 * item without recording a call.
 */
import { isoUtc } from './clock.ts';
import {
  CUSTOMERS_INDEX,
  RECEIPT_SK_PREFIX,
  adminKey,
  customerPartition,
  loginLinkKey,
  loginStateKey,
  profileKey,
  receiptKey,
  sessionKey,
  type ItemKey,
} from './keys.ts';
import {
  ItemExistsError,
  ItemMissingError,
  STORE_WRITE_METHODS,
  adminFromItem,
  adminItem,
  loginLinkFromItem,
  loginLinkItem,
  loginStateFromItem,
  loginStateItem,
  profileFromItem,
  profileItem,
  receiptFromItem,
  receiptItem,
  sessionFromItem,
  sessionItem,
  sortReceipts,
  type AdminRecord,
  type CustomerProfile,
  type Item,
  type LoginLink,
  type LoginStateRecord,
  type ReceiptRecord,
  type SessionRecord,
  type Store,
  type StoreMethod,
} from './store.ts';

/** One recorded call: the method and a copy of its arguments. */
export interface StoreCall {
  readonly method: StoreMethod;
  readonly args: readonly unknown[];
}

/** Compares two strings by their UTF-8 bytes, as DynamoDB orders string keys. */
export function compareUtf8(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

function slot(key: ItemKey): string {
  return JSON.stringify([key.pk, key.sk]);
}

export class MemoryStore implements Store {
  readonly #items = new Map<string, Item>();
  readonly #failures = new Map<StoreMethod, Error[]>();
  readonly #calls: StoreCall[] = [];

  /** Every call so far, oldest first. */
  get calls(): readonly StoreCall[] {
    return [...this.#calls];
  }

  /** The calls so far that wrote to the table (STORE_WRITE_METHODS). */
  writeCalls(): StoreCall[] {
    return this.#calls.filter((call) => STORE_WRITE_METHODS.has(call.method));
  }

  /** Forgets the recorded calls, for example after seeding. */
  clearCalls(): void {
    this.#calls.length = 0;
  }

  /** Makes the next call of `method` reject with `error` after it is recorded, changing nothing. Queued failures are used in order. */
  failNext(method: StoreMethod, error: Error): void {
    const queue = this.#failures.get(method) ?? [];
    queue.push(error);
    this.#failures.set(method, queue);
  }

  /** Writes an administrator record, as the developer does by hand (section 5.1). Not recorded. */
  seedAdmin(admin: AdminRecord): void {
    this.#write(adminItem(admin));
  }

  /** A copy of every item, ordered by `pk` and then `sk`. Not recorded. */
  snapshot(): Item[] {
    return [...this.#items.values()]
      .sort((a, b) => compareUtf8(a.pk as string, b.pk as string) || compareUtf8(a.sk as string, b.sk as string))
      .map((item) => structuredClone(item));
  }

  #enter(method: StoreMethod, args: unknown[]): void {
    this.#calls.push({ method, args: structuredClone(args) });
    const failure = this.#failures.get(method)?.shift();
    if (failure !== undefined) throw failure;
  }

  #read(key: ItemKey): Item | undefined {
    const item = this.#items.get(slot(key));
    return item === undefined ? undefined : structuredClone(item);
  }

  #write(item: Item): void {
    this.#items.set(slot({ pk: item.pk as string, sk: item.sk as string }), structuredClone(item));
  }

  #has(key: ItemKey): boolean {
    return this.#items.has(slot(key));
  }

  #putNew(item: Item): void {
    if (this.#has({ pk: item.pk as string, sk: item.sk as string })) throw new ItemExistsError();
    this.#write(item);
  }

  #update(key: ItemKey, changes: Item): void {
    const item = this.#read(key);
    if (item === undefined) throw new ItemMissingError();
    this.#write({ ...item, ...changes });
  }

  #remove(key: ItemKey): Item | undefined {
    const item = this.#read(key);
    this.#items.delete(slot(key));
    return item;
  }

  async putSession(sessionId: string, session: SessionRecord): Promise<void> {
    this.#enter('putSession', [sessionId, session]);
    this.#putNew(sessionItem(sessionId, session));
  }

  async getSession(sessionId: string): Promise<SessionRecord | undefined> {
    this.#enter('getSession', [sessionId]);
    const item = this.#read(sessionKey(sessionId));
    return item === undefined ? undefined : sessionFromItem(item);
  }

  async touchSession(sessionId: string, lastSeenAt: number): Promise<void> {
    this.#enter('touchSession', [sessionId, lastSeenAt]);
    this.#update(sessionKey(sessionId), { lastSeenAt });
  }

  async deleteSession(sessionId: string): Promise<SessionRecord | undefined> {
    this.#enter('deleteSession', [sessionId]);
    const item = this.#remove(sessionKey(sessionId));
    return item === undefined ? undefined : sessionFromItem(item);
  }

  async putLoginState(state: string, loginState: LoginStateRecord): Promise<void> {
    this.#enter('putLoginState', [state, loginState]);
    this.#putNew(loginStateItem(state, loginState));
  }

  async takeLoginState(state: string): Promise<LoginStateRecord | undefined> {
    this.#enter('takeLoginState', [state]);
    const item = this.#remove(loginStateKey(state));
    return item === undefined ? undefined : loginStateFromItem(item);
  }

  async getLoginLink(cognitoSub: string): Promise<LoginLink | undefined> {
    this.#enter('getLoginLink', [cognitoSub]);
    const item = this.#read(loginLinkKey(cognitoSub));
    return item === undefined ? undefined : loginLinkFromItem(cognitoSub, item);
  }

  async getCustomer(customerId: string): Promise<CustomerProfile | undefined> {
    this.#enter('getCustomer', [customerId]);
    const item = this.#read(profileKey(customerId));
    return item === undefined ? undefined : profileFromItem(item);
  }

  async listCustomers(): Promise<CustomerProfile[]> {
    this.#enter('listCustomers', []);
    return [...this.#items.values()]
      .filter((item) => item.gsi1pk === CUSTOMERS_INDEX.partition)
      .sort((a, b) => compareUtf8(a.gsi1sk as string, b.gsi1sk as string))
      .map((item) => profileFromItem(structuredClone(item)));
  }

  async createCustomer(profile: CustomerProfile): Promise<void> {
    this.#enter('createCustomer', [profile]);
    const items = [profileItem(profile), loginLinkItem(profile)];
    // One transaction: both conditions are checked before either item is written.
    if (items.some((item) => this.#has({ pk: item.pk as string, sk: item.sk as string }))) throw new ItemExistsError();
    for (const item of items) this.#write(item);
  }

  async disableCustomer(customerId: string, nowMs: number): Promise<void> {
    this.#enter('disableCustomer', [customerId, nowMs]);
    this.#update(profileKey(customerId), { status: 'disabled', sessionsValidAfter: nowMs, updatedAt: isoUtc(nowMs) });
  }

  async enableCustomer(customerId: string, nowMs: number): Promise<void> {
    this.#enter('enableCustomer', [customerId, nowMs]);
    this.#update(profileKey(customerId), { status: 'active', updatedAt: isoUtc(nowMs) });
  }

  async getAdmin(cognitoSub: string): Promise<AdminRecord | undefined> {
    this.#enter('getAdmin', [cognitoSub]);
    const item = this.#read(adminKey(cognitoSub));
    return item === undefined ? undefined : adminFromItem(cognitoSub, item);
  }

  async listReceipts(customerId: string): Promise<ReceiptRecord[]> {
    this.#enter('listReceipts', [customerId]);
    const pk = customerPartition(customerId);
    const receipts = [...this.#items.values()]
      .filter((item) => item.pk === pk && (item.sk as string).startsWith(RECEIPT_SK_PREFIX))
      .map((item) => receiptFromItem(structuredClone(item)));
    return sortReceipts(receipts);
  }

  async getReceipt(customerId: string, receiptId: string): Promise<ReceiptRecord | undefined> {
    this.#enter('getReceipt', [customerId, receiptId]);
    const item = this.#read(receiptKey(customerId, receiptId));
    return item === undefined ? undefined : receiptFromItem(item);
  }

  async putReceipt(receipt: ReceiptRecord): Promise<void> {
    this.#enter('putReceipt', [receipt]);
    this.#putNew(receiptItem(receipt));
  }

  async deleteReceipt(customerId: string, receiptId: string): Promise<void> {
    this.#enter('deleteReceipt', [customerId, receiptId]);
    this.#remove(receiptKey(customerId, receiptId));
  }
}
