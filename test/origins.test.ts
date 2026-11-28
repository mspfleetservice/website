/**
 * src/lib/origins.ts: the four origins of each environment, the site's, the
 * customer app's, the admin app's and the API's, from its environment file
 * (section 9.1 of the portal specification).
 */
import { describe, expect, it } from 'vitest';
import { originsOf } from '../src/lib/origins';
import { SITE_ENV_NAMES, readSiteEnv, type SiteEnv } from '../src/lib/site-env';

describe('originsOf', () => {
  it('gives the msp-dev origins', () => {
    expect(originsOf(readSiteEnv('msp-dev'))).toEqual({
      siteOrigin: 'https://dev.mspfleetservice.com',
      portalOrigin: 'https://portal.dev.mspfleetservice.com',
      adminOrigin: 'https://admin.dev.mspfleetservice.com',
      apiOrigin: 'https://api.dev.mspfleetservice.com',
    });
  });

  it('gives the msp-prod origins', () => {
    expect(originsOf(readSiteEnv('msp-prod'))).toEqual({
      siteOrigin: 'https://mspfleetservice.com',
      portalOrigin: 'https://portal.mspfleetservice.com',
      adminOrigin: 'https://admin.mspfleetservice.com',
      apiOrigin: 'https://api.mspfleetservice.com',
    });
  });

  it("writes each origin from its own host of the environment, and from nothing else", () => {
    for (const name of SITE_ENV_NAMES) {
      const env = readSiteEnv(name);
      expect(originsOf(env)).toEqual({
        siteOrigin: `https://${env.siteDomain}`,
        portalOrigin: `https://${env.portalDomain}`,
        adminOrigin: `https://${env.adminDomain}`,
        apiOrigin: `https://${env.apiDomain}`,
      });
    }
    const invented = { siteDomain: 'site.test', portalDomain: 'receipts.test', adminDomain: 'office.test', apiDomain: 'data.test' } as SiteEnv;
    expect(originsOf(invented)).toEqual({
      siteOrigin: 'https://site.test',
      portalOrigin: 'https://receipts.test',
      adminOrigin: 'https://office.test',
      apiOrigin: 'https://data.test',
    });
  });

  it('gives four different origins in each environment, none of them the other environment\'s', () => {
    const [dev, prod] = SITE_ENV_NAMES.map((name) => Object.values(originsOf(readSiteEnv(name))));
    for (const origins of [dev!, prod!]) expect(new Set(origins).size).toBe(4);
    expect(dev!.filter((origin) => prod!.includes(origin))).toEqual([]);
  });
});
