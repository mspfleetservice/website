import { describe, expect, it } from 'vitest';
import { business } from '../src/data/business';
import { card } from '../src/data/card';
import { autoRepairJsonLd, cardJsonLd, jsonLdText } from '../src/lib/structuredData';

describe('autoRepairJsonLd', () => {
  const url = 'https://example.com/';
  const data = autoRepairJsonLd(business, url);

  it('describes an AutoRepair business with its name and postal address', () => {
    expect(data).toMatchObject({
      '@context': 'https://schema.org',
      '@type': 'AutoRepair',
      name: 'MSP Fleet Service',
      address: {
        '@type': 'PostalAddress',
        streetAddress: '7837 12th Ave S',
        addressLocality: 'Bloomington',
        addressRegion: 'MN',
        postalCode: '55425',
        addressCountry: 'US',
      },
    });
  });

  it('gives the telephone in E.164 form and the email', () => {
    expect(data['telephone']).toBe('+16513840011');
    expect(data['email']).toBe('service@mspfleetservice.com');
  });

  it('carries the url it is given', () => {
    expect(data['url']).toBe(url);
  });

  it('carries exactly what the page shows, and its url', () => {
    expect(Object.keys(data)).toEqual([
      '@context',
      '@type',
      'name',
      'description',
      'url',
      'telephone',
      'email',
      'address',
      'openingHoursSpecification',
    ]);
    // Saint and Paul are joined by a no-break space.
    expect(data['description']).toBe(
      'Maintenance and repair for limousines, shuttle vans and light-duty delivery vehicles in the Minneapolis–Saint Paul area.',
    );
  });

  it('carries the opening hours as one specification of the open days, in hh:mm:ss', () => {
    expect(data['openingHoursSpecification']).toEqual([
      {
        '@type': 'OpeningHoursSpecification',
        dayOfWeek: [...business.hours.days],
        opens: '06:00:00',
        closes: '21:00:00',
      },
    ]);
    const [specification] = data['openingHoursSpecification'] as { dayOfWeek: string[] }[];
    expect(specification!.dayOfWeek).toEqual(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']);
  });

  it('carries no geo, image, legal name or other additions', () => {
    for (const key of ['geo', 'image', 'logo', 'legalName', 'sameAs', 'areaServed', 'priceRange']) {
      expect(data).not.toHaveProperty(key);
    }
  });
});

describe("cardJsonLd, for the card, which shows no hours and has its own words", () => {
  const url = 'https://example.com/';
  const data = cardJsonLd(business, url);

  it("is autoRepairJsonLd with the card's description and without the opening hours, in the same order", () => {
    const { openingHoursSpecification, ...rest } = autoRepairJsonLd(business, url);
    expect(openingHoursSpecification).toBeDefined();
    expect(data).toEqual({ ...rest, description: card.description });
    expect(Object.keys(data)).toEqual(['@context', '@type', 'name', 'description', 'url', 'telephone', 'email', 'address']);
  });

  it("carries the card's description, never the full site's", () => {
    expect(data['description']).toBe('Repair for shuttle vans and other vehicles.');
    expect(JSON.stringify(data)).not.toContain(business.description);
    expect(JSON.stringify(data)).not.toContain(business.specialty);
    expect(JSON.stringify(autoRepairJsonLd(business, url))).not.toContain(card.serves);
  });

  it('carries the url it is given and nothing about hours', () => {
    expect(data['url']).toBe(url);
    expect(JSON.stringify(data)).not.toMatch(/opening|hours|dayOfWeek|opens|closes/i);
  });
});

describe('jsonLdText', () => {
  it('escapes every less-than sign', () => {
    const text = jsonLdText({ name: '</script><script>alert(1)</script>' });
    expect(text).not.toContain('<');
    expect(JSON.parse(text)).toEqual({ name: '</script><script>alert(1)</script>' });
  });
});
