/**
 * The browser tests (section 9.3 of the portal specification). Each of the
 * three apps is served by e2e/serve.mjs from its own build, on its own port:
 * the site on 4321, the customer app on 4322 and the admin app on 4323.
 * Locally the builds are dist/<app>, which `pnpm build` writes; in CI they are
 * the msp-prod builds, build/site/msp-prod/<app>, which the workflow builds
 * before it runs these tests. The site is served as it ships, in the design
 * the fullSite switch of src/data/options.ts picks. The full site, its other
 * design, is served on 4324 from the private preview build,
 * build/preview/site, which its web server builds first with
 * `pnpm build:preview`, for the environment in SITE_ENV (msp-prod when it is
 * not set, as for `pnpm build`).
 *
 * Playwright starts every web server before any test and gives each project
 * one browser (https://playwright.dev/docs/test-webserver,
 * https://playwright.dev/docs/test-projects), so the servers are listed once
 * here, and each server has four projects: Chromium and WebKit, each at a
 * phone and a desktop viewport. A project runs the specs of its server's
 * folder, e2e/<server>/, with that server as its base URL, since with several
 * web servers the base URL is set by hand.
 */
import { defineConfig, devices, type Project } from '@playwright/test';
import { appOf, buildOf, originOf, portOf, servers } from './e2e/fixtures/servers.ts';
import type { AppOptions } from './e2e/fixtures/test.ts';

const engines = [
  { name: 'chromium', device: devices['Desktop Chrome'] },
  { name: 'webkit', device: devices['Desktop Safari'] },
] as const;

const viewports = [
  { name: 'phone', size: { width: 390, height: 844 } },
  { name: 'desktop', size: { width: 1280, height: 800 } },
] as const;

const projects: Project<object, AppOptions>[] = servers.flatMap((server) =>
  engines.flatMap((engine) =>
    viewports.map((viewport) => ({
      name: `${server}-${engine.name}-${viewport.name}`,
      testDir: `e2e/${server}`,
      use: { ...engine.device, viewport: viewport.size, baseURL: originOf(server), app: appOf(server) },
    })),
  ),
);

const serve = (server: (typeof servers)[number]): string => `node e2e/serve.mjs ${buildOf(server)} ${portOf[server]}`;

export default defineConfig<object, AppOptions>({
  testDir: 'e2e',
  forbidOnly: Boolean(process.env.CI),
  webServer: servers.map((server) =>
    server === 'full-site'
      ? // The preview is built here, so a run never serves a stale one; a build takes longer than the default minute allows.
        { command: `pnpm build:preview && ${serve(server)}`, url: originOf(server), reuseExistingServer: false, timeout: 240_000 }
      : { command: serve(server), url: originOf(server), reuseExistingServer: false },
  ),
  projects,
});
