// @ts-check
import { createHash } from 'node:crypto';
import { defineConfig } from 'astro/config';
import { readSiteEnv } from './src/lib/site-env.ts';
import { appHost, appPaths, readSiteApp } from './src/lib/site-app.ts';
import { noJsScript } from './src/scripts/no-js.mjs';

const env = readSiteEnv(process.env.SITE_ENV ?? 'msp-prod');
const app = readSiteApp(process.env.SITE_APP ?? 'site');
/**
 * @param {string} text
 * @returns {import('astro').CspHash}
 */
const sha256 = (text) => `sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}`;

export default defineConfig({
  site: `https://${appHost(env, app)}`,
  ...appPaths(app),
  build: { inlineStylesheets: 'always' },
  devToolbar: { enabled: false },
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
