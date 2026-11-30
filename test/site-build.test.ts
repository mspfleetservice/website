/**
 * The files of the three builds (sections 3.2, 6 and 9.1 of the portal
 * specification), as test/global-setup.ts builds them or as TEST_DIST_DIR
 * names the deployed ones: the site holds only its home page, its 404 page
 * and their assets, with no page under portal/, admin/ or signed-out/ (section
 * 6.9); each app holds exactly its own pages, and no page of the marketing
 * site. Each build's _astro/ folder holds only assets, and the site's holds no
 * script, so no app code ships with it. Every build also holds the build
 * marker version.txt (section 8.5), which the last step of each deploy job
 * reads: the commit the workflow gives the build, or local, and a newline.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { beforeAll, describe, expect, inject, it } from 'vitest';
import { options } from '../src/data/options';
import { MARKER_FILE, buildCommit, markerText } from '../src/lib/deploy-check';
import { SITE_APPS, type SiteApp } from '../src/lib/site-app';
import { attribute, loadPage } from './html';

/** Every file under dir but those in _astro/, as a path relative to it. */
function files(dir: string, under = dir): string[] {
  return readdirSync(under)
    .flatMap((name) => {
      const path = join(under, name);
      if (statSync(path).isDirectory()) return relative(dir, path) === '_astro' ? [] : files(dir, path);
      return [relative(dir, path)];
    })
    .sort();
}

const PAGES: Record<SiteApp, string[]> = {
  site: ['404.html', 'favicon.svg', 'index.html', 'robots.txt', 'version.txt'],
  portal: ['404.html', 'favicon.svg', 'index.html', 'robots.txt', 'signed-out/index.html', 'signed-out/no-access/index.html', 'version.txt'],
  admin: [
    '404.html',
    'customer/index.html',
    'favicon.svg',
    'index.html',
    'robots.txt',
    'signed-out/index.html',
    'signed-out/no-access/index.html',
    'version.txt',
  ],
};

let dirs: Record<SiteApp, string>;

beforeAll(() => {
  dirs = inject('appDistDirs');
});

describe('the three builds (sections 3.2, 6)', () => {
  it('are three folders, one per app, the site handed to the site tests', () => {
    expect(Object.keys(dirs).sort()).toEqual([...SITE_APPS].sort());
    expect(new Set(Object.values(dirs)).size).toBe(3);
    expect(inject('distDir')).toBe(dirs.site);
  });

  it('each hold exactly their pages, the icon, robots.txt and the build marker version.txt, besides _astro/', () => {
    for (const app of SITE_APPS) expect(files(dirs[app]), app).toEqual(PAGES[app]);
  });

  it("each hold in _astro/ only files, and no page", () => {
    for (const app of SITE_APPS) {
      const assets = join(dirs[app], '_astro');
      const names = readdirSync(assets);
      expect(names.length, app).toBeGreaterThan(0);
      for (const name of names) {
        expect(statSync(join(assets, name)).isFile(), `${app} ${name}`).toBe(true);
        expect(name, `${app} ${name}`).toMatch(/\.(js|woff2|svg)$/);
      }
    }
  });
});

describe('the build marker version.txt (section 8.5)', () => {
  it('is the same in the three builds: a full commit ID or local, and a newline', () => {
    expect(MARKER_FILE).toBe('version.txt');
    const markers = SITE_APPS.map((app) => readFileSync(join(dirs[app], MARKER_FILE), 'utf8'));
    expect(markers[0]).toMatch(/^(?:[0-9a-f]{40}|local)\n$/);
    expect(markers).toEqual(SITE_APPS.map(() => markers[0]));
  });

  it("is, in the builds the tests make on the side, the commit of the tests' SITE_COMMIT, or local without one", () => {
    // The design the fullSite switch does not pick, and the options build, are always built for the tests.
    const side = [options.fullSite ? inject('cardDistDir') : inject('fullSiteDistDir'), inject('optionsDistDir')];
    for (const dir of side) expect(readFileSync(join(dir, MARKER_FILE), 'utf8'), dir).toBe(markerText(buildCommit(process.env.SITE_COMMIT)));
  });
});

describe("the full site's build, the site with the fullSite switch on", () => {
  it('holds the same files as the shipped site, besides _astro/, and in _astro/ no script', () => {
    const full = inject('fullSiteDistDir');
    expect(files(full)).toEqual(PAGES.site);
    expect(readdirSync(join(full, '_astro')).filter((name) => !/\.(woff2|svg)$/.test(name))).toEqual([]);
  });
});

describe('the site build (section 6.9)', () => {
  it('has no page under portal/, admin/ or signed-out/', () => {
    for (const folder of ['portal', 'admin', 'signed-out']) expect(existsSync(join(dirs.site, folder)), folder).toBe(false);
    expect(files(dirs.site).filter((file) => file.includes('/'))).toEqual([]);
  });

  it('ships no script file, so no app code is in it', () => {
    expect(readdirSync(join(dirs.site, '_astro')).filter((name) => name.endsWith('.js'))).toEqual([]);
  });
});

describe('the app builds (section 6)', () => {
  it("have no page of the marketing site: their root and 404 pages are the app's own", () => {
    // The full site's pages, where the marketing header and footer are; the card has neither.
    const siteHome = loadPage(inject('fullSiteDistDir'), 'index.html');
    const site404 = loadPage(inject('fullSiteDistDir'), '404.html');
    for (const app of ['portal', 'admin'] as const) {
      for (const [file, public_] of [
        ['index.html', siteHome],
        ['404.html', site404],
      ] as const) {
        const page = loadPage(dirs[app], file);
        expect(page.all('meta[name="robots"]').map((meta) => attribute(meta, 'content')), `${app} ${file}`).toEqual(['noindex']);
        expect(page.all('.site-header, .site-footer'), `${app} ${file}`).toHaveLength(0);
        expect(page.all('nav#app-nav'), `${app} ${file}`).toHaveLength(1);
        expect(public_.all('.site-header, .site-footer'), `site ${file}`).toHaveLength(2);
        expect(public_.all('nav#app-nav'), `site ${file}`).toHaveLength(0);
      }
    }
  });
});
