/**
 * Bundles the three functions ahead of time (section 8.1 of the
 * specification): `src/entry/<name>.ts` → `dist/<name>/index.mjs`, one ES
 * module with every dependency, the AWS SDK included, for the Node.js 24
 * runtime on arm64. `infra/app.yaml` names each folder as a function's
 * `CodeUri` and `index.handler` as its handler, the `handler` export of
 * `index.mjs` (https://docs.aws.amazon.com/lambda/latest/dg/nodejs-handler.html).
 * The code is JavaScript only, so the same bundle runs on either
 * architecture.
 *
 * Usage: `node build.mjs [outDir]`, with `dist` beside this file as the
 * default. Each function's folder is emptied first, so a bundle holds only
 * this build's file. The bundle test builds into a temporary folder.
 */
import { rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const apiRoot = dirname(fileURLToPath(import.meta.url));
const outRoot = resolve(process.argv[2] ?? join(apiRoot, 'dist'));

/** The functions, named as their entry files and bundle folders are. */
const FUNCTIONS = ['auth', 'customer', 'admin'];

for (const name of FUNCTIONS) {
  const outDir = join(outRoot, name);
  await rm(outDir, { recursive: true, force: true });
  await build({
    entryPoints: [join(apiRoot, 'src', 'entry', `${name}.ts`)],
    outfile: join(outDir, 'index.mjs'),
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node24',
    // The ES module build of each package first, so the bundle has no CommonJS require
    // (https://esbuild.github.io/api/#main-fields).
    mainFields: ['module', 'main'],
    sourcemap: false,
    legalComments: 'none',
    logLevel: 'warning',
  });
}
