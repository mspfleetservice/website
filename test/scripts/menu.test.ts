// @vitest-environment happy-dom
/** @vitest-environment-options { "url": "https://shop.example/" } */
/**
 * src/scripts/menu.ts under happy-dom, with a fake window: its media
 * queries, location, history, computed style, animation frame and scrolling.
 * Each test builds a new document with the header, the panel, the sections
 * and the footer menu of the site's layout, and calls initMenu on it. The
 * built pages run the same module in real browsers (section 9.3 of the
 * portal specification).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { initMenu, type MenuWindow } from '../../src/scripts/menu';

const PAGE = `
  <a class="skip-link" href="#main">Skip to main content</a>
  <header class="site-header" data-band="dark">
    <div class="header-bar wrap">
      <a class="brand" href="/">Test Shop</a>
      <nav class="site-nav" aria-label="Main">
        <button class="menu-button" type="button" aria-expanded="false" aria-controls="site-menu"><span class="menu-label">Menu</span></button>
        <div class="site-menu" id="site-menu">
          <ul class="menu-list">
            <li><a href="#vehicles">Vehicles</a></li>
            <li><a href="#services">Services</a></li>
            <li><a href="/other/#vehicles">Other page</a></li>
          </ul>
        </div>
      </nav>
      <a class="header-call" href="tel:+15550100">Call</a>
    </div>
  </header>
  <main id="main">
    <section id="vehicles"><h2>Vehicles</h2></section>
    <section id="services"><h2>Services</h2></section>
    <p><a id="body-link" href="#services">In the text</a></p>
  </main>
  <footer>
    <nav aria-label="Footer"><ul class="footer-menu"><li><a class="text-link" href="#services">Services</a></li></ul></nav>
  </footer>`;

/** A media query whose matches the test sets, and whose change it fires. */
class FakeQuery extends EventTarget {
  matches = false;
  constructor(readonly media: string) {
    super();
  }
  change(matches: boolean): void {
    this.matches = matches;
    this.dispatchEvent(new Event('change'));
  }
}

interface Setup {
  doc: Document;
  win: MenuWindow;
  header: HTMLElement;
  button: HTMLButtonElement;
  menu: HTMLElement;
  wide: FakeQuery;
  reduced: FakeQuery;
  /** The address as the fake location holds it. */
  address: () => string;
  pushState: ReturnType<typeof vi.fn>;
  scrollTo: ReturnType<typeof vi.fn>;
  /** Runs the callbacks waiting for the next animation frame. */
  frame: () => void;
  /** Whether the last click's default action was prevented by the time it reached the document's last listener. */
  prevented: () => boolean | undefined;
  /** Sets the page's scroll position and the computed scroll-padding-top. */
  scroll: { y: number; paddingTop: string };
}

const queries: string[] = [];

function setUp(html = PAGE, start = 'https://shop.example/'): Setup {
  const doc = document.implementation.createHTMLDocument('Test');
  doc.body.innerHTML = html;
  const wide = new FakeQuery('(min-width: 70rem)');
  const reduced = new FakeQuery('(prefers-reduced-motion: reduce)');
  let url = new URL(start);
  const scroll = { y: 0, paddingTop: '' };
  const frames: FrameRequestCallback[] = [];
  const location = {
    get href() {
      return url.href;
    },
    get origin() {
      return url.origin;
    },
    get pathname() {
      return url.pathname;
    },
    get search() {
      return url.search;
    },
  };
  const pushState = vi.fn((_data: unknown, _unused: string, next: string) => {
    url = new URL(next, url);
  });
  const scrollTo = vi.fn();
  const win = {
    matchMedia: (media: string) => {
      queries.push(media);
      return media === wide.media ? wide : reduced;
    },
    location,
    history: { pushState },
    getComputedStyle: (element: Element) => {
      expect(element).toBe(doc.documentElement);
      return { scrollPaddingTop: scroll.paddingTop };
    },
    requestAnimationFrame: (callback: FrameRequestCallback) => frames.push(callback),
    scrollTo,
    get scrollY() {
      return scroll.y;
    },
  } as unknown as MenuWindow;
  initMenu(doc, win);
  // Registered after initMenu, so it runs after the menu's own document listener. It records what
  // the menu did with the click, then prevents the default, so no test navigates.
  let prevented: boolean | undefined;
  doc.addEventListener('click', (event) => {
    prevented = event.defaultPrevented;
    event.preventDefault();
  });
  return {
    doc,
    win,
    // Found by tag and class, so the pages that lack the menu's hooks have them too.
    header: doc.querySelector<HTMLElement>('header')!,
    button: doc.querySelector<HTMLButtonElement>('nav button')!,
    menu: doc.querySelector<HTMLElement>('.site-menu')!,
    wide,
    reduced,
    address: () => url.href,
    pushState,
    scrollTo,
    frame: () => frames.splice(0).forEach((callback) => callback(0)),
    prevented: () => prevented,
    scroll,
  };
}

const click = (target: EventTarget, init: MouseEventInit = {}): void => {
  target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init }));
};

const state = ({ button, menu }: Setup): [string | null, string | undefined] => [button.getAttribute('aria-expanded'), menu.dataset['open']];

const OPEN: [string, string] = ['true', 'true'];
const CLOSED: [string, string] = ['false', 'false'];

afterEach(() => {
  queries.length = 0;
});

describe('the menu button', () => {
  it('asks for the two media queries the stylesheet uses', () => {
    setUp();
    expect(queries).toEqual(['(min-width: 70rem)', '(prefers-reduced-motion: reduce)']);
  });

  it('leaves the panel as the page writes it until the button is pressed', () => {
    const page = setUp();
    expect(state(page)).toEqual(['false', undefined]);
  });

  it('opens and closes the panel, setting aria-expanded and data-open', () => {
    const page = setUp();
    click(page.button);
    expect(state(page)).toEqual(OPEN);
    click(page.button);
    expect(state(page)).toEqual(CLOSED);
  });

  it('closes the panel when a link in it is followed below 70rem', () => {
    const page = setUp();
    click(page.button);
    click(page.doc.querySelector('a[href="/other/#vehicles"]')!);
    expect(state(page)).toEqual(CLOSED);
  });

  it('leaves the panel state alone for a link followed from 70rem', () => {
    const page = setUp();
    click(page.button);
    page.wide.matches = true;
    click(page.doc.querySelector('a[href="/other/#vehicles"]')!);
    expect(state(page)).toEqual(OPEN);
  });

  it('keeps the panel open for a click in it that is not on a link', () => {
    const page = setUp();
    click(page.button);
    click(page.doc.querySelector('.menu-list')!);
    page.doc.querySelector('.menu-list li')!.firstChild!.firstChild!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(state(page)).toEqual(OPEN);
  });

  it('closes the panel on Escape and returns focus to the button', () => {
    const page = setUp();
    click(page.button);
    page.doc.querySelector<HTMLAnchorElement>('a[href="#services"]')!.focus();
    page.doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(state(page)).toEqual(OPEN);
    page.doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(state(page)).toEqual(CLOSED);
    expect(page.doc.activeElement).toBe(page.button);
  });

  it('does nothing on Escape while the panel is closed', () => {
    const page = setUp();
    const link = page.doc.querySelector<HTMLAnchorElement>('#body-link')!;
    link.focus();
    page.doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(state(page)).toEqual(['false', undefined]);
    expect(page.doc.activeElement).toBe(link);
  });

  it('closes the panel when focus leaves the header, and only then', () => {
    const page = setUp();
    const focusOut = (relatedTarget: EventTarget | null): void => {
      page.button.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget }));
    };
    focusOut(page.doc.getElementById('main'));
    expect(state(page)).toEqual(['false', undefined]);
    click(page.button);
    focusOut(page.doc.querySelector('a[href="#vehicles"]'));
    expect(state(page)).toEqual(OPEN);
    focusOut(null);
    expect(state(page)).toEqual(OPEN);
    focusOut(page.doc.getElementById('body-link'));
    expect(state(page)).toEqual(CLOSED);
  });

  it('closes the panel on a click on the dimmed page, which targets the header outside the bar', () => {
    const page = setUp();
    click(page.header);
    expect(state(page)).toEqual(['false', undefined]);
    click(page.button);
    click(page.doc.querySelector('.brand')!);
    expect(state(page)).toEqual(OPEN);
    const text = page.doc.createTextNode(' ');
    page.header.append(text);
    text.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(state(page)).toEqual(OPEN);
    click(page.header);
    expect(state(page)).toEqual(CLOSED);
  });

  it('resets the panel when the page grows to 70rem', () => {
    const page = setUp();
    click(page.button);
    page.wide.change(true);
    expect(state(page)).toEqual(CLOSED);
  });

  it('keeps a closed panel closed when the page grows to 70rem and shrinks again', () => {
    const page = setUp();
    page.wide.change(true);
    expect(state(page)).toEqual(CLOSED);
    page.wide.change(false);
    expect(state(page)).toEqual(CLOSED);
  });

  it.each([
    ['no header', PAGE.replace('class="site-header"', 'class="page-header"')],
    ['no button', PAGE.replace('class="menu-button"', 'class="other-button"')],
    ['no panel', PAGE.replace('id="site-menu"', 'id="other-menu"')],
  ])('leaves the page alone when it has %s', (_, html) => {
    const page = setUp(html);
    expect(queries).toEqual(['(prefers-reduced-motion: reduce)']);
    click(page.button);
    page.doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    click(page.header);
    expect(page.button.getAttribute('aria-expanded')).toBe('false');
    expect(page.doc.querySelector('[data-open]')).toBeNull();
  });
});

describe('a link to a section of the page', () => {
  it('moves to the section after the next frame, below the header, and focuses it', () => {
    const page = setUp();
    page.scroll.y = 1200;
    page.scroll.paddingTop = '96px';
    const section = page.doc.getElementById('services')!;
    section.getBoundingClientRect = () => ({ top: -300 }) as DOMRect;
    click(page.button);
    click(page.doc.querySelector('.menu-list a[href="#services"]')!);
    expect(page.prevented()).toBe(true);
    expect(state(page)).toEqual(CLOSED);
    expect(page.pushState).toHaveBeenCalledExactlyOnceWith(null, '', 'https://shop.example/#services');
    expect(page.address()).toBe('https://shop.example/#services');
    expect(page.doc.activeElement).toBe(section);
    expect(section.getAttribute('tabindex')).toBe('-1');
    expect(page.scrollTo).not.toHaveBeenCalled();
    page.frame();
    expect(page.scrollTo).toHaveBeenCalledExactlyOnceWith({ top: 1200 - 300 - 96, behavior: 'smooth' });
  });

  it('focuses the section without letting the focus scroll the page', () => {
    const page = setUp();
    const section = page.doc.getElementById('vehicles')!;
    const focus = vi.spyOn(section, 'focus');
    click(page.doc.querySelector('.menu-list a[href="#vehicles"]')!);
    expect(focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
  });

  it('takes the tabindex away again when focus leaves the section', () => {
    const page = setUp();
    const section = page.doc.getElementById('vehicles')!;
    click(page.doc.querySelector('.menu-list a[href="#vehicles"]')!);
    expect(section.getAttribute('tabindex')).toBe('-1');
    page.button.focus();
    expect(section.hasAttribute('tabindex')).toBe(false);
  });

  it('jumps without a glide when the visitor asks for reduced motion, and never above the top', () => {
    const page = setUp();
    page.reduced.matches = true;
    page.scroll.y = 0;
    page.scroll.paddingTop = '96px';
    page.doc.getElementById('vehicles')!.getBoundingClientRect = () => ({ top: 40 }) as DOMRect;
    click(page.doc.querySelector('.menu-list a[href="#vehicles"]')!);
    page.frame();
    expect(page.scrollTo).toHaveBeenCalledExactlyOnceWith({ top: 0, behavior: 'auto' });
  });

  it('counts no padding when scroll-padding-top is not a length', () => {
    const page = setUp();
    page.scroll.y = 10;
    page.scroll.paddingTop = 'auto';
    page.doc.getElementById('vehicles')!.getBoundingClientRect = () => ({ top: 500 }) as DOMRect;
    click(page.doc.querySelector('.menu-list a[href="#vehicles"]')!);
    page.frame();
    expect(page.scrollTo).toHaveBeenCalledExactlyOnceWith({ top: 510, behavior: 'smooth' });
  });

  it('works from the footer menu too', () => {
    const page = setUp();
    click(page.doc.querySelector('.footer-menu a')!);
    expect(page.prevented()).toBe(true);
    expect(page.address()).toBe('https://shop.example/#services');
  });

  it('adds the fragment to the address once, however often the same link is pressed', () => {
    const page = setUp();
    const link = page.doc.querySelector('.menu-list a[href="#services"]')!;
    click(link);
    click(link);
    page.frame();
    expect(page.pushState).toHaveBeenCalledOnce();
    expect(page.scrollTo).toHaveBeenCalledTimes(2);
    click(page.doc.querySelector('.menu-list a[href="#vehicles"]')!);
    expect(page.pushState).toHaveBeenCalledTimes(2);
    expect(page.address()).toBe('https://shop.example/#vehicles');
  });

  it('decodes a percent-encoded fragment, and keeps one that is not valid percent-encoding', () => {
    const html = `
      <ul class="menu-list">
        <li><a href="#caf%C3%A9">Encoded</a></li>
        <li><a href="#%E0%A4%A">Broken</a></li>
      </ul>
      <section id="café"></section>
      <section id="%E0%A4%A"></section>`;
    const page = setUp(html);
    click(page.doc.querySelector('a[href="#caf%C3%A9"]')!);
    expect(page.doc.activeElement).toBe(page.doc.getElementById('café'));
    click(page.doc.querySelector('a[href="#%E0%A4%A"]')!);
    expect(page.doc.activeElement).toBe(page.doc.getElementById('%E0%A4%A'));
    expect(page.pushState).toHaveBeenCalledTimes(2);
  });

  it('looks the fragment up as written first, then decoded (HTML Standard, find a potential indicated element)', () => {
    const html = `
      <ul class="menu-list"><li><a href="#caf%C3%A9">Encoded</a></li></ul>
      <section id="café"></section>
      <section id="caf%C3%A9"></section>`;
    const page = setUp(html);
    click(page.doc.querySelector('a[href="#caf%C3%A9"]')!);
    expect(page.doc.activeElement).toBe(page.doc.getElementById('caf%C3%A9'));
    expect(page.doc.activeElement).not.toBe(page.doc.getElementById('café'));
  });
});

describe('links the move leaves to the browser', () => {
  const left = (page: Setup, target: EventTarget, init?: MouseEventInit): void => {
    click(target, init);
    expect(page.prevented(), 'default prevented').toBe(false);
    expect(page.pushState).not.toHaveBeenCalled();
    page.frame();
    expect(page.scrollTo).not.toHaveBeenCalled();
  };

  it('leaves a link to another page', () => {
    const page = setUp();
    left(page, page.doc.querySelector('a[href="/other/#vehicles"]')!);
  });

  it.each([
    ['another origin', 'https://elsewhere.example/#vehicles'],
    ['another query', '?view=all#vehicles'],
    ['an empty fragment', '#'],
    ['no fragment', '/'],
    ['a fragment that names no element', '#missing'],
  ])('leaves a menu link to %s', (_, href) => {
    const page = setUp(`<ul class="menu-list"><li><a href="${href}">Link</a></li></ul><section id="vehicles"></section>`);
    left(page, page.doc.querySelector('.menu-list a')!);
  });

  it('leaves a menu link without an href', () => {
    const page = setUp('<ul class="menu-list"><li><a>Link</a></li></ul>');
    left(page, page.doc.querySelector('.menu-list a')!);
  });

  it('leaves a link outside the two menus, and a click that is not on an element', () => {
    const page = setUp();
    left(page, page.doc.getElementById('body-link')!);
    left(page, page.doc.querySelector('.menu-list a')!.firstChild!);
  });

  it.each([
    ['a middle-button click', { button: 1 }],
    ['a click with Meta', { metaKey: true }],
    ['a click with Control', { ctrlKey: true }],
    ['a click with Shift', { shiftKey: true }],
    ['a click with Alt', { altKey: true }],
  ])('leaves %s', (_, init) => {
    const page = setUp();
    left(page, page.doc.querySelector('.menu-list a[href="#services"]')!, init);
  });

  it('leaves a click whose default another listener already prevented', () => {
    const page = setUp();
    const link = page.doc.querySelector('.menu-list a[href="#services"]')!;
    link.addEventListener('click', (event) => event.preventDefault());
    click(link);
    expect(page.pushState).not.toHaveBeenCalled();
    expect(page.doc.getElementById('services')!.hasAttribute('tabindex')).toBe(false);
  });
});
