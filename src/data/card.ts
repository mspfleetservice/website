/**
 * The words of the one-screen card, the site's design while the fullSite
 * switch of src/data/options.ts is off: what it said before the full site.
 * They are kept apart from the full site's wording in src/data/business.ts,
 * and from that object: the customer and admin apps' script carries the whole
 * business object, so the card's words stay out of it. The card shows these
 * and never the full site's description, specialty or other wording, and the
 * full site never shows these. The card's facts, the name, the phone, the
 * email and the address, are business's.
 */

/** What the shop repairs, in the card's own words. */
const serves = 'shuttle vans and other vehicles';

export const card = {
  /** What the shop repairs, in the card's meta description. */
  serves,
  /** The line under the name, and the description of the card's structured data. */
  description: `Repair for ${serves}.`,
} as const;
