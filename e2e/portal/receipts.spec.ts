/**
 * The customer app's root, https://{PortalDomain}/, the customer's receipts
 * (section 6.4 of the portal specification): every state and text, the links
 * and the keyboard, against the built app, the fake API and, for the file
 * links, the fake bucket. Sign-out and the shell are in pages.spec.ts.
 */
import { readFile } from 'node:fs/promises';
import type { MeResponse, ReceiptsResponse } from '../../api/src/contract.ts';
import { business } from '../../src/data/business.ts';
import { adminMe, customerMe, customerReceipts, ids, noReceipts, receiptText, receiptsBody, testPdf } from '../fixtures/data.ts';
import { deferred, errors, fail, noAnswer, ok, redirect, stubPage, type Reply } from '../fixtures/fake-api.ts';
import { fileAnswer } from '../fixtures/fake-bucket.ts';
import { originOf } from '../fixtures/servers.ts';
import { expect, focusOrder, recordStatus, tabKey, test } from '../fixtures/test.ts';

const portalOrigin = originOf('portal');
/** The bucket key of Alder Freight's brake receipt, `receipts/{customerId}/{receiptId}.pdf` (section 3.2). */
const brakesKey = `receipts/${ids.alder}/${ids.brakes}.pdf`;

const text = {
  title: `Your receipts | ${business.name}`,
  loading: 'Loading your receipts…',
  toSignIn: 'Taking you to sign in…',
  empty: `No receipts yet. When ${business.name} adds a receipt for your company, it shows up here.`,
  loadFailed: 'We could not load your receipts. Check your connection and try again.',
  fileFailed: `That receipt could not be opened. It may have been removed. Call ${business.name} at ${business.phone.display} if you need it.`,
  questions: `Questions about a receipt? Call ${business.name} at ${business.phone.display}.`,
  forgot: 'Forgot your password? Sign out, then choose "Forgot your password?" on the sign-in page.',
  noJs: 'This page needs JavaScript. Turn it on, then reload the page.',
} as const;

test.describe('the receipts, /', () => {
  test('says it is loading, then shows the session line and the receipts in the order the API gives', async ({ page, api, apiOrigin }) => {
    const gate = deferred();
    api.on('GET /api/me', ok(customerMe)).on('GET /api/receipts', async () => {
      await gate.promise;
      return ok(receiptsBody);
    });
    await page.goto('/');
    await expect(page).toHaveTitle(text.title);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your receipts');
    const status = page.locator('#status');
    await expect(status).toHaveText(text.loading);
    // Loading text is plain, with no rule above it (section 6.2).
    await expect(status).toHaveCSS('border-top-width', '0px');
    await expect(page.locator('#session')).toBeHidden();
    await expect(page.locator('#sign-out')).toBeHidden();
    await expect(page.locator('#receipts')).toBeHidden();
    await expect(page.locator('#no-js')).toBeHidden();

    gate.release();
    await expect(page.locator('#session-name')).toHaveText('Signed in as Alder Freight');
    await expect(page.locator('#sign-out')).toHaveText('Sign out');
    await expect(page.locator('#sign-out')).toHaveJSProperty('hidden', false);
    await expect(status).toBeEmpty();
    await expect(page.locator('#alert')).toBeEmpty();
    await expect(page.locator('#receipts h2')).toHaveText('Receipts');
    await expect(page.locator('#receipts-empty')).toBeHidden();
    const rows = page.locator('#receipts-list > li.receipt');
    await expect(rows.locator('h3')).toHaveText(customerReceipts.map(({ title }) => title));
    for (const [index, receipt] of customerReceipts.entries()) {
      const row = rows.nth(index);
      await expect(row.locator('time')).toHaveText(receiptText[receipt.id].date);
      await expect(row.locator('time')).toHaveAttribute('datetime', receipt.date);
      await expect(row).toContainText(receiptText[receipt.id].size);
      for (const [word, disposition] of [
        ['Open', 'inline'],
        ['Download', 'attachment'],
      ] as const) {
        // The accessible name carries the title through a visually hidden span after the visible word.
        const link = row.getByRole('link', { name: `${word} receipt: ${receipt.title}`, exact: true });
        await expect(link).toHaveAttribute('href', `${apiOrigin}/api/receipts/${receipt.id}/file?disposition=${disposition}`);
        await expect(link.locator('.visually-hidden')).toHaveText(` receipt: ${receipt.title}`);
        expect(await link.evaluate((element) => element.firstChild?.textContent)).toBe(word);
      }
    }
    await expect(page.locator('.help p')).toHaveText([text.questions, text.forgot]);
    await expect(page.locator('.help').getByRole('link', { name: business.phone.display, exact: true })).toHaveAttribute(
      'href',
      `tel:${business.phone.e164}`,
    );

    for (const key of ['GET /api/me', 'GET /api/receipts'] as const) {
      const calls = api.callsTo(key);
      expect(calls).toHaveLength(1);
      expect(calls[0]?.headers['x-portal-request']).toBe('1');
      expect(calls[0]?.headers['origin']).toBe(portalOrigin);
    }
  });

  test('says when there are no receipts yet', async ({ page, api }) => {
    api.on('GET /api/me', ok(customerMe)).on('GET /api/receipts', ok(noReceipts));
    await page.goto('/');
    await expect(page.locator('#receipts h2')).toHaveText('Receipts');
    await expect(page.locator('#receipts-empty')).toHaveText(text.empty);
    await expect(page.locator('#receipts-empty')).toBeVisible();
    await expect(page.locator('#receipts-list')).toBeHidden();
    await expect(page.locator('#status')).toBeEmpty();
  });

  const signInCases: { name: string; me: Reply<MeResponse>; receipts: Reply<ReceiptsResponse> }[] = [
    { name: 'without a session', me: fail(errors.signedOut), receipts: fail(errors.signedOut) },
    { name: 'when the receipts answer 401', me: ok(customerMe), receipts: fail(errors.signedOut) },
    { name: 'with an administrator session', me: ok(adminMe), receipts: fail(errors.notFound) },
  ];
  for (const { name, me, receipts } of signInCases) {
    test(`says it is taking the visitor to the customer sign-in, and goes there, ${name}`, async ({ page, api, apiOrigin }) => {
      const shown = await recordStatus(page);
      api.on('GET /api/me', me).on('GET /api/receipts', receipts);
      api.on('GET /api/auth/customer/login', stubPage('Sign in'));
      await page.goto('/');
      await expect(page).toHaveURL(`${apiOrigin}/api/auth/customer/login`);
      await expect.poll(() => shown).toEqual([text.loading, text.toSignIn]);
      const [call] = api.callsTo('GET /api/auth/customer/login');
      expect(call?.navigation).toBe(true);
      expect(call?.headers['x-portal-request']).toBeUndefined();
    });
  }

  const failures: { name: string; me: Reply<MeResponse>; receipts: Reply<ReceiptsResponse> }[] = [
    { name: 'a server error', me: ok(customerMe), receipts: fail(errors.server) },
    { name: 'no answer for the receipts', me: ok(customerMe), receipts: noAnswer },
    { name: 'no answer for the session', me: noAnswer, receipts: ok(receiptsBody) },
  ];
  for (const { name, me, receipts } of failures) {
    test(`says the receipts could not load after ${name}, and "Try again" loads them`, async ({ page, api }) => {
      let meCalls = 0;
      let receiptsCalls = 0;
      api.on('GET /api/me', () => (++meCalls === 1 ? me : ok(customerMe)));
      api.on('GET /api/receipts', () => (++receiptsCalls === 1 ? receipts : ok(receiptsBody)));
      await page.goto('/');
      const alert = page.locator('#alert');
      await expect(alert).toHaveText(text.loadFailed);
      // A failure stands on a 3px rule (section 6.2).
      await expect(alert).toHaveCSS('border-top-width', '3px');
      await expect(page.locator('#status')).toBeEmpty();
      await expect(page.locator('#receipts')).toBeHidden();
      const retry = page.getByRole('button', { name: 'Try again' });
      await expect(retry).toBeVisible();

      await retry.click();
      await expect(page.locator('#receipts-list > li.receipt')).toHaveCount(customerReceipts.length);
      await expect(alert).toBeEmpty();
      await expect(retry).toBeHidden();
      await expect(page.locator('#session-name')).toHaveText('Signed in as Alder Freight');
    });
  }

  test('keeps focus on "Try again" when the load fails again', async ({ page, api }) => {
    api.on('GET /api/me', ok(customerMe)).on('GET /api/receipts', fail(errors.server));
    await page.goto('/');
    const retry = page.locator('#retry');
    await retry.click();
    await expect(page.locator('#alert')).toHaveText(text.loadFailed);
    await expect(retry).toBeVisible();
    await expect(retry).toBeFocused();
    expect(api.callsTo('GET /api/receipts')).toHaveLength(2);
  });

  test('with ?error=file says the receipt could not be opened, above the list', async ({ page, api }) => {
    api.on('GET /api/me', ok(customerMe)).on('GET /api/receipts', ok(receiptsBody));
    await page.goto('/?error=file');
    const alert = page.locator('#alert');
    await expect(alert).toHaveText(text.fileFailed);
    await expect(page.locator('#receipts-list > li.receipt')).toHaveCount(customerReceipts.length);
    const alertBox = await alert.boundingBox();
    const listBox = await page.locator('#receipts').boundingBox();
    expect(
      alertBox && listBox && alertBox.y + alertBox.height <= listBox.y,
      `the notice ends at ${alertBox ? alertBox.y + alertBox.height : -1}, the list starts at ${listBox?.y ?? -1}`,
    ).toBe(true);
  });

  test('"Open" on a receipt that is gone comes back with the notice', async ({ page, api }) => {
    api.on('GET /api/me', ok(customerMe)).on('GET /api/receipts', ok(receiptsBody));
    // The file route answers a missing or foreign receipt with a redirect to the app's root with ?error=file (section 4.4).
    api.on('GET /api/receipts/{receiptId}/file', redirect(`${portalOrigin}/?error=file`));
    await page.goto('/');
    await page.getByRole('link', { name: 'Open receipt: Brake service', exact: true }).click();
    await expect(page).toHaveURL(`${portalOrigin}/?error=file`);
    await expect(page.locator('#alert')).toHaveText(text.fileFailed);
    const [call] = api.callsTo('GET /api/receipts/{receiptId}/file');
    expect(call?.params['receiptId']).toBe(ids.brakes);
    expect(call?.url.searchParams.get('disposition')).toBe('inline');
    // A navigation carries no custom header (section 4.1).
    expect(call?.headers['x-portal-request']).toBeUndefined();
  });

  test('"Open" goes to the receipt\'s PDF, which the answer names for the date', async ({ page, api, apiOrigin, bucket }) => {
    api.on('GET /api/me', ok(customerMe)).on('GET /api/receipts', ok(receiptsBody));
    const link = bucket.link(brakesKey, testPdf, fileAnswer('inline', '2026-03-14'));
    api.on('GET /api/receipts/{receiptId}/file', redirect(link, 302));
    await page.goto('/');
    const answer = page.waitForResponse((response) => response.url() === link);
    // A headless browser has no PDF viewer (AC10), so it saves the PDF it is sent, under the name the answer gives.
    const saved = page.waitForEvent('download');
    await page.getByRole('link', { name: 'Open receipt: Brake service', exact: true }).click();
    const s3 = await answer;
    expect(s3.request().isNavigationRequest()).toBe(true);
    expect(s3.request().frame()).toBe(page.mainFrame());
    expect(s3.status()).toBe(200);
    expect(s3.headers()['content-type']).toBe('application/pdf');
    expect(s3.headers()['content-disposition']).toBe('inline; filename="receipt-2026-03-14.pdf"');
    expect(s3.headers()['cache-control']).toBe('no-store');
    const download = await saved;
    expect(download.suggestedFilename()).toBe('receipt-2026-03-14.pdf');
    expect(await readFile(await download.path())).toEqual(testPdf);
    const [call] = api.callsTo('GET /api/receipts/{receiptId}/file');
    expect(call?.url.href).toBe(`${apiOrigin}/api/receipts/${ids.brakes}/file?disposition=inline`);
    expect(call?.navigation).toBe(true);
    expect(bucket.calls.map(({ method, url }) => `${method} ${url.pathname}`)).toContain(`GET /${brakesKey}`);
  });

  test('"Download" saves the receipt under its date with its bytes, and stays on the page', async ({ page, api, apiOrigin, bucket, browserName }) => {
    api.on('GET /api/me', ok(customerMe)).on('GET /api/receipts', ok(receiptsBody));
    const link = bucket.link(brakesKey, testPdf, fileAnswer('attachment', '2026-03-14'));
    api.on('GET /api/receipts/{receiptId}/file', redirect(link, 302));
    await page.goto('/');
    const answer = page.waitForResponse((response) => response.url() === link);
    const saved = page.waitForEvent('download');
    await page.getByRole('link', { name: 'Download receipt: Brake service', exact: true }).click();
    const s3 = await answer;
    expect(s3.status()).toBe(200);
    // Safari on iPhone shows an application/pdf answer even when it is an attachment; an octet-stream one it offers to save (section 4.4).
    expect(s3.headers()['content-type']).toBe('application/octet-stream');
    expect(s3.headers()['content-disposition']).toBe('attachment; filename="receipt-2026-03-14.pdf"');
    expect(s3.headers()['cache-control']).toBe('no-store');
    const download = await saved;
    expect(download.suggestedFilename()).toBe('receipt-2026-03-14.pdf');
    expect(await readFile(await download.path())).toEqual(testPdf);
    const [call] = api.callsTo('GET /api/receipts/{receiptId}/file');
    expect(call?.params).toEqual({ receiptId: ids.brakes });
    expect(call?.url.searchParams.get('disposition')).toBe('attachment');
    // A download leaves the page where it was. In WebKit the fake API's redirect is a page of its own (fake-api.ts), which stays.
    await expect(page).toHaveURL(browserName === 'webkit' ? `${apiOrigin}/api/receipts/${ids.brakes}/file?disposition=attachment` : `${portalOrigin}/`);
  });

  test('works from the keyboard: after the skip link, each receipt\'s Open and Download in order, then the shop\'s phone', async ({ page, api, browserName }) => {
    api.on('GET /api/me', ok(customerMe)).on('GET /api/receipts', ok(receiptsBody));
    await page.goto('/');
    await expect(page.locator('#receipts-list > li.receipt')).toHaveCount(customerReceipts.length);
    const tab = tabKey(browserName);
    await page.keyboard.press(tab);
    await expect(page.getByRole('link', { name: 'Skip to main content' })).toBeFocused();
    await page.keyboard.press('Enter');
    expect(await focusOrder(page, tab, `a: ${business.phone.display}`)).toEqual([
      ...customerReceipts.flatMap(({ title }) => [`a: Open receipt: ${title}`, `a: Download receipt: ${title}`]),
      `a: ${business.phone.display}`,
    ]);
  });

  test.describe('without JavaScript', () => {
    test.use({ javaScriptEnabled: false });

    test('says the page needs JavaScript and asks the API nothing', async ({ page, api }) => {
      await page.goto('/');
      await expect(page.locator('#no-js')).toHaveText(text.noJs);
      await expect(page.locator('#no-js')).toBeVisible();
      await expect(page.locator('#session')).toBeHidden();
      await expect(page.locator('#receipts')).toBeHidden();
      expect(api.calls).toEqual([]);
    });
  });
});
