/**
 * The input checks of sections 4.1 and 4.3: each field at and beyond its
 * limits, unknown fields and query parameters, bad path IDs, JSON bodies, and
 * the receipt date window on a fake clock.
 */
import { describe, expect, it } from 'vitest';
import type { HttpEvent } from '../../src/lib/http.ts';
import {
  FIELD_MESSAGES,
  MAX_JSON_BYTES,
  dispositionOf,
  parseQuery,
  pathId,
  readJsonBody,
  receiptDateRange,
  validateCustomer,
  validateUploadQuery,
} from '../../src/lib/validate.ts';

const customerId = '0b7f4a3e-2c1d-4e5f-8a9b-1c2d3e4f5a6b';
const badRequest = { ok: false, error: { code: 'bad_request', message: 'The request could not be read.' } };

function event(overrides: Partial<HttpEvent> = {}): HttpEvent {
  return {
    routeKey: 'POST /api/admin/customers',
    rawPath: '/api/admin/customers',
    rawQueryString: '',
    headers: { 'content-type': 'application/json' },
    requestContext: { requestId: 'req-1', http: { method: 'POST', path: '/api/admin/customers', sourceIp: '203.0.113.7' } },
    isBase64Encoded: false,
    ...overrides,
  };
}

const invalid = (fields: Record<string, string>) => ({
  ok: false,
  error: { code: 'invalid_request', message: 'Check the entries and try again.', fields },
});

describe('the field messages', () => {
  it('are the messages of section 4.3', () => {
    expect(FIELD_MESSAGES).toEqual({
      companyName: 'Enter the company name.',
      contactName: 'Enter the contact name.',
      email: 'Enter a valid email address, like name@example.com.',
      phone: 'Enter a phone number, or leave it empty.',
      title: 'Enter a title of up to 120 characters on one line.',
      date: 'Enter the receipt date.',
    });
  });
});

describe('pathId', () => {
  it('gives a path ID that is a UUID v4', () => {
    expect(pathId(event({ pathParameters: { customerId } }), 'customerId')).toBe(customerId);
  });

  it.each([
    ['an uppercase ID', customerId.toUpperCase()],
    ['a v1 ID', '0b7f4a3e-2c1d-1e5f-8a9b-1c2d3e4f5a6b'],
    ['a key', `CUSTOMER#${customerId}`],
    ['a path', `${customerId}/receipts`],
    ['an empty value', ''],
  ])('gives nothing for %s, so the route answers 404', (_what, value) => {
    expect(pathId(event({ pathParameters: { customerId: value } }), 'customerId')).toBeUndefined();
  });

  it('gives nothing when the parameter or all parameters are missing', () => {
    expect(pathId(event({ pathParameters: { customerId } }), 'receiptId')).toBeUndefined();
    expect(pathId(event(), 'customerId')).toBeUndefined();
  });
});

describe('parseQuery', () => {
  it('reads the listed parameters, decoded as URLSearchParams decodes them', () => {
    const result = parseQuery('date=2030-06-15&title=Brake+job%20%26%20rotors', ['date', 'title']);
    expect(result).toEqual({ ok: true, value: { date: '2030-06-15', title: 'Brake job & rotors' } });
  });

  it('gives an empty query for an empty string, and keeps an empty value', () => {
    expect(parseQuery('', ['disposition'])).toEqual({ ok: true, value: {} });
    expect(parseQuery('disposition=', ['disposition'])).toEqual({ ok: true, value: { disposition: '' } });
  });

  it.each([
    ['an unknown parameter', 'customerId=0b7f4a3e-2c1d-4e5f-8a9b-1c2d3e4f5a6b', []],
    ['an unknown parameter next to a listed one', 'disposition=inline&debug=1', ['disposition']],
    ['a parameter that differs only in case', 'Disposition=inline', ['disposition']],
    ['a repeated parameter', 'title=a&title=b', ['title']],
    ['an inherited property name', '__proto__=x', ['title']],
    ['a constructor parameter', 'constructor=x', ['title']],
  ])('refuses %s with bad_request', (_what, raw, allowed) => {
    expect(parseQuery(raw, allowed as string[])).toEqual(badRequest);
  });
});

describe('dispositionOf', () => {
  it('defaults to inline and accepts inline or attachment', () => {
    expect(dispositionOf(undefined)).toBe('inline');
    expect(dispositionOf('inline')).toBe('inline');
    expect(dispositionOf('attachment')).toBe('attachment');
  });

  it.each(['', 'INLINE', 'Attachment', 'download', 'inline;'])('gives nothing for %j, treated like a missing receipt', (value) => {
    expect(dispositionOf(value)).toBeUndefined();
  });
});

describe('readJsonBody', () => {
  const fields = ['companyName', 'contactName', 'email', 'phone'] as const;

  it('reads a JSON object with only listed fields, without checking the values', () => {
    const body = JSON.stringify({ companyName: 'Alder Freight', phone: 5 });
    expect(readJsonBody(event({ body }), fields)).toEqual({ ok: true, value: { companyName: 'Alder Freight', phone: 5 } });
  });

  it('accepts the empty object a route with no fields needs', () => {
    expect(readJsonBody(event({ body: '{}' }), [])).toEqual({ ok: true, value: {} });
  });

  it('accepts parameters and any case in the media type', () => {
    for (const type of ['application/json; charset=utf-8', 'Application/JSON', ' application/json ;charset=UTF-8']) {
      expect(readJsonBody(event({ body: '{}', headers: { 'content-type': type } }), []).ok).toBe(true);
    }
  });

  it('reads a base64-encoded body', () => {
    const body = Buffer.from('{"email":"a@b.co"}').toString('base64');
    expect(readJsonBody(event({ body, isBase64Encoded: true }), fields)).toEqual({ ok: true, value: { email: 'a@b.co' } });
  });

  it('accepts exactly 10,000 bytes and refuses 10,001, counting bytes, not characters', () => {
    const fill = (bytes: number, char: string): string => JSON.stringify({ companyName: char.repeat(bytes) });
    const atLimit = fill(MAX_JSON_BYTES - '{"companyName":""}'.length, 'a');
    expect(Buffer.byteLength(atLimit)).toBe(10_000);
    expect(readJsonBody(event({ body: atLimit }), fields).ok).toBe(true);
    const overLimit = fill(MAX_JSON_BYTES - '{"companyName":""}'.length + 1, 'a');
    expect(readJsonBody(event({ body: overLimit }), fields)).toEqual(badRequest);
    const wide = JSON.stringify({ companyName: 'é'.repeat(5_000) });
    expect(wide.length).toBeLessThan(10_000);
    expect(readJsonBody(event({ body: wide }), fields)).toEqual(badRequest);
  });

  it.each([
    ['no Content-Type', { headers: {} }],
    ['no headers at all', { headers: undefined }],
    ['a text Content-Type', { headers: { 'content-type': 'text/plain' } }],
    ['a form Content-Type', { headers: { 'content-type': 'application/x-www-form-urlencoded' } }],
    ['a JSON-like Content-Type', { headers: { 'content-type': 'application/json-patch+json' } }],
  ])('refuses a body with %s', (_what, overrides) => {
    expect(readJsonBody(event({ body: '{}', ...overrides }), [])).toEqual(badRequest);
  });

  it.each([
    ['no body', undefined],
    ['an empty body', ''],
    ['a body that is not JSON', 'companyName=Alder'],
    ['a cut-off body', '{"companyName":'],
    ['an array', '[]'],
    ['null', 'null'],
    ['a string', '"Alder Freight"'],
    ['a number', '1'],
    ['an unknown field', '{"companyName":"Alder","customerId":"0b7f4a3e-2c1d-4e5f-8a9b-1c2d3e4f5a6b"}'],
    ['a __proto__ field', '{"__proto__":{"admin":true}}'],
  ])('refuses %s with bad_request', (_what, body) => {
    expect(readJsonBody(event({ body }), fields)).toEqual(badRequest);
  });

  it('refuses a body that is not valid UTF-8', () => {
    const body = Buffer.from([0x7b, 0x22, 0x61, 0x22, 0x3a, 0x22, 0xff, 0x22, 0x7d]).toString('base64');
    expect(readJsonBody(event({ body, isBase64Encoded: true }), ['a'])).toEqual(badRequest);
  });
});

describe('validateCustomer', () => {
  const valid = { companyName: 'Alder Freight LLC', contactName: 'Maria Lopez', email: 'maria.lopez@example.com' };

  it('accepts a customer and trims and lowercases what the rules say', () => {
    expect(
      validateCustomer({ companyName: '  Alder Freight LLC ', contactName: ' Maria Lopez', email: ' Maria.Lopez@Example.COM ', phone: ' +1 (612) 555-0100 ' }),
    ).toEqual({
      ok: true,
      value: { companyName: 'Alder Freight LLC', contactName: 'Maria Lopez', email: 'maria.lopez@example.com', phone: '+1 (612) 555-0100' },
    });
  });

  it.each([
    ['missing', undefined],
    ['empty', ''],
    ['blank', '   '],
  ])('leaves the phone out when it is %s', (_what, phone) => {
    const result = validateCustomer({ ...valid, phone });
    expect(result).toEqual({ ok: true, value: valid });
    expect(Object.keys((result as { value: object }).value)).not.toContain('phone');
  });

  it('names every missing field of an empty body', () => {
    expect(validateCustomer({})).toEqual(
      invalid({ companyName: FIELD_MESSAGES.companyName, contactName: FIELD_MESSAGES.contactName, email: FIELD_MESSAGES.email }),
    );
  });

  for (const field of ['companyName', 'contactName'] as const) {
    it(`accepts a ${field} of 1 and 100 characters, and refuses 0 or 101`, () => {
      expect(validateCustomer({ ...valid, [field]: 'A' }).ok).toBe(true);
      expect(validateCustomer({ ...valid, [field]: 'A'.repeat(100) }).ok).toBe(true);
      expect(validateCustomer({ ...valid, [field]: ` ${'A'.repeat(100)} ` }).ok).toBe(true);
      expect(validateCustomer({ ...valid, [field]: 'A'.repeat(101) })).toEqual(invalid({ [field]: FIELD_MESSAGES[field] }));
      expect(validateCustomer({ ...valid, [field]: '' })).toEqual(invalid({ [field]: FIELD_MESSAGES[field] }));
    });

    it.each([
      ['a line break', 'Alder\nFreight'],
      ['a tab', 'Alder\tFreight'],
      ['a null character', 'Alder\u0000'],
      ['a C1 control character', 'Alder\u0085Freight'],
      ['a number', 42],
      ['an object', { name: 'Alder' }],
    ])(`refuses a ${field} with %s`, (_what, value) => {
      expect(validateCustomer({ ...valid, [field]: value })).toEqual(invalid({ [field]: FIELD_MESSAGES[field] }));
    });
  }

  it('accepts an email of 128 characters, the longest Cognito username, and refuses 129', () => {
    const at128 = `${'a'.repeat(64)}@${'b'.repeat(59)}.com`;
    expect(at128).toHaveLength(128);
    expect(validateCustomer({ ...valid, email: at128 }).ok).toBe(true);
    expect(validateCustomer({ ...valid, email: `a${at128}` })).toEqual(invalid({ email: FIELD_MESSAGES.email }));
  });

  it.each([
    ['no @', 'maria.example.com'],
    ['no dot after the @', 'maria@example'],
    ['two @', 'maria@lopez@example.com'],
    ['nothing before the @', '@example.com'],
    ['a space inside', 'maria lopez@example.com'],
    ['a control character inside', 'maria\u0001@example.com'],
    ['an empty value', ''],
    ['a number', 7],
  ])('refuses an email with %s', (_what, email) => {
    expect(validateCustomer({ ...valid, email })).toEqual(invalid({ email: FIELD_MESSAGES.email }));
  });

  it.each(['6125550', '612.555.0100', '+1 (612) 555-0100', '1'.repeat(30), ' 612 555 0100 '])('accepts the phone %j', (phone) => {
    expect(validateCustomer({ ...valid, phone }).ok).toBe(true);
  });

  it.each([
    ['six digits', '612555'],
    ['seven characters but six digits', '61-2555'],
    ['31 characters', '1'.repeat(31)],
    ['a letter', '612-555-CALL'],
    ['an extension mark', '612 555 0100 x12'],
    ['only punctuation', '(((((((('],
    ['a number instead of text', 6125550100],
    ['null, which the contract type does not allow', null],
  ])('refuses a phone with %s', (_what, phone) => {
    expect(validateCustomer({ ...valid, phone })).toEqual(invalid({ phone: FIELD_MESSAGES.phone }));
  });
});

describe('the receipt date window', () => {
  /** Noon UTC on the fixed test day. */
  const now = Date.UTC(2030, 5, 15, 12);

  it('runs from the same day 20 years before to tomorrow, in UTC', () => {
    expect(receiptDateRange(now)).toEqual({ earliest: '2010-06-15', latest: '2030-06-16' });
  });

  it('follows the UTC day, not the local one', () => {
    expect(receiptDateRange(Date.UTC(2030, 5, 15, 23, 59, 59, 999))).toEqual({ earliest: '2010-06-15', latest: '2030-06-16' });
    expect(receiptDateRange(Date.UTC(2030, 5, 16))).toEqual({ earliest: '2010-06-16', latest: '2030-06-17' });
  });

  it('turns February 29 into February 28 when the earlier year has none', () => {
    expect(receiptDateRange(Date.UTC(2120, 1, 29, 8))).toEqual({ earliest: '2100-02-28', latest: '2120-03-01' });
    expect(receiptDateRange(Date.UTC(2032, 1, 29, 8))).toEqual({ earliest: '2012-02-29', latest: '2032-03-01' });
  });

  const query = (date: string, title = 'Brake job'): string => new URLSearchParams({ date, title }).toString();

  it('passes exactly 20 years before today and fails one day earlier', () => {
    expect(validateUploadQuery(query('2010-06-15'), now)).toEqual({ ok: true, value: { date: '2010-06-15', title: 'Brake job' } });
    expect(validateUploadQuery(query('2010-06-14'), now)).toEqual(invalid({ date: FIELD_MESSAGES.date }));
  });

  it('passes tomorrow and fails the day after', () => {
    expect(validateUploadQuery(query('2030-06-16'), now).ok).toBe(true);
    expect(validateUploadQuery(query('2030-06-17'), now)).toEqual(invalid({ date: FIELD_MESSAGES.date }));
  });

  it('accepts real leap days inside the window', () => {
    expect(validateUploadQuery(query('2028-02-29'), now).ok).toBe(true);
    expect(validateUploadQuery(query('2012-02-29'), now).ok).toBe(true);
  });

  it.each([
    ['February 29 of a year without one', '2029-02-29'],
    ['February 29 of a century year without one', '1900-02-29'],
    ['April 31', '2030-04-31'],
    ['month 13', '2030-13-01'],
    ['month 0', '2030-00-10'],
    ['day 0', '2030-06-00'],
    ['day 32', '2030-01-32'],
    ['a short form', '2030-6-1'],
    ['no dashes', '20300615'],
    ['a US-style date', '06/15/2030'],
    ['a leading space', ' 2030-06-15'],
    ['a time of day', '2030-06-15T00:00:00Z'],
    ['an empty value', ''],
    ['February 29 of a year divisible by 400, outside the window', '2000-02-29'],
  ])('refuses %s', (_what, date) => {
    expect(validateUploadQuery(query(date), now)).toEqual(invalid({ date: FIELD_MESSAGES.date }));
  });

  it('accepts the 30-day and 31-day month ends', () => {
    expect(validateUploadQuery(query('2030-04-30'), now).ok).toBe(true);
    expect(validateUploadQuery(query('2030-05-31'), now).ok).toBe(true);
  });
});

describe('validateUploadQuery', () => {
  const now = Date.UTC(2030, 5, 15, 12);
  const query = (title: string): string => new URLSearchParams({ date: '2030-06-15', title }).toString();

  it('trims the title and accepts 1 and 120 characters', () => {
    expect(validateUploadQuery(query('  Brake job  '), now)).toEqual({ ok: true, value: { date: '2030-06-15', title: 'Brake job' } });
    expect(validateUploadQuery(query('A'), now).ok).toBe(true);
    expect(validateUploadQuery(query('A'.repeat(120)), now).ok).toBe(true);
  });

  it.each([
    ['121 characters', 'A'.repeat(121)],
    ['nothing', ''],
    ['only spaces', '    '],
    ['a line feed', 'Brake\njob'],
    ['a carriage return', 'Brake\rjob'],
    ['a tab', 'Brake\tjob'],
    ['a line separator', 'Brake job'],
    ['a paragraph separator', 'Brake job'],
    ['a null character', 'Brake\u0000job'],
  ])('refuses a title with %s', (_what, title) => {
    expect(validateUploadQuery(query(title), now)).toEqual(invalid({ title: FIELD_MESSAGES.title }));
  });

  it('names both fields when both are missing', () => {
    expect(validateUploadQuery('', now)).toEqual(invalid({ date: FIELD_MESSAGES.date, title: FIELD_MESSAGES.title }));
  });

  it.each([
    ['an unknown parameter', 'date=2030-06-15&title=Brake&customerId=0b7f4a3e-2c1d-4e5f-8a9b-1c2d3e4f5a6b'],
    ['a repeated title', 'date=2030-06-15&title=Brake&title=Job'],
    ['a key parameter', 'date=2030-06-15&title=Brake&key=receipts%2Fother.pdf'],
  ])('refuses %s with bad_request', (_what, raw) => {
    expect(validateUploadQuery(raw, now)).toEqual(badRequest);
  });
});
