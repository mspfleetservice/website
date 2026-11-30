/**
 * The focus ring, target size and contrast check of the site's links, which
 * the browser specs of both of its designs share: the focused link shows a
 * 3px solid white outline; it is at least 24 by 24 CSS px (WCAG 2.2 2.5.8,
 * https://www.w3.org/TR/WCAG22/#target-size-minimum); and its text is at
 * least 4.5:1 against the first opaque ground behind it (1.4.3,
 * https://www.w3.org/TR/WCAG22/#contrast-minimum).
 */
import type { Locator } from '@playwright/test';
import { expect } from '../fixtures/test.ts';

/** The channels of a computed `rgb()` or `rgba()` color, 0 to 255, and its alpha, 0 to 1. */
function channelsOf(color: string): { rgb: [number, number, number]; alpha: number } {
  const match = /^rgba?\((\d+(?:\.\d+)?), (\d+(?:\.\d+)?), (\d+(?:\.\d+)?)(?:, (\d*\.?\d+))?\)$/.exec(color);
  if (!match) throw new Error(`not an rgb() color: ${color}`);
  return { rgb: [Number(match[1]), Number(match[2]), Number(match[3])], alpha: match[4] === undefined ? 1 : Number(match[4]) };
}

/** The relative luminance of an sRGB color (WCAG 2.2, https://www.w3.org/TR/WCAG22/#dfn-relative-luminance). */
function luminanceOf(rgb: readonly number[]): number {
  const [red = 0, green = 0, blue = 0] = rgb.map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

/**
 * Where the ground behind a link's text is: on the link or the first of its
 * ancestors with an opaque background, or, with `before`, first on the
 * link's own ::before box when that box is drawn with an opaque background,
 * as the card's red Call blade is.
 */
export interface GroundOptions {
  before?: boolean;
}

/**
 * The focused link shows a 3px solid white ring; it is at least 24 by 24 CSS px;
 * and its text is at least 4.5:1 against the first opaque ground behind it.
 */
export async function expectRingSizeAndContrast(link: Locator, where: string, { before = false }: GroundOptions = {}): Promise<void> {
  await expect(link, `the ${where} link must have keyboard focus`).toBeFocused();
  await expect(link, `the ${where} link's ring`).toHaveCSS('outline-style', 'solid');
  await expect(link, `the ${where} link's ring`).toHaveCSS('outline-width', '3px');
  await expect(link, `the ${where} link's ring`).toHaveCSS('outline-color', 'rgb(255, 255, 255)');
  const box = await link.boundingBox();
  expect(box?.width ?? 0, `the ${where} link's target width`).toBeGreaterThanOrEqual(24);
  expect(box?.height ?? 0, `the ${where} link's target height`).toBeGreaterThanOrEqual(24);
  const colors = await link.evaluate((element, onBefore) => {
    const clear = (color: string): boolean => /^(?:transparent|rgba\(0, 0, 0, 0\))$/.test(color);
    const text = getComputedStyle(element).color;
    const blade = getComputedStyle(element, '::before');
    if (onBefore && blade.content !== 'none' && !clear(blade.backgroundColor)) return { text, ground: blade.backgroundColor };
    let ground: Element | null = element;
    while (ground && clear(getComputedStyle(ground).backgroundColor)) ground = ground.parentElement;
    return { text, ground: ground ? getComputedStyle(ground).backgroundColor : 'rgb(255, 255, 255)' };
  }, before);
  const text = channelsOf(colors.text);
  const ground = channelsOf(colors.ground);
  expect([text.alpha, ground.alpha], `the ${where} link's text and ground must be opaque: ${colors.text} on ${colors.ground}`).toEqual([1, 1]);
  const [lighter, darker] = [luminanceOf(text.rgb), luminanceOf(ground.rgb)].sort((a, b) => b - a) as [number, number];
  const contrast = (lighter + 0.05) / (darker + 0.05);
  expect(contrast, `the ${where} link's contrast, ${colors.text} on ${colors.ground}`).toBeGreaterThanOrEqual(4.5);
}
