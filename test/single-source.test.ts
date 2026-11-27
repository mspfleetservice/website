/**
 * Every business fact lives in src/data/business.ts. No other file under
 * src/ or public/ may spell out the phone number, the email or the street,
 * and no file there says anything about opening hours. The site's address is
 * written in astro.config.mjs only; under src/ and public/ the domain name
 * appears only inside the email address.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { business } from '../src/data/business';

const root = fileURLToPath(new URL('..', import.meta.url));
const source = 'src/data/business.ts';

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

const literals: [string, RegExp][] = [
  ['phone digits', /651\D{0,2}384\D?0011/],
  ['email', /service@mspfleetservice/i],
  ['street', /7837|12th\s+Ave/i],
];

const everyFile = [...files(join(root, 'src')), ...files(join(root, 'public'))].map((path) => relative(root, path));

describe('single source (AC2)', () => {
  const checked = everyFile.filter((path) => path !== source);

  it('checks the other files', () => {
    expect(checked.length).toBeGreaterThan(0);
  });

  for (const [fact, pattern] of literals) {
    it(`keeps the ${fact} in ${source} only`, () => {
      const offenders = checked.filter((path) => pattern.test(readFileSync(join(root, path), 'utf8')));
      expect(offenders).toEqual([]);
      expect(readFileSync(join(root, source), 'utf8')).toMatch(pattern);
    });
  }

  it('holds the five items the page shows, and the legal name it does not', () => {
    expect(Object.keys(business)).toEqual(['name', 'legalName', 'serves', 'description', 'phone', 'email', 'address']);
    expect(Object.keys(business.address)).toEqual(['street', 'locality', 'region', 'regionName', 'postalCode', 'country']);
  });
});

describe('the domain', () => {
  // The email address is at the same domain, so a domain that follows "@" is
  // the email, which the rule above keeps in the data file. Any other use is
  // the site's address, which only astro.config.mjs may write.
  const domain = /(?<!@)mspfleetservices?\.com/i;

  it('is written in astro.config.mjs', () => {
    expect(readFileSync(join(root, 'astro.config.mjs'), 'utf8')).toMatch(/site: 'https:\/\/mspfleetservice\.com'/);
  });

  it('appears in no file under src/ or public/, except inside the email address', () => {
    const offenders = everyFile.filter((path) => domain.test(readFileSync(join(root, path), 'utf8')));
    expect(offenders).toEqual([]);
  });
});

describe('no opening hours in the source (AC4)', () => {
  const hoursWording = /\bhours?\b|opening|open now|\b24\s*\/\s*7\b|\b24 hours\b|\b7 days\b|day and night|clock|time ?zone|DateTimeFormat|sizer/i;

  it('leaves no file under src/ or public/ that speaks of hours, a clock or the time', () => {
    const offenders = everyFile.filter((path) => hoursWording.test(readFileSync(join(root, path), 'utf8')));
    expect(offenders).toEqual([]);
  });

  it('has no clock module or clock script', () => {
    expect(everyFile.filter((path) => /clock/i.test(path))).toEqual([]);
  });
});
