/**
 * The switches as the options build sets them (test/astro.options.config.mjs
 * puts this file in place of src/data/options.ts): the full site, with the
 * customer login on and both photo slots filled with a plain synthetic test
 * image, 2400 by 1600. Never shipped.
 */
import type { ImageMetadata } from 'astro';
import testPhoto from './test-photo.jpg';

export interface Photo {
  readonly image: ImageMetadata;
  readonly alt: string;
}

export interface Options {
  readonly fullSite: boolean;
  readonly customerLogin: boolean;
  readonly photos: {
    readonly opening: Photo | null;
    readonly location: Photo | null;
  };
}

export const options: Options = {
  fullSite: true,
  customerLogin: true,
  photos: {
    opening: { image: testPhoto, alt: 'Test image in the opening' },
    location: { image: testPhoto, alt: 'Test image beside the location' },
  },
};
