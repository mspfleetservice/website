/**
 * The site's two origins, from the site option alone: the site's own origin
 * and the API's, which is the site's host name with "api." in front
 * (section 1.5 of the portal specification: {ApiDomain} is "api." followed
 * by {SiteDomain}). Astro sets Astro.site and import.meta.env.SITE to the
 * site option (https://docs.astro.build/en/reference/configuration-reference/#site),
 * so the private pages write the API origin from it and no script writes a
 * host name itself.
 */

export interface Origins {
  /** The site's origin, such as "https://shop.example". */
  readonly siteOrigin: string;
  /** The API's origin, such as "https://api.shop.example". */
  readonly apiOrigin: string;
}

/** The origins of the site at site, a URL such as Astro.site. Throws when the site option is not set. */
export function originsOf(site: string | URL | undefined): Origins {
  if (site === undefined) throw new Error('Set site in astro.config.mjs: the origins come from it.');
  const url = new URL(site);
  return { siteOrigin: url.origin, apiOrigin: `https://api.${url.host}` };
}
