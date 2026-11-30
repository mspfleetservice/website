/**
 * Reads public/robots.txt, the site's robots.txt, the way RFC 9309 says a
 * crawler reads it (https://www.rfc-editor.org/rfc/rfc9309), and checks that
 * it lets the search crawlers that obey noindex fetch every page, so they
 * read the noindex of the pages and leave the site out of their results, and
 * asks every other crawler to fetch nothing:
 * - "#" starts a comment that runs to the end of the line (section 2.2);
 * - a group is one or more user-agent lines followed by its rules; field
 *   names and the product token are matched without regard to case (section
 *   2.2.1);
 * - a crawler obeys the groups that name its product token, combined, and
 *   the "*" group only when no group names it (section 2.2.1), as Google
 *   documents for its crawlers
 *   (https://developers.google.com/search/docs/crawling-indexing/robots/robots_txt);
 * - a Google crawler may answer to more than one product token, and "you need
 *   to match only one crawler token for a rule to apply"
 *   (https://developers.google.com/crawling/docs/crawlers-fetchers/google-common-crawlers):
 *   its tokens are read most specific first, and the first one that a group
 *   names decides, as googlebot-news follows its own group before the
 *   googlebot group in Google's robots.txt examples;
 * - of the rules that match a path, the longest wins, and Allow wins a tie
 *   (section 2.2.2); with no rule that matches, the path may be fetched.
 * The named crawlers are those whose vendors document both their robots.txt
 * product token and that they obey noindex: Googlebot
 * (https://developers.google.com/crawling/docs/crawlers-fetchers/google-common-crawlers,
 * https://developers.google.com/search/docs/crawling-indexing/block-indexing),
 * Bingbot
 * (https://www.bing.com/webmasters/help/which-crawlers-does-bing-use-8c184ec0,
 * https://www.bing.com/webmasters/help/block-urls-from-bing-264e560a)
 * and Applebot (https://support.apple.com/en-us/119829).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('..', import.meta.url));
const text = readFileSync(join(root, 'public', 'robots.txt'), 'utf8');

/** The crawlers allowed every page, by the product token their vendors give. */
const NAMED = ['Googlebot', 'Bingbot', 'Applebot'];

/**
 * Google crawlers that also answer to the Googlebot token, with their tokens as
 * Google's common crawlers page lists them: each follows the Googlebot group.
 */
const SHARED = [
  ['Google-InspectionTool', 'Googlebot'],
  ['Googlebot-Image', 'Googlebot'],
  ['Googlebot-Video', 'Googlebot'],
  ['Googlebot-News', 'Googlebot'],
];

/**
 * Crawlers the file names nowhere: each falls to the "*" group. Storebot-Google
 * has that one token, and Google's robots.txt page has it follow the "*" group.
 */
const OTHERS = ['GPTBot', 'CCBot', 'ia_archiver', 'archive.org_bot', 'Storebot-Google', 'Some-Other-Crawler'];

/** Paths of the site: the home page, the 404 page, a hashed file and the icon. */
const PATHS = ['/', '/index.html', '/404.html', '/_astro/site.a1b2c3.css', '/favicon.svg', '/no-such-page/'];

interface Rule {
  readonly allow: boolean;
  readonly path: string;
}

interface Group {
  readonly agents: readonly string[];
  readonly rules: readonly Rule[];
}

interface Robots {
  readonly groups: readonly Group[];
  /** Every line that is neither a user-agent line nor a rule, such as a Sitemap line, as written. */
  readonly other: readonly string[];
}

/** Parses a robots.txt into its groups, as section 2.2 of RFC 9309 reads it. */
function parse(file: string): Robots {
  const groups: { agents: string[]; rules: Rule[] }[] = [];
  const other: string[] = [];
  for (const raw of file.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    if (line === '') continue;
    const colon = line.indexOf(':');
    const field = colon < 0 ? '' : line.slice(0, colon).trim().toLowerCase();
    const value = colon < 0 ? '' : line.slice(colon + 1).trim();
    if (field === 'user-agent') {
      const last = groups.at(-1);
      // A user-agent line right after another opens no new group.
      if (last && last.rules.length === 0) last.agents.push(value.toLowerCase());
      else groups.push({ agents: [value.toLowerCase()], rules: [] });
    } else if ((field === 'allow' || field === 'disallow') && groups.length > 0) {
      groups.at(-1)!.rules.push({ allow: field === 'allow', path: value });
    } else {
      other.push(raw);
    }
  }
  return { groups, other };
}

/**
 * The rules a crawler obeys, given its product token or its tokens most specific
 * first: those of the groups that name the first token any group names, or of
 * the "*" group when no group names any of them.
 */
function rulesFor(robots: Robots, tokens: string | readonly string[]): readonly Rule[] {
  for (const token of [tokens].flat()) {
    const own = robots.groups.filter((group) => group.agents.includes(token.toLowerCase()));
    if (own.length > 0) return own.flatMap((group) => group.rules);
  }
  return robots.groups.filter((group) => group.agents.includes('*')).flatMap((group) => group.rules);
}

/** Whether a crawler may fetch a path: the longest matching rule decides, Allow on a tie, and no rule allows. */
function mayFetch(robots: Robots, tokens: string | readonly string[], path: string): boolean {
  const matching = rulesFor(robots, tokens).filter((rule) => rule.path !== '' && path.startsWith(rule.path));
  if (matching.length === 0) return true;
  const longest = Math.max(...matching.map((rule) => rule.path.length));
  return matching.some((rule) => rule.path.length === longest && rule.allow);
}

const robots = parse(text);

describe('public/robots.txt', () => {
  it('opens with its reason in two comment lines, in plain ASCII', () => {
    const lines = text.split('\n');
    expect(lines.slice(0, 2).every((line) => line.startsWith('# '))).toBe(true);
    expect(lines.slice(2).some((line) => line.includes('#'))).toBe(false);
    expect(text).toMatch(/^[\x20-\x7e\n]*$/);
    expect(text.endsWith('\n')).toBe(true);
  });

  it('holds two groups: the named search crawlers with Allow: /, and every other crawler with Disallow: /', () => {
    expect(robots.groups).toEqual([
      { agents: NAMED.map((token) => token.toLowerCase()), rules: [{ allow: true, path: '/' }] },
      { agents: ['*'], rules: [{ allow: false, path: '/' }] },
    ]);
  });

  it('has no Sitemap line, and no line besides its groups', () => {
    expect(robots.other).toEqual([]);
    expect(text).not.toMatch(/sitemap/i);
  });

  it('lets each named crawler fetch every page, in any letter case', () => {
    for (const token of NAMED.flatMap((name) => [name, name.toLowerCase(), name.toUpperCase()])) {
      for (const path of PATHS) expect(mayFetch(robots, token, path), `${token} ${path}`).toBe(true);
    }
  });

  it('lets the Google crawlers that also answer to Googlebot fetch every page, through the Googlebot group', () => {
    for (const tokens of SHARED) {
      expect(rulesFor(robots, tokens)).toEqual(rulesFor(robots, 'Googlebot'));
      for (const path of PATHS) expect(mayFetch(robots, tokens, path), `${tokens[0]} ${path}`).toBe(true);
    }
  });

  it('asks every other crawler to fetch nothing', () => {
    for (const token of OTHERS) {
      for (const path of PATHS) expect(mayFetch(robots, token, path), `${token} ${path}`).toBe(false);
    }
  });
});

describe('the reading of a robots.txt', () => {
  it('lets a crawler fetch everything when no group names it and there is no "*" group', () => {
    const only = parse('User-agent: Googlebot\nDisallow: /\n');
    expect(mayFetch(only, 'Bingbot', '/')).toBe(true);
    expect(mayFetch(only, 'googlebot', '/')).toBe(false);
  });

  it('combines the groups that name a crawler, and ignores the "*" group for it', () => {
    const split = parse('user-agent: Bingbot\nDisallow: /a/\n\nUser-agent: *\nAllow: /\n\nUSER-AGENT: bingbot\nDisallow: /b/ # a comment\n');
    expect(rulesFor(split, 'Bingbot')).toEqual([
      { allow: false, path: '/a/' },
      { allow: false, path: '/b/' },
    ]);
    expect(mayFetch(split, 'Bingbot', '/c/')).toBe(true);
    expect(mayFetch(split, 'Bingbot', '/b/page')).toBe(false);
    expect(mayFetch(split, 'Other', '/b/page')).toBe(true);
  });

  it('follows the group of the most specific token a crawler answers to, as in Google\'s robots.txt example', () => {
    const google = parse('user-agent: googlebot-news\nDisallow: /\n\nuser-agent: *\nAllow: /\n\nuser-agent: googlebot\nDisallow: /private/\n');
    expect(mayFetch(google, ['Googlebot-News', 'Googlebot'], '/news/')).toBe(false);
    expect(mayFetch(google, ['Google-InspectionTool', 'Googlebot'], '/news/')).toBe(true);
    expect(mayFetch(google, ['Google-InspectionTool', 'Googlebot'], '/private/page')).toBe(false);
    expect(mayFetch(google, 'Googlebot', '/private/page')).toBe(false);
    expect(mayFetch(google, 'Storebot-Google', '/private/page')).toBe(true);
    expect(mayFetch(google, [], '/private/page')).toBe(true);
  });

  it('lets the longest rule win, Allow on a tie, and reads an empty rule as matching nothing', () => {
    const rules = parse('User-agent: *\nDisallow: /\nAllow: /open/\nDisallow: /open/shut/\nAllow: /tie\nDisallow: /tie\nDisallow:\n');
    expect(mayFetch(rules, 'Any', '/')).toBe(false);
    expect(mayFetch(rules, 'Any', '/open/page')).toBe(true);
    expect(mayFetch(rules, 'Any', '/open/shut/page')).toBe(false);
    expect(mayFetch(rules, 'Any', '/tie')).toBe(true);
    expect(mayFetch(parse('User-agent: *\nDisallow:\n'), 'Any', '/')).toBe(true);
  });

  it('keeps every other line, a Sitemap line, a line without a colon or a rule before any group', () => {
    const odd = parse('Disallow: /early/\nSitemap: https://example.com/sitemap.xml\nno colon here\nUser-agent: *\nDisallow: /\n');
    expect(odd.other).toEqual(['Disallow: /early/', 'Sitemap: https://example.com/sitemap.xml', 'no colon here']);
    expect(odd.groups).toEqual([{ agents: ['*'], rules: [{ allow: false, path: '/' }] }]);
  });

  it('opens a new group at a user-agent line that follows a rule', () => {
    expect(parse('User-agent: a\nUser-agent: b\nAllow: /\nUser-agent: c\nDisallow: /\n').groups).toEqual([
      { agents: ['a', 'b'], rules: [{ allow: true, path: '/' }] },
      { agents: ['c'], rules: [{ allow: false, path: '/' }] },
    ]);
  });
});
