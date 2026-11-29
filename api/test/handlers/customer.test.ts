/**
 * The customer function's routes (section 4.4 of the specification,
 * "Customer routes"): the session's own receipts, and the link to one
 * receipt's file, with every answer the file route gives.
 */
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { customerReceipt } from '../../src/handlers/customer.ts';
import { newReceiptRecord, type ReceiptRecord } from '../../src/lib/store.ts';
import { bodyOf, createWorld, errorCodeOf, locationOf, PDF, storeWith, type World } from './harness.ts';

/** The portal in msp-dev, the world's environment. */
const portal = 'https://portal.dev.mspfleetservice.com';

/** Adds a receipt of A, with its file, uploaded at the clock's time. */
async function addReceipt(w: World, title: string, receiptDate: string): Promise<ReceiptRecord> {
  const record = newReceiptRecord(
    { receiptId: randomUUID(), customerId: w.A.profile.customerId, title, receiptDate, sizeBytes: PDF.byteLength, uploadedBy: w.adminD.sub },
    w.clock.now(),
  );
  await w.store.putReceipt(record);
  w.bucket.objects.set(record.s3Key, PDF);
  return record;
}

describe('customerReceipt', () => {
  it('shows a receipt’s ID, title, date and size, and nothing of where it is stored', () => {
    const record = newReceiptRecord(
      { receiptId: randomUUID(), customerId: randomUUID(), title: 'Oil change sample', receiptDate: '2031-04-05', sizeBytes: 1234, uploadedBy: randomUUID() },
      Date.UTC(2031, 3, 6),
    );
    expect(customerReceipt(record)).toEqual({ id: record.receiptId, title: 'Oil change sample', date: '2031-04-05', sizeBytes: 1234 });
  });
});

describe('GET /api/receipts', () => {
  it('lists the receipts newest date first, then newest upload first', async () => {
    const w = await createWorld();
    const older = await addReceipt(w, 'Tire rotation sample', '2020-01-02');
    w.clock.advance(1_000);
    const sameDayEarly = await addReceipt(w, 'Wiper sample', w.A.receipt.receiptDate);
    w.clock.advance(1_000);
    const sameDayLate = await addReceipt(w, 'Bulb sample', w.A.receipt.receiptDate);
    const response = await w.call('GET /api/receipts', { session: w.sessions.S_A });
    expect(response.headers['Content-Type']).toBe('application/json; charset=utf-8');
    expect(response.headers['Cache-Control']).toBe('no-store');
    const ids = (bodyOf(response) as { receipts: { id: string }[] }).receipts.map((receipt) => receipt.id);
    // RA was uploaded before the test's own receipts, on the same date as the two of that day.
    expect(ids).toEqual([sameDayLate.receiptId, sameDayEarly.receiptId, w.A.receipt.receiptId, older.receiptId]);
  });

  it('answers an empty list for a customer with no receipts', async () => {
    const w = await createWorld();
    await w.store.deleteReceipt(w.A.profile.customerId, w.A.receipt.receiptId);
    expect(bodyOf(await w.call('GET /api/receipts', { session: w.sessions.S_A }))).toEqual({ receipts: [] });
  });
});

describe('GET /api/receipts/{receiptId}/file', () => {
  const file = (w: World, receiptId: string, query = '') =>
    w.call('GET /api/receipts/{receiptId}/file', { session: w.sessions.S_A, pathParameters: { receiptId }, query });

  it('attachment: presigns a download named by the receipt date', async () => {
    const w = await createWorld();
    const response = await file(w, w.A.receipt.receiptId, 'disposition=attachment');
    expect(response.statusCode).toBe(302);
    const url = new URL(locationOf(response));
    expect(url.searchParams.get('response-content-disposition')).toBe(`attachment; filename="receipt-${w.A.receipt.receiptDate}.pdf"`);
    expect(url.searchParams.get('response-content-type')).toBe('application/octet-stream');
    expect(url.searchParams.get('response-cache-control')).toBe('no-store');
    expect(w.filesCalls).toEqual([
      { method: 'downloadUrl', args: [w.A.profile.customerId, w.A.receipt.s3Key, 'attachment', w.A.receipt.receiptDate] },
    ]);
  });

  it('inline: presigns a view of the PDF named by the receipt date', async () => {
    const w = await createWorld();
    const response = await file(w, w.A.receipt.receiptId, 'disposition=inline');
    expect(response.statusCode).toBe(302);
    const url = new URL(locationOf(response));
    expect(url.searchParams.get('response-content-disposition')).toBe(`inline; filename="receipt-${w.A.receipt.receiptDate}.pdf"`);
    expect(url.searchParams.get('response-content-type')).toBe('application/pdf');
    expect(url.searchParams.get('response-cache-control')).toBe('no-store');
  });

  it.each([
    ['a bad disposition', 'disposition=download'],
    ['an empty disposition', 'disposition='],
  ])('%s goes back to the portal notice with no presign', async (_name, query) => {
    const w = await createWorld();
    const response = await file(w, w.A.receipt.receiptId, query);
    expect(response.statusCode).toBe(303);
    expect(locationOf(response)).toBe(`${portal}/?error=file`);
    expect(w.filesCalls).toEqual([]);
  });

  it.each([
    ['not a UUID', 'receipt-1'],
    ['a UUID that is not version 4', '123e4567-e89b-12d3-a456-426614174000'],
    ['an uppercase UUID', '0F8E3A1C-6B9D-4E2F-8A7B-1C2D3E4F5A6B'],
  ])('a receipt ID that is %s goes back to the portal notice without a read', async (_name, receiptId) => {
    const w = await createWorld();
    const response = await file(w, receiptId);
    expect(locationOf(response)).toBe(`${portal}/?error=file`);
    expect(w.store.calls.map((call) => call.method)).not.toContain('getReceipt');
  });

  it('a deleted receipt goes back to the portal notice', async () => {
    const w = await createWorld();
    await w.store.deleteReceipt(w.A.profile.customerId, w.A.receipt.receiptId);
    expect(locationOf(await file(w, w.A.receipt.receiptId))).toBe(`${portal}/?error=file`);
  });

  it('without a session goes to the portal’s home, never the marketing site', async () => {
    const w = await createWorld();
    const response = await w.call('GET /api/receipts/{receiptId}/file', { pathParameters: { receiptId: w.A.receipt.receiptId } });
    expect(response.statusCode).toBe(303);
    expect(locationOf(response)).toBe(`${portal}/`);
    expect(w.filesCalls).toEqual([]);
  });

  it('a query parameter the route does not list is refused with 400', async () => {
    const w = await createWorld();
    const response = await file(w, w.A.receipt.receiptId, `customerId=${w.B.profile.customerId}`);
    expect(response.statusCode).toBe(400);
    expect(errorCodeOf(response)).toBe('bad_request');
    expect(w.filesCalls).toEqual([]);
  });

  it.each([
    ['outside the customer’s prefix', (w: World) => w.B.receipt.s3Key],
    ['under the prefix but not the receipt’s own key', (w: World) => `receipts/${w.A.profile.customerId}/${randomUUID()}.pdf`],
  ])('a stored record whose key is %s is never presigned', async (_name, keyOf) => {
    const w = await createWorld();
    const s3Key = keyOf(w);
    const store = storeWith(w.store, { getReceipt: async () => ({ ...w.A.receipt, s3Key }) });
    const response = await w.customerWith({ store })(
      w.event('GET /api/receipts/{receiptId}/file', { session: w.sessions.S_A, pathParameters: { receiptId: w.A.receipt.receiptId } }),
    );
    expect(response.statusCode).toBe(303);
    expect(locationOf(response)).toBe(`${portal}/?error=file`);
    expect(w.filesCalls).toEqual([]);
  });
});
