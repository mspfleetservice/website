/**
 * /admin/, the customer list and "Add customer" (section 6.5 of the portal
 * specification): every state and text, the field errors and where focus
 * goes, the keyboard, against the built site and the fake API.
 */
import type { AdminCustomersResponse, MeResponse } from '../api/src/contract.ts';
import { business } from '../src/data/business.ts';
import {
  adminMe,
  created,
  customerMe,
  customerPage,
  customers,
  customersBody,
  ids,
  logoutBody,
  newCustomer,
  noCustomers,
} from './fixtures/data.ts';
import { created as answer201, deferred, errors, fail, noAnswer, ok, stubPage, type Reply } from './fixtures/fake-api.ts';
import { expect, expectFocusedInView, focusOrder, recordStatus, scrollUnderHeader, siteOrigin, tabKey, test } from './fixtures/test.ts';

const text = {
  title: `Customers | ${business.name}`,
  loading: 'Loading customers…',
  empty: 'No customers yet. Add the first one below.',
  loadFailed: 'We could not load the customers. Try again.',
  submit: 'Add customer and send invitation',
  adding: 'Adding…',
  emailInUse: 'A login with this email already exists.',
  added: 'Invitation sent to devon@example.com.',
  addFailed: 'We could not add the customer. Try again.',
} as const;

/** The messages of section 4.3. */
const messages = {
  companyName: 'Enter the company name.',
  contactName: 'Enter the contact name.',
  email: 'Enter a valid email address, like name@example.com.',
  phone: 'Enter a phone number, or leave it empty.',
} as const;

/** The form's fields: each input's ID, its label and the API's name for it. */
const fields = [
  { id: 'company-name', label: 'Company name', name: 'companyName' },
  { id: 'contact-name', label: 'Contact name', name: 'contactName' },
  { id: 'email', label: 'Email', name: 'email' },
  { id: 'phone', label: 'Phone (optional)', name: 'phone' },
] as const;

/** The Login column for each sample customer (section 6.5). */
const loginText = {
  [ids.alder]: 'Active',
  [ids.birch]: 'Invited, not signed in yet',
  [ids.cedar]: 'Turned off',
  [ids.elm]: 'Password reset required',
  [ids.fir]: 'Unknown',
} as const;

test.describe('/admin/', () => {
  test('says it is loading, then shows the session line and one row per customer', async ({ page, api }) => {
    const gate = deferred();
    api.on('GET /api/me', ok(adminMe)).on('GET /api/admin/customers', async () => {
      await gate.promise;
      return ok(customersBody);
    });
    await page.goto('/admin/');
    await expect(page).toHaveTitle(text.title);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Customers');
    const status = page.locator('#status');
    await expect(status).toHaveText(text.loading);
    // Loading text is plain, with no rule above it (section 6.2).
    await expect(status).toHaveCSS('border-top-width', '0px');
    await expect(page.locator('#customers')).toBeHidden();
    await expect(page.locator('#session')).toBeHidden();

    gate.release();
    await expect(page.locator('#session-name')).toHaveText('Signed in as staff@example.com');
    await expect(status).toBeEmpty();
    const table = page.locator('#customers-table');
    await expect(table.locator('caption')).toHaveText('Customers');
    await expect(table.locator('thead th')).toHaveText(['Company', 'Contact', 'Email', 'Login', 'Open']);
    const rows = table.locator('tbody tr');
    await expect(rows).toHaveCount(customersBody.customers.length);
    for (const [index, customer] of customersBody.customers.entries()) {
      const row = rows.nth(index);
      await expect(row.locator('td').nth(0)).toHaveText(customer.companyName);
      await expect(row.locator('td').nth(1)).toHaveText(customer.contactName);
      await expect(row.locator('td').nth(2)).toHaveText(customer.email);
      await expect(row.locator('td').nth(3)).toHaveText(loginText[customer.id]);
      const open = row.getByRole('link', { name: `Open ${customer.companyName}`, exact: true });
      await expect(open).toHaveAttribute('href', `/admin/customer/?id=${customer.id}`);
      expect(await open.evaluate((element) => element.firstChild?.textContent)).toBe('Open');
    }
    await expect(page.locator('#customers-empty')).toBeHidden();
    await expect(page.getByRole('heading', { level: 2, name: 'Add customer' })).toBeVisible();
    for (const { id, label } of fields) await expect(page.getByLabel(label, { exact: true })).toHaveAttribute('id', id);
    await expect(page.locator('#add-submit')).toHaveText(text.submit);
    const [call] = api.callsTo('GET /api/admin/customers');
    expect(call?.headers['x-portal-request']).toBe('1');
  });

  test('"Open" goes to the customer\'s page', async ({ page, api }) => {
    api.on('GET /api/me', ok(adminMe)).on('GET /api/admin/customers', ok(customersBody));
    api.on('GET /api/admin/customers/{customerId}', ok({ customer: customers.alder, receipts: [] }));
    await page.goto('/admin/');
    await page.getByRole('link', { name: 'Open Alder Freight', exact: true }).click();
    await expect(page).toHaveURL(`/admin/customer/?id=${ids.alder}`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Alder Freight');
  });

  test('says when there are no customers yet', async ({ page, api }) => {
    api.on('GET /api/me', ok(adminMe)).on('GET /api/admin/customers', ok(noCustomers));
    await page.goto('/admin/');
    await expect(page.locator('#customers-empty')).toHaveText(text.empty);
    await expect(page.locator('#customers-empty')).toBeVisible();
    await expect(page.locator('#customers-table')).toBeHidden();
  });

  const signInCases: { name: string; me: Reply<MeResponse>; customers: Reply<AdminCustomersResponse> }[] = [
    { name: 'without a session', me: fail(errors.signedOut), customers: fail(errors.signedOut) },
    { name: 'when the list answers 401', me: ok(adminMe), customers: fail(errors.signedOut) },
    { name: 'with a customer session', me: ok(customerMe), customers: fail(errors.notFound) },
  ];
  for (const { name, me, customers: list } of signInCases) {
    test(`goes to the staff sign-in, with no notice, ${name}`, async ({ page, api, apiOrigin }) => {
      const shown = await recordStatus(page);
      api.on('GET /api/me', me).on('GET /api/admin/customers', list);
      api.on('GET /api/auth/admin/login', stubPage('Staff sign in'));
      await page.goto('/admin/');
      await expect(page).toHaveURL(`${apiOrigin}/api/auth/admin/login`);
      await expect.poll(() => shown).toEqual([text.loading]);
      expect(api.callsTo('GET /api/auth/admin/login')[0]?.navigation).toBe(true);
    });
  }

  for (const [name, reply] of [
    ['a server error', fail(errors.server)],
    ['no answer', noAnswer],
  ] as const) {
    test(`says the customers could not load after ${name}, and "Try again" loads them`, async ({ page, api }) => {
      let calls = 0;
      api.on('GET /api/me', ok(adminMe)).on('GET /api/admin/customers', () => (++calls === 1 ? reply : ok(customersBody)));
      await page.goto('/admin/');
      const alert = page.locator('#alert');
      await expect(alert).toHaveText(text.loadFailed);
      // A failure stands on a 3px rule (section 6.2).
      await expect(alert).toHaveCSS('border-top-width', '3px');
      await expect(page.locator('#customers')).toBeHidden();
      const retry = page.getByRole('button', { name: 'Try again' });
      await retry.click();
      await expect(page.locator('#customers-table tbody tr')).toHaveCount(customersBody.customers.length);
      await expect(alert).toBeEmpty();
      await expect(retry).toBeHidden();
    });
  }

  test('keeps focus on "Try again" when the load fails again', async ({ page, api }) => {
    api.on('GET /api/me', ok(adminMe)).on('GET /api/admin/customers', fail(errors.server));
    await page.goto('/admin/');
    const retry = page.locator('#retry');
    await retry.click();
    await expect(page.locator('#alert')).toHaveText(text.loadFailed);
    await expect(retry).toBeFocused();
  });

  test('"Sign out" says it is signing out, ends the session through managed login, and lands on /signed-out/', async ({ page, api }) => {
    const gate = deferred();
    api.on('GET /api/me', ok(adminMe)).on('GET /api/admin/customers', ok(customersBody));
    api.on('POST /api/auth/logout', async () => {
      await gate.promise;
      return ok(logoutBody(api.managedLogoutUrl));
    });
    await page.goto('/admin/');
    const signOut = page.locator('#sign-out');
    await expect(signOut).toHaveText('Sign out');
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

  test('works from the keyboard: the skip link, Sign out, each customer\'s "Open" in table order, then the form; Enter on "Open" opens the customer', async ({ page, api, browserName }) => {
    const last = customers.fir;
    api.on('GET /api/me', ok(adminMe)).on('GET /api/admin/customers', ok(customersBody));
    api.on('GET /api/admin/customers/{customerId}', ok(customerPage(last)));
    await page.goto('/admin/');
    await expect(page.locator('#customers-table tbody tr')).toHaveCount(customersBody.customers.length);
    expect(customersBody.customers.at(-1)).toBe(last);
    const tab = tabKey(browserName);
    await page.keyboard.press(tab);
    await expect(page.getByRole('link', { name: 'Skip to main content' })).toBeFocused();
    await page.keyboard.press('Enter');
    const form = fields.map(({ id }) => `#${id}`);
    expect(await focusOrder(page, tab, '#add-submit')).toEqual([
      '#sign-out',
      ...customersBody.customers.map(({ companyName }) => `a: Open ${companyName}`),
      ...form,
      '#add-submit',
    ]);
    // Back through the form to the last customer's "Open", which Enter follows.
    expect(await focusOrder(page, `Shift+${tab}`, `a: Open ${last.companyName}`)).toEqual([...[...form].reverse(), `a: Open ${last.companyName}`]);
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(`/admin/customer/?id=${last.id}`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(last.companyName);
    expect(api.callsTo('GET /api/admin/customers/{customerId}')[0]?.params).toEqual({ customerId: last.id });
  });

  test.describe('Add customer', () => {
    test.beforeEach(({ api }) => {
      api.on('GET /api/me', ok(adminMe));
    });

    test('says it is adding, sends the fields, then says the invitation was sent, clears the form and reloads the list', async ({ page, api }) => {
      const gate = deferred();
      let lists = 0;
      api.on('GET /api/admin/customers', () =>
        ++lists === 1 ? ok(customersBody) : ok({ customers: [...customersBody.customers, created.customer] }),
      );
      api.on('POST /api/admin/customers', async () => {
        await gate.promise;
        return answer201(created);
      });
      await page.goto('/admin/');
      await expect(page.locator('#customers-table tbody tr')).toHaveCount(customersBody.customers.length);
      for (const { label, name } of fields) await page.getByLabel(label, { exact: true }).fill(newCustomer[name]);
      const submit = page.locator('#add-submit');
      await submit.click();
      await expect(submit).toHaveText(text.adding);
      await expect(submit).toBeDisabled();

      gate.release();
      const status = page.locator('#status');
      await expect(status).toHaveText(text.added);
      // A success stands on a 3px rule (section 6.2).
      await expect(status).toHaveCSS('border-top-width', '3px');
      await expect(submit).toHaveText(text.submit);
      await expect(submit).toBeEnabled();
      for (const { id } of fields) await expect(page.locator(`#${id}`)).toHaveValue('');
      await expect(page.locator('#customers-table tbody tr')).toHaveCount(customersBody.customers.length + 1);
      await expect(page.getByRole('link', { name: 'Open Dogwood Lines', exact: true })).toBeVisible();
      await expect(page.locator('#alert')).toBeEmpty();

      const [call] = api.callsTo('POST /api/admin/customers');
      expect(call?.json).toEqual(newCustomer);
      expect(call?.headers['content-type']).toBe('application/json');
      expect(call?.headers['x-portal-request']).toBe('1');
      expect(api.callsTo('GET /api/admin/customers')).toHaveLength(2);
    });

    test('shows each field error the API names, and brings the first field in error into view below the header', async ({ page, api }) => {
      let posts = 0;
      api.on('GET /api/admin/customers', ok(customersBody));
      api.on('POST /api/admin/customers', () =>
        ++posts === 1
          ? fail({
              code: 'invalid_request',
              message: 'Some fields are not valid.',
              fields: { contactName: messages.contactName, email: messages.email, phone: messages.phone },
            })
          : answer201(created),
      );
      await page.goto('/admin/');
      await expect(page.locator('#customers-table tbody tr')).toHaveCount(customersBody.customers.length);
      await page.locator('#company-name').fill('Dogwood Lines');
      await page.locator('#email').fill('devon');
      await page.locator('#phone').fill('12');
      await scrollUnderHeader(page.locator('#contact-name'));
      await page.locator('#add-submit').evaluate((button) => button.focus({ preventScroll: true }));
      await page.keyboard.press('Enter');

      await expectFocusedInView(page.locator('#contact-name'));
      for (const { id, name } of fields) {
        const input = page.locator(`#${id}`);
        const error = page.locator(`#${id}-error`);
        if (name === 'companyName') {
          await expect(error).toBeHidden();
          await expect(input).not.toHaveAttribute('aria-invalid');
          continue;
        }
        await expect(error).toBeVisible();
        await expect(error).toHaveText(`Error: ${messages[name]}`);
        await expect(error.locator('.visually-hidden')).toHaveText('Error: ');
        await expect(input).toHaveAttribute('aria-invalid', 'true');
        await expect(input).toHaveAttribute('aria-describedby', new RegExp(`(^| )${id}-error( |$)`));
        // The field's group carries the 4px rule on its inline-start side (section 6.2).
        await expect(page.locator('.field').filter({ has: input })).toHaveCSS('border-inline-start-width', '4px');
      }
      await expect(page.locator('#alert')).toBeEmpty();

      // Sending again clears the errors that are fixed.
      await page.locator('#contact-name').fill('Devon Test');
      await page.locator('#email').fill('devon@example.com');
      await page.locator('#phone').fill('');
      await page.locator('#add-submit').click();
      await expect(page.locator('#status')).toHaveText(text.added);
      for (const { id } of fields) {
        await expect(page.locator(`#${id}-error`)).toBeHidden();
        await expect(page.locator(`#${id}`)).not.toHaveAttribute('aria-invalid');
      }
    });

    test('shows email_in_use as the Email field\'s error, sent with Enter from a field', async ({ page, api }) => {
      api.on('GET /api/admin/customers', ok(customersBody));
      api.on(
        'POST /api/admin/customers',
        fail({ code: 'conflict', reason: 'email_in_use', message: 'A login with this email already exists.' }),
      );
      await page.goto('/admin/');
      for (const { label, name } of fields) await page.getByLabel(label, { exact: true }).fill(newCustomer[name]);
      await page.locator('#phone').press('Enter');
      await expect(page.locator('#email-error')).toHaveText(`Error: ${text.emailInUse}`);
      await expect(page.locator('#email')).toHaveAttribute('aria-invalid', 'true');
      await expectFocusedInView(page.locator('#email'));
      await expect(page.locator('#company-name-error')).toBeHidden();
      await expect(page.locator('#status')).toBeEmpty();
      expect(api.callsTo('POST /api/admin/customers')).toHaveLength(1);
    });

    for (const [name, reply] of [
      ['a server error', fail(errors.server)],
      ['no answer', noAnswer],
    ] as const) {
      test(`says the customer could not be added after ${name}`, async ({ page, api }) => {
        api.on('GET /api/admin/customers', ok(customersBody)).on('POST /api/admin/customers', reply);
        await page.goto('/admin/');
        for (const { label, name: field } of fields) await page.getByLabel(label, { exact: true }).fill(newCustomer[field]);
        await page.locator('#add-submit').click();
        await expect(page.locator('#alert')).toHaveText(text.addFailed);
        await expect(page.locator('#add-submit')).toBeEnabled();
        // The fields keep what was typed, so the administrator can send again.
        await expect(page.locator('#company-name')).toHaveValue(newCustomer.companyName);
        for (const { id } of fields) await expect(page.locator(`#${id}-error`)).toBeHidden();
      });
    }

    test('goes to the staff sign-in when the session has ended', async ({ page, api, apiOrigin }) => {
      api.on('GET /api/admin/customers', ok(customersBody)).on('POST /api/admin/customers', fail(errors.signedOut));
      api.on('GET /api/auth/admin/login', stubPage('Staff sign in'));
      await page.goto('/admin/');
      for (const { label, name } of fields) await page.getByLabel(label, { exact: true }).fill(newCustomer[name]);
      await page.locator('#add-submit').click();
      await expect(page).toHaveURL(`${apiOrigin}/api/auth/admin/login`);
    });

    test('works from the keyboard alone, field by field in order', async ({ page, api, browserName }) => {
      api.on('GET /api/admin/customers', ok(customersBody)).on('POST /api/admin/customers', answer201(created));
      await page.goto('/admin/');
      await expect(page.locator('#customers-table tbody tr')).toHaveCount(customersBody.customers.length);
      const tab = tabKey(browserName);
      await page.locator('#company-name').focus();
      for (const [index, { id, name }] of fields.entries()) {
        await expect(page.locator(`#${id}`)).toBeFocused();
        await page.keyboard.type(newCustomer[name]);
        if (index < fields.length - 1) await page.keyboard.press(tab);
      }
      await page.keyboard.press(tab);
      await expect(page.locator('#add-submit')).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(page.locator('#status')).toHaveText(text.added);
      expect(api.callsTo('POST /api/admin/customers')[0]?.json).toEqual(newCustomer);
    });
  });
});
