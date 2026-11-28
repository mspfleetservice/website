/**
 * The key builders write the documented keys (section 3.1), take only IDs and
 * never a ready-made key, and refuse any ID that could reach another item
 * type or another customer's partition. Session IDs and login states are
 * stored only as their hashes.
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  CUSTOMERS_INDEX,
  RECEIPT_SK_PREFIX,
  RECEIPTS_PREFIX,
  UUID_V4,
  adminKey,
  customerIndexKeys,
  customerPartition,
  isUuidV4,
  loginLinkKey,
  loginStateKey,
  newId,
  newToken,
  profileKey,
  receiptKey,
  receiptObjectKey,
  receiptObjectPrefix,
  sessionKey,
  sha256Hex,
} from '../../src/lib/keys.ts';

const customerId = '0b7f4a3e-2c1d-4e5f-8a9b-1c2d3e4f5a6b';
const otherCustomerId = '9d8c7b6a-5f4e-4d3c-b2a1-0f9e8d7c6b5a';
const receiptId = '3c2b1a09-8f7e-4d6c-9b5a-4e3d2c1b0a99';
const sub = '94c8f4e8-4031-70a7-ab6d-11e8c1b2a3f4';

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');

/** IDs that are not a lowercase UUID v4, including ones that try to name a key. */
const badIds = [
  '',
  'not-a-uuid',
  '0B7F4A3E-2C1D-4E5F-8A9B-1C2D3E4F5A6B',
  '0b7f4a3e-2c1d-1e5f-8a9b-1c2d3e4f5a6b',
  '0b7f4a3e-2c1d-4e5f-7a9b-1c2d3e4f5a6b',
  `${customerId} `,
  `${customerId}#`,
  `CUSTOMER#${customerId}`,
  `${customerId}/../${otherCustomerId}`,
  `${customerId}\n`,
];

describe('the UUID v4 pattern', () => {
  it('is the one in section 4.1', () => {
    expect(UUID_V4.source).toBe('^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$');
  });

  it('accepts lowercase v4 IDs of every variant', () => {
    for (const variant of ['8', '9', 'a', 'b']) expect(isUuidV4(`0b7f4a3e-2c1d-4e5f-${variant}a9b-1c2d3e4f5a6b`)).toBe(true);
  });

  it.each(badIds)('refuses %j', (value) => {
    expect(isUuidV4(value)).toBe(false);
  });

  it('refuses anything that is not a string', () => {
    for (const value of [undefined, null, 1, {}, [customerId]]) expect(isUuidV4(value)).toBe(false);
  });
});

describe('the table keys', () => {
  it('builds the profile key', () => {
    expect(profileKey(customerId)).toEqual({ pk: `CUSTOMER#${customerId}`, sk: 'PROFILE' });
    expect(customerPartition(customerId)).toBe(`CUSTOMER#${customerId}`);
  });

  it('builds a receipt key in the customer partition', () => {
    expect(receiptKey(customerId, receiptId)).toEqual({ pk: `CUSTOMER#${customerId}`, sk: `RECEIPT#${receiptId}` });
    expect(RECEIPT_SK_PREFIX).toBe('RECEIPT#');
  });

  it('builds the admin and login keys from a sub', () => {
    expect(adminKey(sub)).toEqual({ pk: `ADMIN#${sub}`, sk: 'ADMIN' });
    expect(loginLinkKey(sub)).toEqual({ pk: `LOGIN#${sub}`, sk: 'LOGIN' });
  });

  it('does not hold a sub to the UUID format, because Cognito does not promise one', () => {
    expect(adminKey('us-east-1:abc_DEF.123')).toEqual({ pk: 'ADMIN#us-east-1:abc_DEF.123', sk: 'ADMIN' });
  });

  it('keys a session and a login state by the SHA-256 of their value, never the value', () => {
    const sessionId = newToken();
    const state = newToken();
    expect(sessionKey(sessionId)).toEqual({ pk: `SESSION#${sha256(sessionId)}`, sk: 'SESSION' });
    expect(loginStateKey(state)).toEqual({ pk: `LOGINSTATE#${sha256(state)}`, sk: 'LOGINSTATE' });
    expect(JSON.stringify(sessionKey(sessionId))).not.toContain(sessionId);
    expect(JSON.stringify(loginStateKey(state))).not.toContain(state);
  });

  it('builds the index keys, lowercasing the company name so the list sorts by it', () => {
    expect(customerIndexKeys('Alder Freight LLC', customerId)).toEqual({
      gsi1pk: 'CUSTOMERS',
      gsi1sk: `alder freight llc#${customerId}`,
    });
    expect(CUSTOMERS_INDEX).toEqual({ name: 'gsi1', partition: 'CUSTOMERS' });
    expect(Object.isFrozen(CUSTOMERS_INDEX)).toBe(true);
  });
});

describe('the receipt object keys', () => {
  it('puts each file under receipts/{customerId}/', () => {
    expect(receiptObjectPrefix(customerId)).toBe(`receipts/${customerId}/`);
    expect(receiptObjectKey(customerId, receiptId)).toBe(`receipts/${customerId}/${receiptId}.pdf`);
    expect(RECEIPTS_PREFIX).toBe('receipts/');
  });
});

describe('no builder takes a key from input', () => {
  const idBuilders: [string, (id: string) => unknown][] = [
    ['customerPartition', customerPartition],
    ['profileKey', profileKey],
    ['receiptKey (customer)', (id) => receiptKey(id, receiptId)],
    ['receiptKey (receipt)', (id) => receiptKey(customerId, id)],
    ['customerIndexKeys', (id) => customerIndexKeys('Alder Freight', id)],
    ['receiptObjectPrefix', receiptObjectPrefix],
    ['receiptObjectKey (customer)', (id) => receiptObjectKey(id, receiptId)],
    ['receiptObjectKey (receipt)', (id) => receiptObjectKey(customerId, id)],
  ];

  for (const [name, build] of idBuilders) {
    it(`${name} refuses every ID that is not a UUID v4`, () => {
      for (const id of badIds) expect(() => build(id), JSON.stringify(id)).toThrow(TypeError);
    });
  }

  it.each([
    ['an empty sub', ''],
    ['a sub with the key separator', `${sub}#PROFILE`],
    ['a ready-made key', `ADMIN#${sub}`],
    ['a sub with a space', 'a b'],
    ['a sub with a line break', `${sub}\n`],
    ['a sub with a control character', `${sub}\u0000`],
  ])('adminKey and loginLinkKey refuse %s', (_what, value) => {
    expect(() => adminKey(value)).toThrow(TypeError);
    expect(() => loginLinkKey(value)).toThrow(TypeError);
  });

  it('refuses a sub that is not a string', () => {
    expect(() => adminKey(42 as unknown as string)).toThrow(TypeError);
  });

  it('refuses an empty or missing session ID or state', () => {
    expect(() => sessionKey('')).toThrow(TypeError);
    expect(() => loginStateKey('')).toThrow(TypeError);
    expect(() => sessionKey(undefined as unknown as string)).toThrow(TypeError);
  });
});

describe('the IDs the server makes', () => {
  it('makes customer and receipt IDs as UUID v4, a new one each time', () => {
    const ids = new Set(Array.from({ length: 50 }, newId));
    expect(ids.size).toBe(50);
    for (const id of ids) expect(isUuidV4(id)).toBe(true);
  });

  it('makes session IDs and states of 32 random bytes in base64url', () => {
    const tokens = new Set(Array.from({ length: 50 }, newToken));
    expect(tokens.size).toBe(50);
    for (const token of tokens) {
      expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(Buffer.from(token, 'base64url')).toHaveLength(32);
    }
  });

  it('hashes with SHA-256 in lowercase hexadecimal', () => {
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});
