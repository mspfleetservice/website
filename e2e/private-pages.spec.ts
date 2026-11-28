/**
 * What the five private and signed-out pages share (sections 6.2 and 9.3 of
 * the portal specification): the robots meta, the page script's absence
 * without JavaScript, no sideways scroll at the project's viewport, at 320 CSS
 * pixels and at 200% text size (WCAG 1.4.10 and 1.4.4), the dialogs fitting a
 * narrow screen, and print.
 */
import type { Page } from '@playwright/test';
import { adminMe, adminReceipts, customerMe, customerPage, customers, customersBody, ids, receiptsBody } from './fixtures/data.ts';
import { ok, type FakeApi } from './fixtures/fake-api.ts';
import { expect, expectModal, expectNoSidewaysScroll, pressEnterOn, test, textSize200 } from './fixtures/test.ts';

interface PrivatePage {
  readonly path: string;
  /** Answers the page's first requests. */
  readonly fake: (api: FakeApi) => void;
  /** An element that shows once the page is loaded. */
  readonly ready: string;
  /** Whether the page has a script that needs the API, and so a #no-js paragraph. */
  readonly needsJs: boolean;
}

const privatePages: readonly PrivatePage[] = [
  {
    path: '/portal/',
    fake: (api) => api.on('GET /api/me', ok(customerMe)).on('GET /api/receipts', ok(receiptsBody)),
    ready: '#receipts-list > li',
    needsJs: true,
  },
  {
    path: '/admin/',
    fake: (api) => api.on('GET /api/me', ok(adminMe)).on('GET /api/admin/customers', ok(customersBody)),
    ready: '#customers-table tbody tr',
    needsJs: true,
  },
  {
    path: `/admin/customer/?id=${ids.alder}`,
    fake: (api) =>
      api.on('GET /api/me', ok(adminMe)).on('GET /api/admin/customers/{customerId}', ok(customerPage(customers.alder, adminReceipts))),
    ready: '#receipts-list > li',
    needsJs: true,
  },
  { path: '/signed-out/', fake: () => {}, ready: '#heading', needsJs: false },
  { path: '/signed-out/no-access/', fake: () => {}, ready: '#page-title', needsJs: false },
];

/** Opens a page with its answers and waits until it has loaded. */
async function openLoaded(page: Page, api: FakeApi, privatePage: PrivatePage): Promise<void> {
  privatePage.fake(api);
  await page.goto(privatePage.path);
  await expect(page.locator(privatePage.ready).first()).toBeVisible();
}

const noJsText = 'This page needs JavaScript. Turn it on, then reload the page.';

for (const privatePage of privatePages) {
  test.describe(privatePage.path, () => {
    test('is kept out of search results, in US English, and does not scroll sideways', async ({ page, api }) => {
      await openLoaded(page, api, privatePage);
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
      await expect(page.locator('html')).toHaveAttribute('lang', 'en-US');
      await expect(page.locator('html')).not.toHaveClass(/(^| )no-js( |$)/);
      await expect(page.locator('#no-js')).toBeHidden();
      await expectNoSidewaysScroll(page);
    });

    test('at 200% text size keeps all its content without scrolling sideways', async ({ page, api }) => {
      await openLoaded(page, api, privatePage);
      await textSize200(page);
      expect(await page.evaluate(() => getComputedStyle(document.body).fontSize)).toMatch(/^(3[0-9]|[4-9][0-9])(\.\d+)?px$/);
      await expectNoSidewaysScroll(page);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    });

    test('at 320 CSS pixels wide does not scroll sideways', async ({ page, api }, testInfo) => {
      test.skip(!testInfo.project.name.endsWith('-phone'), 'The narrow width runs once per engine, in its phone project.');
      await page.setViewportSize({ width: 320, height: 640 });
      await openLoaded(page, api, privatePage);
      await expectNoSidewaysScroll(page);
    });

    test('prints only the main content', async ({ page, api }) => {
      await openLoaded(page, api, privatePage);
      await page.emulateMedia({ media: 'print' });
      for (const hidden of ['.skip-link', '.site-header', '.site-footer']) await expect(page.locator(hidden)).toBeHidden();
      for (const button of await page.locator('button').all()) await expect(button).toBeHidden();
      await expect(page.locator('#main h1')).toBeVisible();
      await expect(page.locator(privatePage.ready).first()).toBeVisible();
    });

    if (privatePage.needsJs) {
      test.describe('without JavaScript', () => {
        test.use({ javaScriptEnabled: false });

        test('says the page needs JavaScript', async ({ page, api }) => {
          await page.goto(privatePage.path);
          await expect(page.locator('#no-js')).toHaveText(noJsText);
          await expect(page.locator('#no-js')).toBeVisible();
          await expect(page.locator('#session')).toBeHidden();
          for (const form of await page.locator('form').all()) await expect(form).toBeHidden();
          expect(api.calls).toHaveLength(0);
        });
      });
    }
  });
}

test.describe('the customer table at 320 CSS pixels', () => {
  test('is the one part that scrolls sideways, inside its own scroller', async ({ page, api }, testInfo) => {
    test.skip(!testInfo.project.name.endsWith('-phone'), 'The narrow width runs once per engine, in its phone project.');
    await page.setViewportSize({ width: 320, height: 640 });
    await openLoaded(page, api, privatePages[1] as PrivatePage);
    await expectNoSidewaysScroll(page);
    const scroller = page.locator('.table-scroll');
    await expect(scroller).toHaveCSS('overflow-x', 'auto');
    const widths = await scroller.evaluate((element) => ({ content: element.scrollWidth, box: element.clientWidth }));
    expect(widths.content).toBeGreaterThan(widths.box);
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
      test.skip(size.phoneOnly && !testInfo.project.name.endsWith('-phone'), 'The narrow width runs once per engine, in its phone project.');
      await size.before(page);
      await openLoaded(page, api, privatePages[2] as PrivatePage);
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
        expect(box.left).toBeGreaterThanOrEqual(0);
        expect(box.right).toBeLessThanOrEqual(box.width);
        for (const button of await page.locator(dialog).getByRole('button').all()) await expect(button).toBeInViewport();
        await expectNoSidewaysScroll(page);
      });
    }
  });
}
