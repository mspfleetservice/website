/**
 * Every business fact lives in src/data/business.ts, and the words for the
 * open days live in src/lib/hours.ts. No other file under src/ or public/
 * may spell them out. A make's name is written only in the data file; its id,
 * a lowercase slug, names the logo file and the CSS class. The shop's domain
 * is written only in the two environment files, infra/env/msp-dev.json and
 * infra/env/msp-prod.json; in the site, the API and the templates it appears
 * only after an "@", in an email address. public/ and src/assets/ hold only
 * the files the site ships. In this build the customer login is on and the
 * two photos are off. The card's own words live in src/data/card.ts, which
 * only the card and its structured data read, and the card reads none of the
 * full site's wording; test/page.test.ts checks the same in the builds.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { business } from '../src/data/business';
import { card } from '../src/data/card';
import { options } from '../src/data/options';

const root = fileURLToPath(new URL('..', import.meta.url));
const data = 'src/data/business.ts';
const cardData = 'src/data/card.ts';
const hoursLib = 'src/lib/hours.ts';

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

/** The files under a folder of the repository, as relative paths; none when the folder is not there yet. */
const filesIn = (dir: string): string[] => (existsSync(join(root, dir)) ? files(join(root, dir)).map((path) => relative(root, path)) : []);

const openingTimes = /\b0?6:00\b|\b21:00\b|\b9:00\b|\b[69]\s?(AM|PM)\b/i;
const dayNames = /\b(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b/i;
const afterHours = /after[- ]hours|drop-?off/i;
const daysInWords = /seven days|\bdaily\b|every day|any day|7 days|a week\b/i;

/**
 * The make names as the page shows them. Case-sensitive, so an id (a
 * lowercase slug such as "mercedes-benz") is never a name: the logo file
 * names, the glob path and the CSS classes may carry the ids.
 */
const makeNames = /\b(Ford|Chevrolet|Chevy|Cadillac|Mercedes|Benz|Dodge|Ram|GMC|Volvo)\b/;

/**
 * Each fact, the pattern that finds it, the one file that may hold it, and
 * the card's own words when they name it too: they say "shuttle vans" as the
 * card did before the full site.
 */
const facts: [string, RegExp, string, string?][] = [
  ['name and legal name', /MSP Fleet Service|\bLLC\b/, data],
  ['phone digits', /651\D{0,2}384\D?0011/, data],
  ['email', /service@mspfleetservice/i, data],
  ['street', /7837|12th\s+Ave/i, data],
  ['city, ZIP code and state name', /Bloomington|55425|Minnesota/, data],
  ['specialty', /limousines|shuttle vans|light-duty/i, data, cardData],
  ['area', /Minneapolis|Saint[\s ]Paul|St\.?\s?Paul|Twin Cities/i, data],
  ['make names', makeNames, data],
  ['service names and the headline', /\bmaintenance\b|\bdiagnostics?\b/i, data],
  // Case-sensitive: the general words "repair" and "repairs" in comments are allowed.
  ['service name Repairs', /\bRepairs\b/, data],
  ['service lines', /upkeep|worn or broken|the cause/i, data],
  ['steps', /estimate|invoice|digitally|do the work/i, data],
  ['lede', /from our shop/i, data],
  ['trademark notice', /trademarks of their owners|not affiliated/i, data],
  ["the card's words", /other vehicles/i, cardData],
  ['opening times', openingTimes, data],
  ['day names', dayNames, data],
  ['after-hours drop-off', afterHours, data],
  ['open days in words', daysInWords, hoursLib],
];

const everyFile = [...files(join(root, 'src')), ...files(join(root, 'public')), ...files(join(root, 'public-card'))].map((path) => relative(root, path));
const read = (path: string): string => readFileSync(join(root, path), 'utf8');

describe('single source (AC3)', () => {
  it('checks the other files', () => {
    expect(everyFile.filter((path) => path !== data && path !== hoursLib).length).toBeGreaterThan(0);
  });

  for (const [fact, pattern, home, cardHome] of facts) {
    it(`keeps the ${fact} in ${[home, cardHome].filter(Boolean).join(' and ')} only`, () => {
      const offenders = everyFile.filter((path) => path !== home && path !== cardHome && pattern.test(read(path)));
      expect(offenders).toEqual([]);
      expect(read(home)).toMatch(pattern);
    });
  }

  it('holds the facts in a fixed order, and the address and hours in theirs', () => {
    expect(Object.keys(business)).toEqual([
      'name',
      'legalName',
      'headline',
      'description',
      'lede',
      'specialty',
      'area',
      'vehicles',
      'makes',
      'services',
      'steps',
      'hours',
      'phone',
      'email',
      'address',
      'trademarkNotice',
    ]);
    expect(Object.keys(business.address)).toEqual(['street', 'locality', 'region', 'regionName', 'postalCode', 'country']);
    expect(Object.keys(business.hours)).toEqual(['days', 'opens', 'closes', 'afterHours']);
  });

  it('holds the specialty and the vehicle classes the owner gave', () => {
    expect(business.specialty).toBe('limousines, shuttle vans and light-duty delivery vehicles');
    expect(business.vehicles).toEqual([
      { id: 'limousine', name: 'Limousines' },
      { id: 'shuttle-van', name: 'Shuttle vans' },
      { id: 'delivery-vehicle', name: 'Light-duty delivery vehicles' },
    ]);
  });

  it('holds the eight makes in order, each id the name in lowercase with spaces as hyphens', () => {
    expect(business.makes.map(({ id }) => id)).toEqual(['ford', 'chevrolet', 'cadillac', 'mercedes-benz', 'dodge', 'ram', 'gmc', 'volvo']);
    expect(business.makes.map(({ name }) => name)).toEqual(['Ford', 'Chevrolet', 'Cadillac', 'Mercedes-Benz', 'Dodge', 'Ram', 'GMC', 'Volvo']);
    for (const { id, name } of business.makes) expect(id, name).toBe(name.toLowerCase().replace(/\s+/g, '-'));
  });

  it('holds the three services with their lines and icons, and the four steps', () => {
    expect(business.services).toEqual([
      { name: 'Maintenance', line: 'Regular upkeep for the vehicles in your fleet.', icon: 'drop' },
      { name: 'Repairs', line: 'Fixing what is worn or broken.', icon: 'wrench' },
      { name: 'Diagnostics', line: 'Finding the cause when something is wrong.', icon: 'gauge' },
    ]);
    expect(business.steps).toEqual([
      'We send you an estimate by phone, text or email.',
      'You approve the estimate.',
      'We do the work.',
      'We send the invoice digitally.',
    ]);
  });

  it('never restates the hours outside business.hours', () => {
    const strings = (value: unknown): string[] => {
      if (typeof value === 'string') return [value];
      if (value && typeof value === 'object') return Object.values(value).flatMap(strings);
      return [];
    };
    const { hours, ...rest } = business;
    expect(hours.days.length).toBeGreaterThan(0);
    const texts = strings(rest);
    expect(texts.length).toBeGreaterThan(0);
    for (const pattern of [openingTimes, dayNames, daysInWords, afterHours]) {
      expect(texts.filter((text) => pattern.test(text)), String(pattern)).toEqual([]);
    }
  });
});

describe('make names and logo files (AC3, AC40)', () => {
  const makesDir = 'src/assets/makes';
  const logo = (id: string): string => join(makesDir, `${id}.svg`);
  const size = (path: string): number => statSync(join(root, path)).size;

  it('holds exactly one logo file per make, named by its id', () => {
    expect(readdirSync(join(root, makesDir)).sort()).toEqual(business.makes.map(({ id }) => `${id}.svg`).sort());
  });

  it('carries no make name in any letter case inside a logo file', () => {
    const anyCase = new RegExp(makeNames.source, 'i');
    for (const { id } of business.makes) expect(read(logo(id)), id).not.toMatch(anyCase);
  });

  it('carries no script, style, foreign object, embedded image or outside reference in a logo file', () => {
    for (const { id } of business.makes) {
      const svg = read(logo(id));
      expect(svg, id).not.toMatch(/<script|<style|<foreignObject|<image/i);
      const hrefs = [...svg.matchAll(/\bhref\s*=\s*["']([^"']*)["']/gi)].map((match) => match[1]!);
      for (const href of hrefs) expect(href, `${id} ${href}`).toMatch(/^#/);
    }
  });

  it('keeps every logo within its size limit, and the eight within 180,000 bytes', () => {
    for (const { id } of business.makes) {
      const bytes = size(logo(id));
      expect(bytes, id).toBeLessThanOrEqual(112_000);
      if (id === 'chevrolet') expect(bytes, id).toBeLessThanOrEqual(34_000);
      else if (id !== 'gmc') expect(bytes, id).toBeLessThanOrEqual(11_000);
    }
    const total = business.makes.reduce((sum, { id }) => sum + size(logo(id)), 0);
    expect(total).toBeLessThanOrEqual(180_000);
  });
});

describe('shipped files', () => {
  it('keeps public/ to the favicon and robots.txt', () => {
    expect(everyFile.filter((path) => path.startsWith(`public${sep}`)).sort()).toEqual([join('public', 'favicon.svg'), join('public', 'robots.txt')]);
  });

  it("keeps public-card/ to the card's favicon: the card serves public/robots.txt through src/card/pages/robots.txt.ts", () => {
    expect(everyFile.filter((path) => path.startsWith(`public-card${sep}`))).toEqual([join('public-card', 'favicon.svg')]);
    expect(read(join('src', 'card', 'pages', 'robots.txt.ts'))).toMatch(/^import robots from '\.\.\/\.\.\/\.\.\/public\/robots\.txt\?raw';$/m);
  });

  it('keeps src/assets/ to the logos and the photos src/data/options.ts imports', () => {
    const imported = [...read('src/data/options.ts').matchAll(/from '\.\.\/assets\/photos\/([^']+)'/g)].map((match) => match[1]!);
    expect(readdirSync(join(root, 'src/assets')).filter((name) => name !== 'makes' && name !== 'photos')).toEqual([]);
    const photosDir = join(root, 'src/assets/photos');
    const photos = existsSync(photosDir) ? readdirSync(photosDir) : [];
    expect(photos.sort()).toEqual(imported.sort());
  });

  it('has no photo folder in this build', () => {
    expect(existsSync(join(root, 'src/assets/photos'))).toBe(false);
  });
});

describe("this build's switches", () => {
  it('pins the published design: fullSite, off for the card and on for the full site', () => {
    expect(options.fullSite).toBe(false);
  });

  it('lets only astro.config.mjs read fullSite, to pick the source and public folders; no page or script of src/ reads it', () => {
    // A read is the switch's name after a dot or in a destructuring; the comments of the card's pages name it as words.
    const reads = /\.\s*fullSite\b|\{[^}]*\bfullSite\b[^}]*\}\s*=/;
    expect(everyFile.filter((path) => reads.test(read(path)))).toEqual([]);
    // The switch is a literal, set in one place; the test above pins its value.
    expect(read('src/data/options.ts')).toMatch(/^  fullSite: (?:true|false),$/m);
    expect(read('astro.config.mjs')).toMatch(
      /app === 'site' && !options\.fullSite \? \{ \.\.\.appPaths\(app\), srcDir: '\.\/src\/card', publicDir: '\.\/public-card' \}/,
    );
  });

  it('turns the customer login on and leaves both photos off', () => {
    expect(options.customerLogin).toBe(true);
    expect(options.photos.opening).toBeNull();
    expect(options.photos.location).toBeNull();
  });
});

describe("each design's own words", () => {
  const cardDir = join('src', 'card');
  const cardFiles = everyFile.filter((path) => path.startsWith(`${cardDir}${sep}`));
  /** The fields of business a file reads: business.field, and the names of a destructuring of business. */
  const fieldsRead = (path: string): string[] => {
    const source = read(path);
    const dotted = [...source.matchAll(/\bbusiness\.(\w+)/g)].map((match) => match[1]!);
    const destructured = [...source.matchAll(/\{([^}]*)\}\s*=\s*business\b/g)].flatMap((match) => match[1]!.split(',').map((name) => name.trim().split(/\W/)[0]!));
    return [...new Set([...dotted, ...destructured])].filter(Boolean).sort();
  };
  /** The files that import src/data/card.ts. */
  const importsCard = (path: string): boolean => /^import \{ card \} from '(?:\.\.\/)+data\/card';$/m.test(read(path));

  it('are what the card said before the full site, the description built from what it says the shop repairs', () => {
    expect(card).toEqual({ serves: 'shuttle vans and other vehicles', description: 'Repair for shuttle vans and other vehicles.' });
    expect(card.description).toContain(card.serves);
    expect(business.description).not.toContain(card.serves);
    expect(card.serves).not.toContain(business.specialty);
  });

  it("keep the card's words out of src/data/business.ts, whose whole object the apps' script carries", () => {
    expect(Object.keys(business)).not.toContain('card');
    expect(read(data)).not.toMatch(/other vehicles/i);
    expect(read('src/scripts/portal.ts')).toMatch(/from '\.\.\/data\/business(?:\.ts)?';/);
    expect(read('src/scripts/portal.ts')).not.toMatch(/data\/card/);
  });

  it("let the card's pages read only the name, the phone, the email and the address of business", () => {
    const pages = cardFiles.filter((path) => path.endsWith('.astro'));
    expect(pages.map((path) => relative(cardDir, path)).sort()).toEqual([join('components', 'PressedScript.astro'), join('pages', '404.astro'), join('pages', 'index.astro')]);
    expect(fieldsRead(join(cardDir, 'pages', 'index.astro'))).toEqual(['address', 'email', 'name', 'phone']);
    for (const path of pages) {
      expect(fieldsRead(path).filter((field) => !['name', 'phone', 'email', 'address'].includes(field)), path).toEqual([]);
    }
  });

  it("let only the card's home page and the card's structured data read the card's words", () => {
    expect(everyFile.filter(importsCard).sort()).toEqual([join(cardDir, 'pages', 'index.astro'), join('src', 'lib', 'structuredData.ts')]);
    expect(everyFile.filter((path) => path !== cardData && /\bcard\.(serves|description)\b/.test(read(path))).sort()).toEqual([
      join(cardDir, 'pages', 'index.astro'),
      join('src', 'lib', 'structuredData.ts'),
    ]);
    expect(read(join('src', 'lib', 'structuredData.ts'))).toMatch(/export function cardJsonLd\([^)]*\)[^{]*\{\n  return autoRepair\(business, card\.description, url\);\n\}/);
  });
});

describe('the domain (section 9.1 of the portal specification)', () => {
  // A domain that follows "@" is an email address. Any other use is a host
  // name of the site, which only the two environment files may write; the
  // site build, the API and the render read them through src/lib/site-env.ts.
  const domain = /(?<!@)mspfleetservices?\.com/i;
  const envFiles = ['infra/env/msp-dev.json', 'infra/env/msp-prod.json'];
  const scanned = [
    ...everyFile,
    ...filesIn('api/src'),
    ...filesIn('infra').filter((path) => /^infra\/[^/]+\.yaml$/.test(path)),
    ...filesIn('infra').filter((path) => path === join('infra', 'render.ts')),
    ...filesIn('infra/lib'),
    'astro.config.mjs',
  ];

  it('is written in the two environment files, and in no other file of infra/env/', () => {
    expect(filesIn('infra/env').filter((path) => domain.test(read(path)))).toEqual(envFiles.map((path) => join(...path.split('/'))));
  });

  it('is read by astro.config.mjs from the environment file', () => {
    expect(read('astro.config.mjs')).toMatch(/site: `https:\/\/\$\{appHost\(env, app\)\}`/);
  });

  it('scans the site, the API, the templates, the render and the config', () => {
    const site = ['site-env.ts', 'site-app.ts', 'origins.ts', 'build-env.ts', 'links.ts'].map((file) => join('src', 'lib', file));
    for (const path of ['astro.config.mjs', ...site, join('api', 'src', 'routes.ts'), join('public', 'robots.txt')]) {
      expect(scanned).toContain(path);
    }
  });

  it('appears in no scanned file, except after an "@"', () => {
    const offenders = scanned.filter((path) => domain.test(read(path)));
    expect(offenders).toEqual([]);
  });
});
