// @ts-check
/**
 * A small static server for one built app, for the browser tests (section 9.3
 * of the portal specification). playwright.config.ts starts it once for each
 * app as its web servers: `node e2e/serve.mjs <built app folder> <port>`, such
 * as `node e2e/serve.mjs dist/portal 4322`. It answers as that app's Amplify
 * app does (section 8.4):
 * - a folder URL, such as /customer/, from the folder's index.html;
 * - a folder URL without its trailing slash, such as /customer, with a 301 to
 *   the same URL with the slash, the query kept (E266);
 * - for the site only, the old app paths (decision D42) with a 301 to the
 *   apps' real hosts, the rest of the path and the query kept: /portal and
 *   /portal/… to https://{PortalDomain}/…, /admin and /admin/… to
 *   https://{AdminDomain}/…, /signed-out and /signed-out/… to
 *   https://{PortalDomain}/signed-out/…;
 * - a path with no file with that app's 404.html as the body and status 404,
 *   at the address asked for and with no redirect, as the app's last rule,
 *   /<*> to /404.html with status 404-200 (a 404 rewrite), answers;
 *   a missing page address without its slash, such as /no-such-page, gets
 *   that 404 directly, where Amplify first sends a 301 to /no-such-page/;
 * - every answer with that app's custom headers of section 8.4: the security
 *   headers on every path; Strict-Transport-Security with includeSubDomains
 *   for all three apps; X-Robots-Tag on every answer, noindex on the two
 *   apps and noindex, nofollow on the site, in both environments; and Cache-Control
 *   on a 200 answer under /_astro/ only, as Amplify applies a Cache-Control
 *   custom header to 200 answers only.
 * The msp-prod rule from www.{SiteDomain} to {SiteDomain} matches a host
 * name, which a server on localhost never receives, so it is not served here.
 *
 * Which app the folder holds is its last name, site, portal or admin, as the
 * builds write them (dist/<app>, build/site/<env>/<app>). Which environment it
 * was built for comes from the build itself: an app's home page names the
 * apiDomain of its environment in the connect-src of its Content Security
 * Policy, and the site's home page names its siteDomain in its canonical link.
 *
 * It listens on the given port of the loopback addresses, 127.0.0.1 and ::1,
 * so that http://localhost:<port> reaches it whichever address localhost
 * resolves to first, and nothing outside this computer does. It sets no
 * cookie.
 *
 * It also serves the private preview of the full site, the folder
 * build/preview/site that `pnpm build:preview` writes, which the browser
 * tests serve on 4324. To look at the preview from a phone on the same
 * network, a third argument names this computer's address on its private
 * network, and the server listens there too:
 * `node e2e/serve.mjs build/preview/site 4324 192.168.1.20`. Only an IPv4
 * address of the private ranges of RFC 1918 (10/8, 172.16/12, 192.168/16,
 * https://www.rfc-editor.org/rfc/rfc1918#section-3) is taken, so the
 * server is never reachable from outside that network through this argument,
 * and never on every address at once (0.0.0.0).
 */
import { createServer } from 'node:http';
import { BlockList, isIPv4 } from 'node:net';
import { readFile, stat } from 'node:fs/promises';
import { basename, extname, join, resolve, sep } from 'node:path';
import { SITE_ENV_NAMES, readSiteEnv } from '../src/lib/site-env.ts';
import { readSiteApp } from '../src/lib/site-app.ts';

const LOOPBACK = ['127.0.0.1', '::1'];

/** The private IPv4 ranges of RFC 1918, section 3. */
const PRIVATE_NETWORKS = new BlockList();
PRIVATE_NETWORKS.addSubnet('10.0.0.0', 8, 'ipv4');
PRIVATE_NETWORKS.addSubnet('172.16.0.0', 12, 'ipv4');
PRIVATE_NETWORKS.addSubnet('192.168.0.0', 16, 'ipv4');

/** The media types of the files a build holds. */
const TYPES = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.webmanifest', 'application/manifest+json; charset=utf-8'],
  ['.txt', 'text/plain; charset=utf-8'],
  ['.xml', 'application/xml; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.avif', 'image/avif'],
  ['.ico', 'image/x-icon'],
  ['.woff2', 'font/woff2'],
  ['.pdf', 'application/pdf'],
]);

const [folderArgument, portArgument, networkArgument, ...extra] = process.argv.slice(2);
const port = Number(portArgument);
const privateAddress = networkArgument === undefined || (isIPv4(networkArgument) && PRIVATE_NETWORKS.check(networkArgument, 'ipv4'));
if (!folderArgument || !Number.isInteger(port) || port < 1024 || port > 65535 || !privateAddress || extra.length > 0) {
  console.error(
    'Usage: node e2e/serve.mjs <built app folder> <port from 1024 to 65535> [this computer\'s address on its private network, 10.x.x.x, 172.16.x.x to 172.31.x.x or 192.168.x.x]',
  );
  process.exit(2);
}
const HOSTS = networkArgument === undefined ? LOOPBACK : [...LOOPBACK, networkArgument];
const root = resolve(folderArgument);
const app = readSiteApp(basename(root));

/**
 * The environment the folder was built for: for an app, the one whose
 * apiDomain the home page's connect-src names; for the site, the one whose
 * siteDomain its canonical link names.
 * @returns {Promise<import('../src/lib/site-env.ts').SiteEnv>}
 */
async function builtEnvironment() {
  const home = await readFile(join(root, 'index.html'), 'utf8').catch(() => {
    throw new Error(`${root} has no index.html: run pnpm build first`);
  });
  const envs = SITE_ENV_NAMES.map((name) => readSiteEnv(name));
  if (app === 'site') {
    const host = /<link rel="canonical" href="https:\/\/([a-z0-9.-]+)\/"/.exec(home)?.[1];
    const env = envs.find(({ siteDomain }) => siteDomain === host);
    if (!env) throw new Error(`${root}/index.html names no site host of infra/env/ in its canonical link`);
    return env;
  }
  const host = /connect-src https:\/\/([a-z0-9.-]+)/.exec(home)?.[1];
  const env = envs.find(({ apiDomain }) => apiDomain === host);
  if (!env) throw new Error(`${root}/index.html names no API host of infra/env/ in its connect-src`);
  return env;
}

const env = await builtEnvironment();

/** The custom headers of section 8.4 that apply to every path of this app. */
const everyPath = {
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "frame-ancestors 'none'",
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Robots-Tag': app === 'site' ? 'noindex, nofollow' : 'noindex',
};

/**
 * The site's rules for the old app paths (section 8.4, rule 2), in order:
 * each source, as a path with no placeholder or as a path followed by a
 * placeholder, and the target the placeholder carries into.
 * @type {readonly { readonly exact: string, readonly prefix: string, readonly target: string }[]}
 */
const oldAppPaths =
  app === 'site'
    ? [
        { exact: '/portal', prefix: '/portal/', target: `https://${env.portalDomain}/` },
        { exact: '/admin', prefix: '/admin/', target: `https://${env.adminDomain}/` },
        { exact: '/signed-out', prefix: '/signed-out/', target: `https://${env.portalDomain}/signed-out/` },
      ]
    : [];

/**
 * Where an old app path goes, with the rest of its path and its query, or
 * null for any other path.
 * @param {URL} url
 * @returns {string | null}
 */
function movedTo(url) {
  for (const { exact, prefix, target } of oldAppPaths) {
    if (url.pathname === exact) return `${target}${url.search}`;
    if (url.pathname.startsWith(prefix)) return `${target}${url.pathname.slice(prefix.length)}${url.search}`;
  }
  return null;
}

/**
 * The file a path names, or null when the path leaves the folder or cannot be
 * decoded.
 * @param {string} pathname
 * @returns {string | null}
 */
function fileOf(pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;
  const file = resolve(root, `.${decoded}`);
  return file === root || file.startsWith(root + sep) ? file : null;
}

/**
 * Whether a path is a file, a folder, or neither.
 * @param {string} path
 * @returns {Promise<'file' | 'folder' | null>}
 */
async function kindOf(path) {
  const stats = await stat(path).catch(() => null);
  if (stats?.isFile()) return 'file';
  if (stats?.isDirectory()) return 'folder';
  return null;
}

/**
 * The answer for one request: a redirect, a file or the 404 page. The rules
 * apply from the top down, as Amplify applies them (E184).
 * @param {URL} url
 * @returns {Promise<{ status: number, headers: Record<string, string>, file?: string }>}
 */
async function answer(url) {
  const moved = movedTo(url);
  if (moved !== null) return { status: 301, headers: { Location: moved } };
  const file = fileOf(url.pathname);
  if (file !== null) {
    if (url.pathname.endsWith('/')) {
      const index = join(file, 'index.html');
      if ((await kindOf(index)) === 'file') return { status: 200, headers: {}, file: index };
    } else {
      const kind = await kindOf(file);
      if (kind === 'file') return { status: 200, headers: {}, file };
      if (kind === 'folder' && (await kindOf(join(file, 'index.html'))) === 'file') {
        return { status: 301, headers: { Location: `${url.pathname}/${url.search}` } };
      }
    }
  }
  return { status: 404, headers: {}, file: join(root, '404.html') };
}

/**
 * Writes the answer for one request. Only GET and HEAD are served.
 * @param {import('node:http').IncomingMessage} request
 * @param {import('node:http').ServerResponse} response
 */
async function respond(request, response) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { ...everyPath, Allow: 'GET, HEAD' }).end();
    return;
  }
  const url = new URL(request.url ?? '/', `http://localhost:${port}`);
  const { status, headers, file } = await answer(url);
  /** @type {Record<string, string | number>} */
  const head = { ...everyPath, ...headers };
  let body = Buffer.alloc(0);
  if (file) {
    body = await readFile(file);
    head['Content-Type'] = TYPES.get(extname(file)) ?? 'application/octet-stream';
    if (status === 200 && url.pathname.startsWith('/_astro/')) head['Cache-Control'] = 'public, max-age=31536000, immutable';
  }
  head['Content-Length'] = body.length;
  response.writeHead(status, head);
  response.end(request.method === 'HEAD' ? undefined : body);
}

/**
 * The request listener: a failure to read a file answers 500.
 * @param {import('node:http').IncomingMessage} request
 * @param {import('node:http').ServerResponse} response
 */
function handle(request, response) {
  respond(request, response).catch(() => {
    if (!response.headersSent) response.writeHead(500, everyPath);
    response.end();
  });
}

for (const host of HOSTS) {
  const listener = createServer(handle);
  listener.on('error', (/** @type {NodeJS.ErrnoException} */ error) => {
    // A computer without IPv6 has no ::1; 127.0.0.1 then serves localhost alone.
    if (host === '::1' && (error.code === 'EADDRNOTAVAIL' || error.code === 'EAFNOSUPPORT')) return;
    console.error(`Cannot listen on ${host} port ${port}: ${error.message}`);
    process.exit(1);
  });
  listener.listen(port, host);
}
console.log(`Serving ${root} (${app}, ${env.environment}) at http://localhost:${port}/`);
if (networkArgument !== undefined) console.log(`and on the private network at http://${networkArgument}:${port}/`);
