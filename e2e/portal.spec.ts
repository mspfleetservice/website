/**
 * /portal/, the customer's receipts (section 6.4 of the portal
 * specification): every state and text, the links, sign-out, the keyboard
 * and the page without JavaScript, against the built site and the fake API.
 */
import type { MeResponse, ReceiptsResponse } from '../api/src/contract.ts';
import { business } from '../src/data/business.ts';
import { adminMe, customerMe, customerReceipts, ids, logoutBody, noReceipts, receiptText, receiptsBody, testPdf } from './fixtures/data.ts';
import { deferred, errors, fail, noAnswer, ok, pdfFile, redirect, stubPage, type Reply } from './fixtures/fake-api.ts';
import { expect, recordStatus, siteOrigin, tabKey, test } from './fixtures/test.ts';

const text = {
  title: `Your receipts | ${business.name}`,
  loading: 'Loading your receipts…',
  toSignIn: 'Taking you to sign in…',
  empty: `No receipts yet. When ${business.name} adds a receipt for your company, it shows up here.`,
  loadFailed: 'We could not load your receipts. Check your connection and try again.',
  fileFailed: `That receipt could not be opened. It may have been removed. Call ${business.name} at ${business.phone.display} if you need it.`,
  signOutFailed: 'We could not sign you out. Try again.',
  questions: `Questions about a receipt? Call ${business.name} at ${business.phone.display}.`,
  forgot: 'Forgot your password? Sign out, then choose "Forgot your password?" on the sign-in page.',
  noJs: 'This page needs JavaScript. Turn it on, then reload the page.',
} as const;

test.describe('/portal/', () => {
  test('says it is loading, then shows the session line and the receipts in the order the API gives', async ({ page, api, apiOrigin }) => {
    const gate = deferred();
    api.on('GET /api/me', ok(customerMe)).on('GET /api/receipts', async () => {
      await gate.promise;
      return ok(receiptsBody);
    });
    await page.goto('/portal/');
    await expect(page).toHaveTitle(text.title);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your receipts');
    await expect(page.locator('#status')).toHaveText(text.loading);
    await expect(page.locator('#session')).toBeHidden();
    await expect(page.locator('#receipts')).toBeHidden();
    await expect(page.locator('#no-js')).toBeHidden();

    gate.release();
    await expect(page.locator('#session-name')).toHaveText('Signed in as Alder Freight');
    await expect(page.locator('#sign-out')).toHaveText('Sign out');
    await expect(page.locator('#status')).toBeEmpty();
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

    for (const key of ['GET /api/me', 'GET /api/receipts'] as const) {
      const calls = api.callsTo(key);
      expect(calls).toHaveLength(1);
      expect(calls[0]?.headers['x-portal-request']).toBe('1');
      expect(calls[0]?.headers['origin']).toBe(siteOrigin);
    }
  });

  test('says when there are no receipts yet', async ({ page, api }) => {
    api.on('GET /api/me', ok(customerMe)).on('GET /api/receipts', ok(noReceipts));
    await page.goto('/portal/');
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
      await page.goto('/portal/');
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
      await page.goto('/portal/');
      await expect(page.locator('#alert')).toHaveText(text.loadFailed);
      await expect(page.locator('#status')).toBeEmpty();
      await expect(page.locator('#receipts')).toBeHidden();
      const retry = page.getByRole('button', { name: 'Try again' });
      await expect(retry).toBeVisible();

      await retry.click();
      await expect(page.locator('#receipts-list > li.receipt')).toHaveCount(customerReceipts.length);
      await expect(page.locator('#alert')).toBeEmpty();
      await expect(retry).toBeHidden();
      await expect(page.locator('#session-name')).toHaveText('Signed in as Alder Freight');
    });
  }

  test('keeps focus on "Try again" when the load fails again', async ({ page, api }) => {
    api.on('GET /api/me', ok(customerMe)).on('GET /api/receipts', fail(errors.server));
    await page.goto('/portal/');
    const retry = page.locator('#retry');
    await retry.click();
    await expect(page.locator('#alert')).toHaveText(text.loadFailed);
    await expect(retry).toBeVisible();
    await expect(retry).toBeFocused();
    expect(api.callsTo('GET /api/receipts')).toHaveLength(2);
  });

  test('with ?error=file says the receipt could not be opened, above the list', async ({ page, api }) => {
    api.on('GET /api/me', ok(customerMe)).on('GET /api/receipts', ok(receiptsBody));
    await page.goto('/portal/?error=file');
    const alert = page.locator('#alert');
    await expect(alert).toHaveText(text.fileFailed);
    await expect(page.locator('#receipts-list > li.receipt')).toHaveCount(customerReceipts.length);
    const alertBox = await alert.boundingBox();
    const listBox = await page.locator('#receipts').boundingBox();
    expect(alertBox && listBox && alertBox.y + alertBox.height <= listBox.y).toBe(true);
  });

  test('"Open" on a receipt that is gone comes back with the notice', async ({ page, api }) => {
    api.on('GET /api/me', ok(customerMe)).on('GET /api/receipts', ok(receiptsBody));
    // The file route answers a missing or foreign receipt with a redirect to /portal/?error=file (section 4.4).
    api.on('GET /api/receipts/{receiptId}/file', redirect(`${siteOrigin}/portal/?error=file`));
    await page.goto('/portal/');
    await page.getByRole('link', { name: 'Open receipt: Brake service', exact: true }).click();
    await expect(page).toHaveURL(`${siteOrigin}/portal/?error=file`);
    await expect(page.locator('#alert')).toHaveText(text.fileFailed);
    const [call] = api.callsTo('GET /api/receipts/{receiptId}/file');
    expect(call?.params['receiptId']).toBe(ids.brakes);
    expect(call?.url.searchParams.get('disposition')).toBe('inline');
    // A navigation carries no custom header (section 4.1).
    expect(call?.headers['x-portal-request']).toBeUndefined();
  });

  test('"Download" saves the receipt under its date and stays on the page', async ({ page, api, browserName }) => {
    // In WebKit, Playwright reported no download event for this answer in these runs; the real download is AC10, on msp-dev.
    test.skip(browserName === 'webkit', 'No download event in WebKit for a fulfilled attachment.');
    api.on('GET /api/me', ok(customerMe)).on('GET /api/receipts', ok(receiptsBody));
    api.on('GET /api/receipts/{receiptId}/file', pdfFile(testPdf, 'attachment; filename="receipt-2026-03-14.pdf"'));
    await page.goto('/portal/');
    const download = page.waitForEvent('download');
    await page.getByRole('link', { name: 'Download receipt: Brake service', exact: true }).click();
    expect((await download).suggestedFilename()).toBe('receipt-2026-03-14.pdf');
    await expect(page).toHaveURL(`${siteOrigin}/portal/`);
    const [call] = api.callsTo('GET /api/receipts/{receiptId}/file');
    expect(call?.params).toEqual({ receiptId: ids.brakes });
    expect(call?.url.searchParams.get('disposition')).toBe('attachment');
  });

  test('"Sign out" says it is signing out, ends the session through managed login, and lands on /signed-out/', async ({ page, api }) => {
    const gate = deferred();
    api.on('GET /api/me', ok(customerMe)).on('GET /api/receipts', ok(receiptsBody));
    api.on('POST /api/auth/logout', async () => {
      await gate.promise;
      return ok(logoutBody(api.managedLogoutUrl));
    });
    await page.goto('/portal/');
    const signOut = page.locator('#sign-out');
    await signOut.click();
    await expect(signOut).toHaveText('Signing out…');
    await expect(signOut).toBeDisabled();
    expect(api.managedLogouts).toEqual([]);
    gate.release();
    await expect(page).toHaveURL(`${siteOrigin}/signed-out/`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('You are signed out.');
    // The page went to the location the API answered, the managed-login logout, once (section 5.5).
    expect(api.managedLogouts.map(({ navigation }) => navigation)).toEqual([true]);
    const [call] = api.callsTo('POST /api/auth/logout');
    expect(call?.json).toEqual({});
    expect(call?.headers['content-type']).toBe('application/json');
    expect(call?.headers['x-portal-request']).toBe('1');
  });

  for (const [name, reply] of [
    ['a server error', fail(errors.server)],
    ['no answer', noAnswer],
  ] as const) {
    test(`says sign-out failed after ${name}, and the button works again`, async ({ page, api }) => {
      api.on('GET /api/me', ok(customerMe)).on('GET /api/receipts', ok(receiptsBody)).on('POST /api/auth/logout', reply);
      await page.goto('/portal/');
      const signOut = page.locator('#sign-out');
      await signOut.click();
      await expect(page.locator('#alert')).toHaveText(text.signOutFailed);
      await expect(signOut).toHaveText('Sign out');
      await expect(signOut).toBeEnabled();
      await expect(page).toHaveURL(`${siteOrigin}/portal/`);
    });
  }

  test('works from the keyboard: the skip link, then Sign out, then each receipt in order', async ({ page, api, browserName }) => {
    api.on('GET /api/me', ok(customerMe)).on('GET /api/receipts', ok(receiptsBody));
    await page.goto('/portal/');
    await expect(page.locator('#receipts-list > li.receipt')).toHaveCount(customerReceipts.length);
    const tab = tabKey(browserName);
    await page.keyboard.press(tab);
    await expect(page.getByRole('link', { name: 'Skip to main content' })).toBeFocused();
    await page.keyboard.press('Enter');
    const order: string[] = [];
    for (let step = 0; step < 2 + 2 * customerReceipts.length; step += 1) {
      await page.keyboard.press(tab);
      order.push(await page.evaluate(() => document.activeElement?.textContent?.trim() ?? ''));
    }
    expect(order).toEqual([
      'Sign out',
      ...customerReceipts.flatMap(({ title }) => [`Open receipt: ${title}`, `Download receipt: ${title}`]),
      business.phone.display,
    ]);
  });

  test.describe('without JavaScript', () => {
    test.use({ javaScriptEnabled: false });

    test('says the page needs JavaScript and asks the API nothing', async ({ page, api }) => {
      await page.goto('/portal/');
      await expect(page.locator('#no-js')).toHaveText(text.noJs);
      await expect(page.locator('#no-js')).toBeVisible();
      await expect(page.locator('#session')).toBeHidden();
      await expect(page.locator('#receipts')).toBeHidden();
      expect(api.calls).toEqual([]);
    });
  });
});
