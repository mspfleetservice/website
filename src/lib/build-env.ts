/**
 * The two values of this build, read once when the build starts: the
 * environment SITE_ENV names (msp-prod when it is not set) and the app
 * SITE_APP names (site when it is not set), the same defaults as
 * astro.config.mjs. The layouts and components read them from here. It runs
 * under plain Node too, so it holds only erasable TypeScript and writes every
 * import with its extension.
 */
import { join } from 'node:path';
import { readSiteApp, type SiteApp } from './site-app.ts';
import { readSiteEnv, type SiteEnv } from './site-env.ts';

/** The process variables the build reads. */
export interface BuildVariables {
  readonly SITE_ENV?: string | undefined;
  readonly SITE_APP?: string | undefined;
}

/** What a build is for: one environment and one app. */
export interface BuildValues {
  readonly env: SiteEnv;
  readonly app: SiteApp;
}

/**
 * The folder of the environment files, infra/env/ under the folder the build
 * runs in: the project root, which is where Astro's root option points by
 * default (https://docs.astro.build/en/reference/configuration-reference/#root).
 * site-env.ts finds the folder from its own file, which holds where that file
 * runs as it is (the config, the render, the tests); a page's modules run
 * from a bundle under dist/ instead, where that path leads nowhere.
 */
export const BUILD_ENV_DIR = join(process.cwd(), 'infra', 'env');

/** The environment and the app the variables name, each checked. Throws, naming a value that is not known. */
export function readBuildValues(variables: BuildVariables): BuildValues {
  return {
    env: readSiteEnv(variables.SITE_ENV ?? 'msp-prod', BUILD_ENV_DIR),
    app: readSiteApp(variables.SITE_APP ?? 'site'),
  };
}

/** This build's environment and app. */
export const { env, app } = readBuildValues(process.env);
