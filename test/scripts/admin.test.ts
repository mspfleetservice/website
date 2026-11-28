// @vitest-environment happy-dom
/** @vitest-environment-options { "url": "https://admin.shop.example/" } */
/**
 * src/scripts/admin.ts under happy-dom, on the admin app's root in the app
 * shell, with the element hooks of section 6.2, a fake fetch and a fake
 * location: every state and text of section 6.5, the "Add customer" form with
 * the API's answers, "Try again", the links from the app's root, and that
 * every request carries the credentials, the CSRF header and the page's API
 * origin.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AdminCustomer, MeResponse } from '../../api/src/contract';
import { initAdmin } from '../../src/scripts/admin';
import type { FetchLike } from '../../src/scripts/api';

const ORIGIN = 'https://api.shop.example';

const field = (id: string, label: string, hint = ''): string => `
  <div class="field">
    <label for="${id}">${label}</label>
    ${hint ? `<p id="${id}-hint">${hint}</p>` : ''}
    <p class="field-error" id="${id}-error" hidden></p>
    <input id="${id}" type="text"${hint ? ` aria-describedby="${id}-hint"` : ''}>
  </div>`;

/** An icon as Icon.astro writes it: hidden from assistive technology. */
const ICON = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M16 21v-2a4 4 0 0 0-4-4H6"></path></svg>';

/** The admin app's sidebar (section 6.2): the shop's name, Customers, then the session line and Sign out. */
const PAGE = `
  <a class="skip-link" href="#main">Skip to main content</a>
  <button id="menu-open" type="button">Menu</button>
  <nav id="app-nav" aria-label="Juniper Repair admin app">
    <button id="menu-close" type="button">Close menu</button>
    <a href="/" aria-current="page">Juniper Repair</a>
    <ul><li><a href="/" aria-current="page">${ICON}<span class="app-nav-text">Customers</span></a></li></ul>
    <div id="session" hidden><p id="session-name"></p></div>
    <button id="sign-out" type="button" hidden>${ICON}<span class="app-nav-text">Sign out</span></button>
  </nav>
  <main id="main" data-api-origin="${ORIGIN}">
    <section class="band"><div class="wrap">
      <p id="no-js">This page needs JavaScript. Turn it on, then reload the page.</p>
      <h1 class="section-title">Customers</h1>
      <div id="status" role="status"></div>
      <div id="alert" role="alert"></div>
      <button id="retry" type="button" class="button button-outline-dark" hidden>Try again</button>
      <div id="customers" hidden>
        <p id="customers-empty" hidden></p>
        <div class="table-scroll">
          <table id="customers-table">
            <caption class="visually-hidden">Customers</caption>
            <thead><tr><th scope="col">Company</th><th scope="col">Contact</th><th scope="col">Email</th><th scope="col">Login</th><th scope="col"><span class="visually-hidden">Open</span></th></tr></thead>
            <tbody></tbody>
          </table>
        </div>
      </div>
      <h2>Add customer</h2>
      <form id="add-customer" novalidate>
        ${field('company-name', 'Company name')}
        ${field('contact-name', 'Contact name')}
        ${field('email', 'Email')}
        ${field('phone', 'Phone (optional)', 'Optional')}
        <button id="add-submit" type="submit" class="button button-outline-dark">Add customer and send invitation</button>
      </form>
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
const customer = (over: Partial<AdminCustomer>): AdminCustomer => ({
  id: '3f1c2b4a-8d6e-4f70-9a1b-2c3d4e5f6a7b',
  companyName: 'Juniper Freight',
  contactName: 'Rowan Tester',
  email: 'rowan@juniper.example',
  phone: null,
  status: 'active',
  login: 'active',
  ...over,
});
const customers: AdminCustomer[] = [
  customer({ login: 'invited' }),
  customer({ id: 'b2c3d4e5-f6a7-4b8c-9d0e-1f2a3b4c5d6e', companyName: 'Quarry & Pine <Couriers>', contactName: 'Sky Sample', email: 'sky@quarry.example', phone: '555-0100', login: 'active' }),
  customer({ id: 'c3d4e5f6-a7b8-4c9d-8e1f-2a3b4c5d6e7f', companyName: 'Willow Vans', login: 'off', status: 'off' }),
  customer({ id: 'd4e5f6a7-b8c9-4d0e-af2a-3b4c5d6e7f80', companyName: 'Heron Limo', login: 'reset_required' }),
  customer({ id: 'e5f6a7b8-c9d0-4e1f-b02a-4c5d6e7f8091', companyName: 'Lark Shuttle', login: 'unknown' }),
];
const error = (status: number, code: string, extra: object = {}): Answer => ({ status, body: { error: { code, message: 'A message from the API.', ...extra } } });

function signedIn(list: AdminCustomer[] = customers): void {
  fake.answer('GET /api/me', { status: 200, body: me });
  fake.answer('GET /api/admin/customers', { status: 200, body: { customers: list } });
}

async function start(): Promise<{ assign: ReturnType<typeof vi.fn> }> {
  document.body.innerHTML = PAGE;
  const assign = vi.fn();
  await initAdmin(document, { location: { search: '', assign } }, fake.fetchImpl);
  return { assign };
}

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
const text = (id: string): string | null => $(id).textContent;
const rows = (): string[][] =>
  [...$('customers-table').querySelectorAll('tbody > tr')].map((row) => [...row.querySelectorAll(':scope > td')].map((cell) => cell.textContent ?? ''));

function fill(values: Record<string, string>): void {
  for (const [id, value] of Object.entries(values)) $<HTMLInputElement>(id).value = value;
}

function submit(): Event {
  const event = new Event('submit', { cancelable: true });
  $('add-customer').dispatchEvent(event);
  return event;
}

const posts = (): Call[] => fake.calls.filter(({ key }) => key === 'POST /api/admin/customers');
const lists = (): Call[] => fake.calls.filter(({ key }) => key === 'GET /api/admin/customers');

describe('loading', () => {
  it('says it is loading', async () => {
    fake.answer('GET /api/me', { status: 200, body: me });
    fake.answer('GET /api/admin/customers', { status: 200, body: { customers }, wait: new Promise<void>(() => {}) });
    document.body.innerHTML = PAGE;
    void initAdmin(document, { location: { search: '', assign: vi.fn() } }, fake.fetchImpl);
    await flush();
    expect(text('status')).toBe('Loading customers…');
    expect($('status').dataset['notice']).toBe('loading');
    expect($('customers').hidden).toBe(true);
  });
});

describe('not signed in', () => {
  it('goes to the staff sign-in, with no notice of its own', async () => {
    fake.answer('GET /api/me', error(401, 'signed_out'));
    fake.answer('GET /api/admin/customers', error(401, 'signed_out'));
    const { assign } = await start();
    expect(assign).toHaveBeenCalledExactlyOnceWith(`${ORIGIN}/api/auth/admin/login`);
    expect(text('status')).not.toBe('Taking you to sign in…');
    expect($('customers').hidden).toBe(true);
    expect([$('session').hidden, $('sign-out').hidden]).toEqual([true, true]);
  });

  it("goes to the staff sign-in with a customer's session", async () => {
    fake.answer('GET /api/me', { status: 200, body: { role: 'customer', customer: { companyName: 'Juniper Freight' } } });
    fake.answer('GET /api/admin/customers', error(404, 'not_found'));
    const { assign } = await start();
    expect(assign).toHaveBeenCalledExactlyOnceWith(`${ORIGIN}/api/auth/admin/login`);
  });
});

describe('empty', () => {
  it('says there are no customers yet', async () => {
    signedIn([]);
    await start();
    expect($('customers').hidden).toBe(false);
    expect($('customers-empty').hidden).toBe(false);
    expect(text('customers-empty')).toBe('No customers yet. Add the first one below.');
    expect($('customers-table').hidden).toBe(true);
    expect(text('session-name')).toBe('Signed in as staff@shop.example');
    expect($('session').hidden).toBe(false);
    expect([$('sign-out').hidden, text('sign-out')]).toEqual([false, 'Sign out']);
    expect(text('status')).toBe('');
  });
});

describe('list', () => {
  it('shows a row per customer with its login text and an "Open" link to its page, from the app\'s root', async () => {
    signedIn();
    await start();
    expect($('customers-empty').hidden).toBe(true);
    expect($('customers-table').hidden).toBe(false);
    expect(rows()).toEqual([
      ['Juniper Freight', 'Rowan Tester', 'rowan@juniper.example', 'Invited, not signed in yet', 'Open Juniper Freight'],
      ['Quarry & Pine <Couriers>', 'Sky Sample', 'sky@quarry.example', 'Active', 'Open Quarry & Pine <Couriers>'],
      ['Willow Vans', 'Rowan Tester', 'rowan@juniper.example', 'Turned off', 'Open Willow Vans'],
      ['Heron Limo', 'Rowan Tester', 'rowan@juniper.example', 'Password reset required', 'Open Heron Limo'],
      ['Lark Shuttle', 'Rowan Tester', 'rowan@juniper.example', 'Unknown', 'Open Lark Shuttle'],
    ]);
    const links = [...$('customers-table').querySelectorAll('tbody a')];
    expect(links.map((link) => [link.className, link.getAttribute('href'), link.childNodes[0]?.textContent, link.querySelector('.visually-hidden')?.textContent])).toEqual(
      customers.map(({ id, companyName }) => ['text-link', `/customer/?id=${id}`, 'Open', ` ${companyName}`]),
    );
    // On the admin app's own host, the link opens its customer page there.
    expect((links[0] as HTMLAnchorElement).href).toBe(`https://admin.shop.example/customer/?id=${customers[0]!.id}`);
    expect($('customers-table').querySelector('tbody b, tbody couriers')).toBeNull();
    expect([...$('customers-table').querySelectorAll('tbody td')]).toHaveLength(25);
  });

  it('shows the table, and not the empty text, for a single customer', async () => {
    signedIn([customers[1]!]);
    await start();
    expect(rows()).toEqual([['Quarry & Pine <Couriers>', 'Sky Sample', 'sky@quarry.example', 'Active', 'Open Quarry & Pine <Couriers>']]);
    expect($('customers-table').hidden).toBe(false);
    expect($('customers-empty').hidden).toBe(true);
  });

  it('encodes the ID it puts in the "Open" link', async () => {
    signedIn([customer({ id: 'a&b c' })]);
    await start();
    expect($('customers-table').querySelector('tbody a')?.getAttribute('href')).toBe('/customer/?id=a%26b%20c');
  });

  it('says "Turned off" for a turned-off profile even when the login still says active', async () => {
    signedIn([customer({ status: 'off', login: 'active' })]);
    await start();
    expect(rows()).toEqual([['Juniper Freight', 'Rowan Tester', 'rowan@juniper.example', 'Turned off', 'Open Juniper Freight']]);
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
    it(`says it could not load the customers after ${name}, with "Try again"`, async () => {
      fake.answer('GET /api/me', { status: 200, body: me });
      fake.answer('GET /api/admin/customers', answer);
      await start();
      expect(text('alert')).toBe('We could not load the customers. Try again.');
      expect($('retry').hidden).toBe(false);
      expect($('customers').hidden).toBe(true);
      expect(text('status')).toBe('');
    });
  }

  it('loads again on "Try again", and keeps focus on it when that fails too', async () => {
    fake.answer('GET /api/me', { status: 200, body: me });
    fake.answer('GET /api/admin/customers', 'offline', 'offline', { status: 200, body: { customers } });
    await start();
    const retry = $<HTMLButtonElement>('retry');
    // A browser moves focus off a button that becomes hidden; happy-dom does not, so the button is clicked without focus.
    expect(document.activeElement).toBe(document.body);
    retry.click();
    expect(text('status')).toBe('Loading customers…');
    expect(retry.hidden).toBe(true);
    await flush();
    expect(document.activeElement).toBe(retry);
    expect(retry.hidden).toBe(false);
    retry.click();
    await flush();
    expect(rows()).toHaveLength(5);
    expect(text('alert')).toBe('');
    expect(retry.hidden).toBe(true);
  });
});

describe('Add customer', () => {
  const values = { 'company-name': 'Juniper Freight', 'contact-name': 'Rowan Tester', email: 'Rowan@Juniper.example', phone: '' };

  it('sends the form, shows "Adding…" while it works, then says the invitation went out and reloads the list', async () => {
    signedIn([customers[1]!]);
    await start();
    const held = gate();
    const created = customer({ login: 'invited' });
    fake.answer('POST /api/admin/customers', { status: 201, body: { customer: created }, wait: held.wait });
    fill(values);
    const button = $<HTMLButtonElement>('add-submit');
    const event = submit();
    expect(event.defaultPrevented).toBe(true);
    expect([button.textContent, button.disabled]).toEqual(['Adding…', true]);
    // A second submit while the first runs sends nothing.
    submit();
    fake.answer('GET /api/admin/customers', { status: 200, body: { customers: [created, customers[1]!] } });
    held.open();
    await flush();
    expect(posts()).toHaveLength(1);
    const [post] = posts() as [Call];
    expect((post.init.headers as Record<string, string>)['Content-Type']).toBe('application/json');
    expect(JSON.parse(post.init.body as string)).toEqual({ companyName: 'Juniper Freight', contactName: 'Rowan Tester', email: 'Rowan@Juniper.example', phone: '' });
    expect([button.textContent, button.disabled]).toEqual(['Add customer and send invitation', false]);
    expect(text('status')).toBe('Invitation sent to rowan@juniper.example.');
    expect($('status').dataset['notice']).toBe('success');
    for (const id of Object.keys(values)) expect($<HTMLInputElement>(id).value, id).toBe('');
    expect(lists()).toHaveLength(2);
    // The reloaded list takes the place of the old one.
    expect(rows()).toEqual([
      ['Juniper Freight', 'Rowan Tester', 'rowan@juniper.example', 'Invited, not signed in yet', 'Open Juniper Freight'],
      ['Quarry & Pine <Couriers>', 'Sky Sample', 'sky@quarry.example', 'Active', 'Open Quarry & Pine <Couriers>'],
    ]);
  });

  for (const [name, next, notice] of [
    ['succeeds', { status: 201, body: { customer: customer({ login: 'invited' }) } }, ['Invitation sent to rowan@juniper.example.', '']],
    ['fails', 'offline', ['', 'We could not add the customer. Try again.']],
  ] as [string, Answer, [string, string]][]) {
    it(`clears the field errors of an earlier try when the next one ${name}`, async () => {
      signedIn();
      await start();
      fake.answer(
        'POST /api/admin/customers',
        error(400, 'invalid_request', { fields: { contactName: 'Enter the contact name.', phone: 'Enter a phone number, or leave it empty.' } }),
        next,
      );
      fill({ ...values, 'contact-name': ' ', phone: 'x' });
      submit();
      await flush();
      expect([$('contact-name').getAttribute('aria-invalid'), $('phone').getAttribute('aria-invalid')]).toEqual(['true', 'true']);
      fill(values);
      submit();
      await flush();
      expect([text('status'), text('alert')]).toEqual(notice);
      for (const id of Object.keys(values)) {
        expect($(`${id}-error`).hidden, id).toBe(true);
        expect($(id).hasAttribute('aria-invalid'), id).toBe(false);
      }
      expect($('phone').getAttribute('aria-describedby')).toBe('phone-hint');
    });
  }

  it('keeps the success notice when the reloaded list fails', async () => {
    signedIn();
    await start();
    fake.answer('POST /api/admin/customers', { status: 201, body: { customer: customer({}) } });
    fake.answer('GET /api/admin/customers', error(500, 'server_error'));
    fill(values);
    submit();
    await flush();
    expect(text('status')).toBe('Invitation sent to rowan@juniper.example.');
    expect(text('alert')).toBe('We could not load the customers. Try again.');
    expect($('retry').hidden).toBe(false);
    expect(document.activeElement).not.toBe($('retry'));
  });

  it('shows the field errors of an invalid_request, each in the field error style, and focuses the first', async () => {
    signedIn();
    await start();
    fake.answer(
      'POST /api/admin/customers',
      error(400, 'invalid_request', {
        fields: { email: 'Enter a valid email address, like name@example.com.', contactName: 'Enter the contact name.', phone: 'Enter a phone number, or leave it empty.' },
      }),
    );
    fill({ ...values, 'contact-name': ' ', email: 'rowan', phone: 'x' });
    submit();
    await flush();
    expect(text('contact-name-error')).toBe('Error: Enter the contact name.');
    expect(text('email-error')).toBe('Error: Enter a valid email address, like name@example.com.');
    expect(text('phone-error')).toBe('Error: Enter a phone number, or leave it empty.');
    expect($('company-name-error').hidden).toBe(true);
    expect($('contact-name').getAttribute('aria-invalid')).toBe('true');
    expect($('phone').getAttribute('aria-describedby')).toBe('phone-hint phone-error');
    expect(document.activeElement).toBe($('contact-name'));
    expect(text('alert')).toBe('');
    // The form keeps what was typed.
    expect($<HTMLInputElement>('email').value).toBe('rowan');

    fake.answer('POST /api/admin/customers', error(400, 'invalid_request', { fields: { companyName: 'Enter the company name.' } }));
    submit();
    await flush();
    expect(text('company-name-error')).toBe('Error: Enter the company name.');
    expect($('email-error').hidden).toBe(true);
    expect($('email').hasAttribute('aria-invalid')).toBe(false);
    expect($('phone').getAttribute('aria-describedby')).toBe('phone-hint');
    expect(document.activeElement).toBe($('company-name'));
  });

  it('shows email_in_use as the Email field error', async () => {
    signedIn();
    await start();
    fake.answer('POST /api/admin/customers', error(409, 'conflict', { reason: 'email_in_use' }));
    fill(values);
    submit();
    await flush();
    expect(text('email-error')).toBe('Error: A login with this email already exists.');
    expect($('email').getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe($('email'));
    expect(text('alert')).toBe('');
  });

  for (const [name, answer] of [
    ['400 bad_request', error(400, 'bad_request')],
    ['an invalid_request naming no field of the form', error(400, 'invalid_request', { fields: { title: 'Enter a title of up to 120 characters on one line.' } })],
    ['409 with another reason', error(409, 'conflict', { reason: 'already_saved' })],
    ['500 partial_create', error(500, 'partial_create')],
    ['502 upstream_error', error(502, 'upstream_error')],
    ['429 throttle', { status: 429, body: { message: 'Too Many Requests' } }],
    ['no answer', 'offline'],
  ] as [string, Answer][]) {
    it(`says it could not add the customer after ${name}`, async () => {
      signedIn();
      await start();
      fake.answer('POST /api/admin/customers', answer);
      fill(values);
      submit();
      await flush();
      expect(text('alert')).toBe('We could not add the customer. Try again.');
      for (const id of Object.keys(values)) expect($(`${id}-error`).hidden, id).toBe(true);
      expect($<HTMLInputElement>('company-name').value).toBe('Juniper Freight');
      expect(lists()).toHaveLength(1);
    });
  }

  it('goes to the staff sign-in when the session has ended', async () => {
    signedIn();
    const { assign } = await start();
    fake.answer('POST /api/admin/customers', error(401, 'signed_out'));
    fill(values);
    submit();
    await flush();
    expect(assign).toHaveBeenCalledExactlyOnceWith(`${ORIGIN}/api/auth/admin/login`);
    expect(text('alert')).toBe('');
  });

  it('goes to the staff sign-in when the reloaded list answers 401', async () => {
    signedIn();
    const { assign } = await start();
    fake.answer('POST /api/admin/customers', { status: 201, body: { customer: customer({}) } });
    fake.answer('GET /api/admin/customers', error(401, 'signed_out'));
    fill(values);
    submit();
    await flush();
    expect(assign).toHaveBeenCalledExactlyOnceWith(`${ORIGIN}/api/auth/admin/login`);
  });
});

describe('sign-out', () => {
  it("signs the administrator out, through the staff sign-in host back to the admin app's own signed-out page", async () => {
    signedIn();
    const location = 'https://auth.admin.shop.example/logout?client_id=xyz&logout_uri=https%3A%2F%2Fadmin.shop.example%2Fsigned-out%2F';
    const held = gate();
    fake.answer('POST /api/auth/logout', { status: 200, body: { location }, wait: held.wait });
    const { assign } = await start();
    const button = $<HTMLButtonElement>('sign-out');
    button.click();
    expect([text('sign-out'), button.disabled]).toEqual(['Signing out…', true]);
    expect(button.querySelector('svg')).not.toBeNull();
    held.open();
    await flush();
    expect(assign).toHaveBeenCalledExactlyOnceWith(location);
  });

  it('says it could not sign the administrator out, and gives the entry back', async () => {
    signedIn();
    fake.answer('POST /api/auth/logout', 'offline');
    const { assign } = await start();
    $('sign-out').click();
    await flush();
    expect(text('alert')).toBe('We could not sign you out. Try again.');
    expect([text('sign-out'), $<HTMLButtonElement>('sign-out').disabled]).toEqual(['Sign out', false]);
    expect(assign).not.toHaveBeenCalled();
  });
});

describe('the page', () => {
  it('throws when the table has no tbody', async () => {
    document.body.innerHTML = PAGE.replace('<tbody></tbody>', '');
    // happy-dom, like a browser, gives a table no tbody of its own when it has no rows.
    await expect(initAdmin(document, { location: { search: '', assign: vi.fn() } }, fake.fetchImpl)).rejects.toThrow('The page has no tbody in #customers-table.');
  });
});
