/**
 * Checks every page of the customer app's build and of the admin app's build
 * (test/global-setup.ts builds them, or names the deployed builds with
 * TEST_DIST_DIR), as sections 6, 6.2 and 9.1 of the portal specification ask:
 * each page's app shell (the head pattern with noindex, the skip link, the
 * app bar, the drawer, the sidebar with Sign out as the last entry of a
 * signed-in page, and none of the marketing site's header, menu, call button,
 * hero or footer), the element hooks the page scripts meet it through, its
 * scripts, its links within its own app, and every fixed text of sections 6.4
 * to 6.8, character for character. The texts the scripts write later
 * (loading, errors, rows, the session line) are the scripts' own tests' to
 * check.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ELEMENT_NODE, TEXT_NODE } from 'ultrahtml';
import { beforeAll, describe, expect, inject, it } from 'vitest';
import { readSiteEnv, type SiteEnv } from '../src/lib/site-env';
import { noJsScript } from '../src/scripts/no-js.mjs';
import { attribute, classes, decode, descendants, elements, loadPage, squash, stylesheet, text, textContent, type AnyNode, type ElementNode, type Page } from './html';

const SHOP = 'MSP Fleet Service';
const PHONE = '(651) 384-0011';
const TEL = 'tel:+16513840011';
const NO_JS = 'This page needs JavaScript. Turn it on, then reload the page.';

type App = 'portal' | 'admin';
type Entry = 'portal' | 'admin' | 'admin-customer' | 'signed-out';

interface Expected {
  app: App;
  /** The page's file in its app's build. */
  file: string;
  title: string;
  heading: string;
  headingId: 'page-title' | 'heading';
  signedIn: boolean;
  /** The page's own entry module, or none. */
  entry?: Entry;
  /** The sidebar's entries under the shop's name: text, href and aria-current. */
  nav: [string, string, string | undefined][];
  /** aria-current of the shop's name in the sidebar. */
  brand?: 'page';
}

const HELP: [string, string, undefined] = [`Call ${PHONE}`, TEL, undefined];

const PAGES = {
  receipts: { app: 'portal', file: 'index.html', title: `Your receipts | ${SHOP}`, heading: 'Your receipts', headingId: 'page-title', signedIn: true, entry: 'portal', nav: [['Receipts', '/', 'page'], HELP], brand: 'page' },
  portalSignedOut: { app: 'portal', file: 'signed-out/index.html', title: `Signed out | ${SHOP}`, heading: 'You are signed out.', headingId: 'heading', signedIn: false, entry: 'signed-out', nav: [HELP] },
  portalNoAccess: { app: 'portal', file: 'signed-out/no-access/index.html', title: `No access | ${SHOP}`, heading: 'This login cannot open any receipts.', headingId: 'page-title', signedIn: false, nav: [HELP] },
  portalNotFound: { app: 'portal', file: '404.html', title: `Page not found | ${SHOP}`, heading: 'Page not found', headingId: 'page-title', signedIn: false, nav: [HELP] },
  customers: { app: 'admin', file: 'index.html', title: `Customers | ${SHOP}`, heading: 'Customers', headingId: 'page-title', signedIn: true, entry: 'admin', nav: [['Customers', '/', 'page']], brand: 'page' },
  customer: { app: 'admin', file: 'customer/index.html', title: `Customer | ${SHOP}`, heading: 'Customer', headingId: 'page-title', signedIn: true, entry: 'admin-customer', nav: [['Customers', '/', 'true']] },
  adminSignedOut: { app: 'admin', file: 'signed-out/index.html', title: `Signed out | ${SHOP}`, heading: 'You are signed out.', headingId: 'heading', signedIn: false, entry: 'signed-out', nav: [] },
  adminNoAccess: { app: 'admin', file: 'signed-out/no-access/index.html', title: `No access | ${SHOP}`, heading: 'This login has no staff access.', headingId: 'page-title', signedIn: false, nav: [] },
  adminNotFound: { app: 'admin', file: '404.html', title: `Page not found | ${SHOP}`, heading: 'Page not found', headingId: 'page-title', signedIn: false, nav: [] },
} as const satisfies Record<string, Expected>;
type Name = keyof typeof PAGES;
const NAMES = Object.keys(PAGES) as Name[];
const expected = (name: Name): Expected => PAGES[name] as Expected;

/**
 * A text each entry module holds and no other module does. The marketing
 * menu module holds "aria-expanded" (src/scripts/menu.ts), the app shell's
 * module its media query (src/scripts/app-shell.ts).
 */
const ENTRY_MARK: Record<Entry, string> = {
  portal: 'Loading your receipts',
  admin: 'Invitation sent to',
  'admin-customer': 'This customer was not found.',
  'signed-out': 'Sign-in did not finish. Try again.',
};
const SHELL_MARK = '(min-width: 40rem)';
const MENU_MARK = 'aria-expanded';

/** The marketing site's header, menu, call button, hero, footer and login link, none of which an app page has. */
const MARKETING = ['.site-header', '.site-nav', '.site-menu', '#site-menu', '.menu-list', '.header-call', '.header-bar', 'a.brand', '.login-link', '.hero', '.site-footer', '.footer-menu', 'footer'];

let dirs: Record<App, string>;
let env: SiteEnv;
let pages: Record<Name, Page>;
let siteHome: Page;
let siteNotFound: Page;
/** The shipped site's home and 404 pages: the card's while the fullSite switch is off. */
let shippedSite: Page[];

beforeAll(() => {
  const built = inject('appDistDirs');
  dirs = { portal: built.portal, admin: built.admin };
  env = readSiteEnv(inject('siteEnv'));
  pages = Object.fromEntries(NAMES.map((name) => [name, loadPage(dirs[expected(name).app], expected(name).file)])) as Record<Name, Page>;
  // The full site's pages, whose head and marketing parts the app pages share or leave out.
  siteHome = loadPage(inject('fullSiteDistDir'), 'index.html');
  siteNotFound = loadPage(inject('fullSiteDistDir'), '404.html');
  shippedSite = ['index.html', '404.html'].map((file) => loadPage(built.site, file));
});

/** The text of an element as it reads in a line: its text nodes joined, with no break at the edges of inner elements, white space collapsed. */
function words(node: AnyNode): string {
  const visit = (current: AnyNode): string => {
    if (current.type === TEXT_NODE) return decode(current.value);
    if (current.type !== ELEMENT_NODE) return '';
    if (current.name === 'svg') return '';
    return ((current.children ?? []) as AnyNode[]).map(visit).join('');
  };
  return squash(visit(node));
}

/** The inline elements, whose edges are not word boundaries. */
const INLINE = new Set(['a', 'span', 'strong', 'em', 'time', 'wbr']);

/** The text of an element as it reads on the page: each block's edges a space, an inline element's not, white space collapsed. */
function reading(node: AnyNode): string {
  const visit = (current: AnyNode): string => {
    if (current.type === TEXT_NODE) return decode(current.value);
    if (current.type !== ELEMENT_NODE) return '';
    if (['svg', 'script', 'style', 'template'].includes(current.name)) return '';
    const inner = ((current.children ?? []) as AnyNode[]).map(visit).join('');
    return INLINE.has(current.name) ? inner : ` ${inner} `;
  };
  return squash(visit(node));
}

/** Whether node lies inside root. */
const within = (root: ElementNode, node: ElementNode): boolean => descendants(root).some((entry) => entry.node === node);

/** The code of every module script a page runs, each with the code of the chunks it imports from the build. */
function moduleCode(page: Page, dir: string): string[] {
  const withImports = (code: string, seen: Set<string>): string => {
    const imported = [...code.matchAll(/(?:from|import)\s*["']\.\/([\w.-]+\.js)["']/g)].map((match) => match[1]!);
    return [
      code,
      ...imported
        .filter((file) => !seen.has(file))
        .map((file) => {
          seen.add(file);
          return withImports(readFileSync(join(dir, '_astro', file), 'utf8'), seen);
        }),
    ].join('\n');
  };
  return page.all('script[type="module"]').map((script) => {
    const src = attribute(script, 'src');
    if (src === undefined) return withImports(textContent(script), new Set());
    expect(src).toMatch(/^\/_astro\/[\w.-]+\.js$/);
    expect(existsSync(join(dir, src))).toBe(true);
    return withImports(readFileSync(join(dir, src), 'utf8'), new Set());
  });
}

/** The group of a field: its label, then its hint if it has one, then its error placeholder, then the input. */
function field(page: Page, id: string): { group: ElementNode; label: ElementNode; input: ElementNode; error: ElementNode } {
  const input = page.one(`input#${id}`);
  const groups = page.all('div.field').filter((group) => within(group, input));
  expect(groups, id).toHaveLength(1);
  const group = groups[0]!;
  const label = page.one(`label[for="${id}"]`);
  const error = page.one(`#${id}-error`);
  const hint = page.all(`#${id}-hint`);
  expect(elements(group)).toEqual([label, ...hint, error, input]);
  expect(error.name).toBe('p');
  expect(classes(error)).toEqual(['field-error']);
  expect(attribute(error, 'hidden')).toBe('');
  expect(words(error)).toBe('');
  expect(attribute(input, 'aria-invalid')).toBeUndefined();
  expect(attribute(input, 'maxlength')).toBeUndefined();
  expect(attribute(input, 'required')).toBeUndefined();
  if (hint.length > 0) expect(attribute(input, 'aria-describedby')).toBe(`${id}-hint`);
  else expect(attribute(input, 'aria-describedby')).toBeUndefined();
  return { group, label, input, error };
}

/** The visible names and the order of a container's buttons, each a dark outline button. */
function buttons(page: Page, root: ElementNode): string[] {
  return page.all('button', root).map((button) => {
    expect(classes(button)).toEqual(expect.arrayContaining(['button', 'button-outline-dark']));
    return words(button);
  });
}

/** The wrap that holds the page's content. */
const wrapOf = (page: Page): ElementNode => page.one('.wrap', page.one('main'));

/** The text links of an element: each a .text-link, as its text and href. */
const textLinks = (page: Page, root: ElementNode): [string, string | undefined][] =>
  page.all('a', root).map((link) => {
    expect(classes(link)).toContain('text-link');
    return [words(link), attribute(link, 'href')];
  });

describe('the app shell: head (section 6.2)', () => {
  it('has the html element, the title and the head pattern of the public pages, with noindex and no description, canonical link or structured data', () => {
    for (const name of NAMES) {
      const page = pages[name];
      expect(page.one('html').attributes, name).toEqual({ lang: 'en-US', class: 'no-js' });
      expect(page.all('title').map(words), name).toEqual([expected(name).title]);
      expect(page.all('meta[name="robots"]').map((meta) => attribute(meta, 'content')), name).toEqual(['noindex']);
      expect(page.all('meta[name="description"]'), name).toHaveLength(0);
      expect(page.all('link[rel="canonical"]'), name).toHaveLength(0);
      expect(page.all('script[type="application/ld+json"]'), name).toHaveLength(0);
      for (const selector of ['meta[charset]', 'meta[name="viewport"]', 'meta[name="theme-color"]', 'link[rel="icon"]', 'link[rel="preload"]']) {
        expect(page.all(selector), `${name} ${selector}`).toHaveLength(1);
        expect(page.one(selector).attributes, `${name} ${selector}`).toEqual(siteNotFound.one(selector).attributes);
      }
    }
  });

  it('writes the head in the order of the pattern, the no-js script last', () => {
    for (const name of NAMES) {
      const head = elements(pages[name].one('head'));
      const own = head.slice(0, 8).map((node) => [node.name, attribute(node, 'name') ?? attribute(node, 'rel') ?? (node.name === 'meta' ? 'charset' : undefined)]);
      expect(own, name).toEqual([
        ['meta', 'charset'],
        ['meta', 'viewport'],
        ['title', undefined],
        ['meta', 'robots'],
        ['meta', 'theme-color'],
        ['link', 'icon'],
        ['link', 'preload'],
        ['script', undefined],
      ]);
      expect(textContent(head[7]!), name).toBe(noJsScript);
    }
  });

  it("serves the icon and the preloaded font from the app's own build", () => {
    for (const name of NAMES) {
      const dir = dirs[expected(name).app];
      for (const selector of ['link[rel="icon"]', 'link[rel="preload"]']) {
        const href = attribute(pages[name].one(selector), 'href')!;
        expect(href, `${name} ${selector}`).toMatch(/^\/(?!\/)/);
        expect(existsSync(join(dir, href)), `${name} ${href}`).toBe(true);
      }
    }
  });

  it('gives the public pages their own robots meta, noindex and nofollow, until the owner publishes the site', () => {
    for (const page of [siteHome, siteNotFound, ...shippedSite]) {
      expect(page.all('meta[name="robots"]').map((meta) => attribute(meta, 'content'))).toEqual(['noindex, nofollow']);
    }
  });
});

describe('the app shell: body (section 6.2)', () => {
  it('holds the skip link, the app bar, the drawer, the sidebar and main, then the scripts', () => {
    for (const name of NAMES) {
      const page = pages[name];
      const body = elements(page.one('body'));
      expect(body.map((node) => node.name).filter((tag) => tag !== 'script'), name).toEqual(['a', 'header', 'dialog', 'nav', 'main']);
      expect(body.slice(5).every((node) => node.name === 'script'), name).toBe(true);
      const [skip, bar, drawer, nav, main] = body;
      expect(skip!.attributes, name).toEqual({ class: 'skip-link', href: '#main' });
      expect(words(skip!), name).toBe('Skip to main content');
      expect(bar!.attributes, name).toEqual({ class: 'app-bar', 'data-band': 'dark' });
      expect(attribute(drawer!, 'id'), name).toBe('app-drawer');
      expect(attribute(nav!, 'id'), name).toBe('app-nav');
      expect(attribute(main!, 'id'), name).toBe('main');
    }
  });

  it("has none of the marketing site's header, menu, call button, hero or footer", () => {
    for (const name of NAMES) {
      const page = pages[name];
      for (const selector of MARKETING) expect(page.all(selector), `${name} ${selector}`).toHaveLength(0);
      expect(page.all('header'), name).toHaveLength(1);
      expect(page.all('nav'), name).toHaveLength(1);
      expect(page.all('main'), name).toHaveLength(1);
      expect(page.all('.button-red'), name).toHaveLength(0);
    }
    // The selectors do find the marketing parts where they are.
    for (const selector of ['.site-header', '.site-nav', '.header-call', 'a.brand', '.hero', '.site-footer', 'footer']) {
      expect(siteHome.all(selector).length, selector).toBeGreaterThan(0);
    }
  });

  it('has the "Menu" button in the app bar and the "Close menu" button in the closed drawer', () => {
    for (const name of NAMES) {
      const page = pages[name];
      const open = page.one('#menu-open');
      expect(open.name, name).toBe('button');
      expect(open.attributes, name).toEqual({ id: 'menu-open', class: 'menu-button', type: 'button', 'aria-haspopup': 'dialog', 'aria-controls': 'app-drawer' });
      expect(words(open), name).toBe('Menu');
      expect(within(page.one('header'), open), name).toBe(true);
      expect(words(page.one('.app-bar-name')), name).toBe(SHOP);
      const drawer = page.one('dialog#app-drawer');
      expect(attribute(drawer, 'open'), name).toBeUndefined();
      expect(attribute(drawer, 'aria-label'), name).toBe('Menu');
      const close = page.one('#menu-close');
      expect(close.attributes, name).toEqual({ id: 'menu-close', class: 'menu-button', type: 'button' });
      expect(words(close), name).toBe('Close menu');
      expect(page.all('button', drawer), name).toEqual([close]);
      expect(within(drawer, page.one('#app-nav')), name).toBe(false);
    }
  });

  it("labels the sidebar by its app and leads its shop's name to the app's root", () => {
    for (const name of NAMES) {
      const page = pages[name];
      const nav = page.one('nav#app-nav');
      expect(attribute(nav, 'aria-label'), name).toBe(`${SHOP} ${expected(name).app === 'portal' ? 'customer' : 'admin'} app`);
      const brand = elements(nav)[0]!;
      expect(brand.name, name).toBe('a');
      expect(attribute(brand, 'href'), name).toBe('/');
      expect(attribute(brand, 'aria-label'), name).toBe(SHOP);
      expect(attribute(brand, 'aria-current'), name).toBe(expected(name).brand);
      expect(words(brand), name).toBe(SHOP);
      expect(attribute(page.one('img', brand), 'src'), name).toBe('/favicon.svg');
      expect(attribute(page.one('img', brand), 'alt'), name).toBe('');
    }
  });

  it("lists the app's entries, each named by its text with its icon hidden, the current one marked", () => {
    for (const name of NAMES) {
      const page = pages[name];
      const nav = page.one('nav#app-nav');
      const lists = page.all('ul', nav);
      const entries = lists.flatMap((list) => page.all('a', list));
      expect(entries.map((link) => [words(link), attribute(link, 'href'), attribute(link, 'aria-current')]), name).toEqual(expected(name).nav);
      for (const link of entries) {
        expect(attribute(link, 'aria-label'), name).toBe(words(link));
        const icons = page.all('svg', link);
        expect(icons, name).toHaveLength(1);
        expect(attribute(icons[0]!, 'aria-hidden'), name).toBe('true');
      }
      if (lists.length > 0) expect(lists.map((list) => attribute(list, 'role')), name).toEqual(['list']);
    }
  });

  it('puts the same help entry last in the list on every page of the customer app, and none in the admin app (WCAG 3.2.6)', () => {
    for (const name of NAMES) {
      const page = pages[name];
      const tel = page.all('a', page.one('nav#app-nav')).filter((link) => attribute(link, 'href') === TEL);
      if (expected(name).app === 'admin') {
        expect(tel, name).toHaveLength(0);
        continue;
      }
      const entries = page.all('a', page.one('ul.app-nav-list'));
      expect(tel, name).toEqual([entries.at(-1)]);
      expect(tel[0]!.attributes, name).toEqual({ class: 'app-nav-link tel', href: TEL, 'aria-label': `Call ${PHONE}` });
    }
  });
});

describe('Sign out and the session line (sections 6.2, 6.4, 6.5)', () => {
  it('ends the sidebar of every signed-in page with the hidden session line, then the hidden "Sign out"', () => {
    for (const name of NAMES.filter((each) => expected(each).signedIn)) {
      const page = pages[name];
      const nav = page.one('nav#app-nav');
      const children = elements(nav);
      const [session, signOut] = children.slice(-2);
      expect(session!.attributes, name).toEqual({ id: 'session', class: 'app-session', hidden: '' });
      const sessionName = page.one('#session-name');
      expect(elements(session!), name).toEqual([sessionName]);
      expect(sessionName.attributes, name).toEqual({ id: 'session-name' });
      expect(words(sessionName), name).toBe('');
      expect(signOut!.name, name).toBe('button');
      expect(signOut!.attributes, name).toEqual({ id: 'sign-out', class: 'app-nav-link app-sign-out', type: 'button', 'aria-label': 'Sign out', hidden: '' });
      expect(words(signOut!), name).toBe('Sign out');
      expect(attribute(page.one('svg', signOut!), 'aria-hidden'), name).toBe('true');
    }
  });

  it('has no session line and no "Sign out" on the signed-out pages and the missing page', () => {
    for (const name of NAMES.filter((each) => !expected(each).signedIn)) {
      const page = pages[name];
      for (const id of ['session', 'session-name', 'sign-out']) expect(page.all(`#${id}`), `${name} #${id}`).toHaveLength(0);
      expect(text(page.one('body')), name).not.toContain('Sign out');
    }
  });
});

describe('main and the hooks of every app page (sections 6.2, 6.4 to 6.8)', () => {
  it("names the environment's API on main, and holds the content in one white band with one wrap under one h1 in .section-title", () => {
    for (const name of NAMES) {
      const page = pages[name];
      const main = page.one('main');
      expect(main.attributes, name).toEqual({ id: 'main', class: 'app-main', 'data-api-origin': `https://${env.apiDomain}` });
      const [band, ...others] = elements(main);
      expect(others, name).toHaveLength(0);
      expect(band!.name, name).toBe('section');
      expect(band!.attributes, name).toEqual({ class: 'band', 'data-band': 'light', 'aria-labelledby': expected(name).headingId });
      const [wrap, ...more] = elements(band!);
      expect(more, name).toHaveLength(0);
      expect(classes(wrap!), name).toEqual(['wrap']);
      const headings = page.all('h1');
      expect(headings, name).toHaveLength(1);
      const h1 = headings[0]!;
      expect(elements(wrap!)[0], name).toBe(h1);
      expect(h1.attributes, name).toEqual({ id: expected(name).headingId, class: 'display section-title' });
      expect(words(h1), name).toBe(expected(name).heading);
    }
  });

  it('has the two empty live regions from the start, and the no-js paragraph', () => {
    for (const name of NAMES) {
      const page = pages[name];
      const status = page.one('#status');
      const alert = page.one('#alert');
      expect(status.attributes, name).toEqual({ id: 'status', class: 'notice', role: 'status' });
      expect(alert.attributes, name).toEqual({ id: 'alert', class: 'notice', role: 'alert' });
      for (const region of [status, alert]) {
        // Empty, with no white space either, so CSS :empty collapses it until a script writes a notice.
        expect(elements(region), name).toHaveLength(0);
        expect(textContent(region), name).toBe('');
      }
      const noJs = page.one('#no-js');
      expect(noJs.name, name).toBe('p');
      expect(classes(noJs), name).toEqual(['notice']);
      expect(words(noJs), name).toBe(NO_JS);
      expect(within(wrapOf(page), noJs), name).toBe(true);
      expect(stylesheet(page), name).toMatch(/\.js #no-js[,{]/);
    }
  });

  it('gives every button a type, and every input one label', () => {
    for (const name of NAMES) {
      const page = pages[name];
      for (const button of page.all('button')) expect(['button', 'submit'], `${name} ${words(button)}`).toContain(attribute(button, 'type'));
      for (const input of page.all('input')) expect(page.all(`label[for="${attribute(input, 'id')}"]`), name).toHaveLength(1);
    }
  });

  it('gives every ID once', () => {
    for (const name of NAMES) {
      const ids = descendants(pages[name].document)
        .map(({ node }) => attribute(node, 'id'))
        .filter((id) => id !== undefined);
      expect(new Set(ids).size, name).toBe(ids.length);
    }
  });

  it("links only within its own app, from the app's root, or to the shop's phone", () => {
    for (const name of NAMES) {
      const hrefs = pages[name].all('a').map((link) => attribute(link, 'href'));
      for (const href of hrefs) expect(['/', '#main', TEL], `${name} ${href}`).toContain(href);
      expect(hrefs, name).toContain('/');
    }
  });
});

describe('the scripts of each page (sections 6.1, 6.2)', () => {
  it("runs the no-js class swap, the app shell and only its own entry module, never the marketing menu", () => {
    for (const name of NAMES) {
      const page = pages[name];
      const classic = page.all('script').filter((script) => attribute(script, 'type') === undefined);
      expect(classic, name).toHaveLength(1);
      expect(textContent(classic[0]!), name).toBe(noJsScript);
      expect(page.all('script').filter((script) => !['module', undefined].includes(attribute(script, 'type'))), name).toHaveLength(0);
      const code = moduleCode(page, dirs[expected(name).app]);
      const entry = expected(name).entry;
      expect(code, name).toHaveLength(entry === undefined ? 1 : 2);
      expect(code[0], `${name} runs the app shell first`).toContain(SHELL_MARK);
      expect(code.filter((module) => module.includes(SHELL_MARK)), `${name} app shell`).toHaveLength(1);
      expect(code.some((module) => module.includes(MENU_MARK)), `${name} menu`).toBe(false);
      for (const [which, mark] of Object.entries(ENTRY_MARK)) {
        expect(code.some((module) => module.includes(mark)), `${name} runs ${which}`).toBe(which === entry);
      }
    }
  });
});

describe('the stylesheet (section 6.2)', () => {
  it('inlines app.css after site.css on every app page, in one style element', () => {
    for (const name of NAMES) {
      const page = pages[name];
      expect(page.all('style'), name).toHaveLength(1);
      expect(page.all('link[rel="stylesheet"]'), name).toHaveLength(0);
      const css = stylesheet(page);
      expect(css, name).toMatch(/\.table-scroll\{[^}]*overflow-x:auto[^}]*\}/);
      expect(css.indexOf('.app-nav'), name).toBeGreaterThan(css.indexOf('.skip-link'));
      expect(css, name).toMatch(/\[hidden\]\{display:none!important\}/);
    }
    for (const name of NAMES.slice(1)) expect(stylesheet(pages[name]), name).toBe(stylesheet(pages.receipts));
  });

  it('leaves app.css off the public pages', () => {
    for (const page of [siteHome, siteNotFound]) {
      expect(stylesheet(page)).not.toContain('.table-scroll');
      expect(stylesheet(page)).not.toContain('.app-nav');
    }
  });
});

describe('the customer app root, receipts (section 6.4)', () => {
  it('holds the heading, the notices, "Try again", the receipts block and the help, in that order', () => {
    const page = pages.receipts;
    expect(elements(wrapOf(page)).map((node) => attribute(node, 'id') ?? classes(node).join(' '))).toEqual([
      'page-title',
      'no-js',
      'status',
      'alert',
      'retry',
      'receipts',
      'help',
    ]);
  });

  it('has the hidden receipts block with its heading, the empty text and an empty list', () => {
    const page = pages.receipts;
    const receipts = page.one('#receipts');
    expect(receipts.attributes).toEqual({ id: 'receipts', class: 'block', hidden: '' });
    const [heading, empty, list, ...rest] = elements(receipts);
    expect(rest).toHaveLength(0);
    expect(heading!.name).toBe('h2');
    expect(classes(heading!)).toEqual(['block-title']);
    expect(words(heading!)).toBe('Receipts');
    expect(empty!.attributes).toEqual({ id: 'receipts-empty', class: 'empty', hidden: '' });
    expect(empty!.name).toBe('p');
    expect(words(empty!)).toBe(`No receipts yet. When ${SHOP} adds a receipt for your company, it shows up here.`);
    expect(list!.name).toBe('ul');
    expect(list!.attributes).toEqual({ id: 'receipts-list', class: 'receipts', role: 'list' });
    expect(elements(list!)).toHaveLength(0);
  });

  it('has the hidden "Try again" button', () => {
    const retry = pages.receipts.one('#retry');
    expect(retry.name).toBe('button');
    expect(retry.attributes).toEqual({ id: 'retry', type: 'button', class: 'button button-outline-dark retry', hidden: '' });
    expect(words(retry)).toBe('Try again');
  });

  it('says below the list whom to call and how to reset the password', () => {
    const page = pages.receipts;
    const help = page.one('.help');
    expect(page.html.indexOf('class="help"')).toBeGreaterThan(page.html.indexOf('id="receipts-list"'));
    expect(elements(help).map(words)).toEqual([
      `Questions about a receipt? Call ${SHOP} at ${PHONE}.`,
      'Forgot your password? Sign out, then choose "Forgot your password?" on the sign-in page.',
    ]);
    expect(page.all('a', help).map((link) => link.attributes)).toEqual([{ class: 'text-link tel', href: TEL }]);
  });
});

describe('the admin app root, customers (section 6.5)', () => {
  it('holds the heading, the customer list, the notices, "Try again" and the form, in that order', () => {
    const page = pages.customers;
    expect(elements(wrapOf(page)).map((node) => attribute(node, 'id') ?? classes(node).join(' '))).toEqual([
      'page-title',
      'no-js',
      'customers',
      'status',
      'alert',
      'retry',
      'block needs-js',
    ]);
  });

  it('has the hidden customer list with the empty text and the table of five columns and no rows', () => {
    const page = pages.customers;
    const customers = page.one('#customers');
    expect(customers.attributes).toEqual({ id: 'customers', class: 'block', hidden: '' });
    const empty = page.one('#customers-empty');
    expect(empty.name).toBe('p');
    expect(empty.attributes).toEqual({ id: 'customers-empty', class: 'empty', hidden: '' });
    expect(within(customers, empty)).toBe(true);
    expect(words(empty)).toBe('No customers yet. Add the first one below.');
    const table = page.one('table#customers-table');
    expect(within(customers, table)).toBe(true);
    expect(classes(table)).toEqual(['customer-table']);
    const scroller = page.all('.table-scroll').find((wrapper) => within(wrapper, table));
    expect(scroller).toBeDefined();
    const caption = page.one('caption', table);
    expect(caption.attributes).toEqual({ class: 'visually-hidden' });
    expect(words(caption)).toBe('Customers');
    const headers = page.all('thead th', table);
    expect(headers.map(words)).toEqual(['Company', 'Contact', 'Email', 'Login', 'Open']);
    for (const header of headers) expect(attribute(header, 'scope')).toBe('col');
    expect(classes(page.one('span', headers[4]!))).toEqual(['visually-hidden']);
    const bodies = page.all('tbody', table);
    expect(bodies).toHaveLength(1);
    expect(elements(bodies[0]!)).toHaveLength(0);
  });

  it('has the hidden "Try again" button', () => {
    const retry = pages.customers.one('#retry');
    expect(retry.attributes).toEqual({ id: 'retry', type: 'button', class: 'button button-outline-dark retry', hidden: '' });
    expect(words(retry)).toBe('Try again');
  });

  it('has the "Add customer" form, left out without JavaScript: four labelled fields with their error placeholders, and the button', () => {
    const page = pages.customers;
    const form = page.one('form#add-customer');
    expect(form.attributes).toEqual({ id: 'add-customer', class: 'form', novalidate: '' });
    const block = page.all('.block').find((candidate) => within(candidate, form))!;
    expect(classes(block)).toEqual(['block', 'needs-js']);
    expect(stylesheet(page)).toMatch(/\.no-js \.needs-js[,{]/);
    expect(words(page.one('h2', block))).toBe('Add customer');
    const fields = [
      ['company-name', 'Company name', 'text'],
      ['contact-name', 'Contact name', 'text'],
      ['email', 'Email', 'email'],
      ['phone', 'Phone (optional)', 'tel'],
    ] as const;
    expect(page.all('input', form).map((input) => attribute(input, 'id'))).toEqual(fields.map(([id]) => id));
    for (const [id, label, type] of fields) {
      const parts = field(page, id);
      expect(words(parts.label)).toBe(label);
      expect(attribute(parts.input, 'type')).toBe(type);
      expect(attribute(parts.input, 'autocomplete')).toBe('off');
      expect(within(form, parts.group)).toBe(true);
    }
    expect(attribute(page.one('#email'), 'spellcheck')).toBe('false');
    const submit = page.one('#add-submit');
    expect(submit.attributes).toEqual({ id: 'add-submit', type: 'submit', class: 'button button-outline-dark submit' });
    expect(words(submit)).toBe('Add customer and send invitation');
    expect(page.all('button', form)).toEqual([submit]);
  });
});

describe('the admin app /customer/ (section 6.6)', () => {
  it('starts with the customer hidden and "Back to customers", to the app root, hidden', () => {
    const page = pages.customer;
    expect(attribute(page.one('#customer'), 'hidden')).toBe('');
    const back = page.one('#back');
    expect(back.name).toBe('a');
    expect(back.attributes).toEqual({ id: 'back', class: 'text-link back', href: '/', hidden: '' });
    expect(words(back)).toBe('Back to customers');
    expect(within(page.one('#customer'), back)).toBe(false);
    expect(within(wrapOf(page), back)).toBe(true);
  });

  it('marks "Customers" as the current section, not the current page', () => {
    const page = pages.customer;
    const nav = page.one('nav#app-nav');
    expect(page.all('[aria-current="page"]')).toHaveLength(0);
    expect(page.all('[aria-current]', nav).map(words)).toEqual(['Customers']);
  });

  it('lists the details in a dl: company, contact, email, phone and the login sentence, each empty', () => {
    const page = pages.customer;
    const list = page.one('dl', page.one('#customer'));
    expect(classes(list)).toEqual(['details']);
    const rows = elements(list);
    expect(rows.map((row) => words(page.one('dt', row)))).toEqual(['Company', 'Contact', 'Email', 'Phone', 'Login']);
    expect(rows.map((row) => attribute(page.one('dd', row), 'id'))).toEqual(['c-company', 'c-contact', 'c-email', 'c-phone', 'c-login']);
    for (const row of rows) expect(words(page.one('dd', row))).toBe('');
  });

  it('has the three login actions, each hidden until the customer loads', () => {
    const page = pages.customer;
    const actions = [
      ['resend', 'Send invitation again'],
      ['turn-off', 'Turn off login'],
      ['turn-on', 'Turn login back on'],
    ] as const;
    for (const [id, label] of actions) {
      const button = page.one(`#${id}`);
      expect(button.name).toBe('button');
      expect(button.attributes).toEqual({ id, type: 'button', class: 'button button-outline-dark', hidden: '' });
      expect(words(button)).toBe(label);
      expect(within(page.one('#customer'), button)).toBe(true);
    }
  });

  it('has the two closed confirmation dialogs: the question, then the action, then "Cancel"', () => {
    const page = pages.customer;
    const dialogs = [
      ['confirm-off', 'Turn off'],
      ['confirm-delete', 'Delete'],
    ] as const;
    for (const [id, action] of dialogs) {
      const dialog = page.one(`dialog#${id}`);
      expect(dialog.attributes, id).toEqual({ id, class: 'confirm', 'aria-labelledby': `${id}-text` });
      const [question, row, ...rest] = elements(dialog);
      expect(rest, id).toHaveLength(0);
      expect(question!.name, id).toBe('p');
      expect(question!.attributes, id).toEqual({ id: `${id}-text` });
      expect(words(question!), id).toBe('');
      expect(classes(row!), id).toEqual(['button-row']);
      expect(buttons(page, dialog), id).toEqual([action, 'Cancel']);
      for (const button of page.all('button', dialog)) expect(attribute(button, 'type')).toBe('button');
      expect(within(page.one('#customer'), dialog)).toBe(false);
    }
  });

  it('has the "Add a receipt" form: the PDF file with its hint, the receipt date and the title, with their error placeholders', () => {
    const page = pages.customer;
    const form = page.one('form#upload');
    expect(form.attributes).toEqual({ id: 'upload', class: 'form', novalidate: '' });
    const block = page.all('.block').find((candidate) => within(candidate, form))!;
    expect(words(page.one('h2', block))).toBe('Add a receipt');
    expect(page.all('input', form).map((input) => attribute(input, 'id'))).toEqual(['file', 'date', 'title']);
    const file = field(page, 'file');
    expect(words(file.label)).toBe('PDF file');
    expect(file.input.attributes).toEqual({ id: 'file', type: 'file', accept: 'application/pdf', 'aria-describedby': 'file-hint' });
    const hint = page.one('#file-hint');
    expect(hint.name).toBe('p');
    expect(classes(hint)).toEqual(['field-hint']);
    expect(words(hint)).toBe('PDF, 4 MB or smaller');
    const date = field(page, 'date');
    expect(words(date.label)).toBe('Receipt date');
    expect(date.input.attributes).toEqual({ id: 'date', type: 'date' });
    const title = field(page, 'title');
    expect(words(title.label)).toBe('Title');
    expect(title.input.attributes).toEqual({ id: 'title', type: 'text', autocomplete: 'off' });
    const submit = page.one('#upload-submit');
    expect(submit.attributes).toEqual({ id: 'upload-submit', type: 'submit', class: 'button button-outline-dark submit' });
    expect(words(submit)).toBe('Upload receipt');
    expect(page.all('button', form)).toEqual([submit]);
  });

  it('has the receipts block with its heading, the hidden empty text and an empty list, inside the customer', () => {
    const page = pages.customer;
    const list = page.one('ul#receipts-list');
    expect(list.attributes).toEqual({ id: 'receipts-list', class: 'receipts', role: 'list' });
    expect(elements(list)).toHaveLength(0);
    const block = page.all('.block').find((candidate) => within(candidate, list))!;
    expect(within(page.one('#customer'), block)).toBe(true);
    const [heading, empty] = elements(block);
    expect(heading!.name).toBe('h2');
    expect(words(heading!)).toBe('Receipts');
    expect(empty!.attributes).toEqual({ id: 'receipts-empty', class: 'empty', hidden: '' });
    expect(words(empty!)).toBe('No receipts for this customer yet.');
  });
});

describe('/signed-out/, /signed-out/no-access/ and the missing page of each app (sections 6.7, 6.8)', () => {
  /** Every text of main, in order, and each text link with its target. */
  const CONTENT: Partial<Record<Name, { main: string; lede?: string; links: [string, string][] }>> = {
    portalSignedOut: { main: `You are signed out. ${NO_JS} Sign in to see your receipts`, links: [['Sign in to see your receipts', '/']] },
    portalNoAccess: {
      main: `This login cannot open any receipts. ${NO_JS} It may be turned off. Call ${SHOP} at ${PHONE}. Sign in to see your receipts`,
      lede: `It may be turned off. Call ${SHOP} at ${PHONE}.`,
      links: [[PHONE, TEL], ['Sign in to see your receipts', '/']],
    },
    portalNotFound: {
      main: `Page not found ${NO_JS} There is no page at this address. Go to your receipts`,
      lede: 'There is no page at this address.',
      links: [['Go to your receipts', '/']],
    },
    adminSignedOut: { main: `You are signed out. ${NO_JS} Sign in again`, links: [['Sign in again', '/']] },
    adminNoAccess: {
      main: `This login has no staff access. ${NO_JS} Ask the shop's administrator to check it. Sign in again`,
      lede: "Ask the shop's administrator to check it.",
      links: [['Sign in again', '/']],
    },
    adminNotFound: {
      main: `Page not found ${NO_JS} There is no page at this address. Go to the customer list`,
      lede: 'There is no page at this address.',
      links: [['Go to the customer list', '/']],
    },
  };
  const names = Object.keys(CONTENT) as Name[];

  it('hold exactly their texts, character for character', () => {
    expect(names).toHaveLength(6);
    for (const name of names) expect(reading(pages[name].one('main')), name).toBe(CONTENT[name]!.main);
  });

  it('hold the heading, the notices, the sentence where there is one, then the list of links', () => {
    for (const name of names) {
      const page = pages[name];
      const content = CONTENT[name]!;
      const children = elements(wrapOf(page));
      expect(children.map((node) => attribute(node, 'id') ?? node.name), name).toEqual([
        expected(name).headingId,
        'no-js',
        'status',
        'alert',
        ...(content.lede === undefined ? [] : ['p']),
        'ul',
      ]);
      if (content.lede !== undefined) {
        const lede = children[4]!;
        expect(classes(lede), name).toEqual(['lede']);
        expect(words(lede), name).toBe(content.lede);
      }
      const list = children.at(-1)!;
      expect(list.attributes, name).toEqual({ class: 'link-list', role: 'list' });
      expect(elements(list).map((item) => [item.name, reading(item)]), name).toEqual(content.links.filter(([, href]) => href !== TEL).map(([words]) => ['li', words]));
      expect(textLinks(page, wrapOf(page)), name).toEqual(content.links);
    }
  });

  it('gives the phone link of the customer app\'s no-access page the tel class', () => {
    const page = pages.portalNoAccess;
    expect(page.all('a', page.one('.lede')).map((link) => link.attributes)).toEqual([{ class: 'text-link tel', href: TEL }]);
  });

  it('give /signed-out/ the heading the signed-out script changes', () => {
    for (const name of ['portalSignedOut', 'adminSignedOut'] as const) {
      expect(attribute(pages[name].one('h1'), 'id'), name).toBe('heading');
      expect(expected(name).entry, name).toBe('signed-out');
    }
    for (const name of ['portalNoAccess', 'adminNoAccess', 'portalNotFound', 'adminNotFound'] as const) {
      expect(pages[name].all('#heading'), name).toHaveLength(0);
      expect(expected(name).entry, name).toBeUndefined();
    }
  });
});
