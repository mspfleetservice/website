// @ts-check
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'astro/config';
import base from '../astro.config.mjs';

const options = fileURLToPath(new URL('../src/data/options.ts', import.meta.url));
const fixture = fileURLToPath(new URL('./fixtures/options.ts', import.meta.url));

/**
 * The site with both switches on, for test/options.test.ts. The shipped config is unchanged. The
 * object is typed as AstroUserConfig, so the spread of the shipped config type-checks under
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
