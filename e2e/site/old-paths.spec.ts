/**
 * The site's old app paths (decision D42, section 8.4 rule 2 and section 9.3
 * of the portal specification): /portal…, /admin… and /signed-out… answer 301
 * with a Location on the right app's host, the rest of the path and the query
 * kept, and following each Location, on that app's test server, ends on the
 * app's page with 200 (AC37). The answers do not depend on the browser, so
 * they are checked once, in site-chromium-desktop.
 */
import { originOf } from '../fixtures/servers.ts';
import { expect, test } from '../fixtures/test.ts';

/** Each old path, the app it moved to and the path and query it keeps there. */
const moved = [
  { from: '/portal/', app: 'portal', to: '/' },
  { from: '/portal', app: 'portal', to: '/' },
  { from: '/portal/?error=file', app: 'portal', to: '/?error=file' },
  { from: '/portal/signed-out/no-access/', app: 'portal', to: '/signed-out/no-access/' },
  { from: '/admin/', app: 'admin', to: '/' },
  { from: '/admin', app: 'admin', to: '/' },
  { from: '/admin/customer/?id=x', app: 'admin', to: '/customer/?id=x' },
  { from: '/admin/customer?id=x', app: 'admin', to: '/customer?id=x' },
  { from: '/signed-out/', app: 'portal', to: '/signed-out/' },
  { from: '/signed-out', app: 'portal', to: '/signed-out/' },
  { from: '/signed-out/?error=signin', app: 'portal', to: '/signed-out/?error=signin' },
  { from: '/signed-out/no-access/', app: 'portal', to: '/signed-out/no-access/' },
] as const;

test.describe('the old app paths', () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(testInfo.project.name !== 'site-chromium-desktop', 'The redirects are checked once, in site-chromium-desktop.');
  });

  for (const { from, app, to } of moved) {
    test(`${from} answers 301 to the ${app} app's ${to}, and that page answers 200`, async ({ request, env }) => {
      const response = await request.get(from, { maxRedirects: 0 });
      expect(response.status(), from).toBe(301);
      const host = app === 'portal' ? env.portalDomain : env.adminDomain;
      const location = response.headers()['location'];
      expect(location, from).toBe(`https://${host}${to}`);

      // The same path and query on the app's test server: a folder without its slash gets the slash first.
      const local = `${originOf(app)}${to}`;
      const page = await request.get(local);
      expect(page.status(), local).toBe(200);
      expect(page.headers()['content-type'], local).toBe('text/html; charset=utf-8');
      expect(new URL(page.url()).search, local).toBe(new URL(local).search);
    });
  }

  test('a path that only starts like an old one is the site\'s 404', async ({ request }) => {
    for (const path of ['/portals/', '/administrator', '/signed-outside/']) {
      const response = await request.get(path, { maxRedirects: 0 });
      expect(response.status(), path).toBe(404);
      expect(response.headers()['location'], path).toBeUndefined();
    }
  });
});
