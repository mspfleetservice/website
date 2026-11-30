// @ts-check
import { defineConfig } from 'astro/config';
import base from '../astro.config.mjs';

// The card is the site's other design, so this is a build of the site: the
// shipped config gives it the site's folders and policy only for
// SITE_APP=site.
if ((process.env.SITE_APP ?? 'site') !== 'site') {
  throw new Error(`The card build is a build of the site, so SITE_APP must be site or unset, not ${process.env.SITE_APP}.`);
}

/**
 * The card as the fullSite switch of src/data/options.ts builds it when it is
 * off: the shipped config with the card's source folder, src/card/, and its
 * public folder, public-card/.
 * test/global-setup.ts builds it only while the switch is on, so that the
 * card's tests still have its pages; while the switch is off the shipped
 * build is the card, and they read that.
 */
export default defineConfig(/** @type {import('astro').AstroUserConfig} */ ({
  ...base,
  srcDir: './src/card',
  publicDir: './public-card',
}));
