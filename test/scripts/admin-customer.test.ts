// @vitest-environment happy-dom
/** @vitest-environment-options { "url": "https://admin.shop.example/customer/" } */
/**
 * src/scripts/admin-customer.ts under happy-dom, on the admin app's customer
 * page in the app shell, with the element hooks of section 6.2, a fake fetch
 * and a fake location: every state
 * and text of section 6.6, the login actions and their dialog, the upload
 * form's own checks and the API's answers, Delete, where focus goes after
 * each, and that every request carries the credentials, the CSRF header and
 * the page's API origin.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AdminCustomer, AdminReceipt, MeResponse } from '../../api/src/contract';
import { initAdminCustomer } from '../../src/scripts/admin-customer';
import type { FetchLike } from '../../src/scripts/api';

const ORIGIN = 'https://api.shop.example';
const ID = '3f1c2b4a-8d6e-4f70-9a1b-2c3d4e5f6a7b';
const CUSTOMER_PATH = `/api/admin/customers/${ID}`;

const field = (id: string, label: string, type: string, hint = ''): string => `
  <div class="field">
    <label for="${id}">${label}</label>
    ${hint ? `<p id="${id}-hint">${hint}</p>` : ''}
    <p class="field-error" id="${id}-error" hidden></p>
    <input id="${id}" type="${type}"${hint ? ` aria-describedby="${id}-hint"` : ''}>
  </div>`;

/** An icon as Icon.astro writes it: hidden from assistive technology. */
const ICON = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M16 21v-2a4 4 0 0 0-4-4H6"></path></svg>';

/**
 * The admin app's sidebar (section 6.2): the shop's name, Customers as the
 * current section with no aria-current (section 6.6), then the session line
 * and Sign out.
 */
const PAGE = `
  <a class="skip-link" href="#main">Skip to main content</a>
  <button id="menu-open" type="button">Menu</button>
  <nav id="app-nav" aria-label="Juniper Repair admin app">
    <button id="menu-close" type="button">Close menu</button>
    <a href="/">Juniper Repair</a>
    <ul><li><a href="/" class="current-section">${ICON}<span class="app-nav-text">Customers</span></a></li></ul>
    <div id="session" hidden><p id="session-name"></p></div>
    <button id="sign-out" type="button" hidden>${ICON}<span class="app-nav-text">Sign out</span></button>
  </nav>
  <main id="main" data-api-origin="${ORIGIN}">
    <section class="band"><div class="wrap">
      <h1 class="section-title">Customer</h1>
      <p id="no-js">This page needs JavaScript. Turn it on, then reload the page.</p>
      <div id="status" role="status"></div>
      <div id="alert" role="alert"></div>
      <a id="back" class="text-link" href="/" hidden>Back to customers</a>
      <div id="customer" hidden>
        <dl>
          <dt>Company</dt><dd id="c-company"></dd>
          <dt>Contact</dt><dd id="c-contact"></dd>
          <dt>Email</dt><dd id="c-email"></dd>
          <dt>Phone</dt><dd id="c-phone"></dd>
        </dl>
        <p id="c-login"></p>
        <p>
          <button id="resend" type="button" class="button button-outline-dark">Send invitation again</button>
          <button id="turn-off" type="button" class="button button-outline-dark">Turn off login</button>
          <button id="turn-on" type="button" class="button button-outline-dark">Turn login back on</button>
        </p>
        <h2>Add a receipt</h2>
        <form id="upload" novalidate>
          ${field('file', 'PDF file', 'file', 'PDF, 4 MB or smaller')}
          ${field('date', 'Receipt date', 'date')}
          ${field('title', 'Title', 'text')}
          <button id="upload-submit" type="submit" class="button button-outline-dark">Upload receipt</button>
        </form>
        <h2>Receipts</h2>
        <p id="receipts-empty" hidden></p>
        <ul id="receipts-list"></ul>
      </div>
      <dialog id="confirm-off"><p></p><button type="button" class="button button-outline-dark">Turn off</button><button type="button" class="button button-outline-dark">Cancel</button></dialog>
      <dialog id="confirm-delete"><p id="confirm-delete-text"></p><button type="button" class="button button-outline-dark">Delete</button><button type="button" class="button button-outline-dark">Cancel</button></dialog>
    </div></section>
  </main>`;

type Answer = { status: number; body?: unknown; wait?: Promise<void> } | 'offline';

interface Call {
  key: string;
  url: string;
  init: RequestInit;
}

/** A fetch that answers each `METHOD /path` from its queue; the last answer repeats. */
function fakeApi() {
  const calls: Call[] = [];
  const unexpected: string[] = [];
  const queues = new Map<string, Answer[]>();
  const fetchImpl: FetchLike = async (input, init) => {
    const key = `${init.method} ${new URL(input).pathname}`;
    calls.push({ key, url: input, init });
    const queue = queues.get(key);
    if (!queue) {
      unexpected.push(key);
      throw new Error(`No answer for ${key}`);
    }
    const answer = queue.length > 1 ? queue.shift()! : queue[0]!;
    if (answer === 'offline') throw new TypeError('Failed to fetch');
    if (answer.wait) await answer.wait;
    return {
      ok: answer.status >= 200 && answer.status < 300,
      status: answer.status,
      json: async () => {
        if (answer.body === undefined) throw new SyntaxError('Unexpected end of JSON input');
        return answer.body;
      },
    } as Response;
  };
  return { calls, unexpected, fetchImpl, answer: (key: string, ...list: Answer[]) => void queues.set(key, list) };
}

let fake = fakeApi();

afterEach(() => {
  expect(fake.unexpected).toEqual([]);
  for (const { key, url, init } of fake.calls) {
    expect(url.startsWith(`${ORIGIN}/`), key).toBe(true);
    expect(init.credentials, key).toBe('include');
    expect((init.headers as Record<string, string>)['X-Portal-Request'], key).toBe('1');
  }
  fake = fakeApi();
  vi.useRealTimers();
  document.body.replaceChildren();
});

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

function gate(): { wait: Promise<void>; open: () => void } {
  let open = (): void => {};
  const wait = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { wait, open };
}

const me: MeResponse = { role: 'admin', email: 'staff@shop.example' };
const customer = (over: Partial<AdminCustomer> = {}): AdminCustomer => ({
  id: ID,
  companyName: 'Juniper Freight',
  contactName: 'Rowan Tester',
  email: 'rowan@juniper.example',
  phone: null,
  status: 'active',
  login: 'invited',
  ...over,
});
const receipts: AdminReceipt[] = [
  { id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d', title: 'Brake pads and rotors', date: '2026-03-03', sizeBytes: 1_234_567, uploadedAt: '2026-03-04T15:00:00.000Z' },
  { id: 'b2c3d4e5-f6a7-4b8c-9d0e-1f2a3b4c5d6e', title: 'Oil <b>filter</b> & "belts"', date: '2025-11-20', sizeBytes: 3_960_000, uploadedAt: '2025-11-21T15:00:00.000Z' },
];
const loaded = (over: Partial<AdminCustomer> = {}, list: AdminReceipt[] = receipts): Answer => ({ status: 200, body: { customer: customer(over), receipts: list } });
const error = (status: number, code: string, extra: object = {}): Answer => ({ status, body: { error: { code, message: 'A message from the API.', ...extra } } });
const noContent: Answer = { status: 204 };

async function start(search = `?id=${ID}`, ...answers: Answer[]): Promise<{ assign: ReturnType<typeof vi.fn> }> {
  fake.answer('GET /api/me', { status: 200, body: me });
  if (answers.length > 0) fake.answer(`GET ${CUSTOMER_PATH}`, ...answers);
  document.body.innerHTML = PAGE;
  const assign = vi.fn();
  await initAdminCustomer(document, { location: { search, assign } }, fake.fetchImpl);
  return { assign };
}

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
const text = (id: string): string | null => $(id).textContent;
const callsTo = (key: string): Call[] => fake.calls.filter((call) => call.key === key);
const heading = (): string | null | undefined => document.querySelector('#main h1')?.textContent;
const buttons = (dialog: string): [HTMLButtonElement, HTMLButtonElement] => [...$(dialog).querySelectorAll('button')] as [HTMLButtonElement, HTMLButtonElement];
const shown = (): string[] => ['resend', 'turn-off', 'turn-on'].filter((id) => !$(id).hidden);
const rowButton = (index: number): HTMLButtonElement => $('receipts-list').querySelectorAll('li')[index]!.querySelector('button')!;

describe('loading', () => {
  it('says it is loading, with the heading "Customer", and puts today in the date field', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 2, 3, 23, 30));
    fake.answer('GET /api/me', { status: 200, body: me });
    fake.answer(`GET ${CUSTOMER_PATH}`, { ...(loaded() as object), wait: new Promise<void>(() => {}) } as Answer);
    document.body.innerHTML = PAGE;
    void initAdminCustomer(document, { location: { search: `?id=${ID}`, assign: vi.fn() } }, fake.fetchImpl);
    await flush();
    expect(text('status')).toBe('Loading customer…');
    expect($('status').dataset['notice']).toBe('loading');
    expect(heading()).toBe('Customer');
    expect($('customer').hidden).toBe(true);
    expect($<HTMLInputElement>('date').value).toBe('2026-03-03');
  });
});

describe('not found, or a bad ID', () => {
  for (const search of ['?id=not-a-customer', '', `?id=${ID.toUpperCase()}`, `?id=${ID}x`]) {
    it(`says the customer was not found for "${search}", without asking the API for it`, async () => {
      await start(search);
      expect(text('alert')).toBe('This customer was not found.');
      expect($('back').hidden).toBe(false);
      expect($('customer').hidden).toBe(true);
      expect(text('status')).toBe('');
      expect(fake.calls.map(({ key }) => key)).toEqual(['GET /api/me']);
      expect(heading()).toBe('Customer');
    });
  }

  it('says so when the API answers 404', async () => {
    await start(undefined, error(404, 'not_found'));
    expect(text('alert')).toBe('This customer was not found.');
    expect($('back').hidden).toBe(false);
  });

  it("leads back to the customer list at the app's root, and leaves the sidebar as the page has it", async () => {
    await start('?id=x');
    const back = $<HTMLAnchorElement>('back');
    expect([back.getAttribute('href'), back.href, back.textContent]).toEqual(['/', 'https://admin.shop.example/', 'Back to customers']);
    const links = [...$('app-nav').querySelectorAll('a')];
    expect(links.map((link) => [link.getAttribute('href'), link.textContent, link.hasAttribute('aria-current')])).toEqual([
      ['/', 'Juniper Repair', false],
      ['/', 'Customers', false],
    ]);
  });
});

describe('error loading', () => {
  for (const [name, answer] of [
    ['400 bad_request', error(400, 'bad_request')],
    ['500 server_error', error(500, 'server_error')],
    ['502 upstream_error', error(502, 'upstream_error')],
    ['429 throttle', { status: 429, body: { message: 'Too Many Requests' } }],
    ['no answer', 'offline'],
  ] as [string, Answer][]) {
    it(`says it could not load the customer after ${name}`, async () => {
      await start(undefined, answer);
      expect(text('alert')).toBe('We could not load the customer. Try again.');
      expect($('back').hidden).toBe(true);
      expect($('customer').hidden).toBe(true);
    });
  }

  it('shows no ?error=file notice over a failed load', async () => {
    await start(`?id=${ID}&error=file`, error(500, 'server_error'));
    expect(text('alert')).toBe('We could not load the customer. Try again.');
  });
});

describe('not signed in', () => {
  it('goes to the staff sign-in on a 401', async () => {
    const { assign } = await start(undefined, error(401, 'signed_out'));
    expect(assign).toHaveBeenCalledExactlyOnceWith(`${ORIGIN}/api/auth/admin/login`);
    expect($('customer').hidden).toBe(true);
    expect(text('alert')).toBe('');
  });

  it('goes to the staff sign-in even for a bad ID', async () => {
    fake.answer('GET /api/me', error(401, 'signed_out'));
    document.body.innerHTML = PAGE;
    const assign = vi.fn();
    await initAdminCustomer(document, { location: { search: '?id=x', assign } }, fake.fetchImpl);
    expect(assign).toHaveBeenCalledExactlyOnceWith(`${ORIGIN}/api/auth/admin/login`);
    expect($('back').hidden).toBe(true);
  });
});

describe('loaded', () => {
  it('shows the details, the invited sentence, the actions for an invited login and the receipts', async () => {
    await start(undefined, loaded());
    expect(heading()).toBe('Juniper Freight');
    expect(['c-company', 'c-contact', 'c-email', 'c-phone', 'c-login'].map(text)).toEqual([
      'Juniper Freight',
      'Rowan Tester',
      'rowan@juniper.example',
      'Not given',
      'Invitation sent. They have not signed in yet. A temporary password works for 7 days.',
    ]);
    expect(shown()).toEqual(['resend', 'turn-off']);
    expect($('customer').hidden).toBe(false);
    expect($('back').hidden).toBe(true);
    expect(text('session-name')).toBe('Signed in as staff@shop.example');
    expect([$('session').hidden, $('sign-out').hidden]).toEqual([false, false]);
    expect(text('status')).toBe('');
    expect(text('alert')).toBe('');

    expect($('receipts-empty').hidden).toBe(true);
    expect($('receipts-list').hidden).toBe(false);
    const rows = [...$('receipts-list').querySelectorAll('li')];
    expect(rows.map((row) => row.className)).toEqual(['receipt', 'receipt']);
    expect(rows.map((row) => row.querySelector('h3')?.textContent)).toEqual(['Brake pads and rotors', 'Oil <b>filter</b> & "belts"']);
    expect(rows[1]!.querySelector('b')).toBeNull();
    expect(rows.map((row) => row.querySelector('p')?.textContent)).toEqual(['Mar 3, 2026 · 1.2 MB', 'Nov 20, 2025 · 4 MB']);
    const link = rows[0]!.querySelector('a')!;
    expect([link.className, link.getAttribute('href'), link.textContent]).toEqual([
      'text-link',
      `${ORIGIN}${CUSTOMER_PATH}/receipts/${receipts[0]!.id}/file?disposition=inline`,
      'Open receipt: Brake pads and rotors',
    ]);
    const remove = rowButton(0);
    expect([remove.type, remove.className, remove.textContent, remove.querySelector('.visually-hidden')?.textContent]).toEqual([
      'button',
      'button button-outline-dark',
      'Delete receipt: Brake pads and rotors',
      ' receipt: Brake pads and rotors',
    ]);
  });

  it('shows the phone, and no "Send invitation again" once they have signed in', async () => {
    await start(undefined, loaded({ phone: '555-0100', login: 'active' }));
    expect(text('c-phone')).toBe('555-0100');
    expect(text('c-login')).toBe('They have signed in.');
    expect(shown()).toEqual(['turn-off']);
  });

  for (const [name, over] of [
    ['the profile is turned off', { status: 'off', login: 'active' }],
    ['the login is turned off', { status: 'active', login: 'off' }],
    ['both are off', { status: 'off', login: 'off' }],
    ['the profile is off with an invited login', { status: 'off', login: 'invited' }],
  ] as [string, Partial<AdminCustomer>][]) {
    it(`shows the off sentence and "Turn login back on" when ${name}`, async () => {
      await start(undefined, loaded(over));
      expect(text('c-login')).toBe('Login turned off. They cannot sign in. Their receipts are kept.');
      expect(shown()).toEqual(['turn-on']);
    });
  }

  it('says when a password reset is required, or the status is unknown', async () => {
    await start(undefined, loaded({ login: 'reset_required' }));
    expect(text('c-login')).toBe('Password reset required.');
    expect(shown()).toEqual(['turn-off']);
    await start(undefined, loaded({ login: 'unknown' }));
    expect(text('c-login')).toBe('Login status unknown.');
  });

  it('says there are no receipts yet', async () => {
    await start(undefined, loaded({}, []));
    expect(text('receipts-empty')).toBe('No receipts for this customer yet.');
    expect($('receipts-empty').hidden).toBe(false);
    expect($('receipts-list').hidden).toBe(true);
  });

  it('says the receipt could not be opened with ?error=file', async () => {
    await start(`?id=${ID}&error=file`, loaded());
    expect(text('alert')).toBe('That receipt could not be opened.');
    expect($('customer').hidden).toBe(false);
  });
});

describe('Send invitation again', () => {
  it('disables the button while it works, then says a new invitation went out and reloads', async () => {
    await start(undefined, loaded(), loaded({ email: 'ops@juniper.example' }));
    const held = gate();
    fake.answer(`POST ${CUSTOMER_PATH}/invitation`, { status: 204, wait: held.wait });
    const resend = $<HTMLButtonElement>('resend');
    resend.click();
    expect([resend.disabled, resend.textContent]).toEqual([true, 'Send invitation again']);
    held.open();
    await flush();
    expect(resend.disabled).toBe(false);
    const [post] = callsTo(`POST ${CUSTOMER_PATH}/invitation`) as [Call];
    expect([post.init.body, (post.init.headers as Record<string, string>)['Content-Type']]).toEqual(['{}', 'application/json']);
    expect(text('status')).toBe('A new invitation was sent to rowan@juniper.example. The old temporary password no longer works.');
    expect($('status').dataset['notice']).toBe('success');
    expect(callsTo(`GET ${CUSTOMER_PATH}`)).toHaveLength(2);
    expect(text('c-email')).toBe('ops@juniper.example');
    expect(document.activeElement).toBe(resend);
  });

  it('leaves focus alone when the reloaded customer has signed in meanwhile', async () => {
    await start(undefined, loaded(), loaded({ login: 'active' }));
    fake.answer(`POST ${CUSTOMER_PATH}/invitation`, noContent);
    const other = $('sign-out');
    other.focus();
    $('resend').click();
    await flush();
    expect(shown()).toEqual(['turn-off']);
    expect(document.activeElement).toBe(other);
  });

  for (const reason of ['already_signed_in', 'login_off']) {
    it(`shows the API's message on ${reason}`, async () => {
      await start(undefined, loaded());
      fake.answer(`POST ${CUSTOMER_PATH}/invitation`, { status: 409, body: { error: { code: 'conflict', reason, message: 'This customer has already signed in.' } } });
      $('resend').click();
      await flush();
      expect(text('alert')).toBe('This customer has already signed in.');
      expect(callsTo(`GET ${CUSTOMER_PATH}`)).toHaveLength(1);
    });
  }

  for (const [name, answer] of [
    ['404 not_found', error(404, 'not_found')],
    ['500 server_error', error(500, 'server_error')],
    ['502 upstream_error', error(502, 'upstream_error')],
    ['no answer', 'offline'],
  ] as [string, Answer][]) {
    it(`says it could not send it again after ${name}`, async () => {
      await start(undefined, loaded());
      fake.answer(`POST ${CUSTOMER_PATH}/invitation`, answer);
      $('resend').click();
      await flush();
      expect(text('alert')).toBe('We could not send the invitation again. Try again.');
      expect($<HTMLButtonElement>('resend').disabled).toBe(false);
    });
  }

  it('goes to the staff sign-in on a 401', async () => {
    const { assign } = await start(undefined, loaded());
    fake.answer(`POST ${CUSTOMER_PATH}/invitation`, error(401, 'signed_out'));
    $('resend').click();
    await flush();
    expect(assign).toHaveBeenCalledExactlyOnceWith(`${ORIGIN}/api/auth/admin/login`);
    expect(text('alert')).toBe('');
  });
});

describe('Turn off login', () => {
  it('asks first, with focus on Cancel, and Cancel sends nothing', async () => {
    await start(undefined, loaded({ login: 'active' }));
    const dialog = $<HTMLDialogElement>('confirm-off');
    const modal = vi.spyOn(dialog, 'showModal');
    $('turn-off').click();
    expect(modal).toHaveBeenCalledOnce();
    expect(dialog.open).toBe(true);
    expect(dialog.querySelector('p')?.textContent).toBe(
      'Turn off login for Juniper Freight? They are signed out and cannot sign in until you turn it back on. Their receipts are kept.',
    );
    const [action, cancel] = buttons('confirm-off');
    expect([action.textContent, cancel.textContent]).toEqual(['Turn off', 'Cancel']);
    expect(document.activeElement).toBe(cancel);
    cancel.click();
    await flush();
    expect(dialog.open).toBe(false);
    expect(fake.calls.map(({ key }) => key)).not.toContain(`POST ${CUSTOMER_PATH}/disable`);
  });

  it('turns it off on "Turn off", says so, and moves focus to "Turn login back on"', async () => {
    await start(undefined, loaded({ login: 'active' }), loaded({ status: 'off', login: 'off' }));
    const held = gate();
    fake.answer(`POST ${CUSTOMER_PATH}/disable`, { status: 204, wait: held.wait });
    $('turn-off').click();
    buttons('confirm-off')[0].click();
    expect($<HTMLDialogElement>('confirm-off').open).toBe(false);
    expect($<HTMLButtonElement>('turn-off').disabled).toBe(true);
    held.open();
    await flush();
    expect(callsTo(`POST ${CUSTOMER_PATH}/disable`)).toHaveLength(1);
    expect(text('status')).toBe('Login turned off.');
    expect(text('c-login')).toBe('Login turned off. They cannot sign in. Their receipts are kept.');
    expect(shown()).toEqual(['turn-on']);
    expect(document.activeElement).toBe($('turn-on'));
  });

  it('leaves focus alone when the reloaded customer is still on', async () => {
    await start(undefined, loaded({ login: 'active' }));
    fake.answer(`POST ${CUSTOMER_PATH}/disable`, noContent);
    $('turn-off').click();
    buttons('confirm-off')[0].click();
    await flush();
    expect(text('status')).toBe('Login turned off.');
    expect(document.activeElement).not.toBe($('turn-on'));
  });

  it('keeps the success notice when the reload fails, and says why', async () => {
    await start(undefined, loaded({ login: 'active' }), error(500, 'server_error'));
    fake.answer(`POST ${CUSTOMER_PATH}/disable`, noContent);
    $('turn-off').click();
    buttons('confirm-off')[0].click();
    await flush();
    expect(text('status')).toBe('Login turned off.');
    expect(text('alert')).toBe('We could not load the customer. Try again.');
    expect(document.activeElement).not.toBe($('turn-on'));
  });

  it('says the customer was not found when the reload answers 404', async () => {
    await start(undefined, loaded({ login: 'active' }), error(404, 'not_found'));
    fake.answer(`POST ${CUSTOMER_PATH}/disable`, noContent);
    $('turn-off').click();
    buttons('confirm-off')[0].click();
    await flush();
    expect(text('alert')).toBe('This customer was not found.');
  });

  it('goes to the staff sign-in when the reload answers 401', async () => {
    const { assign } = await start(undefined, loaded({ login: 'active' }), error(401, 'signed_out'));
    fake.answer(`POST ${CUSTOMER_PATH}/disable`, noContent);
    $('turn-off').click();
    buttons('confirm-off')[0].click();
    await flush();
    expect(assign).toHaveBeenCalledExactlyOnceWith(`${ORIGIN}/api/auth/admin/login`);
  });

  it('says it could not turn it off', async () => {
    await start(undefined, loaded({ login: 'active' }));
    fake.answer(`POST ${CUSTOMER_PATH}/disable`, error(502, 'upstream_error'));
    $('turn-off').click();
    buttons('confirm-off')[0].click();
    await flush();
    expect(text('alert')).toBe('We could not turn off the login. Try again.');
    expect(shown()).toEqual(['turn-off']);
  });

  it('goes to the staff sign-in on a 401', async () => {
    const { assign } = await start(undefined, loaded({ login: 'active' }));
    fake.answer(`POST ${CUSTOMER_PATH}/disable`, error(401, 'signed_out'));
    $('turn-off').click();
    buttons('confirm-off')[0].click();
    await flush();
    expect(assign).toHaveBeenCalledExactlyOnceWith(`${ORIGIN}/api/auth/admin/login`);
  });
});

describe('Turn login back on', () => {
  it('turns it on without asking, says so, and moves focus to "Turn off login"', async () => {
    await start(undefined, loaded({ status: 'off', login: 'off' }), loaded({ login: 'active' }));
    fake.answer(`POST ${CUSTOMER_PATH}/enable`, noContent);
    $('turn-on').click();
    expect($<HTMLDialogElement>('confirm-off').open).toBe(false);
    await flush();
    expect(text('status')).toBe('Login turned on.');
    expect(shown()).toEqual(['turn-off']);
    expect(document.activeElement).toBe($('turn-off'));
  });

  it('says it could not turn it back on', async () => {
    await start(undefined, loaded({ status: 'off', login: 'off' }));
    fake.answer(`POST ${CUSTOMER_PATH}/enable`, 'offline');
    $('turn-on').click();
    await flush();
    expect(text('alert')).toBe('We could not turn the login back on. Try again.');
    expect(callsTo(`GET ${CUSTOMER_PATH}`)).toHaveLength(1);
  });
});

describe('Delete', () => {
  it('asks first, naming the receipt and the company, and Cancel sends nothing', async () => {
    await start(undefined, loaded());
    const dialog = $<HTMLDialogElement>('confirm-delete');
    rowButton(1).click();
    expect(dialog.open).toBe(true);
    expect(text('confirm-delete-text')).toBe('Delete "Oil <b>filter</b> & "belts""? Juniper Freight will no longer see it.');
    expect($('confirm-delete-text').querySelector('b')).toBeNull();
    const [action, cancel] = buttons('confirm-delete');
    expect([action.textContent, cancel.textContent]).toEqual(['Delete', 'Cancel']);
    expect(document.activeElement).toBe(cancel);
    cancel.click();
    await flush();
    expect(dialog.open).toBe(false);
    expect(fake.calls.filter(({ init }) => init.method === 'DELETE')).toEqual([]);
  });

  it('deletes the receipt asked about, once, says so, and moves focus to the list', async () => {
    await start(undefined, loaded(), loaded({}, [receipts[0]!]));
    const held = gate();
    const key = `DELETE ${CUSTOMER_PATH}/receipts/${receipts[1]!.id}`;
    fake.answer(key, { status: 204, wait: held.wait });
    rowButton(0).click();
    buttons('confirm-delete')[1].click();
    rowButton(1).click();
    const [action] = buttons('confirm-delete');
    action.click();
    // A second click before the dialog is opened again does nothing.
    action.click();
    expect(rowButton(1).disabled).toBe(true);
    held.open();
    await flush();
    expect(callsTo(key)).toHaveLength(1);
    expect(text('status')).toBe('Receipt deleted.');
    expect($('receipts-list').querySelectorAll('li')).toHaveLength(1);
    expect([$('receipts-list').hidden, $('receipts-empty').hidden]).toEqual([false, true]);
    expect(document.activeElement).toBe($('receipts-list'));
    expect($('receipts-list').getAttribute('tabindex')).toBe('-1');
  });

  it('moves focus to the empty text when the last receipt is gone', async () => {
    await start(undefined, loaded({}, [receipts[0]!]), loaded({}, []));
    fake.answer(`DELETE ${CUSTOMER_PATH}/receipts/${receipts[0]!.id}`, noContent);
    rowButton(0).click();
    buttons('confirm-delete')[0].click();
    await flush();
    expect(text('receipts-empty')).toBe('No receipts for this customer yet.');
    expect(document.activeElement).toBe($('receipts-empty'));
  });

  it('takes the row away and moves focus to the list when the reload fails', async () => {
    await start(undefined, loaded(), error(500, 'server_error'));
    fake.answer(`DELETE ${CUSTOMER_PATH}/receipts/${receipts[0]!.id}`, noContent);
    rowButton(0).click();
    buttons('confirm-delete')[0].click();
    await flush();
    expect(text('status')).toBe('Receipt deleted.');
    expect(text('alert')).toBe('We could not load the customer. Try again.');
    const items = [...$('receipts-list').querySelectorAll('li')];
    expect(items.map((item) => item.querySelector('h3')?.textContent)).toEqual([receipts[1]!.title]);
    expect($('receipts-list').querySelectorAll('button:disabled')).toHaveLength(0);
    expect([$('receipts-list').hidden, $('receipts-empty').hidden]).toEqual([false, true]);
    expect(document.activeElement).toBe($('receipts-list'));
  });

  it('shows the empty text when the last receipt is gone and the reload fails', async () => {
    await start(undefined, loaded({}, [receipts[0]!]), error(500, 'server_error'));
    fake.answer(`DELETE ${CUSTOMER_PATH}/receipts/${receipts[0]!.id}`, noContent);
    rowButton(0).click();
    buttons('confirm-delete')[0].click();
    await flush();
    expect($('receipts-list').children).toHaveLength(0);
    expect([$('receipts-list').hidden, $('receipts-empty').hidden]).toEqual([true, false]);
    expect(text('receipts-empty')).toBe('No receipts for this customer yet.');
    expect(document.activeElement).toBe($('receipts-empty'));
  });

  for (const [name, answer] of [
    ['404 not_found', error(404, 'not_found')],
    ['500 server_error', error(500, 'server_error')],
    ['no answer', 'offline'],
  ] as [string, Answer][]) {
    it(`says it could not delete the receipt after ${name}, and gives focus back to its Delete`, async () => {
      await start(undefined, loaded());
      fake.answer(`DELETE ${CUSTOMER_PATH}/receipts/${receipts[0]!.id}`, answer);
      rowButton(0).click();
      buttons('confirm-delete')[0].click();
      await flush();
      expect(text('alert')).toBe('We could not delete the receipt. Try again.');
      const button = rowButton(0);
      expect([button.disabled, button.textContent]).toEqual([false, 'Delete receipt: Brake pads and rotors']);
      expect(document.activeElement).toBe(button);
      expect($('receipts-list').querySelectorAll('li')).toHaveLength(2);
    });
  }

  it('goes to the staff sign-in on a 401', async () => {
    const { assign } = await start(undefined, loaded());
    fake.answer(`DELETE ${CUSTOMER_PATH}/receipts/${receipts[0]!.id}`, error(401, 'signed_out'));
    rowButton(0).click();
    buttons('confirm-delete')[0].click();
    await flush();
    expect(assign).toHaveBeenCalledExactlyOnceWith(`${ORIGIN}/api/auth/admin/login`);
  });
});

describe('Add a receipt', () => {
  const pdf = (size?: number): File =>
    size === undefined ? new File(['%PDF-1.7 test receipt %%EOF'], 'receipt.pdf', { type: 'application/pdf' }) : ({ name: 'big.pdf', size, type: 'application/pdf' } as File);

  function choose(file: File | null, files: File[] | null = file ? [file] : []): void {
    Object.defineProperty($('file'), 'files', { configurable: true, get: () => files });
  }

  function fill(file: File | null, date: string, title: string, files?: File[] | null): void {
    choose(file, files);
    $<HTMLInputElement>('date').value = date;
    $<HTMLInputElement>('title').value = title;
  }

  function submit(): Event {
    const event = new Event('submit', { cancelable: true });
    $('upload').dispatchEvent(event);
    return event;
  }

  const uploads = (): Call[] => callsTo(`POST ${CUSTOMER_PATH}/receipts`);

  describe('checks before the upload', () => {
    const cases: [string, () => void, Record<string, string>][] = [
      ['no file', () => fill(null, '2026-03-03', 'Brake pads'), { file: 'Choose a PDF file.' }],
      ['no file list', () => fill(null, '2026-03-03', 'Brake pads', null), { file: 'Choose a PDF file.' }],
      ['a file over 4,000,000 bytes', () => fill(pdf(4_000_001), '2026-03-03', 'Brake pads'), { file: 'The file must be 4 MB or smaller.' }],
      ['no date', () => fill(pdf(), '', 'Brake pads'), { date: 'Enter the receipt date.' }],
      ['a title of spaces only', () => fill(pdf(), '2026-03-03', '   '), { title: 'Enter a title of up to 120 characters on one line.' }],
      [
        'nothing filled in',
        () => fill(null, '', ''),
        { file: 'Choose a PDF file.', date: 'Enter the receipt date.', title: 'Enter a title of up to 120 characters on one line.' },
      ],
    ];
    for (const [name, prepare, errors] of cases) {
      it(`stops ${name} with the field error, and sends nothing`, async () => {
        await start(undefined, loaded());
        prepare();
        expect(submit().defaultPrevented).toBe(true);
        await flush();
        for (const id of ['file', 'date', 'title']) {
          const message = errors[id];
          expect($(`${id}-error`).hidden, id).toBe(message === undefined);
          expect($(`${id}-error`).textContent, id).toBe(message === undefined ? '' : `Error: ${message}`);
        }
        expect(document.activeElement).toBe($(Object.keys(errors)[0]!));
        expect(uploads()).toEqual([]);
        expect(text('alert')).toBe('');
      });
    }
  });

  it('sends a file of 4,000,000 bytes', async () => {
    await start(undefined, loaded());
    fake.answer(`POST ${CUSTOMER_PATH}/receipts`, { status: 201, body: { receipt: receipts[0] } });
    fill(pdf(4_000_000), '2026-03-03', 'Brake pads');
    submit();
    await flush();
    expect(uploads()).toHaveLength(1);
  });

  it('uploads the PDF with the date and the trimmed title, shows "Uploading…", then says so and clears the form', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 2, 3, 9, 0));
    const added: AdminReceipt = { id: 'c3d4e5f6-a7b8-4c9d-8e1f-2a3b4c5d6e7f', title: 'Tires & alignment', date: '2026-02-14', sizeBytes: 250_000, uploadedAt: '2026-03-03T15:00:00.000Z' };
    await start(undefined, loaded(), loaded({}, [added, ...receipts]));
    const held = gate();
    fake.answer(`POST ${CUSTOMER_PATH}/receipts`, { status: 201, body: { receipt: added }, wait: held.wait });
    const file = pdf();
    fill(file, '2026-02-14', '  Tires & alignment  ');
    vi.setSystemTime(new Date(2026, 2, 4, 9, 0));
    const button = $<HTMLButtonElement>('upload-submit');
    submit();
    expect([button.textContent, button.disabled]).toEqual(['Uploading…', true]);
    // A second submit while the first runs sends nothing.
    submit();
    held.open();
    await flush();
    expect(uploads()).toHaveLength(1);
    const [call] = uploads() as [Call];
    expect(call.url).toBe(`${ORIGIN}${CUSTOMER_PATH}/receipts?date=2026-02-14&title=Tires+%26+alignment`);
    expect(call.init.body).toBe(file);
    expect((call.init.headers as Record<string, string>)['Content-Type']).toBe('application/pdf');
    expect([button.textContent, button.disabled]).toEqual(['Upload receipt', false]);
    expect(text('status')).toBe('Receipt added.');
    expect($('status').dataset['notice']).toBe('success');
    expect($<HTMLInputElement>('title').value).toBe('');
    expect($<HTMLInputElement>('date').value).toBe('2026-03-04');
    expect([...$('receipts-list').querySelectorAll('h3')].map((h3) => h3.textContent)).toEqual(['Tires & alignment', 'Brake pads and rotors', 'Oil <b>filter</b> & "belts"']);
  });

  it('clears the field errors of an earlier try', async () => {
    await start(undefined, loaded());
    fake.answer(`POST ${CUSTOMER_PATH}/receipts`, { status: 201, body: { receipt: receipts[0] } });
    fill(null, '', 'Brake pads');
    submit();
    fill(pdf(), '2026-03-03', 'Brake pads');
    submit();
    await flush();
    expect(['file', 'date', 'title'].map((id) => $(`${id}-error`).hidden)).toEqual([true, true, true]);
    expect($('file').hasAttribute('aria-invalid')).toBe(false);
    expect($('file').getAttribute('aria-describedby')).toBe('file-hint');
  });

  for (const [code, message] of [
    ['not_pdf', 'This file is not a PDF. Choose a PDF file.'],
    ['too_large', 'The file must be 4 MB or smaller.'],
  ]) {
    it(`shows ${code} as the file field's error`, async () => {
      await start(undefined, loaded());
      fake.answer(`POST ${CUSTOMER_PATH}/receipts`, error(400, code!));
      fill(pdf(), '2026-03-03', 'Brake pads');
      submit();
      await flush();
      expect(text('file-error')).toBe(`Error: ${message}`);
      expect($('file').getAttribute('aria-describedby')).toBe('file-hint file-error');
      expect(document.activeElement).toBe($('file'));
      expect(text('alert')).toBe('');
      expect($<HTMLInputElement>('title').value).toBe('Brake pads');
    });
  }

  it("shows an invalid_request's field messages", async () => {
    await start(undefined, loaded());
    fake.answer(`POST ${CUSTOMER_PATH}/receipts`, error(400, 'invalid_request', { fields: { title: 'Enter a title of up to 120 characters on one line.', date: 'Enter the receipt date.' } }));
    fill(pdf(), '2026-03-03', 'x'.repeat(121));
    submit();
    await flush();
    expect(text('date-error')).toBe('Error: Enter the receipt date.');
    expect(text('title-error')).toBe('Error: Enter a title of up to 120 characters on one line.');
    expect(document.activeElement).toBe($('date'));
    expect(text('alert')).toBe('');
  });

  for (const [name, answer] of [
    ['an invalid_request naming no field of the form', error(400, 'invalid_request', { fields: { email: 'Enter a valid email address, like name@example.com.' } })],
    ['400 bad_request', error(400, 'bad_request')],
    ['404 not_found', error(404, 'not_found')],
    ['409 already_saved', error(409, 'conflict', { reason: 'already_saved' })],
    ['500 server_error', error(500, 'server_error')],
    ['502 upstream_error', error(502, 'upstream_error')],
    ['413 from the gateway', { status: 413, body: { message: 'Request Entity Too Large' } }],
    ['no answer', 'offline'],
  ] as [string, Answer][]) {
    it(`says the upload did not finish after ${name}`, async () => {
      await start(undefined, loaded());
      fake.answer(`POST ${CUSTOMER_PATH}/receipts`, answer);
      fill(pdf(), '2026-03-03', 'Brake pads');
      submit();
      await flush();
      expect(text('alert')).toBe('The upload did not finish. Try again.');
      expect(['file', 'date', 'title'].map((id) => $(`${id}-error`).hidden)).toEqual([true, true, true]);
      expect(callsTo(`GET ${CUSTOMER_PATH}`)).toHaveLength(1);
    });
  }

  it('goes to the staff sign-in on a 401', async () => {
    const { assign } = await start(undefined, loaded());
    fake.answer(`POST ${CUSTOMER_PATH}/receipts`, error(401, 'signed_out'));
    fill(pdf(), '2026-03-03', 'Brake pads');
    submit();
    await flush();
    expect(assign).toHaveBeenCalledExactlyOnceWith(`${ORIGIN}/api/auth/admin/login`);
  });
});

describe('the page', () => {
  it('throws when the heading, the off question or a hook is missing', async () => {
    const run = (html: string) => {
      document.body.innerHTML = html;
      return initAdminCustomer(document, { location: { search: `?id=${ID}`, assign: vi.fn() } }, fake.fetchImpl);
    };
    await expect(run(PAGE.replace(/<h1 [^>]*>Customer<\/h1>/, ''))).rejects.toThrow('The page has no h1 in #main.');
    await expect(run(PAGE.replace('<dialog id="confirm-off"><p></p>', '<dialog id="confirm-off">'))).rejects.toThrow('#confirm-off has no question.');
    await expect(run(PAGE.replace('id="c-phone"', 'id="phone"'))).rejects.toThrow('The page has no #c-phone.');
    expect(fake.calls).toEqual([]);
  });
});
