/**
 * The DynamoDB store with a fake `send` that records each command and gives
 * scripted answers (section 9.1 of the specification): no test opens a
 * network connection. The contract tests check the same methods against
 * DynamoDB local.
 */
import { ConditionalCheckFailedException, TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isoUtc } from '../../src/lib/clock.ts';
import { newId, newToken, receiptObjectKey, sha256Hex } from '../../src/lib/keys.ts';
import { DynamoDbStore, dynamoDbStore, type DocumentClient } from '../../src/lib/store-dynamodb.ts';
import {
  ItemExistsError,
  ItemMissingError,
  StoreDataError,
  adminItem,
  loginStateItem,
  newCustomerProfile,
  newReceiptRecord,
  profileItem,
  receiptItem,
  sessionItem,
  type AdminRecord,
  type AdminSessionRecord,
  type CustomerSessionRecord,
  type Item,
  type LoginStateRecord,
} from '../../src/lib/store.ts';

const TABLE = 'site-data';
const T0 = Date.UTC(2030, 2, 3, 18, 45, 10, 500);

type Answer = Record<string, unknown> | Error | string;

/** A document client whose `send` records each command and gives the next scripted answer; an Error or a string is thrown. */
function fake(...answers: Answer[]): { store: DynamoDbStore; sent: { input: Record<string, unknown> }[] } {
  const sent: { input: Record<string, unknown> }[] = [];
  const client = {
    send: async (command: { input: Record<string, unknown> }) => {
      sent.push(command);
      const answer = answers.shift() ?? {};
      if (typeof answer === 'string' || answer instanceof Error) throw answer;
      return answer;
    },
  };
  return { store: new DynamoDbStore({ client: client as unknown as DocumentClient, tableName: TABLE }), sent };
}

function conditionFailed(): ConditionalCheckFailedException {
  return new ConditionalCheckFailedException({ message: 'The conditional request failed', $metadata: {} });
}

function cancelled(codes?: string[]): TransactionCanceledException {
  return new TransactionCanceledException({
    message: 'Transaction cancelled',
    $metadata: {},
    ...(codes === undefined ? {} : { CancellationReasons: codes.map((Code) => ({ Code })) }),
  });
}

const customerId = newId();
const customerSession: CustomerSessionRecord = {
  role: 'customer',
  sub: newId(),
  customerId,
  createdAtMs: T0,
  lastSeenAt: T0 + 1000,
  expiresAt: Math.floor(T0 / 1000) + 28_800,
};
const adminSession: AdminSessionRecord = {
  role: 'admin',
  sub: newId(),
  email: 'casey.sample@example.com',
  createdAtMs: T0,
  lastSeenAt: T0,
  expiresAt: Math.floor(T0 / 1000) + 28_800,
};
const loginState: LoginStateRecord = {
  app: 'customer',
  codeVerifier: newToken(),
  nonce: newToken(),
  expiresAt: Math.floor(T0 / 1000) + 600,
};
const profile = newCustomerProfile(
  {
    customerId,
    companyName: 'Cedar Point Delivery',
    contactName: 'Morgan Example',
    email: 'morgan@example.com',
    phone: '+1 (555) 010-2288',
    cognitoSub: newId(),
  },
  T0,
);
const admin: AdminRecord = { sub: newId(), status: 'active', sessionsValidAfter: 0, createdAt: isoUtc(T0) };

function receipt(fields: { receiptDate?: string; uploadedAtMs?: number } = {}) {
  return newReceiptRecord(
    {
      receiptId: newId(),
      customerId,
      title: 'Tire rotation',
      receiptDate: fields.receiptDate ?? '2030-03-01',
      sizeBytes: 48_000,
      uploadedBy: admin.sub,
    },
    fields.uploadedAtMs ?? T0,
  );
}

describe('sessions', () => {
  it('puts a new session under the hash of its ID, only if there is none', async () => {
    const id = newToken();
    const { store, sent } = fake({});
    await store.putSession(id, customerSession);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toBeInstanceOf(PutCommand);
    expect(sent[0].input).toEqual({
      TableName: TABLE,
      Item: {
        pk: `SESSION#${sha256Hex(id)}`,
        sk: 'SESSION',
        role: 'customer',
        sub: customerSession.sub,
        customerId,
        createdAtMs: T0,
        lastSeenAt: T0 + 1000,
        expiresAt: customerSession.expiresAt,
        ttl: customerSession.expiresAt,
      },
      ConditionExpression: 'attribute_not_exists(pk)',
    });
    expect(JSON.stringify(sent[0].input)).not.toContain(id);
  });

  it('writes an administrator session with its email and no customer ID', async () => {
    const id = newToken();
    const { store, sent } = fake({});
    await store.putSession(id, adminSession);
    expect(sent[0].input.Item).toEqual(sessionItem(id, adminSession));
    expect(sent[0].input.Item).toMatchObject({ role: 'admin', email: 'casey.sample@example.com' });
    expect(sent[0].input.Item).not.toHaveProperty('customerId');
  });

  it('turns a failed condition into ItemExistsError and throws any other failure as it is', async () => {
    await expect(fake(conditionFailed()).store.putSession(newToken(), customerSession)).rejects.toBeInstanceOf(ItemExistsError);
    const outage = new Error('network down');
    await expect(fake(outage).store.putSession(newToken(), customerSession)).rejects.toBe(outage);
    await expect(fake('thrown text').store.putSession(newToken(), customerSession)).rejects.toBe('thrown text');
  });

  it('gets a session with a strongly consistent read', async () => {
    const id = newToken();
    const { store, sent } = fake({ Item: sessionItem(id, adminSession) }, {});
    expect(await store.getSession(id)).toEqual(adminSession);
    expect(await store.getSession(id)).toBeUndefined();
    expect(sent[0]).toBeInstanceOf(GetCommand);
    expect(sent[0].input).toEqual({ TableName: TABLE, Key: { pk: `SESSION#${sha256Hex(id)}`, sk: 'SESSION' }, ConsistentRead: true });
  });

  it('touches lastSeenAt of an existing session only', async () => {
    const id = newToken();
    const { store, sent } = fake({});
    await store.touchSession(id, T0 + 400_000);
    expect(sent[0]).toBeInstanceOf(UpdateCommand);
    expect(sent[0].input).toEqual({
      TableName: TABLE,
      Key: { pk: `SESSION#${sha256Hex(id)}`, sk: 'SESSION' },
      UpdateExpression: 'SET lastSeenAt = :now',
      ExpressionAttributeValues: { ':now': T0 + 400_000 },
      ConditionExpression: 'attribute_exists(pk)',
    });
  });

  it('turns a failed update condition into ItemMissingError and throws any other failure as it is', async () => {
    await expect(fake(conditionFailed()).store.touchSession(newToken(), T0)).rejects.toBeInstanceOf(ItemMissingError);
    const outage = new Error('throttled');
    await expect(fake(outage).store.touchSession(newToken(), T0)).rejects.toBe(outage);
  });

  it('deletes a session and answers the old one, if there was one', async () => {
    const id = newToken();
    const { store, sent } = fake({ Attributes: sessionItem(id, customerSession) }, {});
    expect(await store.deleteSession(id)).toEqual(customerSession);
    expect(await store.deleteSession(id)).toBeUndefined();
    expect(sent[0]).toBeInstanceOf(DeleteCommand);
    expect(sent[0].input).toEqual({ TableName: TABLE, Key: { pk: `SESSION#${sha256Hex(id)}`, sk: 'SESSION' }, ReturnValues: 'ALL_OLD' });
  });
});

describe('login states', () => {
  it('puts a new login state under the hash of the state, only if there is none', async () => {
    const state = newToken();
    const { store, sent } = fake({});
    await store.putLoginState(state, loginState);
    expect(sent[0]).toBeInstanceOf(PutCommand);
    expect(sent[0].input).toEqual({
      TableName: TABLE,
      Item: {
        pk: `LOGINSTATE#${sha256Hex(state)}`,
        sk: 'LOGINSTATE',
        app: 'customer',
        codeVerifier: loginState.codeVerifier,
        nonce: loginState.nonce,
        expiresAt: loginState.expiresAt,
        ttl: loginState.expiresAt,
      },
      ConditionExpression: 'attribute_not_exists(pk)',
    });
    await expect(fake(conditionFailed()).store.putLoginState(state, loginState)).rejects.toBeInstanceOf(ItemExistsError);
  });

  it('takes a login state once with a conditional delete that answers the old item', async () => {
    const state = newToken();
    const { store, sent } = fake({ Attributes: loginStateItem(state, loginState) });
    expect(await store.takeLoginState(state)).toEqual(loginState);
    expect(sent[0]).toBeInstanceOf(DeleteCommand);
    expect(sent[0].input).toEqual({
      TableName: TABLE,
      Key: { pk: `LOGINSTATE#${sha256Hex(state)}`, sk: 'LOGINSTATE' },
      ConditionExpression: 'attribute_exists(pk)',
      ReturnValues: 'ALL_OLD',
    });
  });

  it('answers undefined when the state is not there, and throws any other failure as it is', async () => {
    expect(await fake(conditionFailed()).store.takeLoginState(newToken())).toBeUndefined();
    const outage = new Error('timed out');
    await expect(fake(outage).store.takeLoginState(newToken())).rejects.toBe(outage);
  });

  it('treats a delete that held its condition but answered no item as malformed data', async () => {
    await expect(fake({}).store.takeLoginState(newToken())).rejects.toThrow(new StoreDataError('app'));
  });
});

describe('customers', () => {
  it('gets a login link and a profile with strongly consistent reads', async () => {
    const link = { pk: `LOGIN#${profile.cognitoSub}`, sk: 'LOGIN', customerId, createdAt: profile.createdAt };
    const { store, sent } = fake({ Item: link }, {}, { Item: profileItem(profile) }, {});
    expect(await store.getLoginLink(profile.cognitoSub)).toEqual({
      cognitoSub: profile.cognitoSub,
      customerId,
      createdAt: profile.createdAt,
    });
    expect(await store.getLoginLink(profile.cognitoSub)).toBeUndefined();
    expect(await store.getCustomer(customerId)).toEqual(profile);
    expect(await store.getCustomer(customerId)).toBeUndefined();
    expect(sent.map((command) => command instanceof GetCommand)).toEqual([true, true, true, true]);
    expect(sent[0].input).toEqual({ TableName: TABLE, Key: { pk: `LOGIN#${profile.cognitoSub}`, sk: 'LOGIN' }, ConsistentRead: true });
    expect(sent[2].input).toEqual({ TableName: TABLE, Key: { pk: `CUSTOMER#${customerId}`, sk: 'PROFILE' }, ConsistentRead: true });
  });

  it('reads a profile without a phone as one without a phone', async () => {
    const { phone: _phone, ...withoutPhone } = profile;
    const { store } = fake({ Item: profileItem(withoutPhone) });
    const read = await store.getCustomer(customerId);
    expect(read).toEqual(withoutPhone);
    expect(read).not.toHaveProperty('phone');
  });

  it('lists customers from the index, reading every page', async () => {
    const second = newCustomerProfile(
      { customerId: newId(), companyName: 'Driftwood Freight', contactName: 'Lee Sample', email: 'lee@example.com', cognitoSub: newId() },
      T0,
    );
    const lastKey = { pk: `CUSTOMER#${customerId}`, sk: 'PROFILE', gsi1pk: 'CUSTOMERS', gsi1sk: 'cedar point delivery#x' };
    const { store, sent } = fake({ Items: [profileItem(profile)], LastEvaluatedKey: lastKey }, { Items: [profileItem(second)] }, {});
    expect(await store.listCustomers()).toEqual([profile, second]);
    const query = {
      TableName: TABLE,
      IndexName: 'gsi1',
      KeyConditionExpression: 'gsi1pk = :partition',
      ExpressionAttributeValues: { ':partition': 'CUSTOMERS' },
    };
    expect(sent).toHaveLength(2);
    expect(sent[0]).toBeInstanceOf(QueryCommand);
    expect(sent[0].input).toEqual(query);
    expect(sent[1].input).toEqual({ ...query, ExclusiveStartKey: lastKey });
    expect(sent[0].input).not.toHaveProperty('ConsistentRead');
  });

  it('lists no customers from a page without items', async () => {
    const { store, sent } = fake({});
    expect(await store.listCustomers()).toEqual([]);
    expect(sent).toHaveLength(1);
  });

  it('creates a customer in one transaction of two puts that must both be new', async () => {
    const { store, sent } = fake({});
    await store.createCustomer(profile);
    expect(sent[0]).toBeInstanceOf(TransactWriteCommand);
    expect(sent[0].input).toEqual({
      TransactItems: [
        { Put: { TableName: TABLE, Item: profileItem(profile), ConditionExpression: 'attribute_not_exists(pk)' } },
        {
          Put: {
            TableName: TABLE,
            Item: { pk: `LOGIN#${profile.cognitoSub}`, sk: 'LOGIN', customerId, createdAt: profile.createdAt },
            ConditionExpression: 'attribute_not_exists(pk)',
          },
        },
      ],
    });
  });

  it('turns a transaction cancelled for a condition into ItemExistsError, and throws any other failure as it is', async () => {
    await expect(fake(cancelled(['None', 'ConditionalCheckFailed'])).store.createCustomer(profile)).rejects.toBeInstanceOf(
      ItemExistsError,
    );
    for (const failure of [cancelled(['TransactionConflict', 'None']), cancelled(), new Error('down'), conditionFailed()]) {
      await expect(fake(failure).store.createCustomer(profile)).rejects.toBe(failure);
    }
  });

  it('turns a login off, with its sessions until now, and on again', async () => {
    const { store, sent } = fake({}, {});
    await store.disableCustomer(customerId, T0 + 5000);
    await store.enableCustomer(customerId, T0 + 9000);
    expect(sent.map((command) => command instanceof UpdateCommand)).toEqual([true, true]);
    expect(sent[0].input).toEqual({
      TableName: TABLE,
      Key: { pk: `CUSTOMER#${customerId}`, sk: 'PROFILE' },
      UpdateExpression: 'SET #status = :status, sessionsValidAfter = :now, updatedAt = :updatedAt',
      ExpressionAttributeNames: { '#status': 'status' },
      ExpressionAttributeValues: { ':status': 'disabled', ':now': T0 + 5000, ':updatedAt': isoUtc(T0 + 5000) },
      ConditionExpression: 'attribute_exists(pk)',
    });
    expect(sent[1].input).toEqual({
      TableName: TABLE,
      Key: { pk: `CUSTOMER#${customerId}`, sk: 'PROFILE' },
      UpdateExpression: 'SET #status = :status, updatedAt = :updatedAt',
      ExpressionAttributeNames: { '#status': 'status' },
      ExpressionAttributeValues: { ':status': 'active', ':updatedAt': isoUtc(T0 + 9000) },
      ConditionExpression: 'attribute_exists(pk)',
    });
  });

  it('refuses to turn off or on a customer that is not there', async () => {
    await expect(fake(conditionFailed()).store.disableCustomer(customerId, T0)).rejects.toBeInstanceOf(ItemMissingError);
    await expect(fake(conditionFailed()).store.enableCustomer(customerId, T0)).rejects.toBeInstanceOf(ItemMissingError);
  });
});

describe('administrators', () => {
  it('gets an administrator record with a strongly consistent read', async () => {
    const { store, sent } = fake({ Item: adminItem(admin) }, {});
    expect(await store.getAdmin(admin.sub)).toEqual(admin);
    expect(await store.getAdmin(admin.sub)).toBeUndefined();
    expect(sent[0]).toBeInstanceOf(GetCommand);
    expect(sent[0].input).toEqual({ TableName: TABLE, Key: { pk: `ADMIN#${admin.sub}`, sk: 'ADMIN' }, ConsistentRead: true });
  });
});

describe('receipts', () => {
  it("lists a customer's receipts from its partition, every page, strongly consistent, in receipt order", async () => {
    const older = receipt({ receiptDate: '2030-02-01' });
    const newer = receipt({ receiptDate: '2030-03-02' });
    const lastKey = { pk: `CUSTOMER#${customerId}`, sk: `RECEIPT#${older.receiptId}` };
    const { store, sent } = fake({ Items: [receiptItem(older)], LastEvaluatedKey: lastKey }, { Items: [receiptItem(newer)] });
    expect(await store.listReceipts(customerId)).toEqual([newer, older]);
    const query = {
      TableName: TABLE,
      KeyConditionExpression: 'pk = :pk AND begins_with(sk, :prefix)',
      ExpressionAttributeValues: { ':pk': `CUSTOMER#${customerId}`, ':prefix': 'RECEIPT#' },
      ConsistentRead: true,
    };
    expect(sent[0]).toBeInstanceOf(QueryCommand);
    expect(sent[0].input).toEqual(query);
    expect(sent[1].input).toEqual({ ...query, ExclusiveStartKey: lastKey });
  });

  it('gets one receipt by both IDs with a strongly consistent read', async () => {
    const one = receipt();
    const { store, sent } = fake({ Item: receiptItem(one) }, {});
    expect(await store.getReceipt(customerId, one.receiptId)).toEqual(one);
    expect(await store.getReceipt(customerId, one.receiptId)).toBeUndefined();
    expect(sent[0].input).toEqual({
      TableName: TABLE,
      Key: { pk: `CUSTOMER#${customerId}`, sk: `RECEIPT#${one.receiptId}` },
      ConsistentRead: true,
    });
  });

  it('puts a new receipt only if there is none', async () => {
    const one = receipt();
    const { store, sent } = fake({});
    await store.putReceipt(one);
    expect(sent[0]).toBeInstanceOf(PutCommand);
    expect(sent[0].input).toEqual({ TableName: TABLE, Item: receiptItem(one), ConditionExpression: 'attribute_not_exists(pk)' });
    await expect(fake(conditionFailed()).store.putReceipt(one)).rejects.toBeInstanceOf(ItemExistsError);
  });

  it('sends nothing for a receipt whose S3 key is not the one its IDs make', async () => {
    const one = receipt();
    const { store, sent } = fake({});
    await expect(store.putReceipt({ ...one, s3Key: receiptObjectKey(newId(), one.receiptId) })).rejects.toBeInstanceOf(TypeError);
    expect(sent).toEqual([]);
  });

  it('deletes one receipt by both IDs', async () => {
    const one = receipt();
    const { store, sent } = fake({});
    await store.deleteReceipt(customerId, one.receiptId);
    expect(sent[0]).toBeInstanceOf(DeleteCommand);
    expect(sent[0].input).toEqual({ TableName: TABLE, Key: { pk: `CUSTOMER#${customerId}`, sk: `RECEIPT#${one.receiptId}` } });
  });
});

describe('malformed items', () => {
  const id = newToken();
  const one = receipt();
  type Read = (store: DynamoDbStore) => Promise<unknown>;
  const session: Read = (s) => s.getSession(id);
  const link: Read = (s) => s.getLoginLink(profile.cognitoSub);
  const customer: Read = (s) => s.getCustomer(customerId);
  const staff: Read = (s) => s.getAdmin(admin.sub);
  const file: Read = (s) => s.getReceipt(customerId, one.receiptId);
  const staffSessionItem = sessionItem(id, adminSession);
  const customerSessionItem = sessionItem(id, customerSession);
  const cases: { name: string; read: Read; item: Item; attribute: string }[] = [
    { name: 'a session of an unknown role', read: session, item: { ...staffSessionItem, role: 'owner' }, attribute: 'role' },
    { name: 'a session without a sub', read: session, item: { ...staffSessionItem, sub: 7 }, attribute: 'sub' },
    { name: 'a session time that is a fraction', read: session, item: { ...staffSessionItem, createdAtMs: 1.5 }, attribute: 'createdAtMs' },
    { name: 'a session time that is text', read: session, item: { ...staffSessionItem, lastSeenAt: '1' }, attribute: 'lastSeenAt' },
    { name: 'a session expiry past safe integers', read: session, item: { ...staffSessionItem, expiresAt: 2 ** 53 }, attribute: 'expiresAt' },
    { name: 'a customer session without a customer ID', read: session, item: { ...customerSessionItem, customerId: undefined }, attribute: 'customerId' },
    { name: 'an administrator session without an email', read: session, item: { ...staffSessionItem, email: null }, attribute: 'email' },
    { name: 'a login link without a customer ID', read: link, item: { createdAt: profile.createdAt }, attribute: 'customerId' },
    { name: 'a login link without a creation time', read: link, item: { customerId }, attribute: 'createdAt' },
    { name: 'a profile of an unknown status', read: customer, item: { ...profileItem(profile), status: 'paused' }, attribute: 'status' },
    { name: 'a profile with a phone that is not text', read: customer, item: { ...profileItem(profile), phone: 5550102288 }, attribute: 'phone' },
    { name: 'a profile without a company name', read: customer, item: { ...profileItem(profile), companyName: undefined }, attribute: 'companyName' },
    { name: 'an administrator record of an unknown status', read: staff, item: { ...adminItem(admin), status: 'owner' }, attribute: 'status' },
    { name: 'an administrator record whose cut-off is text', read: staff, item: { ...adminItem(admin), sessionsValidAfter: '0' }, attribute: 'sessionsValidAfter' },
    { name: 'a receipt whose size is text', read: file, item: { ...receiptItem(one), sizeBytes: '48000' }, attribute: 'sizeBytes' },
    { name: 'a receipt without an uploader', read: file, item: { ...receiptItem(one), uploadedBy: undefined }, attribute: 'uploadedBy' },
  ];

  for (const { name, read, item, attribute } of cases) {
    it(`refuses ${name}, naming the attribute and never its value`, async () => {
      const failure = await read(fake({ Item: item }).store).then(
        () => undefined,
        (thrown: unknown) => thrown,
      );
      expect(failure).toBeInstanceOf(StoreDataError);
      expect(failure).toMatchObject({ name: 'StoreDataError', message: `A stored item has no valid "${attribute}".` });
      const value = item[attribute];
      if (typeof value === 'string' && value !== '') expect((failure as Error).message).not.toContain(value);
    });
  }

  it('refuses a login state of an unknown app', async () => {
    const state = newToken();
    const failure = fake({ Attributes: { ...loginStateItem(state, loginState), app: 'driver' } }).store.takeLoginState(state);
    await expect(failure).rejects.toThrow(new StoreDataError('app'));
  });

  it('refuses a listed customer or receipt that is malformed', async () => {
    await expect(fake({ Items: [{ ...profileItem(profile), email: 1 }] }).store.listCustomers()).rejects.toThrow(
      new StoreDataError('email'),
    );
    await expect(fake({ Items: [{ ...receiptItem(one), title: [] }] }).store.listReceipts(customerId)).rejects.toThrow(
      new StoreDataError('title'),
    );
  });
});

describe('dynamoDbStore', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("makes a store for the function's Region and table without sending anything", () => {
    const send = vi.spyOn(DynamoDBDocumentClient.prototype, 'send');
    const store = dynamoDbStore({ region: 'us-east-2', tableName: TABLE });
    expect(store).toBeInstanceOf(DynamoDbStore);
    expect(send).not.toHaveBeenCalled();
  });

  it('sends to the configured table through a client of the configured Region', async () => {
    const send = vi.spyOn(DynamoDBDocumentClient.prototype, 'send').mockResolvedValue({} as never);
    const cognitoSub = newId();
    await expect(dynamoDbStore({ region: 'us-east-2', tableName: 'site-data-x' }).getAdmin(cognitoSub)).resolves.toBe(
      undefined,
    );
    expect(send).toHaveBeenCalledTimes(1);
    const [command] = send.mock.calls[0] as unknown as [GetCommand];
    expect(command).toBeInstanceOf(GetCommand);
    expect(command.input.TableName).toBe('site-data-x');
    const client = send.mock.contexts[0] as DynamoDBDocumentClient;
    await expect(client.config.region()).resolves.toBe('us-east-2');
  });
});
