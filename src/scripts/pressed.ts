/**
 * Lets the three link rows show their pressed state on iPhone and iPad.
 * Safari on iOS applies :active to an element only when a touch event
 * listener is set on it (Apple, Safari Web Content Guide, "Adjusting the
 * Text Size": https://developer.apple.com/library/archive/documentation/AppleApplications/Reference/SafariWebContent/AdjustingtheTextSize/AdjustingtheTextSize.html).
 * The stylesheet turns the tap highlight off and lets the pressed state do
 * that job. The listeners are empty and passive, so taps, scrolling and the
 * links themselves behave as before.
 */
const ignoreTouch = (): void => undefined;

document.querySelectorAll<HTMLAnchorElement>('a.row').forEach((row) => {
  row.addEventListener('touchstart', ignoreTouch, { passive: true });
});
