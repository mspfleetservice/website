/**
 * The browser tests (section 9.3 of the portal specification). Each of the
 * three apps is served by e2e/serve.mjs from its own build, on its own port:
 * the site on 4321, the customer app on 4322 and the admin app on 4323.
 * Locally the builds are dist/<app>, which `pnpm build` writes; in CI they are
 * the msp-prod builds, build/site/msp-prod/<app>, which the workflow builds
 * before it runs these tests.
 *
 * Playwright starts every web server before any test and gives each project
 * one browser (https://playwright.dev/docs/test-webserver,
 * https://playwright.dev/docs/test-projects), so the servers are listed once
 * here, and each app has four projects: Chromium and WebKit, each at a phone
 * and a desktop viewport. A project runs the specs of its app's folder,
 * e2e/<app>/, with that app's server as its base URL, since with several web
 * servers the base URL is set by hand.
 */
import { defineConfig, devices, type Project } from '@playwright/test';
import { apps, buildOf, originOf, portOf } from './e2e/fixtures/servers.ts';
import type { AppOptions } from './e2e/fixtures/test.ts';

const engines = [
  { name: 'chromium', device: devices['Desktop Chrome'] },
  { name: 'webkit', device: devices['Desktop Safari'] },
] as const;

const viewports = [
  { name: 'phone', size: { width: 390, height: 844 } },
  { name: 'desktop', size: { width: 1280, height: 800 } },
] as const;

const projects: Project<object, AppOptions>[] = apps.flatMap((app) =>
  engines.flatMap((engine) =>
    viewports.map((viewport) => ({
      name: `${app}-${engine.name}-${viewport.name}`,
      testDir: `e2e/${app}`,
      use: { ...engine.device, viewport: viewport.size, baseURL: originOf(app), app },
    })),
  ),
);

export default defineConfig<object, AppOptions>({
  testDir: 'e2e',
  forbidOnly: Boolean(process.env.CI),
  webServer: apps.map((app) => ({
    command: `node e2e/serve.mjs ${buildOf(app)} ${portOf[app]}`,
    url: originOf(app),
    reuseExistingServer: false,
  })),
  projects,
});
