/**
 * e2e/serve.mjs, the test server, answers as each Amplify app does (section
 * 9.3 of the portal specification): a folder URL from its index.html, a
 * folder without its slash with a 301, a path with no file with that app's
 * 404.html and status 404 and no redirect, as the not-found rule with status
 * 404-200 answers, and that app's section 8.4 headers on every answer. The
 * browser tests rely on it, so it is checked here, against the three servers,
 * once, in site-chromium-desktop. It also sets no cookie on any answer of
 * any of its four servers, the full site's preview included, and takes a
 * third argument only when it is an address of a private network.
 */
import { spawnSync } from 'node:child_process';
import type { APIResponse } from '@playwright/test';
import { apps, buildOf, originOf, servers, type App } from '../fixtures/servers.ts';
import { expect, test } from '../fixtures/test.ts';

/** The headers of section 8.4 that every answer of every app carries. */
const security = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'content-security-policy': "frame-ancestors 'none'",
  'referrer-policy': 'strict-origin-when-cross-origin',
} as const;

/** Strict-Transport-Security: with includeSubDomains on all three apps (section 8.4, Q6). */
function hsts(): string {
  return 'max-age=31536000; includeSubDomains';
}

/** X-Robots-Tag, on every answer in both environments: noindex on the two apps, and noindex, nofollow on the site until the owner publishes it. */
function robots(app: App): string {
  return app === 'site' ? 'noindex, nofollow' : 'noindex';
}

/**
 * Another app's build, beside this app's in both layouts (dist/<app> and
 * build/site/msp-prod/<app>): its index.html is a file outside this app's
 * folder that is sure to exist, so a way out of the folder would reach it.
 */
const sibling = { site: 'portal', portal: 'admin', admin: 'site' } as const satisfies Record<App, App>;

/** The folder URLs each build holds. */
const folders = {
  site: ['/'],
  portal: ['/', '/signed-out/', '/signed-out/no-access/'],
  admin: ['/', '/customer/', '/signed-out/', '/signed-out/no-access/'],
} as const satisfies Record<App, readonly string[]>;

function expectAppHeaders(response: APIResponse, app: App, label: string): void {
  const headers = response.headers();
  for (const [name, value] of Object.entries(security)) expect(headers[name], `${name} on ${label}`).toBe(value);
  expect(headers['strict-transport-security'], `strict-transport-security on ${label}`).toBe(hsts());
  expect(headers['x-robots-tag'], `x-robots-tag on ${label}`).toBe(robots(app));
}

test.describe('the test server', () => {
  // The server does not depend on the browser, so it is checked once.
  test.beforeEach(({}, testInfo) => {
    test.skip(testInfo.project.name !== 'site-chromium-desktop', 'The test server is checked once, in site-chromium-desktop.');
  });

  for (const app of apps) {
    test.describe(`of the ${app}`, () => {
      const origin = originOf(app);

      test('answers a folder URL from its index.html, with the app\'s headers', async ({ request }) => {
        for (const path of folders[app]) {
          const response = await request.get(`${origin}${path}`, { maxRedirects: 0 });
          expect(response.status(), path).toBe(200);
          expect(response.headers()['content-type'], path).toBe('text/html; charset=utf-8');
          expectAppHeaders(response, app, `${app} ${path}`);
          // The HTML itself is not kept: Cache-Control is set under /_astro/ only.
          expect(response.headers()['cache-control'], path).toBeUndefined();
          expect(await response.text(), path).toMatch(/^<!DOCTYPE html>/i);
        }
      });

      test('sends a folder without its slash on with a 301, keeping the query', async ({ request }) => {
        // The site's only folder is its root; its old app paths are in old-paths.spec.ts.
        test.skip(app === 'site', 'The site has no folder below its root.');
        const cases =
          app === 'portal'
            ? [
                ['/signed-out', '/signed-out/'],
                ['/signed-out?error=signin', '/signed-out/?error=signin'],
                ['/signed-out/no-access', '/signed-out/no-access/'],
              ]
            : [
                ['/customer', '/customer/'],
                ['/customer?id=x', '/customer/?id=x'],
                ['/signed-out/no-access', '/signed-out/no-access/'],
              ];
        for (const [path, location] of cases) {
          const response = await request.get(`${origin}${path}`, { maxRedirects: 0 });
          expect(response.status(), path).toBe(301);
          expect(response.headers()['location'], path).toBe(location);
          expectAppHeaders(response, app, `${app} ${path}`);
        }
      });

      test('answers a path with no file with the app\'s 404.html and status 404, and never leaves the built folder', async ({ request }) => {
        const notFound = await (await request.get(`${origin}/404.html`)).text();
        // The URL parser turns '/%2e%2e/' into '/' before the server sees it
        // (https://url.spec.whatwg.org/#double-dot-path-segment), so each way out of the folder is
        // written as one segment the parser keeps, with its dots plain or encoded; the server decodes
        // it to a path that leaves the folder for a file that exists: the other app's index.html
        // beside it, or, from dist/<app>, the repository's package.json two folders up.
        const other = sibling[app];
        const escapes = [
          `/..%2f${other}%2findex.html`,
          `/%2E%2E%2F${other}%2Findex.html`,
          `/..%2f..%2fpackage.json`,
          `/%2e%2e%2f%2e%2e%2fpackage.json`,
        ];
        for (const path of ['/no-such-page/', '/missing.js', '/_astro/no-such-file.js', ...escapes]) {
          const response = await request.get(`${origin}${path}`, { maxRedirects: 0 });
          expect(response.status(), path).toBe(404);
          expect(await response.text(), path).toBe(notFound);
          expectAppHeaders(response, app, `${app} ${path}`);
          // Amplify applies a Cache-Control custom header to 200 answers only (section 8.4).
          expect(response.headers()['cache-control'], path).toBeUndefined();
        }
      });

      test('lets the browser keep a file under /_astro/ for a year', async ({ request }) => {
        const html = await (await request.get(`${origin}/`)).text();
        const asset = /(?:src|href)="(\/_astro\/[^"]+)"/.exec(html)?.[1];
        expect(asset, 'the page loads a file from /_astro/').toBeDefined();
        const response = await request.get(`${origin}${asset ?? '/_astro/'}`);
        expect(response.status()).toBe(200);
        expect(response.headers()['cache-control']).toBe('public, max-age=31536000, immutable');
        expectAppHeaders(response, app, `${app} ${asset ?? ''}`);
      });

      test('answers only GET and HEAD', async ({ request }) => {
        const head = await request.head(`${origin}/`);
        expect(head.status()).toBe(200);
        expect(await head.text()).toBe('');
        const post = await request.post(`${origin}/`, { data: {} });
        expect(post.status()).toBe(405);
        expect(post.headers()['allow']).toBe('GET, HEAD');
      });
    });
  }
});

test.describe('the test server, on every server', () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(testInfo.project.name !== 'site-chromium-desktop', 'The test server is checked once, in site-chromium-desktop.');
  });

  test('sets no cookie on a page, a file or a missing path', async ({ request }) => {
    for (const server of servers) {
      for (const path of ['/', '/robots.txt', '/no-such-page/']) {
        const response = await request.get(`${originOf(server)}${path}`, { maxRedirects: 0 });
        expect(response.headers()['set-cookie'], `${server} ${path}`).toBeUndefined();
      }
    }
  });

  test('takes as its third argument only an IPv4 address of a private network, and never every address at once', () => {
    // A refused argument stops the server before it listens anywhere.
    for (const address of ['0.0.0.0', '::', '8.8.8.8', '172.32.0.1', '192.169.0.1', '11.0.0.1', 'localhost', '192.168.1.20.5']) {
      const run = spawnSync(process.execPath, ['e2e/serve.mjs', buildOf('full-site'), '4391', address], { encoding: 'utf8', timeout: 10_000 });
      expect(run.status, address).toBe(2);
      expect(run.stderr, address).toContain('private network');
    }
    const extra = spawnSync(process.execPath, ['e2e/serve.mjs', buildOf('full-site'), '4391', '192.168.1.20', 'more'], { encoding: 'utf8', timeout: 10_000 });
    expect(extra.status).toBe(2);
  });
});
