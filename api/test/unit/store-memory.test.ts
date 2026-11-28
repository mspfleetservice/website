import { describe, expect, it } from 'vitest';
import { isoUtc } from '../../src/lib/clock.ts';
import { newId, newToken } from '../../src/lib/keys.ts';
import { MemoryStore, compareUtf8 } from '../../src/lib/store-memory.ts';
import {
  ItemExistsError,
  STORE_METHODS,
  STORE_WRITE_METHODS,
  newCustomerProfile,
  type AdminRecord,
  type CustomerSessionRecord,
} from '../../src/lib/store.ts';
import { describeStoreContract, memoryTarget } from '../contract/suite.ts';

// The contract suite also runs here, so the in-memory store is held to it on
// every machine, DynamoDB local or not.
describeStoreContract('in memory', async () => memoryTarget());

const T0 = Date.UTC(2030, 0, 15, 9, 0, 0);

function session(overrides: Partial<CustomerSessionRecord> = {}): CustomerSessionRecord {
  return {
    role: 'customer',
    sub: newId(),
    customerId: newId(),
    createdAtMs: T0,
    lastSeenAt: T0,
    expiresAt: Math.floor(T0 / 1000) + 28_800,
    ...overrides,
  };
}

const admin: AdminRecord = { sub: newId(), status: 'active', sessionsValidAfter: 0, createdAt: isoUtc(T0) };

describe('compareUtf8', () => {
  it('orders strings by their UTF-8 bytes', () => {
    expect(compareUtf8('a', 'b')).toBeLessThan(0);
    expect(compareUtf8('b', 'a')).toBeGreaterThan(0);
    expect(compareUtf8('same', 'same')).toBe(0);
    expect(compareUtf8('ab', 'abc')).toBeLessThan(0);
    // JavaScript's own order, by UTF-16 code units, says the opposite for these two.
    expect('ｚ' < '\u{1F69A}').toBe(false);
    expect(compareUtf8('ｚ', '\u{1F69A}')).toBeLessThan(0);
  });
});

describe('MemoryStore', () => {
  it('records every call with a copy of its arguments, oldest first', async () => {
    const store = new MemoryStore();
    const id = newToken();
    const record = session();
    const asPassed = structuredClone(record);
    await store.putSession(id, record);
    record.sub = 'changed after the call';
    await store.getSession(id);
    await store.listCustomers();
    expect(store.calls).toEqual([
      { method: 'putSession', args: [id, asPassed] },
      { method: 'getSession', args: [id] },
      { method: 'listCustomers', args: [] },
    ]);
    expect((await store.getSession(id))?.sub).toBe(asPassed.sub);
  });

  it('answers a copy of the calls, which a caller cannot change', async () => {
    const store = new MemoryStore();
    await store.getAdmin(newId());
    const calls = store.calls as unknown[];
    calls.length = 0;
    expect(store.calls).toHaveLength(1);
  });

  it('lists the calls that wrote, and the write methods are the ones that change the table', async () => {
    const store = new MemoryStore();
    const id = newToken();
    await store.putSession(id, session());
    await store.getSession(id);
    await store.touchSession(id, T0 + 1);
    await store.getAdmin(newId());
    await store.deleteSession(id);
    expect(store.writeCalls().map((call) => call.method)).toEqual(['putSession', 'touchSession', 'deleteSession']);
    expect([...STORE_WRITE_METHODS].every((method) => STORE_METHODS.includes(method))).toBe(true);
    expect(STORE_METHODS.filter((method) => !STORE_WRITE_METHODS.has(method))).toEqual([
      'getSession',
      'getLoginLink',
      'getCustomer',
      'listCustomers',
      'getAdmin',
      'listReceipts',
      'getReceipt',
    ]);
  });

  it('forgets the recorded calls', async () => {
    const store = new MemoryStore();
    await store.putSession(newToken(), session());
    store.clearCalls();
    expect(store.calls).toEqual([]);
    expect(store.writeCalls()).toEqual([]);
  });

  it('makes the next call of a method fail after recording it, changing nothing, failures in order', async () => {
    const store = new MemoryStore();
    const first = new Error('first');
    const second = new Error('second');
    store.failNext('putSession', first);
    store.failNext('putSession', second);
    const id = newToken();
    await expect(store.putSession(id, session())).rejects.toBe(first);
    await expect(store.putSession(id, session())).rejects.toBe(second);
    expect(store.snapshot()).toEqual([]);
    await store.putSession(id, session());
    expect(store.snapshot()).toHaveLength(1);
    expect(store.calls.map((call) => call.method)).toEqual(['putSession', 'putSession', 'putSession']);
  });

  it('fails only the method it was told to', async () => {
    const store = new MemoryStore();
    store.failNext('deleteSession', new Error('down'));
    const id = newToken();
    await store.putSession(id, session());
    expect(await store.getSession(id)).toBeDefined();
    await expect(store.deleteSession(id)).rejects.toThrow('down');
    expect(await store.getSession(id)).toBeDefined();
  });

  it('seeds an administrator record without recording a call', async () => {
    const store = new MemoryStore();
    store.seedAdmin(admin);
    expect(store.calls).toEqual([]);
    expect(await store.getAdmin(admin.sub)).toEqual(admin);
    expect(store.snapshot()).toEqual([
      { pk: `ADMIN#${admin.sub}`, sk: 'ADMIN', status: 'active', sessionsValidAfter: 0, createdAt: isoUtc(T0) },
    ]);
  });

  it('shows a copy of every item, ordered by pk and then sk, without recording a call', async () => {
    const store = new MemoryStore();
    const customerId = newId();
    const profile = newCustomerProfile(
      { customerId, companyName: 'Fernwood Haulers', contactName: 'Jules Example', email: 'jules@example.com', cognitoSub: newId() },
      T0,
    );
    await store.createCustomer(profile);
    const receiptId = newId();
    await store.putReceipt({
      receiptId,
      customerId,
      title: 'Oil change',
      receiptDate: '2030-01-10',
      s3Key: `receipts/${customerId}/${receiptId}.pdf`,
      sizeBytes: 1200,
      uploadedAt: isoUtc(T0),
      uploadedBy: newId(),
    });
    store.seedAdmin(admin);
    store.clearCalls();
    const items = store.snapshot();
    expect(items.map((item) => [item.pk, item.sk])).toEqual([
      [`ADMIN#${admin.sub}`, 'ADMIN'],
      [`CUSTOMER#${customerId}`, 'PROFILE'],
      [`CUSTOMER#${customerId}`, `RECEIPT#${receiptId}`],
      [`LOGIN#${profile.cognitoSub}`, 'LOGIN'],
    ]);
    items[1].companyName = 'Changed';
    expect((await store.getCustomer(customerId))?.companyName).toBe('Fernwood Haulers');
    expect(store.calls.map((call) => call.method)).toEqual(['getCustomer']);
  });

  it('keeps stored items apart from the objects passed in and given out', async () => {
    const store = new MemoryStore();
    const profile = newCustomerProfile(
      { customerId: newId(), companyName: 'Ridgeway Movers', contactName: 'Pat Sample', email: 'pat@example.com', cognitoSub: newId() },
      T0,
    );
    await store.createCustomer(profile);
    profile.companyName = 'Changed after the call';
    const read = await store.getCustomer(profile.customerId);
    expect(read?.companyName).toBe('Ridgeway Movers');
    if (read !== undefined) read.status = 'disabled';
    expect((await store.getCustomer(profile.customerId))?.status).toBe('active');
    const [listed] = await store.listCustomers();
    listed.email = 'changed@example.com';
    expect((await store.getCustomer(profile.customerId))?.email).toBe('pat@example.com');
  });

  it('writes neither item of a customer whose login link exists', async () => {
    const store = new MemoryStore();
    const cognitoSub = newId();
    const first = newCustomerProfile(
      { customerId: newId(), companyName: 'Lakeshore Fleet', contactName: 'Ari Example', email: 'ari@example.com', cognitoSub },
      T0,
    );
    await store.createCustomer(first);
    const second = { ...first, customerId: newId() };
    await expect(store.createCustomer(second)).rejects.toBeInstanceOf(ItemExistsError);
    expect(store.snapshot()).toHaveLength(2);
    expect(await store.getCustomer(second.customerId)).toBeUndefined();
  });
});
