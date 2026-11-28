// The customer app's receipts page, its root: initPortal (src/scripts/portal.ts) for this document, its window and its fetch.
import { initPortal } from '../portal.ts';

void initPortal(document, window, window.fetch.bind(window));
