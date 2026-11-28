/**
 * The four origins of an environment: the marketing site's, the customer
 * app's, the admin app's and the API's, each "https://" and the host the
 * environment file names (section 1.5 of the portal specification). The
 * pages write them from here, so no script writes a host name itself. It runs
 * under plain Node too, so it holds only erasable TypeScript and writes every
 * import with its extension.
 */
import type { SiteEnv } from './site-env.ts';

export interface Origins {
  /** The marketing site's origin, "https://" and siteDomain. */
  readonly siteOrigin: string;
  /** The customer app's origin, "https://" and portalDomain. */
  readonly portalOrigin: string;
  /** The admin app's origin, "https://" and adminDomain. */
  readonly adminOrigin: string;
  /** The API's origin, "https://" and apiDomain. */
  readonly apiOrigin: string;
}

/** The origins of the environment env. */
export function originsOf(env: SiteEnv): Origins {
  return {
    siteOrigin: `https://${env.siteDomain}`,
    portalOrigin: `https://${env.portalDomain}`,
    adminOrigin: `https://${env.adminDomain}`,
    apiOrigin: `https://${env.apiDomain}`,
  };
}
