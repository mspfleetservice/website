import { Buffer } from 'node:buffer';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateRawSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import {
  HANDLER_OPERATIONS,
  HANDLER_PERMISSIONS_FILE,
  HANDLER_TYPES,
  formatHandlerPermissions,
  handlerPermissions,
  readZipFiles,
  writeHandlerPermissions,
  type HandlerPermissions,
} from '../lib/handler-permissions.ts';

const FIXTURE = new URL('./fixtures/schemas.zip', import.meta.url);
const fixture = readFileSync(FIXTURE);

/**
 * The union of the fixture's create, read, update and delete permissions for
 * each listed type. The fixture also holds list handlers, a tagging section
 * and an unlisted type (AWS::ApiGatewayV2::Route), none of which may show.
 */
const FIXTURE_PERMISSIONS: HandlerPermissions = {
  'AWS::Amplify::App': ['amplify:CreateApp', 'amplify:DeleteApp', 'amplify:GetApp', 'amplify:UpdateApp'],
  'AWS::Amplify::Branch': ['amplify:CreateBranch', 'amplify:DeleteBranch', 'amplify:GetBranch', 'amplify:UpdateBranch'],
  'AWS::ApiGatewayV2::Api': ['apigateway:DELETE', 'apigateway:GET', 'apigateway:PATCH', 'apigateway:POST'],
  'AWS::ApiGatewayV2::ApiMapping': ['apigateway:DELETE', 'apigateway:GET', 'apigateway:PATCH', 'apigateway:POST'],
  'AWS::ApiGatewayV2::DomainName': [
    'apigateway:AddCertificateToDomain',
    'apigateway:DELETE',
    'apigateway:GET',
    'apigateway:PATCH',
    'apigateway:POST',
    'apigateway:RemoveCertificateFromDomain',
  ],
  'AWS::ApiGatewayV2::Stage': ['apigateway:DELETE', 'apigateway:GET', 'apigateway:PATCH', 'apigateway:POST'],
  'AWS::CloudWatch::Alarm': ['cloudwatch:DeleteAlarms', 'cloudwatch:DescribeAlarms', 'cloudwatch:PutMetricAlarm'],
  'AWS::Cognito::ManagedLoginBranding': [
    'cognito-idp:CreateManagedLoginBranding',
    'cognito-idp:DeleteManagedLoginBranding',
    'cognito-idp:DescribeManagedLoginBranding',
    'cognito-idp:UpdateManagedLoginBranding',
  ],
  'AWS::Cognito::UserPool': [
    'cognito-idp:CreateUserPool',
    'cognito-idp:DeleteUserPool',
    'cognito-idp:DescribeUserPool',
    'cognito-idp:UpdateUserPool',
  ],
  'AWS::Cognito::UserPoolClient': [
    'cognito-idp:CreateUserPoolClient',
    'cognito-idp:DeleteUserPoolClient',
    'cognito-idp:DescribeUserPoolClient',
    'cognito-idp:UpdateUserPoolClient',
  ],
  'AWS::Cognito::UserPoolDomain': [
    'cognito-idp:CreateUserPoolDomain',
    'cognito-idp:DeleteUserPoolDomain',
    'cognito-idp:DescribeUserPoolDomain',
    'cognito-idp:UpdateUserPoolDomain',
  ],
  'AWS::DynamoDB::Table': ['dynamodb:CreateTable', 'dynamodb:DeleteTable', 'dynamodb:DescribeTable', 'dynamodb:UpdateTable'],
  'AWS::IAM::Role': ['iam:CreateRole', 'iam:DeleteRole', 'iam:GetRole', 'iam:UpdateRole'],
  'AWS::Lambda::Function': [
    'iam:PassRole',
    'lambda:CreateFunction',
    'lambda:DeleteFunction',
    'lambda:GetFunction',
    'lambda:UpdateFunctionCode',
  ],
  'AWS::Lambda::Permission': ['lambda:AddPermission', 'lambda:GetPolicy', 'lambda:RemovePermission'],
  'AWS::Logs::LogGroup': ['logs:CreateLogGroup', 'logs:DeleteLogGroup', 'logs:DescribeLogGroups', 'logs:PutRetentionPolicy'],
  'AWS::S3::Bucket': ['s3:CreateBucket', 's3:DeleteBucket', 's3:GetBucketVersioning', 's3:PutBucketVersioning'],
  'AWS::S3::BucketPolicy': ['s3:DeleteBucketPolicy', 's3:GetBucketPolicy', 's3:PutBucketPolicy'],
};

interface TestEntry {
  name: string;
  content: string | Uint8Array;
  /** 0 stored, 8 deflate (the default), or any other number, written as is over stored data. */
  method?: number;
  flags?: number;
  crc?: number;
  size?: number;
  compressedSize?: number;
  localOffset?: number;
  localSignature?: number;
  centralSignature?: number;
  localExtra?: Uint8Array;
  centralExtra?: Uint8Array;
  centralComment?: string;
}

interface TestLayout {
  disk?: number;
  directoryDisk?: number;
  diskEntries?: number;
  entries?: number;
  directorySize?: number;
  directoryOffset?: number;
  comment?: string;
}

/** Writes a zip by the PKWARE format, with every field open to a test's override. */
function buildZip(entries: readonly TestEntry[], layout: TestLayout = {}): Buffer {
  const parts: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const content = Buffer.from(entry.content);
    const method = entry.method ?? 8;
    const data = method === 8 ? deflateRawSync(content) : content;
    const name = Buffer.from(entry.name, 'utf8');
    const localExtra = Buffer.from(entry.localExtra ?? new Uint8Array());
    const centralExtra = Buffer.from(entry.centralExtra ?? new Uint8Array());
    const centralComment = Buffer.from(entry.centralComment ?? '', 'utf8');
    const flags = entry.flags ?? 0x0800;
    const crc = entry.crc ?? crc32(content);
    const size = entry.size ?? content.length;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(entry.localSignature ?? 0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(localExtra.length, 28);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(entry.centralSignature ?? 0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(flags, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(entry.compressedSize ?? data.length, 20);
    central.writeUInt32LE(size, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(centralExtra.length, 30);
    central.writeUInt16LE(centralComment.length, 32);
    central.writeUInt32LE(entry.localOffset ?? offset, 42);
    parts.push(local, name, localExtra, data);
    directory.push(central, name, centralExtra, centralComment);
    offset += local.length + name.length + localExtra.length + data.length;
  }
  const directoryBytes = Buffer.concat(directory);
  const comment = Buffer.from(layout.comment ?? '', 'utf8');
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(layout.disk ?? 0, 4);
  end.writeUInt16LE(layout.directoryDisk ?? 0, 6);
  end.writeUInt16LE(layout.diskEntries ?? entries.length, 8);
  end.writeUInt16LE(layout.entries ?? entries.length, 10);
  end.writeUInt32LE(layout.directorySize ?? directoryBytes.length, 12);
  end.writeUInt32LE(layout.directoryOffset ?? offset, 16);
  end.writeUInt16LE(comment.length, 20);
  return Buffer.concat([...parts, directoryBytes, end, comment]);
}

/** The fixture's schemas as test entries, so a test can drop, add or change one. */
function fixtureEntries(): TestEntry[] {
  return [...readZipFiles(fixture)].map(([name, content]) => ({ name, content }));
}

function schemaEntry(name: string, schema: unknown): TestEntry {
  return { name, content: JSON.stringify(schema) };
}

/** The fixture with the schema of one listed type replaced. */
function withSchema(type: string, schema: unknown): Buffer {
  const entries = fixtureEntries().filter((entry) => JSON.parse(Buffer.from(entry.content).toString('utf8')).typeName !== type);
  return buildZip([...entries, schemaEntry('replaced.json', schema)]);
}

const tempFolders: string[] = [];

afterEach(async () => {
  await Promise.all(tempFolders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })));
});

describe('the listed types', () => {
  it('are the resource types of the rendered app.yaml after the SAM transform', () => {
    expect(HANDLER_TYPES).toEqual([
      'AWS::Lambda::Function',
      'AWS::Lambda::Permission',
      'AWS::IAM::Role',
      'AWS::Logs::LogGroup',
      'AWS::ApiGatewayV2::Api',
      'AWS::ApiGatewayV2::Stage',
      'AWS::ApiGatewayV2::DomainName',
      'AWS::ApiGatewayV2::ApiMapping',
      'AWS::DynamoDB::Table',
      'AWS::S3::Bucket',
      'AWS::S3::BucketPolicy',
      'AWS::Cognito::UserPool',
      'AWS::Cognito::UserPoolDomain',
      'AWS::Cognito::UserPoolClient',
      'AWS::Cognito::ManagedLoginBranding',
      'AWS::Amplify::App',
      'AWS::Amplify::Branch',
      'AWS::CloudWatch::Alarm',
    ]);
    expect(HANDLER_OPERATIONS).toEqual(['create', 'read', 'update', 'delete']);
  });
});

describe('handlerPermissions', () => {
  it('lists, for each listed type, the union of its create, read, update and delete handler permissions', () => {
    const permissions = handlerPermissions(fixture);
    expect(permissions).toEqual(FIXTURE_PERMISSIONS);
    expect(Object.keys(permissions)).toEqual([...HANDLER_TYPES].sort());
  });

  it('leaves out list handlers, the tagging section and unlisted types', () => {
    const actions = Object.values(handlerPermissions(fixture)).flat();
    expect(actions).not.toContain('lambda:ListFunctions');
    expect(actions).not.toContain('iam:ListRoles');
    expect(actions).not.toContain('lambda:TagResource');
    expect(actions).not.toContain('apigateway:CreateRouteOnly');
    expect(Object.keys(handlerPermissions(fixture))).not.toContain('AWS::ApiGatewayV2::Route');
  });

  it('finds a schema by its typeName, whatever its file name, and reads stored entries too', () => {
    const renamed = fixtureEntries().map((entry, index) => ({ ...entry, name: `schema-${index}.json`, method: 0 }));
    expect(handlerPermissions(buildZip(renamed))).toEqual(FIXTURE_PERMISSIONS);
  });

  it('skips entries that are not JSON files, JSON that is not an object, and schemas without a listed typeName, even two of one unlisted type', () => {
    const zip = buildZip([
      { name: 'docs/', content: '', method: 0 },
      { name: 'README.txt', content: 'not json' },
      schemaEntry('array.json', [1, 2]),
      schemaEntry('null.json', null),
      schemaEntry('number.json', 7),
      schemaEntry('no-type.json', { handlers: {} }),
      schemaEntry('numeric-type.json', { typeName: 42 }),
      schemaEntry('unlisted-a.json', { typeName: 'AWS::ApiGatewayV2::Route', handlers: {} }),
      schemaEntry('unlisted-b.json', { typeName: 'AWS::ApiGatewayV2::Route', handlers: {} }),
      ...fixtureEntries(),
    ]);
    expect(handlerPermissions(zip)).toEqual(FIXTURE_PERMISSIONS);
  });

  it('throws, naming it, when a listed type has no schema', () => {
    const entries = fixtureEntries().filter((entry) => entry.name !== 'aws-cognito-managedloginbranding.json');
    expect(() => handlerPermissions(buildZip(entries))).toThrow(
      new Error('The schema zip has no schema for AWS::Cognito::ManagedLoginBranding'),
    );
  });

  it('names every listed type that has no schema', () => {
    const entries = fixtureEntries().filter(
      (entry) => entry.name !== 'aws-lambda-function.json' && entry.name !== 'aws-cloudwatch-alarm.json',
    );
    expect(() => handlerPermissions(buildZip(entries))).toThrow(
      new Error('The schema zip has no schema for AWS::Lambda::Function, AWS::CloudWatch::Alarm'),
    );
  });

  it('throws when a listed type has two schemas', () => {
    const zip = buildZip([...fixtureEntries(), schemaEntry('copy.json', { typeName: 'AWS::S3::Bucket', handlers: {} })]);
    expect(() => handlerPermissions(zip)).toThrow(new Error('The schema zip holds two schemas for AWS::S3::Bucket'));
  });

  it('throws, naming the entry, when a JSON entry does not parse', () => {
    const zip = buildZip([...fixtureEntries(), { name: 'broken.json', content: '{"typeName": ' }]);
    expect(() => handlerPermissions(zip)).toThrow(new Error('The zip entry broken.json is not valid JSON'));
  });

  it.each([
    ['no handlers section', { typeName: 'AWS::IAM::Role' }, 'The schema of AWS::IAM::Role has no handlers'],
    ['handlers that are a list', { typeName: 'AWS::IAM::Role', handlers: [] }, 'The schema of AWS::IAM::Role has no handlers'],
    [
      'a handler that is not an object',
      { typeName: 'AWS::IAM::Role', handlers: { create: 'iam:CreateRole' } },
      'The create handler of AWS::IAM::Role has no permissions list',
    ],
    [
      'a handler without a permissions list',
      { typeName: 'AWS::IAM::Role', handlers: { create: { permissions: ['iam:CreateRole'] }, update: {} } },
      'The update handler of AWS::IAM::Role has no permissions list',
    ],
    [
      'a permission that is not a string',
      { typeName: 'AWS::IAM::Role', handlers: { delete: { permissions: [5] } } },
      'The delete handler of AWS::IAM::Role lists 5, which is not an IAM action',
    ],
    [
      'a permission without a service prefix',
      { typeName: 'AWS::IAM::Role', handlers: { read: { permissions: ['GetRole'] } } },
      'The read handler of AWS::IAM::Role lists "GetRole", which is not an IAM action',
    ],
    [
      'an empty permission',
      { typeName: 'AWS::IAM::Role', handlers: { read: { permissions: [''] } } },
      'The read handler of AWS::IAM::Role lists "", which is not an IAM action',
    ],
    [
      'a permission without an action name',
      { typeName: 'AWS::IAM::Role', handlers: { read: { permissions: ['iam:'] } } },
      'The read handler of AWS::IAM::Role lists "iam:", which is not an IAM action',
    ],
    [
      'a permission with a space in its action name',
      { typeName: 'AWS::IAM::Role', handlers: { read: { permissions: ['iam:Get Role'] } } },
      'The read handler of AWS::IAM::Role lists "iam:Get Role", which is not an IAM action',
    ],
    [
      'a permission with a leading space',
      { typeName: 'AWS::IAM::Role', handlers: { read: { permissions: [' iam:GetRole'] } } },
      'The read handler of AWS::IAM::Role lists " iam:GetRole", which is not an IAM action',
    ],
    [
      'only a list handler',
      { typeName: 'AWS::IAM::Role', handlers: { list: { permissions: ['iam:ListRoles'] } } },
      'The schema of AWS::IAM::Role lists no create, read, update or delete handler permissions',
    ],
    [
      'handlers with empty permissions lists',
      { typeName: 'AWS::IAM::Role', handlers: { create: { permissions: [] }, delete: { permissions: [] } } },
      'The schema of AWS::IAM::Role lists no create, read, update or delete handler permissions',
    ],
  ])('throws, naming the type, for a schema with %s', (_case, schema, message) => {
    expect(() => handlerPermissions(withSchema('AWS::IAM::Role', schema))).toThrow(new Error(message));
  });

  it('keeps the spelling of each action as the schema writes it', () => {
    const zip = withSchema('AWS::ApiGatewayV2::Api', {
      typeName: 'AWS::ApiGatewayV2::Api',
      handlers: { create: { permissions: ['apigateway:POST', 's3:getObject', 's3:REST.PUT.OBJECT'] } },
    });
    expect(handlerPermissions(zip)['AWS::ApiGatewayV2::Api']).toEqual(['apigateway:POST', 's3:REST.PUT.OBJECT', 's3:getObject']);
  });
});

describe('readZipFiles', () => {
  it('reads every entry of an archive made by another zip writer, with data descriptors', () => {
    const files = readZipFiles(fixture);
    expect(files.size).toBe(19);
    const role = JSON.parse((files.get('aws-iam-role.json') as Buffer).toString('utf8'));
    expect(role.typeName).toBe('AWS::IAM::Role');
  });

  it('reads stored, deflated and empty entries, local and central extra fields, comments, and a view into a larger buffer', () => {
    const zip = buildZip(
      [
        { name: 'stored.txt', content: 'stored text', method: 0, localExtra: Buffer.from([1, 0, 2, 0, 9, 9]) },
        { name: 'deflated.txt', content: 'deflated text '.repeat(20), centralExtra: Buffer.from([1, 0, 0, 0]), centralComment: 'a note' },
        { name: 'empty.txt', content: '' },
        { name: 'empty-stored.txt', content: '', method: 0 },
      ],
      { comment: 'An archive comment' },
    );
    const padded = Buffer.concat([Buffer.from('padding'), zip]);
    const files = readZipFiles(new Uint8Array(padded.buffer, padded.byteOffset + 7, zip.length));
    expect([...files.keys()]).toEqual(['stored.txt', 'deflated.txt', 'empty.txt', 'empty-stored.txt']);
    expect(files.get('stored.txt')?.toString('utf8')).toBe('stored text');
    expect(files.get('deflated.txt')?.toString('utf8')).toBe('deflated text '.repeat(20));
    expect(files.get('empty.txt')?.length).toBe(0);
    expect(files.get('empty-stored.txt')?.length).toBe(0);
  });

  it('reads a last entry whose local header ends exactly at the central directory and whose directory entry ends exactly at the end record', () => {
    const files = readZipFiles(buildZip([{ name: 'a.txt', content: 'a', method: 0 }, { name: '', content: '', method: 0 }]));
    expect([...files.keys()]).toEqual(['a.txt', '']);
    expect(files.get('')?.length).toBe(0);
  });

  it('reads an archive with no entries', () => {
    expect(readZipFiles(buildZip([])).size).toBe(0);
  });

  it.each([
    ['an empty file', Buffer.alloc(0)],
    ['a file shorter than the end record', Buffer.from('PK')],
    ['a text file', Buffer.from('These are not the schemas. '.repeat(10))],
  ])('throws for %s, which is not a zip archive', (_case, bytes) => {
    expect(() => readZipFiles(bytes)).toThrow(
      new Error('The file is not a zip archive: it has no end of central directory record'),
    );
  });

  it('does not search for the end record further back than the longest comment', () => {
    const zip = buildZip([{ name: 'a.txt', content: 'a' }]);
    const far = Buffer.concat([zip, Buffer.alloc(0xffff + 1)]);
    expect(() => readZipFiles(far)).toThrow(new Error('The file is not a zip archive: it has no end of central directory record'));
    const near = Buffer.concat([zip, Buffer.alloc(0xffff)]);
    expect(readZipFiles(near).get('a.txt')?.toString('utf8')).toBe('a');
  });

  const entry: TestEntry = { name: 'a.txt', content: 'some text' };
  const unsupported = new Error('The zip spans several disks or uses ZIP64, which this reader does not support');

  it.each<[string, TestLayout]>([
    ['a disk number', { disk: 1 }],
    ['a central directory on another disk', { directoryDisk: 1 }],
    ['entries on other disks', { diskEntries: 0 }],
    ['the ZIP64 entry count', { entries: 0xffff, diskEntries: 0xffff }],
    ['the ZIP64 directory size', { directorySize: 0xffffffff }],
    ['the ZIP64 directory offset', { directoryOffset: 0xffffffff }],
  ])('throws for %s', (_case, layout) => {
    expect(() => readZipFiles(buildZip([entry], layout))).toThrow(unsupported);
  });

  it('throws when the central directory lies outside the file', () => {
    expect(() => readZipFiles(buildZip([entry], { directoryOffset: 1000 }))).toThrow(
      new Error('The zip central directory lies outside the file'),
    );
  });

  it.each<[string, TestEntry[], TestLayout]>([
    ['a wrong signature', [{ ...entry, centralSignature: 0x12345678 }], {}],
    ['a directory too short for the entry header', [entry], { directorySize: 20 }],
    ['more entries than the directory holds', [entry], { entries: 2, diskEntries: 2 }],
    ['a name that runs past the directory', [{ ...entry, centralComment: 'note' }], { directorySize: 46 + 5 + 2 }],
  ])('throws for a central directory entry with %s', (_case, entries, layout) => {
    expect(() => readZipFiles(buildZip(entries, layout))).toThrow(
      /^Entry \d of the zip central directory is damaged$/,
    );
  });

  it('names the damaged central directory entry by its position', () => {
    expect(() => readZipFiles(buildZip([entry], { entries: 2, diskEntries: 2 }))).toThrow(
      new Error('Entry 2 of the zip central directory is damaged'),
    );
  });

  it('throws for two entries with one name', () => {
    expect(() => readZipFiles(buildZip([entry, entry]))).toThrow(new Error('The zip holds two entries named a.txt'));
  });

  it('throws for an encrypted entry', () => {
    expect(() => readZipFiles(buildZip([{ ...entry, flags: 0x0801 }]))).toThrow(new Error('The zip entry a.txt is encrypted'));
  });

  it.each<[string, TestEntry]>([
    ['a wrong signature', { ...entry, localSignature: 0x04034b51 }],
    ['an offset past the file data', { ...entry, localOffset: 1000 }],
  ])('throws for a local header with %s', (_case, damaged) => {
    expect(() => readZipFiles(buildZip([damaged]))).toThrow(new Error('The local header of the zip entry a.txt is damaged'));
  });

  it('throws when the entry data runs past the central directory', () => {
    expect(() => readZipFiles(buildZip([{ ...entry, compressedSize: 1000 }]))).toThrow(
      new Error('The data of the zip entry a.txt runs past the central directory'),
    );
  });

  it('throws for a compression method other than stored or deflate', () => {
    expect(() => readZipFiles(buildZip([{ ...entry, method: 12 }]))).toThrow(
      new Error('The zip entry a.txt uses compression method 12, which this reader does not support'),
    );
  });

  it('throws for a stored entry whose size does not match', () => {
    expect(() => readZipFiles(buildZip([{ ...entry, method: 0, size: 10 }]))).toThrow(
      new Error('The zip entry a.txt holds 9 bytes, not the 10 its directory entry declares'),
    );
  });

  it('throws for a deflated entry that inflates to fewer bytes than declared', () => {
    expect(() => readZipFiles(buildZip([{ ...entry, size: 10 }]))).toThrow(
      new Error('The zip entry a.txt holds 9 bytes, not the 10 its directory entry declares'),
    );
  });

  it('stops inflating an entry that grows past its declared size', () => {
    const bomb: TestEntry = { name: 'large.json', content: Buffer.alloc(1_000_000, 0x20), size: 100 };
    expect(() => readZipFiles(buildZip([bomb]))).toThrow(
      new Error('The zip entry large.json does not inflate to its declared 100 bytes'),
    );
  });

  it('throws for deflated data that is damaged', () => {
    expect(() => readZipFiles(buildZip([{ ...entry, method: 8, compressedSize: 2 }]))).toThrow(
      new Error('The zip entry a.txt does not inflate to its declared 9 bytes'),
    );
  });

  it('throws for an entry whose CRC-32 does not match', () => {
    expect(() => readZipFiles(buildZip([{ ...entry, crc: (crc32('some text') + 1) >>> 0 }]))).toThrow(
      new Error('The zip entry a.txt fails its CRC-32 check'),
    );
  });
});

describe('writeHandlerPermissions', () => {
  it('writes the list for a schema zip as two-space JSON with a final newline, making the folder', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'handler-permissions-'));
    tempFolders.push(folder);
    const outFile = join(folder, 'permissions', 'handler-permissions.json');
    await writeHandlerPermissions(fileURLToPath(FIXTURE), outFile);
    const text = await readFile(outFile, 'utf8');
    expect(text).toBe(formatHandlerPermissions(FIXTURE_PERMISSIONS));
    expect(text.startsWith('{\n  "AWS::Amplify::App": [\n    "amplify:CreateApp",\n')).toBe(true);
    expect(text.endsWith(']\n}\n')).toBe(true);
  });

  it.each([undefined, ''])('throws the usage when the zip path is %j', async (zipPath) => {
    await expect(writeHandlerPermissions(zipPath, join(tmpdir(), 'unused.json'))).rejects.toThrow(
      new Error('Usage: node infra/scripts/handler-permissions.ts <path to CloudformationSchema.zip>'),
    );
  });
});

describe('the committed list', () => {
  const text = readFileSync(HANDLER_PERMISSIONS_FILE, 'utf8');
  const committed = JSON.parse(text) as HandlerPermissions;

  it('lives in infra/permissions/handler-permissions.json', () => {
    expect(HANDLER_PERMISSIONS_FILE.endsWith('/infra/permissions/handler-permissions.json')).toBe(true);
  });

  it('holds exactly the listed types, in the generated format', () => {
    expect(Object.keys(committed)).toEqual([...HANDLER_TYPES].sort());
    expect(text).toBe(formatHandlerPermissions(committed));
  });

  it('holds, for each type, a sorted list of IAM actions without duplicates', () => {
    for (const actions of Object.values(committed)) {
      expect(actions.length).toBeGreaterThan(0);
      expect(actions).toEqual([...new Set(actions)].sort());
      for (const action of actions) {
        expect(action).toMatch(/^[A-Za-z0-9-]+:\S+$/);
      }
    }
  });

  it('comes from the published schemas, not from the test fixture', () => {
    expect(committed).not.toEqual(FIXTURE_PERMISSIONS);
    expect(committed['AWS::Lambda::Function']).toContain('lambda:CreateFunction');
    expect(committed['AWS::Cognito::ManagedLoginBranding']).toContain('cognito-idp:CreateManagedLoginBranding');
    expect(committed['AWS::DynamoDB::Table']).toContain('dynamodb:UpdateTimeToLive');
  });
});
