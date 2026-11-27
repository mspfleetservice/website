import { defineConfig } from 'vitest/config';

// Unit tests cover the links, the hours, the text helpers, the photo checks,
// the structured data and the single source of the business facts. The
// global setup builds two sites into a temporary folder first, the shipped
// site and the options build with both switches on, so test/page.test.ts,
// test/options.test.ts and test/not-found.test.ts check the built HTML
// without touching dist/.
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    globalSetup: ['test/global-setup.ts'],
  },
});
