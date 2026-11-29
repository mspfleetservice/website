/**
 * The receipt files (sections 3.2, 4.4 and 9.1 of the specification), with a
 * real S3 client whose requests go to a fake handler: the SDK's own
 * serializers, signer and error parsing run, and nothing leaves the process.
 */
import { S3Client } from '@aws-sdk/client-s3';
import { describe, expect, it } from 'vitest';
import { manualClock } from '../../src/lib/clock.ts';
import {
  DOWNLOAD_CONTENT_TYPE,
  DOWNLOAD_EXPIRES_S,
  OBJECT_EXISTS,
  PDF_CONTENT_TYPE,
  contentDisposition,
  contentType,
  createReceiptFiles,
  isObjectExists,
  isReceiptKeyOf,
} from '../../src/lib/files.ts';
import { UpstreamError, isAllowedRedirect } from '../../src/lib/http.ts';
import { receiptObjectKey } from '../../src/lib/keys.ts';
import { fakeS3, s3Error, testConfig, type FakeHttpAnswer, type FakeHttpRequest } from '../fixtures/fake-provider.ts';

const config = testConfig();
const bucket = config.receiptsBucket;
const customerId = '3b9f6c1e-8d2a-4f7b-a5c3-9e1d7b2f6a84';
const otherCustomerId = '7c2e9a4b-1f6d-4b8e-9a3c-5d7f2e8b1c60';
const receiptId = 'a1d4f7b2-5c8e-4a3b-8f6d-2e9c1b7a4d53';
const key = receiptObjectKey(customerId, receiptId);
const pdf = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n', 'latin1');
const start = Date.UTC(2026, 2, 14, 15, 9, 26);

function files(respond: (request: FakeHttpRequest) => FakeHttpAnswer = () => ({ statusCode: 200 })) {
  const { client, requests } = fakeS3(config.region, respond);
  const clock = manualClock(start);
  return { files: createReceiptFiles({ s3: client, bucket, clock }), requests, clock };
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (thrown) {
    return thrown;
  }
  throw new Error('The promise did not reject.');
}

describe('isReceiptKeyOf', () => {
  it('accepts only receipts/{customerId}/{uuid}.pdf of the same customer', () => {
    expect(isReceiptKeyOf(key, customerId)).toBe(true);
    expect(isReceiptKeyOf(key, otherCustomerId)).toBe(false);
    expect(isReceiptKeyOf(receiptObjectKey(otherCustomerId, receiptId), customerId)).toBe(false);
    for (const bad of [
      `receipts/${customerId}/${receiptId}.PDF`,
      `receipts/${customerId}/${receiptId}.pdf.exe`,
      `receipts/${customerId}/../${otherCustomerId}/${receiptId}.pdf`,
      `receipts/${customerId}/x/${receiptId}.pdf`,
      `receipts/${customerId}/${receiptId.toUpperCase()}.pdf`,
      `/receipts/${customerId}/${receiptId}.pdf`,
      `other/${customerId}/${receiptId}.pdf`,
      `receipts/${customerId}/`,
      '',
    ]) {
      expect(isReceiptKeyOf(bad, customerId)).toBe(false);
    }
    expect(isReceiptKeyOf(undefined, customerId)).toBe(false);
    expect(isReceiptKeyOf(42, customerId)).toBe(false);
    expect(isReceiptKeyOf(key, 'not-a-uuid')).toBe(false);
  });
});

describe('contentType', () => {
  it('is application/pdf for Open and application/octet-stream for Download', () => {
    expect(contentType('inline')).toBe('application/pdf');
    expect(contentType('attachment')).toBe('application/octet-stream');
    expect(PDF_CONTENT_TYPE).toBe('application/pdf');
    expect(DOWNLOAD_CONTENT_TYPE).toBe('application/octet-stream');
  });
});

describe('contentDisposition', () => {
  it('is inline or an attachment, each named for the receipt date', () => {
    expect(contentDisposition('inline', '2026-03-14')).toBe('inline; filename="receipt-2026-03-14.pdf"');
    expect(contentDisposition('attachment', '2026-03-14')).toBe('attachment; filename="receipt-2026-03-14.pdf"');
  });

  it('refuses a date that is not YYYY-MM-DD, so nothing else reaches the header', () => {
    for (const bad of ['2026-3-14', '2026-03-14"; x="', '', '20260314', '2026-03-14\n']) {
      expect(() => contentDisposition('attachment', bad)).toThrow(TypeError);
      expect(() => contentDisposition('inline', bad)).toThrow(TypeError);
    }
  });
});

describe('put', () => {
  it('stores the PDF at the server-made key with If-None-Match: * and returns the key', async () => {
    const { files: target, requests } = files(() => ({ statusCode: 200, headers: { etag: '"0123456789abcdef0123456789abcdef"' } }));
    await expect(target.put(customerId, receiptId, pdf)).resolves.toBe(key);
    expect(requests).toHaveLength(1);
    const [request] = requests as [FakeHttpRequest];
    expect(request.method).toBe('PUT');
    expect(request.hostname).toBe(`${bucket}.s3.${config.region}.amazonaws.com`);
    expect(request.path).toBe(`/${key}`);
    expect(request.headers['if-none-match']).toBe('*');
    expect(request.headers['content-type']).toBe('application/pdf');
    expect(request.headers.authorization).toMatch(/^AWS4-HMAC-SHA256 /);
    expect(request.body.equals(pdf)).toBe(true);
    expect(Object.keys(request.query)).not.toContain('versionId');
  });

  it('keeps the 412 of an existing key as PreconditionFailed, which isObjectExists recognizes', async () => {
    const { files: target } = files(() => s3Error(412, 'PreconditionFailed', 'At least one of the pre-conditions you specified did not hold'));
    const thrown = await rejection(target.put(customerId, receiptId, pdf));
    expect(thrown).toBeInstanceOf(UpstreamError);
    expect((thrown as UpstreamError).causeName).toBe(OBJECT_EXISTS);
    expect(isObjectExists(thrown)).toBe(true);
  });

  it('treats any 412 as an existing key, whatever its body says', async () => {
    const { files: target } = files(() => ({ statusCode: 412 }));
    expect(isObjectExists(await rejection(target.put(customerId, receiptId, pdf)))).toBe(true);
  });

  it('keeps the cause name of any other failure, which is not an existing key', async () => {
    for (const [answer, cause] of [
      [s3Error(409, 'ConditionalRequestConflict', 'A conflicting operation occurred.'), 'ConditionalRequestConflict'],
      [s3Error(403, 'AccessDenied', 'Access Denied'), 'AccessDenied'],
      [s3Error(500, 'InternalError', 'We encountered an internal error.'), 'InternalError'],
    ] as const) {
      const { files: target } = files(() => answer);
      const thrown = await rejection(target.put(customerId, receiptId, pdf));
      expect(thrown).toBeInstanceOf(UpstreamError);
      expect((thrown as UpstreamError).causeName).toBe(cause);
      expect(isObjectExists(thrown)).toBe(false);
    }
  });

  it('turns a network failure into an upstream error', async () => {
    const { files: target } = files(() => ({ throws: Object.assign(new Error('socket hang up'), { name: 'NetworkingError' }) }));
    const thrown = await rejection(target.put(customerId, receiptId, pdf));
    expect((thrown as UpstreamError).causeName).toBe('NetworkingError');
    expect(isObjectExists(thrown)).toBe(false);
  });

  it('refuses IDs that are not UUIDs before any request', async () => {
    const { files: target, requests } = files();
    await expect(target.put('../other', receiptId, pdf)).rejects.toThrow(TypeError);
    await expect(target.put(customerId, 'x', pdf)).rejects.toThrow(TypeError);
    expect(requests).toHaveLength(0);
  });
});

describe('delete', () => {
  it('deletes the stored key with no version ID', async () => {
    const { files: target, requests } = files(() => ({ statusCode: 204 }));
    await expect(target.delete(customerId, key)).resolves.toBeUndefined();
    expect(requests).toHaveLength(1);
    const [request] = requests as [FakeHttpRequest];
    expect(request.method).toBe('DELETE');
    expect(request.hostname).toBe(`${bucket}.s3.${config.region}.amazonaws.com`);
    expect(request.path).toBe(`/${key}`);
    expect(Object.keys(request.query)).not.toContain('versionId');
  });

  it("refuses a key outside the customer's prefix before any request", async () => {
    const { files: target, requests } = files();
    await expect(target.delete(otherCustomerId, key)).rejects.toThrow(TypeError);
    await expect(target.delete(customerId, 'receipts/')).rejects.toThrow(TypeError);
    expect(requests).toHaveLength(0);
  });

  it('fails as an upstream error with the cause name', async () => {
    const { files: target } = files(() => s3Error(403, 'AccessDenied', 'Access Denied'));
    expect(((await rejection(target.delete(customerId, key))) as UpstreamError).causeName).toBe('AccessDenied');
  });
});

describe('downloadUrl', () => {
  it('presigns a 300-second GET of the key with the three response parameters, and makes no request', async () => {
    const { files: target, requests } = files();
    const url = new URL(await target.downloadUrl(customerId, key, 'attachment', '2026-03-14'));
    expect(requests).toHaveLength(0);
    expect(url.origin).toBe(`https://${bucket}.s3.${config.region}.amazonaws.com`);
    expect(url.pathname).toBe(`/${key}`);
    expect(url.pathname.startsWith(`/receipts/${customerId}/`)).toBe(true);
    const query = url.searchParams;
    expect(query.get('X-Amz-Algorithm')).toBe('AWS4-HMAC-SHA256');
    expect(query.get('X-Amz-Expires')).toBe(String(DOWNLOAD_EXPIRES_S));
    expect(query.get('X-Amz-Expires')).toBe('300');
    expect(query.get('X-Amz-Date')).toBe('20260314T150926Z');
    expect(query.get('X-Amz-Signature')).toMatch(/^[0-9a-f]{64}$/);
    expect(query.get('response-content-type')).toBe('application/octet-stream');
    expect(query.get('response-cache-control')).toBe('no-store');
    expect(query.get('response-content-disposition')).toBe('attachment; filename="receipt-2026-03-14.pdf"');
    expect(isAllowedRedirect(url.href, config)).toBe(true);
  });

  it('signs the two response parameters of Download into the URL, encoded as S3 reads them', async () => {
    const { files: target } = files();
    const href = await target.downloadUrl(customerId, key, 'attachment', '2026-03-14');
    expect(href).toContain('&response-content-type=application%2Foctet-stream&');
    expect(href).toContain('&response-content-disposition=attachment%3B%20filename%3D%22receipt-2026-03-14.pdf%22&');
    expect(new URL(href).searchParams.get('X-Amz-SignedHeaders')).toBe('host');
  });

  it('serves inline as a PDF named for the date when asked, and signs at the clock time', async () => {
    const { files: target, clock } = files();
    clock.advance(60_000);
    const url = new URL(await target.downloadUrl(customerId, key, 'inline', '2026-03-14'));
    expect(url.searchParams.get('response-content-type')).toBe('application/pdf');
    expect(url.searchParams.get('response-cache-control')).toBe('no-store');
    expect(url.searchParams.get('response-content-disposition')).toBe('inline; filename="receipt-2026-03-14.pdf"');
    expect(url.searchParams.get('X-Amz-Date')).toBe('20260314T151026Z');
  });

  it("refuses a key outside the customer's prefix and a bad date", async () => {
    const { files: target } = files();
    await expect(target.downloadUrl(otherCustomerId, key, 'inline', '2026-03-14')).rejects.toThrow(TypeError);
    await expect(target.downloadUrl(customerId, `${key}?x`, 'inline', '2026-03-14')).rejects.toThrow(TypeError);
    await expect(target.downloadUrl(customerId, key, 'attachment', '14/03/2026')).rejects.toThrow(TypeError);
    await expect(target.downloadUrl(customerId, key, 'inline', '14/03/2026')).rejects.toThrow(TypeError);
  });

  it('fails as an upstream error when the credentials cannot be read', async () => {
    const s3 = new S3Client({
      region: config.region,
      maxAttempts: 1,
      credentials: async () => {
        throw Object.assign(new Error('Could not load credentials'), { name: 'CredentialsProviderError' });
      },
    });
    const target = createReceiptFiles({ s3, bucket, clock: manualClock(start) });
    const thrown = await rejection(target.downloadUrl(customerId, key, 'inline', '2026-03-14'));
    expect(thrown).toBeInstanceOf(UpstreamError);
    expect((thrown as UpstreamError).causeName).toBe('CredentialsProviderError');
  });
});

describe('isObjectExists', () => {
  it('is true only for an upstream error named PreconditionFailed', () => {
    expect(isObjectExists(new UpstreamError(OBJECT_EXISTS))).toBe(true);
    expect(isObjectExists(new UpstreamError('ConditionalRequestConflict'))).toBe(false);
    expect(isObjectExists(Object.assign(new Error('x'), { name: OBJECT_EXISTS }))).toBe(false);
    expect(isObjectExists(undefined)).toBe(false);
  });
});
