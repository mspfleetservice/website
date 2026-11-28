/**
 * src/data/business.ts: the sentences it builds from its own facts. The facts
 * themselves, and that no other file restates them, are checked in
 * test/single-source.test.ts.
 */
import { describe, expect, it } from 'vitest';
import { business, week } from '../src/data/business';
import { listText } from '../src/lib/text';

describe('business', () => {
  it('names the week Monday first, as schema.org names the days', () => {
    expect(week).toEqual(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']);
  });

  it('writes the specialty as the vehicle classes in lower case, as one list', () => {
    expect(business.specialty).toBe(listText(business.vehicles.map(({ name }) => name.toLowerCase())));
  });

  it('builds the description and the lede from the specialty, the area and the city', () => {
    expect(business.description).toBe(`Maintenance and repair for ${business.specialty} in the ${business.area}.`);
    expect(business.lede).toBe(`For ${business.specialty} in the ${business.area}, from our shop in ${business.address.locality}.`);
  });

  it('joins Saint and Paul with a no-break space and the place names with an en dash', () => {
    expect(business.area).toBe('Minneapolis\u2013Saint\u00a0Paul area');
  });

  it('names the shop in the trademark notice', () => {
    expect(business.trademarkNotice).toContain(` ${business.name} is an independent repair shop `);
  });

  it('writes the phone number in both forms', () => {
    const digits = business.phone.display.replace(/\D/g, '');
    expect(business.phone.e164).toBe(`+1${digits}`);
  });
});
