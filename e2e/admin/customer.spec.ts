/**
 * The admin app's /customer/?id={customerId}, one customer (section 6.6 of
 * the portal specification): every state and text, the login actions, the
 * two native dialogs, the upload form with its checks, and the receipts list,
 * against the built app, the fake API and, for the file links, the fake
 * bucket. Sign-out and the shell are in pages.spec.ts.
 */
import { readFile } from 'node:fs/promises';
import type { Locator, Page } from '@playwright/test';
import type { AdminCustomer, AdminCustomerResponse } from '../../api/src/contract.ts';
import { business } from '../../src/data/business.ts';
import { adminMe, adminReceipts, customerPage, customers, ids, oversizePdf, receiptText, testPdf, uploaded } from '../fixtures/data.ts';
import { created, deferred, errors, fail, noAnswer, noContent, ok, redirect, stubPage } from '../fixtures/fake-api.ts';
import { fileAnswer } from '../fixtures/fake-bucket.ts';
import { originOf } from '../fixtures/servers.ts';
import {
  expect,
  expectFocusedInView,
  expectModal,
  focusOrder,
  pressEnterOn,
  scrollOutOfView,
  shortenWindow,
  tabKey,
  test,
} from '../fixtures/test.ts';

const adminOrigin = originOf('admin');

const text = {
  title: `Customer | ${business.name}`,
  loading: 'Loading customer…',
  notFound: 'This customer was not found.',
  back: 'Back to customers',
  loadFailed: 'We could not load the customer. Try again.',
  fileFailed: 'That receipt could not be opened.',
  noPhone: 'Not given',
  invited: 'Invitation sent. They have not signed in yet. A temporary password works for 7 days.',
  active: 'They have signed in.',
  off: 'Login turned off. They cannot sign in. Their receipts are kept.',
  resetRequired: 'Password reset required.',
  unknown: 'Login status unknown.',
  resent: 'A new invitation was sent to blake@example.com. The old temporary password no longer works.',
  resendFailed: 'We could not send the invitation again. Try again.',
  confirmOff:
    'Turn off login for Alder Freight? They are signed out and cannot sign in until you turn it back on. Their receipts are kept.',
  turnedOff: 'Login turned off.',
  offFailed: 'We could not turn off the login. Try again.',
  turnedOn: 'Login turned on.',
  onFailed: 'We could not turn the login back on. Try again.',
  chooseFile: 'Choose a PDF file.',
  notPdf: 'This file is not a PDF. Choose a PDF file.',
  tooLarge: 'The file must be 4 MB or smaller.',
  noDate: 'Enter the receipt date.',
  noTitle: 'Enter a title of up to 120 characters on one line.',
  upload: 'Upload receipt',
  uploading: 'Uploading…',
  uploaded: 'Receipt added.',
  uploadFailed: 'The upload did not finish. Try again.',
  confirmDelete: 'Delete "Brake service"? Alder Freight will no longer see it.',
  deleted: 'Receipt deleted.',
  deleteFailed: 'We could not delete the receipt. Try again.',
  emptyReceipts: 'No receipts for this customer yet.',
} as const;

const customerRoute = 'GET /api/admin/customers/{customerId}';

/** Alder Freight with its three receipts. */
const alderPage = customerPage(customers.alder, adminReceipts);

/** Opens the page of a customer. */
async function openCustomer(page: Page, id: string = ids.alder, extra = ''): Promise<void> {
  await page.goto(`/customer/?id=${id}${extra}`);
}

/**
 * "Receipt date" defaults to today in the browser's time zone (section 6.6). The page runs in
 * Honolulu (https://playwright.dev/docs/emulation#locale--timezone) with its clock fixed at an hour
 * when the UTC date is already a day ahead of the date there (https://playwright.dev/docs/clock), so
 * a default taken in UTC shows a different day than the right one, whatever the zone and hour of
 * the test run.
 */
const timezoneId = 'Pacific/Honolulu';
const fixedNow = new Date('2026-03-21T08:30:00Z');
const localToday = '2026-03-20';

/** The rows of the receipts list. */
const rows = (page: Page): Locator => page.locator('#receipts-list > li');

test.describe('the customer page, /customer/', () => {
  // Behind UTC, so a date-only receipt date shown in the browser's zone would also show the day before.
  test.use({ timezoneId });

  test.beforeEach(({ api }) => {
    api.on('GET /api/me', ok(adminMe));
  });

  test('says it is loading, then shows the details, the login sentence and the receipts', async ({ page, api, apiOrigin }) => {
    const gate = deferred();
    api.on(customerRoute, async () => {
      await gate.promise;
      return ok(alderPage);
    });
    await page.clock.setFixedTime(fixedNow);
    await openCustomer(page);
    await expect(page).toHaveTitle(text.title);
    const heading = page.getByRole('heading', { level: 1 });
    await expect(heading).toHaveText('Customer');
    await expect(page.locator('#status')).toHaveText(text.loading);
    await expect(page.locator('#customer')).toBeHidden();

    gate.release();
    await expect(heading).toHaveText('Alder Freight');
    await expect(page.locator('#status')).toBeEmpty();
    await expect(page.locator('#session-name')).toHaveText('Signed in as staff@example.com');
    await expect(page.locator('.details dt')).toHaveText(['Company', 'Contact', 'Email', 'Phone', 'Login']);
    await expect(page.locator('#c-company')).toHaveText('Alder Freight');
    await expect(page.locator('#c-contact')).toHaveText('Avery Test');
    await expect(page.locator('#c-email')).toHaveText('avery@example.com');
    await expect(page.locator('#c-phone')).toHaveText('(555) 010-2000');
    await expect(page.locator('#c-login')).toHaveText(text.active);
    await expect(page.locator('#back')).toBeHidden();

    await expect(page.locator('#main').getByRole('heading', { level: 2 })).toHaveText(['Add a receipt', 'Receipts']);
    await expect(page.getByLabel('PDF file', { exact: true })).toHaveAttribute('id', 'file');
    await expect(page.locator('#file')).toHaveAttribute('accept', 'application/pdf');
    await expect(page.locator('#file-hint')).toHaveText('PDF, 4 MB or smaller');
    await expect(page.locator('#file')).toHaveAttribute('aria-describedby', 'file-hint');
    await expect(page.getByLabel('Receipt date', { exact: true })).toHaveValue(localToday);
    await expect(page.getByLabel('Title', { exact: true })).toHaveValue('');
    await expect(page.locator('#upload-submit')).toHaveText(text.upload);

    await expect(rows(page)).toHaveCount(adminReceipts.length);
    for (const [index, receipt] of adminReceipts.entries()) {
      const row = rows(page).nth(index);
      await expect(row.getByRole('heading', { level: 3 })).toHaveText(receipt.title);
      await expect(row.locator('time')).toHaveAttribute('datetime', receipt.date);
      await expect(row.locator('p').first()).toHaveText(`${receiptText[receipt.id].date} · ${receiptText[receipt.id].size}`);
      const open = row.getByRole('link', { name: `Open receipt: ${receipt.title}`, exact: true });
      await expect(open).toHaveAttribute(
        'href',
        `${apiOrigin}/api/admin/customers/${ids.alder}/receipts/${receipt.id}/file?disposition=inline`,
      );
      await expect(row.getByRole('button', { name: `Delete receipt: ${receipt.title}`, exact: true })).toBeVisible();
    }
    await expect(page.locator('#receipts-empty')).toBeHidden();
    expect(api.callsTo(customerRoute)[0]?.params).toEqual({ customerId: ids.alder });
    expect(api.callsTo(customerRoute)[0]?.headers['x-portal-request']).toBe('1');
  });

  const loginStates: { name: string; customer: AdminCustomer; sentence: string; shown: string[] }[] = [
    { name: 'invited', customer: customers.birch, sentence: text.invited, shown: ['#resend', '#turn-off'] },
    { name: 'active', customer: customers.alder, sentence: text.active, shown: ['#turn-off'] },
    { name: 'turned off', customer: customers.cedar, sentence: text.off, shown: ['#turn-on'] },
    { name: 'off in the profile only', customer: { ...customers.alder, status: 'off' }, sentence: text.off, shown: ['#turn-on'] },
    { name: 'off in the sign-in only', customer: { ...customers.alder, login: 'off' }, sentence: text.off, shown: ['#turn-on'] },
    { name: 'password reset required', customer: customers.elm, sentence: text.resetRequired, shown: ['#turn-off'] },
    { name: 'unknown', customer: customers.fir, sentence: text.unknown, shown: ['#turn-off'] },
  ];
  for (const { name, customer, sentence, shown } of loginStates) {
    test(`says the login is ${name}, with only its actions`, async ({ page, api }) => {
      api.on(customerRoute, ok(customerPage(customer)));
      await openCustomer(page, customer.id);
      await expect(page.locator('#c-login')).toHaveText(sentence);
      for (const id of ['#resend', '#turn-off', '#turn-on']) {
        await (shown.includes(id) ? expect(page.locator(id)).toBeVisible() : expect(page.locator(id)).toBeHidden());
      }
      await expect(page.locator('#resend')).toHaveText('Send invitation again');
      await expect(page.locator('#turn-off')).toHaveText('Turn off login');
      await expect(page.locator('#turn-on')).toHaveText('Turn login back on');
    });
  }

  test('says "Not given" for a customer without a phone, and when there are no receipts', async ({ page, api }) => {
    api.on(customerRoute, ok(customerPage(customers.birch)));
    await openCustomer(page, ids.birch);
    await expect(page.locator('#c-phone')).toHaveText(text.noPhone);
    await expect(page.locator('#receipts-empty')).toHaveText(text.emptyReceipts);
    await expect(page.locator('#receipts-empty')).toBeVisible();
    await expect(page.locator('#receipts-list')).toBeHidden();
  });

  for (const [name, query] of [
    ['an ID that cannot be a customer\'s', '?id=not-a-customer'],
    ['no ID', ''],
  ] as const) {
    test(`says the customer was not found for ${name}, and asks the API only for the session`, async ({ page, api }) => {
      await page.goto(`/customer/${query}`);
      await expect(page.locator('#alert')).toHaveText(text.notFound);
      const back = page.getByRole('link', { name: text.back, exact: true });
      await expect(back).toBeVisible();
      await expect(back).toHaveAttribute('href', '/');
      await expect(page.locator('#customer')).toBeHidden();
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Customer');
      expect(api.callsTo(customerRoute)).toHaveLength(0);
      expect(api.callsTo('GET /api/me')).toHaveLength(1);
    });
  }

  test('says the customer was not found when the API answers 404, and "Back to customers" goes to the list', async ({ page, api }) => {
    api.on(customerRoute, fail(errors.notFound));
    api.on('GET /api/admin/customers', ok({ customers: [customers.alder] }));
    await openCustomer(page, ids.dogwood);
    await expect(page.locator('#alert')).toHaveText(text.notFound);
    await page.getByRole('link', { name: text.back, exact: true }).click();
    await expect(page).toHaveURL(`${adminOrigin}/`);
    await expect(page.getByRole('link', { name: 'Open Alder Freight', exact: true })).toBeVisible();
  });

  for (const [name, reply] of [
    ['a server error', fail(errors.server)],
    ['no answer', noAnswer],
  ] as const) {
    test(`says the customer could not load after ${name}`, async ({ page, api }) => {
      api.on(customerRoute, reply);
      await openCustomer(page);
      await expect(page.locator('#alert')).toHaveText(text.loadFailed);
      await expect(page.locator('#alert')).toHaveCSS('border-top-width', '3px');
      await expect(page.locator('#back')).toBeHidden();
      await expect(page.locator('#customer')).toBeHidden();
    });
  }

  test('goes to the staff sign-in without a session', async ({ page, api, apiOrigin }) => {
    api.on('GET /api/me', fail(errors.signedOut)).on(customerRoute, fail(errors.signedOut));
    api.on('GET /api/auth/admin/login', stubPage('Staff sign in'));
    await openCustomer(page);
    await expect(page).toHaveURL(`${apiOrigin}/api/auth/admin/login`);
  });

  test('with &error=file says the receipt could not be opened, and still shows the customer', async ({ page, api }) => {
    api.on(customerRoute, ok(alderPage));
    await openCustomer(page, ids.alder, '&error=file');
    await expect(page.locator('#alert')).toHaveText(text.fileFailed);
    await expect(page.locator('#alert')).toHaveCSS('border-top-width', '3px');
    await expect(rows(page)).toHaveCount(adminReceipts.length);
  });

  test('"Open" goes to the receipt\'s PDF, which the answer names for the date', async ({ page, api, apiOrigin, bucket }) => {
    api.on(customerRoute, ok(alderPage));
    const key = `receipts/${ids.alder}/${ids.brakes}.pdf`;
    const link = bucket.link(key, testPdf, fileAnswer('inline', '2026-03-14'));
    api.on('GET /api/admin/customers/{customerId}/receipts/{receiptId}/file', redirect(link, 302));
    await openCustomer(page);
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
    const [call] = api.callsTo('GET /api/admin/customers/{customerId}/receipts/{receiptId}/file');
    expect(call?.url.href).toBe(`${apiOrigin}/api/admin/customers/${ids.alder}/receipts/${ids.brakes}/file?disposition=inline`);
    expect(call?.navigation).toBe(true);
    expect(bucket.calls.map(({ method, url }) => `${method} ${url.pathname}`)).toContain(`GET /${key}`);
  });

  test('"Open" on a receipt that is gone comes back with the notice', async ({ page, api }) => {
    api.on(customerRoute, ok(alderPage));
    api.on(
      'GET /api/admin/customers/{customerId}/receipts/{receiptId}/file',
      redirect(`${adminOrigin}/customer/?id=${ids.alder}&error=file`),
    );
    await openCustomer(page);
    await page.getByRole('link', { name: 'Open receipt: Brake service', exact: true }).click();
    await expect(page).toHaveURL(`${adminOrigin}/customer/?id=${ids.alder}&error=file`);
    await expect(page.locator('#alert')).toHaveText(text.fileFailed);
    const [call] = api.callsTo('GET /api/admin/customers/{customerId}/receipts/{receiptId}/file');
    expect(call?.params).toEqual({ customerId: ids.alder, receiptId: ids.brakes });
    expect(call?.url.searchParams.get('disposition')).toBe('inline');
    expect(call?.navigation).toBe(true);
  });

  test.describe('"Send invitation again"', () => {
    test('sends it, says so, and keeps focus on the button', async ({ page, api }) => {
      const gate = deferred();
      api.on(customerRoute, ok(customerPage(customers.birch)));
      api.on('POST /api/admin/customers/{customerId}/invitation', async () => {
        await gate.promise;
        return noContent;
      });
      await openCustomer(page, ids.birch);
      const resend = page.locator('#resend');
      await pressEnterOn(page, resend);
      await expect(resend).toBeDisabled();
      gate.release();
      await expect(page.locator('#status')).toHaveText(text.resent);
      await expect(page.locator('#status')).toHaveCSS('border-top-width', '3px');
      await expect(resend).toBeEnabled();
      await expect(resend).toBeFocused();
      const [call] = api.callsTo('POST /api/admin/customers/{customerId}/invitation');
      expect(call?.params).toEqual({ customerId: ids.birch });
      expect(call?.json).toEqual({});
      expect(call?.headers['x-portal-request']).toBe('1');
      expect(api.callsTo(customerRoute)).toHaveLength(2);
    });

    test('shows the API\'s message when the customer has already signed in', async ({ page, api }) => {
      const message = 'This customer has already signed in.';
      api.on(customerRoute, ok(customerPage(customers.birch)));
      api.on('POST /api/admin/customers/{customerId}/invitation', fail({ code: 'conflict', reason: 'already_signed_in', message }));
      await openCustomer(page, ids.birch);
      await page.locator('#resend').click();
      await expect(page.locator('#alert')).toHaveText(message);
      await expect(page.locator('#status')).toBeEmpty();
    });

    for (const [name, reply] of [
      ['a server error', fail(errors.server)],
      ['no answer', noAnswer],
    ] as const) {
      test(`says it could not send after ${name}`, async ({ page, api }) => {
        api.on(customerRoute, ok(customerPage(customers.birch)));
        api.on('POST /api/admin/customers/{customerId}/invitation', reply);
        await openCustomer(page, ids.birch);
        await page.locator('#resend').click();
        await expect(page.locator('#alert')).toHaveText(text.resendFailed);
        await expect(page.locator('#resend')).toBeEnabled();
      });
    }
  });

  test.describe('"Turn off login"', () => {
    test('asks in a modal dialog with focus on Cancel; Escape and Cancel close it and focus goes back to the button', async ({ page, api }) => {
      api.on(customerRoute, ok(alderPage));
      await openCustomer(page);
      const turnOff = page.locator('#turn-off');
      const dialog = page.locator('#confirm-off');
      await expect(dialog).toBeHidden();

      await pressEnterOn(page, turnOff);
      await expectModal(dialog);
      await expect(dialog.locator('p')).toHaveText(text.confirmOff);
      await expect(page.getByRole('dialog', { name: text.confirmOff, exact: true })).toBeVisible();
      await expect(dialog.getByRole('button')).toHaveText(['Turn off', 'Cancel']);
      await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await expect(turnOff).toBeFocused();

      await pressEnterOn(page, turnOff);
      await expectModal(dialog);
      await page.keyboard.press('Enter');
      await expect(dialog).toBeHidden();
      await expect(turnOff).toBeFocused();
      expect(api.callsTo('POST /api/admin/customers/{customerId}/disable')).toHaveLength(0);
    });

    test('"Turn off" turns it off, says so, and moves focus to "Turn login back on"', async ({ page, api }) => {
      const gate = deferred();
      let state: AdminCustomerResponse = alderPage;
      api.on(customerRoute, () => ok(state));
      api.on('POST /api/admin/customers/{customerId}/disable', async () => {
        await gate.promise;
        state = customerPage({ ...customers.alder, status: 'off', login: 'off' }, adminReceipts);
        return noContent;
      });
      await openCustomer(page);
      const turnOff = page.locator('#turn-off');
      await pressEnterOn(page, turnOff);
      await page.locator('#confirm-off').getByRole('button', { name: 'Turn off', exact: true }).click();
      await expect(page.locator('#confirm-off')).toBeHidden();
      await expect(turnOff).toBeDisabled();
      gate.release();
      await expect(page.locator('#status')).toHaveText(text.turnedOff);
      await expect(page.locator('#c-login')).toHaveText(text.off);
      await expect(turnOff).toBeHidden();
      await expect(page.locator('#turn-on')).toBeFocused();
      const [call] = api.callsTo('POST /api/admin/customers/{customerId}/disable');
      expect(call?.params).toEqual({ customerId: ids.alder });
      expect(call?.json).toEqual({});
    });

    test('says it could not turn the login off after a server error', async ({ page, api }) => {
      api.on(customerRoute, ok(alderPage)).on('POST /api/admin/customers/{customerId}/disable', fail(errors.server));
      await openCustomer(page);
      await page.locator('#turn-off').click();
      await page.locator('#confirm-off').getByRole('button', { name: 'Turn off', exact: true }).click();
      await expect(page.locator('#alert')).toHaveText(text.offFailed);
      await expect(page.locator('#turn-off')).toBeVisible();
      await expect(page.locator('#turn-off')).toBeEnabled();
    });

    test('goes to the staff sign-in when the session has ended', async ({ page, api, apiOrigin }) => {
      api.on(customerRoute, ok(alderPage)).on('POST /api/admin/customers/{customerId}/disable', fail(errors.signedOut));
      api.on('GET /api/auth/admin/login', stubPage('Staff sign in'));
      await openCustomer(page);
      await page.locator('#turn-off').click();
      await page.locator('#confirm-off').getByRole('button', { name: 'Turn off', exact: true }).click();
      await expect(page).toHaveURL(`${apiOrigin}/api/auth/admin/login`);
    });
  });

  test.describe('"Turn login back on"', () => {
    test('turns it on, says so, and moves focus to "Turn off login"', async ({ page, api }) => {
      let state = customerPage(customers.cedar);
      api.on(customerRoute, () => ok(state));
      api.on('POST /api/admin/customers/{customerId}/enable', () => {
        state = customerPage({ ...customers.cedar, status: 'active', login: 'active' });
        return noContent;
      });
      await openCustomer(page, ids.cedar);
      await pressEnterOn(page, page.locator('#turn-on'));
      await expect(page.locator('#status')).toHaveText(text.turnedOn);
      await expect(page.locator('#c-login')).toHaveText(text.active);
      await expect(page.locator('#turn-on')).toBeHidden();
      await expect(page.locator('#turn-off')).toBeFocused();
      expect(api.callsTo('POST /api/admin/customers/{customerId}/enable')[0]?.params).toEqual({ customerId: ids.cedar });
    });

    test('says it could not turn the login on after no answer', async ({ page, api }) => {
      api.on(customerRoute, ok(customerPage(customers.cedar))).on('POST /api/admin/customers/{customerId}/enable', noAnswer);
      await openCustomer(page, ids.cedar);
      await page.locator('#turn-on').click();
      await expect(page.locator('#alert')).toHaveText(text.onFailed);
      await expect(page.locator('#turn-on')).toBeEnabled();
    });
  });

  test.describe('Add a receipt', () => {
    const uploadRoute = 'POST /api/admin/customers/{customerId}/receipts';

    test('checks the form before sending: each empty field gets its error, and focus goes to the file, wholly in view', async ({ page, api, browserName }) => {
      api.on(customerRoute, ok(alderPage));
      await openCustomer(page);
      await page.locator('#date').fill('');
      await shortenWindow(page);
      await scrollOutOfView(page.locator('#file'));
      await page.locator('#upload-submit').evaluate((button) => button.focus({ preventScroll: true }));
      await page.keyboard.press('Enter');

      // The page's script moves focus and scrolls, so the field must be wholly in view.
      await expectFocusedInView(page.locator('#file'), { by: 'script', browserName });
      for (const [id, message] of [
        ['file', text.chooseFile],
        ['date', text.noDate],
        ['title', text.noTitle],
      ] as const) {
        const error = page.locator(`#${id}-error`);
        await expect(error).toBeVisible();
        await expect(error).toHaveText(`Error: ${message}`);
        await expect(error.locator('.visually-hidden')).toHaveText('Error: ');
        await expect(page.locator(`#${id}`)).toHaveAttribute('aria-invalid', 'true');
        await expect(page.locator('.field').filter({ has: page.locator(`#${id}`) })).toHaveCSS('border-inline-start-width', '4px');
      }
      // The hint stays in the file input's description, before its error.
      await expect(page.locator('#file')).toHaveAttribute('aria-describedby', 'file-hint file-error');
      expect(api.callsTo(uploadRoute)).toHaveLength(0);
    });

    test('a title of spaces only counts as empty, and a file over 4,000,000 bytes is refused before sending', async ({ page, api }) => {
      api.on(customerRoute, ok(alderPage));
      await openCustomer(page);
      await page.locator('#file').setInputFiles({ name: 'large.pdf', mimeType: 'application/pdf', buffer: oversizePdf });
      await page.locator('#title').fill('   ');
      await page.locator('#upload-submit').click();
      await expect(page.locator('#file-error')).toHaveText(`Error: ${text.tooLarge}`);
      await expect(page.locator('#title-error')).toHaveText(`Error: ${text.noTitle}`);
      await expect(page.locator('#date-error')).toBeHidden();
      await expect(page.locator('#file')).toBeFocused();
      expect(api.callsTo(uploadRoute)).toHaveLength(0);
    });

    test('sends the PDF with its date and title, says it is uploading, then says it was added, clears the form and reloads the list', async ({ page, api, browserName }) => {
      const gate = deferred();
      let state: AdminCustomerResponse = alderPage;
      api.on(customerRoute, () => ok(state));
      api.on(uploadRoute, async () => {
        await gate.promise;
        state = customerPage(customers.alder, [uploaded.receipt, ...adminReceipts]);
        return created(uploaded);
      });
      await page.clock.setFixedTime(fixedNow);
      await openCustomer(page);
      await expect(page.locator('#date')).toHaveValue(localToday);
      await page.locator('#file').setInputFiles({ name: 'coolant-flush.pdf', mimeType: 'application/pdf', buffer: testPdf });
      // A date other than today, so the reset to today after the upload shows.
      await page.locator('#date').fill(uploaded.receipt.date);
      await page.locator('#title').fill('  Coolant flush  ');
      const submit = page.locator('#upload-submit');
      await submit.click();
      await expect(submit).toHaveText(text.uploading);
      await expect(submit).toBeDisabled();

      gate.release();
      await expect(page.locator('#status')).toHaveText(text.uploaded);
      await expect(page.locator('#status')).toHaveCSS('border-top-width', '3px');
      await expect(submit).toHaveText(text.upload);
      await expect(submit).toBeEnabled();
      await expect(page.locator('#title')).toHaveValue('');
      expect(await page.locator('#file').evaluate((input: HTMLInputElement) => input.files?.length ?? 0)).toBe(0);
      await expect(page.locator('#date')).toHaveValue(localToday);
      await expect(rows(page)).toHaveCount(adminReceipts.length + 1);
      await expect(rows(page).first().getByRole('heading', { level: 3 })).toHaveText('Coolant flush');
      for (const id of ['file', 'date', 'title']) await expect(page.locator(`#${id}-error`)).toBeHidden();

      const [call] = api.callsTo(uploadRoute);
      expect(call?.params).toEqual({ customerId: ids.alder });
      expect(call?.url.searchParams.get('date')).toBe(uploaded.receipt.date);
      expect(call?.url.searchParams.get('title')).toBe('Coolant flush');
      expect(call?.headers['content-type']).toBe('application/pdf');
      expect(call?.headers['x-portal-request']).toBe('1');
      // WebKit gives Playwright no body for a request whose body is a File (seen in these runs), so the bytes are compared in Chromium.
      if (browserName === 'chromium') expect(call?.body?.equals(testPdf)).toBe(true);
    });

    for (const [name, code, message] of [
      ['not a PDF', 'not_pdf', text.notPdf],
      ['too large', 'too_large', text.tooLarge],
    ] as const) {
      test(`shows the API's answer that the file is ${name} as the file's error`, async ({ page, api, browserName }) => {
        api.on(customerRoute, ok(alderPage)).on(uploadRoute, fail({ code, message: 'From the API.' }));
        await openCustomer(page);
        await page.locator('#file').setInputFiles({ name: 'scan.pdf', mimeType: 'application/pdf', buffer: testPdf });
        await page.locator('#title').fill('Coolant flush');
        await page.locator('#title').press('Enter');
        await expect(page.locator('#file-error')).toHaveText(`Error: ${message}`);
        await expectFocusedInView(page.locator('#file'), { by: 'script', browserName });
        await expect(page.locator('#alert')).toBeEmpty();
        await expect(page.locator('#status')).toBeEmpty();
      });
    }

    test('shows the fields an invalid_request names as their errors', async ({ page, api }) => {
      api.on(customerRoute, ok(alderPage));
      api.on(uploadRoute, fail({ code: 'invalid_request', message: 'Some fields are not valid.', fields: { title: text.noTitle } }));
      await openCustomer(page);
      await page.locator('#file').setInputFiles({ name: 'scan.pdf', mimeType: 'application/pdf', buffer: testPdf });
      await page.locator('#title').fill('A title the API refuses');
      await page.locator('#upload-submit').click();
      await expect(page.locator('#title-error')).toHaveText(`Error: ${text.noTitle}`);
      await expect(page.locator('#title')).toBeFocused();
      await expect(page.locator('#file-error')).toBeHidden();
    });

    for (const [name, reply] of [
      ['a server error', fail(errors.server)],
      ['no answer', noAnswer],
    ] as const) {
      test(`says the upload did not finish after ${name}, and keeps the form`, async ({ page, api }) => {
        api.on(customerRoute, ok(alderPage)).on(uploadRoute, reply);
        await openCustomer(page);
        await page.locator('#file').setInputFiles({ name: 'scan.pdf', mimeType: 'application/pdf', buffer: testPdf });
        await page.locator('#title').fill('Coolant flush');
        await page.locator('#upload-submit').click();
        await expect(page.locator('#alert')).toHaveText(text.uploadFailed);
        await expect(page.locator('#upload-submit')).toBeEnabled();
        await expect(page.locator('#title')).toHaveValue('Coolant flush');
      });
    }
  });

  test.describe('"Delete"', () => {
    const deleteRoute = 'DELETE /api/admin/customers/{customerId}/receipts/{receiptId}';
    const brakesDelete = (page: Page): Locator => page.getByRole('button', { name: 'Delete receipt: Brake service', exact: true });

    test('asks in a modal dialog with focus on Cancel; Escape and Cancel close it and focus goes back to the button', async ({ page, api }) => {
      api.on(customerRoute, ok(alderPage));
      await openCustomer(page);
      const dialog = page.locator('#confirm-delete');
      await pressEnterOn(page, brakesDelete(page));
      await expectModal(dialog);
      await expect(page.locator('#confirm-delete-text')).toHaveText(text.confirmDelete);
      await expect(page.getByRole('dialog', { name: text.confirmDelete, exact: true })).toBeVisible();
      await expect(dialog.getByRole('button')).toHaveText(['Delete', 'Cancel']);
      await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await expect(brakesDelete(page)).toBeFocused();

      await pressEnterOn(page, brakesDelete(page));
      await expectModal(dialog);
      await page.keyboard.press('Enter');
      await expect(dialog).toBeHidden();
      await expect(brakesDelete(page)).toBeFocused();
      await expect(rows(page)).toHaveCount(adminReceipts.length);
      expect(api.callsTo(deleteRoute)).toHaveLength(0);
    });

    test('"Delete" removes the row, says so, and moves focus to the list', async ({ page, api }) => {
      let state: AdminCustomerResponse = alderPage;
      api.on(customerRoute, () => ok(state));
      api.on(deleteRoute, () => {
        state = customerPage(customers.alder, adminReceipts.slice(1));
        return noContent;
      });
      await openCustomer(page);
      await pressEnterOn(page, brakesDelete(page));
      await page.locator('#confirm-delete').getByRole('button', { name: 'Delete', exact: true }).click();
      await expect(page.locator('#status')).toHaveText(text.deleted);
      await expect(rows(page)).toHaveCount(adminReceipts.length - 1);
      await expect(brakesDelete(page)).toHaveCount(0);
      await expect(page.locator('#receipts-list')).toBeFocused();
      const [call] = api.callsTo(deleteRoute);
      expect(call?.params).toEqual({ customerId: ids.alder, receiptId: ids.brakes });
      expect(call?.headers['x-portal-request']).toBe('1');
    });

    test('deleting the last receipt moves focus to the empty text', async ({ page, api }) => {
      let state = customerPage(customers.alder, adminReceipts.slice(0, 1));
      api.on(customerRoute, () => ok(state));
      api.on(deleteRoute, () => {
        state = customerPage(customers.alder);
        return noContent;
      });
      await openCustomer(page);
      await pressEnterOn(page, brakesDelete(page));
      await page.locator('#confirm-delete').getByRole('button', { name: 'Delete', exact: true }).click();
      await expect(page.locator('#status')).toHaveText(text.deleted);
      await expect(page.locator('#receipts-empty')).toHaveText(text.emptyReceipts);
      await expect(page.locator('#receipts-empty')).toBeFocused();
      await expect(page.locator('#receipts-list')).toBeHidden();
    });

    test('says it could not delete after a server error, keeps the row, and gives focus back to its button', async ({ page, api }) => {
      api.on(customerRoute, ok(alderPage)).on(deleteRoute, fail(errors.server));
      await openCustomer(page);
      await pressEnterOn(page, brakesDelete(page));
      await page.locator('#confirm-delete').getByRole('button', { name: 'Delete', exact: true }).click();
      await expect(page.locator('#alert')).toHaveText(text.deleteFailed);
      await expect(rows(page)).toHaveCount(adminReceipts.length);
      await expect(brakesDelete(page)).toBeEnabled();
      await expect(brakesDelete(page)).toBeFocused();
    });
  });

  for (const { name, customer, actions } of [
    { name: 'invited', customer: customers.birch, actions: ['#resend', '#turn-off'] },
    { name: 'active', customer: customers.alder, actions: ['#turn-off'] },
    { name: 'turned off', customer: customers.cedar, actions: ['#turn-on'] },
  ] as const) {
    test(`works from the keyboard, ${name}: after the skip link, the login actions, the form, then each receipt's Open and Delete`, async ({ page, api, browserName }) => {
      api.on(customerRoute, ok(customerPage(customer, adminReceipts)));
      await openCustomer(page, customer.id);
      await expect(rows(page)).toHaveCount(adminReceipts.length);
      const tab = tabKey(browserName);
      await page.keyboard.press(tab);
      await expect(page.getByRole('link', { name: 'Skip to main content' })).toBeFocused();
      await page.keyboard.press('Enter');
      const last = `button: Delete receipt: ${adminReceipts.at(-1)?.title ?? ''}`;
      expect(await focusOrder(page, tab, last)).toEqual([
        ...actions,
        '#file',
        '#date',
        '#title',
        '#upload-submit',
        ...adminReceipts.flatMap((receipt) => [`a: Open receipt: ${receipt.title}`, `button: Delete receipt: ${receipt.title}`]),
      ]);
    });
  }

  test.describe('without JavaScript', () => {
    test.use({ javaScriptEnabled: false });

    test('says the page needs JavaScript and asks the API nothing', async ({ page, api }) => {
      await openCustomer(page);
      await expect(page.locator('#no-js')).toHaveText('This page needs JavaScript. Turn it on, then reload the page.');
      await expect(page.locator('#no-js')).toBeVisible();
      await expect(page.locator('#customer')).toBeHidden();
      expect(api.calls).toHaveLength(0);
    });
  });
});
