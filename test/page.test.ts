/**
 * Checks the site's home page in its two designs (test/global-setup.ts builds
 * both).
 *
 * The full site's home page, inject('fullSiteDistDir'), as the fullSite switch
 * builds it when it is on (test/global-setup.ts says which build that is):
 * its text and nothing else, its landmarks,
 * headings, links and lists, the hours, the whole words and the addresses,
 * the logos, its switch as this build sets it (the customer login on), its
 * scripts, its head and its one inlined stylesheet.
 * Section 9.3 of the site specification lists what is checked, and section
 * 6.9 of the portal specification the login link.
 *
 * The card, inject('cardDistDir'), the home page the site's build carries
 * while the switch is off: its five items and nothing else, nothing about opening
 * hours, its links, its landmarks, its stylesheet and its head, whose
 * canonical link and structured data url come from the site set in
 * astro.config.mjs.
 *
 * Last, each design's own words, which src/data/business.ts keeps apart: the
 * card's (src/data/card.ts) appear in no file of the full site's builds, and the
 * full site's description, specialty, area, headline and lede in no file of
 * the card's.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TEXT_NODE } from 'ultrahtml';
import { beforeAll, describe, expect, inject, it } from 'vitest';
import config from '../astro.config.mjs';
import { business } from '../src/data/business';
import { card as cardWords } from '../src/data/card';
import { portalHref } from '../src/lib/links';
import { readSiteEnv, type SiteEnv } from '../src/lib/site-env';
import { noJsScript } from '../src/scripts/no-js.mjs';
import {
  NBSP,
  attribute,
  type AnyNode,
  classes,
  decode,
  descendants,
  elements,
  loadPage,
  squash,
  stylesheet,
  text,
  textContent,
  type ElementNode,
  type Page,
} from './html';

let page: Page;
/** The environment the site was built for (SITE_ENV, msp-prod when it is not set). */
let env: SiteEnv;
/** The login link's href: the customer app's home in the build's environment (portal section 6.9). */
let LOGIN = '';
const one = (selector: string, root?: ElementNode): ElementNode => page.one(selector, root);
const all = (selector: string, root?: ElementNode): ElementNode[] => page.all(selector, root);

beforeAll(() => {
  page = loadPage(inject('fullSiteDistDir'), 'index.html');
  env = readSiteEnv(inject('siteEnv'));
  LOGIN = portalHref(env);
});

const jsonLdSource = (): string => textContent(one('script[type="application/ld+json"]'));

/** The browser interfaces a script would call the API with. */
const NETWORK_APIS = [/\bfetch\b/, /\bXMLHttpRequest\b/, /\bsendBeacon\b/, /\bEventSource\b/, /\bWebSocket\b/];

/** The connect-src directive of the page's one Content Security Policy meta. */
function connectSrcOf(html: string): string | undefined {
  const policy = /<meta\b[^>]*\bhttp-equiv=["']?content-security-policy\b[^>]*>/gi;
  const metas = html.match(policy) ?? [];
  expect(metas).toHaveLength(1);
  const content = /\bcontent="([^"]*)"/.exec(metas[0]!)?.[1] ?? '';
  return content
    .split(';')
    .map((directive) => directive.trim())
    .find((directive) => directive.startsWith('connect-src'));
}

const PHONE = '(651) 384-0011';
const TEL = 'tel:+16513840011';
const EMAIL = 'service@mspfleetservice.com';
const MAILTO = 'mailto:service@mspfleetservice.com';
const MAPS = 'https://www.google.com/maps/dir/?api=1&destination=7837+12th+Ave+S%2C+Bloomington%2C+MN+55425';
const HOURS = 'Open 6:00 AM to 9:00 PM, seven days a week.';
const AFTER_HOURS = 'After-hours drop-off is available.';
const MENU: [string, string][] = [
  ['Vehicles', '#vehicles'],
  ['Services', '#services'],
  ['How it works', '#how-it-works'],
  ['Location', '#location'],
];
/** The text of the login link, in the header and in the footer menu (portal section 6.9). */
const LOGIN_TEXT = 'Customer login';

/** Section 3.13: the text of body in document order, with ordinary spaces. */
const PAGE_TEXT = [
  'Skip to main content',
  'MSP Fleet Service',
  'Menu',
  ...MENU.map(([name]) => name),
  LOGIN_TEXT,
  `Call ${PHONE}`,
  'Fleet maintenance and repair',
  'For limousines, shuttle vans and light-duty delivery vehicles in the Minneapolis–Saint Paul area, from our shop in Bloomington.',
  HOURS,
  `Call ${PHONE}`,
  'Get directions',
  'Vehicles we service',
  'Limousines',
  'Shuttle vans',
  'Light-duty delivery vehicles',
  'Makes we service',
  'Services',
  'Maintenance',
  'Regular upkeep for the vehicles in your fleet.',
  'Repairs',
  'Fixing what is worn or broken.',
  'Diagnostics',
  'Finding the cause when something is wrong.',
  'How it works',
  '1',
  'We send you an estimate by phone, text or email.',
  '2',
  'You approve the estimate.',
  '3',
  'We do the work.',
  '4',
  'We send the invoice digitally.',
  'Location and hours',
  'Address',
  '7837 12th Ave S',
  'Bloomington, MN 55425',
  'Get directions',
  'Hours',
  HOURS,
  AFTER_HOURS,
  'Phone',
  PHONE,
  'Email',
  EMAIL,
  'MSP Fleet Service',
  'Maintenance and repair for limousines, shuttle vans and light-duty delivery vehicles in the Minneapolis–Saint Paul area.',
  'Address',
  '7837 12th Ave S',
  'Bloomington, MN 55425',
  'Get directions',
  'Contact',
  PHONE,
  EMAIL,
  'Hours',
  HOURS,
  AFTER_HOURS,
  'Menu',
  ...MENU.map(([name]) => name),
  LOGIN_TEXT,
  'Manufacturer names and logos are trademarks of their owners. MSP Fleet Service is an independent repair shop and is not affiliated with these manufacturers.',
];

/**
 * Section 3.12: the 21 links in document order, by name and href, the login
 * link after the header menu and at the end of the footer menu. A function,
 * because the login link's href is the build's environment's.
 */
const links = (): [string, string][] => [
  ['Skip to main content', '#main'],
  ['MSP Fleet Service', '/'],
  ...MENU,
  [LOGIN_TEXT, LOGIN],
  [`Call ${PHONE}`, TEL],
  [`Call ${PHONE}`, TEL],
  ['Get directions', MAPS],
  ['Get directions', MAPS],
  [PHONE, TEL],
  [EMAIL, MAILTO],
  ['Get directions', MAPS],
  [PHONE, TEL],
  [EMAIL, MAILTO],
  ...MENU,
  [LOGIN_TEXT, LOGIN],
];

describe('content (AC1)', () => {
  it('holds exactly the text of section 3.13, in document order', () => {
    expect(text(one('body'))).toBe(PAGE_TEXT.join(' '));
  });

  it('never writes the legal name', () => {
    expect(page.html).not.toContain(business.legalName);
    expect(page.html).not.toMatch(/\bLLC\b/);
  });
});

describe('landmarks (section 3.12)', () => {
  it('is in US English, with the no-js class the inline script swaps', () => {
    const root = one('html');
    expect(root.attributes['lang']).toBe('en-US');
    expect(classes(root)).toEqual(['no-js']);
  });

  it('holds the skip link, the header, main, the footer and the one module script in body', () => {
    const children = elements(one('body'));
    expect(children.map((node) => node.name)).toEqual(['a', 'header', 'main', 'footer', 'script']);
    expect(classes(children[0]!)).toEqual(['skip-link']);
    expect(children[2]!.attributes['id']).toBe('main');
    expect(children[4]!.attributes['type']).toBe('module');
  });

  it('has one banner holding nav "Main", one main and one contentinfo holding nav "Footer"', () => {
    for (const name of ['header', 'main', 'footer']) expect(all(name), name).toHaveLength(1);
    expect(all('nav').map((nav) => attribute(nav, 'aria-label'))).toEqual(['Main', 'Footer']);
    expect(all('header nav')).toHaveLength(1);
    expect(attribute(one('header nav'), 'aria-label')).toBe('Main');
    expect(all('footer nav')).toHaveLength(1);
    expect(attribute(one('footer nav'), 'aria-label')).toBe('Footer');
    expect(all('aside')).toHaveLength(0);
  });

  it('has five regions, each named by the heading it holds', () => {
    const regions = all('main section');
    expect(regions).toHaveLength(5);
    const names = regions.map((section) => {
      const id = attribute(section, 'aria-labelledby') ?? '';
      const heading = all(`[id="${id}"]`);
      expect(heading, id).toHaveLength(1);
      expect(all(`[id="${id}"]`, section), `${id} sits inside its section`).toHaveLength(1);
      expect(heading[0]!.name).toMatch(/^h[12]$/);
      return text(heading[0]!);
    });
    expect(names).toEqual(['Fleet maintenance and repair', 'Vehicles we service', 'Services', 'How it works', 'Location and hours']);
    expect(regions.slice(1).map((section) => section.attributes['id'])).toEqual(MENU.map(([, href]) => href.slice(1)));
  });

  it('carries no other accessible label', () => {
    expect(all('[aria-label]')).toHaveLength(2);
    expect(all('[aria-labelledby]')).toHaveLength(5);
    expect(all('[title], [aria-describedby], [aria-live]')).toHaveLength(0);
  });
});

describe('headings (section 3.12)', () => {
  it('has the headings in order, and nothing deeper than h3', () => {
    const headings = descendants(one('body'))
      .map(({ node }) => node)
      .filter((node) => /^h[1-6]$/.test(node.name))
      .map((node) => `${node.name} ${text(node)}`);
    expect(headings).toEqual([
      'h1 Fleet maintenance and repair',
      'h2 Vehicles we service',
      'h3 Limousines',
      'h3 Shuttle vans',
      'h3 Light-duty delivery vehicles',
      'h3 Makes we service',
      'h2 Services',
      'h3 Maintenance',
      'h3 Repairs',
      'h3 Diagnostics',
      'h2 How it works',
      'h2 Location and hours',
      'h3 Address',
      'h3 Hours',
      'h3 Phone',
      'h3 Email',
      'h2 Address',
      'h2 Contact',
      'h2 Hours',
      'h2 Menu',
    ]);
    expect(all('footer h2')).toHaveLength(4);
  });
});

describe('links and the menu button (section 3.12)', () => {
  it('has the 21 links in order, with their names and hrefs', () => {
    const expected = links();
    expect(expected).toHaveLength(21);
    expect(all('a').map((link) => [text(link), attribute(link, 'href')])).toEqual(expected);
  });

  it('names each link by its content, which holds its visible text', () => {
    for (const link of all('a')) {
      for (const name of ['aria-label', 'aria-labelledby', 'title']) expect(link.attributes[name], name).toBeUndefined();
      // Below 37.5rem the header Call shows only "Call"; its name still holds it.
      const visible = text(link, (node) => classes(node).includes('header-call-number'));
      expect(text(link)).toContain(visible);
      expect(visible.length).toBeGreaterThan(0);
    }
  });

  it('points every in-page link at exactly one id', () => {
    const local = all('a').filter((link) => attribute(link, 'href')!.startsWith('#'));
    expect(local).toHaveLength(9);
    for (const link of local) expect(all(`[id="${attribute(link, 'href')!.slice(1)}"]`)).toHaveLength(1);
  });

  it('opens nothing in a new window and sets no tabindex', () => {
    expect(all('[target]')).toHaveLength(0);
    expect(all('[tabindex]')).toHaveLength(0);
  });

  it('has one button, the menu button, first in nav "Main", before the panel it controls', () => {
    const buttons = all('button');
    expect(buttons).toHaveLength(1);
    const button = buttons[0]!;
    expect(button.attributes).toMatchObject({ type: 'button', 'aria-expanded': 'false', 'aria-controls': 'site-menu' });
    expect(text(button)).toBe('Menu');
    const nav = one('header nav');
    const [first, second, ...rest] = elements(nav);
    expect(first).toBe(button);
    expect(second!.name).toBe('div');
    expect(second!.attributes['id']).toBe('site-menu');
    expect(rest).toEqual([]);
    expect(elements(second!).map((node) => `${node.name}.${classes(node).join('.')}`)).toEqual(['ul.menu-list', 'a.login-link']);
  });

  it('hides only icons and drawings, so the menu button keeps its word and each step its number', () => {
    const hidden = all('[aria-hidden]');
    expect(hidden.length).toBeGreaterThan(0);
    expect(hidden.map((node) => node.name)).toEqual(hidden.map(() => 'svg'));
  });
});

describe('lists (section 3.12)', () => {
  const items = (selector: string, read: (item: ElementNode) => string = text): string[] =>
    elements(one(selector)).map((item) => {
      expect(item.name).toBe('li');
      return read(item);
    });

  it('holds the six lists with their items in data order', () => {
    expect(items('ul.menu-list')).toEqual(MENU.map(([name]) => name));
    expect(items('ul.bays')).toEqual(['Limousines', 'Shuttle vans', 'Light-duty delivery vehicles']);
    expect(items('ul.makes-list', (item) => attribute(one('img', item), 'alt') ?? '')).toEqual(business.makes.map(({ name }) => name));
    expect(items('ul.services')).toEqual([
      'Maintenance Regular upkeep for the vehicles in your fleet.',
      'Repairs Fixing what is worn or broken.',
      'Diagnostics Finding the cause when something is wrong.',
    ]);
    expect(items('ol.steps')).toEqual([
      '1 We send you an estimate by phone, text or email.',
      '2 You approve the estimate.',
      '3 We do the work.',
      '4 We send the invoice digitally.',
    ]);
    expect(items('ul.footer-menu')).toEqual([...MENU.map(([name]) => name), LOGIN_TEXT]);
    expect(all('ul, ol')).toHaveLength(6);
  });

  it('sets role="list" on exactly the four lists outside nav', () => {
    const withRole = all('[role]');
    expect(withRole.every((node) => node.attributes['role'] === 'list')).toBe(true);
    expect(withRole.map((node) => `${node.name}.${classes(node)[0]}`)).toEqual(['ul.bays', 'ul.makes-list', 'ul.services', 'ol.steps']);
    for (const list of all('nav ul')) expect(list.attributes['role']).toBeUndefined();
  });
});

describe('hours (section 9.3)', () => {
  const pairs = (root: ElementNode): [string | undefined, string][] => all('time', root).map((time) => [time.attributes['datetime'], textContent(time)]);
  const expected: [string, string][] = [
    ['06:00', `6:00${NBSP}AM`],
    ['21:00', `9:00${NBSP}PM`],
  ];

  it('marks up the opening and closing times in the opening, the Hours fact and the footer', () => {
    expect(all('time')).toHaveLength(6);
    expect(pairs(one('.hero-hours'))).toEqual(expected);
    const fact = all('.fact').find((node) => text(one('h3', node)) === 'Hours')!;
    expect(pairs(fact)).toEqual(expected);
    const footer = all('.footer-col').find((node) => text(one('h2', node)) === 'Hours')!;
    expect(pairs(footer)).toEqual(expected);
  });

  it('keeps the hours out of the steps and the addresses', () => {
    expect(all('time', one('ol.steps'))).toHaveLength(0);
    for (const address of all('address')) expect(all('time', address)).toHaveLength(0);
  });
});

describe('whole words (section 9.3)', () => {
  it('keeps each hyphenated or dashed word in one span.whole', () => {
    // In document order: the lede, the delivery bay, the Hours fact's note, the footer line and the
    // footer's note. Each is one of the words section 9.3 allows.
    const wholes = all('span.whole').map((span) => textContent(span));
    expect(wholes).toEqual([
      'light-duty',
      'Minneapolis–Saint',
      'Light-duty',
      'After-hours',
      'drop-off',
      'light-duty',
      'Minneapolis–Saint',
      'After-hours',
      'drop-off',
    ]);
  });

  it('joins Saint and Paul with a no-break space wherever the area appears', () => {
    const joins = [...page.html.matchAll(/Saint(?:<\/span>)?(\s|&nbsp;)Paul/g)].map((match) => match[1]);
    // The opening, the footer line, the description and the structured data.
    expect(joins).toHaveLength(4);
    for (const join of joins) expect(join).toBe(NBSP);
  });
});

describe('addresses (section 9.3)', () => {
  it('has two address elements, each the street line and the city line, with no heading', () => {
    const addresses = all('address');
    expect(addresses).toHaveLength(2);
    for (const address of addresses) {
      expect(elements(address).map((node) => node.name)).toEqual(['br']);
      expect(text(address)).toBe('7837 12th Ave S Bloomington, MN 55425');
      const [street, city] = (address.children as { type: number; value: string }[]).filter((child) => child.type === TEXT_NODE).map((child) => child.value);
      expect(street).toBe('7837 12th Ave S');
      expect(city).toMatch(/^Bloomington, MN(&nbsp;| )55425$/);
      expect(all('h1, h2, h3, h4, h5, h6', address)).toHaveLength(0);
    }
  });
});

describe('footer (section 3.9)', () => {
  it('ends with the trademark notice, one p inside div.footer-legal', () => {
    const legal = all('footer .footer-legal');
    expect(legal).toHaveLength(1);
    expect(legal[0]!.name).toBe('div');
    expect(elements(one('footer > .wrap')).at(-1)).toBe(legal[0]);
    expect(elements(legal[0]!).map((node) => node.name)).toEqual(['p']);
    expect(text(legal[0]!)).toBe(business.trademarkNotice);
  });
});

describe('logos (section 6)', () => {
  const sizes: Record<string, [number, number]> = {
    ford: [1000, 360],
    chevrolet: [4115, 2156],
    cadillac: [2663, 1090],
    'mercedes-benz': [64, 64],
    dodge: [250, 37],
    ram: [500, 47],
    gmc: [150, 34],
    volvo: [250, 250],
  };

  it('shows the eight logos in data order, lazy, with their names and sizes', () => {
    const logos = all('img.make-logo');
    expect(logos).toHaveLength(8);
    logos.forEach((img, index) => {
      const make = business.makes[index]!;
      expect(classes(img)).toEqual(['make-logo', `make-${make.id}`]);
      expect(attribute(img, 'alt')).toBe(make.name);
      expect(attribute(img, 'src')).toMatch(new RegExp(`^/_astro/${make.id}\\.[\\w-]+\\.svg$`));
      expect([Number(img.attributes['width']), Number(img.attributes['height'])]).toEqual(sizes[make.id]);
      expect(img.attributes['loading']).toBe('lazy');
      expect(img.attributes['decoding']).toBe('async');
    });
  });

  it('has no other image, no picture, and hides every drawing from assistive technology', () => {
    expect(all('img')).toHaveLength(8);
    expect(all('picture')).toHaveLength(0);
    const drawings = all('svg');
    expect(drawings.length).toBeGreaterThan(0);
    for (const svg of drawings) expect(svg.attributes['aria-hidden']).toBe('true');
  });
});

describe('the login on (section 2.2; portal section 6.9)', () => {
  it("links the header and the footer menu to the customer app's home on its own host, once each", () => {
    expect(LOGIN).toBe(`https://${env.portalDomain}/`);
    const header = all('.login-link');
    expect(header).toHaveLength(1);
    expect(all('.login-link', one('header'))).toHaveLength(1);
    expect(header[0]!.name).toBe('a');
    expect(attribute(header[0]!, 'href')).toBe(LOGIN);
    expect(text(header[0]!)).toBe(LOGIN_TEXT);
    const footer = all('a', elements(one('ul.footer-menu')).at(-1)!);
    expect(footer).toHaveLength(1);
    expect(classes(footer[0]!)).toEqual(['text-link']);
    expect(attribute(footer[0]!, 'href')).toBe(LOGIN);
    expect(text(footer[0]!)).toBe(LOGIN_TEXT);
    expect(all('a').filter((link) => attribute(link, 'href') === LOGIN)).toEqual([header[0], footer[0]]);
    expect(all('a').filter((link) => text(link) === LOGIN_TEXT)).toEqual([header[0], footer[0]]);
  });
});

describe('the opening and the location, in their one layout (sections 3.4 and 3.8)', () => {
  const shape = (node: ElementNode): string[] => elements(node).map((child) => [child.name, ...classes(child)].join('.'));

  it('sets the opening as the masthead: the hero band holds its text and nothing else', () => {
    const hero = one('section.hero');
    expect(classes(hero)).toEqual(['hero']);
    expect(shape(hero)).toEqual(['div.hero-text']);
  });

  it('sets the location as one wrapped grid of its heading and its four facts', () => {
    const wrapper = elements(one('section#location'));
    expect(wrapper).toHaveLength(1);
    expect(classes(wrapper[0]!)).toEqual(['wrap', 'location']);
    expect(shape(wrapper[0]!)).toEqual(['h2.display.section-title', 'div.facts']);
    expect(shape(one('.facts', wrapper[0]!))).toEqual(['div.fact', 'div.fact', 'div.fact', 'div.fact']);
  });
});

describe('nothing promised or invented (section 9.3)', () => {
  it('has no form control, media, embed, frame, canvas, dialog or download', () => {
    const banned = ['form', 'input', 'select', 'textarea', 'video', 'audio', 'iframe', 'canvas', 'object', 'embed', 'dialog'];
    for (const selector of banned) expect(all(selector), selector).toHaveLength(0);
    expect(all('a[download]')).toHaveLength(0);
  });

  it('carries no phone number but the business one', () => {
    const shown = page.html.match(/\(?\b\d{3}\)?[\s.-]?\d{3}[.-]\d{4}\b/g) ?? [];
    const e164 = page.html.match(/\+1\d{10}\b/g) ?? [];
    expect(shown.length).toBeGreaterThan(0);
    expect(new Set(shown)).toEqual(new Set([PHONE]));
    expect(new Set(e164)).toEqual(new Set(['+16513840011']));
  });

  it("makes no claim beyond the owner's facts", () => {
    const claims: RegExp[] = [
      /pick-?\s?up/i,
      /deliver/i,
      /turnaround|same[- ]day|next[- ]day/i,
      /warrant|guarantee/i,
      /certif|\bASE\b|licensed|insured/i,
      /\byears?\b|since \d{4}|established/i,
      /\$|price|cost|free\b|discount/i,
      /\bpay|card|cash|terms\b/i,
      /log ?in|sign ?in|account|portal|password/i,
      /quote|request|\bbook|schedule|appointment/i,
      /authorized|dealer|official|genuine|\bOEM\b/i,
      /24\s*\/\s*7|24 hours|around the clock/i,
      /\bfast|quick|prompt|rapid|asap|while you wait/i,
      /\bbest\b|quality|expert|trusted|reliable|professional|experienc|top[- ]rated|premier|leading/i,
      /mobile|on[- ]site|we come to you|roadside|\btow|emergency/i,
      /all makes|any (make|vehicle)|every vehicle/i,
    ];
    // The two login links are the owner's (portal section 6.9, Q1); the rest of the page names no login.
    const texts = {
      page: text(one('body'), (node) => attribute(node, 'href') === LOGIN),
      title: text(one('title')),
      description: attribute(one('meta[name="description"]'), 'content') ?? '',
      jsonLd: jsonLdSource(),
    };
    for (const [where, value] of Object.entries(texts)) {
      expect(value.length, where).toBeGreaterThan(0);
      const checked = value.replace(/light-duty delivery vehicles/gi, '');
      for (const pattern of claims) expect(checked, `${where} matches ${pattern}`).not.toMatch(pattern);
    }
  });
});

describe('scripts (section 3.3)', () => {
  it('runs the class swap, the structured data and one module script, none from a file', () => {
    const scripts = all('script');
    expect(scripts).toHaveLength(3);
    for (const script of scripts) expect(script.attributes['src']).toBeUndefined();
    const classic = scripts.filter((script) => script.attributes['type'] === undefined);
    expect(classic).toHaveLength(1);
    expect(textContent(classic[0]!)).toBe(noJsScript);
    expect(noJsScript).toBe("document.documentElement.classList.replace('no-js', 'js');");
    expect(all('script[type="application/ld+json"]')).toHaveLength(1);
  });

  it('closes the panel on click, never on the press that starts it, and toggles aria-expanded', () => {
    const modules = all('script[type="module"]');
    expect(modules).toHaveLength(1);
    const source = textContent(modules[0]!);
    for (const word of ['aria-expanded', 'Escape', 'click']) expect(source).toContain(word);
    expect(source).not.toContain('pointerdown');
  });

  it("makes no API call (portal section 6.9): no script it runs calls the network, the policy's connect-src is 'none', and nothing names the API", () => {
    // Every inline script but the JSON-LD block, the one data block, so a script of any type counts.
    const run = all('script').filter((script) => attribute(script, 'type') !== 'application/ld+json');
    expect(run).toHaveLength(2);
    for (const script of run) {
      for (const api of NETWORK_APIS) expect(textContent(script), `a script uses ${api}`).not.toMatch(api);
    }
    expect(connectSrcOf(page.html)).toBe("connect-src 'none'");
    expect(page.html).not.toContain(env.apiDomain);
    expect(page.all('[data-api-origin]')).toHaveLength(0);
  });
});

describe('head (section 7.1, 7.2)', () => {
  const meta = (name: string): string | undefined => attribute(one(`meta[name="${name}"]`), 'content');

  it('has the charset, viewport, title and description', () => {
    expect(all('meta[charset]')).toHaveLength(1);
    expect(meta('viewport')).toBe('width=device-width, initial-scale=1, viewport-fit=cover');
    const title = textContent(one('title'));
    expect(title).toBe('MSP Fleet Service | Fleet maintenance and repair in Bloomington, MN');
    expect(title).toHaveLength(67);
    expect(meta('description')).toBe(
      `Maintenance and repair for limousines, shuttle vans and light-duty delivery vehicles in the Minneapolis–Saint${NBSP}Paul area. Open 6:00${NBSP}AM to 9:00${NBSP}PM, seven days a week.`,
    );
  });

  it('has the theme color and an SVG favicon', () => {
    expect(meta('theme-color')).toBe('#000000');
    const icons = all('link[rel="icon"]');
    expect(icons).toHaveLength(1);
    expect(icons[0]!.attributes['href']).toBe('/favicon.svg');
    expect(icons[0]!.attributes['type']).toBe('image/svg+xml');
  });

  it("has one canonical link, the page on the site set in astro.config.mjs from the environment's site domain", () => {
    expect(config.site).toBe(`https://${env.siteDomain}`);
    const links = all('link[rel="canonical"]');
    expect(links).toHaveLength(1);
    expect(attribute(links[0]!, 'href')).toBe(`https://${env.siteDomain}/`);
    expect(attribute(links[0]!, 'href')).toBe(new URL('/', config.site).href);
  });

  it('has no Open Graph tags, and one robots meta that asks for noindex and nofollow, right after the title', () => {
    expect(all('meta[property]')).toHaveLength(0);
    // The site is not published until the owner says so, in either environment.
    expect(all('meta[name="robots"]').map((meta) => attribute(meta, 'content'))).toEqual(['noindex, nofollow']);
    const head = elements(one('head'));
    const title = head.findIndex((node) => node.name === 'title');
    expect(attribute(head[title + 1]!, 'name')).toBe('robots');
  });

  it('preloads the one Archivo file the stylesheet names', () => {
    const preloads = all('link[rel="preload"]');
    expect(preloads).toHaveLength(1);
    const link = preloads[0]!;
    expect(link.attributes).toMatchObject({ as: 'font', type: 'font/woff2' });
    expect('crossorigin' in link.attributes).toBe(true);
    const href = attribute(link, 'href')!;
    expect(href).toMatch(/^\/_astro\/archivo-latin-wdth-normal\.[\w-]+\.woff2$/);
    const css = stylesheet(page);
    expect(css.includes(`url(${href})`) || css.includes(`url("${href}")`)).toBe(true);
  });

  it('ships no Hind file', () => {
    expect(readdirSync(join(inject('fullSiteDistDir'), '_astro')).filter((name) => /hind/i.test(name))).toEqual([]);
  });

  it('prints the AutoRepair JSON-LD of section 7.2, its url the canonical link, the less-than sign escaped', () => {
    const source = jsonLdSource();
    expect(source).not.toContain('<');
    const data = JSON.parse(source) as Record<string, unknown>;
    expect(data).toEqual({
      '@context': 'https://schema.org',
      '@type': 'AutoRepair',
      name: 'MSP Fleet Service',
      description: `Maintenance and repair for limousines, shuttle vans and light-duty delivery vehicles in the Minneapolis–Saint${NBSP}Paul area.`,
      url: `https://${env.siteDomain}/`,
      telephone: '+16513840011',
      email: 'service@mspfleetservice.com',
      address: {
        '@type': 'PostalAddress',
        streetAddress: '7837 12th Ave S',
        addressLocality: 'Bloomington',
        addressRegion: 'MN',
        postalCode: '55425',
        addressCountry: 'US',
      },
      openingHoursSpecification: [
        {
          '@type': 'OpeningHoursSpecification',
          dayOfWeek: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
          opens: '06:00:00',
          closes: '21:00:00',
        },
      ],
    });
    expect(data['url']).toBe(new URL('/', config.site).href);
    expect(data['url']).toBe(attribute(one('link[rel="canonical"]'), 'href'));
  });

  it('requests nothing from another origin', () => {
    // The canonical link names the page; the browser does not fetch it.
    const fetched = all('link[href]').filter((node) => node.attributes['rel'] !== 'canonical');
    const sources = [...all('[src]').map((node) => node.attributes['src']), ...fetched.map((node) => node.attributes['href'])];
    expect(sources.length).toBeGreaterThan(0);
    for (const source of sources) expect(source).toMatch(/^\/(?!\/)/);
    expect(all('[srcset]')).toHaveLength(0);
  });
});

/** One rule of the stylesheet, with the @media conditions around it, outermost first. */
interface Rule {
  media: string[];
  prelude: string;
  body: string;
}

/**
 * The rules of a minified stylesheet, by a brace-matching walk: the build's
 * CSS has no braces inside strings or comments. @media blocks are opened;
 * every other at-rule (@font-face, @keyframes) is kept whole as one rule.
 */
function cssRules(css: string, media: string[] = []): Rule[] {
  const rules: Rule[] = [];
  let at = 0;
  while (at < css.length) {
    const open = css.indexOf('{', at);
    if (open < 0) break;
    let depth = 0;
    let close = open;
    for (; close < css.length; close++) {
      if (css[close] === '{') depth++;
      if (css[close] === '}' && --depth === 0) break;
    }
    if (depth !== 0) throw new Error(`Unclosed block at ${open}`);
    const prelude = css.slice(at, open).trim();
    const body = css.slice(open + 1, close);
    if (prelude.startsWith('@media')) rules.push(...cssRules(body, [...media, prelude.slice('@media'.length).trim()]));
    else rules.push({ media, prelude, body });
    at = close + 1;
  }
  return rules;
}

/**
 * A media condition in one spelling, whichever way the minifier writes it:
 * lower case, no spaces, min-width:X as width>=X and max-width:X as width<=X
 * (the same for height), a leading 0. as a bare point.
 */
function mediaKey(condition: string): string {
  return condition
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/\((min|max)-(width|height):/g, (_, bound: string, axis: string) => `(${axis}${bound === 'min' ? '>=' : '<='}`)
    .replace(/(?<![\d.])0\./g, '.');
}

/** The declarations of a rule body as [property, value], split at top-level semicolons. */
function declarations(body: string): [string, string][] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < body.length; i++) {
    if (body[i] === '(') depth++;
    if (body[i] === ')') depth--;
    if (body[i] === ';' && depth === 0) {
      parts.push(body.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(body.slice(start));
  return parts
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const colon = part.indexOf(':');
      return [part.slice(0, colon).trim().toLowerCase(), part.slice(colon + 1).trim()];
    });
}

describe('stylesheet (section 9.3)', () => {
  let css = '';
  let rules: Rule[] = [];
  const NO_MOTION_PREFERENCE = '(prefers-reduced-motion:no-preference)';

  beforeAll(() => {
    expect(all('style')).toHaveLength(1);
    css = stylesheet(page);
    rules = cssRules(css);
  });

  const styleRules = (): Rule[] => rules.filter((rule) => !rule.prelude.startsWith('@'));
  const keys = (rule: Rule): string[] => rule.media.map(mediaKey);

  it('normalizes either spelling of a media condition', () => {
    expect(mediaKey('(min-width: 70rem)')).toBe('(width>=70rem)');
    expect(mediaKey('(width>=70rem)')).toBe('(width>=70rem)');
    expect(mediaKey('(max-height: 0.5rem)')).toBe('(height<=.5rem)');
    expect(mediaKey('(prefers-reduced-motion: no-preference) and (max-width: 69.99rem)')).toBe(
      '(prefers-reduced-motion:no-preference)and(width<=69.99rem)',
    );
  });

  it('moves only under prefers-reduced-motion: no-preference, with the one menu-drop animation', () => {
    const moving = styleRules().filter((rule) =>
      declarations(rule.body).some(
        ([property, value]) => /^(transition|animation)(-|$)/.test(property) || (property === 'scroll-behavior' && value === 'smooth'),
      ),
    );
    expect(moving.some((rule) => /(^|;)scroll-behavior:smooth/.test(rule.body))).toBe(true);
    expect(moving.some((rule) => /(^|;)transition:/.test(rule.body))).toBe(true);
    for (const rule of moving) expect(keys(rule).some((key) => key.includes(NO_MOTION_PREFERENCE)), rule.prelude).toBe(true);

    const animated = styleRules().filter((rule) => declarations(rule.body).some(([property]) => /^animation(-|$)/.test(property)));
    expect(animated).toHaveLength(1);
    expect(keys(animated[0]!)).toEqual([`${NO_MOTION_PREFERENCE}and(width<=69.99rem)`]);
    expect(animated[0]!.body).toMatch(/(^|;)animation:menu-drop\b/);
    expect(rules.filter((rule) => rule.prelude.startsWith('@keyframes')).map((rule) => rule.prelude)).toEqual(['@keyframes menu-drop']);
  });

  it('makes only the header sticky, only from 30rem tall, and fixes nothing', () => {
    const sticky = styleRules().filter((rule) => declarations(rule.body).some(([property, value]) => property === 'position' && value === 'sticky'));
    expect(sticky.map((rule) => [rule.prelude, keys(rule)])).toEqual([['.site-header', ['(height>=30rem)']]]);
    expect(css).not.toMatch(/position:\s*fixed/);
  });

  describe('type sizes (WCAG 1.4.4, failure F94)', () => {
    const TOKENS = ['text', 'text-small', 'text-large', 'text-fine', 'h1', 'h2', 'h3', 'brand', 'step', 'footer-name'];

    it('sets every font size through one of the ten type tokens', () => {
      const sizes = styleRules().flatMap((rule) => declarations(rule.body).filter(([property]) => property === 'font-size').map(([, value]) => value));
      expect(sizes.length).toBeGreaterThan(0);
      for (const size of sizes) expect(TOKENS.map((token) => `var(--${token})`)).toContain(size);
      const shorthand = styleRules().flatMap((rule) => declarations(rule.body).filter(([property]) => property === 'font').map(([, value]) => value));
      for (const value of shorthand) expect(value).toBe('inherit');
    });

    it('gives every type token a rem size or a clamp of rem and vw, so zoom grows text', () => {
      const clamp = /^clamp\(\d*\.?\d+rem, ?\d*\.?\d+rem ?\+ ?\d*\.?\d+vw, ?\d*\.?\d+rem\)$/;
      const rem = /^\d*\.?\d+rem$/;
      for (const token of TOKENS) {
        const values = styleRules().flatMap((rule) =>
          declarations(rule.body)
            .filter(([property]) => property === `--${token}`)
            .map(([, value]) => value),
        );
        expect(values.length, token).toBeGreaterThan(0);
        for (const value of values) expect(clamp.test(value) || rem.test(value), `--${token}: ${value}`).toBe(true);
      }
    });
  });

  it('uses red only on the Call buttons, the two fact links and the skip link focus, never in a selection', () => {
    const red = /var\(--red(-press)?\)|#c8102e|#a30d25/i;
    const allowed = (selector: string): boolean => /^\.button-red(?![\w-])/.test(selector) || ['.fact .text-link', '.skip-link:focus'].includes(selector);
    const using = rules.filter((rule) => red.test(rule.body));
    expect(using.length).toBeGreaterThan(1);
    for (const rule of using) {
      if (rule.prelude === ':root' && /(^|;)--red:/.test(rule.body)) {
        expect(declarations(rule.body)).toEqual(expect.arrayContaining([['--red', expect.stringMatching(/^#c8102e$/i)], ['--red-press', expect.stringMatching(/^#a30d25$/i)]]));
        continue;
      }
      for (const selector of rule.prelude.split(',')) expect(allowed(selector.trim()), rule.prelude).toBe(true);
    }
    expect(rules.filter((rule) => /(^|;)--red:/.test(rule.body))).toHaveLength(1);
    const selections = rules.filter((rule) => rule.prelude.includes('::selection'));
    expect(selections.length).toBeGreaterThan(0);
    for (const rule of selections) expect(rule.body).not.toMatch(red);
  });

  it('draws no shadow, gradient or filter', () => {
    expect(css).not.toMatch(/box-shadow|text-shadow|gradient\(|filter:/);
  });

  it('uses every custom property it defines, except the two the minifier adds', () => {
    const defined = new Set([...css.matchAll(/(?<![\w-])(--[\w-]+):/g)].map((match) => match[1]!));
    expect(defined.size).toBeGreaterThan(0);
    const unused = [...defined]
      .filter((name) => !['--lightningcss-light', '--lightningcss-dark'].includes(name))
      .filter((name) => !new RegExp(`var\\(${name}[,)]`).test(css));
    expect(unused).toEqual([]);
  });

  it('has rules for forced colors and for print', () => {
    expect(rules.some((rule) => keys(rule).includes('(forced-colors:active)'))).toBe(true);
    expect(rules.some((rule) => keys(rule).includes('print'))).toBe(true);
  });

  /**
   * The declarations of every rule whose selector list holds the selector, under exactly the
   * given media chain, as one map; values with their spaces removed, so either spelling passes.
   */
  const declared = (selector: string, media: string[] = []): Map<string, string> =>
    new Map(
      styleRules()
        .filter((rule) => rule.prelude.split(',').map((part) => part.trim()).includes(selector))
        .filter((rule) => keys(rule).join(' ') === media.join(' '))
        .flatMap((rule) => declarations(rule.body))
        .map(([property, value]): [string, string] => [property, value.replace(/\s+/g, '')]),
    );

  it('keeps each fact whole across pages and no section heading at a page foot, in print (section 4.3)', () => {
    expect(declared('.fact', ['print']).get('break-inside')).toBe('avoid');
    expect(declared('.section-title', ['print']).get('break-after')).toBe('avoid');
  });

  it('stands the headline on a 4px white rule, and from 64rem sets the lede and the hours left of the buttons (AC20)', () => {
    expect(declared('.hero h1').get('border-bottom')).toBe('4pxsolidvar(--white)');
    const masthead = declared('.hero .hero-text', ['(width>=64rem)']);
    expect(masthead.get('display')).toBe('grid');
    expect(masthead.get('grid-template-columns')).toBe('minmax(0,1fr)auto');
    expect(declared('.hero .hero-text>h1', ['(width>=64rem)']).get('grid-column')).toBe('1/-1');
    expect(declared('.hero .hero-text>p', ['(width>=64rem)']).get('grid-column')).toBe('1');
    expect(declared('.hero .actions', ['(width>=64rem)']).get('grid-area')).toBe('2/2/span2');
  });

  it('starts the focused skip link at the content edge, where the name starts (section 4.3)', () => {
    expect(declared('.skip-link').get('left')).toBe('max(var(--gutter),(100%-var(--measure))/2)');
  });

  it('balances the lede and the hours sentence, in the opening and in the footer', () => {
    expect(declared('.hero-lede').get('text-wrap')).toBe('balance');
    expect(declared('.hero-hours').get('text-wrap')).toBe('balance');
    expect(declared('.footer-hours').get('text-wrap')).toBe('balance');
    expect(all('footer .footer-hours').length).toBe(1);
  });

  it('spreads the one row of makes with equal gaps from 72rem, each logo at its box width (section 4.3)', () => {
    const row = declared('.makes-list', ['(width>=72rem)']);
    expect(row.get('display')).toBe('flex');
    expect(row.get('justify-content')).toBe('space-between');
    expect(row.has('grid-template-columns')).toBe(false);
    const logo = declared('.makes-list .make-logo', ['(width>=72rem)']);
    expect(logo.get('width')).toBe('var(--logo-w,7rem)');
    expect(logo.get('object-fit')).toBe('contain');
  });

  it("closes the phone menu with the panel's own edge when the menu is its last part (section 4.3)", () => {
    expect(declared('.menu-list:last-child li:last-child a', ['(width<=69.99rem)']).get('border-bottom')).toMatch(/^(0|none)$/);
  });

  it('rules the trademark notice across the content width and gives the notice its measure (section 4.3)', () => {
    const legal = declared('.footer-legal');
    expect(legal.get('border-top')).toBe('1pxsolidvar(--rule-dark)');
    expect(legal.has('max-width')).toBe(false);
    expect(declared('.footer-legal p').get('max-width')).toBe('64ch');
  });
});

describe('the card, the home page the shipped build carries while fullSite is off', () => {
  let card: Page;
  let css = '';
  const cardOne = (selector: string, root?: ElementNode): ElementNode => card.one(selector, root);
  const cardAll = (selector: string, root?: ElementNode): ElementNode[] => card.all(selector, root);
  const isHidden = (node: ElementNode): boolean => classes(node).includes('visually-hidden');
  /** The text a sighted visitor reads: visually hidden text left out. */
  const visible = (node: AnyNode): string => text(node, isHidden);
  const meta = (name: string): string | undefined => attribute(cardOne(`meta[name="${name}"]`), 'content');
  const jsonLd = (): Record<string, unknown> => JSON.parse(textContent(cardOne('script[type="application/ld+json"]'))) as Record<string, unknown>;
  /** The card's own line under the name, as it read before the full site. */
  const DESCRIPTION = 'Repair for shuttle vans and other vehicles.';

  beforeAll(() => {
    card = loadPage(inject('cardDistDir'), 'index.html');
    css = stylesheet(card);
  });

  describe('content (AC1)', () => {
    it('shows exactly the five items, in order', () => {
      expect(visible(cardOne('body'))).toBe([business.name, DESCRIPTION, `Call ${PHONE}`, '7837 12th Ave S, Bloomington, MN 55425', EMAIL].join(' '));
    });

    it("shows the card's own description of src/data/card.ts under the name, not the full site's", () => {
      expect(textContent(cardOne('header .description'))).toBe(cardWords.description);
      expect(cardWords.description).toBe(DESCRIPTION);
      expect(cardWords.description).not.toBe(business.description);
    });

    it('has one h1, the name, shown once', () => {
      expect(cardAll('h1').map((heading) => visible(heading))).toEqual([business.name]);
      expect(visible(cardOne('body')).split(business.name)).toHaveLength(2);
      expect(cardAll('h2, h3, h4, h5, h6')).toHaveLength(0);
    });

    it('has no navigation, footer, images, customer login or other additions', () => {
      for (const selector of ['nav', 'footer', 'aside', 'img', 'picture', 'video', 'iframe', 'form', 'canvas', 'object', 'embed', 'button']) {
        expect(cardAll(selector), selector).toHaveLength(0);
      }
      expect(cardAll('a[download]')).toHaveLength(0);
      expect(card.html).not.toContain('LLC');
      expect(card.html).not.toContain(LOGIN_TEXT);
      expect(card.html).not.toContain(env.portalDomain);
    });

    it('carries no phone number but the business one', () => {
      const shown = card.html.match(/\(?\b\d{3}\)?[\s.-]?\d{3}[.-]\d{4}\b/g) ?? [];
      const e164 = card.html.match(/\+1\d{10}\b/g) ?? [];
      expect(shown.length).toBeGreaterThan(0);
      expect(new Set(shown)).toEqual(new Set([business.phone.display]));
      expect(new Set(e164)).toEqual(new Set([business.phone.e164]));
    });
  });

  describe('links (AC3, AC7)', () => {
    it('has the three contact links in order, inside one address element', () => {
      expect(cardAll('a').map((link) => attribute(link, 'href'))).toEqual([TEL, MAPS, MAILTO]);
      expect(cardAll('address')).toHaveLength(1);
      expect(cardAll('address a')).toHaveLength(3);
    });

    it('names each link with its visible text contained', () => {
      const names = cardAll('a').map((link) => text(link));
      expect(names).toEqual([`Call ${PHONE}`, 'Directions to 7837 12th Ave S, Bloomington, MN 55425', `Email ${EMAIL}`]);
      cardAll('a').forEach((link, index) => expect(names[index]).toContain(visible(link)));
    });

    it('lets the email break only after the "@"', () => {
      const legend = cardOne('a[href^="mailto:"] .legend');
      expect(cardAll('wbr', legend)).toHaveLength(1);
      expect(card.html).toContain('service@<wbr>mspfleetservice.com');
    });

    it('hides every SVG from assistive technology', () => {
      const svgs = cardAll('svg');
      expect(svgs.length).toBeGreaterThan(0);
      for (const svg of svgs) expect(attribute(svg, 'aria-hidden')).toBe('true');
    });
  });

  describe('structure', () => {
    it('is in English with header and main landmarks', () => {
      expect(attribute(cardOne('html'), 'lang')).toBe('en');
      expect(cardAll('header')).toHaveLength(1);
      expect(cardAll('main')).toHaveLength(1);
      expect(cardAll('header h1')).toHaveLength(1);
    });

    it('holds the three link rows only in main, in one address element, Call first, the Call row with the tel class', () => {
      const [address, ...others] = elements(cardOne('main'));
      expect(address?.name).toBe('address');
      expect(others).toHaveLength(0);
      expect(elements(address!).map((row) => [row.name, attribute(row, 'class')])).toEqual([
        ['a', 'row row-call tel'],
        ['a', 'row'],
        ['a', 'row'],
      ]);
      expect(cardAll('main .row')).toHaveLength(3);
    });

    it('runs one module script, the pressed state, with no live region and no network call', () => {
      const scripts = cardAll('script').filter((script) => attribute(script, 'type') !== 'application/ld+json');
      expect(scripts.map((script) => attribute(script, 'type'))).toEqual(['module']);
      const code = textContent(scripts[0]!);
      expect(code).toContain('touchstart');
      for (const api of NETWORK_APIS) expect(code, `the script uses ${api}`).not.toMatch(api);
      expect(card.html).not.toContain('aria-live');
      expect(connectSrcOf(card.html)).toBe("connect-src 'none'");
    });
  });

  describe('no opening hours (AC4)', () => {
    const hoursWording: RegExp[] = [
      /\bhours?\b/i,
      /\bopen(ing)?\b/i,
      /\b24\b/,
      /24\s*\/\s*7/,
      /\b7 days\b/i,
      /day and night/i,
      /\bclock\b/i,
      /\b\d{1,2}:\d{2}\b/,
      /\b(AM|PM)\b/,
    ];

    it('says nothing about hours, being open or the time in the visible page, the title or the description', () => {
      const texts = { page: text(cardOne('body')), title: text(cardOne('title')), description: meta('description') ?? '' };
      for (const [where, value] of Object.entries(texts)) {
        for (const pattern of hoursWording) expect(value, `${where} matches ${pattern}`).not.toMatch(pattern);
      }
    });

    it('has no opening hours in the JSON-LD', () => {
      expect(jsonLd()).not.toHaveProperty('openingHoursSpecification');
      expect(jsonLd()).not.toHaveProperty('openingHours');
      expect(textContent(cardOne('script[type="application/ld+json"]'))).not.toMatch(/opening|hours|dayOfWeek|opens|closes/i);
    });

    it('has no time element and no clock or sizer markup', () => {
      expect(cardAll('time')).toHaveLength(0);
      expect(cardAll('[datetime]')).toHaveLength(0);
      expect(card.html).not.toMatch(/clock|sizer|row-hours|data-time-zone|data-locality|data-always-open/i);
      expect(card.html).not.toMatch(/DateTimeFormat|timeZone|toLocaleTimeString|visibilitychange/);
    });
  });

  describe('stylesheet', () => {
    /** The body of the first @media block with this condition. */
    const mediaBlock = (condition: string): string => {
      const start = css.indexOf(`@media ${condition}{`);
      if (start < 0) throw new Error(`No @media ${condition} block`);
      let depth = 0;
      for (let i = css.indexOf('{', start); i < css.length; i++) {
        if (css[i] === '{') depth++;
        if (css[i] === '}' && --depth === 0) return css.slice(css.indexOf('{', start) + 1, i);
      }
      throw new Error(`Unclosed @media ${condition} block`);
    };

    it('is one inlined style element and no stylesheet link', () => {
      expect(cardAll('style')).toHaveLength(1);
      expect(cardAll('link[rel="stylesheet"]')).toHaveLength(0);
    });

    it('only shrinks the arrows below 40rem', () => {
      expect(mediaBlock('(width<40rem)')).toBe(':root{--arrow:calc(var(--module) * .6)}');
    });

    it('declares the three inks and the three white alphas of DESIGN.md "Three Inks" in one :root rule', () => {
      /** A color as [red, green, blue, alpha], from any hex form or rgb() the minifier may write. */
      const rgba = (value: string): number[] => {
        const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(value)?.[1];
        if (hex) {
          const pairs = hex.length <= 4 ? [...hex].map((digit) => digit + digit) : (hex.match(/../g) ?? []);
          const [red, green, blue, alpha = 'ff'] = pairs.map((pair) => pair.toLowerCase());
          return [...[red, green, blue].map((pair) => parseInt(pair!, 16)), Math.round((parseInt(alpha, 16) / 255) * 100) / 100];
        }
        const rgb = /^rgba?\((\d+)[ ,]+(\d+)[ ,]+(\d+)(?:\s*[/,]\s*(\d*\.?\d+))?\)$/i.exec(value);
        if (!rgb) throw new Error(`Not a color: ${value}`);
        return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), Number(rgb[4] ?? 1)];
      };
      const inks = cssRules(css).filter((rule) => rule.prelude === ':root' && /(^|;)--red:/.test(rule.body));
      expect(inks).toHaveLength(1);
      expect(inks[0]!.media).toEqual([]);
      const declared = new Map(declarations(inks[0]!.body));
      const colors = Object.fromEntries(
        ['--black', '--red', '--white', '--white-secondary', '--white-seam', '--white-outline'].map((name) => [name, rgba(declared.get(name) ?? '')]),
      );
      expect(colors).toEqual({
        '--black': [0x0a, 0x0a, 0x0a, 1],
        '--red': [0xc8, 0x10, 0x2e, 1],
        '--white': [0xff, 0xff, 0xff, 1],
        '--white-secondary': [0xff, 0xff, 0xff, 0.72],
        '--white-seam': [0xff, 0xff, 0xff, 0.24],
        '--white-outline': [0xff, 0xff, 0xff, 0.6],
      });
    });

    it('has no clock, sizer or hours-row rules, and none of the full site or the 404 page (AC4)', () => {
      expect(css).not.toMatch(/clock|sizer|row-hours|caption|attr\(/i);
      expect(css).not.toMatch(/\.site-header|\.band|\.lost|\.row-home|archivo/i);
    });

    it('uses every custom property it defines (AC4)', () => {
      const defined = new Set([...css.matchAll(/(?<![\w-])(--[\w-]+):/g)].map((match) => match[1]!));
      expect(defined.size).toBeGreaterThan(0);
      expect([...defined].filter((name) => !css.includes(`var(${name}`))).toEqual([]);
    });

    it('shares the height under the head among the three rows', () => {
      expect(css).toMatch(/\.contact\{[^}]*grid-template-rows:repeat\(3,1fr\)/);
      expect(css).not.toMatch(/subgrid|repeat\(4,/);
    });

    it('draws no seam above the red blade or under it (AC5)', () => {
      expect(css).toMatch(/\.row\{[^}]*border-block-start:1px solid var\(--white-seam\)/);
      // The minifier writes transparent as #0000.
      expect(css).toMatch(/\.row-call,\.row-call\+\.row\{border-block-start-color:(transparent|#0000)\}/);
      expect(css).toMatch(/\.row-call:before\{[^}]*inset:-1px 0 0/);
    });

    it('selects text as the inversion on every blade, never in red (AC5, AC9)', () => {
      const rules = css.match(/[^{}]*::selection\{[^}]*\}/g) ?? [];
      expect(rules).toHaveLength(1);
      const [selector, body = ''] = rules[0]!.split('{');
      expect(selector).toBe('::selection');
      const declarations = Object.fromEntries(
        body
          .replace(/\}$/, '')
          .split(';')
          .map((declaration) => declaration.split(':')),
      ) as Record<string, string>;
      expect(Object.keys(declarations).sort()).toEqual(['background', 'color']);
      expect(declarations['color']).toBe('var(--black)');
      // The minifier writes rgb(255 255 255 / 0.99) as #fffffffc.
      const [, alphaHex] = declarations['background']!.match(/^#ffffff([0-9a-f]{2})$/i) ?? [];
      const alpha = parseInt(alphaHex ?? '', 16) / 255;
      // White just under opaque: WebKit paints an opaque selection ground
      // translucent, and a ground that already carries alpha as given. At 98%
      // or more, every channel is at least 250 over the black face and the red blade.
      expect(alpha).toBeGreaterThanOrEqual(0.98);
      expect(alpha).toBeLessThan(1);
    });

    describe('type sizes (AC7, WCAG 1.4.4)', () => {
      const ROOT_PX = 16;
      // Rendered sizes in CSS px at 390px and at 1440px wide.
      const expected: Record<string, [number, number]> = {
        name: [41.6, 96],
        description: [17.6, 27.2],
        legend: [18.56, 40],
        call: [27.2, 61.92],
      };

      const token = (name: string): [number, number, number, number] => {
        const match = css.match(new RegExp(`--${name}-size:clamp\\(([\\d.]+)rem, ([\\d.]+)rem \\+ ([\\d.]+)vw, ([\\d.]+)rem\\)`));
        if (!match) throw new Error(`--${name}-size is not clamp(rem, rem + vw, rem)`);
        return [match[1], match[2], match[3], match[4]].map(Number) as [number, number, number, number];
      };
      const rendered = (name: string, viewport: number): number => {
        const [min, rem, vw, max] = token(name);
        return Math.min(Math.max(min * ROOT_PX, rem * ROOT_PX + (vw * viewport) / 100), max * ROOT_PX);
      };

      it('sets every font size through one of the four tokens', () => {
        expect(new Set(css.match(/font-size:[^;}]+/g))).toEqual(new Set(Object.keys(expected).map((name) => `font-size:var(--${name}-size)`)));
      });

      it.each(Object.keys(expected))('--%s-size grows with zoom and keeps its size at 390px and 1440px', (name) => {
        const [, rem, vw] = token(name);
        expect(rem).toBeGreaterThan(0);
        expect(vw).toBeGreaterThan(0);
        expect(rendered(name, 390)).toBeCloseTo(expected[name]![0], 2);
        expect(rendered(name, 1440)).toBeCloseTo(expected[name]![1], 2);
        // A 1280px window at 200 percent zoom is a 640px viewport at twice the
        // device pixels: the text must come out physically larger.
        expect(rendered(name, 640) * 2).toBeGreaterThan(rendered(name, 1280));
      });
    });
  });

  describe('head (AC11)', () => {
    it('has the charset, viewport, title and description', () => {
      expect(cardAll('meta[charset]')).toHaveLength(1);
      expect(meta('viewport')).toBe('width=device-width, initial-scale=1, viewport-fit=cover');
      expect(text(cardOne('title'))).toBe('MSP Fleet Service | Vehicle repair in Bloomington, MN');
      expect(meta('description')).toBe('MSP Fleet Service repairs shuttle vans and other vehicles in Bloomington, Minnesota.');
    });

    it('asks search engines, with one robots meta right after the title, not to list it and not to follow its links', () => {
      // The site is not published until the owner says so, in either environment.
      expect(cardAll('meta[name="robots"]').map((node) => attribute(node, 'content'))).toEqual(['noindex, nofollow']);
      const head = elements(cardOne('head'));
      const title = head.findIndex((node) => node.name === 'title');
      expect(attribute(head[title + 1]!, 'name')).toBe('robots');
    });

    it('has the theme color, the dark color scheme and the SVG favicon', () => {
      expect(meta('theme-color')).toBe('#0A0A0A');
      expect(meta('color-scheme')).toBe('dark');
      expect(cardOne('link[rel="icon"]').attributes).toMatchObject({ href: '/favicon.svg', type: 'image/svg+xml' });
    });

    it('has one canonical link, the page on the site set in astro.config.mjs', () => {
      const links = cardAll('link[rel="canonical"]');
      expect(links.map((link) => attribute(link, 'href'))).toEqual([`https://${env.siteDomain}/`]);
      expect(attribute(links[0]!, 'href')).toBe(new URL('/', config.site).href);
    });

    it('has no Open Graph tags', () => {
      expect(cardAll('meta[property]')).toHaveLength(0);
    });

    it('prints the AutoRepair JSON-LD without hours, its url the canonical link, the less-than sign escaped', () => {
      const scripts = cardAll('script[type="application/ld+json"]');
      expect(scripts).toHaveLength(1);
      expect(textContent(scripts[0]!)).not.toContain('<');
      expect(jsonLd()).toEqual({
        '@context': 'https://schema.org',
        '@type': 'AutoRepair',
        name: 'MSP Fleet Service',
        description: 'Repair for shuttle vans and other vehicles.',
        url: `https://${env.siteDomain}/`,
        telephone: '+16513840011',
        email: 'service@mspfleetservice.com',
        address: {
          '@type': 'PostalAddress',
          streetAddress: '7837 12th Ave S',
          addressLocality: 'Bloomington',
          addressRegion: 'MN',
          postalCode: '55425',
          addressCountry: 'US',
        },
      });
      expect(jsonLd()['url']).toBe(attribute(cardOne('link[rel="canonical"]'), 'href'));
    });

    it('preloads the two Hind files the stylesheet uses, which are the only files in _astro/', () => {
      const preloads = cardAll('link[rel="preload"]');
      expect(preloads).toHaveLength(2);
      for (const link of preloads) {
        expect(link.attributes).toMatchObject({ as: 'font', type: 'font/woff2' });
        expect('crossorigin' in link.attributes).toBe(true);
        expect(css).toContain(`url(${attribute(link, 'href')})`);
      }
      const hrefs = preloads.map((link) => attribute(link, 'href'));
      expect(hrefs.map((href) => href?.replace(/\.[\w-]+\.woff2$/, '.woff2'))).toEqual([
        '/_astro/hind-latin-500-normal.woff2',
        '/_astro/hind-latin-600-normal.woff2',
      ]);
      expect(readdirSync(join(inject('cardDistDir'), '_astro')).map((name) => `/_astro/${name}`).sort()).toEqual([...hrefs].sort());
    });

    it('requests nothing from another origin', () => {
      // The canonical link names the page; the browser does not fetch it.
      const fetched = cardAll('link[href]').filter((node) => attribute(node, 'rel') !== 'canonical');
      const sources = [...cardAll('[src]').map((node) => attribute(node, 'src')), ...fetched.map((node) => attribute(node, 'href'))];
      expect(sources.length).toBeGreaterThan(0);
      for (const source of sources) expect(source).toMatch(/^\/(?!\/)/);
    });
  });
});

describe("each design's own words: the card's never in the full site's build, the full site's never in the card's", () => {
  /** Every text file of a build, its entities decoded and its white space, no-break spaces included, collapsed. */
  const textFiles = (dir: string, under = dir): [string, string][] =>
    readdirSync(under, { withFileTypes: true }).flatMap((entry): [string, string][] => {
      const path = join(under, entry.name);
      if (entry.isDirectory()) return textFiles(dir, path);
      return /\.(html|txt|svg)$/.test(entry.name) ? [[path.slice(dir.length + 1), squash(decode(readFileSync(path, 'utf8')))]] : [];
    });
  const offenders = (dir: string, words: readonly string[]): string[] =>
    textFiles(dir).flatMap(([file, content]) => words.filter((phrase) => content.includes(squash(phrase))).map((phrase) => `${file}: ${phrase}`));

  it("keeps the card's description and what it says the shop repairs out of the full site and the options build", () => {
    const words = [cardWords.description, cardWords.serves];
    for (const dir of [inject('fullSiteDistDir'), inject('optionsDistDir')]) {
      expect(textFiles(dir).map(([file]) => file)).toEqual(expect.arrayContaining(['index.html', '404.html']));
      expect(offenders(dir, words), dir).toEqual([]);
    }
    expect(offenders(inject('cardDistDir'), words)).toEqual([`index.html: ${cardWords.description}`, `index.html: ${cardWords.serves}`]);
  });

  it("keeps the full site's description, specialty, area, headline and lede out of the card's pages", () => {
    const fullSite = [business.description, business.specialty, business.area, business.headline, business.lede];
    expect(textFiles(inject('cardDistDir')).map(([file]) => file)).toEqual(expect.arrayContaining(['index.html', '404.html']));
    expect(offenders(inject('cardDistDir'), fullSite)).toEqual([]);
    expect(offenders(inject('fullSiteDistDir'), fullSite).length).toBeGreaterThan(0);
  });
});
