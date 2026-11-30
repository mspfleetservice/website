// @vitest-environment happy-dom
/**
 * src/scripts/pressed.ts under happy-dom, on the card's markup: every link
 * row, and only a link row, gets one passive touchstart listener, which does
 * nothing, so that Safari on iOS shows the rows' :active state.
 */
import { afterEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { initPressed } from '../../src/scripts/pressed';

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

/** Renders the markup and spies on addEventListener of every element in it, and of the document. */
function render(markup: string): Map<EventTarget, MockInstance> {
  document.body.innerHTML = markup;
  const targets: EventTarget[] = [document, document.body, ...document.body.querySelectorAll('*')];
  return new Map(targets.map((target) => [target, vi.spyOn(target, 'addEventListener')]));
}

const CARD = `
  <header class="head"><h1 class="name">Example Garage</h1><a class="brand" href="/">Home</a></header>
  <main class="sign">
    <address class="contact">
      <a class="row row-call tel" href="tel:+15550100">Call</a>
      <a class="row" href="https://maps.example/">Directions</a>
      <div class="row">Not a link</div>
      <a class="row" href="mailto:desk@garage.example">Email</a>
    </address>
  </main>`;

describe('initPressed', () => {
  it('adds one passive touchstart listener to each link row and to nothing else', () => {
    const spies = render(CARD);
    initPressed(document);
    const rows = [...document.querySelectorAll('a.row')];
    expect(rows).toHaveLength(3);
    const listeners = new Set<unknown>();
    for (const [target, spy] of spies) {
      if (!rows.includes(target as Element)) {
        expect(spy, (target as Element).outerHTML ?? 'document').not.toHaveBeenCalled();
        continue;
      }
      expect(spy).toHaveBeenCalledTimes(1);
      const [type, listener, options] = spy.mock.calls[0]!;
      expect(type).toBe('touchstart');
      expect(options).toEqual({ passive: true });
      listeners.add(listener);
    }
    // One function for every row.
    expect(listeners.size).toBe(1);
  });

  it('leaves the touch alone: the listener does nothing and returns nothing', () => {
    const spies = render(CARD);
    initPressed(document);
    const row = document.querySelector('a.row')!;
    const listener = spies.get(row)!.mock.calls[0]![1] as () => unknown;
    expect(listener()).toBeUndefined();
    const touch = new Event('touchstart', { cancelable: true });
    row.dispatchEvent(touch);
    expect(touch.defaultPrevented).toBe(false);
  });

  it('does nothing on a page with no link row', () => {
    const spies = render('<main><a href="/">Home</a><p class="row">Text</p></main>');
    initPressed(document);
    for (const spy of spies.values()) expect(spy).not.toHaveBeenCalled();
  });
});
