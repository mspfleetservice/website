/**
 * The site's two pages in the browser (section 9.3 of the portal
 * specification): the home page and the site's own 404 page load with no
 * Content Security Policy violation, no request to the API or any other
 * origin, and no sideways scroll, with JavaScript on and off. Their content
 * keeps its build tests; what these check is what only a browser shows,
 * such as the "Customer login" link as it is drawn: once in the Main
 * navigation and once in the footer, reached by the keyboard in order, with
 * the band's 3px focus ring, a target of at least 24 by 24 CSS px (WCAG 2.2
 * 2.5.8, https://www.w3.org/TR/WCAG22/#target-size-minimum) and text of at
 * least 4.5:1 (1.4.3, https://www.w3.org/TR/WCAG22/#contrast-minimum).
 */
import type { Locator } from '@playwright/test';
import { business } from '../../src/data/business.ts';
import { sections } from '../../src/data/sections.ts';
import { originOf } from '../fixtures/servers.ts';
import { expect, expectNoSidewaysScroll, focusOrder, pressEnterOn, tabKey, test } from '../fixtures/test.ts';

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

/** The channels of a computed `rgb()` or `rgba()` color, 0 to 255, and its alpha, 0 to 1. */
function channelsOf(color: string): { rgb: [number, number, number]; alpha: number } {
  const match = /^rgba?\((\d+(?:\.\d+)?), (\d+(?:\.\d+)?), (\d+(?:\.\d+)?)(?:, (\d*\.?\d+))?\)$/.exec(color);
  if (!match) throw new Error(`not an rgb() color: ${color}`);
  return { rgb: [Number(match[1]), Number(match[2]), Number(match[3])], alpha: match[4] === undefined ? 1 : Number(match[4]) };
}

/** The relative luminance of an sRGB color (WCAG 2.2, https://www.w3.org/TR/WCAG22/#dfn-relative-luminance). */
function luminanceOf(rgb: readonly number[]): number {
  const [red = 0, green = 0, blue = 0] = rgb.map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

/**
 * The focused link shows the dark band's ring, a 3px solid white outline; it is at least 24 by 24 CSS px;
 * and its text is at least 4.5:1 against the first opaque ground behind it.
 */
async function expectRingSizeAndContrast(link: Locator, where: string): Promise<void> {
  await expect(link, `the ${where} link must have keyboard focus`).toBeFocused();
  await expect(link, `the ${where} link's ring`).toHaveCSS('outline-style', 'solid');
  await expect(link, `the ${where} link's ring`).toHaveCSS('outline-width', '3px');
  await expect(link, `the ${where} link's ring`).toHaveCSS('outline-color', 'rgb(255, 255, 255)');
  const box = await link.boundingBox();
  expect(box?.width ?? 0, `the ${where} link's target width`).toBeGreaterThanOrEqual(24);
  expect(box?.height ?? 0, `the ${where} link's target height`).toBeGreaterThanOrEqual(24);
  const colors = await link.evaluate((element) => {
    let ground: Element | null = element;
    while (ground && /^(?:transparent|rgba\(0, 0, 0, 0\))$/.test(getComputedStyle(ground).backgroundColor)) ground = ground.parentElement;
    return { text: getComputedStyle(element).color, ground: ground ? getComputedStyle(ground).backgroundColor : 'rgb(255, 255, 255)' };
  });
  const text = channelsOf(colors.text);
  const ground = channelsOf(colors.ground);
  expect([text.alpha, ground.alpha], `the ${where} link's text and ground must be opaque: ${colors.text} on ${colors.ground}`).toEqual([1, 1]);
  const [lighter, darker] = [luminanceOf(text.rgb), luminanceOf(ground.rgb)].sort((a, b) => b - a) as [number, number];
  const contrast = (lighter + 0.05) / (darker + 0.05);
  expect(contrast, `the ${where} link's contrast, ${colors.text} on ${colors.ground}`).toBeGreaterThanOrEqual(4.5);
}

test('"Customer login" is once in the Main navigation and once in the footer, leads to this build\'s customer app and meets the target size and contrast', async ({
  page,
  env,
  browserName,
}) => {
  // Below 70rem the Main navigation is the panel of the "Menu" button; from 70rem it is an inline row.
  const phone = (page.viewportSize()?.width ?? 0) < 70 * 16;
  const href = `https://${env.portalDomain}/`;
  const key = tabKey(browserName);
  const name = { name: 'Customer login', exact: true } as const;
  await page.goto('/');

  const main = page.getByRole('navigation', { name: 'Main', exact: true });
  const footer = page.getByRole('navigation', { name: 'Footer', exact: true });
  const inHeader = main.getByRole('link', { ...name, includeHidden: true });
  const inFooter = footer.getByRole('link', name);
  await expect(page.getByRole('link', { ...name, includeHidden: true })).toHaveCount(2);
  await expect(inHeader).toHaveCount(1);
  await expect(inFooter).toHaveCount(1);
  await expect(inHeader).toHaveAttribute('href', href);
  await expect(inFooter).toHaveAttribute('href', href);

  const menuButton = main.getByRole('button', { name: 'Menu', exact: true });
  if (phone) {
    await expect(inHeader, 'the closed panel hides the link').toBeHidden();
    await pressEnterOn(page, menuButton);
    await expect(menuButton).toHaveAttribute('aria-expanded', 'true');
    await expectNoSidewaysScroll(page);
  } else {
    await expect(menuButton).toBeHidden();
    await page.getByRole('banner').getByRole('link', { name: business.name, exact: true }).focus();
  }
  await expect(inHeader).toBeVisible();
  // From "Menu" on the phone, or from the name on the desktop, the keyboard reaches the sections, then the login.
  expect(await focusOrder(page, key, 'a: Customer login', sections.length + 1)).toEqual([
    ...sections.map(({ label }) => `a: ${label}`),
    'a: Customer login',
  ]);
  await expectRingSizeAndContrast(inHeader, 'header');

  // In the footer it follows the menu's last section.
  await footer.getByRole('link', { name: sections.at(-1)?.label ?? '', exact: true }).focus();
  await page.keyboard.press(key);
  await expectRingSizeAndContrast(inFooter, 'footer');
});
