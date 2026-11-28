/**
 * The checks every page of the two apps shares, registered by each app's
 * pages.spec.ts for its own pages (sections 6.2, 6.8 and 9.3 of the portal
 * specification):
 * - the page: US English, kept out of search results, one navigation and one
 *   main landmark, none of the site's header, menu, call button or footer,
 *   no sideways scroll at the project's viewport, at 320 CSS pixels wide and
 *   at 200% text size (WCAG 1.4.10 and 1.4.4), and print;
 * - the shell at its three widths: at 1280 × 800 the open sidebar with the
 *   session line above Sign out, last and in view without scrolling; at 800
 *   CSS pixels the rail, each entry named by its words, Sign out last and icon
 *   only, and each entry's words a tooltip on focus and on hover that stays
 *   while the pointer moves onto it and that Escape hides (WCAG 1.4.13); on
 *   the phone the drawer, a modal dialog that "Menu" opens, that keeps focus
 *   inside, and that Escape and "Close menu" close, giving focus back to
 *   "Menu"; and the edges between them, the sidebar at 1024 CSS pixels, the
 *   rail at 1023 and at 640, and "Menu" at 639;
 * - Sign out, the sidebar's last entry, right after the session line, never
 *   in a header;
 * - the focus order from the top: the skip link, the shell, the content;
 * - the page with JavaScript off: the #no-js notice, no API call, and the
 *   sidebar as a plain list whose links still work;
 * - sign-out, from the sidebar or the drawer, and a failed sign-out started
 *   in the drawer, whose notice the user can see once the drawer has closed.
 * This module registers tests but is not a spec itself, so each app's specs
 * call it and its tests run in that app's projects.
 */
import type { Locator, Page, TestInfo } from '@playwright/test';
import { business } from '../../src/data/business.ts';
import { logoutBody } from '../fixtures/data.ts';
import { deferred, errors, fail, noAnswer, ok, type FakeApi } from '../fixtures/fake-api.ts';
import { originOf, type App } from '../fixtures/servers.ts';
import { expect, expectModal, expectNoSidewaysScroll, focusedName, pressEnterOn, tabKey, test, textSize200 } from '../fixtures/test.ts';

/** One entry of the sidebar after the shop's name: its words, its link and how it is marked current. */
export interface NavEntry {
  readonly name: string;
  readonly href: string;
  /** aria-current: "page" on the current page, "true" on a page inside the entry's section, or none. */
  readonly current?: 'page' | 'true';
}

/** One page of an app, as the shared checks open it. */
export interface AppPageCase {
  readonly app: Exclude<App, 'site'>;
  /** The path and query the page is opened at. */
  readonly path: string;
  /** The status the server answers the path with: 404 for the app's 404 page. */
  readonly status: 200 | 404;
  /** Answers the page's first requests. */
  readonly fake: (api: FakeApi) => void;
  /** An element that shows once the page is loaded. */
  readonly ready: string;
  /** Whether the page is signed in, with the session line and Sign out at the bottom of the sidebar. */
  readonly signedIn: boolean;
  /** Whether the shop's name, the link to the app's root, is marked as the current page. */
  readonly brandCurrent: boolean;
  /** The sidebar's entries after the shop's name, in order. */
  readonly entries: readonly NavEntry[];
}

/** The words a page's sign-out failure shows (section 6.4). */
export const signOutFailed = 'We could not sign you out. Try again.';

/** The #no-js notice of every app page (section 6.2). */
export const noJsText = 'This page needs JavaScript. Turn it on, then reload the page.';

/** The sidebar's label in each app (section 6.2). */
export const navLabel = { portal: `${business.name} customer app`, admin: `${business.name} admin app` } as const;

/** The help entry of every portal page: "Call {ShopPhone}", a tel: link (section 6.2). */
export const helpEntry: NavEntry = { name: `Call ${business.phone.display}`, href: `tel:${business.phone.e164}` };

/** Whether the test runs in a phone project, 390 × 844. */
export function isPhone(testInfo: TestInfo): boolean {
  return testInfo.project.name.endsWith('-phone');
}

/** Opens the page with its answers, checks the status of its first answer, and waits until it has loaded. */
export async function openLoaded(page: Page, api: FakeApi, pageCase: AppPageCase): Promise<void> {
  pageCase.fake(api);
  const response = await page.goto(pageCase.path);
  expect(response?.status(), `the status of ${pageCase.path}`).toBe(pageCase.status);
  await expect(page.locator(pageCase.ready).first()).toBeVisible();
  if (pageCase.signedIn) await expect(page.locator('#sign-out')).toHaveJSProperty('hidden', false);
}

/**
 * The sidebar's controls that are not hidden, in order, described as focusOrder describes them:
 * the shop's name, the entries, then Sign out when the page is signed in.
 */
export function expectedNav(pageCase: AppPageCase): string[] {
  return [`a: ${business.name}`, ...pageCase.entries.map(({ name }) => `a: ${name}`), ...(pageCase.signedIn ? ['#sign-out'] : [])];
}

/** The links and buttons of the sidebar that are not hidden, in document order, described as focusedName describes them. */
async function navControls(page: Page): Promise<string[]> {
  return page.locator('#app-nav').evaluate((nav) =>
    [...nav.querySelectorAll('a, button')]
      .filter((element) => element.closest('[hidden]') === null)
      .map((element) => {
        if (element.id) return `#${element.id}`;
        const label = element.getAttribute('aria-label');
        return `${element.tagName.toLowerCase()}: ${label ?? element.textContent?.replace(/\s+/g, ' ').trim() ?? ''}`;
      }),
  );
}

/** On the phone, opens the drawer, where the sidebar is; on a wider screen the sidebar is already open. */
export async function openSidebar(page: Page, testInfo: TestInfo): Promise<void> {
  if (!isPhone(testInfo)) return;
  await page.locator('#menu-open').click();
  await expect(page.locator('#app-drawer #app-nav')).toBeVisible();
}

/** The width of an element's box, in CSS pixels, rounded. */
async function widthOf(page: Page, selector: string): Promise<number> {
  return page.locator(selector).first().evaluate((element) => Math.round(element.getBoundingClientRect().width));
}

/** The middle of an element's box, in CSS pixels from the window's top left, rounded. */
async function centerOf(target: Locator): Promise<{ x: number; y: number }> {
  const box = await target.boundingBox();
  expect(box, 'the element has a box').not.toBeNull();
  return { x: Math.round((box?.x ?? 0) + (box?.width ?? 0) / 2), y: Math.round((box?.y ?? 0) + (box?.height ?? 0) / 2) };
}

/**
 * How a rail entry's words show: "shown" as a tooltip wider than 20 CSS
 * pixels that is the topmost element at its middle, "hidden" as words
 * visually hidden in 1 CSS pixel, or, in any other case, its width and what
 * covers it, so that a failure prints the numbers.
 */
async function tooltipOf(words: Locator): Promise<string> {
  return words.evaluate((element) => {
    const box = element.getBoundingClientRect();
    if (box.width <= 1) return 'hidden';
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    const onTop = hit !== null && element.contains(hit);
    if (box.width > 20 && onTop) return 'shown';
    return `${Math.round(box.width)} px wide at ${Math.round(box.left)}, ${Math.round(box.top)}, ${onTop ? 'on top' : `under ${hit?.outerHTML.slice(0, 60) ?? 'nothing'}`}`;
  });
}

/** The shell as the window's width makes it (section 6.2). */
interface Shell {
  /** The width of the sidebar in the page, 0 where it is not shown. */
  readonly nav: number;
  /** Whether the shop's name shows its words beside its mark. */
  readonly words: boolean;
  /** Whether the "Menu" button shows. */
  readonly menu: boolean;
  /** Where the page's content starts. */
  readonly main: number;
}

/** The sidebar from 1024 CSS pixels, the rail from 640 to 1023, and below 640 "Menu", with the sidebar in the drawer. */
const shells = {
  sidebar: { nav: 256, words: true, menu: false, main: 256 },
  rail: { nav: 64, words: false, menu: false, main: 64 },
  drawer: { nav: 0, words: false, menu: true, main: 0 },
} as const satisfies Record<string, Shell>;

/** The shell of the page at the window's current width. */
async function shellOf(page: Page): Promise<Shell> {
  return page.evaluate(() => {
    const width = (element: Element | null | undefined): number => Math.round(element?.getBoundingClientRect().width ?? 0);
    const nav = document.querySelector('body > #app-nav');
    return {
      nav: width(nav),
      words: width(nav?.querySelector('.app-brand .app-nav-text')) > 20,
      menu: width(document.getElementById('menu-open')) > 0,
      main: Math.round(document.getElementById('main')?.getBoundingClientRect().left ?? -1),
    };
  });
}

/** Registers the shared checks of one page of an app. */
export function describeAppPage(pageCase: AppPageCase): void {
  const nav = expectedNav(pageCase);

  test.describe(pageCase.path, () => {
    test('is in US English, kept out of search results, has one navigation and one main landmark and none of the site\'s parts, and does not scroll sideways', async ({ page, api }) => {
      await openLoaded(page, api, pageCase);
      await expect(page.locator('html')).toHaveAttribute('lang', 'en-US');
      await expect(page.locator('html')).not.toHaveClass(/(^| )no-js( |$)/);
      await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
      await expect(page.locator('#no-js')).toBeHidden();
      await expect(page.locator('nav, [role="navigation"]')).toHaveCount(1);
      await expect(page.locator('#app-nav')).toHaveAttribute('aria-label', navLabel[pageCase.app]);
      await expect(page.locator('main, [role="main"]')).toHaveCount(1);
      // The shell reuses the site's .menu-button as a style only (section 6.2).
      for (const sitePart of ['.site-header', '#site-menu', '.header-call', '.site-footer']) {
        await expect(page.locator(sitePart), `${sitePart} on an app page`).toHaveCount(0);
      }
      await expectNoSidewaysScroll(page);
    });

    test('has the shop\'s name, the app\'s entries and, when signed in, Sign out as the sidebar\'s last entry, never in a header', async ({ page, api }) => {
      await openLoaded(page, api, pageCase);
      expect(await navControls(page)).toEqual(nav);
      const brand = page.locator('#app-nav .app-brand');
      await expect(brand).toHaveAttribute('href', '/');
      await expect(brand).toHaveAttribute('aria-label', business.name);
      await (pageCase.brandCurrent ? expect(brand).toHaveAttribute('aria-current', 'page') : expect(brand).not.toHaveAttribute('aria-current'));
      const entries = page.locator('#app-nav .app-nav-list .app-nav-link');
      await expect(entries).toHaveCount(pageCase.entries.length);
      for (const [index, entry] of pageCase.entries.entries()) {
        const link = entries.nth(index);
        await expect(link).toHaveAttribute('aria-label', entry.name);
        await expect(link.locator('.app-nav-text')).toHaveText(entry.name);
        await expect(link).toHaveAttribute('href', entry.href);
        await (entry.current ? expect(link).toHaveAttribute('aria-current', entry.current) : expect(link).not.toHaveAttribute('aria-current'));
        // Each entry's icon is decoration; its words name it.
        await expect(link.locator('svg')).toHaveAttribute('aria-hidden', 'true');
      }
      if (pageCase.signedIn) {
        await expect(page.locator('#sign-out')).toHaveAttribute('aria-label', 'Sign out');
        await expect(page.locator('#sign-out .app-nav-text')).toHaveText('Sign out');
        await expect(page.locator('#session')).toHaveJSProperty('hidden', false);
        // The session line sits right above Sign out, the sidebar's last element (section 6.2).
        const order = await page.locator('#app-nav').evaluate((nav) => {
          const last = [...nav.querySelectorAll('*')].at(-1) ?? null;
          return {
            afterSession: nav.querySelector('#session')?.nextElementSibling?.id ?? '(none)',
            signOutIsLast: nav.querySelector('#sign-out')?.contains(last) ?? false,
          };
        });
        expect(order, 'the session line, then Sign out, end the sidebar').toEqual({ afterSession: 'sign-out', signOutIsLast: true });
      } else {
        await expect(page.locator('#sign-out')).toHaveCount(0);
        await expect(page.locator('#session')).toHaveCount(0);
      }
      await expect(page.locator('header #sign-out, header .app-sign-out')).toHaveCount(0);
      await expect(page.locator('header').filter({ hasText: 'Sign out' })).toHaveCount(0);
    });

    test('at 200% text size keeps all its content without scrolling sideways', async ({ page, api }) => {
      await openLoaded(page, api, pageCase);
      await textSize200(page);
      const size = await page.evaluate(() => getComputedStyle(document.body).fontSize);
      expect(size, `the body's text is ${size}`).toMatch(/^(3[0-9]|[4-9][0-9])(\.\d+)?px$/);
      await expectNoSidewaysScroll(page);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    });

    test('at 320 CSS pixels wide does not scroll sideways', async ({ page, api }, testInfo) => {
      test.skip(!isPhone(testInfo), 'The narrow width runs once per engine, in its phone project.');
      await page.setViewportSize({ width: 320, height: 640 });
      await openLoaded(page, api, pageCase);
      await expectNoSidewaysScroll(page);
      // Below 22.5rem "Menu" shows its icon only, and the word stays its name.
      await expect(page.getByRole('button', { name: 'Menu', exact: true })).toBeVisible();
    });

    test('prints only the main content', async ({ page, api }) => {
      await openLoaded(page, api, pageCase);
      await page.emulateMedia({ media: 'print' });
      for (const hidden of ['.skip-link', '.app-bar', '#app-nav']) await expect(page.locator(hidden), `${hidden} in print`).toBeHidden();
      for (const button of await page.locator('button').all()) await expect(button).toBeHidden();
      await expect(page.locator('#main h1')).toBeVisible();
      await expect(page.locator(pageCase.ready).first()).toBeVisible();
    });

    test('works from the keyboard: the skip link, then the shell, then the page\'s content; the skip link goes to the content', async ({ page, api, browserName }, testInfo) => {
      await openLoaded(page, api, pageCase);
      const tab = tabKey(browserName);
      // On the phone the sidebar is in the drawer, behind "Menu".
      const shell = isPhone(testInfo) ? ['#menu-open'] : nav;
      const stops: string[] = [];
      for (let press = 0; press <= shell.length; press += 1) {
        await page.keyboard.press(tab);
        stops.push(await focusedName(page));
      }
      expect(stops).toEqual(['a: Skip to main content', ...shell]);
      await page.keyboard.press(tab);
      const inMain = (): Promise<boolean> => page.evaluate(() => document.getElementById('main')?.contains(document.activeElement) ?? false);
      expect(await inMain(), `after the shell, focus is on ${await focusedName(page)}`).toBe(true);

      await page.locator('.skip-link').focus();
      await page.keyboard.press('Enter');
      await page.keyboard.press(tab);
      expect(await inMain(), `after the skip link, focus is on ${await focusedName(page)}`).toBe(true);
    });

    test.describe('the shell', () => {
      test('at 1280 × 800 is the open sidebar, its entries in words, with Sign out last and in view without scrolling', async ({ page, api }, testInfo) => {
        test.skip(isPhone(testInfo), 'The sidebar is the desktop viewport\'s.');
        await openLoaded(page, api, pageCase);
        await expect(page.locator('body > #app-nav')).toBeVisible();
        await expect(page.locator('#menu-open')).toBeHidden();
        const width = await widthOf(page, '#app-nav');
        expect(width, `the sidebar is ${width} px wide`).toBe(256);
        for (const words of await page.locator('#app-nav .app-nav-link:not([hidden]) .app-nav-text').all()) {
          await expect(words).toBeVisible();
          expect(await words.evaluate((element) => element.getBoundingClientRect().width), 'an entry\'s words show beside its icon').toBeGreaterThan(20);
        }
        if (pageCase.signedIn) {
          const signOut = page.locator('#app-nav').getByRole('button', { name: 'Sign out', exact: true });
          await expect(signOut).toBeVisible();
          const place = await signOut.evaluate((element) => {
            const sidebar = element.closest('nav');
            const box = element.getBoundingClientRect();
            return {
              bottom: Math.round(box.bottom),
              window: window.innerHeight,
              sidebarBottom: Math.round(sidebar?.getBoundingClientRect().bottom ?? -1),
              scrolled: [Math.round(window.scrollY), sidebar?.scrollTop ?? -1],
            };
          });
          expect(place.scrolled, 'nothing is scrolled').toEqual([0, 0]);
          expect(
            place.bottom <= place.window && place.bottom <= place.sidebarBottom,
            `Sign out ends at ${place.bottom}, the window at ${place.window}, the sidebar at ${place.sidebarBottom}`,
          ).toBe(true);
          await expect(signOut).toBeInViewport({ ratio: 1 });
          // The session line shows, in words, above Sign out.
          const session = page.locator('#session');
          await expect(session).toBeVisible();
          const [line, button] = await Promise.all([session.boundingBox(), signOut.boundingBox()]);
          const lineBottom = Math.round((line?.y ?? Number.NaN) + (line?.height ?? 0));
          const buttonTop = Math.round(button?.y ?? Number.NaN);
          expect(lineBottom <= buttonTop && (line?.height ?? 0) > 10, `the session line ends at ${lineBottom} and is ${Math.round(line?.height ?? -1)} px high, Sign out starts at ${buttonTop}`).toBe(true);
        }
      });

      test('at 800 CSS pixels wide is the rail of icons, each entry named by its words, with Sign out last and icon only', async ({ page, api, browserName }, testInfo) => {
        test.skip(isPhone(testInfo), 'The rail is checked in the desktop projects, at 800 CSS pixels.');
        await page.setViewportSize({ width: 800, height: 800 });
        await openLoaded(page, api, pageCase);
        await expect(page.locator('body > #app-nav')).toBeVisible();
        await expect(page.locator('#menu-open')).toBeHidden();
        const width = await widthOf(page, '#app-nav');
        expect(width, `the rail is ${width} px wide`).toBe(64);
        const mainLeft = await page.locator('#main').evaluate((element) => Math.round(element.getBoundingClientRect().left));
        expect(mainLeft, `the content starts at ${mainLeft} px, beside the rail`).toBeGreaterThanOrEqual(64);
        const rail = page.locator('#app-nav');
        for (const name of [business.name, ...pageCase.entries.map((entry) => entry.name)]) {
          await expect(rail.getByRole('link', { name, exact: true })).toBeVisible();
        }
        // The words are visually hidden: they name the entry, and show as its tooltip on focus and hover.
        for (const words of await rail.locator('.app-nav-link:not([hidden]) .app-nav-text').all()) {
          expect(await words.evaluate((element) => element.getBoundingClientRect().width), 'an entry\'s words are hidden in the rail').toBeLessThanOrEqual(1);
        }
        expect(await navControls(page)).toEqual(nav);
        if (pageCase.signedIn) {
          const signOut = rail.getByRole('button', { name: 'Sign out', exact: true });
          await expect(signOut).toBeInViewport({ ratio: 1 });
          expect(await widthOf(page, '#sign-out'), 'Sign out is the icon\'s square').toBe(48);
        }

        // The tooltip of the focused entry, which Escape hides until focus moves to another entry.
        const tab = tabKey(browserName);
        const brandWords = rail.locator('.app-brand .app-nav-text');
        await page.keyboard.press(tab);
        await page.keyboard.press(tab);
        await expect(rail.locator('.app-brand')).toBeFocused();
        expect(await brandWords.evaluate((element) => element.getBoundingClientRect().width), 'the focused entry shows its tooltip').toBeGreaterThan(20);
        await page.keyboard.press('Escape');
        expect(await brandWords.evaluate((element) => element.getBoundingClientRect().width), 'Escape hides the tooltip').toBeLessThanOrEqual(1);
        await page.keyboard.press(`Shift+${tab}`);
        await page.keyboard.press(tab);
        await expect(rail.locator('.app-brand')).toBeFocused();
        expect(await brandWords.evaluate((element) => element.getBoundingClientRect().width), 'focus coming back shows the tooltip again').toBeGreaterThan(20);
      });

      test('at 800 CSS pixels wide shows an entry\'s words while the pointer is over it, keeps them while the pointer moves onto them, and Escape hides them', async ({ page, api }, testInfo) => {
        test.skip(isPhone(testInfo), 'The rail is checked in the desktop projects, at 800 CSS pixels.');
        await page.setViewportSize({ width: 800, height: 800 });
        await openLoaded(page, api, pageCase);
        const rail = page.locator('#app-nav');
        const brand = rail.locator('.app-brand');
        // The first entry after the shop's name, or the shop's name on a page that has none.
        const entry = pageCase.entries.length > 0 ? rail.locator('.app-nav-list .app-nav-link').first() : brand;
        const words = entry.locator('.app-nav-text');
        const start = await centerOf(entry);
        await page.mouse.move(start.x, start.y);
        await expect.poll(() => tooltipOf(words), { message: `the tooltip of the entry under the pointer at ${start.x}, ${start.y}` }).toBe('shown');
        // The pointer crosses the gap between the entry and its tooltip in 2 px steps, and the tooltip stays (WCAG 1.4.13, hoverable).
        const tip = await centerOf(words);
        await page.mouse.move(tip.x, tip.y, { steps: Math.max(1, Math.ceil((tip.x - start.x) / 2)) });
        expect(await tooltipOf(words), `the tooltip with the pointer on it, at ${tip.x}, ${tip.y}`).toBe('shown');
        // Escape hides it while the pointer stays (WCAG 1.4.13, dismissible).
        await page.keyboard.press('Escape');
        await expect.poll(() => tooltipOf(words), { message: 'the tooltip after Escape' }).toBe('hidden');
        if (pageCase.entries.length > 0) {
          // The pointer moving onto another entry shows the tooltips again.
          const back = await centerOf(brand);
          await page.mouse.move(back.x, back.y, { steps: 4 });
          await expect.poll(() => tooltipOf(brand.locator('.app-nav-text')), { message: 'the tooltip of the shop\'s name under the pointer' }).toBe('shown');
        }
      });

      test('changes at the edges of its widths: the sidebar from 1024 CSS pixels, the rail from 640 to 1023, and "Menu" below 640', async ({ page, api }, testInfo) => {
        test.skip(isPhone(testInfo), 'The edges are checked in the desktop projects.');
        await openLoaded(page, api, pageCase);
        for (const [width, shell] of [
          [1024, 'sidebar'],
          [1023, 'rail'],
          [640, 'rail'],
          [639, 'drawer'],
        ] as const) {
          await page.setViewportSize({ width, height: 800 });
          await expect.poll(() => shellOf(page), { message: `the shell at ${width} CSS pixels wide is the ${shell}` }).toEqual(shells[shell]);
        }
      });

      test('on the phone, "Menu" opens the sidebar as a modal drawer with Sign out last, focus stays inside, and Escape and "Close menu" close it, giving focus back to "Menu"', async ({ page, api, browserName }, testInfo) => {
        test.skip(!isPhone(testInfo), 'The drawer is the phone viewport\'s.');
        await openLoaded(page, api, pageCase);
        const menu = page.getByRole('button', { name: 'Menu', exact: true });
        const drawer = page.locator('#app-drawer');
        await expect(menu).toBeVisible();
        await expect(menu).toHaveAttribute('aria-haspopup', 'dialog');
        await expect(menu).toHaveAttribute('aria-controls', 'app-drawer');
        await expect(page.locator('#app-nav')).toBeHidden();
        await expect(drawer).toBeHidden();

        await pressEnterOn(page, menu);
        await expectModal(drawer);
        await expect(page.getByRole('dialog', { name: 'Menu', exact: true })).toBeVisible();
        await expect(drawer.locator('#app-nav')).toBeVisible();
        expect(await navControls(page)).toEqual(nav);
        if (pageCase.signedIn) await expect(drawer.getByRole('button', { name: 'Sign out', exact: true })).toBeInViewport({ ratio: 1 });
        expect(await page.evaluate(() => getComputedStyle(document.documentElement).overflowY), 'the page behind the drawer does not scroll').toBe('hidden');

        // Tab and Shift+Tab stay among the drawer's controls; the one stop outside the page is the browser's own.
        const tab = tabKey(browserName);
        for (const key of [tab, `Shift+${tab}`]) {
          const visited: string[] = [];
          for (let press = 0; press < nav.length + 3; press += 1) {
            await page.keyboard.press(key);
            visited.push(
              await page.evaluate(() => {
                const element = document.activeElement;
                if (element === null || element === document.body) return 'the browser';
                return document.getElementById('app-drawer')?.contains(element) ? 'drawer' : `outside: ${element.outerHTML.slice(0, 80)}`;
              }),
            );
          }
          expect(visited.filter((stop) => stop.startsWith('outside')), `${key} left the drawer: ${visited.join(', ')}`).toEqual([]);
          expect(visited.filter((stop) => stop === 'drawer').length, `${key} stayed in the drawer`).toBeGreaterThanOrEqual(nav.length + 1);
        }

        await page.keyboard.press('Escape');
        await expect(drawer).toBeHidden();
        await expect(menu).toBeFocused();
        await expect(page.locator('body > #app-nav')).toHaveCount(1);

        await menu.click();
        await expectModal(drawer);
        await drawer.getByRole('button', { name: 'Close menu', exact: true }).click();
        await expect(drawer).toBeHidden();
        await expect(menu).toBeFocused();
        await expect(page.locator('body > #app-nav')).toHaveCount(1);
      });

      test('on the phone, the open drawer closes when the screen grows to the sidebar\'s width, and the sidebar is back in place', async ({ page, api }, testInfo) => {
        test.skip(!isPhone(testInfo), 'The drawer is the phone viewport\'s.');
        await openLoaded(page, api, pageCase);
        await page.locator('#menu-open').click();
        await expectModal(page.locator('#app-drawer'));
        await page.setViewportSize({ width: 1280, height: 800 });
        await expect(page.locator('#app-drawer')).toBeHidden();
        await expect(page.locator('body > #app-nav')).toBeVisible();
        expect(await widthOf(page, '#app-nav')).toBe(256);
      });
    });

    test.describe('without JavaScript', () => {
      test.use({ javaScriptEnabled: false });

      test('says the page needs JavaScript, asks the API nothing, and keeps the sidebar as a plain list whose links work', async ({ page, api }, testInfo) => {
        const response = await page.goto(pageCase.path);
        expect(response?.status(), `the status of ${pageCase.path}`).toBe(pageCase.status);
        await expect(page.locator('html')).toHaveClass(/(^| )no-js( |$)/);
        await expect(page.locator('#no-js')).toHaveText(noJsText);
        await expect(page.locator('#no-js')).toBeVisible();
        await expect(page.locator('#menu-open')).toBeHidden();
        await expect(page.locator('#session')).toBeHidden();
        await expect(page.locator('#sign-out')).toBeHidden();
        for (const form of await page.locator('form').all()) await expect(form).toBeHidden();
        const sidebar = page.locator('body > #app-nav');
        await expect(sidebar).toBeVisible();
        await expect(sidebar.getByRole('link', { name: business.name, exact: true })).toHaveAttribute('href', '/');
        for (const entry of pageCase.entries) await expect(sidebar.getByRole('link', { name: entry.name, exact: true })).toHaveAttribute('href', entry.href);
        if (isPhone(testInfo)) {
          const [list, main] = await Promise.all([sidebar.boundingBox(), page.locator('#main').boundingBox()]);
          expect(list && main && list.y + list.height <= main.y + 1, `the list ends at ${list ? list.y + list.height : -1}, the content starts at ${main?.y ?? -1}`).toBe(true);
        }
        await expectNoSidewaysScroll(page);
        expect(api.calls).toEqual([]);
      });
    });
  });
}

/**
 * Registers sign-out on a signed-in page: from the sidebar on a wide screen
 * and from the drawer on the phone. It ends the session through the stand-in
 * managed login and lands on the app's own /signed-out/; when it fails, the
 * drawer closes, focus goes back to "Menu", and the notice is in view.
 */
export function describeSignOut(pageCase: AppPageCase): void {
  test.describe(`"Sign out" on ${pageCase.path}`, () => {
    test('says it is signing out, ends the session through managed login, and lands on the app\'s /signed-out/', async ({ page, api, app }, testInfo) => {
      const gate = deferred();
      api.on('POST /api/auth/logout', async () => {
        await gate.promise;
        return ok(logoutBody(api.managedLogoutUrl));
      });
      await openLoaded(page, api, pageCase);
      await openSidebar(page, testInfo);
      const signOut = page.locator('#sign-out');
      await expect(signOut).toHaveText('Sign out');
      await signOut.click();
      await expect(signOut).toHaveText('Signing out…');
      await expect(signOut).toBeDisabled();
      expect(api.managedLogouts).toEqual([]);
      gate.release();
      await expect(page).toHaveURL(`${originOf(app)}/signed-out/`);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('You are signed out.');
      // The page went to the location the API answered, the managed-login logout, once (section 5.5).
      expect(api.managedLogouts.map(({ navigation }) => navigation)).toEqual([true]);
      const [call] = api.callsTo('POST /api/auth/logout');
      expect(call?.json).toEqual({});
      expect(call?.headers['content-type']).toBe('application/json');
      expect(call?.headers['x-portal-request']).toBe('1');
      expect(call?.headers['origin']).toBe(originOf(app));
    });

    for (const [name, reply] of [
      ['a server error', fail(errors.server)],
      ['no answer', noAnswer],
    ] as const) {
      test(`says sign-out failed after ${name}, where the user can see it, and the entry works again`, async ({ page, api, app }, testInfo) => {
        api.on('POST /api/auth/logout', reply);
        await openLoaded(page, api, pageCase);
        await openSidebar(page, testInfo);
        const signOut = page.locator('#sign-out');
        await signOut.click();
        const alert = page.locator('#alert');
        await expect(alert).toHaveText(signOutFailed);
        await expect(signOut).toHaveText('Sign out');
        await expect(signOut).toBeEnabled();
        await expect(page).toHaveURL(`${originOf(app)}${pageCase.path}`);
        if (isPhone(testInfo)) {
          // The drawer closed, so the alert is no longer behind its backdrop, and focus is back on "Menu".
          await expect(page.locator('#app-drawer')).toBeHidden();
          await expect(page.locator('#menu-open')).toBeFocused();
        }
        await expect(alert).toBeInViewport();
        const covered = await alert.evaluate((element) => {
          const box = element.getBoundingClientRect();
          const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
          return hit !== null && !element.contains(hit) ? hit.outerHTML.slice(0, 80) : '';
        });
        expect(covered, 'nothing covers the alert').toBe('');
      });
    }
  });
}

/** An app's own 404 page (section 6.8): the words of its link, the paths it answers, and the app's root its link opens. */
export interface NotFoundCase {
  readonly app: Exclude<App, 'site'>;
  readonly link: string;
  /** Paths with no file in the app, such as a page of the other app or one of the site's old paths. */
  readonly paths: readonly [string, ...string[]];
  /** The answers the app's root needs, and its heading once loaded. */
  readonly root: { readonly fake: (api: FakeApi) => void; readonly heading: string };
}

/** Registers the checks of an app's own 404 page (section 6.8), at paths that have no file in the app. */
export function describeNotFound({ app, link, paths, root }: NotFoundCase): void {
  test.describe('the app\'s own 404 page', () => {
    for (const path of paths) {
      test(`answers ${path} with status 404 and the app's 404 page`, async ({ page, api }) => {
        const response = await page.goto(path);
        expect(response?.status(), path).toBe(404);
        await expect(page).toHaveTitle(`Page not found | ${business.name}`);
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Page not found');
        await expect(page.locator('#main .lede')).toHaveText('There is no page at this address.');
        const home = page.locator('#main').getByRole('link', { name: link, exact: true });
        await expect(home).toHaveAttribute('href', '/');
        await expect(page.locator('#app-nav')).toHaveAttribute('aria-label', navLabel[app]);
        await expect(page.locator('#sign-out')).toHaveCount(0);
        expect(api.calls).toEqual([]);
      });
    }

    test(`"${link}" opens the app's root`, async ({ page, api }) => {
      root.fake(api);
      const response = await page.goto(paths[0]);
      expect(response?.status()).toBe(404);
      await page.locator('#main').getByRole('link', { name: link, exact: true }).click();
      await expect(page).toHaveURL(`${originOf(app)}/`);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(root.heading);
    });
  });
}
