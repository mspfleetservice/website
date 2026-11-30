/**
 * What the last step of each deploy job reads (section 8.5 of the portal
 * specification): the build marker and the hosts of an environment.
 *
 * - The build marker is the file version.txt at the root of every app's
 *   build, served at https://<app host>/version.txt with the app's own
 *   headers. It holds the commit the build was made from, which the workflow
 *   gives the build in SITE_COMMIT (github.sha), and a newline; a build
 *   without it, such as one on a developer's computer, holds the word local.
 *   It is written once the pages are built, so no page, no policy and no
 *   other file of the build changes. The repository is public, so the commit
 *   is no secret. The builds that never ship, the private preview of the full
 *   site and the tests' own builds, take the same config, so they carry the
 *   marker too, with local, since nothing gives them a commit.
 * - The hosts file lists the four hosts of an environment that the check
 *   requests, one "<name> <host>" line each: the site, the customer app, the
 *   admin app and the API. The build job writes one for each environment
 *   into the release artifact (scripts/deploy-hosts.ts), so the deploy jobs,
 *   which check out nothing, read the hosts from the environment files too.
 *
 * It runs under plain Node too (scripts/deploy-hosts.ts), so it holds only
 * erasable TypeScript and writes every import with its extension.
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { AstroIntegration } from 'astro';
import { readSiteEnv, type SiteEnv } from './site-env.ts';

/** The marker's name in the root of every app's build. */
export const MARKER_FILE = 'version.txt';

/** What a build without a commit carries in its marker. */
export const LOCAL_BUILD = 'local';

/** A full commit ID as github.sha gives it: 40 lowercase hexadecimal digits. */
const COMMIT = /^[0-9a-f]{40}$/;

/**
 * The commit a build carries: the value of SITE_COMMIT, or local when it is
 * not set or empty. Throws, naming the value, for anything but a full commit
 * ID, so a workflow that passes a wrong value fails its build.
 */
export function buildCommit(value: string | undefined): string {
  if (value === undefined || value === '') return LOCAL_BUILD;
  if (!COMMIT.test(value)) {
    throw new Error(`SITE_COMMIT must be a full commit ID, 40 lowercase hexadecimal digits, not "${value}"`);
  }
  return value;
}

/** The marker's content: the commit and a newline. */
export function markerText(commit: string): string {
  return `${commit}\n`;
}

/**
 * An Astro integration that writes the marker into the build's output folder
 * when the build is done, after every page is written
 * (https://docs.astro.build/en/reference/integrations-reference/#astrobuilddone).
 */
export function buildMarker(commit: string): AstroIntegration {
  return {
    name: 'build-marker',
    hooks: {
      'astro:build:done': ({ dir }) => {
        writeFileSync(fileURLToPath(new URL(MARKER_FILE, dir)), markerText(commit), 'utf8');
      },
    },
  };
}

/** The content of the hosts file of env: the site, the customer app, the admin app and the API, one "<name> <host>" line each. */
export function checkHosts(env: SiteEnv): string {
  const hosts: [string, string][] = [
    ['site', env.siteDomain],
    ['portal', env.portalDomain],
    ['admin', env.adminDomain],
    ['api', env.apiDomain],
  ];
  return hosts.map(([name, host]) => `${name} ${host}\n`).join('');
}

/**
 * The hosts file of the environment that name, the value of SITE_ENV, names.
 * It has no default, unlike a build: a name that is not set, empty or unknown
 * throws, so the build job fails rather than write the hosts of an
 * environment it did not mean.
 */
export function hostsFileFor(name: string | undefined): string {
  return checkHosts(readSiteEnv(name ?? ''));
}
