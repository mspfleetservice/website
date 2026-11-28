/**
 * Builds the list of handler permissions that the site-cfn role must allow.
 *
 * CloudFormation publishes, for each Region, a zip of resource provider
 * schemas, one JSON file per resource type
 * (https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/resource-type-schemas.html).
 * A schema lists the permissions each of its handlers needs
 * (https://docs.aws.amazon.com/cloudcontrolapi/latest/userguide/resource-types.html).
 * For every resource type of the rendered app.yaml after the SAM transform,
 * the list holds the union of the create, read, update and delete handler
 * permissions; the permissions of the list handler and of the tagging section
 * are not part of it.
 *
 * Node has no zip reader, so this module reads the archive itself, following
 * the PKWARE .ZIP File Format Specification (APPNOTE.TXT,
 * https://pkware.cachefly.net/webdocs/casestudies/APPNOTE.TXT): the end of
 * central directory record, the central directory, the local file headers,
 * and stored or deflated data, checked against each entry's size and CRC-32.
 * The archive is downloaded data, so every offset and size is checked before
 * it is used, and no entry is ever written to disk.
 *
 * The module has no code that runs on import. Its one-line entry,
 * infra/scripts/handler-permissions.ts, writes the committed list.
 */
import { Buffer } from 'node:buffer';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, inflateRawSync } from 'node:zlib';

/**
 * The resource types of the rendered app.yaml after the SAM transform. The
 * transform writes an HTTP API's routes and integrations into the API's
 * OpenAPI body and creates no AWS::ApiGatewayV2::Route or Integration
 * resource
 * (https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/sam-specification-generated-resources-httpapi.html),
 * so neither type is listed.
 */
export const HANDLER_TYPES: readonly string[] = [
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
];

/** The handlers whose permissions the list holds. */
export const HANDLER_OPERATIONS: readonly string[] = ['create', 'read', 'update', 'delete'];

/** The committed list, infra/permissions/handler-permissions.json. */
export const HANDLER_PERMISSIONS_FILE = fileURLToPath(
  new URL('../permissions/handler-permissions.json', import.meta.url),
);

/** Each listed resource type, mapped to its handler permissions, sorted and without duplicates. */
export type HandlerPermissions = Record<string, string[]>;

/** An IAM action as the schemas write it: a service prefix, a colon and an action name. */
const ACTION = /^[A-Za-z0-9-]+:\S+$/;

const END_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const END_SIZE = 22;
const CENTRAL_SIZE = 46;
const LOCAL_SIZE = 30;
const MAX_COMMENT = 0xffff;
const STORED = 0;
const DEFLATED = 8;
const ENCRYPTED_FLAG = 0x1;

interface ZipEntry {
  name: string;
  flags: number;
  method: number;
  crc: number;
  compressedSize: number;
  size: number;
  localOffset: number;
}

/**
 * Reads every entry of a zip archive into memory, keyed by its name. It throws
 * on an archive it cannot read exactly: a missing or damaged record, an entry
 * outside the file, encryption, a compression method other than stored or
 * deflate, a size or CRC-32 that does not match, two entries with one name,
 * several disks, or ZIP64.
 */
export function readZipFiles(zip: Uint8Array): Map<string, Buffer> {
  const buffer = Buffer.from(zip.buffer, zip.byteOffset, zip.byteLength);
  const end = findEndOfCentralDirectory(buffer);
  const disk = buffer.readUInt16LE(end + 4);
  const directoryDisk = buffer.readUInt16LE(end + 6);
  const diskEntries = buffer.readUInt16LE(end + 8);
  const entries = buffer.readUInt16LE(end + 10);
  const directorySize = buffer.readUInt32LE(end + 12);
  const directoryOffset = buffer.readUInt32LE(end + 16);
  if (
    disk !== 0 ||
    directoryDisk !== 0 ||
    diskEntries !== entries ||
    entries === 0xffff ||
    directorySize === 0xffffffff ||
    directoryOffset === 0xffffffff
  ) {
    throw new Error('The zip spans several disks or uses ZIP64, which this reader does not support');
  }
  const directoryEnd = directoryOffset + directorySize;
  if (directoryEnd > end) {
    throw new Error('The zip central directory lies outside the file');
  }
  const files = new Map<string, Buffer>();
  let offset = directoryOffset;
  for (let index = 1; index <= entries; index += 1) {
    if (offset + CENTRAL_SIZE > directoryEnd || buffer.readUInt32LE(offset) !== CENTRAL_SIGNATURE) {
      throw new Error(`Entry ${index} of the zip central directory is damaged`);
    }
    const nameLength = buffer.readUInt16LE(offset + 28);
    const next =
      offset + CENTRAL_SIZE + nameLength + buffer.readUInt16LE(offset + 30) + buffer.readUInt16LE(offset + 32);
    if (next > directoryEnd) {
      throw new Error(`Entry ${index} of the zip central directory is damaged`);
    }
    const entry: ZipEntry = {
      name: buffer.toString('utf8', offset + CENTRAL_SIZE, offset + CENTRAL_SIZE + nameLength),
      flags: buffer.readUInt16LE(offset + 8),
      method: buffer.readUInt16LE(offset + 10),
      crc: buffer.readUInt32LE(offset + 16),
      compressedSize: buffer.readUInt32LE(offset + 20),
      size: buffer.readUInt32LE(offset + 24),
      localOffset: buffer.readUInt32LE(offset + 42),
    };
    if (files.has(entry.name)) {
      throw new Error(`The zip holds two entries named ${entry.name}`);
    }
    files.set(entry.name, readEntry(buffer, entry, directoryOffset));
    offset = next;
  }
  return files;
}

/** The offset of the end of central directory record, which ends the file after at most a 65,535-byte comment. */
function findEndOfCentralDirectory(buffer: Buffer): number {
  const last = buffer.length - END_SIZE;
  const first = Math.max(0, last - MAX_COMMENT);
  for (let offset = last; offset >= first; offset -= 1) {
    if (buffer.readUInt32LE(offset) === END_SIGNATURE) {
      return offset;
    }
  }
  throw new Error('The file is not a zip archive: it has no end of central directory record');
}

/** The content of one entry. File data lies before the central directory, which starts at dataEnd. */
function readEntry(buffer: Buffer, entry: ZipEntry, dataEnd: number): Buffer {
  const { name } = entry;
  if ((entry.flags & ENCRYPTED_FLAG) !== 0) {
    throw new Error(`The zip entry ${name} is encrypted`);
  }
  const local = entry.localOffset;
  if (local + LOCAL_SIZE > dataEnd || buffer.readUInt32LE(local) !== LOCAL_SIGNATURE) {
    throw new Error(`The local header of the zip entry ${name} is damaged`);
  }
  const start = local + LOCAL_SIZE + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
  if (start + entry.compressedSize > dataEnd) {
    throw new Error(`The data of the zip entry ${name} runs past the central directory`);
  }
  const data = buffer.subarray(start, start + entry.compressedSize);
  let content: Buffer;
  if (entry.method === STORED) {
    content = data;
  } else if (entry.method === DEFLATED) {
    content = inflate(name, data, entry.size);
  } else {
    throw new Error(`The zip entry ${name} uses compression method ${entry.method}, which this reader does not support`);
  }
  if (content.length !== entry.size) {
    throw new Error(`The zip entry ${name} holds ${content.length} bytes, not the ${entry.size} its directory entry declares`);
  }
  if (crc32(content) !== entry.crc) {
    throw new Error(`The zip entry ${name} fails its CRC-32 check`);
  }
  return content;
}

/** Inflates deflated data, stopping as soon as it grows past its declared size. */
function inflate(name: string, data: Buffer, size: number): Buffer {
  try {
    return inflateRawSync(data, { maxOutputLength: Math.max(size, 1) });
  } catch (error) {
    throw new Error(`The zip entry ${name} does not inflate to its declared ${size} bytes`, { cause: error });
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseJson(name: string, content: Buffer): unknown {
  try {
    return JSON.parse(content.toString('utf8'));
  } catch (error) {
    throw new Error(`The zip entry ${name} is not valid JSON`, { cause: error });
  }
}

/**
 * Builds the handler permissions of every type in HANDLER_TYPES from a
 * resource schema zip. It finds each schema by its typeName, not by its file
 * name, and throws, naming the types, when a listed type has no schema, two
 * schemas, or a schema without create, read, update or delete permissions.
 */
export function handlerPermissions(zip: Uint8Array): HandlerPermissions {
  const wanted = new Set(HANDLER_TYPES);
  const schemas = new Map<string, Record<string, unknown>>();
  for (const [name, content] of readZipFiles(zip)) {
    if (!name.endsWith('.json')) {
      continue;
    }
    const schema = parseJson(name, content);
    if (!isRecord(schema)) {
      continue;
    }
    const typeName = schema.typeName;
    if (typeof typeName !== 'string' || !wanted.has(typeName)) {
      continue;
    }
    if (schemas.has(typeName)) {
      throw new Error(`The schema zip holds two schemas for ${typeName}`);
    }
    schemas.set(typeName, schema);
  }
  const missing = HANDLER_TYPES.filter((type) => !schemas.has(type));
  if (missing.length > 0) {
    throw new Error(`The schema zip has no schema for ${missing.join(', ')}`);
  }
  const permissions: HandlerPermissions = {};
  for (const type of [...HANDLER_TYPES].sort()) {
    permissions[type] = permissionsOf(type, schemas.get(type) as Record<string, unknown>);
  }
  return permissions;
}

/** The union of one schema's create, read, update and delete handler permissions, sorted. */
function permissionsOf(type: string, schema: Record<string, unknown>): string[] {
  const handlers = schema.handlers;
  if (!isRecord(handlers)) {
    throw new Error(`The schema of ${type} has no handlers`);
  }
  const actions = new Set<string>();
  for (const operation of HANDLER_OPERATIONS) {
    const handler = handlers[operation];
    if (handler === undefined) {
      continue;
    }
    if (!isRecord(handler) || !Array.isArray(handler.permissions)) {
      throw new Error(`The ${operation} handler of ${type} has no permissions list`);
    }
    for (const permission of handler.permissions) {
      if (typeof permission !== 'string' || !ACTION.test(permission)) {
        throw new Error(`The ${operation} handler of ${type} lists ${JSON.stringify(permission)}, which is not an IAM action`);
      }
      actions.add(permission);
    }
  }
  if (actions.size === 0) {
    throw new Error(`The schema of ${type} lists no create, read, update or delete handler permissions`);
  }
  return [...actions].sort();
}

/** The text of the committed file: two-space JSON and a final newline. */
export function formatHandlerPermissions(permissions: HandlerPermissions): string {
  return `${JSON.stringify(permissions, null, 2)}\n`;
}

/**
 * Reads the schema zip at zipPath and writes the list to outFile. The entry
 * passes the zip path from its command line, so a missing path throws the
 * usage.
 */
export async function writeHandlerPermissions(zipPath: string | undefined, outFile: string): Promise<void> {
  if (!zipPath) {
    throw new Error('Usage: node infra/scripts/handler-permissions.ts <path to CloudformationSchema.zip>');
  }
  const permissions = handlerPermissions(await readFile(zipPath));
  await mkdir(dirname(outFile), { recursive: true });
  await writeFile(outFile, formatHandlerPermissions(permissions));
}
