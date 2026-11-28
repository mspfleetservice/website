/**
 * The upload body check (sections 4.3 and 4.4, D22). Real PDF files pass;
 * a PNG renamed .pdf, a text file that starts like a PDF, an empty file and a
 * file one byte over the cap fail with the documented codes.
 *
 * The fixtures in test/fixtures/pdf are small files made for these tests:
 * receipt.pdf (one page), receipt-crlf.pdf (the same with CRLF line ends),
 * receipt-updated.pdf (an incremental update after the first %%EOF),
 * image.pdf (a 1x1 PNG image), text.pdf (plain text that starts with %PDF and
 * has no %%EOF) and empty.pdf (no bytes).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { HttpEvent } from '../../src/lib/http.ts';
import { EOF_WINDOW_BYTES, MAX_PDF_BYTES, looksLikePdf, readPdfUpload } from '../../src/lib/pdf.ts';

const fixture = (name: string): Buffer => readFileSync(new URL(`../fixtures/pdf/${name}`, import.meta.url));

const error = (code: string, message: string) => ({ ok: false, error: { code, message } });
const notPdf = error('not_pdf', 'This file is not a PDF. Choose a PDF file.');
const tooLarge = error('too_large', 'The file must be 4 MB or smaller.');
const badRequest = error('bad_request', 'The request could not be read.');

/** An upload as API Gateway passes a binary body: base64 with isBase64Encoded true. */
function upload(bytes: Uint8Array | undefined, overrides: Partial<HttpEvent> = {}): HttpEvent {
  return {
    routeKey: 'POST /api/admin/customers/{customerId}/receipts',
    rawPath: '/api/admin/customers/0b7f4a3e-2c1d-4e5f-8a9b-1c2d3e4f5a6b/receipts',
    rawQueryString: 'date=2030-06-15&title=Brake+job',
    headers: { 'content-type': 'application/pdf' },
    requestContext: { requestId: 'req-1', http: { method: 'POST', path: '/api/admin/customers', sourceIp: '203.0.113.7' } },
    body: bytes === undefined ? undefined : Buffer.from(bytes).toString('base64'),
    isBase64Encoded: true,
    ...overrides,
  };
}

/** A PDF of exactly `size` bytes: a real fixture, padded with spaces inside a comment before its end. */
function pdfOfSize(size: number): Buffer {
  const base = fixture('receipt.pdf');
  const end = base.lastIndexOf('%%EOF');
  return Buffer.concat([base.subarray(0, end), Buffer.from(`%${' '.repeat(size - base.length - 2)}\n`), base.subarray(end)]);
}

describe('readPdfUpload', () => {
  it.each(['receipt.pdf', 'receipt-crlf.pdf', 'receipt-updated.pdf'])('accepts the real PDF %s and gives its bytes', (name) => {
    const bytes = fixture(name);
    const result = readPdfUpload(upload(bytes));
    expect(result.ok).toBe(true);
    expect(Buffer.from((result as { value: Uint8Array }).value).equals(bytes)).toBe(true);
  });

  it('refuses a PNG renamed .pdf', () => {
    expect(readPdfUpload(upload(fixture('image.pdf')))).toEqual(notPdf);
  });

  it('refuses a text file that starts with %PDF and has no %%EOF', () => {
    expect(readPdfUpload(upload(fixture('text.pdf')))).toEqual(notPdf);
  });

  it('refuses an empty file, whether or not API Gateway marks it as base64', () => {
    expect(readPdfUpload(upload(fixture('empty.pdf')))).toEqual(notPdf);
    expect(readPdfUpload(upload(undefined))).toEqual(notPdf);
    expect(readPdfUpload(upload(undefined, { isBase64Encoded: false }))).toEqual(notPdf);
  });

  it('accepts a PDF of exactly 4,000,000 bytes and refuses one of 4,000,001 bytes', () => {
    const atCap = pdfOfSize(MAX_PDF_BYTES);
    expect(atCap).toHaveLength(4_000_000);
    expect(readPdfUpload(upload(atCap)).ok).toBe(true);
    const overCap = pdfOfSize(MAX_PDF_BYTES + 1);
    expect(overCap).toHaveLength(4_000_001);
    expect(readPdfUpload(upload(overCap))).toEqual(tooLarge);
  });

  it('knows the size from every padding length of the base64 text', () => {
    // 4,000,000 bytes end in "==", 4,000,001 in "=", 3,999,999 and 4,000,002 with no padding.
    const at = (size: number): string => Buffer.alloc(size).toString('base64');
    expect(at(4_000_000).endsWith('==')).toBe(true);
    expect(at(4_000_001).endsWith('=')).toBe(true);
    expect(at(4_000_001).endsWith('==')).toBe(false);
    expect(at(4_000_002).endsWith('=')).toBe(false);
    expect(at(3_999_999).endsWith('=')).toBe(false);
    expect(readPdfUpload(upload(Buffer.alloc(4_000_002)))).toEqual(tooLarge);
    expect(readPdfUpload(upload(pdfOfSize(3_999_999))).ok).toBe(true);
  });

  it.each([
    ['no Content-Type', { headers: {} }],
    ['a JSON Content-Type', { headers: { 'content-type': 'application/json' } }],
    ['an octet-stream Content-Type', { headers: { 'content-type': 'application/octet-stream' } }],
  ])('refuses an upload with %s', (_what, overrides) => {
    expect(readPdfUpload(upload(fixture('receipt.pdf'), overrides))).toEqual(badRequest);
  });

  it('accepts the PDF media type in any case and with parameters', () => {
    expect(readPdfUpload(upload(fixture('receipt.pdf'), { headers: { 'content-type': 'Application/PDF; name=x' } })).ok).toBe(true);
  });

  it('refuses a body that did not arrive as binary', () => {
    const text = fixture('receipt.pdf').toString('latin1');
    expect(readPdfUpload(upload(undefined, { body: text, isBase64Encoded: false }))).toEqual(badRequest);
  });

  it('refuses valid base64 of a real PDF when API Gateway did not mark it as base64', () => {
    expect(readPdfUpload(upload(fixture('receipt.pdf'), { isBase64Encoded: false }))).toEqual(badRequest);
  });

  it.each([
    ['a length that is not a multiple of 4', 'JVBERi0'],
    ['a character outside base64', 'JVBE*i0x'],
    ['base64url characters', 'JVBE-i0_'],
    ['padding in the middle', 'JV==Ri0x'],
    ['three padding characters', 'J==='],
    ['padding before the last two characters', 'JVB=Ri0x'],
    ['a line break', 'JVB\nRi0x'],
    ['a character after the padding', 'JVBERi=x'],
  ])('refuses a body with %s', (_what, body) => {
    expect(readPdfUpload(upload(undefined, { body }))).toEqual(badRequest);
  });
});

describe('looksLikePdf', () => {
  it('needs %PDF- at byte 0', () => {
    expect(looksLikePdf(Buffer.from('%PDF-1.7\n%%EOF\n'))).toBe(true);
    expect(looksLikePdf(Buffer.from(' %PDF-1.7\n%%EOF\n'))).toBe(false);
    expect(looksLikePdf(Buffer.from('%pdf-1.7\n%%EOF\n'))).toBe(false);
    expect(looksLikePdf(Buffer.from('%PDF'))).toBe(false);
    expect(looksLikePdf(Buffer.alloc(0))).toBe(false);
  });

  it.each(['%PDFX1.7\n%%EOF\n', '%PDF1.7\n%%EOF\n'])('needs the hyphen that ends the header, so %j is not a PDF', (text) => {
    const bytes = Buffer.from(text);
    expect(looksLikePdf(bytes)).toBe(false);
    expect(readPdfUpload(upload(bytes))).toEqual(notPdf);
  });

  it('needs %%EOF to lie wholly inside the last 1,024 bytes', () => {
    const tail = (after: number): Buffer => Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(2_000, 0x20), Buffer.from('%%EOF'), Buffer.alloc(after, 0x20)]);
    expect(looksLikePdf(tail(EOF_WINDOW_BYTES - 5))).toBe(true);
    expect(looksLikePdf(tail(EOF_WINDOW_BYTES - 4))).toBe(false);
    expect(EOF_WINDOW_BYTES).toBe(1024);
  });

  it('reads a view into a larger buffer only within the view', () => {
    const backing = Buffer.from('xx%PDF-1.7\n%%EOFyy');
    expect(looksLikePdf(new Uint8Array(backing.buffer, backing.byteOffset + 2, backing.length - 4))).toBe(true);
    expect(looksLikePdf(new Uint8Array(backing.buffer, backing.byteOffset, backing.length))).toBe(false);
  });
});
