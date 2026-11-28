// @ts-check
import { createHash } from 'node:crypto';
import { defineConfig } from 'astro/config';
import { readSiteEnv } from './src/lib/site-env.ts';
import { noJsScript } from './src/scripts/no-js.mjs';

const env = readSiteEnv(process.env.SITE_ENV ?? 'msp-prod');
/**
 * @param {string} text
 * @returns {import('astro').CspHash}
 */
const sha256 = (text) => `sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}`;

export default defineConfig({
  site: `https://${env.siteDomain}`,
  build: { inlineStylesheets: 'always' },
  devToolbar: { enabled: false },
  security: {
    csp: {
      directives: [
        "default-src 'self'",
        "base-uri 'self'",
        "object-src 'none'",
        "form-action 'none'",
        `connect-src https://${env.apiDomain}`,
      ],
      scriptDirective: { resources: ["'self'"], hashes: [sha256(noJsScript)] },
      styleDirective: { resources: ["'self'"] },
    },
  },
});
