/**
 * What the owner switches on. Each switch is set here and nowhere else; the
 * pages read it and show its off state while it is false or null.
 */
import type { ImageMetadata } from 'astro';

/** A photo of the shop, supplied by the owner. src/lib/photo.ts checks it when the site is built. */
export interface Photo {
  /** The image, imported from src/assets/photos/: JPEG or PNG, landscape, at least 2400 by 1600 pixels. */
  readonly image: ImageMetadata;
  /** What the photo shows, as a short plain sentence. It is the image's alternative text. */
  readonly alt: string;
}

export interface Options {
  /**
   * Whether the site is the full site, the home page with its header, menu,
   * sections and footer and its 404 page, from src/pages/. Off, the site is
   * the one-screen card, from src/card/pages/: the name, the description and
   * the Call, directions and email links. astro.config.mjs reads it to pick
   * the site's source folder.
   */
  readonly fullSite: boolean;
  /**
   * Whether the full site shows the "Customer login" link, which leads to the
   * customer app's home at https://{PortalDomain}/ of the build's environment.
   */
  readonly customerLogin: boolean;
  /** The full site's two photo slots. null shows the slot's designed no-photo state. */
  readonly photos: {
    readonly opening: Photo | null;
    readonly location: Photo | null;
  };
}

export const options: Options = {
  fullSite: false,
  customerLogin: true,
  photos: {
    opening: null,
    location: null,
  },
};
