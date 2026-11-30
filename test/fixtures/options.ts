/**
 * The switches as the options build sets them (test/astro.options.config.mjs
 * puts this file in place of src/data/options.ts): the full site, with every
 * switch on. Never shipped.
 */
export interface Options {
  readonly fullSite: boolean;
  readonly customerLogin: boolean;
}

export const options: Options = {
  fullSite: true,
  customerLogin: true,
};
