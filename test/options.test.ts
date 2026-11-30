/**
 * Checks the options build (test/astro.options.config.mjs, both switches on,
 * with test/fixtures/options.ts in place of src/data/options.ts): the customer
 * login link in the header panel and the footer menu of both pages, which
 * leads to the customer app's home, https://{PortalDomain}/ of the build's
 * environment (section 6.9 of the portal specification), the two photos as
 * Astro pictures, the files they name, and otherwise the text of the full
 * site's page as the shipped switches build it (inject('fullSiteDistDir')).
 * Section 9.4 of the site specification lists what is checked.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, inject, it } from 'vitest';
import { portalHref } from '../src/lib/links';
import { readSiteEnv } from '../src/lib/site-env';
import { classes, elements, loadPage, text, type ElementNode, type Page } from './html';

let home: Page;
let notFound: Page;
let shipped: Page;
let dir = '';
/** The login link's href: the customer app's home in the build's environment. */
let LOGIN = '';

beforeAll(() => {
  dir = inject('optionsDistDir');
  LOGIN = portalHref(readSiteEnv(inject('siteEnv')));
  home = loadPage(dir, 'index.html');
  notFound = loadPage(dir, '404.html');
  shipped = loadPage(inject('fullSiteDistDir'), 'index.html');
});

const WIDTHS = [640, 960, 1280, 1600, 1920, 2400];

/** The widths a srcset lists, in order, and its URLs. */
function srcset(value: string | undefined): { widths: number[]; urls: string[] } {
  const candidates = (value ?? '').split(',').map((candidate) => candidate.trim().split(/\s+/));
  return {
    widths: candidates.map(([, descriptor]) => Number(descriptor?.replace(/w$/, ''))),
    urls: candidates.map(([url]) => url ?? ''),
  };
}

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

describe('photos (section 5)', () => {
  const picture = (selector: string, pictureClass: string): ElementNode => {
    const holder = home.one(selector);
    const last = elements(holder).at(-1)!;
    expect(last.name).toBe('picture');
    expect(classes(last)).toEqual(['photo', pictureClass]);
    return last;
  };

  const checkPicture = (node: ElementNode, sizes: string): ElementNode => {
    const children = elements(node);
    expect(children.map((child) => child.name)).toEqual(['source', 'source', 'img']);
    const sources = children.slice(0, 2);
    expect(sources.map((source) => source.attributes['type'])).toEqual(['image/avif', 'image/webp']);
    for (const source of sources) {
      expect(srcset(source.attributes['srcset']).widths).toEqual(WIDTHS);
      expect(source.attributes['sizes']).toBe(sizes);
    }
    const img = children[2]!;
    expect(img.attributes).toMatchObject({ width: '2400', height: '1600', decoding: 'async' });
    expect(img.attributes['src']).toMatch(/^\/_astro\/[^/]+\.jpe?g$/);
    return img;
  };

  it('ends the opening with the eager, high-priority picture', () => {
    expect(classes(home.one('section.hero'))).toEqual(['hero', 'has-photo']);
    const img = checkPicture(picture('section.hero', 'hero-photo'), '(min-width: 64rem) 45vw, 100vw');
    expect(img.attributes).toMatchObject({ alt: 'Test image in the opening', loading: 'eager', fetchpriority: 'high' });
  });

  it('ends the location with the lazy picture', () => {
    expect(classes(home.one('.location'))).toEqual(['wrap', 'location', 'has-photo']);
    const img = checkPicture(picture('.location', 'location-photo'), '(min-width: 64rem) 36vw, 100vw');
    expect(img.attributes).toMatchObject({ alt: 'Test image beside the location', loading: 'lazy' });
    expect(img.attributes['fetchpriority']).toBeUndefined();
  });

  it('has exactly the two pictures and the eight logos as images', () => {
    expect(home.all('picture')).toHaveLength(2);
    expect(home.all('img')).toHaveLength(10);
    expect(notFound.all('picture')).toHaveLength(0);
  });

  it('writes every image file the page names', () => {
    const urls = [
      ...home.all('img').map((img) => img.attributes['src'] ?? ''),
      ...home.all('source').flatMap((source) => srcset(source.attributes['srcset']).urls),
    ];
    expect(urls.length).toBe(10 + 2 * 2 * WIDTHS.length);
    for (const url of urls) {
      expect(url).toMatch(/^\/_astro\/[^/]+$/);
      expect(existsSync(join(dir, url)), url).toBe(true);
    }
  });
});

describe('the rest of the page (section 3.13)', () => {
  it("reads as the full site's page with the shipped switches apart from the two login links and the two pictures", () => {
    const skip = (node: ElementNode): boolean => node.name === 'picture' || node.attributes['href'] === LOGIN;
    // The full site's page has the login on with the shipped switches as well (section 6.9 of the portal specification), so its two links are left out of both.
    expect(text(home.one('body'), skip)).toBe(text(shipped.one('body'), skip));
    expect(text(home.one('body'), skip)).not.toBe(text(home.one('body')));
  });
});
