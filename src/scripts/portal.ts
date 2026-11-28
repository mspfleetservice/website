/**
 * The customer app's root, https://{PortalDomain}/, the customer's receipts
 * (section 6.4 of the portal specification). The page loads the session and
 * the receipts together, shows the session line in the sidebar and one row
 * per receipt, newest first as the API sorts them, each with an "Open" link
 * and a "Download" link to the file route. A visitor without a customer
 * session is sent to the customer sign-in.
 *
 * initPortal does it all for one document and its window;
 * src/scripts/entry/portal.ts calls it for the page, and the tests call it
 * with a test document, a fake window and a fake fetch.
 */
import type { Receipt } from '../../api/src/contract.ts';
import { business } from '../data/business.ts';
import { byId, receiptRow, signedInPage, textLink, type FetchLike, type PageWindow } from './api.ts';

const text = {
  loading: 'Loading your receipts…',
  empty: `No receipts yet. When ${business.name} adds a receipt for your company, it shows up here.`,
  loadFailed: 'We could not load your receipts. Check your connection and try again.',
  fileFailed: `That receipt could not be opened. It may have been removed. Call ${business.name} at ${business.phone.display} if you need it.`,
} as const;

/** Runs the page. The promise settles when the first load has ended. */
export async function initPortal(doc: Document, win: PageWindow, fetchImpl: FetchLike): Promise<void> {
  const page = signedInPage(doc, win, fetchImpl, 'customer');
  const { api, notice } = page;
  const receipts = byId(doc, 'receipts');
  const empty = byId(doc, 'receipts-empty');
  const list = byId(doc, 'receipts-list');
  const retry = byId<HTMLButtonElement>(doc, 'retry');
  // /api/receipts/{id}/file sends the customer back to this page, the app's root,
  // with ?error=file when the receipt is gone (section 4.4).
  const fileFailed = new URLSearchParams(win.location.search).get('error') === 'file';

  const row = (receipt: Receipt): HTMLLIElement => {
    const item = receiptRow(doc, receipt);
    const actions = doc.createElement('p');
    const hidden = ` receipt: ${receipt.title}`;
    actions.append(
      textLink(doc, api.receiptFileUrl(receipt.id, 'inline'), 'Open', hidden),
      ' ',
      textLink(doc, api.receiptFileUrl(receipt.id, 'attachment'), 'Download', hidden),
    );
    item.append(actions);
    return item;
  };

  const load = async (fromRetry: boolean): Promise<void> => {
    retry.hidden = true;
    notice.loading(text.loading);
    const result = await page.load(() => api.receipts());
    if (!result) return;
    if (!result.ok) {
      notice.failure(text.loadFailed);
      retry.hidden = false;
      if (fromRetry) retry.focus();
      return;
    }
    const rows = result.data.receipts.map(row);
    list.replaceChildren(...rows);
    list.hidden = rows.length === 0;
    empty.textContent = text.empty;
    empty.hidden = rows.length > 0;
    receipts.hidden = false;
    notice.settle();
    if (fileFailed) notice.failure(text.fileFailed);
  };

  retry.addEventListener('click', () => void load(true));
  await load(false);
}
