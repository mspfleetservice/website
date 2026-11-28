/**
 * /signed-out/ and /signed-out/no-access/ (section 6.7 of the portal
 * specification): their titles, headings, text and links, and that they ask
 * the API nothing. The fake API has no answers set, so any request fails the
 * test.
 */
import { business } from '../src/data/business.ts';
import { errors, fail, stubPage } from './fixtures/fake-api.ts';
import { expect, siteOrigin, tabKey, test } from './fixtures/test.ts';

const links = [
  { name: 'Sign in to see your receipts', href: '/portal/' },
  { name: 'Shop staff sign in', href: '/admin/' },
] as const;

test.describe('/signed-out/', () => {
  test('says the visitor is signed out, with the two sign-in links, and asks the API nothing', async ({ page, api }) => {
    await page.goto('/signed-out/');
    await expect(page).toHaveTitle(`Signed out | ${business.name}`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('You are signed out.');
    await expect(page.locator('#heading')).toHaveText('You are signed out.');
    const main = page.locator('#main');
    for (const { name, href } of links) {
      const link = main.getByRole('link', { name, exact: true });
      await expect(link).toHaveAttribute('href', href);
      await expect(link).toHaveClass(/(^| )text-link( |$)/);
    }
    await expect(main.getByRole('link')).toHaveText(links.map(({ name }) => name));
    expect(api.calls).toHaveLength(0);
  });

  test('with ?error=signin says the sign-in did not finish', async ({ page, api }) => {
    await page.goto('/signed-out/?error=signin');
    await expect(page.locator('#heading')).toHaveText('Sign-in did not finish. Try again.');
    await expect(page.locator('#main').getByRole('link')).toHaveText(links.map(({ name }) => name));
    expect(api.calls).toHaveLength(0);
  });

  test('any other error value leaves the heading as it is', async ({ page }) => {
    await page.goto('/signed-out/?error=file');
    await expect(page.locator('#heading')).toHaveText('You are signed out.');
  });

  test('works from the keyboard: the skip link, then the two links in order', async ({ page, browserName }) => {
    await page.goto('/signed-out/');
    const tab = tabKey(browserName);
    await page.keyboard.press(tab);
    await expect(page.getByRole('link', { name: 'Skip to main content' })).toBeFocused();
    await page.keyboard.press('Enter');
    for (const { name } of links) {
      await page.keyboard.press(tab);
      await expect(page.locator('#main').getByRole('link', { name, exact: true })).toBeFocused();
    }
  });

  test('"Sign in to see your receipts" opens /portal/, which goes on to the customer sign-in', async ({ page, api, apiOrigin }) => {
    api.on('GET /api/me', fail(errors.signedOut)).on('GET /api/receipts', fail(errors.signedOut));
    api.on('GET /api/auth/customer/login', stubPage('Sign in'));
    await page.goto('/signed-out/');
    await page.getByRole('link', { name: 'Sign in to see your receipts', exact: true }).click();
    await expect(page).toHaveURL(`${apiOrigin}/api/auth/customer/login`);
    // The site's Referrer-Policy, strict-origin-when-cross-origin, sends the API the origin only.
    expect(api.callsTo('GET /api/me')[0]?.headers.referer).toBe(`${siteOrigin}/`);
  });

  test.describe('without JavaScript', () => {
    test.use({ javaScriptEnabled: false });

    test('still says the visitor is signed out, with both links', async ({ page }) => {
      await page.goto('/signed-out/?error=signin');
      await expect(page.locator('#heading')).toHaveText('You are signed out.');
      await expect(page.locator('#main').getByRole('link')).toHaveText(links.map(({ name }) => name));
    });
  });
});

test.describe('/signed-out/no-access/', () => {
  test('says the login cannot open any receipts, with the shop\'s phone and the two sign-in links', async ({ page, api }) => {
    await page.goto('/signed-out/no-access/');
    await expect(page).toHaveTitle(`No access | ${business.name}`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('This login cannot open any receipts.');
    const main = page.locator('#main');
    await expect(main.locator('.lede')).toHaveText(`It may be turned off. Call ${business.name} at ${business.phone.display}.`);
    await expect(main.locator('.lede').getByRole('link', { name: business.phone.display, exact: true })).toHaveAttribute(
      'href',
      `tel:${business.phone.e164}`,
    );
    for (const { name, href } of links) await expect(main.getByRole('link', { name, exact: true })).toHaveAttribute('href', href);
    await expect(main.getByRole('link')).toHaveText([business.phone.display, ...links.map(({ name }) => name)]);
    expect(api.calls).toHaveLength(0);
  });

  test('works from the keyboard: the skip link, the phone, then the two links', async ({ page, browserName }) => {
    await page.goto('/signed-out/no-access/');
    const tab = tabKey(browserName);
    await page.keyboard.press(tab);
    await expect(page.getByRole('link', { name: 'Skip to main content' })).toBeFocused();
    await page.keyboard.press('Enter');
    for (const name of [business.phone.display, ...links.map((link) => link.name)]) {
      await page.keyboard.press(tab);
      await expect(page.locator('#main').getByRole('link', { name, exact: true })).toBeFocused();
    }
  });
});
