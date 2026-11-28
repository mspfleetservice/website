/**
 * The three local servers of the browser tests (section 9.3 of the portal
 * specification): one for each built app, each on its own port of localhost,
 * so each app has its own origin as it has its own host when deployed. The
 * config starts them as its web servers and the tests reach them here.
 */

/** The three apps, as SITE_APP names them and the builds name their folders. */
export const apps = ['site', 'portal', 'admin'] as const;
export type App = (typeof apps)[number];

/** The port each app's server listens on. */
export const portOf = { site: 4321, portal: 4322, admin: 4323 } as const satisfies Record<App, number>;

/** The origin each app is served at in the tests. */
export function originOf(app: App): string {
  return `http://localhost:${portOf[app]}`;
}

/**
 * The folder of each app's build: dist/<app>, which `pnpm build` writes, or
 * in CI the msp-prod build, build/site/msp-prod/<app>, which the workflow
 * builds before it runs the tests.
 */
export function buildOf(app: App): string {
  return `${process.env.CI ? 'build/site/msp-prod' : 'dist'}/${app}`;
}
