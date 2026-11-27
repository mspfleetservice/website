import { defineConfig, devices } from '@playwright/test';

/**
 * The browser tests run against a built site, because the Content Security
 * Policy works only in a build. CI tests the msp-prod build it ships; a local
 * run tests dist/ after pnpm build.
 */
const siteDir = process.env.CI ? 'build/site/msp-prod' : 'dist';
const origin = 'http://localhost:4321';

const phone = { width: 390, height: 844 };
const desktop = { width: 1280, height: 800 };

export default defineConfig({
  testDir: 'e2e',
  forbidOnly: Boolean(process.env.CI),
  use: {
    baseURL: origin,
  },
  // A server already listening on the port is never reused: 4321 is also the
  // Astro dev server's port, and the tests must run against the build.
  webServer: {
    command: `node e2e/serve.mjs ${siteDir}`,
    url: origin,
    reuseExistingServer: false,
  },
  // Each viewport is set after the device spread, which sets its own
  // (https://playwright.dev/docs/emulation#viewport).
  projects: [
    { name: 'chromium-phone', use: { ...devices['Desktop Chrome'], viewport: phone } },
    { name: 'chromium-desktop', use: { ...devices['Desktop Chrome'], viewport: desktop } },
    { name: 'webkit-phone', use: { ...devices['Desktop Safari'], viewport: phone } },
    { name: 'webkit-desktop', use: { ...devices['Desktop Safari'], viewport: desktop } },
  ],
});
