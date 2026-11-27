import { describe, expect, it } from 'vitest';
import { business } from '../src/data/business';
import { autoRepairJsonLd, jsonLdText } from '../src/lib/structuredData';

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
    expect(Object.keys(data)).toEqual(['@context', '@type', 'name', 'description', 'url', 'telephone', 'email', 'address']);
    expect(data['description']).toBe('Repair for shuttle vans and other vehicles.');
  });

  it('carries no opening hours (AC4)', () => {
    expect(data).not.toHaveProperty('openingHoursSpecification');
    expect(data).not.toHaveProperty('openingHours');
    expect(JSON.stringify(data)).not.toMatch(/opening|hours|dayOfWeek|opens|closes/i);
  });

  it('carries no geo, image or legal name', () => {
    for (const key of ['geo', 'image', 'logo', 'legalName', 'sameAs']) {
      expect(data).not.toHaveProperty(key);
    }
  });
});

describe('jsonLdText', () => {
  it('escapes every less-than sign', () => {
    const text = jsonLdText({ name: '</script><script>alert(1)</script>' });
    expect(text).not.toContain('<');
    expect(JSON.parse(text)).toEqual({ name: '</script><script>alert(1)</script>' });
  });
});
