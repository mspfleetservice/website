/**
 * e2e/serve.mjs, the test server, answers as the Amplify app does (section 9.3
 * of the portal specification): a folder URL from its index.html, a folder
 * without its slash with a 301, a path with no file with 404.html and status
 * 404, and the section 8.4 headers on every answer. The browser tests rely on
 * it, so it is checked here.
 */
import { SITE_ENV_NAMES, readSiteEnv } from '../src/lib/site-env.ts';
import { expect, test } from './fixtures/test.ts';

/** The headers of section 8.4 that every answer carries. */
const everyAnswer = {
  'strict-transport-security': 'max-age=31536000',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'content-security-policy': "frame-ancestors 'none'",
  'referrer-policy': 'strict-origin-when-cross-origin',
} as const;

test.describe('the test server', () => {
  // The server does not depend on the browser, so it is checked once.
  test.beforeEach(({}, testInfo) => {
    test.skip(testInfo.project.name !== 'chromium-desktop', 'The test server is checked once, in chromium-desktop.');
  });

  test('answers a folder URL from its index.html, with the headers and the robots header of the build', async ({ request, apiOrigin }) => {
    const env = SITE_ENV_NAMES.map((name) => readSiteEnv(name)).find(({ apiDomain }) => `https://${apiDomain}` === apiOrigin);
    expect(env, 'the build names the API of a known environment').toBeDefined();
    for (const path of ['/', '/portal/', '/admin/customer/', '/signed-out/no-access/']) {
      const response = await request.get(path, { maxRedirects: 0 });
      expect(response.status(), path).toBe(200);
      const headers = response.headers();
      expect(headers['content-type']).toBe('text/html; charset=utf-8');
      for (const [name, value] of Object.entries(everyAnswer)) expect(headers[name], `${name} on ${path}`).toBe(value);
      expect(headers['x-robots-tag'], path).toBe(env?.searchIndexing ? undefined : 'noindex');
      expect(await response.text()).toMatch(/^<!DOCTYPE html>/i);
    }
  });

  test('sends a folder without its slash on with a 301, keeping the query', async ({ request }) => {
    for (const [path, location] of [
      ['/portal', '/portal/'],
      ['/portal?error=file', '/portal/?error=file'],
      ['/signed-out/no-access', '/signed-out/no-access/'],
    ] as const) {
      const response = await request.get(path, { maxRedirects: 0 });
      expect(response.status(), path).toBe(301);
      expect(response.headers()['location'], path).toBe(location);
      expect(response.headers()['x-frame-options'], path).toBe('DENY');
    }
  });

  test('answers a path with no file with 404.html and status 404, and never leaves the built folder', async ({ request }) => {
    const notFound = await (await request.get('/404.html')).text();
    // The URL parser turns '/%2e%2e/' into '/' before the server sees it
    // (https://url.spec.whatwg.org/#double-dot-path-segment), so each way out of the folder is
    // written as one segment the parser keeps; the server decodes it to '/../package.json'.
    for (const path of ['/no-such-page/', '/portal/missing.js', '/_astro/no-such-file.js', '/..%2fpackage.json', '/%2E%2E%2Fpackage.json']) {
      const response = await request.get(path, { maxRedirects: 0 });
      expect(response.status(), path).toBe(404);
      expect(await response.text(), path).toBe(notFound);
      expect(response.headers()['x-content-type-options'], path).toBe('nosniff');
      // Amplify applies a Cache-Control custom header to 200 answers only (section 8.4).
      expect(response.headers()['cache-control'], path).toBeUndefined();
    }
  });

  test('lets the browser keep a file under /_astro/ for a year', async ({ request }) => {
    const html = await (await request.get('/portal/')).text();
    const asset = /(?:src|href)="(\/_astro\/[^"]+)"/.exec(html)?.[1];
    expect(asset, 'the page loads a file from /_astro/').toBeDefined();
    const response = await request.get(asset ?? '/_astro/');
    expect(response.status()).toBe(200);
    expect(response.headers()['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(response.headers()['strict-transport-security']).toBe('max-age=31536000');
  });

  test('answers only GET and HEAD', async ({ request }) => {
    const head = await request.head('/portal/');
    expect(head.status()).toBe(200);
    expect(await head.text()).toBe('');
    const post = await request.post('/portal/', { data: {} });
    expect(post.status()).toBe(405);
    expect(post.headers()['allow']).toBe('GET, HEAD');
  });
});
