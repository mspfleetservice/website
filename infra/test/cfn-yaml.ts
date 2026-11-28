/**
 * What the template tests share: a parser for CloudFormation YAML (the short
 * forms !Ref, !Sub, !GetAtt and the other intrinsic functions, read into
 * their long JSON forms), the rendered templates of both environments, and
 * small readers for resources and policy statements.
 *
 * With TEST_INFRA_DIR set (CI), the templates are read from that folder, so
 * the tested files are the shipped files; otherwise they are rendered
 * in-process into a temporary folder once per test file.
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseDocument, type CollectionTag, type ScalarTag } from 'yaml';
import { render, TEMPLATE_NAMES, type TemplateName } from '../lib/render.ts';
import { SITE_ENV_NAMES, readSiteEnv, type SiteEnv, type SiteEnvName } from '../../src/lib/site-env.ts';

/** A parsed template value. The tests read templates loosely, as plain JSON. */
export type Json = any;

/** The intrinsic functions a short form "!Name" can stand for, by name. */
const FUNCTIONS = [
  'Base64',
  'Cidr',
  'Equals',
  'FindInMap',
  'GetAtt',
  'GetAZs',
  'If',
  'ImportValue',
  'Join',
  'Not',
  'And',
  'Or',
  'Select',
  'Split',
  'Sub',
  'Transform',
] as const;

/** The long form of a short-form value: { "Ref": x } or { "Fn::Name": x }. */
const longForm = (name: string, value: unknown): Record<string, unknown> => ({
  [name === 'Ref' ? 'Ref' : `Fn::${name}`]: value,
});

/** "!GetAtt Resource.Attribute" reads as ["Resource", "Attribute"], its list form. */
const scalarArgument = (name: string, text: string): unknown => {
  if (name !== 'GetAtt') return text;
  const dot = text.indexOf('.');
  return [text.slice(0, dot), text.slice(dot + 1)];
};

/** Every short form, as a scalar, a list and a mapping. */
const CFN_TAGS: (ScalarTag | CollectionTag)[] = ['Ref', ...FUNCTIONS].flatMap((name) => [
  { tag: `!${name}`, resolve: (text: string) => longForm(name, scalarArgument(name, text)) } as ScalarTag,
  {
    tag: `!${name}`,
    collection: 'seq',
    resolve: (seq) => longForm(name, seq.toJSON()),
  } as CollectionTag,
  {
    tag: `!${name}`,
    collection: 'map',
    resolve: (map) => longForm(name, map.toJSON()),
  } as CollectionTag,
]);

/** Parses one CloudFormation YAML template. Throws on any YAML error or warning, such as an unknown tag. */
export function parseTemplate(text: string): Json {
  const document = parseDocument(text, { customTags: CFN_TAGS, uniqueKeys: true });
  const problems = [...document.errors, ...document.warnings];
  if (problems.length > 0) throw new Error(problems.map((problem) => problem.message).join('\n'));
  return document.toJS();
}

/** One rendered template: its text and its parsed value. */
export interface Rendered {
  readonly text: string;
  readonly doc: Json;
}

/** The rendered templates of one environment, by name, with its environment file. */
export interface EnvTemplates {
  readonly env: SiteEnv;
  readonly templates: Readonly<Record<TemplateName, Rendered>>;
}

/**
 * Reads every rendered template of both environments from `dir`, or, when
 * `dir` is undefined or empty, renders them into a temporary folder first.
 * `envDir` names another folder of environment files, such as a fixture
 * folder under infra/test/fixtures/env/; the render and the returned
 * environment files then come from it.
 */
export async function loadTemplates(
  dir = process.env.TEST_INFRA_DIR,
  envDir?: string,
): Promise<Record<SiteEnvName, EnvTemplates>> {
  let root = dir;
  let scratch: string | undefined;
  if (root === undefined || root === '') {
    scratch = await mkdtemp(join(tmpdir(), 'site-render-'));
    await render(scratch, envDir === undefined ? {} : { envDir });
    root = scratch;
  }
  try {
    const entries = await Promise.all(
      SITE_ENV_NAMES.map(async (envName) => {
        const pairs = await Promise.all(
          TEMPLATE_NAMES.map(async (name) => {
            const text = await readFile(join(root, envName, `${name}.yaml`), 'utf8');
            return [name, { text, doc: parseTemplate(text) }] as const;
          }),
        );
        const templates = Object.fromEntries(pairs) as Record<TemplateName, Rendered>;
        return [envName, { env: readSiteEnv(envName, envDir), templates }] as const;
      }),
    );
    return Object.fromEntries(entries) as Record<SiteEnvName, EnvTemplates>;
  } finally {
    if (scratch !== undefined) await rm(scratch, { recursive: true, force: true });
  }
}

/** The resources of a template, as [logical ID, resource] pairs. */
export const resources = (doc: Json): [string, Json][] => Object.entries(doc.Resources ?? {});

/** The resources of one type, as [logical ID, resource] pairs. */
export const resourcesOfType = (doc: Json, type: string): [string, Json][] =>
  resources(doc).filter(([, resource]) => resource.Type === type);

/** One resource by logical ID. Throws when it is missing, so a test reads its cause. */
export function resource(doc: Json, id: string): Json {
  const found = doc.Resources?.[id];
  if (found === undefined) throw new Error(`no resource ${id}`);
  return found;
}

/** A value that may be one item or a list, as a list. */
export const list = <T>(value: T | T[] | undefined): T[] =>
  value === undefined ? [] : Array.isArray(value) ? value : [value];

/** A policy statement with its fields read as lists. */
export interface Statement {
  readonly sid: string | undefined;
  readonly effect: 'Allow' | 'Deny';
  readonly actions: string[];
  readonly resources: Json[];
  readonly condition: Json;
  readonly raw: Json;
}

/** The statements of a policy document. */
export const statementsOf = (document: Json): Statement[] =>
  list<Json>(document?.Statement).map((raw) => ({
    sid: raw.Sid,
    effect: raw.Effect,
    actions: list<string>(raw.Action),
    resources: list<Json>(raw.Resource),
    condition: raw.Condition,
    raw,
  }));

/** Every identity policy statement of a role or managed policy: its inline policies, or its document. */
export function identityStatements(res: Json): Statement[] {
  if (res.Type === 'AWS::IAM::ManagedPolicy') return statementsOf(res.Properties.PolicyDocument);
  return list<Json>(res.Properties.Policies).flatMap((policy) => statementsOf(policy.PolicyDocument));
}

/** The IAM roles and managed policies of a template, as [logical ID, resource] pairs. */
export const identityResources = (doc: Json): [string, Json][] =>
  resources(doc).filter(([, res]) => res.Type === 'AWS::IAM::Role' || res.Type === 'AWS::IAM::ManagedPolicy');

/** The text of a !Sub value, or the value itself when it is a plain string. */
export function subText(value: Json): string {
  if (typeof value === 'string') return value;
  if (value !== null && typeof value === 'object' && typeof value['Fn::Sub'] === 'string') return value['Fn::Sub'];
  throw new Error(`not a string or a !Sub string: ${JSON.stringify(value)}`);
}

/**
 * A value with its !Sub strings, !Ref values and the Arn of roles and buckets
 * resolved for one account, as CloudFormation would send them:
 * ${AWS::AccountId} and ${AWS::Region} become the account's values,
 * ${LogicalId} becomes the physical name the template gives that resource,
 * and !GetAtt Role.Arn or Bucket.Arn its ARN. Any other intrinsic function
 * throws, so a test never measures an unresolved value.
 */
export function resolveSubs(value: Json, doc: Json, accountId: string, region: string): Json {
  const nameOf = (id: string): string => {
    if (id === 'AWS::AccountId') return accountId;
    if (id === 'AWS::Region') return region;
    const props = resource(doc, id).Properties ?? {};
    const name =
      props.BucketName ?? props.RoleName ?? props.TableName ?? props.LogGroupName ?? props.TopicName ?? props.ManagedPolicyName;
    if (name === undefined) throw new Error(`no physical name for ${id}`);
    return resolveSubs(name, doc, accountId, region);
  };
  const arnOf = ([id, attribute]: [string, string]): string => {
    const type = resource(doc, id).Type;
    if (attribute === 'Arn' && type === 'AWS::IAM::Role') return `arn:aws:iam::${accountId}:role/${nameOf(id)}`;
    if (attribute === 'Arn' && type === 'AWS::S3::Bucket') return `arn:aws:s3:::${nameOf(id)}`;
    throw new Error(`cannot resolve !GetAtt ${id}.${attribute}`);
  };
  if (Array.isArray(value)) return value.map((item) => resolveSubs(item, doc, accountId, region));
  if (value === null || typeof value !== 'object') return value;
  if (typeof value['Fn::Sub'] === 'string') {
    return (value['Fn::Sub'] as string).replace(/\$\{([^}]+)\}/g, (_match, id: string) => nameOf(id));
  }
  if (typeof value.Ref === 'string') return nameOf(value.Ref);
  if (Array.isArray(value['Fn::GetAtt'])) return arnOf(value['Fn::GetAtt'] as [string, string]);
  const keys = Object.keys(value);
  if (keys.some((key) => key.startsWith('Fn::'))) throw new Error(`cannot resolve ${JSON.stringify(value)}`);
  return Object.fromEntries(keys.map((key) => [key, resolveSubs(value[key], doc, accountId, region)]));
}

/** The number of characters of a JSON value, as IAM counts a policy's size: without white space. */
export const policySize = (value: Json): number => JSON.stringify(value).replace(/\s/g, '').length;

/** Escapes a text for use inside a regular expression. */
export const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Whether `text` holds `value` as a whole host, address, ID or name: not as
 * part of a longer one. "mspfleetservice.com" is not found in
 * "dev.mspfleetservice.com" or in "service@mspfleetservice.com".
 */
export const holdsWhole = (text: string, value: string): boolean =>
  new RegExp(`(?<![A-Za-z0-9.@_-])${escapeRegExp(value)}(?![A-Za-z0-9_-]|\\.[A-Za-z0-9])`).test(text);
