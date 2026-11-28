/**
 * The three contact links, the site link and the customer app's link. Each
 * contact link does its job in one tap: the phone number calls, the address
 * opens directions, the email opens a message. The site link leads to a page
 * of this site; the customer app's link leads to its own host.
 */
import { originsOf } from './origins.ts';
import type { SiteEnv } from './site-env.ts';

/** E.164: a plus sign, then up to 15 digits with no leading zero. */
const E164 = /^\+[1-9]\d{1,14}$/;

/**
 * A tel: URI for a global number (RFC 3966, section 5.1.4): "tel:" and the
 * E.164 number with no visual separators.
 */
export function telHref(e164: string): string {
  if (!E164.test(e164)) {
    throw new Error(`Not an E.164 phone number: ${e164}`);
  }
  return `tel:${e164}`;
}

/**
 * Characters an address keeps unencoded in a mailto: URI (RFC 6068,
 * section 2): unreserved characters and the some-delims, less ";" which an
 * addr-spec must encode and "," which separates addresses. Every other
 * character is percent-encoded as UTF-8.
 */
const MAILTO_SAFE = /[A-Za-z0-9\-._~!$'()*+:@]/;

/** A mailto: URI for one address (RFC 6068), for example "mailto:name@example.com". */
export function mailtoHref(address: string): string {
  if (!/^[^@\s]+@[^@\s]+$/.test(address)) {
    throw new Error(`Not an email address: ${address}`);
  }
  const encoded = Array.from(address, (character) =>
    MAILTO_SAFE.test(character) ? character : encodeURIComponent(character),
  ).join('');
  return `mailto:${encoded}`;
}

/**
 * A Google Maps directions link to the destination, in the Maps URLs format
 * (https://developers.google.com/maps/documentation/urls/get-started):
 * api=1 is required, and the destination is URL-encoded, a space as "+" and
 * a comma as "%2C". The visitor's own location is the starting point.
 */
export function directionsHref(destination: string): string {
  const query = new URLSearchParams({ api: '1', destination });
  return `https://www.google.com/maps/dir/?${query.toString()}`;
}

/** A path on this site: one leading slash, not two, and no white space. */
const SITE_PATH = /^\/(?!\/)\S*$/;

/**
 * A link to a page on this site, such as "/portal/". A full URL, a
 * protocol-relative "//host" or a relative path is refused, so a configured
 * link can only lead to a page of the same site.
 */
export function sitePathHref(path: string): string {
  if (!SITE_PATH.test(path)) {
    throw new Error(`Not a site path: ${path}`);
  }
  return path;
}

/**
 * The customer app's home in env, https://{PortalDomain}/ (section 6.9 of the
 * portal specification): the site's "Customer login" link. It is on another
 * host than the site, so it is not a site path.
 */
export function portalHref(env: SiteEnv): string {
  return `${originsOf(env).portalOrigin}/`;
}
