/**
 * The apps' shell (section 6.2 of the portal specification): the drawer below
 * 40rem and the rail's tooltips from 40rem to 64rem. The session line and
 * "Sign out" are src/scripts/api.ts's.
 *
 * The drawer is the native modal dialog #app-drawer, opened by the "Menu"
 * button #menu-open (WAI-ARIA APG, Dialog (Modal) pattern,
 * https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/). showModal() keeps
 * focus inside it and makes the page behind it inert, puts focus on its first
 * control, "Close menu", and closes it on Escape; close() puts focus back on
 * the element that had it (HTML Standard, the dialog element,
 * https://html.spec.whatwg.org/multipage/interactive-elements.html#the-dialog-element).
 * The script moves the sidebar nav#app-nav into the drawer while it is open
 * and back to its own place when it closes, so the page has one sidebar and
 * one navigation landmark. "Close menu", a tap on the dim around the drawer,
 * or choosing a link closes it, as a modal navigation drawer closes when a
 * destination is chosen or its scrim is tapped (Material Design 3, navigation
 * drawer, https://m3.material.io/components/navigation-drawer/guidelines);
 * focus then goes back to "Menu". "Sign out" is an action, not a destination:
 * the drawer stays open while it reads "Signing out…" (section 6.4), and
 * src/scripts/api.ts closes the drawer before it shows a failure. When the
 * window grows to 40rem with the drawer open, the drawer closes and the
 * sidebar, now fixed at the left, keeps the focus it had.
 *
 * From 40rem to 64rem each entry's words are a tooltip shown on hover and
 * keyboard focus, over the page's content, so Escape hides it (WCAG 1.4.13,
 * https://www.w3.org/WAI/WCAG22/Understanding/content-on-hover-or-focus.html):
 * the script sets data-tips="off" on the sidebar, and the stylesheet shows no
 * tooltip while it is set. Focus moving to another entry, or the pointer
 * moving onto another entry, shows the tooltips again.
 *
 * Nothing happens when the sidebar, the drawer or one of its two buttons is
 * missing. Without this script the no-js class stays on the page and the
 * stylesheet shows the sidebar as a plain list at the top on a phone.
 *
 * initAppShell does it all for one document and its window;
 * src/scripts/entry/app-shell.ts calls it for the page, and the tests call it
 * with a test document and a fake window.
 */

/** What the shell reads from its window. */
export type AppShellWindow = Pick<Window, 'matchMedia'>;

export function initAppShell(doc: Document, win: AppShellWindow): void {
  const nav = doc.getElementById('app-nav');
  const drawer = doc.querySelector<HTMLDialogElement>('dialog#app-drawer');
  const menuOpen = doc.getElementById('menu-open');
  const menuClose = doc.getElementById('menu-close');
  if (!nav || !drawer || !menuOpen || !menuClose) return;

  const wide = win.matchMedia('(min-width: 40rem)');
  // Marks the sidebar's own place while it is in the drawer.
  const place = doc.createComment('app-nav');
  nav.after(place);

  const putBack = (): void => {
    if (drawer.contains(nav)) place.before(nav);
  };

  menuOpen.addEventListener('click', () => {
    drawer.append(nav);
    drawer.showModal();
  });

  menuClose.addEventListener('click', () => drawer.close());

  // The dim around the drawer is the dialog's ::backdrop, so a tap on it targets the dialog itself;
  // the drawer's own parts fill the dialog, so a tap inside them targets one of them.
  drawer.addEventListener('click', (event) => {
    if (event.target === drawer) drawer.close();
  });

  // Choosing a link, the shop's name, an entry or the call link, closes the drawer: a link to a page
  // then leaves, and the call link leaves the page in view. "Sign out" leaves the drawer open, so
  // its working text shows while its request runs.
  nav.addEventListener('click', (event) => {
    if (drawer.open && event.target instanceof Element && event.target.closest('a')) drawer.close();
  });

  // However the drawer closes ("Close menu", Escape, the dim, a link, or api.ts after a sign-out that
  // failed), the sidebar goes back, and focus goes back to "Menu" while that is on screen.
  drawer.addEventListener('close', () => {
    putBack();
    if (!wide.matches) menuOpen.focus();
  });

  // At 40rem the sidebar is fixed at the left and "Menu" is gone, so an open drawer closes and the
  // focus stays on the entry that had it. The browser fires close as a later task (HTML Standard,
  // close the dialog: https://html.spec.whatwg.org/multipage/interactive-elements.html#close-the-dialog),
  // so the sidebar goes back here, at once, before the entry takes focus again.
  wide.addEventListener('change', () => {
    if (!wide.matches || !drawer.open) return;
    const active = doc.activeElement;
    drawer.close();
    putBack();
    if (active instanceof HTMLElement && nav.contains(active)) active.focus();
  });

  // Escape hides the rail's tooltips until focus or the pointer moves to another entry.
  let pointed: Element | null = null;
  const entryOf = (target: EventTarget | null): Element | null => {
    const entry = target instanceof Element ? target.closest('.app-nav-link') : null;
    return entry && nav.contains(entry) ? entry : null;
  };
  const showTips = (): void => {
    delete nav.dataset['tips'];
  };
  doc.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') nav.dataset['tips'] = 'off';
  });
  nav.addEventListener('focusin', showTips);
  doc.addEventListener('pointerover', (event) => {
    const entry = entryOf(event.target);
    if (entry === pointed) return;
    pointed = entry;
    if (entry) showTips();
  });
}
