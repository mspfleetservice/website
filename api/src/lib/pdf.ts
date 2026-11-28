/**
 * The upload body check (sections 4.3 and 4.4 of the specification, D22).
 *
 * The body must arrive as `Content-Type: application/pdf` and as binary, which
 * API Gateway passes base64-encoded with `isBase64Encoded: true`
 * (https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-develop-integrations-lambda.html).
 * Decoded, it must be 1 to 4,000,000 bytes, start with `%PDF-` and carry
 * `%%EOF` in its last 1,024 bytes. This is a light check of the file's shape,
 * not a PDF parser: the file is only stored and handed back, never opened by
 * the API.
 */
import { apiError, mediaType, type HttpEvent } from './http.ts';
import type { Checked } from './validate.ts';

/** The largest receipt file, in bytes. */
export const MAX_PDF_BYTES = 4_000_000;

/** How far from the end `%%EOF` may be. */
export const EOF_WINDOW_BYTES = 1024;

const HEADER = Buffer.from('%PDF-', 'latin1');
const EOF_MARKER = Buffer.from('%%EOF', 'latin1');

/** True when the bytes start with `%PDF-` and their last 1,024 bytes contain `%%EOF`. */
export function looksLikePdf(bytes: Uint8Array): boolean {
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return (
    buffer.subarray(0, HEADER.byteLength).equals(HEADER) &&
    buffer.subarray(Math.max(0, buffer.byteLength - EOF_WINDOW_BYTES)).includes(EOF_MARKER)
  );
}

/** Standard base64 with padding, as API Gateway sends a binary body. */
function isBase64(text: string): boolean {
  if (text.length % 4 !== 0 || /[^A-Za-z0-9+/=]/.test(text)) return false;
  const padding = text.indexOf('=');
  return padding === -1 || (padding >= text.length - 2 && /^=+$/.test(text.slice(padding)));
}

/** The decoded size of a valid base64 text. */
function decodedSize(text: string): number {
  const padding = text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0;
  return (text.length / 4) * 3 - padding;
}

/**
 * The PDF bytes of an upload, or its error: `bad_request` when the body is
 * not a PDF upload sent as binary, `not_pdf` when it is empty or not shaped
 * like a PDF, `too_large` above 4,000,000 bytes. The size is known from the
 * base64 length, so a body that is too large is never decoded.
 */
export function readPdfUpload(event: HttpEvent): Checked<Uint8Array> {
  if (mediaType(event) !== 'application/pdf') return { ok: false, error: apiError('bad_request') };
  const body = event.body ?? '';
  if (body === '') return { ok: false, error: apiError('not_pdf') };
  if (!event.isBase64Encoded || !isBase64(body)) return { ok: false, error: apiError('bad_request') };
  if (decodedSize(body) > MAX_PDF_BYTES) return { ok: false, error: apiError('too_large') };
  const bytes = Buffer.from(body, 'base64');
  if (!looksLikePdf(bytes)) return { ok: false, error: apiError('not_pdf') };
  return { ok: true, value: bytes };
}
