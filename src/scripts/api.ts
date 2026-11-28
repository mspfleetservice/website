/**
 * The API client of the two apps' pages, the customer app on its own host
 * and the admin app on its own, and the page parts that every signed-in page
 * shares (section 6 of the portal specification).
 *
 * Every request goes to the origin in the page's <main data-api-origin="…">,
 * which AppPage.astro writes, with credentials: 'include' and the header
 * X-Portal-Request: 1 (section 4.1). The scripts never write a host name
 * themselves. A JSON body carries Content-Type: application/json and an
 * upload carries application/pdf; the API's CORS rule allows exactly those
 * two request headers (section 8.4). The responses are read with the types of
 * api/src/contract.ts, the types the handlers build them with.
 *
 * The page parts meet the markup only through the element hooks of section
 * 6.2, plus these conventions, which the stylesheet and the pages rely on:
 * - The session line #session (with #session-name in it) and the "Sign out"
 *   entry #sign-out sit at the bottom of the sidebar #app-nav; both are
 *   hidden until /api/me answers 200, and the script shows both.
 * - #status carries data-notice="loading" while it shows loading text and
 *   data-notice="success" while it shows a success notice; #alert is empty
 *   when there is no failure.
 * - Elements are shown and hidden with the hidden attribute.
 * - An icon in a control carries aria-hidden="true"; a working text replaces
 *   only the control's words and leaves its icons in place.
 * - A field error placeholder #<field>-error is filled with
 *   <span class="visually-hidden">Error: </span> and the message.
 * - A confirmation <dialog> holds the question as a p, then two buttons: the
 *   action first, then "Cancel".
 * The scripts write user data only as text or as elements they create.
 */
import type {
  AdminCustomerResponse,
  AdminCustomersResponse,
  ApiError,
  CreateCustomerRequest,
  CreateCustomerResponse,
  FileDisposition,
  LogoutResponse,
  MeResponse,
  ReceiptsResponse,
  Receipt,
  SessionRole,
  UploadReceiptQuery,
  UploadReceiptResponse,
} from '../../api/src/contract.ts';
import { formatDate, formatSize } from '../lib/format.ts';

/** The fetch the scripts call: the window's own in the browser, a fake in the tests. */
export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

/** What the scripts read from and do to their window. */
export interface PageWindow {
  readonly location: Pick<Location, 'search' | 'assign'>;
}

/**
 * The outcome of one API call. A response with a 2xx status is ok, with its
 * body; any other is not, with the error of its body when it has one. Status
 * 0 means no answer: the request failed, or an answer that should carry JSON
 * did not.
 */
export type ApiResult<T> =
  | { readonly ok: true; readonly status: number; readonly data: T }
  | { readonly ok: false; readonly status: number; readonly error: ApiError | null };

/** A failed result with no answer. */
const noAnswer = { ok: false, status: 0, error: null } as const;

/** The API's path IDs: UUID v4 in lowercase (section 4.1). */
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** Whether a value is an ID the API can hold. Any other ID is answered 404 by the API. */
export function isUuid(value: string): boolean {
  return uuid.test(value);
}

export interface Api {
  /** The API's origin, from the page's data-api-origin. */
  readonly origin: string;
  /** GET /api/me. */
  me(): Promise<ApiResult<MeResponse>>;
  /** POST /api/auth/logout. */
  logout(): Promise<ApiResult<LogoutResponse>>;
  /** GET /api/receipts. */
  receipts(): Promise<ApiResult<ReceiptsResponse>>;
  /** GET /api/admin/customers. */
  customers(): Promise<ApiResult<AdminCustomersResponse>>;
  /** POST /api/admin/customers. */
  createCustomer(body: CreateCustomerRequest): Promise<ApiResult<CreateCustomerResponse>>;
  /** GET /api/admin/customers/{customerId}. */
  customer(customerId: string): Promise<ApiResult<AdminCustomerResponse>>;
  /** POST /api/admin/customers/{customerId}/invitation. */
  resendInvitation(customerId: string): Promise<ApiResult<null>>;
  /** POST /api/admin/customers/{customerId}/disable. */
  disableLogin(customerId: string): Promise<ApiResult<null>>;
  /** POST /api/admin/customers/{customerId}/enable. */
  enableLogin(customerId: string): Promise<ApiResult<null>>;
  /** POST /api/admin/customers/{customerId}/receipts?date=…&title=…, with the PDF as the body. */
  uploadReceipt(customerId: string, query: UploadReceiptQuery, file: Blob): Promise<ApiResult<UploadReceiptResponse>>;
  /** DELETE /api/admin/customers/{customerId}/receipts/{receiptId}. */
  deleteReceipt(customerId: string, receiptId: string): Promise<ApiResult<null>>;
  /** The sign-in navigation of a role: /api/auth/{role}/login. */
  loginUrl(role: SessionRole): string;
  /** The customer's file navigation: /api/receipts/{receiptId}/file. */
  receiptFileUrl(receiptId: string, disposition: FileDisposition): string;
  /** The administrator's file navigation: /api/admin/customers/{customerId}/receipts/{receiptId}/file. */
  adminReceiptFileUrl(customerId: string, receiptId: string, disposition: FileDisposition): string;
}

/** A request body and its media type. */
interface RequestBody {
  readonly type: 'application/json' | 'application/pdf';
  readonly data: string | Blob;
}

/** An empty JSON object, the body of every POST that sends no fields. */
const emptyJson: RequestBody = { type: 'application/json', data: '{}' };

/** The error object of an error body, `{"error":{"code":…}}`, or null for any other body. */
function errorOf(body: unknown): ApiError | null {
  if (typeof body !== 'object' || body === null) return null;
  const { error } = body as { error?: unknown };
  if (typeof error !== 'object' || error === null) return null;
  return typeof (error as { code?: unknown }).code === 'string' ? (error as ApiError) : null;
}

/** The API client of a page: its origin comes from the page's <main data-api-origin>. */
export function createApi(doc: Document, fetchImpl: FetchLike): Api {
  const origin = doc.querySelector<HTMLElement>('main[data-api-origin]')?.dataset['apiOrigin'] ?? '';
  if (!origin.startsWith('https://')) throw new Error('The page names no API origin in <main data-api-origin>.');
  const id = encodeURIComponent;

  /**
   * One fetch call. `expects` says whether a 2xx answer carries a JSON body;
   * the routes that answer 204 carry none.
   */
  async function send<T>(method: 'GET' | 'POST' | 'DELETE', path: string, expects: 'json' | 'none', body?: RequestBody): Promise<ApiResult<T>> {
    const headers: Record<string, string> = { 'X-Portal-Request': '1' };
    const init: RequestInit = { method, credentials: 'include', headers };
    if (body) {
      headers['Content-Type'] = body.type;
      init.body = body.data;
    }
    try {
      const response = await fetchImpl(origin + path, init);
      if (response.ok) {
        if (expects === 'none') return { ok: true, status: response.status, data: null as T };
        return { ok: true, status: response.status, data: (await response.json()) as T };
      }
      const error = errorOf(await response.json().catch(() => null));
      return { ok: false, status: response.status, error };
    } catch {
      return noAnswer;
    }
  }

  const customerPath = (customerId: string): string => `/api/admin/customers/${id(customerId)}`;

  return {
    origin,
    me: () => send('GET', '/api/me', 'json'),
    logout: () => send('POST', '/api/auth/logout', 'json', emptyJson),
    receipts: () => send('GET', '/api/receipts', 'json'),
    customers: () => send('GET', '/api/admin/customers', 'json'),
    createCustomer: (body) =>
      send('POST', '/api/admin/customers', 'json', { type: 'application/json', data: JSON.stringify(body) }),
    customer: (customerId) => send('GET', customerPath(customerId), 'json'),
    resendInvitation: (customerId) => send('POST', `${customerPath(customerId)}/invitation`, 'none', emptyJson),
    disableLogin: (customerId) => send('POST', `${customerPath(customerId)}/disable`, 'none', emptyJson),
    enableLogin: (customerId) => send('POST', `${customerPath(customerId)}/enable`, 'none', emptyJson),
    uploadReceipt: (customerId, query, file) => {
      const search = new URLSearchParams({ date: query.date, title: query.title });
      return send('POST', `${customerPath(customerId)}/receipts?${search}`, 'json', { type: 'application/pdf', data: file });
    },
    deleteReceipt: (customerId, receiptId) =>
      send('DELETE', `${customerPath(customerId)}/receipts/${id(receiptId)}`, 'none'),
    loginUrl: (role) => `${origin}/api/auth/${role}/login`,
    receiptFileUrl: (receiptId, disposition) => `${origin}/api/receipts/${id(receiptId)}/file?disposition=${disposition}`,
    adminReceiptFileUrl: (customerId, receiptId, disposition) =>
      `${origin}${customerPath(customerId)}/receipts/${id(receiptId)}/file?disposition=${disposition}`,
  };
}

/** The element with an ID of section 6.2. A page without it is built wrong, so this throws. */
export function byId<T extends HTMLElement = HTMLElement>(doc: Document, id: string): T {
  const element = doc.getElementById(id);
  if (!element) throw new Error(`The page has no #${id}.`);
  return element as T;
}

/** The two notices of section 6.2: #status (role="status") and #alert (role="alert"). */
export interface Notices {
  /** Loading text in #status, plain. Clears #alert. */
  loading(text: string): void;
  /** A success notice in #status, on its rule. Clears #alert. */
  success(text: string): void;
  /** A failure notice in #alert, on its rule. Ends a loading notice; a success notice stays. */
  failure(text: string): void;
  /** Ends a loading notice; a success notice stays. */
  settle(): void;
}

export function notices(doc: Document): Notices {
  const status = byId(doc, 'status');
  const alert = byId(doc, 'alert');
  const show = (text: string, kind: 'loading' | 'success'): void => {
    alert.textContent = '';
    status.textContent = text;
    status.dataset['notice'] = kind;
  };
  const settle = (): void => {
    if (status.dataset['notice'] !== 'loading') return;
    status.textContent = '';
    delete status.dataset['notice'];
  };
  return {
    loading: (text) => show(text, 'loading'),
    success: (text) => show(text, 'success'),
    failure: (text) => {
      settle();
      alert.textContent = text;
    },
    settle,
  };
}

/**
 * The words of a control: each text node in it that holds more than white
 * space and is not inside an element hidden from assistive technology, such
 * as an icon with aria-hidden="true".
 */
function wordsOf(node: Node): Text[] {
  return [...node.childNodes].flatMap((child): Text[] => {
    if (child.nodeType === Node.TEXT_NODE) return (child as Text).data.trim() === '' ? [] : [child as Text];
    if (child.nodeType !== Node.ELEMENT_NODE || (child as Element).getAttribute('aria-hidden') === 'true') return [];
    return wordsOf(child);
  });
}

/**
 * Puts a button in its working state: disabled, with its working text when
 * it has one (section 6.2). The working text takes the place of the button's
 * words where they stand, so an icon and the element that holds the words
 * stay, as on the sidebar's "Sign out" entry, whose words the rail hides
 * (section 6.2). An aria-label, which names the button in place of its words
 * (https://www.w3.org/TR/accname-1.2/#computation-steps), says the working
 * text too. The returned function restores the words and the label and
 * enables the button. A disabled button is not a focusable area (HTML
 * Standard, https://html.spec.whatwg.org/multipage/interaction.html#focusable-area),
 * so a button that had focus may lose it to the body while it works, and
 * then gets it back. Focus the user moved on to another control stays there.
 */
export function busy(button: HTMLButtonElement, workingText?: string): () => void {
  const doc = button.ownerDocument;
  const words = wordsOf(button).map((word) => ({ word, data: word.data }));
  const ariaLabel = button.getAttribute('aria-label');
  const hadFocus = doc.activeElement === button;
  if (workingText !== undefined) {
    words.forEach(({ word }, index) => {
      word.data = index === 0 ? workingText : '';
    });
    if (ariaLabel !== null) button.setAttribute('aria-label', workingText);
  }
  button.disabled = true;
  return () => {
    for (const { word, data } of words) word.data = data;
    if (ariaLabel !== null) button.setAttribute('aria-label', ariaLabel);
    button.disabled = false;
    const active = doc.activeElement;
    if (hadFocus && (active === null || active === doc.body)) button.focus();
  };
}

/** Adds a token to, or takes it from, an element's aria-describedby list, keeping the others in order. */
function describedBy(input: HTMLElement, token: string, present: boolean): void {
  const tokens = (input.getAttribute('aria-describedby') ?? '').split(/\s+/).filter((item) => item !== '' && item !== token);
  if (present) tokens.push(token);
  if (tokens.length > 0) input.setAttribute('aria-describedby', tokens.join(' '));
  else input.removeAttribute('aria-describedby');
}

/**
 * Shows or clears the error of each field of a form, in the field error style
 * of section 6.2: the message in #<field>-error after a visually hidden
 * "Error: ", aria-invalid="true" on #<field>, and the error's ID in its
 * aria-describedby. `fields` lists the form's fields in their order; a field
 * without a message is cleared. Focus moves to the first field in error.
 * Returns whether any field is in error.
 */
export function showFieldErrors(
  doc: Document,
  fields: readonly string[],
  messages: Readonly<Partial<Record<string, string>>>,
): boolean {
  let first: HTMLElement | undefined;
  for (const field of fields) {
    const input = byId(doc, field);
    const placeholder = byId(doc, `${field}-error`);
    const message = messages[field];
    if (message === undefined) {
      placeholder.replaceChildren();
      placeholder.hidden = true;
      input.removeAttribute('aria-invalid');
      describedBy(input, placeholder.id, false);
      continue;
    }
    const prefix = doc.createElement('span');
    prefix.className = 'visually-hidden';
    prefix.textContent = 'Error: ';
    placeholder.replaceChildren(prefix, message);
    placeholder.hidden = false;
    input.setAttribute('aria-invalid', 'true');
    describedBy(input, placeholder.id, true);
    first ??= input;
  }
  if (first === undefined) return false;
  // One scroll, made by scrollIntoView, which honors the field's scroll margin,
  // which focus alone does not; and Safari does not scroll to a file input it
  // focuses at all.
  // The scroll is instant: the page's smooth scrolling is for its links, and a
  // smooth scroll started here never ran in WebKit on Linux, which left the
  // field under the window's edge.
  first.focus({ preventScroll: true });
  first.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  return true;
}

/**
 * A control whose accessible name carries more than its visible word: the
 * word, then a visually hidden span, so "Open" reads as "Open receipt: …"
 * (section 6.4).
 */
export function labelled<T extends HTMLElement>(element: T, word: string, hidden: string): T {
  const span = element.ownerDocument.createElement('span');
  span.className = 'visually-hidden';
  span.textContent = hidden;
  element.replaceChildren(word, span);
  return element;
}

/**
 * A link of the app pages: a .text-link. A link to a page of the same app is
 * written from the app's root, such as /customer/?id=…, because each app has
 * its own host (section 6).
 */
export function textLink(doc: Document, href: string, word: string, hidden: string): HTMLAnchorElement {
  const link = doc.createElement('a');
  link.className = 'text-link';
  link.href = href;
  return labelled(link, word, hidden);
}

/**
 * The start of a receipt row (section 6.2): li.receipt with the title as an
 * h3 and a line with the date and the size. The page adds its actions.
 */
export function receiptRow(doc: Document, receipt: Receipt): HTMLLIElement {
  const row = doc.createElement('li');
  row.className = 'receipt';
  const title = doc.createElement('h3');
  title.textContent = receipt.title;
  const line = doc.createElement('p');
  const date = doc.createElement('time');
  date.dateTime = receipt.date;
  date.textContent = formatDate(receipt.date);
  line.append(date, ` · ${formatSize(receipt.sizeBytes)}`);
  row.append(title, line);
  return row;
}

/**
 * The two buttons of a confirmation dialog, the action and "Cancel". Cancel
 * closes the dialog; so does Escape, which the browser handles itself.
 */
export function confirmation(dialog: HTMLDialogElement): { action: HTMLButtonElement; open(): void } {
  const [action, cancel] = dialog.querySelectorAll('button');
  if (!action || !cancel) throw new Error(`#${dialog.id} needs its action button and Cancel.`);
  cancel.addEventListener('click', () => dialog.close());
  action.addEventListener('click', () => dialog.close());
  return {
    action,
    // Focus starts on Cancel, the least destructive choice (section 6.2).
    open: () => {
      dialog.showModal();
      cancel.focus();
    },
  };
}

/**
 * Moves focus to an element that is not a control, as after a deletion takes
 * away the button that had it (WAI-ARIA APG, Dialog (Modal) pattern: focus goes
 * to an element that provides logical work flow,
 * https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/). The tabindex goes
 * again when focus leaves.
 */
export function focusElement(element: HTMLElement): void {
  element.tabIndex = -1;
  element.addEventListener('blur', () => element.removeAttribute('tabindex'), { once: true });
  element.focus();
}

/** What a signed-in page holds: its API client, its notices and its session line. */
export interface SignedInPage {
  readonly api: Api;
  readonly notice: Notices;
  /**
   * Calls `data` and, until the session line shows, GET /api/me with it. A 401
   * from either, or a session of the other role, sends the page to its sign-in
   * and gives null. A failed /api/me gives a failed result with no answer.
   */
  load<T>(data: () => Promise<ApiResult<T>>): Promise<ApiResult<T> | null>;
  /** Sends the page to the sign-in of its role. */
  signIn(): void;
}

/**
 * The parts of a signed-in page (section 6.2): at the bottom of the sidebar,
 * the session line, #session with "Signed in as {name}" in #session-name, and
 * below it the "Sign out" entry, #sign-out, both hidden until /api/me answers
 * 200; and the notices. The customer's page says "Taking you to sign in…"
 * before it leaves for the sign-in (section 6.4); the administrator's pages
 * leave without a notice (section 6.5).
 */
export function signedInPage(doc: Document, win: PageWindow, fetchImpl: FetchLike, role: SessionRole): SignedInPage {
  const api = createApi(doc, fetchImpl);
  const notice = notices(doc);
  const session = byId(doc, 'session');
  const sessionName = byId(doc, 'session-name');
  const signOut = byId<HTMLButtonElement>(doc, 'sign-out');
  let signedIn = false;

  const signIn = (): void => {
    if (role === 'customer') notice.loading('Taking you to sign in…');
    win.location.assign(api.loginUrl(role));
  };

  // Sign-out ends the session on the server, then goes where the API says:
  // the pool's managed-login logout, which comes back to this app's own
  // /signed-out/, or that page itself when there was no session (sections 4.4, 5.5).
  signOut.addEventListener('click', async () => {
    const done = busy(signOut, 'Signing out…');
    const result = await api.logout();
    if (result.ok && String(result.data.location).startsWith('https://')) {
      win.location.assign(result.data.location);
      return;
    }
    done();
    // On a phone the sidebar is open in the drawer, a modal dialog, and while
    // it is open everything outside it is inert, so the alert in main would
    // never be announced (HTML Standard, inert subtrees:
    // https://html.spec.whatwg.org/multipage/interaction.html#inert-subtrees).
    // Closing the drawer first gives focus back to "Menu", the control that
    // opened it (https://html.spec.whatwg.org/multipage/interactive-elements.html#close-the-dialog).
    const drawer = signOut.closest('dialog');
    if (drawer?.open) drawer.close();
    notice.failure('We could not sign you out. Try again.');
  });

  return {
    api,
    notice,
    signIn,
    async load(data) {
      const [me, result] = await Promise.all([signedIn ? null : api.me(), data()]);
      if (me?.status === 401 || result.status === 401 || (me?.ok && me.data.role !== role)) {
        signIn();
        return null;
      }
      if (me && !me.ok) return noAnswer;
      if (me) {
        sessionName.textContent = `Signed in as ${me.data.role === 'customer' ? me.data.customer.companyName : me.data.email}`;
        session.hidden = false;
        signOut.hidden = false;
        signedIn = true;
      }
      return result;
    },
  };
}
