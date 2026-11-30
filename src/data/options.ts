/**
 * What the owner switches on. Each switch is set here and nowhere else; the
 * pages read it and show its off state while it is false.
 */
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
}

export const options: Options = {
  fullSite: false,
  customerLogin: true,
};
