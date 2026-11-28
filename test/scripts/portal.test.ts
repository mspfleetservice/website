// @vitest-environment happy-dom
/** @vitest-environment-options { "url": "https://portal.shop.example/" } */
/**
 * src/scripts/portal.ts under happy-dom, on the customer app's root in the
 * app shell, with the element hooks of section 6.2, a fake fetch and a fake
 * location: every state and text of section 6.4, the API's error codes, "Try
 * again", and that every request carries the credentials, the CSRF header and
 * the page's API origin.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MeResponse, Receipt } from '../../api/src/contract';
import type { FetchLike } from '../../src/scripts/api';
import { initPortal } from '../../src/scripts/portal';

const ORIGIN = 'https://api.shop.example';
const SHOP = 'MSP Fleet Service';
const PHONE = '(651) 384-0011';

/** An icon as Icon.astro writes it: hidden from assistive technology. */
const ICON = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2"></path></svg>';

/** The customer app's sidebar (section 6.2): the shop's name, Receipts, the help entry, then the session line and Sign out. */
const NAV = `
  <a class="skip-link" href="#main">Skip to main content</a>
  <button id="menu-open" type="button">Menu</button>
  <nav id="app-nav" aria-label="${SHOP} customer app">
    <button id="menu-close" type="button">Close menu</button>
    <a href="/" aria-current="page">${SHOP}</a>
    <ul>
      <li><a href="/" aria-current="page">${ICON}<span class="app-nav-text">Receipts</span></a></li>
      <li><a href="tel:+16513840011">${ICON}<span class="app-nav-text">Call ${PHONE}</span></a></li>
    </ul>
    <div id="session" hidden><p id="session-name"></p></div>
    <button id="sign-out" type="button" hidden>${ICON}<span class="app-nav-text">Sign out</span></button>
  </nav>`;

const PAGE = `${NAV}
  <main id="main" data-api-origin="${ORIGIN}">
    <section class="band"><div class="wrap">
      <h1 class="section-title">Your receipts</h1>
      <p id="no-js">This page needs JavaScript. Turn it on, then reload the page.</p>
      <div id="status" role="status"></div>
      <div id="alert" role="alert"></div>
      <button id="retry" type="button" class="button button-outline-dark" hidden>Try again</button>
      <div id="receipts" hidden>
        <h2>Receipts</h2>
        <p id="receipts-empty" hidden></p>
        <ul id="receipts-list"></ul>
      </div>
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

const me: MeResponse = { role: 'customer', customer: { companyName: 'Juniper Freight' } };
const receipts: Receipt[] = [
  { id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d', title: 'Brake pads and rotors', date: '2026-03-03', sizeBytes: 1_234_567 },
  { id: 'b2c3d4e5-f6a7-4b8c-9d0e-1f2a3b4c5d6e', title: 'Oil <b>filter</b> & belts', date: '2025-11-20', sizeBytes: 3_960_000 },
];
const error = (status: number, code: string): Answer => ({ status, body: { error: { code, message: 'A message from the API.' } } });

function signedIn(list: Receipt[] = receipts): void {
  fake.answer('GET /api/me', { status: 200, body: me });
  fake.answer('GET /api/receipts', { status: 200, body: { receipts: list } });
}

function start(search = '') {
  document.body.innerHTML = PAGE;
  const assign = vi.fn();
  const done = initPortal(document, { location: { search, assign } }, fake.fetchImpl);
  return { assign, done };
}

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
const text = (id: string): string | null => $(id).textContent;

describe('loading', () => {
  it('says it is loading, plainly, with the list and the session line hidden', async () => {
    const held = { status: 200, body: { receipts }, wait: new Promise<void>(() => {}) };
    fake.answer('GET /api/me', { status: 200, body: me });
    fake.answer('GET /api/receipts', held);
    start();
    await flush();
    expect(text('status')).toBe('Loading your receipts…');
    expect($('status').dataset['notice']).toBe('loading');
    expect($('receipts').hidden).toBe(true);
    expect($('retry').hidden).toBe(true);
    expect(fake.calls.map(({ key }) => key).sort()).toEqual(['GET /api/me', 'GET /api/receipts']);
  });
});

describe('not signed in', () => {
  for (const [name, answers] of [
    ['/api/me', [error(401, 'signed_out'), { status: 200, body: { receipts } }]],
    ['/api/receipts', [{ status: 200, body: me }, error(401, 'signed_out')]],
  ] as const) {
    it(`goes to the customer sign-in on a 401 from ${name}`, async () => {
      fake.answer('GET /api/me', answers[0]);
      fake.answer('GET /api/receipts', answers[1]);
      const { assign, done } = start();
      await done;
      expect(text('status')).toBe('Taking you to sign in…');
      expect(assign).toHaveBeenCalledExactlyOnceWith(`${ORIGIN}/api/auth/customer/login`);
      expect($('receipts').hidden).toBe(true);
      expect([$('session').hidden, $('sign-out').hidden]).toEqual([true, true]);
    });
  }

  it("goes to the customer sign-in with an administrator's session", async () => {
    fake.answer('GET /api/me', { status: 200, body: { role: 'admin', email: 'staff@shop.example' } });
    fake.answer('GET /api/receipts', error(404, 'not_found'));
    const { assign, done } = start();
    await done;
    expect(assign).toHaveBeenCalledExactlyOnceWith(`${ORIGIN}/api/auth/customer/login`);
  });
});

describe('empty', () => {
  it('shows the heading and the empty text, and the session line', async () => {
    signedIn([]);
    const { done } = start();
    await done;
    expect($('receipts').hidden).toBe(false);
    expect($('receipts').querySelector('h2')?.textContent).toBe('Receipts');
    expect($('receipts-empty').hidden).toBe(false);
    expect(text('receipts-empty')).toBe(`No receipts yet. When ${SHOP} adds a receipt for your company, it shows up here.`);
    expect($('receipts-list').hidden).toBe(true);
    expect($('receipts-list').children).toHaveLength(0);
    expect($('session').hidden).toBe(false);
    expect(text('session-name')).toBe('Signed in as Juniper Freight');
    expect($('sign-out').hidden).toBe(false);
    expect(text('sign-out')).toBe('Sign out');
    expect(text('status')).toBe('');
    expect(text('alert')).toBe('');
  });

  it('leaves the sidebar as the page has it, its links from the app\'s root', async () => {
    signedIn([]);
    const { done } = start();
    await done;
    const links = [...$('app-nav').querySelectorAll('a')];
    expect(links.map((link) => [link.getAttribute('href'), link.textContent, link.getAttribute('aria-current')])).toEqual([
      ['/', SHOP, 'page'],
      ['/', 'Receipts', 'page'],
      ['tel:+16513840011', `Call ${PHONE}`, null],
    ]);
  });
});

describe('list', () => {
  it('shows one row per receipt in the order the API gives, with Open and Download', async () => {
    signedIn();
    const { done } = start();
    await done;
    expect($('receipts-empty').hidden).toBe(true);
    expect($('receipts-list').hidden).toBe(false);
    const rows = [...$('receipts-list').children] as HTMLElement[];
    expect(rows.map((row) => [row.tagName, row.className])).toEqual([
      ['LI', 'receipt'],
      ['LI', 'receipt'],
    ]);
    expect(rows.map((row) => row.querySelector('h3')?.textContent)).toEqual(['Brake pads and rotors', 'Oil <b>filter</b> & belts']);
    expect(rows[1]!.querySelector('b')).toBeNull();
    expect(rows.map((row) => row.querySelector('p')?.textContent)).toEqual(['Mar 3, 2026 · 1.2 MB', 'Nov 20, 2025 · 4 MB']);
    const links = [...rows[0]!.querySelectorAll('a')];
    expect(links.map((link) => [link.className, link.getAttribute('href'), link.textContent])).toEqual([
      ['text-link', `${ORIGIN}/api/receipts/${receipts[0]!.id}/file?disposition=inline`, 'Open receipt: Brake pads and rotors'],
      ['text-link', `${ORIGIN}/api/receipts/${receipts[0]!.id}/file?disposition=attachment`, 'Download receipt: Brake pads and rotors'],
    ]);
    expect(links.map((link) => link.querySelector('.visually-hidden')?.textContent)).toEqual([
      ' receipt: Brake pads and rotors',
      ' receipt: Brake pads and rotors',
    ]);
    expect([...rows[1]!.querySelectorAll('a')].map((link) => link.textContent)).toEqual([
      'Open receipt: Oil <b>filter</b> & belts',
      'Download receipt: Oil <b>filter</b> & belts',
    ]);
    expect(text('status')).toBe('');
  });

  it('shows the list, and not the empty text, for a single receipt', async () => {
    signedIn([receipts[0]!]);
    const { done } = start();
    await done;
    expect($('receipts-list').children).toHaveLength(1);
    expect($('receipts-list').hidden).toBe(false);
    expect($('receipts-empty').hidden).toBe(true);
  });
});

describe('error loading', () => {
  const failures: [string, Answer, Answer][] = [
    ['400 bad_request', { status: 200, body: me }, error(400, 'bad_request')],
    ['404 not_found', { status: 200, body: me }, error(404, 'not_found')],
    ['429 throttle', { status: 200, body: me }, { status: 429, body: { message: 'Too Many Requests' } }],
    ['500 server_error', { status: 200, body: me }, error(500, 'server_error')],
    ['502 upstream_error', { status: 200, body: me }, error(502, 'upstream_error')],
    ['no answer', { status: 200, body: me }, 'offline'],
    ['a failed /api/me', error(500, 'server_error'), { status: 200, body: { receipts } }],
  ];
  for (const [name, meAnswer, listAnswer] of failures) {
    it(`says it could not load the receipts after ${name}, with "Try again"`, async () => {
      fake.answer('GET /api/me', meAnswer);
      fake.answer('GET /api/receipts', listAnswer);
      const { assign, done } = start();
      await done;
      expect(text('alert')).toBe('We could not load your receipts. Check your connection and try again.');
      expect(text('status')).toBe('');
      expect($('retry').hidden).toBe(false);
      expect($('receipts').hidden).toBe(true);
      expect(assign).not.toHaveBeenCalled();
      expect(document.activeElement).not.toBe($('retry'));
    });
  }

  it('loads again on "Try again", and keeps focus on it when that fails too', async () => {
    fake.answer('GET /api/me', error(502, 'upstream_error'), error(502, 'upstream_error'), { status: 200, body: me });
    fake.answer('GET /api/receipts', 'offline', 'offline', { status: 200, body: { receipts } });
    const { done } = start();
    await done;
    const retry = $<HTMLButtonElement>('retry');
    // A browser moves focus off a button that becomes hidden; happy-dom does not, so the button is clicked without focus.
    expect(document.activeElement).toBe(document.body);
    retry.click();
    expect(retry.hidden).toBe(true);
    expect(text('status')).toBe('Loading your receipts…');
    expect(text('alert')).toBe('');
    await flush();
    expect(retry.hidden).toBe(false);
    expect(document.activeElement).toBe(retry);
    expect(text('alert')).toBe('We could not load your receipts. Check your connection and try again.');

    retry.click();
    await flush();
    expect(retry.hidden).toBe(true);
    expect(text('alert')).toBe('');
    expect($('receipts-list').children).toHaveLength(2);
    expect(text('session-name')).toBe('Signed in as Juniper Freight');
    expect(fake.calls.filter(({ key }) => key === 'GET /api/me')).toHaveLength(3);
  });
});

describe('?error=file', () => {
  it('says the receipt could not be opened, above the list', async () => {
    signedIn();
    const { done } = start('?error=file');
    await done;
    expect(text('alert')).toBe(`That receipt could not be opened. It may have been removed. Call ${SHOP} at ${PHONE} if you need it.`);
    expect($('receipts-list').children).toHaveLength(2);
    expect(text('status')).toBe('');
  });

  it('gives way to the load failure when the list does not load', async () => {
    fake.answer('GET /api/me', { status: 200, body: me });
    fake.answer('GET /api/receipts', error(500, 'server_error'));
    const { done } = start('?error=file');
    await done;
    expect(text('alert')).toBe('We could not load your receipts. Check your connection and try again.');
  });

  it('shows nothing for another error value', async () => {
    signedIn();
    const { done } = start('?error=signin');
    await done;
    expect(text('alert')).toBe('');
  });
});

describe('sign-out', () => {
  it('says it could not sign the customer out when the API fails', async () => {
    signedIn();
    fake.answer('POST /api/auth/logout', error(500, 'server_error'));
    const { assign, done } = start();
    await done;
    $('sign-out').click();
    await flush();
    expect(text('alert')).toBe('We could not sign you out. Try again.');
    expect([text('sign-out'), $<HTMLButtonElement>('sign-out').disabled]).toEqual(['Sign out', false]);
    expect(assign).not.toHaveBeenCalled();
    const logout = fake.calls.find(({ key }) => key === 'POST /api/auth/logout');
    expect(logout?.init.body).toBe('{}');
  });

  it('signs the customer out, through the sign-in host back to the app\'s own signed-out page', async () => {
    signedIn();
    const location = 'https://auth.portal.shop.example/logout?client_id=abc&logout_uri=https%3A%2F%2Fportal.shop.example%2Fsigned-out%2F';
    fake.answer('POST /api/auth/logout', { status: 200, body: { location } });
    const { assign, done } = start();
    await done;
    $('sign-out').click();
    expect(text('sign-out')).toBe('Signing out…');
    expect($<HTMLButtonElement>('sign-out').disabled).toBe(true);
    expect($('sign-out').querySelector('svg')).not.toBeNull();
    await flush();
    expect(assign).toHaveBeenCalledExactlyOnceWith(location);
  });
});

describe('the page', () => {
  it('throws when a hook of section 6.2 is missing', async () => {
    document.body.innerHTML = PAGE.replace('id="retry"', 'id="again"');
    await expect(initPortal(document, { location: { search: '', assign: vi.fn() } }, fake.fetchImpl)).rejects.toThrow('The page has no #retry.');
  });
});
