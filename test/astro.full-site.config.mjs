// @ts-check
import { defineConfig } from 'astro/config';
import base from '../astro.config.mjs';
import { appPaths } from '../src/lib/site-app.ts';

// The full site is the site's other design, so this is a build of the site:
// the shipped config gives it the site's folders and policy only for
// SITE_APP=site.
if ((process.env.SITE_APP ?? 'site') !== 'site') {
  throw new Error(`The full-site build is a build of the site, so SITE_APP must be site or unset, not ${process.env.SITE_APP}.`);
}

/**
 * The full site as the fullSite switch of src/data/options.ts builds it when
 * it is on: the shipped config with the site's own source folder, src/, and
 * public folder, public/, in place of the card's. astro.config.mjs is the only file that reads the
 * switch (test/single-source.test.ts checks that), so with the switch off
 * this build writes what the shipped config writes with it on. While the
 * switch is off, test/global-setup.ts builds it for the full site's tests,
 * and `pnpm build:preview` for the private preview and its browser tests;
 * the pipeline never ships it.
 */
export default defineConfig(/** @type {import('astro').AstroUserConfig} */ ({
  ...base,
  srcDir: appPaths('site').srcDir,
  publicDir: appPaths('site').publicDir,
}));
