// @vitest-environment happy-dom
/** @vitest-environment-options { "url": "https://portal.shop.example/" } */
/**
 * src/scripts/api.ts under happy-dom: the API client (every route's method,
 * URL, headers and body, and how it reads each kind of answer), and the page
 * parts the signed-in pages share, on a page in the app shell of section 6.2
 * (the session line and "Sign out" at the bottom of the sidebar). The fake
 * fetch answers with real Response objects. The pages' own tests drive the
 * same parts through each page.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AdminReceipt, ApiErrorBody, MeResponse } from '../../api/src/contract';
import {
  busy,
  byId,
  confirmation,
  createApi,
  focusElement,
  isUuid,
  labelled,
  notices,
  receiptRow,
  showFieldErrors,
  signedInPage,
  textLink,
  type Api,
  type ApiResult,
  type FetchLike,
} from '../../src/scripts/api';

const ORIGIN = 'https://api.shop.example';
const CUSTOMER_ID = '3f1c2b4a-8d6e-4f70-9a1b-2c3d4e5f6a7b';
const RECEIPT_ID = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';

/** An icon as Icon.astro writes it: hidden from assistive technology. */
const ICON = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M9 21H5a2 2 0 0 1-2-2V5"></path></svg>';

const SIGNED_IN = `
  <button id="menu-open" type="button">Menu</button>
  <nav id="app-nav" aria-label="Juniper Repair customer app">
    <button id="menu-close" type="button">Close menu</button>
    <a href="/" aria-current="page">Juniper Repair</a>
    <ul><li><a href="/" aria-current="page">${ICON}<span class="app-nav-text">Receipts</span></a></li></ul>
    <div id="session" hidden><p id="session-name"></p></div>
    <button id="sign-out" type="button" hidden>${ICON}<span class="app-nav-text">Sign out</span></button>
  </nav>
  <main id="main" data-api-origin="${ORIGIN}">
    <p id="no-js">This page needs JavaScript. Turn it on, then reload the page.</p>
    <div id="status" role="status"></div>
    <div id="alert" role="alert"></div>
    <button id="other" type="button">Other</button>
  </main>`;

function setPage(html: string): void {
  document.body.innerHTML = html;
}

afterEach(() => {
  document.body.replaceChildren();
});

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });

interface Call {
  url: string;
  init: RequestInit;
}

/** A fetch that records each call and answers through `answer`. */
function recorder(answer: (url: URL, init: RequestInit) => Response | Promise<Response>): { calls: Call[]; fetchImpl: FetchLike } {
  const calls: Call[] = [];
  const fetchImpl: FetchLike = async (input, init) => {
    calls.push({ url: input, init });
    return answer(new URL(input), init);
  };
  return { calls, fetchImpl };
}

const headersOf = (init: RequestInit): Record<string, string> => init.headers as Record<string, string>;

/** A promise and the function that settles it, to hold an answer while the test looks at the page. */
function gate(): { wait: Promise<void>; open: () => void } {
  let open = (): void => {};
  const wait = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { wait, open };
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe('isUuid', () => {
  it('takes a lowercase UUID v4 only', () => {
    expect(isUuid(CUSTOMER_ID)).toBe(true);
    expect(isUuid(CUSTOMER_ID.toUpperCase())).toBe(false);
    expect(isUuid('3f1c2b4a-8d6e-1f70-9a1b-2c3d4e5f6a7b')).toBe(false);
    expect(isUuid('3f1c2b4a-8d6e-4f70-ca1b-2c3d4e5f6a7b')).toBe(false);
    expect(isUuid(`${CUSTOMER_ID}0`)).toBe(false);
    expect(isUuid(` ${CUSTOMER_ID}`)).toBe(false);
    expect(isUuid('')).toBe(false);
  });
});

describe('createApi', () => {
  it('reads the origin from the page and refuses a page without one', () => {
    setPage(SIGNED_IN);
    expect(createApi(document, vi.fn()).origin).toBe(ORIGIN);
    for (const html of ['<main id="main"></main>', '<main id="main" data-api-origin=""></main>', '<main id="main" data-api-origin="http://api.shop.example"></main>', `<div data-api-origin="${ORIGIN}"></div>`]) {
      setPage(html);
      expect(() => createApi(document, vi.fn())).toThrow('The page names no API origin in <main data-api-origin>.');
    }
  });

  const file = new File(['%PDF-1.7 test receipt %%EOF'], 'receipt.pdf', { type: 'application/pdf' });
  const routes: [string, (api: Api) => Promise<unknown>, string, string, string | undefined, string | Blob | undefined][] = [
    ['me', (api) => api.me(), 'GET', '/api/me', undefined, undefined],
    ['logout', (api) => api.logout(), 'POST', '/api/auth/logout', 'application/json', '{}'],
    ['receipts', (api) => api.receipts(), 'GET', '/api/receipts', undefined, undefined],
    ['customers', (api) => api.customers(), 'GET', '/api/admin/customers', undefined, undefined],
    [
      'createCustomer',
      (api) => api.createCustomer({ companyName: 'Juniper Freight', contactName: 'Rowan Tester', email: 'rowan@juniper.example', phone: '' }),
      'POST',
      '/api/admin/customers',
      'application/json',
      '{"companyName":"Juniper Freight","contactName":"Rowan Tester","email":"rowan@juniper.example","phone":""}',
    ],
    ['customer', (api) => api.customer(CUSTOMER_ID), 'GET', `/api/admin/customers/${CUSTOMER_ID}`, undefined, undefined],
    ['resendInvitation', (api) => api.resendInvitation(CUSTOMER_ID), 'POST', `/api/admin/customers/${CUSTOMER_ID}/invitation`, 'application/json', '{}'],
    ['disableLogin', (api) => api.disableLogin(CUSTOMER_ID), 'POST', `/api/admin/customers/${CUSTOMER_ID}/disable`, 'application/json', '{}'],
    ['enableLogin', (api) => api.enableLogin(CUSTOMER_ID), 'POST', `/api/admin/customers/${CUSTOMER_ID}/enable`, 'application/json', '{}'],
    [
      'uploadReceipt',
      (api) => api.uploadReceipt(CUSTOMER_ID, { date: '2026-03-03', title: 'Brake pads & rotors' }, file),
      'POST',
      `/api/admin/customers/${CUSTOMER_ID}/receipts?date=2026-03-03&title=Brake+pads+%26+rotors`,
      'application/pdf',
      file,
    ],
    ['deleteReceipt', (api) => api.deleteReceipt(CUSTOMER_ID, RECEIPT_ID), 'DELETE', `/api/admin/customers/${CUSTOMER_ID}/receipts/${RECEIPT_ID}`, undefined, undefined],
  ];

  for (const [name, run, method, path, type, body] of routes) {
    it(`${name}: ${method} ${path.split('?')[0]} with the credentials and the CSRF header`, async () => {
      setPage(SIGNED_IN);
      const { calls, fetchImpl } = recorder(() => new Response(null, { status: 204 }));
      await run(createApi(document, fetchImpl));
      expect(calls).toHaveLength(1);
      const [{ url, init }] = calls as [Call];
      expect(url).toBe(ORIGIN + path);
      expect(init.method).toBe(method);
      expect(init.credentials).toBe('include');
      const expected: Record<string, string> = { 'X-Portal-Request': '1' };
      if (type) expected['Content-Type'] = type;
      expect(headersOf(init)).toEqual(expected);
      if (body instanceof Blob) expect(init.body).toBe(body);
      else expect(init.body).toBe(body);
    });
  }

  it('encodes the IDs it puts in a path', async () => {
    setPage(SIGNED_IN);
    const { calls, fetchImpl } = recorder(() => new Response(null, { status: 204 }));
    const api = createApi(document, fetchImpl);
    await api.customer('a/b?c#d');
    await api.deleteReceipt('a/b', '../x');
    expect(calls.map(({ url }) => url)).toEqual([`${ORIGIN}/api/admin/customers/a%2Fb%3Fc%23d`, `${ORIGIN}/api/admin/customers/a%2Fb/receipts/..%2Fx`]);
  });

  it('builds the navigation URLs on the API origin', () => {
    setPage(SIGNED_IN);
    const api = createApi(document, vi.fn());
    expect(api.loginUrl('customer')).toBe(`${ORIGIN}/api/auth/customer/login`);
    expect(api.loginUrl('admin')).toBe(`${ORIGIN}/api/auth/admin/login`);
    expect(api.receiptFileUrl(RECEIPT_ID, 'inline')).toBe(`${ORIGIN}/api/receipts/${RECEIPT_ID}/file?disposition=inline`);
    expect(api.receiptFileUrl('a/b', 'attachment')).toBe(`${ORIGIN}/api/receipts/a%2Fb/file?disposition=attachment`);
    expect(api.adminReceiptFileUrl(CUSTOMER_ID, RECEIPT_ID, 'inline')).toBe(
      `${ORIGIN}/api/admin/customers/${CUSTOMER_ID}/receipts/${RECEIPT_ID}/file?disposition=inline`,
    );
  });

  describe('reading the answer', () => {
    const answered = async <T>(response: Response | (() => never), run: (api: Api) => Promise<ApiResult<T>>): Promise<ApiResult<T>> => {
      setPage(SIGNED_IN);
      const { fetchImpl } = recorder(() => (typeof response === 'function' ? response() : response));
      return run(createApi(document, fetchImpl));
    };

    it('gives the body of a 2xx answer', async () => {
      const me: MeResponse = { role: 'customer', customer: { companyName: 'Juniper Freight' } };
      expect(await answered(json(200, me), (api) => api.me())).toEqual({ ok: true, status: 200, data: me });
      const created = { customer: { id: CUSTOMER_ID, companyName: 'Juniper Freight', contactName: 'Rowan Tester', email: 'rowan@juniper.example', phone: null, status: 'active', login: 'invited' } };
      expect(
        await answered(json(201, created), (api) => api.createCustomer({ companyName: 'a', contactName: 'b', email: 'c' })),
      ).toEqual({ ok: true, status: 201, data: created });
    });

    it('gives null for a route that answers 204', async () => {
      expect(await answered(new Response(null, { status: 204 }), (api) => api.disableLogin(CUSTOMER_ID))).toEqual({ ok: true, status: 204, data: null });
    });

    it('gives the error of an error body', async () => {
      const conflict: ApiErrorBody = { error: { code: 'conflict', reason: 'email_in_use', message: 'A login with this email already exists.' } };
      expect(await answered(json(409, conflict), (api) => api.customers())).toEqual({ ok: false, status: 409, error: conflict.error });
      const invalid: ApiErrorBody = { error: { code: 'invalid_request', message: 'Check the fields.', fields: { email: 'Enter a valid email address, like name@example.com.' } } };
      expect(await answered(json(400, invalid), (api) => api.customers())).toEqual({ ok: false, status: 400, error: invalid.error });
      expect(await answered(json(401, { error: { code: 'signed_out', message: 'Sign in.' } }), (api) => api.me())).toEqual({
        ok: false,
        status: 401,
        error: { code: 'signed_out', message: 'Sign in.' },
      });
    });

    it('gives no error for a failure without an error body', async () => {
      const cases = [
        json(429, { message: 'Too Many Requests' }),
        json(500, null),
        json(500, 'server_error'),
        json(500, { error: 'server_error' }),
        json(500, { error: null }),
        json(500, { error: { code: 500 } }),
        new Response('<p>Something went wrong on our side.</p>', { status: 502, headers: { 'Content-Type': 'text/html' } }),
        new Response(null, { status: 503 }),
      ];
      for (const response of cases) {
        const result = await answered(response, (api) => api.customers());
        expect(result).toEqual({ ok: false, status: response.status, error: null });
      }
    });

    it('gives status 0 when no answer comes, or a 2xx answer carries no JSON', async () => {
      const offline = (): never => {
        throw new TypeError('Failed to fetch');
      };
      expect(await answered(offline, (api) => api.me())).toEqual({ ok: false, status: 0, error: null });
      expect(await answered(new Response('<html></html>', { status: 200 }), (api) => api.receipts())).toEqual({ ok: false, status: 0, error: null });
      expect(await answered(new Response(null, { status: 200 }), (api) => api.receipts())).toEqual({ ok: false, status: 0, error: null });
    });
  });
});

describe('byId', () => {
  it('gives the element, or throws naming the missing ID', () => {
    setPage(SIGNED_IN);
    expect(byId(document, 'status').getAttribute('role')).toBe('status');
    expect(() => byId(document, 'receipts')).toThrow('The page has no #receipts.');
  });
});

describe('notices', () => {
  it('shows loading and success text in #status, and failures in #alert', () => {
    setPage(SIGNED_IN);
    const notice = notices(document);
    const status = byId(document, 'status');
    const alert = byId(document, 'alert');

    notice.loading('Loading customers…');
    expect([status.textContent, status.dataset['notice'], alert.textContent]).toEqual(['Loading customers…', 'loading', '']);

    // A failure ends the loading text.
    notice.failure('We could not load the customers. Try again.');
    expect([status.textContent, status.dataset['notice'], alert.textContent]).toEqual(['', undefined, 'We could not load the customers. Try again.']);

    // Loading and success clear the failure.
    notice.loading('Loading customers…');
    expect(alert.textContent).toBe('');
    notice.failure('We could not load the customers. Try again.');
    notice.success('Invitation sent to rowan@juniper.example.');
    expect([status.textContent, status.dataset['notice'], alert.textContent]).toEqual(['Invitation sent to rowan@juniper.example.', 'success', '']);

    // A success stays through a later failure and through settle.
    notice.failure('We could not load the customers. Try again.');
    notice.settle();
    expect([status.textContent, status.dataset['notice'], alert.textContent]).toEqual([
      'Invitation sent to rowan@juniper.example.',
      'success',
      'We could not load the customers. Try again.',
    ]);

    notice.loading('Loading customers…');
    notice.settle();
    expect([status.textContent, status.hasAttribute('data-notice')]).toEqual(['', false]);
  });
});

describe('busy', () => {
  it('shows the working text, disables the button and gives both back, focus too when it was lost', () => {
    setPage('<button id="go" type="button">Delete<span class="visually-hidden"> receipt: Oil filter</span></button><button id="other" type="button">Other</button>');
    const button = byId<HTMLButtonElement>(document, 'go');
    button.focus();
    const done = busy(button, 'Adding…');
    expect([button.textContent, button.disabled]).toEqual(['Adding…', true]);
    // A browser moves focus off a button that is disabled; happy-dom keeps it there, and blur() on a disabled button does nothing.
    button.disabled = false;
    button.blur();
    button.disabled = true;
    expect(document.activeElement).toBe(document.body);
    done();
    expect([button.textContent, button.disabled, button.querySelector('span.visually-hidden')?.textContent]).toEqual([
      'Delete receipt: Oil filter',
      false,
      ' receipt: Oil filter',
    ]);
    expect(document.activeElement).toBe(button);
  });

  it('leaves focus where the user moved it while the button worked', () => {
    setPage('<button id="go" type="button">Upload receipt</button><button id="other" type="button">Other</button>');
    const button = byId<HTMLButtonElement>(document, 'go');
    const other = byId<HTMLButtonElement>(document, 'other');
    button.focus();
    const done = busy(button, 'Uploading…');
    other.focus();
    done();
    expect([button.textContent, button.disabled]).toEqual(['Upload receipt', false]);
    expect(document.activeElement).toBe(other);
  });

  it('gives focus back when the document reports no focused element at all', () => {
    setPage('<button id="go" type="button">Turn off login</button>');
    const button = byId<HTMLButtonElement>(document, 'go');
    button.focus();
    const done = busy(button);
    const focus = vi.spyOn(button, 'focus');
    const active = vi.spyOn(document, 'activeElement', 'get').mockReturnValue(null);
    done();
    active.mockRestore();
    expect(focus).toHaveBeenCalledOnce();
  });

  it('keeps the label without a working text, and leaves focus alone when the button had none', () => {
    setPage('<button id="go" type="button">Turn off login</button><button id="other" type="button">Other</button>');
    const button = byId<HTMLButtonElement>(document, 'go');
    const other = byId<HTMLButtonElement>(document, 'other');
    other.focus();
    const done = busy(button);
    expect([button.textContent, button.disabled]).toEqual(['Turn off login', true]);
    done();
    expect([button.textContent, button.disabled]).toEqual(['Turn off login', false]);
    expect(document.activeElement).toBe(other);
  });

  it('does not take focus when nothing had it, as after a click in Safari', () => {
    setPage('<button id="go" type="button">Upload receipt</button>');
    const button = byId<HTMLButtonElement>(document, 'go');
    expect(document.activeElement).toBe(document.body);
    const done = busy(button, 'Uploading…');
    done();
    expect([button.textContent, button.disabled]).toEqual(['Upload receipt', false]);
    expect(document.activeElement).toBe(document.body);
  });

  it('puts the working text where the words stand, keeping the icon and the element that holds the words', () => {
    // A sidebar entry as a template writes it, with the white space between its parts and a comment.
    setPage(`<button id="sign-out" type="button">\n  ${ICON}\n  <!-- the words -->\n  <span class="app-nav-text">Sign out</span>\n</button>`);
    const button = byId<HTMLButtonElement>(document, 'sign-out');
    const icon = button.querySelector('svg');
    const words = button.querySelector('span.app-nav-text');
    const done = busy(button, 'Signing out…');
    expect(button.textContent?.trim()).toBe('Signing out…');
    expect(words?.textContent).toBe('Signing out…');
    expect(button.querySelector('svg')).toBe(icon);
    expect(button.querySelector('span.app-nav-text')).toBe(words);
    expect(button.disabled).toBe(true);
    done();
    expect(button.textContent?.trim()).toBe('Sign out');
    expect([button.querySelector('svg'), words?.textContent, button.disabled]).toEqual([icon, 'Sign out', false]);
    expect(button.childNodes).toHaveLength(7);
  });

  it('never writes the working text into a part hidden from assistive technology', () => {
    setPage('<button id="go" type="button"><span aria-hidden="true">+</span><span>Add customer <em>and</em> send invitation</span></button>');
    const button = byId<HTMLButtonElement>(document, 'go');
    const done = busy(button, 'Adding…');
    expect(button.querySelector('[aria-hidden="true"]')?.textContent).toBe('+');
    expect(button.textContent).toBe('+Adding…');
    done();
    expect(button.textContent).toBe('+Add customer and send invitation');
    expect(button.querySelector('em')?.textContent).toBe('and');
  });

  it('writes the working text into words that aria-hidden="false" leaves exposed', () => {
    // aria-hidden="false" exposes an element as if the attribute were not there (https://www.w3.org/TR/wai-aria-1.2/#aria-hidden).
    setPage('<button id="go" type="button"><span aria-hidden="false">Turn on login</span></button>');
    const button = byId<HTMLButtonElement>(document, 'go');
    const words = button.querySelector('span');
    const done = busy(button, 'Turning on…');
    expect([words?.textContent, button.textContent]).toEqual(['Turning on…', 'Turning on…']);
    done();
    expect([words?.textContent, button.textContent]).toEqual(['Turn on login', 'Turn on login']);
  });

  it('says the working text in an aria-label too, and gives the label back', () => {
    setPage(`<button id="sign-out" type="button" aria-label="Sign out">${ICON}<span class="app-nav-text">Sign out</span></button>`);
    const button = byId<HTMLButtonElement>(document, 'sign-out');
    const done = busy(button, 'Signing out…');
    expect([button.getAttribute('aria-label'), button.textContent]).toEqual(['Signing out…', 'Signing out…']);
    done();
    expect([button.getAttribute('aria-label'), button.textContent]).toEqual(['Sign out', 'Sign out']);
  });

  it('leaves an aria-label alone without a working text, and adds none', () => {
    setPage(`<button id="go" type="button" aria-label="Delete receipt: Tires">${ICON}</button><button id="plain" type="button">Turn on</button>`);
    const button = byId<HTMLButtonElement>(document, 'go');
    const done = busy(button);
    expect(button.getAttribute('aria-label')).toBe('Delete receipt: Tires');
    done();
    expect(button.getAttribute('aria-label')).toBe('Delete receipt: Tires');
    const plain = byId<HTMLButtonElement>(document, 'plain');
    busy(plain, 'Turning on…')();
    expect(plain.hasAttribute('aria-label')).toBe(false);
  });
});

describe('showFieldErrors', () => {
  const FORM = `
    <form>
      <label for="email">Email</label><p id="email-hint">For the invitation</p><p class="field-error" id="email-error" hidden></p>
      <input id="email" aria-describedby="email-hint">
      <label for="phone">Phone (optional)</label><p class="field-error" id="phone-error" hidden></p>
      <input id="phone">
    </form>`;
  const fields = ['email', 'phone'];

  it('shows each message in the field error style and focuses the first field in error, in form order', () => {
    setPage(FORM);
    const email = byId<HTMLInputElement>(document, 'email');
    const phone = byId<HTMLInputElement>(document, 'phone');
    const intoView = vi.spyOn(email, 'scrollIntoView');
    const phoneIntoView = vi.spyOn(phone, 'scrollIntoView');
    const focus = vi.spyOn(email, 'focus');
    const shown = showFieldErrors(document, fields, { phone: 'Enter a phone number, or leave it empty.', email: 'Enter a valid email address, like name@example.com.' });
    expect(shown).toBe(true);
    // The first field in error takes focus without a scroll of its own and is then brought into view once.
    expect(focus.mock.calls).toEqual([[{ preventScroll: true }]]);
    expect(intoView.mock.calls).toEqual([[{ block: 'nearest', behavior: 'instant' }]]);
    expect(phoneIntoView).not.toHaveBeenCalled();
    const error = byId(document, 'email-error');
    expect(error.hidden).toBe(false);
    expect(error.textContent).toBe('Error: Enter a valid email address, like name@example.com.');
    expect(error.firstElementChild?.outerHTML).toBe('<span class="visually-hidden">Error: </span>');
    expect(error.childNodes).toHaveLength(2);
    expect(email.getAttribute('aria-invalid')).toBe('true');
    expect(email.getAttribute('aria-describedby')).toBe('email-hint email-error');
    expect(phone.getAttribute('aria-describedby')).toBe('phone-error');
    expect(document.activeElement).toBe(email);

    // Shown again, the ID is listed once.
    showFieldErrors(document, fields, { email: 'A login with this email already exists.' });
    expect(email.getAttribute('aria-describedby')).toBe('email-hint email-error');
    expect(byId(document, 'email-error').textContent).toBe('Error: A login with this email already exists.');
    expect(phone.hasAttribute('aria-invalid')).toBe(false);
    expect(phone.hasAttribute('aria-describedby')).toBe(false);
    expect(byId(document, 'phone-error').hidden).toBe(true);
  });

  it('clears every field and leaves focus alone when there is no message', () => {
    setPage(FORM);
    showFieldErrors(document, fields, { email: 'Enter a valid email address, like name@example.com.', phone: 'Enter a phone number, or leave it empty.' });
    const phone = byId<HTMLInputElement>(document, 'phone');
    phone.focus();
    expect(showFieldErrors(document, fields, {})).toBe(false);
    for (const field of fields) {
      const error = byId(document, `${field}-error`);
      expect([error.hidden, error.childNodes.length]).toEqual([true, 0]);
      expect(byId(document, field).hasAttribute('aria-invalid')).toBe(false);
    }
    expect(byId(document, 'email').getAttribute('aria-describedby')).toBe('email-hint');
    expect(document.activeElement).toBe(phone);
  });

  it('throws for a field the page does not have', () => {
    setPage(FORM);
    expect(() => showFieldErrors(document, ['title'], {})).toThrow('The page has no #title.');
  });
});

describe('labelled, textLink and receiptRow', () => {
  it('puts the rest of the accessible name in a visually hidden span after the word', () => {
    setPage('<main></main>');
    const link = textLink(document, '/customer/?id=x', 'Open', ' Juniper Freight');
    expect(link.className).toBe('text-link');
    expect(link.getAttribute('href')).toBe('/customer/?id=x');
    expect(link.childNodes[0]?.textContent).toBe('Open');
    expect(link.querySelector('span.visually-hidden')?.textContent).toBe(' Juniper Freight');
    expect(link.textContent).toBe('Open Juniper Freight');
    const button = labelled(document.createElement('button'), 'Delete', ' receipt: <b>Tires</b>');
    expect(button.textContent).toBe('Delete receipt: <b>Tires</b>');
    expect(button.querySelector('b')).toBeNull();
  });

  it('builds the row with the title, the date and the size, as text', () => {
    setPage('<main></main>');
    const receipt: AdminReceipt = { id: RECEIPT_ID, title: 'Alignment <img src=x onerror=alert(1)>', date: '2026-03-03', sizeBytes: 1_234_567, uploadedAt: '2026-03-04T15:00:00.000Z' };
    const row = receiptRow(document, receipt);
    expect(row.tagName).toBe('LI');
    expect(row.className).toBe('receipt');
    expect(row.querySelector('h3')?.textContent).toBe('Alignment <img src=x onerror=alert(1)>');
    expect(row.querySelector('img')).toBeNull();
    const time = row.querySelector('time');
    expect([time?.getAttribute('datetime'), time?.textContent]).toEqual(['2026-03-03', 'Mar 3, 2026']);
    expect(row.querySelector('p')?.textContent).toBe('Mar 3, 2026 · 1.2 MB');
  });
});

describe('confirmation', () => {
  const DIALOG = `<dialog id="confirm-off"><p>Turn off login?</p><button type="button" class="button button-outline-dark">Turn off</button><button type="button" class="button button-outline-dark">Cancel</button></dialog>`;

  it('opens modal with focus on Cancel; Cancel and the action each close it', () => {
    setPage(DIALOG);
    const dialog = byId<HTMLDialogElement>(document, 'confirm-off');
    const modal = vi.spyOn(dialog, 'showModal');
    const { action, open } = confirmation(dialog);
    expect(action.textContent).toBe('Turn off');
    const cancel = dialog.querySelectorAll('button')[1]!;

    open();
    expect(modal).toHaveBeenCalledOnce();
    expect(dialog.open).toBe(true);
    expect(document.activeElement).toBe(cancel);
    cancel.click();
    expect(dialog.open).toBe(false);

    open();
    action.click();
    expect(dialog.open).toBe(false);
  });

  it('throws for a dialog without its two buttons', () => {
    setPage('<dialog id="confirm-delete"><p id="confirm-delete-text"></p><button type="button">Delete</button></dialog>');
    expect(() => confirmation(byId<HTMLDialogElement>(document, 'confirm-delete'))).toThrow('#confirm-delete needs its action button and Cancel.');
    setPage('<dialog id="confirm-delete"></dialog>');
    expect(() => confirmation(byId<HTMLDialogElement>(document, 'confirm-delete'))).toThrow('#confirm-delete needs its action button and Cancel.');
  });
});

describe('focusElement', () => {
  it('focuses an element that is not a control until focus leaves it', () => {
    setPage('<ul id="receipts-list"></ul><button id="other" type="button">Other</button>');
    const list = byId(document, 'receipts-list');
    focusElement(list);
    expect(list.getAttribute('tabindex')).toBe('-1');
    expect(document.activeElement).toBe(list);
    byId(document, 'other').focus();
    expect(list.hasAttribute('tabindex')).toBe(false);
  });
});

describe('signedInPage', () => {
  const customerMe: MeResponse = { role: 'customer', customer: { companyName: 'Juniper Freight' } };
  const adminMe: MeResponse = { role: 'admin', email: 'staff@shop.example' };
  const data: ApiResult<{ n: number }> = { ok: true, status: 200, data: { n: 1 } };

  function start(role: 'customer' | 'admin', answers: Record<string, () => Response | Promise<Response>>) {
    setPage(SIGNED_IN);
    const assign = vi.fn();
    const { calls, fetchImpl } = recorder((url, init) => {
      const key = `${init.method} ${url.pathname}`;
      const answer = answers[key];
      if (!answer) throw new Error(`No answer for ${key}`);
      return answer();
    });
    const page = signedInPage(document, { location: { search: '', assign } }, fetchImpl, role);
    return { page, assign, calls };
  }

  it('shows the session line and "Sign out" once /api/me answers, and asks /api/me only until then', async () => {
    const { page, calls } = start('customer', { 'GET /api/me': () => json(200, customerMe) });
    expect([byId(document, 'session').hidden, byId(document, 'sign-out').hidden]).toEqual([true, true]);
    const fetchData = vi.fn(async () => data);
    expect(await page.load(fetchData)).toBe(data);
    expect([byId(document, 'session').hidden, byId(document, 'sign-out').hidden]).toEqual([false, false]);
    expect(byId(document, 'session-name').textContent).toBe('Signed in as Juniper Freight');
    // Both stay in the sidebar, Sign out its last entry.
    expect(byId(document, 'app-nav').lastElementChild).toBe(byId(document, 'sign-out'));
    expect(byId(document, 'session').nextElementSibling).toBe(byId(document, 'sign-out'));
    expect(await page.load(fetchData)).toBe(data);
    expect(fetchData).toHaveBeenCalledTimes(2);
    expect(calls.map(({ url }) => url)).toEqual([`${ORIGIN}/api/me`]);
  });

  it("names an administrator's session by its email", async () => {
    const { page } = start('admin', { 'GET /api/me': () => json(200, adminMe) });
    await page.load(async () => data);
    expect(byId(document, 'session-name').textContent).toBe('Signed in as staff@shop.example');
  });

  it('sends a customer without a session to the customer sign-in, saying so', async () => {
    const { page, assign } = start('customer', { 'GET /api/me': () => json(401, { error: { code: 'signed_out', message: 'Sign in.' } }) });
    expect(await page.load(async () => data)).toBeNull();
    expect(assign).toHaveBeenCalledExactlyOnceWith(`${ORIGIN}/api/auth/customer/login`);
    expect(byId(document, 'status').textContent).toBe('Taking you to sign in…');
    expect([byId(document, 'session').hidden, byId(document, 'sign-out').hidden]).toEqual([true, true]);
  });

  it('sends the page to sign-in when the data call answers 401', async () => {
    const { page, assign } = start('admin', { 'GET /api/me': () => json(200, adminMe) });
    expect(await page.load(async () => ({ ok: false, status: 401, error: null }))).toBeNull();
    expect(assign).toHaveBeenCalledExactlyOnceWith(`${ORIGIN}/api/auth/admin/login`);
    // The administrator's pages leave without a notice.
    expect(byId(document, 'status').textContent).toBe('');
  });

  it('sends a session of the other role to the sign-in of the page', async () => {
    const onAdmin = start('admin', { 'GET /api/me': () => json(200, customerMe) });
    expect(await onAdmin.page.load(async () => ({ ok: false, status: 404, error: null }))).toBeNull();
    expect(onAdmin.assign).toHaveBeenCalledExactlyOnceWith(`${ORIGIN}/api/auth/admin/login`);
    const onPortal = start('customer', { 'GET /api/me': () => json(200, adminMe) });
    expect(await onPortal.page.load(async () => ({ ok: false, status: 404, error: null }))).toBeNull();
    expect(onPortal.assign).toHaveBeenCalledExactlyOnceWith(`${ORIGIN}/api/auth/customer/login`);
    expect([byId(document, 'session').hidden, byId(document, 'sign-out').hidden]).toEqual([true, true]);
  });

  it('gives a failure with no answer when /api/me fails, and asks it again next time', async () => {
    let fail = true;
    const { page, calls } = start('customer', {
      'GET /api/me': () => (fail ? json(500, { error: { code: 'server_error', message: 'Try again.' } }) : json(200, customerMe)),
    });
    expect(await page.load(async () => data)).toEqual({ ok: false, status: 0, error: null });
    expect([byId(document, 'session').hidden, byId(document, 'sign-out').hidden]).toEqual([true, true]);
    fail = false;
    expect(await page.load(async () => data)).toBe(data);
    expect(calls).toHaveLength(2);
  });

  describe('Sign out', () => {
    it('shows "Signing out…" while it works, keeping its icon, then goes where the API says', async () => {
      const held = gate();
      // The customer pool's sign-in host, back to the customer app's own signed-out page (section 4.4).
      const location = 'https://auth.portal.shop.example/logout?client_id=abc&logout_uri=https%3A%2F%2Fportal.shop.example%2Fsigned-out%2F';
      const { assign, calls } = start('customer', {
        'POST /api/auth/logout': async () => {
          await held.wait;
          return json(200, { location });
        },
      });
      const button = byId<HTMLButtonElement>(document, 'sign-out');
      button.click();
      await flush();
      expect([button.textContent, button.disabled]).toEqual(['Signing out…', true]);
      expect(button.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
      expect(button.querySelector('span.app-nav-text')?.textContent).toBe('Signing out…');
      held.open();
      await flush();
      expect(assign).toHaveBeenCalledExactlyOnceWith(location);
      expect(calls).toHaveLength(1);
      expect(calls[0]?.init.method).toBe('POST');
    });

    it("goes to the app's own signed-out page when there was no session", async () => {
      const { assign } = start('admin', { 'POST /api/auth/logout': () => json(200, { location: 'https://admin.shop.example/signed-out/' }) });
      byId(document, 'sign-out').click();
      await flush();
      expect(assign).toHaveBeenCalledExactlyOnceWith('https://admin.shop.example/signed-out/');
    });

    const failures: [string, () => Response][] = [
      ['an error', () => json(500, { error: { code: 'server_error', message: 'Try again.' } })],
      ['no answer', () => {
        throw new TypeError('Failed to fetch');
      }],
      ['a location that is not https', () => json(200, { location: 'javascript:alert(1)' })],
      ['no location', () => json(200, {})],
    ];
    for (const [name, answer] of failures) {
      it(`says it could not sign out after ${name}, and gives the button back`, async () => {
        const { assign } = start('customer', { 'POST /api/auth/logout': answer });
        const button = byId<HTMLButtonElement>(document, 'sign-out');
        button.click();
        await flush();
        expect(assign).not.toHaveBeenCalled();
        expect(byId(document, 'alert').textContent).toBe('We could not sign you out. Try again.');
        expect([button.textContent, button.disabled]).toEqual(['Sign out', false]);
        expect(button.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
      });
    }

    it('closes the phone drawer before it says so, as everything outside the modal drawer is inert', async () => {
      const { assign } = start('customer', { 'POST /api/auth/logout': () => json(500, { error: { code: 'server_error', message: 'Try again.' } }) });
      // Below 640 CSS pixels, the shell moves the sidebar into the drawer, a modal dialog opened by "Menu" (section 6.2).
      const drawer = document.createElement('dialog');
      document.body.prepend(drawer);
      drawer.append(byId(document, 'app-nav'));
      byId<HTMLButtonElement>(document, 'menu-open').focus();
      drawer.showModal();
      const alert = byId(document, 'alert');
      const close = drawer.close.bind(drawer);
      const alertWhenClosed: (string | null)[] = [];
      vi.spyOn(drawer, 'close').mockImplementation((returnValue?: string) => {
        alertWhenClosed.push(alert.textContent);
        close(returnValue);
      });
      const button = byId<HTMLButtonElement>(document, 'sign-out');
      button.click();
      await flush();
      expect(assign).not.toHaveBeenCalled();
      expect(drawer.open).toBe(false);
      // The drawer closed while #alert was still empty, then #alert said it.
      expect(alertWhenClosed).toEqual(['']);
      expect(alert.textContent).toBe('We could not sign you out. Try again.');
      expect([button.textContent, button.disabled]).toEqual(['Sign out', false]);
    });
  });

  it('throws for a page without its session line or its "Sign out"', () => {
    setPage(`<main id="main" data-api-origin="${ORIGIN}"><div id="status"></div><div id="alert"></div></main>`);
    expect(() => signedInPage(document, { location: { search: '', assign: vi.fn() } }, vi.fn(), 'customer')).toThrow('The page has no #session.');
    setPage(SIGNED_IN.replace('id="sign-out"', 'id="log-out"'));
    expect(() => signedInPage(document, { location: { search: '', assign: vi.fn() } }, vi.fn(), 'customer')).toThrow('The page has no #sign-out.');
  });
});
