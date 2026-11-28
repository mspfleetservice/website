/**
 * src/lib/origins.ts: the site's origin and the API's, from the site option
 * alone, for both environments.
 */
import { describe, expect, it } from 'vitest';
import { originsOf } from '../src/lib/origins';
import { SITE_ENV_NAMES, readSiteEnv } from '../src/lib/site-env';

describe('originsOf', () => {
  it('gives the msp-dev origins', () => {
    expect(originsOf('https://dev.mspfleetservice.com')).toEqual({
      siteOrigin: 'https://dev.mspfleetservice.com',
      apiOrigin: 'https://api.dev.mspfleetservice.com',
    });
  });

  it('gives the msp-prod origins', () => {
    expect(originsOf('https://mspfleetservice.com')).toEqual({
      siteOrigin: 'https://mspfleetservice.com',
      apiOrigin: 'https://api.mspfleetservice.com',
    });
  });

  it('takes a URL, as Astro.site is, and ignores its path, query and fragment', () => {
    expect(originsOf(new URL('https://shop.example/portal/?error=file#main'))).toEqual({
      siteOrigin: 'https://shop.example',
      apiOrigin: 'https://api.shop.example',
    });
  });

  it('keeps a port: the API origin is "https://api." and the site\'s host, port included', () => {
    expect(originsOf('https://shop.example:8443')).toEqual({
      siteOrigin: 'https://shop.example:8443',
      apiOrigin: 'https://api.shop.example:8443',
    });
  });

  it("names each environment's API domain from its site domain", () => {
    for (const name of SITE_ENV_NAMES) {
      const env = readSiteEnv(name);
      expect(originsOf(`https://${env.siteDomain}`)).toEqual({ siteOrigin: `https://${env.siteDomain}`, apiOrigin: `https://${env.apiDomain}` });
    }
  });

  it('fails when the site option is not set', () => {
    expect(() => originsOf(undefined)).toThrow('Set site in astro.config.mjs: the origins come from it.');
  });

  it('fails for a site that is not a URL', () => {
    expect(() => originsOf('shop.example')).toThrow(TypeError);
  });
});
