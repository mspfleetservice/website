/**
 * What every page of the admin app shares (sections 6.2, 6.8 and 9.3 of the
 * portal specification), page by page: the shell at its three widths, Sign
 * out last and never in a header, the focus order, reflow, text size, print
 * and the page without JavaScript; sign-out from the sidebar and the drawer;
 * the app's own 404 page; and the customer table and the customer page's
 * field errors and dialogs at 320 CSS pixels and at 200% text size.
 */
import type { Page } from '@playwright/test';
import { adminMe, adminReceipts, customerPage, customers, customersBody, ids } from '../fixtures/data.ts';
import { ok } from '../fixtures/fake-api.ts';
import { expect, expectModal, expectNoSidewaysScroll, pressEnterOn, test, textSize200 } from '../fixtures/test.ts';
import { describeAppPage, describeNotFound, describeSignOut, isPhone, openLoaded, type AppPageCase } from '../shared/app-pages.ts';

const customerList: AppPageCase = {
  app: 'admin',
  path: '/',
  status: 200,
  fake: (api) => api.on('GET /api/me', ok(adminMe)).on('GET /api/admin/customers', ok(customersBody)),
  ready: '#customers-table tbody tr',
  signedIn: true,
  brandCurrent: true,
  entries: [{ name: 'Customers', href: '/', current: 'page' }],
};

const customerDetail: AppPageCase = {
  app: 'admin',
  path: `/customer/?id=${ids.alder}`,
  status: 200,
  fake: (api) =>
    api.on('GET /api/me', ok(adminMe)).on('GET /api/admin/customers/{customerId}', ok(customerPage(customers.alder, adminReceipts))),
  ready: '#receipts-list > li',
  signedIn: true,
  // A page inside the Customers section: the entry is marked "true" and the shop's name is not current (section 6.2).
  brandCurrent: false,
  entries: [{ name: 'Customers', href: '/', current: 'true' }],
};

const signedOutPage = (path: string, ready: string): AppPageCase => ({
  app: 'admin',
  path,
  status: 200,
  fake: () => {},
  ready,
  signedIn: false,
  brandCurrent: false,
  entries: [],
});

for (const pageCase of [
  customerList,
  customerDetail,
  signedOutPage('/signed-out/', '#heading'),
  signedOutPage('/signed-out/no-access/', '#page-title'),
  { ...signedOutPage('/no-such-page/', '#page-title'), status: 404 } satisfies AppPageCase,
]) {
  describeAppPage(pageCase);
}

describeSignOut(customerList);
describeSignOut(customerDetail);

describeNotFound({
  app: 'admin',
  link: 'Go to the customer list',
  // The site's old paths and a page of the customer app: none is in this app.
  paths: ['/no-such-page/', '/admin/', '/portal/', '/signed-out/missing/', '/no-such-file.js'],
  root: { fake: customerList.fake, heading: 'Customers' },
});

test.describe('the customer table at 320 CSS pixels', () => {
  test('is the one part that scrolls sideways, inside its own scroller', async ({ page, api }, testInfo) => {
    test.skip(!isPhone(testInfo), 'The narrow width runs once per engine, in its phone project.');
    await page.setViewportSize({ width: 320, height: 640 });
    await openLoaded(page, api, customerList);
    await expectNoSidewaysScroll(page);
    const scroller = page.locator('.table-scroll');
    await expect(scroller).toHaveCSS('overflow-x', 'auto');
    const widths = await scroller.evaluate((element) => ({ content: element.scrollWidth, box: element.clientWidth }));
    expect(widths.content, `the table is ${widths.content} px wide in a scroller ${widths.box} px wide`).toBeGreaterThan(widths.box);
  });
});

/**
 * The customer page's field errors and dialogs, at 320 CSS pixels (WCAG 1.4.10, in the phone
 * projects) and at 200% text size (WCAG 1.4.4, at each project's viewport). Each criterion is
 * checked on its own, as WCAG states them; the two together are not required.
 */
const sizes = [
  {
    name: 'at 320 CSS pixels',
    phoneOnly: true,
    before: (page: Page) => page.setViewportSize({ width: 320, height: 640 }),
    after: async () => {},
  },
  { name: 'at 200% text size', phoneOnly: false, before: async () => {}, after: textSize200 },
] as const;

for (const size of sizes) {
  test.describe(`the customer page ${size.name}`, () => {
    test.beforeEach(async ({ page, api }, testInfo) => {
      test.skip(size.phoneOnly && !isPhone(testInfo), 'The narrow width runs once per engine, in its phone project.');
      await size.before(page);
      await openLoaded(page, api, customerDetail);
      await size.after(page);
    });

    test('shows the field errors without scrolling sideways', async ({ page }) => {
      await page.locator('#date').fill('');
      await page.locator('#upload-submit').click();
      for (const id of ['file', 'date', 'title']) await expect(page.locator(`#${id}-error`)).toBeVisible();
      await expectNoSidewaysScroll(page);
    });

    for (const [name, opener, dialog] of [
      ['"Turn off login"', '#turn-off', '#confirm-off'],
      ['"Delete"', '#receipts-list button', '#confirm-delete'],
    ] as const) {
      test(`the ${name} dialog fits the screen`, async ({ page }) => {
        await pressEnterOn(page, page.locator(opener).first());
        await expectModal(page.locator(dialog));
        const box = await page.locator(dialog).evaluate((element) => {
          const rect = element.getBoundingClientRect();
          return { left: rect.left, right: rect.right, width: window.innerWidth };
        });
        expect(box.left, `the dialog starts at ${box.left}`).toBeGreaterThanOrEqual(0);
        expect(box.right, `the dialog ends at ${box.right} in a window ${box.width} wide`).toBeLessThanOrEqual(box.width);
        for (const button of await page.locator(dialog).getByRole('button').all()) await expect(button).toBeInViewport();
        await expectNoSidewaysScroll(page);
      });
    }
  });
}
