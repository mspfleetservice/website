/**
 * The Content Security Policy of section 6.1 of the portal specification, on
 * every page of the three builds, the site, the customer app and the admin
 * app (test/global-setup.ts builds them, or names the deployed builds with
 * TEST_DIST_DIR), and of the site's other design, the one the fullSite
 * switch does not pick (the full site's build while it is off, the card's
 * while it is on), for the environment they were built for. Each page has one
 * policy meta in its head, with the directives of astro.config.mjs:
 * base-uri 'none' everywhere, and connect-src 'none' on the site and exactly
 * the environment's API on the apps. Only the no-js script and the JSON-LD
 * block precede the meta (the card runs no no-js script), and nothing before
 * it loads from another origin.
 * Every script the browser runs and every inlined stylesheet has its SHA-256
 * in the policy, and no page loads anything from another origin.
 */
import { createHash } from 'node:crypto';
import { readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { beforeAll, describe, expect, inject, it } from 'vitest';
import { options } from '../src/data/options';
import { SITE_APPS, type SiteApp } from '../src/lib/site-app';
import { readSiteEnv, type SiteEnv } from '../src/lib/site-env';
import { noJsScript } from '../src/scripts/no-js.mjs';
import { attribute, descendants, loadPage, stylesheet, textContent, type ElementNode, type Page } from './html';

const sha256 = (text: string): string => `'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'`;

/** Every HTML file under dir, as a path relative to it. */
function htmlFiles(dir: string, under = dir): string[] {
  return readdirSync(under)
    .flatMap((name) => {
      const path = join(under, name);
      if (statSync(path).isDirectory()) return htmlFiles(dir, path);
      return path.endsWith('.html') ? [relative(dir, path)] : [];
    })
    .sort();
}

/** The directives of a policy, by name, each with its sources in order. */
function directivesOf(policy: string): Map<string, string[]> {
  const directives = new Map<string, string[]>();
  for (const directive of policy.split(';')) {
    const [name, ...sources] = directive.trim().split(/\s+/);
    if (!name) continue;
    expect(directives.has(name), `${name} is written once`).toBe(false);
    directives.set(name.toLowerCase(), sources);
  }
  return directives;
}

/**
 * A script the browser may run: every script but a JSON-LD block. The browser
 * runs a classic script for no type, an empty type or any JavaScript MIME type
 * essence match, such as text/javascript or application/ecmascript in any
 * case, a module script for "module", and an import map for "importmap"; only
 * a data block does not run (HTML Standard, the script element,
 * https://html.spec.whatwg.org/multipage/scripting.html#the-script-element).
 * JSON-LD is the one data block the site writes, so treating every other type
 * as one that runs leaves no running script unchecked.
 */
const runs = (script: ElementNode): boolean => attribute(script, 'type') !== 'application/ld+json';

const isPolicyMeta = (node: ElementNode): boolean =>
  node.name === 'meta' && (attribute(node, 'http-equiv') ?? '').toLowerCase() === 'content-security-policy';

/** A URL on the page's own origin: root-relative, never "//host". */
const SAME_ORIGIN = /^\/(?!\/)/;

/** The URLs an element makes the browser fetch: its src, its srcset candidates, and a link's href other than canonical. */
function fetchedBy(node: ElementNode): string[] {
  const urls: string[] = [];
  const src = attribute(node, 'src');
  if (src !== undefined) urls.push(src);
  const srcset = attribute(node, 'srcset');
  if (srcset !== undefined) urls.push(...srcset.split(',').map((candidate) => candidate.trim().split(/\s+/)[0] ?? ''));
  const href = attribute(node, 'href');
  // The canonical link names the page; the browser does not fetch it.
  if (node.name === 'link' && href !== undefined && attribute(node, 'rel') !== 'canonical') urls.push(href);
  return urls;
}

interface Checked {
  /** The build the page is in. */
  app: SiteApp;
  /** The page's path, its build's folder first, such as portal/404.html, full-site/index.html or card/index.html. */
  file: string;
  page: Page;
  meta: ElementNode;
  /** Every element in document order. */
  order: ElementNode[];
  directives: Map<string, string[]>;
}

let env: SiteEnv;
let pages: Checked[] = [];

beforeAll(() => {
  env = readSiteEnv(inject('siteEnv'));
  const dirs = inject('appDistDirs');
  const other: [SiteApp, string, string] = options.fullSite ? ['site', OTHER, inject('cardDistDir')] : ['site', OTHER, inject('fullSiteDistDir')];
  const builds: [SiteApp, string, string][] = [...SITE_APPS.map((app): [SiteApp, string, string] => [app, app, dirs[app]]), other];
  pages = builds.flatMap(([app, folder, dir]) =>
    htmlFiles(dir).map((name) => {
      const file = `${folder}/${name}`;
      const page = loadPage(dir, name);
      const metas = page.all('meta').filter(isPolicyMeta);
      expect(metas, `${file} has one policy meta`).toHaveLength(1);
      const meta = metas[0]!;
      return { app, file, page, meta, order: descendants(page.document).map(({ node }) => node), directives: directivesOf(attribute(meta, 'content') ?? '') };
    }),
  );
});

/** The folder name of the site's other design, the one the fullSite switch does not pick. */
const OTHER = options.fullSite ? 'card' : 'full-site';

/** The site's home pages, in the design the switch picks and in the other. */
const homes = (): Checked[] => ['site/index.html', `${OTHER}/index.html`].map((name) => pages.find(({ file }) => file === name)!);

/** A page of the card: the site's own while the fullSite switch is off, otherwise the card build's. */
const isCard = ({ file }: Checked): boolean => file.startsWith(options.fullSite ? 'card/' : 'site/');

describe('the built pages', () => {
  it("include each build's root page and its 404 page, the site's other design's too", () => {
    expect(pages.map(({ file }) => file)).toEqual(
      expect.arrayContaining([...SITE_APPS, OTHER].flatMap((folder) => [`${folder}/404.html`, `${folder}/index.html`])),
    );
    expect(new Set(pages.map(({ app }) => app))).toEqual(new Set(SITE_APPS));
  });
});

describe('the policy meta (section 6.1)', () => {
  it('sits in the head of every page', () => {
    for (const { file, page, meta } of pages) expect(page.all('head meta').filter(isPolicyMeta), file).toEqual([meta]);
  });

  it('holds exactly the directives of astro.config.mjs, base-uri none on every page', () => {
    for (const { file, directives } of pages) {
      expect([...directives.keys()].sort(), file).toEqual(
        ['base-uri', 'connect-src', 'default-src', 'form-action', 'object-src', 'script-src', 'style-src'].sort(),
      );
      expect(directives.get('default-src'), file).toEqual(["'self'"]);
      expect(directives.get('base-uri'), file).toEqual(["'none'"]);
      expect(directives.get('object-src'), file).toEqual(["'none'"]);
      expect(directives.get('form-action'), file).toEqual(["'none'"]);
    }
  });

  it("forbids every connection on the site, and allows the apps only the environment's API", () => {
    for (const { app, file, directives } of pages) {
      expect(directives.get('connect-src'), file).toEqual(app === 'site' ? ["'none'"] : [`https://${env.apiDomain}`]);
    }
  });

  it('has no base element, which base-uri none would refuse', () => {
    for (const { file, page } of pages) expect(page.all('base'), file).toHaveLength(0);
  });

  it("allows scripts and styles only from the page's origin and by hash", () => {
    for (const { file, directives } of pages) {
      for (const name of ['script-src', 'style-src']) {
        const [first, ...hashes] = directives.get(name)!;
        expect(first, `${file} ${name}`).toBe("'self'");
        expect(hashes.length, `${file} ${name}`).toBeGreaterThan(0);
        for (const hash of hashes) expect(hash, `${file} ${name}`).toMatch(/^'sha256-[A-Za-z0-9+/]+={0,2}'$/);
      }
    }
  });

  it('carries the hash of the no-js script, the one hash astro.config.mjs adds', () => {
    for (const { file, directives } of pages) expect(directives.get('script-src'), file).toContain(sha256(noJsScript));
  });
});

describe('what precedes the meta (section 6.1)', () => {
  const before = ({ order, meta }: Checked): ElementNode[] => order.slice(0, order.indexOf(meta));

  it("is, of scripts, only the no-js script and the JSON-LD block, and on the card's pages no no-js script", () => {
    for (const checked of pages) {
      const scripts = before(checked).filter((node) => node.name === 'script');
      const kinds = scripts.map((script) => {
        expect(attribute(script, 'src'), checked.file).toBeUndefined();
        if (attribute(script, 'type') === 'application/ld+json') return 'json-ld';
        expect(attribute(script, 'type'), checked.file).toBeUndefined();
        expect(textContent(script), checked.file).toBe(noJsScript);
        return 'no-js';
      });
      expect(kinds.filter((kind) => kind === 'no-js'), checked.file).toEqual(isCard(checked) ? [] : ['no-js']);
      expect(kinds.filter((kind) => kind === 'json-ld').length, checked.file).toBeLessThanOrEqual(1);
    }
  });

  it("puts the JSON-LD block of the site's home pages before the meta; no app page has one", () => {
    for (const home of homes()) expect(before(home).filter((node) => attribute(node, 'type') === 'application/ld+json'), home.file).toHaveLength(1);
    for (const { app, file, page } of pages) {
      if (app !== 'site') expect(page.all('script[type="application/ld+json"]'), file).toHaveLength(0);
    }
  });

  it("loads nothing from another origin: the head's preload and icon links are on the page's own", () => {
    for (const checked of pages) {
      const urls = before(checked).flatMap(fetchedBy);
      for (const url of urls) expect(url, checked.file).toMatch(SAME_ORIGIN);
    }
    for (const folder of [...SITE_APPS, OTHER]) {
      const root = pages.find(({ file }) => file === `${folder}/index.html`)!;
      expect(before(root).flatMap(fetchedBy).length, folder).toBeGreaterThanOrEqual(2);
    }
  });
});

describe('what the policy allows (section 6.1, AC25)', () => {
  it('holds the SHA-256 of every inline script the browser runs', () => {
    for (const { file, page, directives } of pages) {
      const inline = page.all('script').filter((script) => attribute(script, 'src') === undefined && runs(script));
      expect(inline.length, file).toBeGreaterThan(0);
      for (const script of inline) expect(directives.get('script-src'), file).toContain(sha256(textContent(script)));
    }
  });

  it('holds the SHA-256 of every inlined stylesheet', () => {
    for (const { file, page, directives } of pages) {
      const styles = page.all('style');
      expect(styles.length, file).toBeGreaterThan(0);
      expect(stylesheet(page).length, file).toBeGreaterThan(0);
      for (const style of styles) expect(directives.get('style-src'), file).toContain(sha256(textContent(style)));
    }
  });

  it('needs no inline event handler and no style attribute, which hashes do not allow', () => {
    for (const { file, order } of pages) {
      for (const node of order) {
        const names = Object.keys(node.attributes);
        expect(names.filter((name) => /^on/i.test(name) || name.toLowerCase() === 'style'), `${file} ${node.name}`).toEqual([]);
      }
    }
  });

  it('runs no script from a file of another origin', () => {
    for (const { file, page } of pages) {
      for (const script of page.all('script[src]')) expect(attribute(script, 'src'), file).toMatch(SAME_ORIGIN);
    }
  });
});

describe('other origins (section 9.1)', () => {
  it('are loaded by no page', () => {
    for (const { file, page, order } of pages) {
      for (const url of order.flatMap(fetchedBy)) expect(url, file).toMatch(SAME_ORIGIN);
      expect(stylesheet(page), file).not.toMatch(/url\((?!["']?\/(?!\/))/);
    }
  });

  it("are named on the site by no policy and no data-api-origin, since the site connects nowhere", () => {
    for (const { app, file, page, meta, order } of pages) {
      if (app !== 'site') continue;
      expect(attribute(meta, 'content') ?? '', file).not.toMatch(/https?:\/\//);
      expect(order.filter((element) => element.attributes['data-api-origin'] !== undefined), file).toEqual([]);
      expect(page.html, file).not.toContain(env.apiDomain);
    }
  });

  it("are named on the apps only by connect-src and the main element's data-api-origin, which name the environment's API", () => {
    const apps = pages.filter(({ app }) => app !== 'site');
    expect(apps.length).toBeGreaterThan(0);
    for (const { file, page, meta, order } of apps) {
      const origins = (attribute(meta, 'content') ?? '').match(/https?:\/\/[^\s;]+/g);
      expect(origins, file).toEqual([`https://${env.apiDomain}`]);
      const named = order.filter((element) => element.attributes['data-api-origin'] !== undefined);
      expect(named.map((element) => [element.name, attribute(element, 'id'), attribute(element, 'data-api-origin')]), file).toEqual([
        ['main', 'main', `https://${env.apiDomain}`],
      ]);
      const rest = page.html.replace(/<meta\b[^>]*\bhttp-equiv="content-security-policy"[^>]*>/i, '').replace(/\sdata-api-origin="[^"]*"/, '');
      expect(rest, file).not.toMatch(/https?:\/\//i);
    }
  });
});
