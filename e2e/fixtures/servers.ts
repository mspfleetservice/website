/**
 * The local servers of the browser tests (section 9.3 of the portal
 * specification): one for each built app, and one for the full site, each on
 * its own port of localhost, so each has its own origin as each app has its
 * own host when deployed. The config starts them as its web servers and the
 * tests reach them here.
 */

/** The three apps, as SITE_APP names them and the builds name their folders. */
export const apps = ['site', 'portal', 'admin'] as const;
export type App = (typeof apps)[number];

/**
 * What the servers serve: the three apps as they ship, the site in the
 * design the fullSite switch of src/data/options.ts picks (the card while it
 * is off), and the full site, the site's other design, from the private
 * preview build that `pnpm build:preview` writes.
 */
export const servers = [...apps, 'full-site'] as const;
export type Server = (typeof servers)[number];

/** The port each server listens on. */
export const portOf = { site: 4321, portal: 4322, admin: 4323, 'full-site': 4324 } as const satisfies Record<Server, number>;

/** The origin each server is reached at in the tests. */
export function originOf(server: Server): string {
  return `http://localhost:${portOf[server]}`;
}

/** The app a server's build is a build of: the full site is a build of the site. */
export function appOf(server: Server): App {
  return server === 'full-site' ? 'site' : server;
}

/** The folder of the private preview build of the full site, which `pnpm build:preview` writes and the pipeline never ships. */
export const previewBuild = 'build/preview/site';

/**
 * The folder each server serves: for an app, dist/<app>, which `pnpm build`
 * writes, or in CI the msp-prod build, build/site/msp-prod/<app>, which the
 * workflow builds before it runs the tests; for the full site, the preview
 * build, which its web server builds first.
 */
export function buildOf(server: Server): string {
  if (server === 'full-site') return previewBuild;
  return `${process.env.CI ? 'build/site/msp-prod' : 'dist'}/${server}`;
}
