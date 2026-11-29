/**
 * Checks the 404 page and robots.txt of the shipped build. Section 9.5 of the
 * site specification lists what is checked.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, inject, it } from 'vitest';
import { portalHref } from '../src/lib/links';
import { readSiteEnv, type SiteEnv } from '../src/lib/site-env';
import { attribute, loadPage, stylesheet, text, textContent, type Page } from './html';

let page: Page;
let home: Page;
/** The environment the site was built for (SITE_ENV, msp-prod when it is not set). */
let env: SiteEnv;

beforeAll(() => {
  page = loadPage(inject('distDir'), '404.html');
  home = loadPage(inject('distDir'), 'index.html');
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

describe('robots.txt (section 7.3)', () => {
  it('allows the whole site, in two lines', () => {
    expect(readFileSync(join(inject('distDir'), 'robots.txt'), 'utf8')).toBe('User-agent: *\nAllow: /\n');
  });
});
