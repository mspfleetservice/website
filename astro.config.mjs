// @ts-check
import { defineConfig } from 'astro/config';

// Static output, Astro's default. The page's one stylesheet is written into
// the HTML, so the first render waits for no extra request
// (https://docs.astro.build/en/reference/configuration-reference/#buildinlinestylesheets).
// site is the address the page is published at, and the one place the domain
// is written: the canonical link and the structured data read it through
// Astro.site (https://docs.astro.build/en/reference/configuration-reference/#site).
export default defineConfig({
  site: 'https://mspfleetservice.com',
  build: {
    inlineStylesheets: 'always',
  },
  devToolbar: {
    enabled: false,
  },
});
