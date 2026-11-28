/**
 * The DynamoDB store: the Store of store.ts on the table `site-data`, through
 * the DynamoDB document client of `@aws-sdk/lib-dynamodb`, which turns plain
 * JavaScript values into DynamoDB attribute values and back
 * (https://docs.aws.amazon.com/sdk-for-javascript/v3/developer-guide/dynamodb-example-dynamodb-utilities.html).
 * The commands are the access patterns of section 3.1 of the specification:
 *
 * - GetItem for one item, with `ConsistentRead: true`, so a login turned off
 *   or an administrator cut off is seen by the very next request; a
 *   strongly consistent read returns "the most up-to-date data, reflecting
 *   the updates from all prior write operations that were successful"
 *   (https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/HowItWorks.ReadConsistency.html);
 * - Query of a customer's partition with `begins_with(sk, "RECEIPT#")`, also
 *   strongly consistent, and Query of the index `gsi1`, which allows only
 *   eventually consistent reads; both read every page;
 * - PutItem with `attribute_not_exists(pk)` for every new item, and one
 *   TransactWriteItems for a new customer's profile and login link;
 * - UpdateItem with `attribute_exists(pk)`, so an update never makes an item;
 * - DeleteItem, with `attribute_exists(pk)` and `ReturnValues: ALL_OLD` for
 *   the single use of a login state, and `ALL_OLD` for a session.
 *
 * A failed condition, `ConditionalCheckFailedException`, or a transaction
 * cancelled for one, `TransactionCanceledException` with a
 * `ConditionalCheckFailed` reason
 * (https://docs.aws.amazon.com/amazondynamodb/latest/APIReference/API_TransactWriteItems.html),
 * becomes the store's own ItemExistsError or ItemMissingError. Every other
 * failure is thrown as it is, and the top-level catch answers 500.
 */
import { DynamoDBClient, type CancellationReason } from '@aws-sdk/client-dynamodb';
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
  type QueryCommandInput,
  type UpdateCommandInput,
} from '@aws-sdk/lib-dynamodb';
import type { Config } from '../config.ts';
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
import { errorNameOf } from './log.ts';
import {
  ItemExistsError,
  ItemMissingError,
  adminFromItem,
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
} from './store.ts';

/** The one method of the document client the store uses; the tests pass a fake that records each command. */
export type DocumentClient = Pick<DynamoDBDocumentClient, 'send'>;

export interface DynamoDbStoreOptions {
  readonly client: DocumentClient;
  /** `site-data`. */
  readonly tableName: string;
}

/** The parts of an UpdateItem that say what it changes. */
type UpdateExpression = Pick<UpdateCommandInput, 'UpdateExpression' | 'ExpressionAttributeNames' | 'ExpressionAttributeValues'>;

const MUST_BE_NEW = 'attribute_not_exists(pk)';
const MUST_EXIST = 'attribute_exists(pk)';

/**
 * `status` is a DynamoDB reserved word, so an expression names it through a
 * placeholder (https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/ReservedWords.html).
 */
const STATUS_NAME = Object.freeze({ '#status': 'status' });

function failedCondition(thrown: unknown): boolean {
  return errorNameOf(thrown) === 'ConditionalCheckFailedException';
}

function cancelledForCondition(thrown: unknown): boolean {
  if (errorNameOf(thrown) !== 'TransactionCanceledException') return false;
  const reasons = (thrown as { CancellationReasons?: CancellationReason[] }).CancellationReasons;
  return reasons?.some((reason) => reason.Code === 'ConditionalCheckFailed') === true;
}

export class DynamoDbStore implements Store {
  readonly #client: DocumentClient;
  readonly #table: string;

  constructor(options: DynamoDbStoreOptions) {
    this.#client = options.client;
    this.#table = options.tableName;
  }

  async #get(key: ItemKey): Promise<Item | undefined> {
    const output = await this.#client.send(new GetCommand({ TableName: this.#table, Key: key, ConsistentRead: true }));
    return output.Item;
  }

  async #putNew(item: Item): Promise<void> {
    try {
      await this.#client.send(new PutCommand({ TableName: this.#table, Item: item, ConditionExpression: MUST_BE_NEW }));
    } catch (thrown) {
      if (failedCondition(thrown)) throw new ItemExistsError();
      throw thrown;
    }
  }

  async #update(key: ItemKey, expression: UpdateExpression): Promise<void> {
    try {
      await this.#client.send(
        new UpdateCommand({ TableName: this.#table, Key: key, ...expression, ConditionExpression: MUST_EXIST }),
      );
    } catch (thrown) {
      if (failedCondition(thrown)) throw new ItemMissingError();
      throw thrown;
    }
  }

  async #queryAll(input: Omit<QueryCommandInput, 'TableName' | 'ExclusiveStartKey'>): Promise<Item[]> {
    const items: Item[] = [];
    let start: Item | undefined;
    do {
      const output = await this.#client.send(
        new QueryCommand({ TableName: this.#table, ...input, ...(start === undefined ? {} : { ExclusiveStartKey: start }) }),
      );
      items.push(...(output.Items ?? []));
      start = output.LastEvaluatedKey;
    } while (start !== undefined);
    return items;
  }

  async putSession(sessionId: string, session: SessionRecord): Promise<void> {
    await this.#putNew(sessionItem(sessionId, session));
  }

  async getSession(sessionId: string): Promise<SessionRecord | undefined> {
    const item = await this.#get(sessionKey(sessionId));
    return item === undefined ? undefined : sessionFromItem(item);
  }

  async touchSession(sessionId: string, lastSeenAt: number): Promise<void> {
    await this.#update(sessionKey(sessionId), {
      UpdateExpression: 'SET lastSeenAt = :now',
      ExpressionAttributeValues: { ':now': lastSeenAt },
    });
  }

  async deleteSession(sessionId: string): Promise<SessionRecord | undefined> {
    const output = await this.#client.send(
      new DeleteCommand({ TableName: this.#table, Key: sessionKey(sessionId), ReturnValues: 'ALL_OLD' }),
    );
    return output.Attributes === undefined ? undefined : sessionFromItem(output.Attributes);
  }

  async putLoginState(state: string, loginState: LoginStateRecord): Promise<void> {
    await this.#putNew(loginStateItem(state, loginState));
  }

  async takeLoginState(state: string): Promise<LoginStateRecord | undefined> {
    try {
      const output = await this.#client.send(
        new DeleteCommand({
          TableName: this.#table,
          Key: loginStateKey(state),
          ConditionExpression: MUST_EXIST,
          ReturnValues: 'ALL_OLD',
        }),
      );
      // A delete whose condition held always returns the old item.
      return loginStateFromItem(output.Attributes ?? {});
    } catch (thrown) {
      if (failedCondition(thrown)) return undefined;
      throw thrown;
    }
  }

  async getLoginLink(cognitoSub: string): Promise<LoginLink | undefined> {
    const item = await this.#get(loginLinkKey(cognitoSub));
    return item === undefined ? undefined : loginLinkFromItem(cognitoSub, item);
  }

  async getCustomer(customerId: string): Promise<CustomerProfile | undefined> {
    const item = await this.#get(profileKey(customerId));
    return item === undefined ? undefined : profileFromItem(item);
  }

  async listCustomers(): Promise<CustomerProfile[]> {
    const items = await this.#queryAll({
      IndexName: CUSTOMERS_INDEX.name,
      KeyConditionExpression: 'gsi1pk = :partition',
      ExpressionAttributeValues: { ':partition': CUSTOMERS_INDEX.partition },
    });
    return items.map(profileFromItem);
  }

  async createCustomer(profile: CustomerProfile): Promise<void> {
    const items = [profileItem(profile), loginLinkItem(profile)];
    try {
      await this.#client.send(
        new TransactWriteCommand({
          TransactItems: items.map((item) => ({
            Put: { TableName: this.#table, Item: item, ConditionExpression: MUST_BE_NEW },
          })),
        }),
      );
    } catch (thrown) {
      if (cancelledForCondition(thrown)) throw new ItemExistsError();
      throw thrown;
    }
  }

  async disableCustomer(customerId: string, nowMs: number): Promise<void> {
    await this.#update(profileKey(customerId), {
      UpdateExpression: 'SET #status = :status, sessionsValidAfter = :now, updatedAt = :updatedAt',
      ExpressionAttributeNames: STATUS_NAME,
      ExpressionAttributeValues: { ':status': 'disabled', ':now': nowMs, ':updatedAt': isoUtc(nowMs) },
    });
  }

  async enableCustomer(customerId: string, nowMs: number): Promise<void> {
    await this.#update(profileKey(customerId), {
      UpdateExpression: 'SET #status = :status, updatedAt = :updatedAt',
      ExpressionAttributeNames: STATUS_NAME,
      ExpressionAttributeValues: { ':status': 'active', ':updatedAt': isoUtc(nowMs) },
    });
  }

  async getAdmin(cognitoSub: string): Promise<AdminRecord | undefined> {
    const item = await this.#get(adminKey(cognitoSub));
    return item === undefined ? undefined : adminFromItem(cognitoSub, item);
  }

  async listReceipts(customerId: string): Promise<ReceiptRecord[]> {
    const items = await this.#queryAll({
      KeyConditionExpression: 'pk = :pk AND begins_with(sk, :prefix)',
      ExpressionAttributeValues: { ':pk': customerPartition(customerId), ':prefix': RECEIPT_SK_PREFIX },
      ConsistentRead: true,
    });
    return sortReceipts(items.map(receiptFromItem));
  }

  async getReceipt(customerId: string, receiptId: string): Promise<ReceiptRecord | undefined> {
    const item = await this.#get(receiptKey(customerId, receiptId));
    return item === undefined ? undefined : receiptFromItem(item);
  }

  async putReceipt(receipt: ReceiptRecord): Promise<void> {
    await this.#putNew(receiptItem(receipt));
  }

  async deleteReceipt(customerId: string, receiptId: string): Promise<void> {
    await this.#client.send(new DeleteCommand({ TableName: this.#table, Key: receiptKey(customerId, receiptId) }));
  }
}

/**
 * The store of a running function: a document client for the function's
 * Region and the table of its configuration. Making it sends nothing; the
 * functions make it once, outside the handler, so every request reuses it
 * (https://docs.aws.amazon.com/lambda/latest/dg/best-practices.html).
 */
export function dynamoDbStore(config: Pick<Config, 'region' | 'tableName'>): DynamoDbStore {
  const client = DynamoDBDocumentClient.from(new DynamoDBClient({ region: config.region }));
  return new DynamoDbStore({ client, tableName: config.tableName });
}
