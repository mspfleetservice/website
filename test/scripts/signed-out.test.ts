// @vitest-environment happy-dom
/** @vitest-environment-options { "url": "https://portal.shop.example/signed-out/" } */
/**
 * src/scripts/signed-out.ts under happy-dom (section 6.7), on the signed-out
 * page of each app in its own shell, with no Sign out: the heading says the
 * sign-in did not finish only with ?error=signin, in the same words in both
 * apps; each page keeps its own link to its own app's root and none to the
 * other app; and the page makes no request.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FetchLike } from '../../src/scripts/api';
import { initSignedOut } from '../../src/scripts/signed-out';

/** The sidebar of a signed-out page (section 6.2): the shop's name and the help entry only. */
const nav = (label: string): string => `
  <button id="menu-open" type="button">Menu</button>
  <nav id="app-nav" aria-label="Juniper Repair ${label} app">
    <button id="menu-close" type="button">Close menu</button>
    <a href="/">Juniper Repair</a>
    <ul><li><a href="tel:+15550100100"><svg aria-hidden="true"></svg><span>Call (555) 010-0100</span></a></li></ul>
  </nav>`;

/** The signed-out page of each app, with its own link (section 6.7). */
const PAGES = {
  portal: { label: 'customer', link: 'Sign in to see your receipts' },
  admin: { label: 'admin', link: 'Sign in again' },
} as const;

const page = (app: keyof typeof PAGES): string => `${nav(PAGES[app].label)}
  <main id="main" data-api-origin="https://api.shop.example">
    <section class="band"><div class="wrap">
      <h1 id="heading" class="section-title">You are signed out.</h1>
      <div id="status" role="status"></div>
      <div id="alert" role="alert"></div>
      <p><a class="text-link" href="/">${PAGES[app].link}</a></p>
    </div></section>
  </main>`;

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

const noFetch: FetchLike = () => Promise.reject(new Error('The page makes no request.'));

function run(search: string, app: keyof typeof PAGES = 'portal', fetchImpl: FetchLike = noFetch): string | null | undefined {
  document.body.innerHTML = page(app);
  initSignedOut(document, { location: { search } }, fetchImpl);
  return document.getElementById('heading')?.textContent;
}

describe('initSignedOut', () => {
  for (const app of ['portal', 'admin'] as const) {
    describe(`on the ${app} app's page`, () => {
      it('says the sign-in did not finish with ?error=signin', () => {
        expect(run('?error=signin', app)).toBe('Sign-in did not finish. Try again.');
        expect(run('?from=portal&error=signin', app)).toBe('Sign-in did not finish. Try again.');
      });

      it('keeps "You are signed out." otherwise', () => {
        for (const search of ['', '?', '?error=file', '?error=SIGNIN', '?error=signin2', '?errors=signin']) {
          expect(run(search, app), search).toBe('You are signed out.');
        }
      });

      it("keeps the page's own link to its app's root, and adds no link and no Sign out", () => {
        for (const search of ['', '?error=signin']) {
          run(search, app);
          const links = [...document.querySelectorAll('#main a')];
          expect(links.map((link) => [link.getAttribute('href'), link.textContent])).toEqual([['/', PAGES[app].link]]);
          expect(document.querySelectorAll('a')).toHaveLength(3);
          expect(document.getElementById('sign-out')).toBeNull();
          expect(document.getElementById('session')).toBeNull();
          expect([document.getElementById('status')?.textContent, document.getElementById('alert')?.textContent]).toEqual(['', '']);
        }
      });
    });
  }

  it('makes no request, with the fetch it is given or the global one', () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const given = vi.fn<FetchLike>();
    for (const app of ['portal', 'admin'] as const) {
      for (const search of ['', '?error=signin']) run(search, app, given);
    }
    expect(given).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('throws for a page without the heading hook when it has to change it', () => {
    document.body.innerHTML = '<main id="main"><h1>You are signed out.</h1></main>';
    expect(() => initSignedOut(document, { location: { search: '' } }, noFetch)).not.toThrow();
    expect(() => initSignedOut(document, { location: { search: '?error=signin' } }, noFetch)).toThrow('The page has no #heading.');
  });
});
