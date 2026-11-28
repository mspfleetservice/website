/**
 * The admin app's root, https://{AdminDomain}/, the customer list and "Add
 * customer" (section 6.5 of the portal specification). The page loads the
 * session and the customers together and shows one table row per customer
 * with an "Open" link to its page, /customer/?id={id} on the same host. The form
 * creates a customer, which sends the invitation; the API checks the fields
 * (section 4.3) and the page shows its messages in the field error style. A
 * visitor without an administrator session is sent to the staff sign-in.
 *
 * initAdmin does it all for one document and its window;
 * src/scripts/entry/admin.ts calls it for the page, and the tests call it
 * with a test document, a fake window and a fake fetch.
 */
import type { AdminCustomer, CreateCustomerRequest, LoginStatus } from '../../api/src/contract.ts';
import { busy, byId, showFieldErrors, signedInPage, textLink, type FetchLike, type PageWindow } from './api.ts';

const text = {
  loading: 'Loading customers…',
  empty: 'No customers yet. Add the first one below.',
  loadFailed: 'We could not load the customers. Try again.',
  adding: 'Adding…',
  emailInUse: 'A login with this email already exists.',
  added: (email: string) => `Invitation sent to ${email}.`,
  addFailed: 'We could not add the customer. Try again.',
} as const;

/** The Login column (section 6.5). */
const loginText: Record<LoginStatus, string> = {
  invited: 'Invited, not signed in yet',
  active: 'Active',
  off: 'Turned off',
  reset_required: 'Password reset required',
  unknown: 'Unknown',
};

/** The form's fields in their order, each its input's ID and the API's name for it. */
const fields = [
  ['company-name', 'companyName'],
  ['contact-name', 'contactName'],
  ['email', 'email'],
  ['phone', 'phone'],
] as const;
const fieldIds = fields.map(([id]) => id);

/** Runs the page. The promise settles when the first load has ended. */
export async function initAdmin(doc: Document, win: PageWindow, fetchImpl: FetchLike): Promise<void> {
  const page = signedInPage(doc, win, fetchImpl, 'admin');
  const { api, notice } = page;
  const customers = byId(doc, 'customers');
  const empty = byId(doc, 'customers-empty');
  const table = byId<HTMLTableElement>(doc, 'customers-table');
  const body = table.tBodies[0];
  if (!body) throw new Error('The page has no tbody in #customers-table.');
  const retry = byId<HTMLButtonElement>(doc, 'retry');
  const form = byId<HTMLFormElement>(doc, 'add-customer');
  const submit = byId<HTMLButtonElement>(doc, 'add-submit');
  const input = (id: string): HTMLInputElement => byId<HTMLInputElement>(doc, id);

  const row = (customer: AdminCustomer): HTMLTableRowElement => {
    const tr = doc.createElement('tr');
    // A turned-off profile is off whatever Cognito says, as on the customer's page:
    // turning a login off sets the profile first (section 4.4).
    const login = customer.status === 'off' ? loginText.off : loginText[customer.login];
    for (const value of [customer.companyName, customer.contactName, customer.email, login]) {
      tr.insertCell().textContent = value;
    }
    // A page of the same app, from the app's root (section 6.5).
    const href = `/customer/?id=${encodeURIComponent(customer.id)}`;
    tr.insertCell().append(textLink(doc, href, 'Open', ` ${customer.companyName}`));
    return tr;
  };

  /**
   * Loads the list. On the first load and on "Try again" the page says it is
   * loading; after a customer is added it reloads without a notice, so the
   * success notice stays.
   */
  const load = async (mode: 'first' | 'retry' | 'refresh'): Promise<void> => {
    retry.hidden = true;
    if (mode !== 'refresh') notice.loading(text.loading);
    const result = await page.load(() => api.customers());
    if (!result) return;
    if (!result.ok) {
      notice.failure(text.loadFailed);
      retry.hidden = false;
      if (mode === 'retry') retry.focus();
      return;
    }
    const rows = result.data.customers.map(row);
    body.replaceChildren(...rows);
    table.hidden = rows.length === 0;
    empty.textContent = text.empty;
    empty.hidden = rows.length > 0;
    customers.hidden = false;
    notice.settle();
  };

  retry.addEventListener('click', () => void load('retry'));

  // The form is sent by script only: the page's CSP has form-action 'none' (section 6.1).
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    showFieldErrors(doc, fieldIds, {});
    const request: CreateCustomerRequest = {
      companyName: input('company-name').value,
      contactName: input('contact-name').value,
      email: input('email').value,
      // An empty phone means none (section 4.3).
      phone: input('phone').value,
    };
    const done = busy(submit, text.adding);
    const result = await api.createCustomer(request);
    done();
    if (result.status === 401) return page.signIn();
    if (result.ok) {
      notice.success(text.added(result.data.customer.email));
      form.reset();
      return load('refresh');
    }
    const { error } = result;
    if (error?.code === 'conflict' && error.reason === 'email_in_use') {
      showFieldErrors(doc, fieldIds, { email: text.emailInUse });
      return;
    }
    if (error?.code === 'invalid_request') {
      const messages = Object.fromEntries(fields.map(([id, name]) => [id, error.fields[name]]));
      if (showFieldErrors(doc, fieldIds, messages)) return;
    }
    notice.failure(text.addFailed);
  });

  await load('first');
}
