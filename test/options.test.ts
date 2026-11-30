/**
 * Checks the options build (test/astro.options.config.mjs, every switch on,
 * with test/fixtures/options.ts in place of src/data/options.ts): the customer
 * login link in the header panel and the footer menu of both pages, which
 * leads to the customer app's home, https://{PortalDomain}/ of the build's
 * environment (section 6.9 of the portal specification), and otherwise the
 * text of the full site's page as the shipped switches build it
 * (inject('fullSiteDistDir')). Section 9.4 of the site specification lists
 * what is checked.
 */
import { beforeAll, describe, expect, inject, it } from 'vitest';
import { portalHref } from '../src/lib/links';
import { readSiteEnv } from '../src/lib/site-env';
import { classes, elements, loadPage, text, type ElementNode, type Page } from './html';

let home: Page;
let notFound: Page;
let shipped: Page;
/** The login link's href: the customer app's home in the build's environment. */
let LOGIN = '';

beforeAll(() => {
  const dir = inject('optionsDistDir');
  LOGIN = portalHref(readSiteEnv(inject('siteEnv')));
  home = loadPage(dir, 'index.html');
  notFound = loadPage(dir, '404.html');
  shipped = loadPage(inject('fullSiteDistDir'), 'index.html');
});

describe('customer login (section 3.2, 3.9)', () => {
  it("leads to the customer app's home on its own host", () => {
    const { portalDomain } = readSiteEnv(inject('siteEnv'));
    expect(LOGIN).toBe(`https://${portalDomain}/`);
  });

  for (const [file, page] of [
    ['index.html', () => home],
    ['404.html', () => notFound],
  ] as const) {
    it(`follows the four menu links in the header panel of ${file}`, () => {
      // ultrahtml's selector misses a chain of three compounds, so the panel is found as a child of the nav.
      const panel = elements(page().one('header nav')).find((node) => node.attributes['id'] === 'site-menu')!;
      expect(panel.name).toBe('div');
      const [list, login, ...rest] = elements(panel);
      expect(rest).toEqual([]);
      expect(`${list!.name}.${classes(list!).join('.')}`).toBe('ul.menu-list');
      expect(page().all('a', list!)).toHaveLength(4);
      expect(login!.name).toBe('a');
      expect(classes(login!)).toEqual(['login-link']);
      expect(login!.attributes['href']).toBe(LOGIN);
      expect(text(login!)).toBe('Customer login');
      const icons = page().all('svg', login!);
      expect(icons).toHaveLength(1);
      expect(icons[0]!.attributes['aria-hidden']).toBe('true');
    });

    it(`ends the footer menu of ${file} with the same link`, () => {
      const items = elements(page().one('ul.footer-menu'));
      expect(items).toHaveLength(5);
      const last = page().all('a', items.at(-1)!);
      expect(last).toHaveLength(1);
      expect(last[0]!.attributes['href']).toBe(LOGIN);
      expect(text(last[0]!)).toBe('Customer login');
    });
  }
});

describe('the rest of the page (section 3.13)', () => {
  it("reads as the full site's page with the shipped switches apart from the two login links", () => {
    const skip = (node: ElementNode): boolean => node.attributes['href'] === LOGIN;
    // The full site's page has the login on with the shipped switches as well (section 6.9 of the portal specification), so its two links are left out of both.
    expect(text(home.one('body'), skip)).toBe(text(shipped.one('body'), skip));
    expect(text(home.one('body'), skip)).not.toBe(text(home.one('body')));
  });
});
