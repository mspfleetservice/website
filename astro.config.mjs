// @ts-check
import { createHash } from 'node:crypto';
import { defineConfig } from 'astro/config';
import { options } from './src/data/options.ts';
import { buildCommit, buildMarker } from './src/lib/deploy-check.ts';
import { readSiteEnv } from './src/lib/site-env.ts';
import { appHost, appPaths, readSiteApp } from './src/lib/site-app.ts';
import { noJsScript } from './src/scripts/no-js.mjs';

const env = readSiteEnv(process.env.SITE_ENV ?? 'msp-prod');
const app = readSiteApp(process.env.SITE_APP ?? 'site');
// The commit the workflow builds, which the build marker version.txt carries.
const commit = buildCommit(process.env.SITE_COMMIT);
/**
 * The site's source folder follows the fullSite switch of src/data/options.ts:
 * src/, the full site, when it is on, and src/card/, the one-screen card, when
 * it is off. The two designs are two source folders, not one page that picks
 * one, because a build inlines the CSS of every module a page imports,
 * whether it renders it or not. The card also has its own public folder,
 * public-card/, which holds only its favicon; its pages serve the site's one
 * robots.txt (src/card/pages/robots.txt.ts).
 */
const paths = app === 'site' && !options.fullSite ? { ...appPaths(app), srcDir: './src/card', publicDir: './public-card' } : appPaths(app);
/**
 * @param {string} text
 * @returns {import('astro').CspHash}
 */
const sha256 = (text) => `sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}`;

export default defineConfig({
  site: `https://${appHost(env, app)}`,
  ...paths,
  build: { inlineStylesheets: 'always' },
  devToolbar: { enabled: false },
  integrations: [buildMarker(commit)],
  security: {
    csp: {
      directives: [
        "default-src 'self'",
        "base-uri 'none'",
        "object-src 'none'",
        "form-action 'none'",
        app === 'site' ? "connect-src 'none'" : `connect-src https://${env.apiDomain}`,
      ],
      scriptDirective: { resources: ["'self'"], hashes: [sha256(noJsScript)] },
      styleDirective: { resources: ["'self'"] },
    },
  },
});
