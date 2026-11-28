/**
 * The menu button below 70rem: a disclosure (WAI-ARIA APG, Disclosure
 * Navigation Menu example,
 * https://www.w3.org/WAI/ARIA/apg/patterns/disclosure/examples/disclosure-navigation/).
 * The button sits inside nav[aria-label="Main"] and controls the panel
 * #site-menu inside the same nav. It is not a menu widget: no arrow keys and
 * no focus trap. Without this script the no-js class stays on the page and the
 * stylesheet shows the links as a plain row. The button's part does nothing
 * when the header, the button or the panel is missing. Below it, the links to
 * the page's own sections (see sectionOf).
 *
 * initMenu does it all for one document and its window;
 * src/scripts/entry/menu.ts calls it for the page, and the tests call it
 * with a test document and a fake window.
 */

/** What the menu reads from and does to its window. */
export type MenuWindow = Pick<
  Window,
  'matchMedia' | 'location' | 'history' | 'getComputedStyle' | 'requestAnimationFrame' | 'scrollTo' | 'scrollY'
>;

export function initMenu(doc: Document, win: MenuWindow): void {
  const header = doc.querySelector<HTMLElement>('.site-header');
  const button = header?.querySelector<HTMLButtonElement>('.menu-button');
  const menu = doc.getElementById('site-menu');

  if (header && button && menu) {
    const wide = win.matchMedia('(min-width: 70rem)');
    const isOpen = (): boolean => button.getAttribute('aria-expanded') === 'true';
    const setOpen = (open: boolean): void => {
      button.setAttribute('aria-expanded', String(open));
      menu.dataset['open'] = String(open);
    };

    button.addEventListener('click', () => setOpen(!isOpen()));

    // Following a menu link closes the panel; the section move below, or the browser for a link to
    // another page, then takes the page there.
    menu.addEventListener('click', (event) => {
      if (event.target instanceof Element && event.target.closest('a') && !wide.matches) setOpen(false);
    });

    // Escape closes the panel and returns focus to the button.
    doc.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && isOpen()) {
        setOpen(false);
        button.focus();
      }
    });

    // Focus that leaves the header closes the panel, so the panel never covers the focused control.
    header.addEventListener('focusout', (event) => {
      if (isOpen() && event.relatedTarget instanceof Node && !header.contains(event.relatedTarget)) setOpen(false);
    });

    // A click or tap on the dimmed page closes the panel. The dim is the header's ::after, so the click
    // targets the header itself, outside the bar. It listens for click, not for the press that starts
    // it: the dim is still there when the click is dispatched, so the tap never reaches the link under
    // it. It listens on the header, not the document, so the element a tap targets carries the
    // listener: Apple's Safari event handling guide says that on iOS a tap on a nonclickable element
    // generates no events, but it does not define clickable, so this placement is an engineering
    // choice, not a tested fact.
    header.addEventListener('click', (event) => {
      if (isOpen() && event.target instanceof Element && !event.target.closest('.header-bar')) setOpen(false);
    });

    // From 70rem the menu is an inline row, so the panel state resets.
    wide.addEventListener('change', () => setOpen(false));
  }

  /**
   * A link of the header menu or the footer menu to a section of this page
   * moves there from where the page is now. The script does the move itself
   * instead of leaving it to the link: on an iPhone the link's own jump went to
   * the top of the page first and came down from there, which desktop engines
   * do not show. The move keeps what the link's own jump gives: the address
   * gets the section's fragment (once, however often the same link is
   * pressed), the section's top stops below the sticky header (the page's
   * scroll-padding-top), and the page glides unless the visitor asked for
   * reduced motion. The browser's own jump moves only the sequential focus
   * navigation starting point (HTML Standard, scrolling to the fragment); the
   * script also focuses the section, so reading and the Tab key continue from
   * there, and takes the tabindex away again when focus leaves it, as GOV.UK
   * Frontend's setFocus does. A link to another page, and any link while this
   * script is missing, stays a plain link.
   */
  const sectionOf = (link: HTMLAnchorElement): HTMLElement | null => {
    const { location } = win;
    // An anchor without an href has an empty origin, so it is left to the browser.
    if (link.origin !== location.origin || link.pathname !== location.pathname || link.search !== location.search) return null;
    if (link.hash.length < 2) return null;
    const fragment = link.hash.slice(1);
    let decoded = fragment;
    try {
      decoded = decodeURIComponent(fragment);
    } catch {
      // Not valid percent-encoding: only the fragment as written can name an element.
    }
    return doc.getElementById(fragment) ?? doc.getElementById(decoded);
  };

  const reducedMotion = win.matchMedia('(prefers-reduced-motion: reduce)');

  doc.addEventListener('click', (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('.menu-list a, .footer-menu a') : null;
    const target = link && sectionOf(link);
    if (!link || !target) return;
    event.preventDefault();
    if (link.href !== win.location.href) win.history.pushState(null, '', link.href);
    target.tabIndex = -1;
    target.addEventListener('blur', () => target.removeAttribute('tabindex'), { once: true });
    target.focus({ preventScroll: true });
    const padding = Number.parseFloat(win.getComputedStyle(doc.documentElement).scrollPaddingTop) || 0;
    // After this frame, so the closed panel is gone before the page moves.
    win.requestAnimationFrame(() => {
      win.scrollTo({
        top: Math.max(0, target.getBoundingClientRect().top + win.scrollY - padding),
        behavior: reducedMotion.matches ? 'auto' : 'smooth',
      });
    });
  });
}
