/**
 * The test function of the browser tests, with their fixtures (section 9.3
 * of the portal specification):
 * - `apiOrigin`: https://{ApiDomain} of the build under test, read from the
 *   data-api-origin of its /portal/ page, so the tests follow the build's
 *   environment;
 * - `api`: the fake API (fake-api.ts), installed on the page; the test fails
 *   when the page asked it for an unknown route or one with no answer set;
 * - `guard`, which runs in every test by itself: the test fails on any
 *   securitypolicyviolation event, on any request to an origin other than the
 *   page's own and https://{ApiDomain}, and on any uncaught script error. A
 *   request to another origin is also stopped before it leaves the browser.
 *
 * It also holds the checks several specs share: no sideways page scroll, a
 * focused element in view below the sticky header, the Tab key of each engine,
 * and 200% text size.
 */
import { expect, test as base, type Locator, type Page } from '@playwright/test';
import { FakeApi } from './fake-api.ts';

/** The test site's origin, the web server of playwright.config.ts. */
export const siteOrigin = 'http://localhost:4321';

declare global {
  interface Window {
    /** The guard's binding: the init script reports each securitypolicyviolation event through it. */
    __reportCspViolation?: (text: string) => void;
    /** The binding of recordStatus: each new text of #status. */
    __reportStatus?: (text: string) => void;
  }
}

/** What the guard found in one test. */
export interface Guard {
  readonly problems: string[];
}

interface TestFixtures {
  api: FakeApi;
  guard: Guard;
}

interface WorkerFixtures {
  apiOrigin: string;
}

export const test = base.extend<TestFixtures, WorkerFixtures>({
  apiOrigin: [
    async ({}, use) => {
      const html = await (await fetch(`${siteOrigin}/portal/`)).text();
      const origin = /<main[^>]* data-api-origin="(https:\/\/[a-z0-9.-]+)"/.exec(html)?.[1];
      if (!origin) throw new Error('The built /portal/ page names no API origin in <main data-api-origin>.');
      await use(origin);
    },
    { scope: 'worker' },
  ],

  guard: [
    async ({ page, apiOrigin }, use) => {
      const problems: string[] = [];
      await page.exposeFunction('__reportCspViolation', (text: string) => {
        problems.push(`Content Security Policy violation: ${text}`);
      });
      await page.addInitScript(() => {
        window.addEventListener(
          'securitypolicyviolation',
          (event) => {
            window.__reportCspViolation?.(
              `${event.effectiveDirective} blocked ${event.blockedURI || '(inline)'} on ${event.documentURI}`,
            );
          },
          true,
        );
      });
      const allowed = new Set([siteOrigin, apiOrigin]);
      // A data: or blob: URL never leaves the browser, so only network URLs count.
      const foreign = (url: URL): boolean => /^(?:https?|wss?):$/.test(url.protocol) && !allowed.has(url.origin);
      page.on('request', (request) => {
        if (foreign(new URL(request.url()))) problems.push(`request to another origin: ${request.url()}`);
      });
      // Nothing may leave for another origin, such as the live site: such a request is stopped here.
      await page.route(foreign, (route) => route.abort('blockedbyclient'));
      page.on('pageerror', (error) => problems.push(`uncaught script error: ${error.message}`));
      await use({ problems });
      // A violation is reported by an event task; let a late one arrive before the check.
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(problems, 'the page broke its policy or reached another origin').toEqual([]);
    },
    { auto: true },
  ],

  api: async ({ page, apiOrigin, browserName }, use) => {
    const api = new FakeApi(apiOrigin, siteOrigin, browserName === 'webkit');
    await api.install(page);
    await use(api);
    expect(api.problems, 'the page asked the fake API for something it has no answer for').toEqual([]);
  },
});

export { expect };

/**
 * Records every text #status shows, in order, leaving out its empty state, across the page's documents,
 * so a test can read a notice the page shows just before it leaves, such as
 * "Taking you to sign in…". Call it before the page is opened.
 */
export async function recordStatus(page: Page): Promise<string[]> {
  const shown: string[] = [];
  await page.exposeFunction('__reportStatus', (text: string) => {
    shown.push(text);
  });
  await page.addInitScript(() => {
    let last: string | null = null;
    new MutationObserver(() => {
      const text = document.getElementById('status')?.textContent ?? null;
      if (text === null || text === last) return;
      last = text;
      if (text !== '') window.__reportStatus?.(text);
    }).observe(document, { childList: true, characterData: true, subtree: true });
  });
  return shown;
}

/** The page scrolls sideways at the current viewport: its content is wider than the viewport. */
export async function expectNoSidewaysScroll(page: Page): Promise<void> {
  const widths = await page.evaluate(() => ({
    content: document.documentElement.scrollWidth,
    viewport: document.documentElement.clientWidth,
  }));
  expect(widths.content, 'the page must not scroll sideways').toBeLessThanOrEqual(widths.viewport);
}

/**
 * The element has focus and sits in the viewport, wholly below the sticky
 * header. The page may scroll smoothly, so the check waits for it to settle.
 */
export async function expectFocusedInView(target: Locator): Promise<void> {
  await expect(target).toBeFocused();
  try {
    await expect
      .poll(
        () =>
          target.evaluate((element) => {
            const header = document.querySelector('.site-header');
            const top = header && getComputedStyle(header).position === 'sticky' ? header.getBoundingClientRect().bottom : 0;
            const box = element.getBoundingClientRect();
            // Layout is in fractions of a pixel and scrolling is in whole pixels, so allow one pixel either way.
            if (box.top >= top - 1 && box.bottom <= window.innerHeight + 1) return 'in view';
            // The numbers are the answer, so a failure shows where the field was.
            return `field ${Math.round(box.top)} to ${Math.round(box.bottom)}, header ends at ${Math.round(top)}, window ${window.innerHeight} high, scrolled ${Math.round(window.scrollY)}`;
          }),
        { message: 'the focused field must be in view below the sticky header' },
      )
      .toBe('in view');
  } catch (error) {
    // What the page says about its own scrolling, for whoever reads the failure.
    const probe = await target.evaluate((element) => {
      const html = document.documentElement;
      const before = Math.round(window.scrollY);
      element.scrollIntoView({ block: 'nearest', behavior: 'instant' });
      const after = Math.round(window.scrollY);
      const box = element.getBoundingClientRect();
      return (
        `scroll probe: scroll-behavior ${getComputedStyle(html).scrollBehavior}, document ${html.scrollHeight} high, ` +
        `client ${html.clientHeight}, visual viewport ${Math.round(window.visualViewport?.height ?? -1)}, ` +
        `overflow ${getComputedStyle(html).overflowY} and ${getComputedStyle(document.body).overflowY}, ` +
        `an instant scrollIntoView moved the page from ${before} to ${after} and left the field at ${Math.round(box.top)} to ${Math.round(box.bottom)}`
      );
    });
    throw new Error(`${(error as Error).message}\n${probe}`);
  }
}

/**
 * Scrolls the page so that the element sits under the sticky header, out of
 * view, as when the user has scrolled down to the submit button.
 */
export async function scrollUnderHeader(target: Locator): Promise<void> {
  await target.evaluate((element) => {
    const header = document.querySelector('.site-header');
    const bottom = header ? header.getBoundingClientRect().bottom : 0;
    window.scrollBy({ top: element.getBoundingClientRect().bottom - bottom + 1, behavior: 'instant' });
  });
  const hidden = await target.evaluate((element) => {
    const header = document.querySelector('.site-header');
    const bottom = header ? header.getBoundingClientRect().bottom : 0;
    return element.getBoundingClientRect().bottom <= bottom;
  });
  expect(hidden, 'the field must start out of view, under the sticky header').toBe(true);
}

/**
 * The key that moves focus to the next control or link. Safari's Tab skips
 * links unless the user turns on "Press Tab to highlight each item"; Option-Tab
 * reaches them (Safari keyboard shortcuts,
 * https://support.apple.com/guide/safari/keyboard-and-other-shortcuts-cpsh003/mac).
 */
export function tabKey(browserName: string): string {
  return browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
}

/**
 * Presses `key` until focus reaches the element `last` describes, and gives
 * each element focus visited on the way, described as `#id` or as its tag and
 * text, such as `a: Open receipt: Brake service`. A control that takes several
 * presses, such as a date input with its month, day and year, is listed once.
 */
export async function focusOrder(page: Page, key: string, last: string, most = 40): Promise<string[]> {
  const visited: string[] = [];
  for (let press = 0; press < most && visited.at(-1) !== last; press += 1) {
    await page.keyboard.press(key);
    const current = await page.evaluate(() => {
      const element = document.activeElement;
      if (!element || element === document.body) return '(body)';
      if (element.id) return `#${element.id}`;
      return `${element.tagName.toLowerCase()}: ${element.textContent?.replace(/\s+/g, ' ').trim() ?? ''}`;
    });
    if (visited.at(-1) !== current) visited.push(current);
  }
  return visited;
}

/** Moves focus to the control and presses Enter, as a keyboard user does; Safari does not focus a button that is clicked. */
export async function pressEnterOn(page: Page, target: Locator): Promise<void> {
  await target.focus();
  await page.keyboard.press('Enter');
}

/**
 * The dialog is open as a modal, in the top layer: it matches :modal, nothing
 * paints over its question, and its backdrop covers the sticky header.
 */
export async function expectModal(dialog: Locator): Promise<void> {
  await expect(dialog).toBeVisible();
  const placement = await dialog.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const onTop = element.contains(document.elementFromPoint(box.left + box.width / 2, box.top + 8));
    const header = document.querySelector('.site-header');
    const corner = header?.getBoundingClientRect();
    const headerCovered = !corner || !header?.contains(document.elementFromPoint(corner.left + 2, corner.top + 2));
    return { modal: element.matches(':modal'), onTop, headerCovered };
  });
  expect(placement, 'the dialog must be modal, in the top layer').toEqual({ modal: true, onTop: true, headerCovered: true });
}

/** Sets the page's text to 200% of its size, as a browser's text-size setting does (WCAG 1.4.4). */
export async function textSize200(page: Page): Promise<void> {
  // Through the CSS object model, which the Content Security Policy allows; a style element would be blocked.
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%';
  });
}
