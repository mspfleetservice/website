/**
 * Every business fact the site shows or links to. The pages, their metadata,
 * the links and the structured data all read from here, and
 * test/single-source.test.ts fails if another file under src/ or public/
 * spells out one of the facts it lists.
 */
import { listText } from '../lib/text.ts';

/** The days of the week as schema.org names them (https://schema.org/DayOfWeek), Monday first. */
export const week = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;
export type DayOfWeek = (typeof week)[number];

const address = {
  street: '7837 12th Ave S',
  locality: 'Bloomington',
  region: 'MN',
  regionName: 'Minnesota',
  postalCode: '55425',
  country: 'US',
} as const;

/** The vehicle classes, in the owner's order. The id names the line drawing in VehicleDrawing.astro. */
const vehicles = [
  { id: 'limousine', name: 'Limousines' },
  { id: 'shuttle-van', name: 'Shuttle vans' },
  { id: 'delivery-vehicle', name: 'Light-duty delivery vehicles' },
] as const;

/** The specialty in the owner's words: the classes as one phrase. */
const specialty = listText(vehicles.map(({ name }) => name.toLowerCase()));

/**
 * Where the shop works. The dash is an en dash (U+2013), and Saint and Paul
 * are joined by a no-break space (U+00A0), so the place name never breaks.
 */
const area = 'Minneapolis–Saint Paul area';

/**
 * The makes, in the owner's order. The id is a lowercase slug of the name: it
 * names the logo file, src/assets/makes/{id}.svg, and the CSS class
 * .make-{id}. The name is the logo's alternative text.
 */
const makes = [
  { id: 'ford', name: 'Ford' },
  { id: 'chevrolet', name: 'Chevrolet' },
  { id: 'cadillac', name: 'Cadillac' },
  { id: 'mercedes-benz', name: 'Mercedes-Benz' },
  { id: 'dodge', name: 'Dodge' },
  { id: 'ram', name: 'Ram' },
  { id: 'gmc', name: 'GMC' },
  { id: 'volvo', name: 'Volvo' },
] as const;

/** The three services the owner gave, each with its one line. The icon names the drawing in ServiceIcon.astro. */
const services = [
  { name: 'Maintenance', line: 'Regular upkeep for the vehicles in your fleet.', icon: 'drop' },
  { name: 'Repairs', line: 'Fixing what is worn or broken.', icon: 'wrench' },
  { name: 'Diagnostics', line: 'Finding the cause when something is wrong.', icon: 'gauge' },
] as const;

/** How a job goes, in order, from the owner's process facts only. */
const steps = [
  'We send you an estimate by phone, text or email.',
  'You approve the estimate.',
  'We do the work.',
  'We send the invoice digitally.',
] as const;

const hours = {
  /** The days the shop is open, in week order: the whole week. */
  days: week,
  /** HH:MM on the 24-hour clock. */
  opens: '06:00',
  closes: '21:00',
  afterHours: 'After-hours drop-off is available.',
} as const satisfies {
  days: readonly DayOfWeek[];
  opens: string;
  closes: string;
  afterHours: string;
};

const name = 'MSP Fleet Service';

export const business = {
  /** The name the page shows. */
  name,
  /** The name registered in Minnesota. The pages do not show it. */
  legalName: 'MSP Fleet Service LLC',
  /** The opening headline, and the topic of the page title. */
  headline: 'Fleet maintenance and repair',
  /** One sentence for the footer, the meta description and the structured data. */
  description: `Maintenance and repair for ${specialty} in the ${area}.`,
  /** The opening's lede. */
  lede: `For ${specialty} in the ${area}, from our shop in ${address.locality}.`,
  specialty,
  area,
  vehicles,
  makes,
  services,
  steps,
  hours,
  phone: {
    /** E.164, used in the tel: link and the structured data. */
    e164: '+16513840011',
    /** The form the page shows. */
    display: '(651) 384-0011',
  },
  email: 'service@mspfleetservice.com',
  address,
  /** The owner's notice in the footer, for the make names and logos. */
  trademarkNotice: `Manufacturer names and logos are trademarks of their owners. ${name} is an independent repair shop and is not affiliated with these manufacturers.`,
} as const;

export type Business = typeof business;
export type VehicleId = (typeof vehicles)[number]['id'];
export type MakeId = (typeof makes)[number]['id'];
export type ServiceIcon = (typeof services)[number]['icon'];
