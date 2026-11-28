/**
 * Input checks (sections 4.1 and 4.3 of the specification): query strings,
 * JSON bodies, path IDs, the customer fields and the upload query.
 *
 * A check returns its cleaned value or the ApiError the handler answers with:
 * `bad_request` for a request the API cannot read (unknown parameters or
 * fields, a body that is not a JSON object), `invalid_request` with the
 * failed fields and their messages for values that break a rule.
 */
import type { ApiError, CreateCustomerRequest, FileDisposition, UploadReceiptQuery, ValidatedField } from '../contract.ts';
import { DAY_MS, utcDate } from './clock.ts';
import { apiError, invalidRequest, mediaType, type HttpEvent } from './http.ts';
import { isUuidV4 } from './keys.ts';

/** The cleaned value, or the error to answer with. */
export type Checked<T> = { ok: true; value: T } | { ok: false; error: ApiError };

/** The message each field shows when it fails (section 4.3). */
export const FIELD_MESSAGES: Readonly<Record<ValidatedField, string>> = Object.freeze({
  companyName: 'Enter the company name.',
  contactName: 'Enter the contact name.',
  email: 'Enter a valid email address, like name@example.com.',
  phone: 'Enter a phone number, or leave it empty.',
  title: 'Enter a title of up to 120 characters on one line.',
  date: 'Enter the receipt date.',
});

/** The largest JSON body, in bytes. */
export const MAX_JSON_BYTES = 10_000;

const ok = <T>(value: T): Checked<T> => ({ ok: true, value });
const fail = <T>(error: ApiError): Checked<T> => ({ ok: false, error });

/** A path parameter that is a UUID v4, or undefined, which the handler answers with 404. */
export function pathId(event: HttpEvent, name: 'customerId' | 'receiptId'): string | undefined {
  const value = event.pathParameters?.[name];
  return isUuidV4(value) ? value : undefined;
}

/**
 * Reads a query string with URLSearchParams. A parameter that is not in
 * `allowed`, or one that appears twice, is `bad_request`. A repeated one is
 * refused rather than read as its first or last value, because no HTTP
 * standard says which one counts
 * (https://wstg.owasp.org/latest/11-Injection/03-HTTP_Parameter_Pollution).
 */
export function parseQuery<K extends string>(rawQueryString: string, allowed: readonly K[]): Checked<Partial<Record<K, string>>> {
  const names: ReadonlySet<string> = new Set(allowed);
  const query: Partial<Record<K, string>> = Object.create(null) as Partial<Record<K, string>>;
  for (const [name, value] of new URLSearchParams(rawQueryString)) {
    if (!names.has(name) || Object.hasOwn(query, name)) return fail(apiError('bad_request'));
    query[name as K] = value;
  }
  return ok(query);
}

/** The `disposition` of a file route: `inline` when absent, undefined when it is anything else. */
export function dispositionOf(value: string | undefined): FileDisposition | undefined {
  if (value === undefined) return 'inline';
  return value === 'inline' || value === 'attachment' ? value : undefined;
}

const utf8 = new TextDecoder('utf-8', { fatal: true });

/**
 * Reads a JSON body: `Content-Type: application/json`, at most 10,000 bytes,
 * valid UTF-8, and a plain object with only the `allowed` fields. Anything
 * else is `bad_request`. The values are not checked here.
 */
export function readJsonBody<K extends string>(event: HttpEvent, allowed: readonly K[]): Checked<Partial<Record<K, unknown>>> {
  if (mediaType(event) !== 'application/json') return fail(apiError('bad_request'));
  const bytes = Buffer.from(event.body ?? '', event.isBase64Encoded ? 'base64' : 'utf8');
  if (bytes.byteLength > MAX_JSON_BYTES) return fail(apiError('bad_request'));
  let parsed: unknown;
  try {
    parsed = JSON.parse(utf8.decode(bytes));
  } catch {
    return fail(apiError('bad_request'));
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return fail(apiError('bad_request'));
  const names: ReadonlySet<string> = new Set(allowed);
  for (const name of Object.keys(parsed)) {
    if (!names.has(name)) return fail(apiError('bad_request'));
  }
  return ok(parsed as Partial<Record<K, unknown>>);
}

/** Any C0 or C1 control character, CR and LF included. */
const CONTROL = /\p{Cc}/u;
/**
 * The Unicode line and paragraph separators. They are not control
 * characters, but a line must break after each, so a title holding one is
 * not on one line (Unicode line breaking, class BK, https://www.unicode.org/reports/tr14/).
 */
const LINE_BREAK = /[\u2028\u2029]/;

/**
 * A trimmed text of `min` to `max` characters with no control characters.
 * Characters are counted in UTF-16 code units, as the browser's `maxlength`
 * counts them (https://html.spec.whatwg.org/multipage/form-control-infrastructure.html#attr-fe-maxlength).
 */
function text(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (trimmed.length < 1 || trimmed.length > max || CONTROL.test(trimmed)) return undefined;
  return trimmed;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const PHONE = /^[0-9 +().-]{7,30}$/;

/**
 * The email is also the Cognito username, and AdminCreateUser allows a
 * username only of letters, marks, symbols, numbers and punctuation
 * (`[\p{L}\p{M}\p{S}\p{N}\p{P}]+`,
 * https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_AdminCreateUser.html),
 * so a control character, which EMAIL lets through, is refused
 * here as a field error instead of failing later at Cognito. The same
 * reference limits a username to 128 characters, so that is the longest
 * email accepted.
 */
function email(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const cleaned = value.trim().toLowerCase();
  if (cleaned.length > 128 || !EMAIL.test(cleaned) || CONTROL.test(cleaned)) return undefined;
  return cleaned;
}

/**
 * The phone, `''` when it is absent or empty, or undefined when it breaks the
 * rule. The contract types it `phone?: string`, so `null` breaks it.
 */
function phone(value: unknown): string | undefined {
  if (value === undefined) return '';
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (trimmed === '') return '';
  if (!PHONE.test(trimmed) || trimmed.replace(/\D/g, '').length < 7) return undefined;
  return trimmed;
}

/** The fields of a new customer (section 4.3), cleaned; an empty phone is left out. */
export function validateCustomer(
  input: Partial<Record<'companyName' | 'contactName' | 'email' | 'phone', unknown>>,
): Checked<CreateCustomerRequest> {
  const companyName = text(input.companyName, 100);
  const contactName = text(input.contactName, 100);
  const cleanEmail = email(input.email);
  const cleanPhone = phone(input.phone);
  const fields: Partial<Record<ValidatedField, string>> = {};
  if (companyName === undefined) fields.companyName = FIELD_MESSAGES.companyName;
  if (contactName === undefined) fields.contactName = FIELD_MESSAGES.contactName;
  if (cleanEmail === undefined) fields.email = FIELD_MESSAGES.email;
  if (cleanPhone === undefined) fields.phone = FIELD_MESSAGES.phone;
  if (companyName === undefined || contactName === undefined || cleanEmail === undefined || cleanPhone === undefined) {
    return fail(invalidRequest(fields));
  }
  const customer: CreateCustomerRequest = { companyName, contactName, email: cleanEmail };
  if (cleanPhone !== '') customer.phone = cleanPhone;
  return ok(customer);
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** The year, month and day of a `YYYY-MM-DD` that names a real calendar date. */
function calendarDate(value: string): [number, number, number] | undefined {
  const match = DATE.exec(value);
  if (match === null) return undefined;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return undefined;
  return [year, month, day];
}

const pad = (value: number, width: number): string => String(value).padStart(width, '0');

/**
 * The earliest and latest receipt dates on the UTC day of `nowMs`: the same
 * day 20 years before (February 29 becomes February 28 in a year that has
 * none), and tomorrow.
 */
export function receiptDateRange(nowMs: number): { earliest: string; latest: string } {
  const [year, month, day] = calendarDate(utcDate(nowMs)) as [number, number, number];
  const earlierYear = year - 20;
  const earliest = `${pad(earlierYear, 4)}-${pad(month, 2)}-${pad(Math.min(day, daysInMonth(earlierYear, month)), 2)}`;
  return { earliest, latest: utcDate(nowMs + DAY_MS) };
}

function receiptDate(value: string | undefined, nowMs: number): string | undefined {
  if (value === undefined || calendarDate(value) === undefined) return undefined;
  const { earliest, latest } = receiptDateRange(nowMs);
  return value >= earliest && value <= latest ? value : undefined;
}

function title(value: string | undefined): string | undefined {
  const cleaned = text(value, 120);
  return cleaned === undefined || LINE_BREAK.test(cleaned) ? undefined : cleaned;
}

/** The upload query (sections 4.3 and 4.4): only `date` and `title`, each checked. */
export function validateUploadQuery(rawQueryString: string, nowMs: number): Checked<UploadReceiptQuery> {
  const query = parseQuery(rawQueryString, ['date', 'title']);
  if (!query.ok) return query;
  const date = receiptDate(query.value.date, nowMs);
  const cleanTitle = title(query.value.title);
  if (date === undefined || cleanTitle === undefined) {
    const fields: Partial<Record<ValidatedField, string>> = {};
    if (date === undefined) fields.date = FIELD_MESSAGES.date;
    if (cleanTitle === undefined) fields.title = FIELD_MESSAGES.title;
    return fail(invalidRequest(fields));
  }
  return ok({ date, title: cleanTitle });
}
