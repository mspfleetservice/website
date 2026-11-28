// The customer list: initAdmin (src/scripts/admin.ts) for this document, its window and its fetch.
import { initAdmin } from '../admin.ts';

void initAdmin(document, window, window.fetch.bind(window));
