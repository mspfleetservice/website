/**
 * The Lambda environment variables, read and checked once (section 8.4 of the
 * specification). The template sets the same variables on all three
 * functions, and Lambda itself sets `AWS_REGION`
 * (https://docs.aws.amazon.com/lambda/latest/dg/configuration-envvars.html).
 * A missing, empty or malformed variable fails with its name, so a template
 * mistake shows on the first request instead of as wrong behavior.
 */

/** The values of one user pool that the functions need. */
export interface PoolConfig {
  /** The user pool ID, such as `us-east-1_ExAmPlE`. */
  readonly poolId: string;
  /** The app client ID of the confidential client. */
  readonly clientId: string;
  /**
   * The managed-login host the API sends people to: `{CustomerLoginDomain}`
   * or `{AdminLoginDomain}`, or, while the environment still has the prefix
   * domains, `<prefix>.auth.us-east-1.amazoncognito.com` (section 8.1).
   */
  readonly loginDomain: string;
  /**
   * The `iss` of the pool's ID tokens, `https://cognito-idp.<Region>.amazonaws.com/<user pool ID>`
   * (https://docs.aws.amazon.com/cognito/latest/developerguide/amazon-cognito-user-pools-using-the-id-token.html).
   */
  readonly issuer: string;
}

export interface Config {
  /** The Region the functions and both user pools run in. */
  readonly region: string;
  /** `site-data`. */
  readonly tableName: string;
  /** `site-receipts-<account ID>`. */
  readonly receiptsBucket: string;
  /**
   * `https://{PortalDomain}`: the only `Origin` a customer route accepts, and
   * the base of every redirect to a page of the customers' app (D39).
   */
  readonly portalOrigin: string;
  /**
   * `https://{AdminDomain}`: the only `Origin` an admin route accepts, and the
   * base of every redirect to a page of the admin app (D39).
   */
  readonly adminOrigin: string;
  /** `https://{ApiDomain}`: the base of the OAuth redirect URIs. */
  readonly apiOrigin: string;
  readonly customer: PoolConfig;
  readonly admin: PoolConfig;
}

/** Every variable the functions read: the ones the template sets, then `AWS_REGION`, which Lambda sets. */
export const CONFIG_VARIABLES = [
  'TABLE_NAME',
  'RECEIPTS_BUCKET',
  'PORTAL_ORIGIN',
  'ADMIN_ORIGIN',
  'API_ORIGIN',
  'CUSTOMER_POOL_ID',
  'CUSTOMER_CLIENT_ID',
  'CUSTOMER_LOGIN_DOMAIN',
  'ADMIN_POOL_ID',
  'ADMIN_CLIENT_ID',
  'ADMIN_LOGIN_DOMAIN',
  'AWS_REGION',
] as const;

export type ConfigVariable = (typeof CONFIG_VARIABLES)[number];

/** A variable is missing, empty or malformed. The message names the variable, never its value. */
export class ConfigError extends Error {
  override readonly name = 'ConfigError';
}

/** A host name of lowercase letters, digits, dots and hyphens. */
const HOST = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;

/**
 * The patterns Cognito documents for a user pool ID and an app client ID
 * (https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_DescribeUserPoolClient.html).
 */
const POOL_ID = /^[\w-]+_[0-9a-zA-Z]+$/;
const CLIENT_ID = /^[\w+]+$/;

/** S3 bucket names: 3 to 63 lowercase letters, digits, dots and hyphens. */
const BUCKET = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;

/** DynamoDB table names: 3 to 255 letters, digits, `_`, `-` and `.`. */
const TABLE = /^[a-zA-Z0-9_.-]{3,255}$/;

/** A Region code, such as `us-east-1`. */
const REGION = /^[a-z]{2}(?:-[a-z]+)+-\d+$/;

/** An origin `https://<host>`: no port, no path and no trailing slash. */
function isHttpsOrigin(value: string): boolean {
  return value.startsWith('https://') && HOST.test(value.slice('https://'.length));
}

const checks: Record<ConfigVariable, (value: string) => boolean> = {
  TABLE_NAME: (value) => TABLE.test(value),
  RECEIPTS_BUCKET: (value) => BUCKET.test(value),
  PORTAL_ORIGIN: isHttpsOrigin,
  ADMIN_ORIGIN: isHttpsOrigin,
  API_ORIGIN: isHttpsOrigin,
  CUSTOMER_POOL_ID: (value) => POOL_ID.test(value),
  CUSTOMER_CLIENT_ID: (value) => CLIENT_ID.test(value),
  CUSTOMER_LOGIN_DOMAIN: (value) => HOST.test(value),
  ADMIN_POOL_ID: (value) => POOL_ID.test(value),
  ADMIN_CLIENT_ID: (value) => CLIENT_ID.test(value),
  ADMIN_LOGIN_DOMAIN: (value) => HOST.test(value),
  AWS_REGION: (value) => REGION.test(value),
};

/** Reads and checks every variable from `env`, failing on the first bad one. */
export function readConfig(env: Readonly<Record<string, string | undefined>>): Config {
  const value = (name: ConfigVariable): string => {
    const raw = env[name];
    if (raw === undefined || raw.trim() === '') throw new ConfigError(`The environment variable ${name} is missing or empty.`);
    if (!checks[name](raw)) throw new ConfigError(`The environment variable ${name} is not valid.`);
    return raw;
  };
  const pool = (prefix: 'CUSTOMER' | 'ADMIN'): PoolConfig => {
    const poolId = value(`${prefix}_POOL_ID`);
    return Object.freeze({
      poolId,
      clientId: value(`${prefix}_CLIENT_ID`),
      loginDomain: value(`${prefix}_LOGIN_DOMAIN`),
      issuer: `https://cognito-idp.${region}.amazonaws.com/${poolId}`,
    });
  };
  const region = value('AWS_REGION');
  const tableName = value('TABLE_NAME');
  const receiptsBucket = value('RECEIPTS_BUCKET');
  const portalOrigin = value('PORTAL_ORIGIN');
  const adminOrigin = value('ADMIN_ORIGIN');
  // Each origin names one app (D39), so the two must differ.
  if (portalOrigin === adminOrigin) throw new ConfigError('The environment variables PORTAL_ORIGIN and ADMIN_ORIGIN must differ.');
  return Object.freeze({
    region,
    tableName,
    receiptsBucket,
    portalOrigin,
    adminOrigin,
    apiOrigin: value('API_ORIGIN'),
    customer: pool('CUSTOMER'),
    admin: pool('ADMIN'),
  });
}

let loaded: Config | undefined;

/** The configuration of this function, read from `process.env` on the first call and kept. */
export function getConfig(): Config {
  loaded ??= readConfig(process.env);
  return loaded;
}
