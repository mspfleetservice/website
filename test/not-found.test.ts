/**
 * Checks the site's 404 page in its two designs, the robots.txt both serve
 * and the favicon of each.
 * The full site's 404 page, the one the site's build carries while the
 * fullSite switch is on, is checked in inject('fullSiteDistDir'); section 9.5
 * of the site specification lists what is checked. The card's 404 page, the
 * one it carries while the switch is off, is checked in inject('cardDistDir').
 * test/global-setup.ts says which build each is.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, inject, it } from 'vitest';
import { portalHref } from '../src/lib/links';
import { readSiteEnv, type SiteEnv } from '../src/lib/site-env';
import { attribute, elements, loadPage, stylesheet, text, textContent, type Page } from './html';

let page: Page;
let home: Page;
/** The environment the site was built for (SITE_ENV, msp-prod when it is not set). */
let env: SiteEnv;

beforeAll(() => {
  page = loadPage(inject('fullSiteDistDir'), '404.html');
  home = loadPage(inject('fullSiteDistDir'), 'index.html');
  env = readSiteEnv(inject('siteEnv'));
});

/** The browser interfaces a script would call the API with. */
const NETWORK_APIS = [/\bfetch\b/, /\bXMLHttpRequest\b/, /\bsendBeacon\b/, /\bEventSource\b/, /\bWebSocket\b/];

/** The connect-src directive of the page's one Content Security Policy meta. */
function connectSrcOf(html: string): string | undefined {
  const policy = /<meta\b[^>]*\bhttp-equiv=["']?content-security-policy\b[^>]*>/gi;
  const metas = html.match(policy) ?? [];
  expect(metas).toHaveLength(1);
  const content = /\bcontent="([^"]*)"/.exec(metas[0]!)?.[1] ?? '';
  return content
    .split(';')
    .map((directive) => directive.trim())
    .find((directive) => directive.startsWith('connect-src'));
}

/** The home page's markup of an element, its in-page links pointed at the home page. */
const fromHome = (selector: string): string => {
  const markup = outer(home, selector);
  return markup.replaceAll('href="#', 'href="/#');
};

/** The markup of the one element that matches, as the build wrote it. */
function outer(source: Page, selector: string): string {
  const node = source.one(selector);
  const tag = `<${node.name}`;
  const starts = [...source.html.matchAll(new RegExp(`${tag}[\\s>]`, 'g'))].map((match) => match.index!);
  const ends = [...source.html.matchAll(new RegExp(`</${node.name}>`, 'g'))].map((match) => match.index! + `</${node.name}>`.length);
  const nodes = source.all(node.name);
  expect(nodes).toHaveLength(1);
  expect(starts).toHaveLength(1);
  expect(ends).toHaveLength(1);
  return source.html.slice(starts[0], ends[0]);
}

describe('404 page (section 3.11, 7.5)', () => {
  it('has its title and no description, canonical link or structured data', () => {
    expect(textContent(page.one('title'))).toBe('Page not found | MSP Fleet Service');
    expect(page.all('meta[name="description"]')).toHaveLength(0);
    expect(page.all('link[rel="canonical"]')).toHaveLength(0);
    expect(page.all('script[type="application/ld+json"]')).toHaveLength(0);
    expect(attribute(page.one('meta[name="theme-color"]'), 'content')).toBe('#000000');
    expect(page.one('link[rel="icon"]').attributes).toMatchObject({ href: '/favicon.svg', type: 'image/svg+xml' });
  });

  it('asks search engines, with one robots meta, not to list it and not to follow its links', () => {
    // The site is not published until the owner says so, in either environment.
    expect(page.all('meta[name="robots"]').map((meta) => attribute(meta, 'content'))).toEqual(['noindex, nofollow']);
  });

  it('says the page is not found and links to the home page', () => {
    const headings = page.all('h1');
    expect(headings).toHaveLength(1);
    expect(text(headings[0]!)).toBe('Page not found');
    const main = page.one('main');
    expect(text(main)).toBe('Page not found There is no page at this address. Go to the home page');
    const links = page.all('a', main);
    expect(links.map((link) => [text(link), link.attributes['href']])).toEqual([['Go to the home page', '/']]);
  });

  it("points the brand at the home page, the menus at its sections and the login links at the customer app's home", () => {
    expect(page.one('a.brand').attributes['href']).toBe('/');
    const sections = ['/#vehicles', '/#services', '/#how-it-works', '/#location'];
    const login = `https://${env.portalDomain}/`;
    expect(portalHref(env)).toBe(login);
    expect(page.all('a', page.one('ul.menu-list')).map((link) => link.attributes['href'])).toEqual(sections);
    expect(page.all('a.login-link').map((link) => [link.attributes['href'], text(link)])).toEqual([[login, 'Customer login']]);
    expect(page.all('a', page.one('ul.footer-menu')).map((link) => link.attributes['href'])).toEqual([...sections, login]);
  });

  it('has the home page header and footer, the header Call and the footer facts included', () => {
    expect(outer(page, 'header')).toBe(fromHome('header'));
    expect(outer(page, 'footer')).toBe(fromHome('footer'));
    expect(page.one('a.header-call').attributes['href']).toBe('tel:+16513840011');
  });

  it('keeps the footer words whole and hides only icons', () => {
    const wholes = page.all('span.whole').map((span) => textContent(span));
    expect(wholes).toEqual(['light-duty', 'Minneapolis–Saint', 'After-hours', 'drop-off']);
    const hidden = page.all('[aria-hidden]');
    expect(hidden.length).toBeGreaterThan(0);
    expect(hidden.map((node) => node.name)).toEqual(hidden.map(() => 'svg'));
  });

  it('has the same font preload and the same inlined stylesheet as the home page', () => {
    const preload = (source: Page): string | undefined => source.one('link[rel="preload"]').attributes['href'];
    expect(page.all('link[rel="preload"]')).toHaveLength(1);
    expect(preload(page)).toBe(preload(home));
    expect(page.all('style')).toHaveLength(1);
    expect(stylesheet(page)).toBe(stylesheet(home));
  });

  it('names every asset by a root-relative URL', () => {
    const sources = [...page.all('[src]').map((node) => node.attributes['src']), ...page.all('link[href]').map((node) => node.attributes['href'])];
    expect(sources.length).toBeGreaterThan(0);
    for (const source of sources) expect(source).toMatch(/^\/(?!\/)/);
    expect(stylesheet(page)).not.toMatch(/url\((?!["']?\/(?!\/))/);
  });

  it("makes no API call (portal section 6.9): no script it runs calls the network, the policy's connect-src is 'none', and nothing names the API", () => {
    // Every inline script but a JSON-LD block, the one kind of data block, so a script of any type counts.
    const run = page.all('script').filter((script) => attribute(script, 'type') !== 'application/ld+json');
    expect(run).toHaveLength(2);
    for (const script of run) {
      expect(attribute(script, 'src')).toBeUndefined();
      for (const api of NETWORK_APIS) expect(textContent(script), `a script uses ${api}`).not.toMatch(api);
    }
    expect(connectSrcOf(page.html)).toBe("connect-src 'none'");
    expect(page.html).not.toContain(env.apiDomain);
    expect(page.all('[data-api-origin]')).toHaveLength(0);
  });
});

describe("the card's 404 page, the one the shipped build carries while fullSite is off", () => {
  let card: Page;
  let cardHome: Page;

  beforeAll(() => {
    card = loadPage(inject('cardDistDir'), '404.html');
    cardHome = loadPage(inject('cardDistDir'), 'index.html');
  });

  it('has its title and no description, canonical link or structured data', () => {
    expect(textContent(card.one('title'))).toBe('Page not found | MSP Fleet Service');
    expect(card.all('meta[name="description"]')).toHaveLength(0);
    expect(card.all('link[rel="canonical"]')).toHaveLength(0);
    expect(card.all('script[type="application/ld+json"]')).toHaveLength(0);
  });

  it("has the card's theme color, dark color scheme and favicon", () => {
    for (const name of ['theme-color', 'color-scheme']) {
      expect(attribute(card.one(`meta[name="${name}"]`), 'content')).toBe(attribute(cardHome.one(`meta[name="${name}"]`), 'content'));
    }
    expect(attribute(card.one('meta[name="theme-color"]'), 'content')).toBe('#0A0A0A');
    expect(card.one('link[rel="icon"]').attributes).toMatchObject({ href: '/favicon.svg', type: 'image/svg+xml' });
  });

  it('asks search engines, with one robots meta right after the title, not to list it and not to follow its links', () => {
    // The site is not published until the owner says so, in either environment.
    expect(card.all('meta[name="robots"]').map((meta) => attribute(meta, 'content'))).toEqual(['noindex, nofollow']);
    const head = elements(card.one('head'));
    const title = head.findIndex((node) => node.name === 'title');
    expect(attribute(head[title + 1]!, 'name')).toBe('robots');
  });

  it('shows the name, says the page is not found and links only to the home page', () => {
    expect(text(card.one('body'))).toBe('MSP Fleet Service Page not found There is no page at this address. Go to the home page');
    expect(card.all('h1').map((heading) => text(heading))).toEqual(['Page not found']);
    expect(text(card.one('header'))).toBe('MSP Fleet Service');
    const links = card.all('a');
    expect(links.map((link) => [text(link), attribute(link, 'href')])).toEqual([['Go to the home page', '/']]);
    expect(attribute(links[0]!, 'class')).toBe('row row-home');
  });

  it("has none of the full site's header, menu or footer, and no customer login", () => {
    for (const selector of ['nav', 'footer', 'button', 'img', 'ul', '.site-header', '.menu-list', '.footer-menu', '.login-link']) {
      expect(card.all(selector), selector).toHaveLength(0);
    }
    expect(card.html).not.toContain('Customer login');
    expect(card.html).not.toContain(env.portalDomain);
  });

  it("preloads the card's two Hind files, and inlines the card's stylesheet with the notice's rules", () => {
    const hrefs = (source: Page): (string | undefined)[] => source.all('link[rel="preload"]').map((link) => attribute(link, 'href'));
    expect(hrefs(card)).toHaveLength(2);
    expect(hrefs(card)).toEqual(hrefs(cardHome));
    expect(card.all('style')).toHaveLength(1);
    const css = stylesheet(card);
    expect(css.startsWith(stylesheet(cardHome))).toBe(true);
    expect(css.slice(stylesheet(cardHome).length)).toMatch(/^\.sign-lost\{align-content:start\}\.lost\{/);
    expect(css).toMatch(/\.lost-title\{font-size:var\(--call-size\);[^}]*font-weight:600[;}]/);
  });

  it('names every asset by a root-relative URL', () => {
    const sources = [...card.all('[src]').map((node) => node.attributes['src']), ...card.all('link[href]').map((node) => node.attributes['href'])];
    expect(sources.length).toBeGreaterThan(0);
    for (const source of sources) expect(source).toMatch(/^\/(?!\/)/);
    expect(stylesheet(card)).not.toMatch(/url\((?!["']?\/(?!\/))/);
  });

  it("makes no API call: its one script is the card's pressed state, and the policy's connect-src is 'none'", () => {
    const run = card.all('script').filter((script) => attribute(script, 'type') !== 'application/ld+json');
    expect(run.map((script) => attribute(script, 'type'))).toEqual(['module']);
    expect(textContent(run[0]!)).toBe(textContent(cardHome.all('script[type="module"]')[0]!));
    for (const api of NETWORK_APIS) expect(textContent(run[0]!), `the script uses ${api}`).not.toMatch(api);
    expect(connectSrcOf(card.html)).toBe("connect-src 'none'");
    expect(card.html).not.toContain(env.apiDomain);
  });
});

/** A file of the repository, as bytes. */
const repoFile = (path: string): Buffer => readFileSync(fileURLToPath(new URL(`../${path}`, import.meta.url)));

describe('robots.txt (section 7.3)', () => {
  it('is public/robots.txt as it is, which test/robots.test.ts reads rule by rule', () => {
    const source = readFileSync(fileURLToPath(new URL('../public/robots.txt', import.meta.url)), 'utf8');
    expect(readFileSync(join(inject('distDir'), 'robots.txt'), 'utf8')).toBe(source);
  });

  it('is the same file, byte for byte, in both designs and the options build: the card serves public/robots.txt too', () => {
    for (const dir of [inject('cardDistDir'), inject('fullSiteDistDir'), inject('optionsDistDir')]) {
      expect(readFileSync(join(dir, 'robots.txt')).equals(repoFile('public/robots.txt')), dir).toBe(true);
    }
  });
});

describe("each design's favicon", () => {
  it("is the card's own mark in the card's build, public-card/favicon.svg byte for byte", () => {
    expect(readFileSync(join(inject('cardDistDir'), 'favicon.svg')).equals(repoFile('public-card/favicon.svg'))).toBe(true);
  });

  it("is the full site's mark in the full site's and the options build, public/favicon.svg byte for byte", () => {
    for (const dir of [inject('fullSiteDistDir'), inject('optionsDistDir')]) {
      expect(readFileSync(join(dir, 'favicon.svg')).equals(repoFile('public/favicon.svg')), dir).toBe(true);
    }
  });

  it('differs between the two designs: a red arrow on Sign Black for the card, the white M on black for the full site', () => {
    expect(repoFile('public-card/favicon.svg').equals(repoFile('public/favicon.svg'))).toBe(false);
    expect(repoFile('public-card/favicon.svg').toString('utf8')).toMatch(/fill="#0A0A0A"[^]*stroke="#C8102E"/);
  });

  it("is, for the card, the mark it had before the full site, byte for byte (its SHA-256)", () => {
    const sha256 = createHash('sha256').update(repoFile('public-card/favicon.svg')).digest('hex');
    expect(sha256).toBe('f2955dcecdef5a095b7fc51d76e82ff20b4333bb0af0ef9b8540400c60a6ad56');
  });
});
