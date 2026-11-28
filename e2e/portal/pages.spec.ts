/**
 * What every page of the customer app shares (sections 6.2, 6.8 and 9.3 of
 * the portal specification), page by page: the shell at its three widths,
 * Sign out last and never in a header, the focus order, reflow, text size,
 * print and the page without JavaScript; sign-out from the sidebar and the
 * drawer; and the app's own 404 page.
 */
import { customerMe, receiptsBody } from '../fixtures/data.ts';
import { ok } from '../fixtures/fake-api.ts';
import { describeAppPage, describeNotFound, describeSignOut, helpEntry, type AppPageCase } from '../shared/app-pages.ts';

const receipts: AppPageCase = {
  app: 'portal',
  path: '/',
  status: 200,
  fake: (api) => api.on('GET /api/me', ok(customerMe)).on('GET /api/receipts', ok(receiptsBody)),
  ready: '#receipts-list > li',
  signedIn: true,
  brandCurrent: true,
  entries: [{ name: 'Receipts', href: '/', current: 'page' }, helpEntry],
};

const signedOutPage = (path: string, ready: string): AppPageCase => ({
  app: 'portal',
  path,
  status: 200,
  fake: () => {},
  ready,
  signedIn: false,
  brandCurrent: false,
  entries: [helpEntry],
});

for (const pageCase of [
  receipts,
  signedOutPage('/signed-out/', '#heading'),
  signedOutPage('/signed-out/no-access/', '#page-title'),
  { ...signedOutPage('/no-such-page/', '#page-title'), status: 404 } satisfies AppPageCase,
]) {
  describeAppPage(pageCase);
}

describeSignOut(receipts);

describeNotFound({
  app: 'portal',
  link: 'Go to your receipts',
  // A page of the admin app, the site's old path and a file: none is in this app.
  paths: ['/no-such-page/', '/customer/', '/portal/', '/no-such-file.js'],
  root: { fake: receipts.fake, heading: 'Your receipts' },
});
