/**
 * The logger writes only fields on the allow-list (section 7), refuses any
 * other field or a value of the wrong kind without echoing the value, and
 * writes the ServerErrors metric in the documented embedded metric format.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { manualClock } from '../../src/lib/clock.ts';
import { CATCH_ALL_ROUTE_KEYS } from '../../src/routes.ts';
import {
  AUDIT_EVENTS,
  LOG_FIELDS,
  createLogger,
  errorNameOf,
  isLoggable,
  logger,
  serverErrorMetric,
  stdoutWriter,
  type LogFields,
} from '../../src/lib/log.ts';

const customerId = '0b7f4a3e-2c1d-4e5f-8a9b-1c2d3e4f5a6b';
const receiptId = '3c2b1a09-8f7e-4d6c-9b5a-4e3d2c1b0a99';
const sub = '94c8f4e8-4031-70a7-ab6d-11e8c1b2a3f4';

function collect(start = 1_800_000_000_000): { lines: string[]; log: ReturnType<typeof createLogger> } {
  const lines: string[] = [];
  return { lines, log: createLogger((line) => lines.push(line), manualClock(start)) };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the allow-list', () => {
  it('is exactly the fields of section 7', () => {
    expect([...LOG_FIELDS]).toEqual([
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
    ]);
  });

  it('names the audit events of section 7', () => {
    expect([...AUDIT_EVENTS]).toEqual([
      'signin_ok',
      'signin_fail',
      'signout',
      'customer_create',
      'login_off',
      'login_on',
      'invite_resend',
      'receipt_add',
      'receipt_delete',
    ]);
  });
});

describe('write', () => {
  it('writes one JSON line with every allowed field, in allow-list order', () => {
    const { lines, log } = collect();
    log.write({
      viewerIp: '203.0.113.7',
      level: 'info',
      event: 'receipt_add',
      requestId: 'JKJaXmPLvHcESHA=',
      route: 'POST /api/admin/customers/{customerId}/receipts',
      status: 201,
      latencyMs: 0,
      role: 'admin',
      customerId,
      receiptId,
      actorSub: sub,
      errorCode: 'none_here',
      errorName: 'Error',
    });
    expect(lines).toHaveLength(1);
    expect(Object.keys(JSON.parse(lines[0]) as object)).toEqual([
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
      'viewerIp',
      'errorCode',
      'errorName',
    ]);
    expect(lines[0]).not.toContain('\n');
  });

  it('leaves out fields that are undefined', () => {
    const { lines, log } = collect();
    log.write({ level: 'warn', event: 'signin_fail', requestId: undefined });
    expect(lines).toEqual(['{"level":"warn","event":"signin_fail"}']);
  });

  it('writes the cognitoSub only on a partial_create line', () => {
    const { lines, log } = collect();
    log.write({ level: 'error', event: 'partial_create', cognitoSub: sub, actorSub: sub });
    expect(JSON.parse(lines[0])).toEqual({ level: 'error', event: 'partial_create', actorSub: sub, cognitoSub: sub });
    expect(() => log.write({ level: 'info', event: 'customer_create', cognitoSub: sub })).toThrow(
      'The log field "cognitoSub" is allowed only on a partial_create line.',
    );
    expect(() => log.write({ level: 'info', cognitoSub: sub })).toThrow(TypeError);
  });

  it.each([
    ['email', 'maria.lopez@example.com'],
    ['message', 'Could not save the receipt'],
    ['stack', 'Error: x\n    at handler'],
    ['companyName', 'Alder Freight'],
    ['title', 'Brake job'],
    ['body', '{}'],
    ['cookie', '__Host-Http-customer-session=abc'],
    ['token', 'eyJhbGciOi'],
    ['url', 'https://example.com/?X-Amz-Signature=abc'],
    ['_aws', '{}'],
    ['ServerErrors', 1],
    ['__proto__', 'x'],
  ])('refuses the field %s, naming the field and never the value', (field, value) => {
    const { lines, log } = collect();
    const fields = JSON.parse(JSON.stringify({ level: 'info' })) as Record<string, unknown>;
    Object.defineProperty(fields, field, { value, enumerable: true });
    expect(() => log.write(fields as unknown as LogFields)).toThrow(`The log field "${field}" is not on the allow-list.`);
    try {
      log.write(fields as unknown as LogFields);
    } catch (error) {
      expect((error as Error).message).not.toContain(String(value));
    }
    expect(() => log.serverError(fields as unknown as LogFields)).toThrow(TypeError);
    expect(lines).toEqual([]);
  });

  it('needs a level', () => {
    const { log } = collect();
    expect(() => log.write({ event: 'signout' } as LogFields)).toThrow('A log line needs a level.');
  });

  const wrongValues: [keyof LogFields, unknown][] = [
    ['level', 'debug'],
    ['level', 1],
    ['event', 'customer_update'],
    ['event', 7],
    ['requestId', 'id with spaces'],
    ['requestId', 'maria.lopez@example.com'],
    ['requestId', ''],
    ['route', 'GET /api/receipts/0b7f4a3e-2c1d-4e5f-8a9b-1c2d3e4f5a6b/file'],
    ['route', 1],
    ['route', '$default'],
    ['route', 'OPTIONS /{proxy+}'],
    ['route', 'ANY /{proxy+}'],
    ['route', 'GET /api/no-such'],
    ['route', 'GET /{proxy+}/api/no-such'],
    ['status', 99],
    ['status', 600],
    ['status', 200.5],
    ['status', '200'],
    ['latencyMs', -1],
    ['latencyMs', 1.5],
    ['role', 'owner'],
    ['role', null],
    ['customerId', 'CUSTOMER#0b7f4a3e-2c1d-4e5f-8a9b-1c2d3e4f5a6b'],
    ['receiptId', 'maria.lopez@example.com'],
    ['actorSub', 'maria.lopez@example.com'],
    ['actorSub', ''],
    ['actorSub', 'a b'],
    ['viewerIp', 'maria.lopez@example.com'],
    ['viewerIp', '203.0.113.7 (Chrome)'],
    ['errorCode', 'Unhandled'],
    ['errorCode', 'unhandled: maria.lopez@example.com'],
    ['errorName', 'Error: maria.lopez@example.com'],
    ['errorName', '1Error'],
    ['errorName', {}],
  ];

  it.each(wrongValues)('refuses %s with the value %j, naming the field only', (field, value) => {
    const { lines, log } = collect();
    const fields = (field === 'level' ? { level: value } : { level: 'info', [field]: value }) as unknown as LogFields;
    expect(() => log.write(fields)).toThrow(`The log field "${field}" has a value of the wrong kind.`);
    try {
      log.write(fields);
    } catch (error) {
      if (typeof value === 'string' && value !== '') expect((error as Error).message).not.toContain(value);
    }
    expect(lines).toEqual([]);
  });

  it('accepts each catch-all routeKey as a route, a template that holds no part of the path', () => {
    const { lines, log } = collect();
    for (const route of CATCH_ALL_ROUTE_KEYS) log.write({ level: 'info', event: 'request', route, status: 404 });
    expect(lines.map((line) => (JSON.parse(line) as { route: string }).route)).toEqual(CATCH_ALL_ROUTE_KEYS);
  });

  it('accepts an IPv6 viewer address and every status from 100 to 599', () => {
    const { lines, log } = collect();
    log.write({ level: 'info', viewerIp: '2001:db8::7', status: 100 });
    log.write({ level: 'info', status: 599 });
    expect(lines).toHaveLength(2);
  });
});

describe('isLoggable', () => {
  it('answers the same checks the logger applies, without throwing', () => {
    expect(isLoggable('requestId', 'JKJaXmPLvHcESHA=')).toBe(true);
    expect(isLoggable('requestId', 'a b')).toBe(false);
    expect(isLoggable('viewerIp', '203.0.113.7')).toBe(true);
    expect(isLoggable('viewerIp', undefined)).toBe(false);
  });
});

describe('serverError and the embedded metric', () => {
  it('writes the ServerErrors metric in the documented shape, timed by the clock', () => {
    const { lines, log } = collect(1_800_000_000_123);
    log.serverError({ level: 'error', errorCode: 'unhandled', errorName: 'TypeError' });
    expect(JSON.parse(lines[0])).toEqual({
      level: 'error',
      errorCode: 'unhandled',
      errorName: 'TypeError',
      _aws: {
        Timestamp: 1_800_000_000_123,
        CloudWatchMetrics: [{ Namespace: 'SiteApp', Dimensions: [[]], Metrics: [{ Name: 'ServerErrors', Unit: 'Count' }] }],
      },
      ServerErrors: 1,
    });
  });

  it('builds the metric members on their own', () => {
    expect(serverErrorMetric(5)).toEqual({
      _aws: { Timestamp: 5, CloudWatchMetrics: [{ Namespace: 'SiteApp', Dimensions: [[]], Metrics: [{ Name: 'ServerErrors', Unit: 'Count' }] }] },
      ServerErrors: 1,
    });
  });

  it('checks the fields of a metric line too', () => {
    const { lines, log } = collect();
    expect(() => log.serverError({ level: 'error', errorName: 'bad name' })).toThrow(TypeError);
    expect(lines).toEqual([]);
  });
});

describe('errorNameOf', () => {
  class ReceiptSaveError extends Error {
    override name = 'ReceiptSaveError';
  }

  it('gives the name of an error, and nothing of its message', () => {
    expect(errorNameOf(new TypeError('maria.lopez@example.com'))).toBe('TypeError');
    expect(errorNameOf(new ReceiptSaveError('x'))).toBe('ReceiptSaveError');
    expect(errorNameOf({ name: 'ConditionalCheckFailedException', message: 'secret' })).toBe('ConditionalCheckFailedException');
  });

  it.each([
    ['a string', 'maria.lopez@example.com'],
    ['a number', 42],
    ['null', null],
    ['undefined', undefined],
    ['an object without a name', {}],
    ['a name that is not an identifier', { name: 'Error: maria.lopez@example.com' }],
    ['a name that is not a string', { name: 7 }],
    [
      'a name getter that throws',
      Object.defineProperty({}, 'name', {
        get() {
          throw new Error('no');
        },
      }),
    ],
  ])('falls back to Error for %s', (_what, thrown) => {
    expect(errorNameOf(thrown)).toBe('Error');
  });
});

describe('the default writer', () => {
  it('writes each line and one newline to standard output, with no prefix', () => {
    const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    stdoutWriter('{"level":"info"}');
    expect(write).toHaveBeenCalledWith('{"level":"info"}\n');
  });

  it('is what the default logger uses', () => {
    const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    logger.write({ level: 'info', event: 'signout' });
    expect(write).toHaveBeenCalledWith('{"level":"info","event":"signout"}\n');
    write.mockClear();
    vi.spyOn(Date, 'now').mockReturnValue(9);
    createLogger().serverError({ level: 'error' });
    expect(JSON.parse(String(write.mock.calls[0][0])) as { _aws: { Timestamp: number } }).toMatchObject({ _aws: { Timestamp: 9 } });
  });
});
