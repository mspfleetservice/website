// @vitest-environment happy-dom
/** @vitest-environment-options { "url": "https://shop.example/" } */
/**
 * src/scripts/app-shell.ts under happy-dom, with a fake window whose media
 * query the test sets. Each test builds a new document with the shell of
 * src/layouts/AppPage.astro (the bar, the drawer, the sidebar and the main
 * content) and calls initAppShell on it. happy-dom's dialog sets and removes
 * the open attribute and fires close at once; the tests of a change of width
 * replace its close with one that queues close as a task, as the browser
 * does. The browser's own parts of the modal dialog (the focus it moves, the
 * inert page, Escape) are looked at in the built pages in real browsers
 * (section 9.3 of the portal specification).
 */
import { describe, expect, it, vi } from 'vitest';
import { initAppShell, type AppShellWindow } from '../../src/scripts/app-shell';

const ICON = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18" /></svg>';

const PAGE = `
  <a class="skip-link" href="#main">Skip to main content</a>
  <div class="app-bar" data-band="dark">
    <button id="menu-open" class="menu-button" type="button" aria-haspopup="dialog" aria-controls="app-drawer">${ICON}<span class="app-menu-label">Menu</span></button>
    <p class="app-bar-name">Test Shop</p>
  </div>
  <dialog id="app-drawer" class="app-drawer" aria-label="Menu" data-band="dark">
    <div class="app-drawer-bar"><button id="menu-close" class="menu-button" type="button">${ICON}<span>Close menu</span></button></div>
  </dialog>
  <nav id="app-nav" class="app-nav" aria-label="Test Shop customer app" data-band="dark">
    <a class="app-nav-link app-brand" href="#top" aria-label="Test Shop" aria-current="page"><span class="app-nav-text">Test Shop</span></a>
    <ul class="app-nav-list" role="list">
      <li><a id="receipts" class="app-nav-link" href="#top" aria-label="Receipts" aria-current="page">${ICON}<span class="app-nav-text">Receipts</span></a></li>
      <li><a id="help" class="app-nav-link tel" href="#top" aria-label="Call (555) 010-0100">${ICON}<span class="app-nav-text">Call (555) 010-0100</span></a></li>
    </ul>
    <div id="session" class="app-session"><p id="session-name">Signed in as Northwind Haulage</p></div>
    <button id="sign-out" class="app-nav-link app-sign-out" type="button" aria-label="Sign out">${ICON}<span class="app-nav-text">Sign out</span></button>
  </nav>
  <main id="main" class="app-main" data-api-origin="https://api.shop.example">
    <section class="band" data-band="light" aria-labelledby="page-title"><div class="wrap"><h1 id="page-title" class="section-title">Receipts</h1><button id="in-main" type="button">Refresh</button></div></section>
  </main>`;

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
  nav: HTMLElement;
  drawer: HTMLDialogElement;
  menuOpen: HTMLButtonElement;
  menuClose: HTMLButtonElement;
  wide: FakeQuery;
  queries: string[];
  byId: <T extends HTMLElement = HTMLElement>(id: string) => T;
}

function setUp(html = PAGE): Setup {
  const doc = document.implementation.createHTMLDocument('Test');
  doc.body.innerHTML = html;
  const wide = new FakeQuery('(min-width: 40rem)');
  const queries: string[] = [];
  const win = {
    matchMedia: (media: string) => {
      queries.push(media);
      return wide;
    },
  } as unknown as AppShellWindow;
  initAppShell(doc, win);
  // Registered after initAppShell; it prevents every click's default, so no test navigates.
  doc.addEventListener('click', (event) => event.preventDefault());
  const byId = <T extends HTMLElement = HTMLElement>(id: string): T => doc.getElementById(id) as T;
  return {
    doc,
    nav: byId('app-nav'),
    drawer: byId<HTMLDialogElement>('app-drawer'),
    menuOpen: byId<HTMLButtonElement>('menu-open'),
    menuClose: byId<HTMLButtonElement>('menu-close'),
    wide,
    queries,
    byId,
  };
}

/** Whether the sidebar is in its own place: after the drawer, before main. */
function inPlace({ doc, nav }: Setup): boolean {
  return nav.parentElement === doc.body && nav.nextElementSibling === doc.getElementById('main');
}

const click = (target: EventTarget): void => {
  target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
};

/**
 * Gives the drawer the browser's close: it removes the open attribute at once,
 * the dialog's parts are no longer on screen, so the focus inside it is lost,
 * and the close event comes as a later task (HTML Standard, close the dialog:
 * https://html.spec.whatwg.org/multipage/interactive-elements.html#close-the-dialog).
 * The promise settles once that close event has run.
 */
function queueClose({ doc, drawer }: Setup): Promise<void> {
  return new Promise((closed) => {
    drawer.close = () => {
      drawer.removeAttribute('open');
      const active = doc.activeElement;
      if (active instanceof HTMLElement && drawer.contains(active)) active.blur();
      setTimeout(() => {
        drawer.dispatchEvent(new Event('close'));
        closed();
      });
    };
  });
}

describe('initAppShell', () => {
  it.each(['app-nav', 'app-drawer', 'menu-open', 'menu-close'])('does nothing when #%s is missing', (id) => {
    const doc = document.implementation.createHTMLDocument('Test');
    doc.body.innerHTML = PAGE;
    doc.getElementById(id)!.remove();
    const matchMedia = vi.fn();
    initAppShell(doc, { matchMedia } as unknown as AppShellWindow);
    expect(matchMedia).not.toHaveBeenCalled();
    // No place mark was left in the page.
    expect([...doc.body.childNodes].some((node) => node.nodeType === node.COMMENT_NODE)).toBe(false);
    const open = doc.getElementById('menu-open');
    if (open) click(open);
    expect(doc.querySelector('dialog')?.open ?? false).toBe(false);
  });

  it('does nothing when #app-drawer is not a dialog', () => {
    const doc = document.implementation.createHTMLDocument('Test');
    doc.body.innerHTML = PAGE.replace('<dialog id="app-drawer"', '<div id="app-drawer"').replace('</dialog>', '</div>');
    const matchMedia = vi.fn();
    initAppShell(doc, { matchMedia } as unknown as AppShellWindow);
    expect(matchMedia).not.toHaveBeenCalled();
  });

  it('asks for the 40rem media query only', () => {
    const { queries } = setUp();
    expect(queries).toEqual(['(min-width: 40rem)']);
  });

  it('leaves the sidebar in its place, with a mark after it, and the drawer closed', () => {
    const setup = setUp();
    expect(inPlace(setup)).toBe(true);
    expect(setup.drawer.open).toBe(false);
    const mark = setup.nav.nextSibling!;
    expect(mark.nodeType).toBe(mark.COMMENT_NODE);
    expect(mark.textContent).toBe('app-nav');
  });

  it('"Menu" moves the sidebar into the drawer and opens it as a modal dialog', () => {
    const setup = setUp();
    const showModal = vi.spyOn(setup.drawer, 'showModal');
    click(setup.menuOpen);
    expect(showModal).toHaveBeenCalledTimes(1);
    expect(setup.drawer.open).toBe(true);
    // After the drawer's bar, so "Close menu" comes first, then the shop's name, the entries and "Sign out".
    expect(setup.nav.parentElement).toBe(setup.drawer);
    expect(setup.drawer.lastElementChild).toBe(setup.nav);
    expect(setup.drawer.firstElementChild!.contains(setup.menuClose)).toBe(true);
    // One sidebar and one navigation landmark in the page.
    expect(setup.doc.querySelectorAll('nav')).toHaveLength(1);
    expect(setup.byId('sign-out')).toBe(setup.nav.lastElementChild);
  });

  it('"Close menu" closes the drawer, puts the sidebar back and focus on "Menu"', () => {
    const setup = setUp();
    click(setup.menuOpen);
    setup.menuClose.focus();
    click(setup.menuClose);
    expect(setup.drawer.open).toBe(false);
    expect(inPlace(setup)).toBe(true);
    expect(setup.doc.activeElement).toBe(setup.menuOpen);
  });

  it('a close from the browser, as on Escape, puts the sidebar back and focus on "Menu"', () => {
    const setup = setUp();
    click(setup.menuOpen);
    setup.byId('receipts').focus();
    setup.drawer.close();
    expect(inPlace(setup)).toBe(true);
    expect(setup.doc.activeElement).toBe(setup.menuOpen);
  });

  it('a tap on the dim around the drawer closes it; a tap inside the drawer does not', () => {
    const setup = setUp();
    click(setup.menuOpen);
    click(setup.drawer.firstElementChild!);
    click(setup.byId('session-name'));
    click(setup.nav);
    expect(setup.drawer.open).toBe(true);
    click(setup.drawer);
    expect(setup.drawer.open).toBe(false);
    expect(inPlace(setup)).toBe(true);
  });

  it.each(['receipts', 'help'])('choosing #%s closes the drawer and focus goes to "Menu"', (id) => {
    const setup = setUp();
    click(setup.menuOpen);
    const entry = setup.byId(id);
    entry.focus();
    click(entry.querySelector('.app-nav-text')!);
    expect(setup.drawer.open).toBe(false);
    expect(inPlace(setup)).toBe(true);
    expect(setup.doc.activeElement).toBe(setup.menuOpen);
  });

  it('choosing "Sign out" leaves the drawer open, for its working text to show; api.ts closes it after a failure', () => {
    const setup = setUp();
    const close = vi.spyOn(setup.drawer, 'close');
    click(setup.menuOpen);
    const signOut = setup.byId('sign-out');
    signOut.focus();
    click(signOut.querySelector('.app-nav-text')!);
    click(signOut);
    expect(close).not.toHaveBeenCalled();
    expect(setup.drawer.open).toBe(true);
    expect(setup.nav.parentElement).toBe(setup.drawer);
    expect(setup.doc.activeElement).toBe(signOut);
    // What api.ts does when the sign-out fails: the shell then puts the sidebar back and focus on "Menu".
    signOut.closest('dialog')!.close();
    expect(inPlace(setup)).toBe(true);
    expect(setup.doc.activeElement).toBe(setup.menuOpen);
  });

  it('choosing the shop\'s name closes the drawer', () => {
    const setup = setUp();
    click(setup.menuOpen);
    click(setup.nav.querySelector('.app-brand')!);
    expect(setup.drawer.open).toBe(false);
  });

  it('an event from a text node in the sidebar does not close the drawer', () => {
    const setup = setUp();
    click(setup.menuOpen);
    click(setup.byId('session-name').firstChild!);
    expect(setup.drawer.open).toBe(true);
  });

  it('an entry chosen in the sidebar with the drawer closed does not touch the drawer', () => {
    const setup = setUp();
    const close = vi.spyOn(setup.drawer, 'close');
    click(setup.byId('receipts'));
    expect(close).not.toHaveBeenCalled();
    expect(inPlace(setup)).toBe(true);
  });

  it('a close at 40rem or wider leaves focus where it is', () => {
    const setup = setUp();
    click(setup.menuOpen);
    setup.wide.matches = true;
    const inMain = setup.byId('in-main');
    inMain.focus();
    setup.drawer.close();
    expect(inPlace(setup)).toBe(true);
    expect(setup.doc.activeElement).toBe(inMain);
  });

  it.each(['sign-out', 'receipts'])(
    'growing to 40rem closes the open drawer, puts the sidebar back at once and keeps focus on #%s',
    async (id) => {
      const setup = setUp();
      click(setup.menuOpen);
      const closed = queueClose(setup);
      const entry = setup.byId(id);
      entry.focus();
      setup.wide.change(true);
      // Before the browser's close event: the sidebar is back and the entry has focus.
      expect(setup.drawer.open).toBe(false);
      expect(inPlace(setup)).toBe(true);
      expect(setup.doc.activeElement).toBe(entry);
      await closed;
      expect(inPlace(setup)).toBe(true);
      expect(setup.doc.activeElement).toBe(entry);
    },
  );

  it('growing to 40rem with focus on "Close menu" closes the drawer and moves focus nowhere', async () => {
    const setup = setUp();
    click(setup.menuOpen);
    const closed = queueClose(setup);
    setup.menuClose.focus();
    expect(setup.doc.activeElement).toBe(setup.menuClose);
    setup.wide.change(true);
    expect(setup.drawer.open).toBe(false);
    expect(inPlace(setup)).toBe(true);
    // "Close menu" is in the closed drawer, and "Menu" is not on screen from 40rem.
    expect(setup.doc.activeElement).not.toBe(setup.menuClose);
    expect(setup.doc.activeElement).not.toBe(setup.menuOpen);
    await closed;
    expect(setup.doc.activeElement).not.toBe(setup.menuClose);
    expect(setup.doc.activeElement).not.toBe(setup.menuOpen);
  });

  it('a change of width with the drawer closed, or to below 40rem, does nothing', () => {
    const setup = setUp();
    const close = vi.spyOn(setup.drawer, 'close');
    setup.wide.change(true);
    setup.wide.change(false);
    expect(close).not.toHaveBeenCalled();
    click(setup.menuOpen);
    setup.wide.change(false);
    expect(close).not.toHaveBeenCalled();
    expect(setup.drawer.open).toBe(true);
    expect(setup.nav.parentElement).toBe(setup.drawer);
  });

  it('the drawer opens again after it closed, as often as asked', () => {
    const setup = setUp();
    for (let round = 0; round < 3; round += 1) {
      click(setup.menuOpen);
      expect(setup.nav.parentElement).toBe(setup.drawer);
      click(setup.menuClose);
      expect(inPlace(setup)).toBe(true);
    }
    // One place mark, never more.
    expect([...setup.doc.body.childNodes].filter((node) => node.nodeType === node.COMMENT_NODE)).toHaveLength(1);
  });

  describe("the rail's tooltips", () => {
    const key = (doc: Document, name: string): void => {
      doc.body.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }));
    };
    const pointer = (target: EventTarget): void => {
      target.dispatchEvent(new Event('pointerover', { bubbles: true }));
    };

    it('show by default', () => {
      const { nav } = setUp();
      expect(nav.dataset['tips']).toBeUndefined();
    });

    it('Escape hides them; another key does not', () => {
      const { doc, nav } = setUp();
      key(doc, 'Tab');
      expect(nav.dataset['tips']).toBeUndefined();
      key(doc, 'Escape');
      expect(nav.dataset['tips']).toBe('off');
    });

    it('focus moving to an entry shows them again', () => {
      const setup = setUp();
      setup.byId('receipts').focus();
      key(setup.doc, 'Escape');
      expect(setup.nav.dataset['tips']).toBe('off');
      setup.byId('help').focus();
      expect(setup.nav.dataset['tips']).toBeUndefined();
    });

    it('the pointer staying on the same entry keeps them hidden; moving onto another entry shows them', () => {
      const setup = setUp();
      const receipts = setup.byId('receipts');
      pointer(receipts);
      key(setup.doc, 'Escape');
      // Onto the tooltip and the icon of the same entry.
      pointer(receipts.querySelector('.app-nav-text')!);
      pointer(receipts.querySelector('svg')!);
      expect(setup.nav.dataset['tips']).toBe('off');
      pointer(setup.byId('help'));
      expect(setup.nav.dataset['tips']).toBeUndefined();
    });

    it('the pointer leaving the entry and coming back onto it shows them', () => {
      const setup = setUp();
      const receipts = setup.byId('receipts');
      pointer(receipts);
      key(setup.doc, 'Escape');
      pointer(setup.byId('page-title'));
      expect(setup.nav.dataset['tips']).toBe('off');
      pointer(setup.byId('session-name'));
      expect(setup.nav.dataset['tips']).toBe('off');
      pointer(receipts);
      expect(setup.nav.dataset['tips']).toBeUndefined();
    });

    it('the pointer on a link outside the sidebar with an entry\'s class counts as leaving the entries', () => {
      const setup = setUp();
      const outside = setup.doc.createElement('a');
      outside.className = 'app-nav-link';
      setup.byId('main').append(outside);
      pointer(setup.byId('receipts'));
      key(setup.doc, 'Escape');
      pointer(outside);
      expect(setup.nav.dataset['tips']).toBe('off');
      pointer(setup.byId('receipts'));
      expect(setup.nav.dataset['tips']).toBeUndefined();
    });

    it('a pointer event that targets no element counts as the pointer leaving the entries', () => {
      const setup = setUp();
      pointer(setup.byId('receipts'));
      key(setup.doc, 'Escape');
      pointer(setup.doc);
      expect(setup.nav.dataset['tips']).toBe('off');
      pointer(setup.byId('receipts'));
      expect(setup.nav.dataset['tips']).toBeUndefined();
    });
  });
});
