/**
 * The checks a configured photo passes when the site is built, and the widths
 * Astro's <Picture> writes for it. A photo that fails a check stops the build
 * with a message that names its slot.
 */
import type { Photo } from '../data/options';

/** The widths of the generated image files, in pixels: up to the smallest accepted photo's width. */
export const PHOTO_WIDTHS = [640, 960, 1280, 1600, 1920, 2400] as const;

/** The smallest photo accepted, in pixels. */
export const PHOTO_MIN = { width: 2400, height: 1600 } as const;

/** The slots a photo can fill. */
export type PhotoPlace = 'opening' | 'location';

/**
 * Alternative text describes what the image shows and need not say that it
 * is an image (https://www.w3.org/WAI/tutorials/images/informative/).
 */
const SAYS_IMAGE = /^(photo|image|picture) of\b/i;

/**
 * The photo, when it is landscape, at least PHOTO_MIN in both directions, and
 * has alternative text that says what it shows. Throws, naming the slot,
 * otherwise.
 */
export function checkedPhoto(photo: Photo, place: PhotoPlace): Photo {
  const { width, height } = photo.image;
  const fail = (problem: string): never => {
    throw new Error(`The ${place} photo ${problem}.`);
  };
  if (height > width) fail(`is ${width} by ${height} pixels, taller than it is wide; it must be landscape`);
  if (width < PHOTO_MIN.width || height < PHOTO_MIN.height) {
    fail(`is ${width} by ${height} pixels; it must be at least ${PHOTO_MIN.width} by ${PHOTO_MIN.height}`);
  }
  const alt = photo.alt.trim();
  if (alt === '') fail('has no alternative text; say in a short sentence what it shows');
  if (SAYS_IMAGE.test(alt)) fail(`has alternative text that starts "${alt.split(/\s+/).slice(0, 2).join(' ')}"; say what it shows instead`);
  return photo;
}
