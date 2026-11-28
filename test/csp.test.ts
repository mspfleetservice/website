/**
 * The Content Security Policy of section 6.1 of the portal specification, on
 * every page of the built site (test/global-setup.ts builds it, or names the
 * deployed build with TEST_DIST_DIR), for the environment the site was built
 * for. Each page has one policy meta in its head, with the directives of
 * astro.config.mjs and connect-src naming exactly the environment's API. Only
 * the no-js script and the JSON-LD block precede the meta, and nothing
 * before it loads from another origin. Every script the browser runs and
 * every inlined stylesheet has its SHA-256 in the policy, and no page loads
 * anything from another origin.
 */
import { createHash } from 'node:crypto';
import { readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { beforeAll, describe, expect, inject, it } from 'vitest';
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
  const dir = inject('distDir');
  pages = htmlFiles(dir).map((file) => {
    const page = loadPage(dir, file);
    const metas = page.all('meta').filter(isPolicyMeta);
    expect(metas, `${file} has one policy meta`).toHaveLength(1);
    const meta = metas[0]!;
    return { file, page, meta, order: descendants(page.document).map(({ node }) => node), directives: directivesOf(attribute(meta, 'content') ?? '') };
  });
});

describe('the built pages', () => {
  it('include the home page and the 404 page', () => {
    expect(pages.map(({ file }) => file)).toEqual(expect.arrayContaining(['404.html', 'index.html']));
  });
});

describe('the policy meta (section 6.1)', () => {
  it('sits in the head of every page', () => {
    for (const { file, page, meta } of pages) expect(page.all('head meta').filter(isPolicyMeta), file).toEqual([meta]);
  });

  it("holds exactly the directives of astro.config.mjs, connect-src naming the environment's API", () => {
    for (const { file, directives } of pages) {
      expect([...directives.keys()].sort(), file).toEqual(
        ['base-uri', 'connect-src', 'default-src', 'form-action', 'object-src', 'script-src', 'style-src'].sort(),
      );
      expect(directives.get('default-src'), file).toEqual(["'self'"]);
      expect(directives.get('base-uri'), file).toEqual(["'self'"]);
      expect(directives.get('object-src'), file).toEqual(["'none'"]);
      expect(directives.get('form-action'), file).toEqual(["'none'"]);
      expect(directives.get('connect-src'), file).toEqual([`https://${env.apiDomain}`]);
    }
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

  it('is, of scripts, only the no-js script and the JSON-LD block', () => {
    for (const checked of pages) {
      const scripts = before(checked).filter((node) => node.name === 'script');
      const kinds = scripts.map((script) => {
        expect(attribute(script, 'src'), checked.file).toBeUndefined();
        if (attribute(script, 'type') === 'application/ld+json') return 'json-ld';
        expect(attribute(script, 'type'), checked.file).toBeUndefined();
        expect(textContent(script), checked.file).toBe(noJsScript);
        return 'no-js';
      });
      expect(kinds.filter((kind) => kind === 'no-js'), checked.file).toEqual(['no-js']);
      expect(kinds.filter((kind) => kind === 'json-ld').length, checked.file).toBeLessThanOrEqual(1);
    }
  });

  it('puts the JSON-LD block of the home page before the meta', () => {
    const home = pages.find(({ file }) => file === 'index.html')!;
    expect(before(home).filter((node) => attribute(node, 'type') === 'application/ld+json')).toHaveLength(1);
  });

  it("loads nothing from another origin: the head's preload and icon links are on the page's own", () => {
    for (const checked of pages) {
      const urls = before(checked).flatMap(fetchedBy);
      for (const url of urls) expect(url, checked.file).toMatch(SAME_ORIGIN);
    }
    const home = pages.find(({ file }) => file === 'index.html')!;
    expect(before(home).flatMap(fetchedBy).length).toBeGreaterThanOrEqual(2);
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

  it("are named only by connect-src and data-api-origin, which name the environment's API", () => {
    for (const { file, meta, order } of pages) {
      const origins = (attribute(meta, 'content') ?? '').match(/https?:\/\/[^\s;]+/g);
      expect(origins, file).toEqual([`https://${env.apiDomain}`]);
      for (const node of order.filter((element) => element.attributes['data-api-origin'] !== undefined)) {
        expect(attribute(node, 'data-api-origin'), file).toBe(`https://${env.apiDomain}`);
      }
    }
  });
});
