/**
 * The static files of the two apps (sections 6.1 and 9.1 of the portal
 * specification, D32): public-app/ holds the shop's icon and a robots.txt,
 * and each app's build carries them. The icon is the site's own, byte for
 * byte, so the mark has one look; robots.txt lets crawlers read every page,
 * because a crawler must read a page to see its noindex.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, inject, it } from 'vitest';

const root = fileURLToPath(new URL('..', import.meta.url));
const APPS = ['portal', 'admin'] as const;
const ROBOTS = 'User-agent: *\nAllow: /\n';

let dirs: Record<(typeof APPS)[number], string>;

beforeAll(() => {
  const built = inject('appDistDirs');
  dirs = { portal: built.portal, admin: built.admin };
});

describe('public-app/ (section 6.1)', () => {
  it('holds only the icon and robots.txt', () => {
    expect(readdirSync(join(root, 'public-app')).sort()).toEqual(['favicon.svg', 'robots.txt']);
  });
});

describe("the apps' built static files (section 9.1, D32)", () => {
  it("carry the site's favicon.svg, byte for byte", () => {
    const mark = readFileSync(join(root, 'public', 'favicon.svg'));
    expect(mark.length).toBeGreaterThan(0);
    for (const app of APPS) expect(readFileSync(join(dirs[app], 'favicon.svg')).equals(mark), app).toBe(true);
  });

  it('carry a robots.txt that allows the whole app, in two lines', () => {
    for (const app of APPS) expect(readFileSync(join(dirs[app], 'robots.txt'), 'utf8'), app).toBe(ROBOTS);
  });
});
