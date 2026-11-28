/**
 * The store contract (section 9.2 of the specification): one suite that every
 * Store must pass, run against the in-memory store and against DynamoDB
 * local, so the fake the handler tests use cannot drift from the real table.
 * The unit test of the in-memory store runs it too, so it also runs where
 * DynamoDB local does not.
 *
 * Each test gets an empty table of its own. Sample data uses invented
 * companies and people.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isoUtc } from '../../src/lib/clock.ts';
import { newId, newToken, receiptObjectKey, sha256Hex } from '../../src/lib/keys.ts';
import { MemoryStore } from '../../src/lib/store-memory.ts';
import {
  ItemExistsError,
  ItemMissingError,
  newCustomerProfile,
  newReceiptRecord,
  type AdminRecord,
  type CustomerProfile,
  type CustomerSessionRecord,
  type AdminSessionRecord,
  type Item,
  type LoginStateRecord,
  type ReceiptRecord,
  type Store,
} from '../../src/lib/store.ts';

/** A store under test, with what the suite needs around it. */
export interface ContractTarget {
  readonly store: Store;
  /** Writes an administrator record the way the developer does by hand; no store method writes one. */
  seedAdmin(admin: AdminRecord): Promise<void>;
  /** Every item of the table, read without the store. */
  items(): Promise<Item[]>;
  /** Removes the table and frees what the target holds. */
  dispose(): Promise<void>;
}

/** The in-memory store as a contract target. */
export function memoryTarget(): ContractTarget {
  const store = new MemoryStore();
  return {
    store,
    seedAdmin: async (admin) => store.seedAdmin(admin),
    items: async () => store.snapshot(),
    dispose: async () => undefined,
  };
}

const HOOK_TIMEOUT_MS = 30_000;

/** A moment to build sample data around, in epoch milliseconds. */
const T0 = Date.UTC(2030, 4, 6, 15, 30, 0, 250);

function sampleProfile(overrides: Partial<CustomerProfile> = {}): CustomerProfile {
  return {
    ...newCustomerProfile(
      {
        customerId: newId(),
        companyName: 'Quarry Lane Logistics',
        contactName: 'Rowan Example',
        email: 'rowan@example.com',
        phone: '+1 (555) 010-4477',
        cognitoSub: newId(),
      },
      T0,
    ),
    ...overrides,
  };
}

function sampleReceipt(customerId: string, overrides: Partial<Omit<ReceiptRecord, 's3Key'>> = {}): ReceiptRecord {
  const receiptId = overrides.receiptId ?? newId();
  const record = newReceiptRecord(
    {
      receiptId,
      customerId,
      title: 'Brake service, unit 12',
      receiptDate: '2030-05-01',
      sizeBytes: 182_044,
      uploadedBy: newId(),
    },
    T0,
  );
  return { ...record, ...overrides, s3Key: receiptObjectKey(customerId, receiptId) };
}

function customerSession(customerId: string, overrides: Partial<CustomerSessionRecord> = {}): CustomerSessionRecord {
  return {
    role: 'customer',
    sub: newId(),
    customerId,
    createdAtMs: T0,
    lastSeenAt: T0,
    expiresAt: Math.floor(T0 / 1000) + 28_800,
    ...overrides,
  };
}

function adminSession(overrides: Partial<AdminSessionRecord> = {}): AdminSessionRecord {
  return {
    role: 'admin',
    sub: newId(),
    email: 'sasha.sample@example.com',
    createdAtMs: T0,
    lastSeenAt: T0,
    expiresAt: Math.floor(T0 / 1000) + 28_800,
    ...overrides,
  };
}

function loginState(overrides: Partial<LoginStateRecord> = {}): LoginStateRecord {
  return {
    app: 'customer',
    codeVerifier: newToken(),
    nonce: newToken(),
    expiresAt: Math.floor(T0 / 1000) + 600,
    ...overrides,
  };
}

/** Runs the whole contract against the stores `makeTarget` makes, one per test. */
export function describeStoreContract(name: string, makeTarget: () => Promise<ContractTarget>): void {
  describe(`the store contract: ${name}`, () => {
    let target: ContractTarget;
    let store: Store;

    // Making and removing a DynamoDB local table can take longer than a hook's default 10 seconds.
    beforeEach(async () => {
      target = await makeTarget();
      store = target.store;
    }, HOOK_TIMEOUT_MS);

    afterEach(async () => {
      await target.dispose();
    }, HOOK_TIMEOUT_MS);

    describe('sessions', () => {
      it('puts and gets a customer session and an administrator session', async () => {
        const customer = customerSession(newId());
        const admin = adminSession();
        const customerId = newToken();
        const adminId = newToken();
        await store.putSession(customerId, customer);
        await store.putSession(adminId, admin);
        expect(await store.getSession(customerId)).toEqual(customer);
        expect(await store.getSession(adminId)).toEqual(admin);
      });

      it('stores only the hash of a session ID, with the expiry as the TTL', async () => {
        const id = newToken();
        const session = customerSession(newId());
        await store.putSession(id, session);
        const items = await target.items();
        expect(items).toEqual([
          {
            pk: `SESSION#${sha256Hex(id)}`,
            sk: 'SESSION',
            role: 'customer',
            sub: session.sub,
            customerId: session.customerId,
            createdAtMs: session.createdAtMs,
            lastSeenAt: session.lastSeenAt,
            expiresAt: session.expiresAt,
            ttl: session.expiresAt,
          },
        ]);
        expect(JSON.stringify(items)).not.toContain(id);
      });

      it('answers undefined for a session ID it does not hold', async () => {
        await store.putSession(newToken(), adminSession());
        expect(await store.getSession(newToken())).toBeUndefined();
      });

      it('never puts a session over an existing one', async () => {
        const id = newToken();
        const first = adminSession();
        await store.putSession(id, first);
        await expect(store.putSession(id, adminSession({ email: 'other@example.com' }))).rejects.toBeInstanceOf(ItemExistsError);
        expect(await store.getSession(id)).toEqual(first);
      });

      it('touches lastSeenAt and nothing else', async () => {
        const id = newToken();
        const session = customerSession(newId());
        await store.putSession(id, session);
        await store.touchSession(id, T0 + 300_001);
        expect(await store.getSession(id)).toEqual({ ...session, lastSeenAt: T0 + 300_001 });
      });

      it('refuses to touch a session it does not hold, and makes no item', async () => {
        await expect(store.touchSession(newToken(), T0)).rejects.toBeInstanceOf(ItemMissingError);
        expect(await target.items()).toEqual([]);
      });

      it('deletes a session once and answers it', async () => {
        const id = newToken();
        const session = adminSession();
        await store.putSession(id, session);
        expect(await store.deleteSession(id)).toEqual(session);
        expect(await store.getSession(id)).toBeUndefined();
        expect(await store.deleteSession(id)).toBeUndefined();
        expect(await target.items()).toEqual([]);
      });

      it('keeps an expired session until it is deleted, so the code checks expiresAt itself', async () => {
        const id = newToken();
        const session = customerSession(newId(), { expiresAt: 1, lastSeenAt: 1000, createdAtMs: 1000 });
        await store.putSession(id, session);
        expect(await store.getSession(id)).toEqual(session);
      });
    });

    describe('login states', () => {
      it('gives a login state out once', async () => {
        const state = newToken();
        const record = loginState({ app: 'admin' });
        await store.putLoginState(state, record);
        expect(await store.takeLoginState(state)).toEqual(record);
        expect(await store.takeLoginState(state)).toBeUndefined();
        expect(await target.items()).toEqual([]);
      });

      it('answers undefined for a state it does not hold', async () => {
        await store.putLoginState(newToken(), loginState());
        expect(await store.takeLoginState(newToken())).toBeUndefined();
        expect(await target.items()).toHaveLength(1);
      });

      it('stores only the hash of a state, with the expiry as the TTL', async () => {
        const state = newToken();
        const record = loginState();
        await store.putLoginState(state, record);
        const items = await target.items();
        expect(items).toEqual([
          {
            pk: `LOGINSTATE#${sha256Hex(state)}`,
            sk: 'LOGINSTATE',
            app: 'customer',
            codeVerifier: record.codeVerifier,
            nonce: record.nonce,
            expiresAt: record.expiresAt,
            ttl: record.expiresAt,
          },
        ]);
        expect(JSON.stringify(items)).not.toContain(state);
      });

      it('never puts a login state over an existing one', async () => {
        const state = newToken();
        const first = loginState();
        await store.putLoginState(state, first);
        await expect(store.putLoginState(state, loginState({ app: 'admin' }))).rejects.toBeInstanceOf(ItemExistsError);
        expect(await store.takeLoginState(state)).toEqual(first);
      });
    });

    describe('customers', () => {
      it('creates a customer with its login link', async () => {
        const profile = sampleProfile();
        await store.createCustomer(profile);
        expect(await store.getCustomer(profile.customerId)).toEqual(profile);
        expect(await store.getLoginLink(profile.cognitoSub)).toEqual({
          cognitoSub: profile.cognitoSub,
          customerId: profile.customerId,
          createdAt: profile.createdAt,
        });
        const items = await target.items();
        expect(items).toHaveLength(2);
        expect(items).toContainEqual({
          pk: `CUSTOMER#${profile.customerId}`,
          sk: 'PROFILE',
          type: 'customer',
          customerId: profile.customerId,
          companyName: 'Quarry Lane Logistics',
          contactName: 'Rowan Example',
          email: 'rowan@example.com',
          phone: '+1 (555) 010-4477',
          status: 'active',
          sessionsValidAfter: 0,
          cognitoSub: profile.cognitoSub,
          createdAt: isoUtc(T0),
          updatedAt: isoUtc(T0),
          gsi1pk: 'CUSTOMERS',
          gsi1sk: `quarry lane logistics#${profile.customerId}`,
        });
        expect(items).toContainEqual({
          pk: `LOGIN#${profile.cognitoSub}`,
          sk: 'LOGIN',
          customerId: profile.customerId,
          createdAt: isoUtc(T0),
        });
      });

      it('keeps an absent phone absent', async () => {
        const { phone: _phone, ...withoutPhone } = sampleProfile();
        await store.createCustomer(withoutPhone);
        const stored = await store.getCustomer(withoutPhone.customerId);
        expect(stored).toEqual(withoutPhone);
        expect(stored).not.toHaveProperty('phone');
      });

      it('refuses a second profile with the same customer ID and writes neither item', async () => {
        const first = sampleProfile();
        await store.createCustomer(first);
        const second = sampleProfile({ customerId: first.customerId, companyName: 'Birch Hollow Transport' });
        await expect(store.createCustomer(second)).rejects.toBeInstanceOf(ItemExistsError);
        expect(await store.getCustomer(first.customerId)).toEqual(first);
        expect(await store.getLoginLink(second.cognitoSub)).toBeUndefined();
        expect(await target.items()).toHaveLength(2);
      });

      it('refuses a second customer for a login that is already linked and writes neither item', async () => {
        const first = sampleProfile();
        await store.createCustomer(first);
        const second = sampleProfile({ cognitoSub: first.cognitoSub });
        await expect(store.createCustomer(second)).rejects.toBeInstanceOf(ItemExistsError);
        expect(await store.getCustomer(second.customerId)).toBeUndefined();
        expect((await store.getLoginLink(first.cognitoSub))?.customerId).toBe(first.customerId);
        expect(await target.items()).toHaveLength(2);
      });

      it('answers undefined for a customer and a login link it does not hold', async () => {
        await store.createCustomer(sampleProfile());
        expect(await store.getCustomer(newId())).toBeUndefined();
        expect(await store.getLoginLink(newId())).toBeUndefined();
      });

      it('lists every customer, and only customers, by company name in lowercase, in UTF-8 byte order', async () => {
        // UTF-8 puts U+FF5A (fullwidth z) before U+1F69A; JavaScript's own string order puts them the other way.
        const names = ['\u{1F69A} Rocket Couriers', 'Quarry Lane Logistics', 'Ｚenith Fleet', 'birch Hollow Transport'];
        const profiles = names.map((companyName) => sampleProfile({ companyName }));
        for (const profile of profiles) await store.createCustomer(profile);
        await store.putReceipt(sampleReceipt(profiles[0].customerId));
        await store.putSession(newToken(), customerSession(profiles[0].customerId));
        // The index is eventually consistent (section 3.1), so the list may need a moment.
        await vi.waitFor(async () => expect(await store.listCustomers()).toHaveLength(4), { timeout: 5000, interval: 100 });
        const listed = await store.listCustomers();
        expect(listed.map((profile) => profile.companyName)).toEqual([
          'birch Hollow Transport',
          'Quarry Lane Logistics',
          'Ｚenith Fleet',
          '\u{1F69A} Rocket Couriers',
        ]);
        expect(listed).toContainEqual(profiles[1]);
      });

      it('lists no customers when there are none', async () => {
        await store.putSession(newToken(), adminSession());
        expect(await store.listCustomers()).toEqual([]);
      });

      it('turns a login off, sessions made until then with it, and on again, keeping that moment', async () => {
        const profile = sampleProfile();
        await store.createCustomer(profile);
        await store.disableCustomer(profile.customerId, T0 + 60_000);
        expect(await store.getCustomer(profile.customerId)).toEqual({
          ...profile,
          status: 'disabled',
          sessionsValidAfter: T0 + 60_000,
          updatedAt: isoUtc(T0 + 60_000),
        });
        await store.disableCustomer(profile.customerId, T0 + 90_000);
        expect((await store.getCustomer(profile.customerId))?.sessionsValidAfter).toBe(T0 + 90_000);
        await store.enableCustomer(profile.customerId, T0 + 120_000);
        expect(await store.getCustomer(profile.customerId)).toEqual({
          ...profile,
          status: 'active',
          sessionsValidAfter: T0 + 90_000,
          updatedAt: isoUtc(T0 + 120_000),
        });
      });

      it('refuses to turn off or on a customer it does not hold, and makes no item', async () => {
        await expect(store.disableCustomer(newId(), T0)).rejects.toBeInstanceOf(ItemMissingError);
        await expect(store.enableCustomer(newId(), T0)).rejects.toBeInstanceOf(ItemMissingError);
        expect(await target.items()).toEqual([]);
      });
    });

    describe('administrators', () => {
      it('reads an administrator record written by hand', async () => {
        const admin: AdminRecord = { sub: newId(), status: 'active', sessionsValidAfter: 0, createdAt: isoUtc(T0) };
        await target.seedAdmin(admin);
        await target.seedAdmin({ sub: newId(), status: 'disabled', sessionsValidAfter: T0, createdAt: isoUtc(T0) });
        expect(await store.getAdmin(admin.sub)).toEqual(admin);
        expect(await store.getAdmin(newId())).toBeUndefined();
      });
    });

    describe('receipts', () => {
      it("puts and gets a receipt in its customer's partition", async () => {
        const customerId = newId();
        const receipt = sampleReceipt(customerId);
        await store.putReceipt(receipt);
        expect(await store.getReceipt(customerId, receipt.receiptId)).toEqual(receipt);
        expect(await target.items()).toEqual([
          {
            pk: `CUSTOMER#${customerId}`,
            sk: `RECEIPT#${receipt.receiptId}`,
            type: 'receipt',
            receiptId: receipt.receiptId,
            customerId,
            title: 'Brake service, unit 12',
            receiptDate: '2030-05-01',
            s3Key: `receipts/${customerId}/${receipt.receiptId}.pdf`,
            sizeBytes: 182_044,
            uploadedAt: isoUtc(T0),
            uploadedBy: receipt.uploadedBy,
          },
        ]);
      });

      it("does not find a receipt in another customer's partition", async () => {
        const owner = newId();
        const receipt = sampleReceipt(owner);
        await store.putReceipt(receipt);
        expect(await store.getReceipt(newId(), receipt.receiptId)).toBeUndefined();
      });

      it('never puts a receipt over an existing one', async () => {
        const customerId = newId();
        const receipt = sampleReceipt(customerId);
        await store.putReceipt(receipt);
        await expect(store.putReceipt({ ...receipt, title: 'Replaced' })).rejects.toBeInstanceOf(ItemExistsError);
        expect(await store.getReceipt(customerId, receipt.receiptId)).toEqual(receipt);
      });

      it('refuses a receipt whose S3 key is not the one its IDs make, and writes nothing', async () => {
        const customerId = newId();
        const receipt = sampleReceipt(customerId);
        const foreign = { ...receipt, s3Key: receiptObjectKey(newId(), receipt.receiptId) };
        await expect(store.putReceipt(foreign)).rejects.toBeInstanceOf(TypeError);
        expect(await target.items()).toEqual([]);
      });

      it("lists only the customer's receipts, newest receipt date first, then newest upload, then by ID", async () => {
        const customerId = newId();
        const profile = sampleProfile({ customerId });
        await store.createCustomer(profile);
        const [lowId, highId] = [newId(), newId()].sort();
        const receipts = [
          sampleReceipt(customerId, { receiptDate: '2030-04-30', uploadedAt: isoUtc(T0 + 5000) }),
          sampleReceipt(customerId, { receiptDate: '2030-05-02', uploadedAt: isoUtc(T0) }),
          sampleReceipt(customerId, { receiptId: highId, receiptDate: '2030-05-01', uploadedAt: isoUtc(T0 + 1000) }),
          sampleReceipt(customerId, { receiptId: lowId, receiptDate: '2030-05-01', uploadedAt: isoUtc(T0 + 1000) }),
          sampleReceipt(customerId, { receiptDate: '2030-05-01', uploadedAt: isoUtc(T0 + 2000) }),
        ];
        for (const receipt of receipts) await store.putReceipt(receipt);
        await store.putReceipt(sampleReceipt(newId()));
        expect(await store.listReceipts(customerId)).toEqual([receipts[1], receipts[4], receipts[3], receipts[2], receipts[0]]);
      });

      it('lists no receipts for a customer that has none', async () => {
        const profile = sampleProfile();
        await store.createCustomer(profile);
        await store.putReceipt(sampleReceipt(newId()));
        expect(await store.listReceipts(profile.customerId)).toEqual([]);
      });

      it('deletes a receipt', async () => {
        const customerId = newId();
        const receipt = sampleReceipt(customerId);
        const kept = sampleReceipt(customerId);
        await store.putReceipt(receipt);
        await store.putReceipt(kept);
        await store.deleteReceipt(customerId, receipt.receiptId);
        expect(await store.getReceipt(customerId, receipt.receiptId)).toBeUndefined();
        expect(await store.listReceipts(customerId)).toEqual([kept]);
      });
    });
  });
}
