/**
 * https://{AdminDomain}/customer/?id={customerId}, one customer (section 6.6
 * of the portal specification): the details and the login status sentence, the login
 * actions, the upload form and the receipts list with "Open" and "Delete".
 * After each change the page reloads the customer without a loading notice,
 * so the success notice stays. A visitor without an administrator session is
 * sent to the staff sign-in.
 *
 * initAdminCustomer does it all for one document and its window;
 * src/scripts/entry/admin-customer.ts calls it for the page, and the tests
 * call it with a test document, a fake window and a fake fetch.
 */
import type { AdminCustomer, AdminCustomerResponse, AdminReceipt, LoginStatus } from '../../api/src/contract.ts';
import { dateInputValue } from '../lib/format.ts';
import {
  busy,
  byId,
  confirmation,
  focusElement,
  isUuid,
  labelled,
  receiptRow,
  showFieldErrors,
  signedInPage,
  textLink,
  type ApiResult,
  type FetchLike,
  type PageWindow,
} from './api.ts';

/** How long a temporary password works, in days (section 5.2). */
const temporaryPasswordDays = 7;

/** The largest PDF the API takes, in bytes (section 4.3). */
const maxFileBytes = 4_000_000;

const text = {
  loading: 'Loading customer…',
  notFound: 'This customer was not found.',
  loadFailed: 'We could not load the customer. Try again.',
  fileFailed: 'That receipt could not be opened.',
  noPhone: 'Not given',
  resent: (email: string) => `A new invitation was sent to ${email}. The old temporary password no longer works.`,
  resendFailed: 'We could not send the invitation again. Try again.',
  confirmOff: (company: string) =>
    `Turn off login for ${company}? They are signed out and cannot sign in until you turn it back on. Their receipts are kept.`,
  turnedOff: 'Login turned off.',
  offFailed: 'We could not turn off the login. Try again.',
  turnedOn: 'Login turned on.',
  onFailed: 'We could not turn the login back on. Try again.',
  chooseFile: 'Choose a PDF file.',
  notPdf: 'This file is not a PDF. Choose a PDF file.',
  tooLarge: 'The file must be 4 MB or smaller.',
  // The messages of section 4.3.
  noDate: 'Enter the receipt date.',
  noTitle: 'Enter a title of up to 120 characters on one line.',
  uploading: 'Uploading…',
  uploaded: 'Receipt added.',
  uploadFailed: 'The upload did not finish. Try again.',
  confirmDelete: (title: string, company: string) => `Delete "${title}"? ${company} will no longer see it.`,
  deleted: 'Receipt deleted.',
  deleteFailed: 'We could not delete the receipt. Try again.',
  emptyReceipts: 'No receipts for this customer yet.',
} as const;

/**
 * The login status sentence (section 6.6). Invited, active and off are the
 * specification's; the two states it gives no sentence for use the words of
 * the customer list (section 6.5).
 */
const loginSentence: Record<LoginStatus, string> = {
  invited: `Invitation sent. They have not signed in yet. A temporary password works for ${temporaryPasswordDays} days.`,
  active: 'They have signed in.',
  off: 'Login turned off. They cannot sign in. Their receipts are kept.',
  reset_required: 'Password reset required.',
  unknown: 'Login status unknown.',
};

/** The upload form's fields in their order. */
const uploadFields = ['file', 'date', 'title'] as const;

/** The answer for an ID that cannot be a customer's, so the page asks the API nothing. */
const notFound: ApiResult<AdminCustomerResponse> = { ok: false, status: 404, error: null };

/** Runs the page. The promise settles when the first load has ended. */
export async function initAdminCustomer(doc: Document, win: PageWindow, fetchImpl: FetchLike): Promise<void> {
  const page = signedInPage(doc, win, fetchImpl, 'admin');
  const { api, notice } = page;
  const query = new URLSearchParams(win.location.search);
  const customerId = query.get('id') ?? '';
  // The admin file route sends the administrator back to this page,
  // /customer/?id={customerId}&error=file, when the receipt is gone (section 4.4).
  const fileFailed = query.get('error') === 'file';

  const heading = doc.querySelector<HTMLElement>('#main h1');
  if (!heading) throw new Error('The page has no h1 in #main.');
  const section = byId(doc, 'customer');
  const back = byId(doc, 'back');
  const field = {
    company: byId(doc, 'c-company'),
    contact: byId(doc, 'c-contact'),
    email: byId(doc, 'c-email'),
    phone: byId(doc, 'c-phone'),
    login: byId(doc, 'c-login'),
  };
  const resend = byId<HTMLButtonElement>(doc, 'resend');
  const turnOff = byId<HTMLButtonElement>(doc, 'turn-off');
  const turnOn = byId<HTMLButtonElement>(doc, 'turn-on');
  const confirmOff = byId<HTMLDialogElement>(doc, 'confirm-off');
  const offQuestion = confirmOff.querySelector('p');
  if (!offQuestion) throw new Error('#confirm-off has no question.');
  const offDialog = confirmation(confirmOff);
  const confirmDelete = byId<HTMLDialogElement>(doc, 'confirm-delete');
  const deleteQuestion = byId(doc, 'confirm-delete-text');
  const deleteDialog = confirmation(confirmDelete);
  const upload = byId<HTMLFormElement>(doc, 'upload');
  const fileInput = byId<HTMLInputElement>(doc, 'file');
  const dateInput = byId<HTMLInputElement>(doc, 'date');
  const titleInput = byId<HTMLInputElement>(doc, 'title');
  const uploadSubmit = byId<HTMLButtonElement>(doc, 'upload-submit');
  const empty = byId(doc, 'receipts-empty');
  const list = byId(doc, 'receipts-list');

  /** The customer as last loaded. The actions are inside #customer, which shows only once it is. */
  let customer: AdminCustomer = { id: customerId, companyName: '', contactName: '', email: '', phone: null, status: 'active', login: 'unknown' };
  /** The receipt whose Delete opened the dialog, that button and its row. */
  let pending: { receipt: AdminReceipt; button: HTMLButtonElement; item: HTMLLIElement } | null = null;

  /** Shows the list, or its empty text when it has no rows. */
  const showRows = (): void => {
    const count = list.children.length;
    list.hidden = count === 0;
    empty.textContent = text.emptyReceipts;
    empty.hidden = count > 0;
  };

  const row = (receipt: AdminReceipt): HTMLLIElement => {
    const item = receiptRow(doc, receipt);
    const hidden = ` receipt: ${receipt.title}`;
    const remove = labelled(doc.createElement('button'), 'Delete', hidden);
    remove.type = 'button';
    remove.className = 'button button-outline-dark';
    remove.addEventListener('click', () => {
      pending = { receipt, button: remove, item };
      deleteQuestion.textContent = text.confirmDelete(receipt.title, customer.companyName);
      deleteDialog.open();
    });
    const actions = doc.createElement('p');
    actions.append(textLink(doc, api.adminReceiptFileUrl(customer.id, receipt.id, 'inline'), 'Open', hidden), ' ', remove);
    item.append(actions);
    return item;
  };

  const show = ({ customer: loaded, receipts }: AdminCustomerResponse): void => {
    customer = loaded;
    heading.textContent = loaded.companyName;
    field.company.textContent = loaded.companyName;
    field.contact.textContent = loaded.contactName;
    field.email.textContent = loaded.email;
    field.phone.textContent = loaded.phone ?? text.noPhone;
    // The login is off when the profile is turned off or Cognito has the user disabled;
    // "Turn login back on" sets both on again (section 4.4).
    const off = loaded.status === 'off' || loaded.login === 'off';
    field.login.textContent = off ? loginSentence.off : loginSentence[loaded.login];
    resend.hidden = off || loaded.login !== 'invited';
    turnOff.hidden = off;
    turnOn.hidden = !off;
    list.replaceChildren(...receipts.map(row));
    showRows();
    section.hidden = false;
  };

  /** Reloads the customer after a change. Gives whether it is shown again. */
  const refresh = async (): Promise<boolean> => {
    const result = await page.load(() => api.customer(customer.id));
    if (!result) return false;
    if (!result.ok) {
      notice.failure(result.status === 404 ? text.notFound : text.loadFailed);
      return false;
    }
    show(result.data);
    return true;
  };

  /**
   * Runs a login action from its button: the button is disabled while the
   * request runs; on success the notice shows and the customer reloads; then
   * focus goes to the button that is shown after it, `next`.
   */
  const act = async (
    button: HTMLButtonElement,
    call: () => Promise<ApiResult<null>>,
    success: () => string,
    failure: (result: ApiResult<null>) => string,
    next: HTMLButtonElement,
  ): Promise<void> => {
    const done = busy(button);
    const result = await call();
    done();
    if (result.status === 401) return page.signIn();
    if (!result.ok) return notice.failure(failure(result));
    notice.success(success());
    if ((await refresh()) && !next.hidden) next.focus();
  };

  resend.addEventListener('click', () =>
    act(
      resend,
      () => api.resendInvitation(customer.id),
      () => text.resent(customer.email),
      // already_signed_in and login_off carry the API's own message (section 4.4).
      (result) => (!result.ok && result.error?.code === 'conflict' ? result.error.message : text.resendFailed),
      resend,
    ),
  );

  turnOff.addEventListener('click', () => {
    offQuestion.textContent = text.confirmOff(customer.companyName);
    offDialog.open();
  });
  offDialog.action.addEventListener('click', () =>
    act(turnOff, () => api.disableLogin(customer.id), () => text.turnedOff, () => text.offFailed, turnOn),
  );
  turnOn.addEventListener('click', () =>
    act(turnOn, () => api.enableLogin(customer.id), () => text.turnedOn, () => text.onFailed, turnOff),
  );

  deleteDialog.action.addEventListener('click', async () => {
    if (!pending) return;
    const { receipt, button, item } = pending;
    pending = null;
    const done = busy(button);
    const result = await api.deleteReceipt(customer.id, receipt.id);
    if (result.status === 401) return page.signIn();
    if (!result.ok) {
      done();
      notice.failure(text.deleteFailed);
      button.focus();
      return;
    }
    notice.success(text.deleted);
    // The receipt is gone even when the reload fails, so its row goes now.
    item.remove();
    showRows();
    await refresh();
    // The row and its button are gone, so focus goes to the list, or to its empty text.
    focusElement(list.hidden ? empty : list);
  });

  const today = (): void => {
    dateInput.value = dateInputValue(new Date());
  };

  // The form is sent by script only: the page's CSP has form-action 'none' (section 6.1).
  upload.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (uploadSubmit.disabled) return;
    const file = fileInput.files?.[0];
    const date = dateInput.value;
    const title = titleInput.value.trim();
    const checked = showFieldErrors(doc, uploadFields, {
      file: !file ? text.chooseFile : file.size > maxFileBytes ? text.tooLarge : undefined,
      date: date === '' ? text.noDate : undefined,
      title: title === '' ? text.noTitle : undefined,
    });
    if (checked || !file) return;
    const done = busy(uploadSubmit, text.uploading);
    const result = await api.uploadReceipt(customer.id, { date, title }, file);
    done();
    if (result.status === 401) return page.signIn();
    if (result.ok) {
      notice.success(text.uploaded);
      upload.reset();
      today();
      await refresh();
      return;
    }
    const { error } = result;
    if (error?.code === 'not_pdf' || error?.code === 'too_large') {
      showFieldErrors(doc, uploadFields, { file: error.code === 'not_pdf' ? text.notPdf : text.tooLarge });
      return;
    }
    // An invalid_request names its fields, so its messages show as their field errors rather
    // than the general failure of section 6.6 (WCAG 3.3.1 Error Identification,
    // https://www.w3.org/WAI/WCAG22/Understanding/error-identification.html).
    if (error?.code === 'invalid_request' && showFieldErrors(doc, uploadFields, error.fields)) return;
    notice.failure(text.uploadFailed);
  });

  today();
  notice.loading(text.loading);
  const result = await page.load(() => (isUuid(customerId) ? api.customer(customerId) : Promise.resolve(notFound)));
  if (!result) return;
  if (!result.ok) {
    if (result.status === 404) {
      notice.failure(text.notFound);
      back.hidden = false;
    } else {
      notice.failure(text.loadFailed);
    }
    return;
  }
  show(result.data);
  notice.settle();
  if (fileFailed) notice.failure(text.fileFailed);
}
