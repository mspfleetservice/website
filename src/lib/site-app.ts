/**
 * The three applications built from this one Astro project (section 6 and
 * decision D41 of the portal specification): the marketing site, the
 * customer app and the admin app. Each is built on its own, picked by
 * SITE_APP, with its own pages folder, public files and output folder
 * (Astro's srcDir, publicDir and outDir options:
 * https://docs.astro.build/en/reference/configuration-reference/), and each
 * is served at its own host of the environment. It runs under plain Node
 * too, so it holds only erasable TypeScript and writes every import with its
 * extension.
 */
import type { SiteEnv } from './site-env.ts';

/** The app names, the values SITE_APP takes. */
export const SITE_APPS = ['site', 'portal', 'admin'] as const;
export type SiteApp = (typeof SITE_APPS)[number];

/** The folders of one app's build, each relative to the project root. */
export interface AppPaths {
  /** The folder Astro reads the pages from, in its pages/ folder. */
  readonly srcDir: string;
  /** The folder of the static files the build copies as they are. */
  readonly publicDir: string;
  /** The folder the build writes. */
  readonly outDir: string;
}

/** The app named name. Throws, naming the value, for anything but site, portal or admin. */
export function readSiteApp(name: string): SiteApp {
  if (!(SITE_APPS as readonly string[]).includes(name)) {
    throw new Error(`Unknown site app "${name}": use ${SITE_APPS.join(', ')}`);
  }
  return name as SiteApp;
}

/** The host the app is served at in env: siteDomain, portalDomain or adminDomain. */
export function appHost(env: SiteEnv, app: SiteApp): string {
  if (app === 'site') return env.siteDomain;
  return app === 'portal' ? env.portalDomain : env.adminDomain;
}

/**
 * The folders of the app's build: ./src, ./public and ./dist/site for the
 * site; ./src/apps/<app>, ./public-app and ./dist/<app> for an app.
 */
export function appPaths(app: SiteApp): AppPaths {
  if (app === 'site') return { srcDir: './src', publicDir: './public', outDir: './dist/site' };
  return { srcDir: `./src/apps/${app}`, publicDir: './public-app', outDir: `./dist/${app}` };
}
