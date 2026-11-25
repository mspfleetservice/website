import { defineConfig } from 'vitest/config';

// Unit tests cover the links, the structured data and the single source of
// the business facts. The global setup builds the site into a temporary folder first, so
// test/page.test.ts checks the built HTML without touching dist/.
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    globalSetup: ['test/global-setup.ts'],
  },
});
