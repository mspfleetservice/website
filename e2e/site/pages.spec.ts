/**
 * The site's two pages in the browser (section 9.3 of the portal
 * specification): the home page and the site's own 404 page load with no
 * Content Security Policy violation, no request to the API or any other
 * origin, and no sideways scroll, with JavaScript on and off. Their content
 * keeps its build tests; what these check is what only a browser shows.
 */
import { business } from '../../src/data/business.ts';
import { originOf } from '../fixtures/servers.ts';
import { expect, expectNoSidewaysScroll, test } from '../fixtures/test.ts';

const pages = [
  { path: '/', status: 200, title: `${business.name} | Fleet maintenance and repair in Bloomington, MN`, heading: 'Fleet maintenance and repair' },
  { path: '/no-such-page/', status: 404, title: `Page not found | ${business.name}`, heading: 'Page not found' },
] as const;

for (const javaScriptEnabled of [true, false]) {
  test.describe(`with JavaScript ${javaScriptEnabled ? 'on' : 'off'}`, () => {
    test.use({ javaScriptEnabled });

    for (const { path, status, title, heading } of pages) {
      test(`${path} answers ${status}, asks the API nothing and does not scroll sideways`, async ({ page, apiOrigin }) => {
        const toApi: string[] = [];
        page.on('request', (request) => {
          if (request.url().startsWith(apiOrigin)) toApi.push(request.url());
        });
        const response = await page.goto(path);
        expect(response?.status(), `the status of ${path}`).toBe(status);
        await expect(page).toHaveTitle(title);
        await expect(page.getByRole('heading', { level: 1 })).toContainText(heading);
        await expect(page.locator('html')).toHaveAttribute('lang', 'en-US');
        await expectNoSidewaysScroll(page);
        // The site makes no request to {ApiDomain} (section 9.3); the guard fails any other origin.
        await page.waitForLoadState('load');
        expect(toApi).toEqual([]);
      });
    }
  });
}

test('the 404 page says there is no page at this address and links to the home page', async ({ page }) => {
  await page.goto('/admin-old/missing/');
  const main = page.locator('#main');
  await expect(main.getByRole('heading', { level: 1 })).toHaveText('Page not found');
  await expect(main).toContainText('There is no page at this address.');
  const home = main.getByRole('link', { name: 'Go to the home page', exact: true });
  await expect(home).toHaveAttribute('href', '/');
  await home.click();
  await expect(page).toHaveURL(`${originOf('site')}/`);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Fleet maintenance and repair');
});
