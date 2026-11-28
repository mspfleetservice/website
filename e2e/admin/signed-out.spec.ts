/**
 * The admin app's /signed-out/ and /signed-out/no-access/ (section 6.7 of the
 * portal specification): their titles, headings, text and link, and that they
 * ask the API nothing and link only to this app. The fake API has no answers
 * set, so any request fails the test.
 */
import { business } from '../../src/data/business.ts';
import { errors, fail, stubPage } from '../fixtures/fake-api.ts';
import { originOf } from '../fixtures/servers.ts';
import { expect, tabKey, test } from '../fixtures/test.ts';

const adminOrigin = originOf('admin');
const signIn = { name: 'Sign in again', href: '/' } as const;

test.describe('/signed-out/', () => {
  test('says the administrator is signed out, with the one sign-in link, and asks the API nothing', async ({ page, api }) => {
    await page.goto('/signed-out/');
    await expect(page).toHaveTitle(`Signed out | ${business.name}`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('You are signed out.');
    const main = page.locator('#main');
    const link = main.getByRole('link', { name: signIn.name, exact: true });
    await expect(link).toHaveAttribute('href', signIn.href);
    await expect(link).toHaveClass(/(^| )text-link( |$)/);
    // Neither app links to the other (section 6.7).
    await expect(main.getByRole('link')).toHaveText([signIn.name]);
    expect(api.calls).toHaveLength(0);
  });

  test('with ?error=signin says the sign-in did not finish', async ({ page, api }) => {
    await page.goto('/signed-out/?error=signin');
    await expect(page.locator('#heading')).toHaveText('Sign-in did not finish. Try again.');
    await expect(page.locator('#main').getByRole('link')).toHaveText([signIn.name]);
    expect(api.calls).toHaveLength(0);
  });

  test('any other error value leaves the heading as it is', async ({ page }) => {
    await page.goto('/signed-out/?error=file');
    await expect(page.locator('#heading')).toHaveText('You are signed out.');
  });

  test('works from the keyboard: the skip link, then the link', async ({ page, browserName }) => {
    await page.goto('/signed-out/');
    const tab = tabKey(browserName);
    await page.keyboard.press(tab);
    await expect(page.getByRole('link', { name: 'Skip to main content' })).toBeFocused();
    await page.keyboard.press('Enter');
    await page.keyboard.press(tab);
    await expect(page.locator('#main').getByRole('link', { name: signIn.name, exact: true })).toBeFocused();
  });

  test('"Sign in again" opens the app\'s root, which goes on to the staff sign-in', async ({ page, api, apiOrigin }) => {
    api.on('GET /api/me', fail(errors.signedOut)).on('GET /api/admin/customers', fail(errors.signedOut));
    api.on('GET /api/auth/admin/login', stubPage('Staff sign in'));
    await page.goto('/signed-out/');
    await page.getByRole('link', { name: signIn.name, exact: true }).click();
    await expect(page).toHaveURL(`${apiOrigin}/api/auth/admin/login`);
    // The app's Referrer-Policy, strict-origin-when-cross-origin, sends the API the origin only.
    expect(api.callsTo('GET /api/me')[0]?.headers.referer).toBe(`${adminOrigin}/`);
  });

  test.describe('without JavaScript', () => {
    test.use({ javaScriptEnabled: false });

    test('still says the administrator is signed out, with the link', async ({ page }) => {
      await page.goto('/signed-out/?error=signin');
      await expect(page.locator('#heading')).toHaveText('You are signed out.');
      await expect(page.locator('#main').getByRole('link')).toHaveText([signIn.name]);
    });
  });
});

test.describe('/signed-out/no-access/', () => {
  test('says the login has no staff access, with the sign-in link', async ({ page, api }) => {
    await page.goto('/signed-out/no-access/');
    await expect(page).toHaveTitle(`No access | ${business.name}`);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('This login has no staff access.');
    const main = page.locator('#main');
    await expect(main.locator('.lede')).toHaveText("Ask the shop's administrator to check it.");
    await expect(main.getByRole('link')).toHaveText([signIn.name]);
    await expect(main.getByRole('link', { name: signIn.name, exact: true })).toHaveAttribute('href', signIn.href);
    expect(api.calls).toHaveLength(0);
  });

  test('works from the keyboard: the skip link, then the link', async ({ page, browserName }) => {
    await page.goto('/signed-out/no-access/');
    const tab = tabKey(browserName);
    await page.keyboard.press(tab);
    await expect(page.getByRole('link', { name: 'Skip to main content' })).toBeFocused();
    await page.keyboard.press('Enter');
    await page.keyboard.press(tab);
    await expect(page.locator('#main').getByRole('link', { name: signIn.name, exact: true })).toBeFocused();
  });
});
