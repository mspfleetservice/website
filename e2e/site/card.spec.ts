/**
 * The card in the browser, the site as it ships while the fullSite switch of
 * src/data/options.ts is off: its home page renders the name, the card's
 * own description and the three link rows, Call, directions and email, and
 * nothing else; it does not scroll sideways at 320 CSS px (WCAG 2.2 1.4.10,
 * https://www.w3.org/TR/WCAG22/#reflow); each link row shows the white focus
 * ring, is a target of at least 24 by 24 CSS px and has text of at least
 * 4.5:1 (e2e/shared/contrast.ts); the page logs no console error; and its 404
 * page leads home. The guard fails any Content Security Policy violation and
 * any request to another origin. Its content keeps its build tests
 * (test/page.test.ts, test/not-found.test.ts).
 */
import type { ConsoleMessage, Page } from '@playwright/test';
import { business } from '../../src/data/business.ts';
import { card } from '../../src/data/card.ts';
import { options } from '../../src/data/options.ts';
import { addressText } from '../../src/lib/address.ts';
import { directionsHref, mailtoHref, telHref } from '../../src/lib/links.ts';
import { originOf } from '../fixtures/servers.ts';
import { expect, expectNoSidewaysScroll, focusOrder, tabKey, test } from '../fixtures/test.ts';
import { expectRingSizeAndContrast } from '../shared/contrast.ts';

const { address, phone } = business;
const street = addressText(address);

// With the switch on, the site's server serves the full site, whose browser tests are in e2e/full-site/.
test.skip(options.fullSite, 'The site ships the full site, so the card is not served.');

/** The card's links in order: accessible name, href and visible text. */
const LINKS = [
  { name: `Call ${phone.display}`, href: telHref(phone.e164), shown: `Call ${phone.display}` },
  { name: `Directions to ${street}`, href: directionsHref(street), shown: street },
  { name: `Email ${business.email}`, href: mailtoHref(business.email), shown: business.email },
] as const;

/**
 * Collects the console's error messages from here on. A browser logs a
 * document answered with status 404 as a resource that failed to load, so
 * that one message is left out for the path given as notFound.
 */
function consoleErrors(page: Page, notFound?: string): string[] {
  const errors: string[] = [];
  page.on('console', (message: ConsoleMessage) => {
    if (message.type() !== 'error') return;
    const { url } = message.location();
    const ownStatus = notFound !== undefined && url !== '' && new URL(url).pathname === notFound && message.text().startsWith('Failed to load resource: the server responded with a status of 404');
    if (!ownStatus) errors.push(message.text());
  });
  return errors;
}

/** Matches the parts in order with nothing else between them but white space, which the minified page leaves out between blocks. */
function inOrder(parts: readonly string[]): RegExp {
  return new RegExp(`^\\s*${parts.map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s*')}\\s*$`);
}

test('the home page renders the name, the description and the three links, and logs no console error', async ({ page }) => {
  const errors = consoleErrors(page);
  const response = await page.goto('/');
  expect(response?.status()).toBe(200);
  await expect(page).toHaveTitle(`${business.name} | Vehicle repair in Bloomington, MN`);
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(business.name);
  await expect(page.getByRole('heading')).toHaveCount(1);
  await expect(page.locator('header .description')).toHaveText(card.description);
  await expect(page.getByRole('navigation')).toHaveCount(0);
  await expect(page.getByRole('contentinfo')).toHaveCount(0);
  await expect(page.getByRole('img')).toHaveCount(0);
  await expect(page.getByRole('button')).toHaveCount(0);
  // The visually hidden words of the directions and email links are part of the page's text.
  await expect(page.locator('body')).toHaveText(inOrder([business.name, card.description, ...LINKS.map(({ name }) => name)]));

  const links = page.getByRole('link');
  await expect(links).toHaveCount(LINKS.length);
  for (const [index, { name, href, shown }] of LINKS.entries()) {
    const link = links.nth(index);
    await expect(link, name).toHaveAccessibleName(name);
    await expect(link, name).toHaveAttribute('href', href);
    await expect(link, name).toBeVisible();
    await expect(link, name).toContainText(shown);
  }
  await page.waitForLoadState('load');
  expect(errors, 'the console logged an error').toEqual([]);
});

test('does not scroll sideways at 320 CSS px, nor at the project width', async ({ page }) => {
  await page.goto('/');
  await expectNoSidewaysScroll(page);
  await page.setViewportSize({ width: 320, height: 640 });
  await expectNoSidewaysScroll(page);
  for (const { name } of LINKS) await expect(page.getByRole('link', { name, exact: true })).toBeInViewport({ ratio: 0 });
});

test('the keyboard reaches the three links in order, each with the white ring, a large target and text of at least 4.5:1', async ({ page, browserName }) => {
  await page.goto('/');
  const key = tabKey(browserName);
  // Each link's text, its visually hidden words included, is its accessible name.
  expect(await focusOrder(page, key, `a: ${LINKS.at(-1)!.name}`, LINKS.length)).toEqual(LINKS.map(({ name }) => `a: ${name}`));
  const links = page.getByRole('link');
  await links.first().focus();
  for (const [index, { name }] of LINKS.entries()) {
    if (index > 0) await page.keyboard.press(key);
    // The Call row's text is on its red blade, the ::before box behind it.
    await expectRingSizeAndContrast(links.nth(index), name, { before: index === 0 });
  }
});

test('the 404 page shows the name, says the page is not found and leads to the home page', async ({ page, browserName }) => {
  const errors = consoleErrors(page, '/no-such-page/');
  const response = await page.goto('/no-such-page/');
  expect(response?.status()).toBe(404);
  await expect(page).toHaveTitle(`Page not found | ${business.name}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Page not found');
  await expect(page.locator('header')).toHaveText(business.name);
  await expect(page.getByRole('main')).toContainText('There is no page at this address.');
  await expect(page.getByRole('navigation')).toHaveCount(0);
  await expect(page.getByRole('contentinfo')).toHaveCount(0);
  await expectNoSidewaysScroll(page);
  const links = page.getByRole('link');
  await expect(links).toHaveCount(1);
  const home = page.getByRole('link', { name: 'Go to the home page', exact: true });
  await expect(home).toHaveAttribute('href', '/');
  await page.keyboard.press(tabKey(browserName));
  await expectRingSizeAndContrast(home, 'home');
  await home.click();
  await expect(page).toHaveURL(`${originOf('site')}/`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(business.name);
  expect(errors, 'the console logged an error').toEqual([]);
});
