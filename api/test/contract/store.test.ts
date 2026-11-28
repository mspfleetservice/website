/**
 * The store contract against both stores (section 9.2 of the
 * specification): the in-memory store, and the DynamoDB store on DynamoDB
 * local, the service container of the CI `build` job (section 8.5, step 10).
 *
 * DynamoDB local needs Java 17 or newer and this Mac has none, so without
 * `DYNAMODB_ENDPOINT` the run fails at once, with the message section 9.4
 * gives. The endpoint must be plain HTTP on this machine's loopback address:
 * the contract tests never reach an AWS account. The credentials are made
 * here at random; DynamoDB local accepts any, as long as the access key ID
 * holds only letters and digits
 * (https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/DynamoDBLocal.UsageNotes.html).
 *
 * Each test gets a table of its own with the keys and the index of
 * `site-data` (section 3.1), deleted when the test ends.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import {
  CreateTableCommand,
  DeleteTableCommand,
  DynamoDBClient,
  waitUntilTableExists,
} from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, PutCommand, ScanCommand } from '@aws-sdk/lib-dynamodb';
import { afterAll } from 'vitest';
import { CUSTOMERS_INDEX } from '../../src/lib/keys.ts';
import { DynamoDbStore } from '../../src/lib/store-dynamodb.ts';
import { compareUtf8 } from '../../src/lib/store-memory.ts';
import { adminItem, type Item } from '../../src/lib/store.ts';
import { describeStoreContract, memoryTarget, type ContractTarget } from './suite.ts';

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** The DynamoDB local endpoint, or a thrown error that stops the run before any test. */
function localEndpoint(value: string | undefined): string {
  if (value === undefined || value === '') {
    throw new Error('DYNAMODB_ENDPOINT is not set; the contract tests run in CI (section 8.5)');
  }
  let url: URL | undefined;
  try {
    url = new URL(value);
  } catch {
    url = undefined;
  }
  if (url === undefined || url.protocol !== 'http:' || !LOOPBACK_HOSTS.has(url.hostname)) {
    throw new Error(
      'DYNAMODB_ENDPOINT must be DynamoDB local on this machine, such as http://localhost:8000; the contract tests never reach an AWS account',
    );
  }
  return url.origin;
}

const endpoint = localEndpoint(process.env.DYNAMODB_ENDPOINT);

const client = new DynamoDBClient({
  endpoint,
  region: 'us-east-1',
  credentials: { accessKeyId: randomBytes(10).toString('hex'), secretAccessKey: randomBytes(20).toString('hex') },
});
const documents = DynamoDBDocumentClient.from(client);

afterAll(() => {
  client.destroy();
});

const THROUGHPUT = { ReadCapacityUnits: 1, WriteCapacityUnits: 1 };

/** A new table with the keys and the index of `site-data`, and a DynamoDB store on it. */
async function dynamoDbTarget(): Promise<ContractTarget> {
  const tableName = `site-data-contract-${randomUUID()}`;
  await client.send(
    new CreateTableCommand({
      TableName: tableName,
      AttributeDefinitions: [
        { AttributeName: 'pk', AttributeType: 'S' },
        { AttributeName: 'sk', AttributeType: 'S' },
        { AttributeName: 'gsi1pk', AttributeType: 'S' },
        { AttributeName: 'gsi1sk', AttributeType: 'S' },
      ],
      KeySchema: [
        { AttributeName: 'pk', KeyType: 'HASH' },
        { AttributeName: 'sk', KeyType: 'RANGE' },
      ],
      GlobalSecondaryIndexes: [
        {
          IndexName: CUSTOMERS_INDEX.name,
          KeySchema: [
            { AttributeName: 'gsi1pk', KeyType: 'HASH' },
            { AttributeName: 'gsi1sk', KeyType: 'RANGE' },
          ],
          Projection: { ProjectionType: 'ALL' },
          ProvisionedThroughput: THROUGHPUT,
        },
      ],
      BillingMode: 'PROVISIONED',
      ProvisionedThroughput: THROUGHPUT,
    }),
  );
  await waitUntilTableExists({ client, maxWaitTime: 20, minDelay: 1, maxDelay: 2 }, { TableName: tableName });
  return {
    store: new DynamoDbStore({ client: documents, tableName }),
    seedAdmin: async (admin) => {
      await documents.send(new PutCommand({ TableName: tableName, Item: adminItem(admin) }));
    },
    items: async () => {
      const items: Item[] = [];
      let start: Item | undefined;
      do {
        const output = await documents.send(
          new ScanCommand({ TableName: tableName, ConsistentRead: true, ...(start === undefined ? {} : { ExclusiveStartKey: start }) }),
        );
        items.push(...(output.Items ?? []));
        start = output.LastEvaluatedKey;
      } while (start !== undefined);
      return items.sort((a, b) => compareUtf8(a.pk as string, b.pk as string) || compareUtf8(a.sk as string, b.sk as string));
    },
    dispose: async () => {
      await client.send(new DeleteTableCommand({ TableName: tableName }));
    },
  };
}

describeStoreContract('in memory', async () => memoryTarget());
describeStoreContract('DynamoDB local', dynamoDbTarget);
