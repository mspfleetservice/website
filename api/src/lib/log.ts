/**
 * The only writer of log lines (section 7, "Logging of personal data").
 *
 * Each line is one JSON object with fields from a fixed allow-list. A field
 * that is not on the list, or a value of the wrong kind, is refused with a
 * TypeError that names the field and never the value, so emails, names,
 * phone numbers, titles, bodies, cookies, OAuth values, tokens and presigned
 * URLs have no way into a log line. Lines go straight to standard output, as
 * the Lambda guide shows for embedded metric format logs, so the runtime adds
 * no prefix and CloudWatch extracts the metric
 * (https://docs.aws.amazon.com/lambda/latest/dg/nodejs-logging.html).
 *
 * A line marked as a server error carries the `ServerErrors` metric in
 * embedded metric format: namespace `SiteApp`, no dimensions, value 1
 * (https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/CloudWatch_Embedded_Metric_Format_Specification.html).
 */
import { CATCH_ALL_ROUTE_KEYS, routes, routeKey } from '../routes.ts';
import { isUuidV4 } from './keys.ts';
import { systemClock, type Clock } from './clock.ts';

export type LogLevel = 'info' | 'warn' | 'error';

/** The audit events: sign-in, sign-out and every admin write. */
export const AUDIT_EVENTS = [
  'signin_ok',
  'signin_fail',
  'signout',
  'customer_create',
  'login_off',
  'login_on',
  'invite_resend',
  'receipt_add',
  'receipt_delete',
] as const;

export type AuditEvent = (typeof AUDIT_EVENTS)[number];

/**
 * Every event a line can name: the audit events, `request` for the one line
 * each answered request gets, and `partial_create` for a customer whose
 * Cognito user could not be undone (section 3.3).
 */
export type LogEvent = AuditEvent | 'request' | 'partial_create';

export interface LogFields {
  level: LogLevel;
  event?: LogEvent;
  /** The API Gateway request ID. */
  requestId?: string;
  /** The routeKey, such as `GET /api/receipts/{receiptId}/file`, or a catch-all one such as `GET /{proxy+}`: the template, never the filled-in path. */
  route?: string;
  status?: number;
  latencyMs?: number;
  role?: 'customer' | 'admin';
  customerId?: string;
  receiptId?: string;
  /** The Cognito `sub` of the administrator who made a change. */
  actorSub?: string;
  /** The Cognito `sub` of a customer user; only on a `partial_create` line. */
  cognitoSub?: string;
  /** `event.requestContext.http.sourceIp`. */
  viewerIp?: string;
  /** A snake_case code, such as `unhandled`. */
  errorCode?: string;
  /** An error's `name`, never its message or stack. */
  errorName?: string;
}

/** The fields a caller may set. The logger itself adds only `_aws` and `ServerErrors`. */
export const LOG_FIELDS = [
  'level',
  'event',
  'requestId',
  'route',
  'status',
  'latencyMs',
  'role',
  'customerId',
  'receiptId',
  'actorSub',
  'cognitoSub',
  'viewerIp',
  'errorCode',
  'errorName',
] as const satisfies readonly (keyof LogFields)[];

export const METRIC_NAMESPACE = 'SiteApp';
export const SERVER_ERRORS_METRIC = 'ServerErrors';

export type LogWriter = (line: string) => void;

export interface Logger {
  /** Writes one line. */
  write(fields: LogFields): void;
  /** Writes one line that also adds 1 to the `ServerErrors` metric: every 5xx answer, and the top-level catch. */
  serverError(fields: LogFields): void;
}

const levels: ReadonlySet<string> = new Set(['info', 'warn', 'error']);
const events: ReadonlySet<string> = new Set([...AUDIT_EVENTS, 'request', 'partial_create']);
const roles: ReadonlySet<string> = new Set(['customer', 'admin']);
const routeKeys: ReadonlySet<string> = new Set([...routes.map(routeKey), ...CATCH_ALL_ROUTE_KEYS]);

/** API Gateway request IDs, such as `JKJaXmPLvHcESHA=`: letters, digits and `+ / = _ . -`. */
const REQUEST_ID = /^[A-Za-z0-9+/=_.-]{1,128}$/;
/** An IPv4 or IPv6 address, by its characters. */
const IP = /^[0-9A-Fa-f:.]{2,45}$/;
const ERROR_CODE = /^[a-z][a-z0-9_]{0,63}$/;
/** An identifier, as error classes are named. */
const ERROR_NAME = /^[A-Za-z_$][A-Za-z0-9_$]{0,99}$/;
/** A Cognito sub: not validated strictly, but no spaces, control characters, `@` or `#`. */
const SUB = /^[^\s@#\p{Cc}]{1,128}$/u;

const isCount = (value: unknown): boolean => Number.isSafeInteger(value) && (value as number) >= 0;
const matches =
  (pattern: RegExp) =>
  (value: unknown): boolean =>
    typeof value === 'string' && pattern.test(value);

const valueChecks: Record<(typeof LOG_FIELDS)[number], (value: unknown) => boolean> = {
  level: (value) => typeof value === 'string' && levels.has(value),
  event: (value) => typeof value === 'string' && events.has(value),
  requestId: matches(REQUEST_ID),
  route: (value) => typeof value === 'string' && routeKeys.has(value),
  status: (value) => isCount(value) && (value as number) >= 100 && (value as number) <= 599,
  latencyMs: isCount,
  role: (value) => typeof value === 'string' && roles.has(value),
  customerId: isUuidV4,
  receiptId: isUuidV4,
  actorSub: matches(SUB),
  cognitoSub: matches(SUB),
  viewerIp: matches(IP),
  errorCode: matches(ERROR_CODE),
  errorName: matches(ERROR_NAME),
};

const allowed: ReadonlySet<string> = new Set(LOG_FIELDS);

/**
 * True when `value` may be written as `field`. Callers check values that come
 * from the request, such as the request ID and the viewer's IP, and leave out
 * the ones that fail, instead of letting the line be refused.
 */
export function isLoggable(field: (typeof LOG_FIELDS)[number], value: unknown): boolean {
  return valueChecks[field](value);
}

/** Checks a line's fields and returns them in allow-list order. */
function checked(fields: LogFields): Record<string, unknown> {
  const record = fields as unknown as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!allowed.has(key)) throw new TypeError(`The log field "${key}" is not on the allow-list.`);
  }
  if (record.level === undefined) throw new TypeError('A log line needs a level.');
  if (record.cognitoSub !== undefined && record.event !== 'partial_create') {
    throw new TypeError('The log field "cognitoSub" is allowed only on a partial_create line.');
  }
  const line: Record<string, unknown> = {};
  for (const key of LOG_FIELDS) {
    const value = record[key];
    if (value === undefined) continue;
    if (!valueChecks[key](value)) throw new TypeError(`The log field "${key}" has a value of the wrong kind.`);
    line[key] = value;
  }
  return line;
}

/** The embedded-metric members that add 1 to `ServerErrors`, timed at `epochMs`. */
export function serverErrorMetric(epochMs: number): { _aws: object; ServerErrors: 1 } {
  return {
    _aws: {
      Timestamp: epochMs,
      CloudWatchMetrics: [
        { Namespace: METRIC_NAMESPACE, Dimensions: [[]], Metrics: [{ Name: SERVER_ERRORS_METRIC, Unit: 'Count' }] },
      ],
    },
    ServerErrors: 1,
  };
}

/**
 * The `name` of a thrown value when it is a plain identifier, otherwise
 * `Error`. Nothing else of the value is read: not its message, its stack or
 * its other properties.
 */
export function errorNameOf(thrown: unknown): string {
  if (typeof thrown === 'object' && thrown !== null) {
    try {
      const name: unknown = (thrown as { name?: unknown }).name;
      if (typeof name === 'string' && ERROR_NAME.test(name)) return name;
    } catch {
      // A getter that throws tells nothing more.
    }
  }
  return 'Error';
}

/** Writes each line and a newline to standard output, with no prefix. */
export const stdoutWriter: LogWriter = (line) => {
  process.stdout.write(`${line}\n`);
};

/** A logger that hands each finished line to `writer`; the tests pass one that collects them. */
export function createLogger(writer: LogWriter = stdoutWriter, clock: Clock = systemClock): Logger {
  return {
    write(fields) {
      writer(JSON.stringify(checked(fields)));
    },
    serverError(fields) {
      writer(JSON.stringify({ ...checked(fields), ...serverErrorMetric(clock.now()) }));
    },
  };
}

/** The logger of the running function. */
export const logger: Logger = createLogger();
