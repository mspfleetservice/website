/**
 * Lets the card's link rows show their pressed state on iPhone and iPad.
 * Safari on iOS applies :active to an element only when a touch event
 * listener is set on it (Apple, Safari Web Content Guide, "Adjusting the
 * Text Size": https://developer.apple.com/library/archive/documentation/AppleApplications/Reference/SafariWebContent/AdjustingtheTextSize/AdjustingtheTextSize.html).
 * The card's stylesheet turns the tap highlight off and lets the pressed
 * state do that job. The listeners are empty and passive, so taps, scrolling
 * and the links themselves behave as before.
 *
 * initPressed does it for one document; src/scripts/entry/pressed.ts calls
 * it for the page, and the tests call it with a test document.
 */
const ignoreTouch = (): void => undefined;

/** Sets the empty passive touchstart listener on every a.row of doc. */
export function initPressed(doc: Document): void {
  doc.querySelectorAll<HTMLAnchorElement>('a.row').forEach((row) => {
    row.addEventListener('touchstart', ignoreTouch, { passive: true });
  });
}
