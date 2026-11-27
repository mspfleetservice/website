/**
 * Checks the built page (test/global-setup.ts builds it): its five items and
 * nothing else, nothing about opening hours, its links, its landmarks, its
 * stylesheet and its head, whose canonical link and structured data url come
 * from the site set in astro.config.mjs.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, inject, it } from 'vitest';
import { COMMENT_NODE, ELEMENT_NODE, TEXT_NODE, parse, type ElementNode } from 'ultrahtml';
import { querySelector, querySelectorAll } from 'ultrahtml/selector';
import config from '../astro.config.mjs';
import { business } from '../src/data/business';

type AnyNode = ReturnType<typeof parse>;

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ' };

function decode(text: string): string {
  return text.replace(/&(#?\w+);/g, (match, name: string) => ENTITIES[name] ?? match);
}

function isHidden(node: ElementNode): boolean {
  return (node.attributes['class'] ?? '').split(/\s+/).includes('visually-hidden');
}

/**
 * The text of a node; visibleOnly leaves out visually hidden text. Scripts
 * and styles carry no text. Element boundaries count as spaces, since every
 * element on the page that holds text is a block or a whole word, except
 * wbr, which only marks where the email may break.
 */
function textOf(node: AnyNode, visibleOnly: boolean): string {
  if (node.type === TEXT_NODE) return decode(node.value);
  if (node.type === COMMENT_NODE) return '';
  if (node.type === ELEMENT_NODE) {
    if (['script', 'style', 'template', 'head'].includes(node.name)) return '';
    if (visibleOnly && isHidden(node)) return '';
    if (node.name === 'wbr') return '';
  }
  const inner = (node.children ?? []).map((child: AnyNode) => textOf(child, visibleOnly)).join('');
  return node.type === ELEMENT_NODE ? ` ${inner} ` : inner;
}

const attribute = (node: ElementNode, name: string): string | undefined => {
  const value = node.attributes[name];
  return value === undefined ? undefined : decode(value);
};

function squash(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

let html = '';
let document: AnyNode;

beforeAll(() => {
  html = readFileSync(join(inject('distDir'), 'index.html'), 'utf8');
  document = parse(html);
});

const one = (selector: string): ElementNode => {
  const node = querySelector(document, selector) as ElementNode | undefined;
  if (!node) throw new Error(`No element matches ${selector}`);
  return node;
};
const all = (selector: string): ElementNode[] => querySelectorAll(document, selector) as ElementNode[];

describe('content (AC1)', () => {
  it('shows exactly the five items, in order', () => {
    expect(squash(textOf(one('body'), true))).toBe(
      [
        'MSP Fleet Service',
        'Repair for shuttle vans and other vehicles.',
        'Call (651) 384-0011',
        '7837 12th Ave S, Bloomington, MN 55425',
        'service@mspfleetservice.com',
      ].join(' '),
    );
  });

  it('has one h1, the name, shown once', () => {
    const headings = all('h1');
    expect(headings).toHaveLength(1);
    expect(squash(textOf(headings[0]!, true))).toBe('MSP Fleet Service');
    expect(squash(textOf(one('body'), true)).split('MSP Fleet Service')).toHaveLength(2);
    expect(all('h2, h3, h4, h5, h6')).toHaveLength(0);
  });

  it('has no navigation, footer, images or other additions', () => {
    for (const selector of ['nav', 'footer', 'aside', 'img', 'picture', 'video', 'iframe', 'form', 'canvas', 'object', 'embed']) {
      expect(all(selector), selector).toHaveLength(0);
    }
    expect(all('a[download]')).toHaveLength(0);
    expect(html).not.toContain('LLC');
  });

  it('carries no phone number but the business one', () => {
    const shown = html.match(/\(?\b\d{3}\)?[\s.-]?\d{3}[.-]\d{4}\b/g) ?? [];
    const e164 = html.match(/\+1\d{10}\b/g) ?? [];
    expect(shown.length).toBeGreaterThan(0);
    expect(new Set(shown)).toEqual(new Set([business.phone.display]));
    expect(new Set(e164)).toEqual(new Set([business.phone.e164]));
  });
});

describe('links (AC3, AC7)', () => {
  it('has the three contact links in order, inside one address element', () => {
    const links = all('a');
    expect(links.map((link) => attribute(link, 'href'))).toEqual([
      'tel:+16513840011',
      'https://www.google.com/maps/dir/?api=1&destination=7837+12th+Ave+S%2C+Bloomington%2C+MN+55425',
      'mailto:service@mspfleetservice.com',
    ]);
    expect(all('address')).toHaveLength(1);
    expect(all('address a')).toHaveLength(3);
  });

  it('names each link with its visible text contained', () => {
    const names = all('a').map((link) => squash(textOf(link, false)));
    expect(names).toEqual([
      'Call (651) 384-0011',
      'Directions to 7837 12th Ave S, Bloomington, MN 55425',
      'Email service@mspfleetservice.com',
    ]);
    all('a').forEach((link, index) => {
      expect(names[index]).toContain(squash(textOf(link, true)));
    });
  });

  it('hides every SVG from assistive technology', () => {
    const svgs = all('svg');
    expect(svgs.length).toBeGreaterThan(0);
    for (const svg of svgs) expect(svg.attributes['aria-hidden']).toBe('true');
  });
});

describe('structure', () => {
  it('is in English with header and main landmarks', () => {
    expect(one('html').attributes['lang']).toBe('en');
    expect(all('header')).toHaveLength(1);
    expect(all('main')).toHaveLength(1);
    expect(all('header h1')).toHaveLength(1);
  });

  it('holds the three link rows only in main, in one address element, Call first', () => {
    const elements = (node: ElementNode): ElementNode[] =>
      (node.children as AnyNode[]).filter((child) => child.type === ELEMENT_NODE) as ElementNode[];
    const [address, ...others] = elements(one('main'));
    expect(address?.name).toBe('address');
    expect(others).toHaveLength(0);
    const rows = elements(address!);
    expect(rows.map((row) => [row.name, row.attributes['class']])).toEqual([
      ['a', 'row row-call'],
      ['a', 'row'],
      ['a', 'row'],
    ]);
    expect(all('main .row')).toHaveLength(3);
  });

  it('runs one module script, the pressed state, with no live region', () => {
    const modules = all('script[type="module"]');
    expect(modules).toHaveLength(1);
    const code = (modules[0]!.children as AnyNode[]).map((child) => child.value as string).join('');
    expect(code).toContain('touchstart');
    expect(html).not.toContain('aria-live');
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

  const jsonLd = (): string =>
    (one('script[type="application/ld+json"]').children as AnyNode[]).map((child) => child.value as string).join('');

  it('says nothing about hours, being open or the time in the visible page, the title or the description', () => {
    const texts = {
      page: squash(textOf(one('body'), false)),
      title: squash(textOf(one('title'), false)),
      description: one('meta[name="description"]').attributes['content'] ?? '',
    };
    for (const [where, text] of Object.entries(texts)) {
      for (const pattern of hoursWording) expect(text, `${where} matches ${pattern}`).not.toMatch(pattern);
    }
  });

  it('has no opening hours in the JSON-LD', () => {
    const data = JSON.parse(jsonLd()) as Record<string, unknown>;
    expect(data).not.toHaveProperty('openingHoursSpecification');
    expect(data).not.toHaveProperty('openingHours');
    expect(jsonLd()).not.toMatch(/opening|hours|dayOfWeek|opens|closes/i);
  });

  it('has no time element and no clock or sizer markup', () => {
    expect(all('time')).toHaveLength(0);
    expect(all('[datetime]')).toHaveLength(0);
    expect(html).not.toMatch(/clock|sizer|row-hours|data-time-zone|data-locality|data-always-open/i);
    expect(html).not.toMatch(/DateTimeFormat|timeZone|toLocaleTimeString|visibilitychange/);
  });
});

describe('stylesheet', () => {
  let css = '';
  beforeAll(() => {
    css = all('style')
      .flatMap((style) => (style.children as AnyNode[]).map((child) => child.value as string))
      .join('');
  });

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

  it('only shrinks the arrows below 40rem', () => {
    expect(mediaBlock('(width<40rem)')).toBe(':root{--arrow:calc(var(--module) * .6)}');
  });

  it('has no clock, sizer or hours-row rules (AC4)', () => {
    expect(css).not.toMatch(/clock|sizer|row-hours|caption|attr\(/i);
  });

  it('uses every custom property it defines (AC4)', () => {
    const defined = new Set([...css.matchAll(/(?<![\w-])(--[\w-]+):/g)].map((match) => match[1]!));
    expect(defined.size).toBeGreaterThan(0);
    const unused = [...defined].filter((name) => !css.includes(`var(${name}`));
    expect(unused).toEqual([]);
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
      const sizes = new Set(css.match(/font-size:[^;}]+/g));
      expect(sizes).toEqual(new Set(Object.keys(expected).map((name) => `font-size:var(--${name}-size)`)));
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
  const meta = (name: string): string | undefined => one(`meta[name="${name}"]`).attributes['content'];
  const jsonLd = (): Record<string, unknown> =>
    JSON.parse(
      (one('script[type="application/ld+json"]').children as AnyNode[]).map((child) => child.value as string).join(''),
    ) as Record<string, unknown>;

  it('has the charset, viewport, title and description', () => {
    expect(all('meta[charset]')).toHaveLength(1);
    expect(meta('viewport')).toBe('width=device-width, initial-scale=1, viewport-fit=cover');
    expect(squash(textOf(one('title'), false))).toBe('MSP Fleet Service | Vehicle repair in Bloomington, MN');
    expect(meta('description')).toBe('MSP Fleet Service repairs shuttle vans and other vehicles in Bloomington, Minnesota.');
  });

  it('has the theme color and an SVG favicon', () => {
    expect(meta('theme-color')).toBe('#0A0A0A');
    const icon = one('link[rel="icon"]');
    expect(icon.attributes['href']).toBe('/favicon.svg');
    expect(icon.attributes['type']).toBe('image/svg+xml');
  });

  it('has one canonical link, the page on the site set in astro.config.mjs', () => {
    expect(config.site).toBe('https://mspfleetservice.com');
    const links = all('link[rel="canonical"]');
    expect(links).toHaveLength(1);
    expect(attribute(links[0]!, 'href')).toBe('https://mspfleetservice.com/');
    expect(attribute(links[0]!, 'href')).toBe(new URL('/', config.site).href);
  });

  it('gives the structured data the same url as the canonical link', () => {
    expect(jsonLd()['url']).toBe('https://mspfleetservice.com/');
    expect(jsonLd()['url']).toBe(attribute(one('link[rel="canonical"]'), 'href'));
  });

  it('has no Open Graph image', () => {
    expect(all('meta[property="og:image"]')).toHaveLength(0);
    expect(all('meta[property^="og:"]')).toHaveLength(0);
  });

  it('prints the AutoRepair JSON-LD with the less-than sign escaped', () => {
    const scripts = all('script[type="application/ld+json"]');
    expect(scripts).toHaveLength(1);
    const text = (scripts[0]!.children as AnyNode[]).map((child) => child.value as string).join('');
    expect(text).not.toContain('<');
    const data = JSON.parse(text) as Record<string, unknown>;
    expect(data['@type']).toBe('AutoRepair');
    expect(data['telephone']).toBe('+16513840011');
    for (const key of ['geo', 'image', 'openingHoursSpecification', 'openingHours']) expect(data).not.toHaveProperty(key);
  });

  it('preloads the two Hind files the stylesheet uses', () => {
    const preloads = all('link[rel="preload"][as="font"]');
    expect(preloads).toHaveLength(2);
    for (const link of preloads) {
      expect(link.attributes['type']).toBe('font/woff2');
      expect(html).toContain(`url(${link.attributes['href']})`);
    }
  });

  it('requests nothing from another origin', () => {
    // The canonical link names the page; the browser does not fetch it.
    const fetched = all('link[href]').filter((node) => node.attributes['rel'] !== 'canonical');
    const sources = [...all('[src]').map((node) => node.attributes['src']), ...fetched.map((node) => node.attributes['href'])];
    expect(sources.length).toBeGreaterThan(0);
    for (const source of sources) expect(source).toMatch(/^\/(?!\/)/);
  });
});
