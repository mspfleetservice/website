// @ts-check
/**
 * A small static server for a built site, for the browser tests (section 9.3
 * of the portal specification). playwright.config.ts starts it as its web
 * server: `node e2e/serve.mjs <folder>`. It answers as the Amplify app does
 * (section 8.4):
 * - a folder URL, such as /portal/, from the folder's index.html;
 * - a folder URL without its trailing slash, such as /portal, with a 301 to
 *   the same URL with the slash, the query kept;
 * - a path with no file with 404.html and status 404;
 * - every answer with the custom headers of section 8.4: the security headers
 *   on every path, X-Robots-Tag only for an environment that is not indexed,
 *   and Cache-Control on a 200 answer under /_astro/ only, as Amplify applies
 *   a Cache-Control custom header to 200 answers only.
 *
 * Which environment the folder was built for comes from the build itself:
 * the connect-src host of its home page's Content Security Policy is the
 * apiDomain of one of the files in infra/env/.
 *
 * It listens on port 4321 of the loopback addresses only, 127.0.0.1 and ::1,
 * so that http://localhost:4321 reaches it whichever address localhost
 * resolves to first, and nothing outside this computer does.
 */
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { SITE_ENV_NAMES, readSiteEnv } from '../src/lib/site-env.ts';

const PORT = 4321;
const HOSTS = ['127.0.0.1', '::1'];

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

const folderArgument = process.argv[2];
if (!folderArgument) {
  console.error('Usage: node e2e/serve.mjs <built site folder>');
  process.exit(2);
}
const root = resolve(folderArgument);

/**
 * The environment the folder was built for: the one whose apiDomain the home
 * page's connect-src names.
 * @returns {Promise<import('../src/lib/site-env.ts').SiteEnv>}
 */
async function builtEnvironment() {
  const home = await readFile(join(root, 'index.html'), 'utf8').catch(() => {
    throw new Error(`${root} has no index.html: run pnpm build first`);
  });
  const host = /connect-src https:\/\/([a-z0-9.-]+)/.exec(home)?.[1];
  const env = SITE_ENV_NAMES.map((name) => readSiteEnv(name)).find(({ apiDomain }) => apiDomain === host);
  if (!env) throw new Error(`${root}/index.html names no API host of infra/env/ in its connect-src`);
  return env;
}

const env = await builtEnvironment();

/** The custom headers of section 8.4 that apply to every path. */
const everyPath = {
  'Strict-Transport-Security': 'max-age=31536000',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "frame-ancestors 'none'",
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  ...(env.searchIndexing ? {} : { 'X-Robots-Tag': 'noindex' }),
};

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
 * The answer for one request: a file, a redirect or the 404 page.
 * @param {URL} url
 * @returns {Promise<{ status: number, headers: Record<string, string>, file?: string }>}
 */
async function answer(url) {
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
  const url = new URL(request.url ?? '/', `http://localhost:${PORT}`);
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
    console.error(`Cannot listen on ${host} port ${PORT}: ${error.message}`);
    process.exit(1);
  });
  listener.listen(PORT, host);
}
console.log(`Serving ${root} (${env.environment}) at http://localhost:${PORT}/`);
