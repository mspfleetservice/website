import type { Business } from '../data/business';
import { card } from '../data/card';
import { timeWithSeconds } from './hours';

/**
 * The schema.org AutoRepair object the page prints as JSON-LD, following
 * Google's LocalBusiness structured data documentation
 * (https://developers.google.com/search/docs/appearance/structured-data/local-business):
 * the most specific LocalBusiness type, the required name and address, the
 * recommended url of the page, the telephone with its country code (E.164),
 * and the opening hours. The hours are one OpeningHoursSpecification that
 * lists the open days by schema.org's full day names
 * (https://schema.org/DayOfWeek), not short names, as the documentation's
 * standard hours example groups days with the same hours, with opens and
 * closes in hh:mm:ss format. Besides the url it carries only what the page
 * shows, and no geo or image.
 */
export function autoRepairJsonLd(business: Business, url: string): Record<string, unknown> {
  const { hours } = business;
  return {
    ...autoRepair(business, business.description, url),
    openingHoursSpecification: [
      {
        '@type': 'OpeningHoursSpecification',
        dayOfWeek: [...hours.days],
        opens: timeWithSeconds(hours.opens),
        closes: timeWithSeconds(hours.closes),
      },
    ],
  };
}

/**
 * The AutoRepair object of the one-screen card, which shows no hours and has
 * its own words: the name, the card's description (src/data/card.ts), the url,
 * the telephone, the email and the postal address, in that order.
 */
export function cardJsonLd(business: Business, url: string): Record<string, unknown> {
  return autoRepair(business, card.description, url);
}

/** The AutoRepair object up to its postal address, with the description given. */
function autoRepair(business: Business, description: string, url: string): Record<string, unknown> {
  const { address } = business;
  return {
    '@context': 'https://schema.org',
    '@type': 'AutoRepair',
    name: business.name,
    description,
    url,
    telephone: business.phone.e164,
    email: business.email,
    address: {
      '@type': 'PostalAddress',
      streetAddress: address.street,
      addressLocality: address.locality,
      addressRegion: address.region,
      postalCode: address.postalCode,
      addressCountry: address.country,
    },
  };
}

/**
 * The object as JSON for a script element. Every "<" is escaped as <,
 * so no value can close the script element early.
 */
export function jsonLdText(data: unknown): string {
  return JSON.stringify(data).replace(/</g, '\\u003c');
}
