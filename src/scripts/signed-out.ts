/**
 * /signed-out/ (section 6.7 of the portal specification). A sign-in that did
 * not finish comes back here with ?error=signin (section 4.4), and the
 * heading then says so. The page makes no request.
 *
 * initSignedOut does it for one document and its window;
 * src/scripts/entry/signed-out.ts calls it for the page, and the tests call
 * it with a test document, a fake window and a fake fetch. It takes a fetch
 * as every page script does (section 9.1), and never calls it.
 */
import { byId, type FetchLike } from './api.ts';

/** What the page reads from its window. */
export interface SignedOutWindow {
  readonly location: Pick<Location, 'search'>;
}

export function initSignedOut(doc: Document, win: SignedOutWindow, _fetchImpl: FetchLike): void {
  if (new URLSearchParams(win.location.search).get('error') !== 'signin') return;
  byId(doc, 'heading').textContent = 'Sign-in did not finish. Try again.';
}
