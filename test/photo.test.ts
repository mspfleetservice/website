/**
 * The checks a configured photo passes when the site is built
 * (src/lib/photo.ts): at least 2400 by 1600, landscape, and alternative text
 * that says what the photo shows.
 */
import type { ImageMetadata } from 'astro';
import { describe, expect, it } from 'vitest';
import type { Photo } from '../src/data/options';
import { checkedPhoto, PHOTO_MIN, PHOTO_WIDTHS } from '../src/lib/photo';

const photo = (width: number, height: number, alt = 'A shuttle van on a lift in the service bay.'): Photo => ({
  image: { src: '/_astro/photo.jpg', width, height, format: 'jpg' } as ImageMetadata,
  alt,
});

describe('checkedPhoto', () => {
  it('accepts a landscape photo of 2400 by 1600 with a plain description', () => {
    const accepted = photo(2400, 1600);
    expect(checkedPhoto(accepted, 'opening')).toBe(accepted);
    expect(checkedPhoto(photo(3600, 2400), 'location')).toBeTruthy();
  });

  it('refuses a photo narrower than 2400 or shorter than 1600 pixels, naming the slot', () => {
    expect(() => checkedPhoto(photo(2399, 1600), 'opening')).toThrow(/^The opening photo /);
    expect(() => checkedPhoto(photo(2400, 1599), 'location')).toThrow(/^The location photo /);
  });

  it('refuses a portrait photo', () => {
    expect(() => checkedPhoto(photo(1600, 2400), 'opening')).toThrow(/^The opening photo .*landscape/);
  });

  it('refuses an empty or blank description', () => {
    expect(() => checkedPhoto(photo(2400, 1600, ''), 'location')).toThrow(/^The location photo has no alternative text/);
    expect(() => checkedPhoto(photo(2400, 1600, '   '), 'opening')).toThrow(/^The opening photo has no alternative text/);
  });

  it('refuses a description that only says it is a photo, in any case', () => {
    for (const alt of ['Photo of the shop', 'image of a van', 'PICTURE OF THE BAY']) {
      expect(() => checkedPhoto(photo(2400, 1600, alt), 'opening'), alt).toThrow(/^The opening photo has alternative text that starts/);
    }
  });
});

describe('the photo widths', () => {
  it('rise to 2400, the smallest accepted width', () => {
    expect([...PHOTO_WIDTHS]).toEqual([640, 960, 1280, 1600, 1920, 2400]);
    expect(PHOTO_WIDTHS.at(-1)).toBe(2400);
    expect(PHOTO_WIDTHS.at(-1)).toBe(PHOTO_MIN.width);
  });
});
