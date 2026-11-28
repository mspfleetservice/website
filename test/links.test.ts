import { describe, expect, it } from 'vitest';
import { business } from '../src/data/business';
import { addressText } from '../src/lib/address';
import { directionsHref, mailtoHref, portalHref, sitePathHref, telHref } from '../src/lib/links';
import { originsOf } from '../src/lib/origins';
import { SITE_ENV_NAMES, readSiteEnv, type SiteEnv } from '../src/lib/site-env';

describe('telHref', () => {
  it('writes the business phone as a global tel: URI (RFC 3966, E.164)', () => {
    expect(telHref(business.phone.e164)).toBe('tel:+16513840011');
  });

  it('refuses a number that is not E.164', () => {
    expect(() => telHref('(651) 384-0011')).toThrow();
    expect(() => telHref('6513840011')).toThrow();
    expect(() => telHref('+0123')).toThrow();
  });
});

describe('mailtoHref', () => {
  it('writes the business email as a mailto: URI (RFC 6068)', () => {
    expect(mailtoHref(business.email)).toBe('mailto:service@mspfleetservice.com');
  });

  it('percent-encodes characters an addr-spec may not carry unencoded', () => {
    expect(mailtoHref('a%b@example.com')).toBe('mailto:a%25b@example.com');
    expect(mailtoHref('a&b=c@example.com')).toBe('mailto:a%26b%3Dc@example.com');
    expect(mailtoHref('a?b#c@example.com')).toBe('mailto:a%3Fb%23c@example.com');
  });

  it('refuses something that is not an address', () => {
    expect(() => mailtoHref('mspfleetservice')).toThrow();
    expect(() => mailtoHref('a b@example.com')).toThrow();
  });
});

describe('directionsHref', () => {
  it('links to Google Maps directions to the address, URL-encoded', () => {
    expect(directionsHref(addressText(business.address))).toBe(
      'https://www.google.com/maps/dir/?api=1&destination=7837+12th+Ave+S%2C+Bloomington%2C+MN+55425',
    );
  });

  it('carries the destination intact', () => {
    const url = new URL(directionsHref(addressText(business.address)));
    expect(url.origin).toBe('https://www.google.com');
    expect(url.pathname).toBe('/maps/dir/');
    expect(url.searchParams.get('api')).toBe('1');
    expect(url.searchParams.get('destination')).toBe('7837 12th Ave S, Bloomington, MN 55425');
  });
});

describe('address', () => {
  it('writes the address on one line', () => {
    expect(addressText(business.address)).toBe('7837 12th Ave S, Bloomington, MN 55425');
  });
});

describe('sitePathHref', () => {
  it('accepts a path on this site', () => {
    expect(sitePathHref('/portal/')).toBe('/portal/');
    expect(sitePathHref('/')).toBe('/');
  });

  it('refuses a relative path, another host and white space', () => {
    for (const path of ['portal', '//example.com', 'https://example.com/portal/', '/por tal']) {
      expect(() => sitePathHref(path), path).toThrow(`Not a site path: ${path}`);
    }
  });
});

describe('portalHref', () => {
  it("leads to the customer app's home in each environment (section 6.9)", () => {
    expect(portalHref(readSiteEnv('msp-dev'))).toBe('https://portal.dev.mspfleetservice.com/');
    expect(portalHref(readSiteEnv('msp-prod'))).toBe('https://portal.mspfleetservice.com/');
  });

  it("is the portal origin and one slash, from the environment's portal domain alone", () => {
    for (const name of SITE_ENV_NAMES) {
      const env = readSiteEnv(name);
      expect(portalHref(env)).toBe(`${originsOf(env).portalOrigin}/`);
    }
    const invented = { siteDomain: 'site.test', portalDomain: 'receipts.test', adminDomain: 'office.test', apiDomain: 'data.test' } as SiteEnv;
    expect(portalHref(invented)).toBe('https://receipts.test/');
  });
});
