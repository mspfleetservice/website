// @vitest-environment happy-dom
/** @vitest-environment-options { "url": "https://shop.example/signed-out/" } */
/**
 * src/scripts/signed-out.ts under happy-dom (section 6.7): the heading says
 * the sign-in did not finish only with ?error=signin, and the page makes no
 * request.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FetchLike } from '../../src/scripts/api';
import { initSignedOut } from '../../src/scripts/signed-out';

const PAGE = `
  <main id="main">
    <section class="band"><div class="wrap">
      <h1 id="heading" class="section-title">You are signed out.</h1>
      <p><a class="text-link" href="/portal/">Sign in to see your receipts</a></p>
      <p><a class="text-link" href="/admin/">Shop staff sign in</a></p>
    </div></section>
  </main>`;

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

const noFetch: FetchLike = () => Promise.reject(new Error('The page makes no request.'));

function run(search: string, fetchImpl: FetchLike = noFetch): string | null | undefined {
  document.body.innerHTML = PAGE;
  initSignedOut(document, { location: { search } }, fetchImpl);
  return document.getElementById('heading')?.textContent;
}

describe('initSignedOut', () => {
  it('says the sign-in did not finish with ?error=signin', () => {
    expect(run('?error=signin')).toBe('Sign-in did not finish. Try again.');
    expect(run('?from=portal&error=signin')).toBe('Sign-in did not finish. Try again.');
  });

  it('keeps "You are signed out." otherwise', () => {
    for (const search of ['', '?', '?error=file', '?error=SIGNIN', '?error=signin2', '?errors=signin']) {
      expect(run(search), search).toBe('You are signed out.');
    }
  });

  it('makes no request, with the fetch it is given or the global one', () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const given = vi.fn<FetchLike>();
    for (const search of ['', '?error=signin']) run(search, given);
    expect(given).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('throws for a page without the heading hook when it has to change it', () => {
    document.body.innerHTML = '<main id="main"><h1>You are signed out.</h1></main>';
    expect(() => initSignedOut(document, { location: { search: '' } }, noFetch)).not.toThrow();
    expect(() => initSignedOut(document, { location: { search: '?error=signin' } }, noFetch)).toThrow('The page has no #heading.');
  });
});
