// @ts-check
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'astro/config';
import base from './astro.full-site.config.mjs';

const options = fileURLToPath(new URL('../src/data/options.ts', import.meta.url));
const fixture = fileURLToPath(new URL('./fixtures/options.ts', import.meta.url));

// The switches are the site's, so this is a build of the site: the shipped
// config gives it the site's folders and policy only for SITE_APP=site.
if ((process.env.SITE_APP ?? 'site') !== 'site') {
  throw new Error(`The options build is a build of the site, so SITE_APP must be site or unset, not ${process.env.SITE_APP}.`);
}

/**
 * The full site with both of its switches on, for test/options.test.ts: the full-site config
 * (test/astro.full-site.config.mjs) with the fixture's switches. The shipped config is unchanged.
 * The object is typed as AstroUserConfig, so the spread of the shipped config type-checks under
 * defineConfig's locale inference.
 */
export default defineConfig(/** @type {import('astro').AstroUserConfig} */ ({
  ...base,
  vite: {
    ...base.vite,
    plugins: [
      {
        name: 'test-options',
        enforce: 'pre',
        async resolveId(source, importer, resolveOptions) {
          if (importer === fixture) return null;
          const resolved = await this.resolve(source, importer, { ...resolveOptions, skipSelf: true });
          return resolved?.id === options ? fixture : null;
        },
      },
    ],
  },
}));
