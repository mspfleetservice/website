/**
 * Every business fact the site shows or links to. The page, its metadata,
 * the links and the structured data all read from here; no other file under
 * src/ or public/ spells out the phone number, the email or the street.
 */

const address = {
  street: '7837 12th Ave S',
  locality: 'Bloomington',
  region: 'MN',
  regionName: 'Minnesota',
  postalCode: '55425',
  country: 'US',
} as const;

/** What the business repairs, as the description and the metadata say it. */
const serves = 'shuttle vans and other vehicles';

export const business = {
  /** The name the page shows. */
  name: 'MSP Fleet Service',
  /** The name registered in Minnesota. The page does not show it. */
  legalName: 'MSP Fleet Service LLC',
  serves,
  description: `Repair for ${serves}.`,
  phone: {
    /** E.164, used in the tel: link and the structured data. */
    e164: '+16513840011',
    /** The form the page shows. */
    display: '(651) 384-0011',
  },
  email: 'service@mspfleetservice.com',
  address,
} as const;

export type Business = typeof business;
