/**
 * The test function of the browser tests, with their fixtures (section 9.3
 * of the portal specification):
 * - `app`: the app under test, site, portal or admin, which each project of
 *   playwright.config.ts sets; the project's base URL is the server of that
 *   app's build, or for the site also the full site's preview build;
 * - `apiOrigin`: https://{ApiDomain} of the builds under test, read from the
 *   data-api-origin of the customer app's home page, so the tests follow the
 *   builds' environment;
 * - `env`: that environment's file of infra/env/, the one whose apiDomain the
 *   builds name, for the hosts the site's old paths redirect to;
 * - `api`: the fake API (fake-api.ts), installed on the page; the test fails
 *   when the page asked it for an unknown route or one with no answer set;
 * - `bucket`: the fake receipts bucket (fake-bucket.ts), a local server that
 *   stands in for S3's answer to a file route's presigned link; the guard
 *   lets the page reach its origin, and the test fails when the page asked it
 *   for something it does not hold;
 * - `guard`, which runs in every test by itself: the test fails on any
 *   securitypolicyviolation event, on any request to an origin other than the
 *   project's base URL's and, for the two apps, https://{ApiDomain} and the fake
 *   bucket's local origin when the test uses it, and on any uncaught script
 *   error. A request to another origin is also stopped before it
 *   leaves the browser, so nothing reaches the live hosts.
 *
 * It also holds the checks several specs share: no sideways page scroll, a
 * focused element in view below the phone's sticky bar, the Tab key of each
 * engine, the modal dialogs and 200% text size.
 */
import { expect, test as base, type Locator, type Page } from '@playwright/test';
import { SITE_ENV_NAMES, readSiteEnv, type SiteEnv } from '../../src/lib/site-env.ts';
import { FakeApi } from './fake-api.ts';
import { FakeBucket } from './fake-bucket.ts';
import { originOf, type App } from './servers.ts';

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
  /** Lets the page reach one more origin, a local stand-in such as the fake bucket's. */
  allow(origin: string): void;
}

/** The option each project sets: the app whose server is its base URL. */
export interface AppOptions {
  app: App;
}

interface TestFixtures {
  api: FakeApi;
  bucket: FakeBucket;
  guard: Guard;
}

interface WorkerFixtures extends AppOptions {
  apiOrigin: string;
  env: SiteEnv;
}

export const test = base.extend<TestFixtures, WorkerFixtures>({
  app: ['site', { option: true, scope: 'worker' }],

  apiOrigin: [
    async ({}, use) => {
      const html = await (await fetch(`${originOf('portal')}/`)).text();
      const origin = /<main[^>]* data-api-origin="(https:\/\/[a-z0-9.-]+)"/.exec(html)?.[1];
      if (!origin) throw new Error('The built customer app names no API origin in <main data-api-origin> of its home page.');
      await use(origin);
    },
    { scope: 'worker' },
  ],

  env: [
    async ({ apiOrigin }, use) => {
      const env = SITE_ENV_NAMES.map((name) => readSiteEnv(name)).find(({ apiDomain }) => `https://${apiDomain}` === apiOrigin);
      if (!env) throw new Error(`No file of infra/env/ has the API origin ${apiOrigin} of the builds.`);
      await use(env);
    },
    { scope: 'worker' },
  ],

  guard: [
    async ({ page, app, apiOrigin, baseURL }, use) => {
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
      // The page's own origin is its server's, the project's base URL. The site
      // calls no API (section 9.3), so for it a request to the API is another origin's too.
      const own = new URL(baseURL ?? originOf(app)).origin;
      const allowed = new Set(app === 'site' ? [own] : [own, apiOrigin]);
      // A data: or blob: URL never leaves the browser, so only network URLs count.
      const foreign = (url: URL): boolean => /^(?:https?|wss?):$/.test(url.protocol) && !allowed.has(url.origin);
      page.on('request', (request) => {
        if (foreign(new URL(request.url()))) problems.push(`request to another origin: ${request.url()}`);
      });
      // Nothing may leave for another origin, such as a live host: such a request is stopped here.
      await page.route(foreign, (route) => route.abort('blockedbyclient'));
      page.on('pageerror', (error) => problems.push(`uncaught script error: ${error.message}`));
      await use({ problems, allow: (origin) => allowed.add(origin) });
      // A violation is reported by an event task; let a late one arrive before the check.
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(problems, 'the page broke its policy or reached another origin').toEqual([]);
    },
    { auto: true },
  ],

  api: async ({ page, app, apiOrigin, browserName }, use) => {
    const api = new FakeApi(apiOrigin, originOf(app), browserName === 'webkit');
    await api.install(page);
    await use(api);
    expect(api.problems, 'the page asked the fake API for something it has no answer for').toEqual([]);
  },

  bucket: async ({ guard }, use) => {
    const bucket = await FakeBucket.start();
    guard.allow(bucket.origin);
    await use(bucket);
    await bucket.close();
    expect(bucket.problems, 'the page asked the fake bucket for something it does not hold').toEqual([]);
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

/** The page does not scroll sideways at the current viewport: its content is no wider than the viewport. */
export async function expectNoSidewaysScroll(page: Page): Promise<void> {
  const widths = await page.evaluate(() => ({
    content: document.documentElement.scrollWidth,
    viewport: document.documentElement.clientWidth,
  }));
  expect(widths.content, `the page must not scroll sideways: content ${widths.content} px wide, viewport ${widths.viewport} px`).toBeLessThanOrEqual(
    widths.viewport,
  );
}

/** How focus reached the element an in-view check looks at. */
export interface FocusMove {
  /**
   * 'script' when the page's own script moved focus and scrolled the element
   * into view, as for a field in error: the element must be wholly in view.
   * 'tab' when the browser moved focus, as the Tab key does: the browser
   * brings the text line into view and can leave the field's lower padding
   * and border, about 12 CSS px, under the window's edge, ignoring its scroll
   * margin. WebKit did so in the first build's runs and Chromium did so at a
   * 320 px high window in these runs, so after a Tab the check allows 16 px
   * there in both engines.
   */
  readonly by: 'script' | 'tab';
  readonly browserName: string;
}

/** The room below the window's edge an in-view check allows: 16 px after the browser's own focus move, else none. */
export function bottomAllowance(move: FocusMove): number {
  return move.by === 'tab' ? 16 : 0;
}

/**
 * The element has focus and sits in the viewport, wholly below the phone's
 * sticky bar. The scripts scroll instantly, so this needs no smooth scroll to
 * finish; it polls only for the browser to lay the page out. A failure shows
 * where the element was, in numbers, and what the page says about its own
 * scrolling.
 */
export async function expectFocusedInView(target: Locator, move: FocusMove): Promise<void> {
  await expect(target).toBeFocused();
  const allowance = bottomAllowance(move);
  try {
    await expect
      .poll(
        () =>
          target.evaluate((element, below) => {
            const header = document.querySelector('.app-bar');
            const top = header && getComputedStyle(header).position === 'sticky' ? header.getBoundingClientRect().bottom : 0;
            const box = element.getBoundingClientRect();
            // Layout is in fractions of a pixel and scrolling is in whole pixels, so allow one pixel either way.
            if (box.top >= top - 1 && box.bottom <= window.innerHeight + 1 + below) return 'in view';
            // The numbers are the answer, so a failure shows where the field was.
            return `field ${Math.round(box.top)} to ${Math.round(box.bottom)}, bar ends at ${Math.round(top)}, window ${window.innerHeight} high, ${below} px allowed below it, scrolled ${Math.round(window.scrollY)}`;
          }, allowance),
        { message: `the focused field must be in view below the sticky bar, in ${move.browserName} after ${move.by === 'tab' ? 'a Tab' : "the page's script"}` },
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
 * The window's height while a test scrolls a field out of view: short enough
 * that each app page scrolls at both widths, as a phone held sideways is.
 */
export const shortWindowHeight = 320;

/** Keeps the window's width and makes it {@link shortWindowHeight} high, so the page scrolls. */
export async function shortenWindow(page: Page): Promise<void> {
  const size = page.viewportSize();
  expect(size, 'the project must set a viewport').not.toBeNull();
  await page.setViewportSize({ width: size?.width ?? 0, height: shortWindowHeight });
}

/**
 * Scrolls the page so that the element is out of view, as when the user has
 * scrolled down to the submit button: above the window's top, under the
 * phone's sticky bar where there is one, or, where the page ends too soon for
 * that, below the window's bottom with the page at its top. The test gives the
 * page a window short enough to scroll ({@link shortenWindow}).
 */
export async function scrollOutOfView(target: Locator): Promise<void> {
  const place = (): Promise<{ top: number; bottom: number; bar: number; height: number; scrolled: number }> =>
    target.evaluate((element) => {
      const header = document.querySelector('.app-bar');
      const bar = header && getComputedStyle(header).position === 'sticky' ? header.getBoundingClientRect().bottom : 0;
      const box = element.getBoundingClientRect();
      return { top: box.top, bottom: box.bottom, bar, height: window.innerHeight, scrolled: window.scrollY };
    });
  const before = await place();
  await target.evaluate((_element, by) => window.scrollBy({ top: by, behavior: 'instant' }), before.bottom - before.bar + 1);
  let after = await place();
  if (after.bottom > after.bar) {
    await target.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    after = await place();
  }
  expect(
    after.bottom <= after.bar || after.top >= after.height,
    `the field must start out of view: field ${Math.round(after.top)} to ${Math.round(after.bottom)}, bar ends at ${Math.round(after.bar)}, ` +
      `window ${after.height} high, scrolled ${Math.round(after.scrolled)}`,
  ).toBe(true);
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

/** The description focusOrder gives the focused element: `#id`, or its tag and text. */
export async function focusedName(page: Page): Promise<string> {
  return page.evaluate(() => {
    const element = document.activeElement;
    if (!element || element === document.body) return '(body)';
    if (element.id) return `#${element.id}`;
    const label = element.getAttribute('aria-label');
    return `${element.tagName.toLowerCase()}: ${label ?? element.textContent?.replace(/\s+/g, ' ').trim() ?? ''}`;
  });
}

/**
 * Presses `key` until focus reaches the element `last` describes, and gives
 * each element focus visited on the way, described as `#id` or as its tag and
 * its accessible label or text, such as `a: Open receipt: Brake service`. A
 * control that takes several presses, such as a date input with its month,
 * day and year, is listed once.
 */
export async function focusOrder(page: Page, key: string, last: string, most = 40): Promise<string[]> {
  const visited: string[] = [];
  for (let press = 0; press < most && visited.at(-1) !== last; press += 1) {
    await page.keyboard.press(key);
    const current = await focusedName(page);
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
 * paints over its top, and its backdrop covers the page behind it, the
 * phone's bar and the sidebar included.
 */
export async function expectModal(dialog: Locator): Promise<void> {
  await expect(dialog).toBeVisible();
  // The drawer slides in where motion is not reduced; it is measured where it comes to rest.
  await dialog.evaluate((element) => Promise.all(element.getAnimations().map((animation) => animation.finished)));
  const placement = await dialog.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const onTop = element.contains(document.elementFromPoint(box.left + box.width / 2, box.top + 8));
    // Each piece of the shell that shows must be under the backdrop.
    const shell = [document.querySelector('.app-bar'), document.querySelector('body > .app-nav')].filter(
      (piece): piece is Element => piece !== null && piece.getBoundingClientRect().height > 0 && !element.contains(piece),
    );
    const shellCovered = shell.every((piece) => {
      const corner = piece.getBoundingClientRect();
      const hit = document.elementFromPoint(corner.left + 2, corner.top + 2);
      return hit === null || !piece.contains(hit);
    });
    return { modal: element.matches(':modal'), onTop, shellCovered };
  });
  expect(placement, 'the dialog must be modal, in the top layer').toEqual({ modal: true, onTop: true, shellCovered: true });
}

/** Sets the page's text to 200% of its size, as a browser's text-size setting does (WCAG 1.4.4). */
export async function textSize200(page: Page): Promise<void> {
  // Through the CSS object model, which the Content Security Policy allows; a style element would be blocked.
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%';
  });
}
