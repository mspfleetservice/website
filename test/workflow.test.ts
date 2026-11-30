/**
 * .github/workflows/deploy.yml keeps the shape section 8.5 of the portal
 * specification gives it, and the pipeline controls of section 7. Nothing
 * else reads this file before GitHub runs it, and some wrong edits would not
 * show even there: a dropped mask of the upload address, a widened
 * permission, an unpinned action, another environment's zip or template.
 *
 * The packages the build job installs are locked by hash: the pnpm package
 * by the packageManager field of package.json, which Corepack checks (the
 * native pnpm binary that package downloads on first use is checked against
 * the npm registry's signature instead), and the template linter with every
 * package it needs by .github/cfn-lint, which pip checks in hash-checking
 * mode.
 *
 * The test reads the workflow and those files and changes nothing.
 * TEST_WORKFLOW_FILE, a path relative to the repository root or an absolute
 * one, points it at another copy of the workflow, and TEST_LINTER_DIR at
 * another folder with copies of the linter's requirements.in and
 * requirements.txt, so a deliberately broken copy can be shown to fail.
 */
import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isAlias, isScalar, parseAllDocuments, parseDocument } from 'yaml';
import { describe, expect, it } from 'vitest';
import { checkHosts } from '../src/lib/deploy-check';
import { SITE_ENV_NAMES, readSiteEnv } from '../src/lib/site-env';

const root = fileURLToPath(new URL('..', import.meta.url));
const file = resolve(root, process.env.TEST_WORKFLOW_FILE ?? '.github/workflows/deploy.yml');
const source = readFileSync(file, 'utf8');
const doc = parseDocument(source, { uniqueKeys: true, strict: true, prettyErrors: true });

interface Step {
  id?: string;
  if?: string;
  name?: string;
  uses?: string;
  run?: string;
  with?: Record<string, unknown>;
  env?: Record<string, string>;
}

interface Job {
  needs?: string;
  if?: string;
  'runs-on'?: string;
  environment?: string;
  concurrency?: unknown;
  permissions?: Record<string, string>;
  env?: Record<string, string>;
  services?: Record<string, { image?: string; ports?: string[] }>;
  steps: Step[];
}

interface Workflow {
  on?: unknown;
  permissions?: unknown;
  concurrency?: unknown;
  defaults?: unknown;
  jobs: Record<string, Job>;
}

const workflow = doc.toJS() as Workflow;
const jobs = workflow.jobs;
const build = jobs['build'] as Job;

/** The deploy jobs, with the environment each one deploys and the job it waits for. */
const deployJobs: [string, string, string][] = [
  ['deploy-dev', 'msp-dev', 'build'],
  ['deploy-prod', 'msp-prod', 'deploy-dev'],
];

/** The apps each deploy job deploys, in order, with the app stack output that holds each one's ID. */
const apps = [
  { APP_NAME: 'portal', APP_ID_OUTPUT: 'PortalAppId' },
  { APP_NAME: 'admin', APP_ID_OUTPUT: 'AdminAppId' },
  { APP_NAME: 'site', APP_ID_OUTPUT: 'AppId' },
];

/** The six zips: one for each app and environment. */
const zips = ['msp-dev', 'msp-prod'].flatMap((environment) => ['site', 'portal', 'admin'].map((app) => `build/${app}-${environment}.zip`));

/** The two hosts files that the last step of each deploy job reads: one for each environment. */
const hostsFiles = ['build/hosts-msp-dev.txt', 'build/hosts-msp-prod.txt'];

/** The variables of the GitHub environments (section 8.5); the repository holds no secrets. */
const environmentVariables = ['AWS_ACCOUNT_ID', 'AWS_ARTIFACTS_BUCKET', 'AWS_CFN_ROLE_ARN', 'AWS_DEPLOY_ROLE_ARN'];

/** A run script as its logical lines: continuations joined, each line trimmed, blank lines dropped. */
function lines(script: string | undefined): string[] {
  return (script ?? '')
    .replace(/\\\n\s*/g, '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
}

/** The lines after an `if ...; then` line, up to its `fi`; none when the line is missing. */
function block(script: string[], start: number): string[] {
  if (start < 0) return [];
  const end = script.indexOf('fi', start);
  return script.slice(start + 1, end < 0 ? script.length : end);
}

/** A line that runs the AWS CLI. */
const awsCommand = /(?:^|[\s;&|(])aws\s/;

/** A command that checks out code or installs or runs a package. */
const installer = /(?:^|[\s;&|(])(?:pnpm|npm|npx|yarn|corepack|node|pip3?|pipx|python3?|apt-get|apt|brew|git)\s/m;

/**
 * A line that installs a Python package, or runs one through a package runner: pip of any version, pipx, uv, uvx,
 * easy_install, pipenv, poetry, pdm, conda or mamba, by name or by path, or pip, pipx or uv as python -m.
 */
const pythonInstaller =
  /(?:^|[\s;&|(/])(?:pip(?:\d+(?:\.\d+)?)?|pipx|uvx?|easy_install|pipenv|poetry|pdm|conda|mamba)"?(?:\s|$)|\s-m\s*(?:pip|pipx|uv)(?:\s|$)/;

/** The one form a Python install takes: pip of a job's own virtual environment, in hash-checking mode, wheels only, from one requirements file. */
const hashCheckedInstall = /^"\$RUNNER_TEMP\/[\w-]+\/bin\/python" -m pip install --require-hashes --only-binary :all: -r (\S+)$/;

/** The requirements file of the template linter and its input, which names the linter's version. */
const linterRequirements = '.github/cfn-lint/requirements.txt';
const linterInput = '.github/cfn-lint/requirements.in';

/** The command, in the input's comments, that writes the requirements file from the input. */
const compileCommand = `uv pip compile --universal --python-version 3.12 --only-binary :all: --generate-hashes --exclude-newer P7D --output-file ${linterRequirements} ${linterInput}`;

/** A requirements entry pinned by == to one version, with an optional environment marker and at least one SHA-256 hash. */
const pinnedEntry = /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?==[A-Za-z0-9.+!_-]+(?: ; [^#]+?)?(?: --hash=sha256:[0-9a-f]{64})+$/;

/** The entries of a requirements file: continued lines joined, comments and blank lines dropped. */
function requirementEntries(text: string): string[] {
  return text
    .replace(/\\\n/g, ' ')
    .split('\n')
    .map((line) => line.replace(/(?:^|\s)#.*$/, '').replace(/\s+/g, ' ').trim())
    .filter((line) => line !== '');
}

/** The comment lines of a file, without their # and the spaces after it. */
function comments(text: string): string[] {
  return text
    .split('\n')
    .filter((line) => line.startsWith('#'))
    .map((line) => line.replace(/^#\s*/, ''));
}

const read = (path: string): string => readFileSync(resolve(root, path), 'utf8');
const manifest = JSON.parse(read('package.json')) as { packageManager?: string };

interface Lockfile {
  importers?: Record<string, { packageManagerDependencies?: Record<string, { version?: string }> }>;
  packages?: Record<string, { resolution?: { integrity?: string } }>;
}

/** The documents of pnpm-lock.yaml: pnpm records the package manager it pins, with its integrity, in a document of its own. */
const lockfiles = parseAllDocuments(read('pnpm-lock.yaml')).map((lockfile) => lockfile.toJS() as Lockfile);

/** The pnpm that the lockfile pins, by version and by the integrity of its package. */
const lockedPnpm = lockfiles.flatMap((lockfile) => {
  const version = lockfile.importers?.['.']?.packageManagerDependencies?.['pnpm']?.version;
  return version === undefined ? [] : [{ version, integrity: lockfile.packages?.[`pnpm@${version}`]?.resolution?.integrity ?? '' }];
});

/** The folder the linter's two files are read from: TEST_LINTER_DIR, so that broken copies can be shown to fail, or their own. */
const linterDir = process.env.TEST_LINTER_DIR ?? '.github/cfn-lint';
const requirementsText = read(join(linterDir, basename(linterRequirements)));
const inputText = read(join(linterDir, basename(linterInput)));

/** A step without its name and with its action's version left out, for comparing a job's steps in order. */
function shape(step: Step): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(step)) {
    if (key === 'name') continue;
    out[key] = key === 'uses' ? String(value).split('@')[0] : value;
  }
  return out;
}

/** Every ${{ }} expression in a value, with the path of the string that holds it. */
function expressions(value: unknown, path: string): [string, string][] {
  if (typeof value === 'string') return [...value.matchAll(/\$\{\{([\s\S]*?)\}\}/g)].map((match) => [path, (match[1] ?? '').trim()]);
  if (Array.isArray(value)) return value.flatMap((item, index) => expressions(item, `${path}.${index}`));
  if (value !== null && typeof value === 'object') {
    return Object.entries(value).flatMap(([key, item]) => expressions(item, path === '' ? key : `${path}.${key}`));
  }
  return [];
}

/** Every step of every job, with where it is. */
const allSteps = Object.entries(jobs).flatMap(([id, job]) => job.steps.map((step, index) => ({ id, index, step })));

describe('the file', () => {
  it('is YAML without an error, a warning or a repeated key', () => {
    expect(doc.errors.map((error) => error.message)).toEqual([]);
    expect(doc.warnings.map((warning) => warning.message)).toEqual([]);
  });

  it('runs on a push to main and by hand, and nothing else', () => {
    expect(workflow.on).toEqual({ push: { branches: ['main'] }, workflow_dispatch: null });
  });

  it('gives the token contents: read only, has no workflow-level concurrency, and runs every script in bash', () => {
    expect(Object.keys(workflow).sort()).toEqual(['defaults', 'jobs', 'name', 'on', 'permissions']);
    expect(workflow.permissions).toEqual({ contents: 'read' });
    expect(workflow.concurrency).toBeUndefined();
    expect(workflow.defaults).toEqual({ run: { shell: 'bash' } });
  });

  it('has the build job and the two deploy jobs, each on ubuntu-latest', () => {
    expect(Object.keys(jobs)).toEqual(['build', 'deploy-dev', 'deploy-prod']);
    for (const [id, job] of Object.entries(jobs)) expect(job['runs-on'], id).toBe('ubuntu-latest');
  });

  it('adds id-token: write only to the two deploy jobs', () => {
    const withIdToken = Object.entries(jobs)
      .filter(([, job]) => job.permissions?.['id-token'] !== undefined)
      .map(([id]) => id);
    expect(withIdToken).toEqual(['deploy-dev', 'deploy-prod']);
    expect(build.permissions).toBeUndefined();
  });

  it('gives every step a name and exactly one of uses and run, with no shell, working folder, timeout or continue-on-error of its own', () => {
    for (const { id, index, step } of allSteps) {
      const where = `${id} step ${index}`;
      expect(typeof step.name, where).toBe('string');
      expect('uses' in step !== 'run' in step, where).toBe(true);
      for (const key of Object.keys(step)) expect(['id', 'if', 'name', 'uses', 'run', 'with', 'env'], `${where}: ${key}`).toContain(key);
    }
  });

  it('runs every step unconditionally, except the upload of a failed browser run', () => {
    const conditional = allSteps.filter(({ step }) => step.if !== undefined);
    expect(conditional.map(({ id, step }) => [id, step.with?.['name'], step.if])).toEqual([['build', 'browser-test-results', '${{ failure() }}']]);
  });
});

describe('the actions', () => {
  const uses = allSteps.filter(({ step }) => step.uses !== undefined);

  it('are actions of actions/* or aws-actions/configure-aws-credentials, each pinned to a full commit with its version in a trailing comment', () => {
    expect(uses.length).toBeGreaterThan(0);
    expect(uses.length, 'every uses: line is a step of a job').toBe(source.match(/^\s*(?:-\s+)?uses:/gm)?.length);
    for (const { id, index, step } of uses) {
      const where = `${id} step ${index}`;
      expect(step.uses, where).toMatch(/^(?:actions\/[\w.-]+|aws-actions\/configure-aws-credentials)@[0-9a-f]{40}$/);
      const node = doc.getIn(['jobs', id, 'steps', index, 'uses'], true);
      expect(isScalar(node) ? node.comment : undefined, where).toMatch(/^ v\d+\.\d+\.\d+$/);
    }
  });

  it('pin each action to one commit and one version throughout the file', () => {
    const pins = new Map<string, Set<string>>();
    for (const { id, index, step } of uses) {
      const node = doc.getIn(['jobs', id, 'steps', index, 'uses'], true);
      const action = String(step.uses).split('@')[0] as string;
      pins.set(action, (pins.get(action) ?? new Set()).add(`${step.uses}#${isScalar(node) ? node.comment : ''}`));
    }
    for (const [action, pinned] of pins) expect([...pinned], action).toHaveLength(1);
  });
});

describe('the expressions', () => {
  const found = expressions(jobs, 'jobs');

  it('sit only in step inputs, step env values and step conditions, never in a run script or a job env', () => {
    expect(found.length).toBeGreaterThan(0);
    for (const [path] of found) expect(path).toMatch(/^jobs\.[\w-]+\.steps\.\d+\.(?:(?:env|with)\.[\w-]+|if)$/);
    for (const { id, index, step } of allSteps) expect(step.run ?? '', `${id} step ${index}`).not.toContain('${{');
    for (const [id, job] of Object.entries(jobs)) expect(JSON.stringify(job.env ?? {}), id).not.toContain('${{');
  });

  it('read no secret, and only the four variables of the GitHub environments', () => {
    for (const [path, expression] of found) expect(expression, path).not.toMatch(/\bsecrets\b/);
    const variables = new Set(found.flatMap(([, expression]) => [...expression.matchAll(/\bvars\.(\w+)/g)].map((match) => match[1])));
    expect([...variables].sort()).toEqual(environmentVariables);
  });
});

describe('the build job', () => {
  it('has no AWS step, no AWS variable, no environment and no id-token', () => {
    expect(Object.keys(build).sort()).toEqual(['runs-on', 'services', 'steps']);
    for (const [index, step] of build.steps.entries()) {
      expect(step.uses ?? '', `step ${index}`).not.toMatch(/^aws-actions\//);
      for (const line of lines(step.run)) expect(line, `step ${index}`).not.toMatch(awsCommand);
    }
    expect(JSON.stringify(build)).not.toMatch(/vars\.|id-token/);
  });

  it('runs DynamoDB local from an image pinned by digest, on port 8000', () => {
    expect(Object.keys(build.services ?? {})).toEqual(['dynamodb']);
    const dynamodb = build.services?.['dynamodb'];
    expect(Object.keys(dynamodb ?? {}).sort()).toEqual(['image', 'ports']);
    expect(dynamodb?.image).toMatch(/^amazon\/dynamodb-local@sha256:[0-9a-f]{64}$/);
    expect(dynamodb?.ports).toEqual(['8000:8000']);
    const image = doc.getIn(['jobs', 'build', 'services', 'dynamodb', 'image'], true);
    expect(isScalar(image) ? image.comment : undefined).toMatch(/^ \d+\.\d+\.\d+$/);
  });

  it('builds, tests and packages in the order of section 8.5', () => {
    expect(build.steps.map(shape)).toEqual([
      { uses: 'actions/checkout', with: { 'persist-credentials': false } },
      { uses: 'actions/setup-node', with: { 'node-version': 24, 'package-manager-cache': false } },
      { run: 'corepack enable pnpm\npnpm --version\n' },
      { run: 'pnpm install --frozen-lockfile' },
      { run: 'pnpm check' },
      { run: 'pnpm render' },
      {
        env: { SITE_ENV: 'msp-dev', SITE_COMMIT: '${{ github.sha }}' },
        run: 'pnpm build\npnpm validate\nmkdir -p build/site && mv dist build/site/msp-dev\nnode scripts/deploy-hosts.ts > build/hosts-msp-dev.txt\n',
      },
      {
        env: { SITE_ENV: 'msp-prod', SITE_COMMIT: '${{ github.sha }}' },
        run: 'pnpm build\npnpm validate\nmkdir -p build/site && mv dist build/site/msp-prod\nnode scripts/deploy-hosts.ts > build/hosts-msp-prod.txt\n',
      },
      { run: 'pnpm --filter api build' },
      {
        env: { TEST_DIST_DIR: 'build/site/msp-prod', SITE_ENV: 'msp-prod', TEST_INFRA_DIR: 'infra/build' },
        run: 'pnpm test:coverage',
      },
      { env: { TEST_DIST_DIR: 'build/site/msp-dev', SITE_ENV: 'msp-dev', TEST_INFRA_DIR: 'infra/build' }, run: 'pnpm test' },
      { run: 'pnpm --filter api test:coverage' },
      { run: expect.stringContaining('cfn-lint') },
      { env: { DYNAMODB_ENDPOINT: 'http://localhost:8000' }, run: 'pnpm test:contract' },
      { run: 'pnpm exec playwright install --with-deps chromium webkit' },
      { run: 'pnpm test:e2e' },
      {
        if: '${{ failure() }}',
        uses: 'actions/upload-artifact',
        with: { name: 'browser-test-results', path: 'test-results/', 'retention-days': 7, 'if-no-files-found': 'ignore' },
      },
      { run: expect.stringContaining('zip -r -X') },
      { run: expect.stringContaining('build/SHA256SUMS') },
      {
        id: 'upload',
        uses: 'actions/upload-artifact',
        with: {
          name: 'release',
          path: 'build/*-msp-dev.zip\nbuild/*-msp-prod.zip\nbuild/hosts-msp-dev.txt\nbuild/hosts-msp-prod.txt\nbuild/SHA256SUMS\napi/dist/\ninfra/build/\n',
          'retention-days': 30,
          'if-no-files-found': 'error',
        },
      },
      { env: { DIGEST: '${{ steps.upload.outputs.artifact-digest }}' }, run: expect.stringContaining('GITHUB_STEP_SUMMARY') },
    ]);
  });

  it('sets up pnpm through Corepack from packageManager, which names pnpm by version and by the SHA-512 hash Corepack checks', () => {
    expect(lines(build.steps[2]?.run)).toEqual(['corepack enable pnpm', 'pnpm --version']);
    expect(manifest.packageManager).toMatch(/^pnpm@\d+\.\d+\.\d+\+sha512\.[0-9a-f]{128}$/);
  });

  it('names in packageManager the pnpm version that pnpm-lock.yaml pins, with the SHA-512 hash of its package that the lockfile records', () => {
    expect(lockedPnpm).toHaveLength(1);
    const [{ version, integrity }] = lockedPnpm as [{ version: string; integrity: string }];
    expect(integrity).toMatch(/^sha512-[A-Za-z0-9+/]{86}==$/);
    const hex = Buffer.from(integrity.slice('sha512-'.length), 'base64').toString('hex');
    expect(manifest.packageManager).toBe(`pnpm@${version}+sha512.${hex}`);
  });

  it('lints the rendered templates of both environments with cfn-lint, installed in a fresh virtual environment in hash-checking mode', () => {
    const lint = build.steps.filter((step) => (step.run ?? '').includes('cfn-lint'));
    expect(lint.map((step) => lines(step.run))).toEqual([
      [
        'python3 -m venv "$RUNNER_TEMP/cfn-lint"',
        `"$RUNNER_TEMP/cfn-lint/bin/python" -m pip install --require-hashes --only-binary :all: -r ${linterRequirements}`,
        '"$RUNNER_TEMP/cfn-lint/bin/cfn-lint" infra/build/msp-dev/*.yaml infra/build/msp-prod/*.yaml',
      ],
    ]);
  });

  it('zips the contents of each app of each environment into build/<app>-<env>.zip', () => {
    const zip = build.steps.find((step) => (step.run ?? '').includes('zip -r -X'));
    expect(lines(zip?.run)).toEqual([
      'for env in msp-dev msp-prod; do',
      'for app in site portal admin; do',
      '(cd "build/site/$env/$app" && zip -r -X "../../../$app-$env.zip" .)',
      'done',
      'done',
    ]);
  });

  it('gives the build of each environment the commit of the run and writes its hosts file from the environment file', () => {
    const builds = build.steps.filter((step) => /^pnpm build$/m.test(step.run ?? ''));
    expect(builds.map((step) => step.env)).toEqual(
      SITE_ENV_NAMES.map((name) => ({ SITE_ENV: name, SITE_COMMIT: '${{ github.sha }}' })),
    );
    expect(builds.map((step) => lines(step.run).at(-1))).toEqual(hostsFiles.map((path) => `node scripts/deploy-hosts.ts > ${path}`));
  });

  it('writes the checksum list over the six zips and the two hosts files, named one by one, the API bundles and the templates', () => {
    const sums = build.steps.find((step) => /> build\/SHA256SUMS$/m.test(step.run ?? ''));
    const script = lines(sums?.run);
    const sha256sum = script.filter((line) => line.startsWith('sha256sum '));
    expect(sha256sum).toHaveLength(1);
    const listed = sha256sum[0]?.split(' ').slice(1) ?? [];
    expect([...listed].sort()).toEqual([...zips, ...hostsFiles].sort());
    expect(script).toContain('find api/dist infra/build -type f -print0 | LC_ALL=C sort -z | xargs -0 sha256sum');
    expect(script[0]).toBe('{');
    expect(script).toContain('} > build/SHA256SUMS');
    // The whole script, so that no line can drop a listed file after the list is written.
    expect(script).toEqual([
      '{',
      `sha256sum ${[...zips, ...hostsFiles].join(' ')}`,
      'find api/dist infra/build -type f -print0 | LC_ALL=C sort -z | xargs -0 sha256sum',
      '} > build/SHA256SUMS',
      'cat build/SHA256SUMS',
    ]);
  });

  it('records the release artifact digest in the job summary', () => {
    const digest = build.steps.find((step) => step.env?.['DIGEST'] !== undefined);
    expect(digest?.env).toEqual({ DIGEST: '${{ steps.upload.outputs.artifact-digest }}' });
    expect(lines(digest?.run)).toEqual([`printf 'Artifact \`release\`, SHA-256 digest: \`%s\`\\n' "$DIGEST" >> "$GITHUB_STEP_SUMMARY"`]);
  });
});

describe('the Python packages', () => {
  const pythonLines = allSteps.flatMap(({ id, step }) => lines(step.run).flatMap((line) => (pythonInstaller.test(line) ? [{ id, line }] : [])));

  it('are told apart from other commands', () => {
    const installs = [
      'pip install cfn-lint',
      'pip3 install -r requirements.txt',
      'pip3.12 install requests',
      'pipx run --spec cfn-lint==1.2.3 cfn-lint x.yaml',
      'python3 -m pip install cfn-lint',
      'python3 -mpip install requests',
      '"$RUNNER_TEMP/v/bin/python" -m pip install -r r.txt',
      '"$RUNNER_TEMP/v/bin/pip" install cfn-lint',
      '"$RUNNER_TEMP/v/bin/pip3.12" install requests',
      'uv pip install cfn-lint',
      'uvx cfn-lint x.yaml',
      'sudo easy_install cfn-lint',
      'python -m pipx run cfn-lint',
      'pipenv install requests',
      'poetry install',
      'pdm add requests',
      'conda install -y requests',
      '"$HOME/bin/mamba" install requests',
    ];
    const others = [
      'python3 -m venv "$RUNNER_TEMP/cfn-lint"',
      '"$RUNNER_TEMP/cfn-lint/bin/cfn-lint" x.yaml',
      'pnpm install --frozen-lockfile',
      'echo pipeline',
      'zip -r -X ../site.zip .',
      'pnpm exec playwright install --with-deps chromium webkit',
    ];
    expect(installs.filter((line) => !pythonInstaller.test(line))).toEqual([]);
    expect(others.filter((line) => pythonInstaller.test(line))).toEqual([]);
  });

  it("are installed only once, in the build job, by pip in hash-checking mode, wheels only, from the linter's requirements file", () => {
    expect(pythonLines.filter(({ line }) => !hashCheckedInstall.test(line))).toEqual([]);
    expect(pythonLines.map(({ id, line }) => [id, hashCheckedInstall.exec(line)?.[1]])).toEqual([['build', linterRequirements]]);
  });
});

describe("the linter's requirements", () => {
  const entries = requirementEntries(requirementsText);

  it('pin every package of the tree by version and by the SHA-256 hashes of its files, with no option, index, link or editable entry', () => {
    expect(entries.length).toBeGreaterThan(1);
    expect(entries.filter((entry) => !pinnedEntry.test(entry))).toEqual([]);
  });

  it('pin cfn-lint at the exact version the input names, the one package it names', () => {
    const input = requirementEntries(inputText);
    expect(input).toEqual([expect.stringMatching(/^cfn-lint==\d+\.\d+\.\d+$/)]);
    const version = String(input[0]).slice('cfn-lint=='.length);
    expect(entries.filter((entry) => entry.startsWith('cfn-lint=='))).toEqual([expect.stringMatching(new RegExp(`^cfn-lint==${version.replaceAll('.', '\\.')} `))]);
  });

  it('say at their top, as the input does, the command that writes them again with the hashes', () => {
    expect(comments(requirementsText).slice(0, 2)).toEqual(['This file was autogenerated by uv via the following command:', compileCommand]);
    expect(comments(inputText)).toContain(compileCommand);
  });
});

describe('the deploy jobs', () => {
  it('run the same steps, so that SITE_ENV alone tells them apart', () => {
    expect((jobs['deploy-prod'] as Job).steps).toEqual((jobs['deploy-dev'] as Job).steps);
  });

  it('deploy exactly the six zips that the build writes and lists, each once', () => {
    const deployed = deployJobs.flatMap(([id]) => {
      const job = jobs[id] as Job;
      return job.steps.filter((step) => step.env?.['APP_NAME'] !== undefined).map((step) => `build/${step.env?.['APP_NAME']}-${job.env?.['SITE_ENV']}.zip`);
    });
    expect([...deployed].sort()).toEqual([...zips].sort());
  });
});

describe.each(deployJobs)('%s', (id, environment, needs) => {
  const job = jobs[id] as Job;
  const other = environment === 'msp-dev' ? 'msp-prod' : 'msp-dev';

  it(`needs ${needs}, names the environment ${environment} and its own concurrency group without cancelling`, () => {
    const keys = ['concurrency', 'env', 'environment', 'needs', 'permissions', 'runs-on', 'steps'];
    expect(Object.keys(job).sort()).toEqual(id === 'deploy-dev' ? [...keys, 'if'].sort() : keys);
    expect(job.needs).toBe(needs);
    expect(job.if).toBe(id === 'deploy-dev' ? "github.ref == 'refs/heads/main'" : undefined);
    expect(job.environment).toBe(environment);
    expect(job.concurrency).toEqual({ group: `deploy-${environment}`, 'cancel-in-progress': false });
    expect(job.permissions).toEqual({ 'id-token': 'write', contents: 'read' });
  });

  it(`has the env SITE_ENV ${environment}, its environment, and AWS_PAGER, and nothing else`, () => {
    expect(job.env).toEqual({ SITE_ENV: environment, AWS_PAGER: '' });
    expect(job.env?.['SITE_ENV']).toBe(job.environment);
  });

  it(`never names ${other}`, () => {
    expect(JSON.stringify(job)).not.toContain(other);
  });

  it('checks out no code and installs nothing', () => {
    const actions = job.steps.flatMap((step) => (step.uses === undefined ? [] : [step.uses.split('@')[0]]));
    expect(actions).toEqual(['actions/download-artifact', 'aws-actions/configure-aws-credentials']);
    for (const [index, step] of job.steps.entries()) expect(step.run ?? '', `step ${index}`).not.toMatch(installer);
  });

  it('downloads the release, checks it, gets credentials, checks them, updates the stack, deploys the apps, then checks the hosts', () => {
    expect(job.steps.map((step) => (step.uses === undefined ? 'run' : step.uses.split('@')[0]))).toEqual([
      'actions/download-artifact',
      'run',
      'aws-actions/configure-aws-credentials',
      'run',
      'run',
      'run',
      'run',
      'run',
      'run',
      'run',
    ]);
    expect(job.steps[0]?.with).toEqual({ name: 'release' });
    expect(lines(job.steps[1]?.run)).toEqual(['sha256sum -c build/SHA256SUMS']);
    expect(job.steps[2]?.with).toEqual({ 'role-to-assume': '${{ vars.AWS_DEPLOY_ROLE_ARN }}', 'aws-region': 'us-east-1' });
  });

  it("fails unless the credentials are for the environment's account and the AWS CLI is version 2", () => {
    const check = job.steps[3] as Step;
    expect(check.env).toEqual({ EXPECTED_ACCOUNT_ID: '${{ vars.AWS_ACCOUNT_ID }}' });
    const script = lines(check.run);
    const empty = script.indexOf('if [ -z "$EXPECTED_ACCOUNT_ID" ]; then');
    const identity = script.indexOf('account_id="$(aws sts get-caller-identity --query Account --output text)"');
    const compare = script.indexOf('if [ "$account_id" != "$EXPECTED_ACCOUNT_ID" ]; then');
    const version = script.indexOf('cli_version="$(aws --version 2>&1)"');
    expect(empty).toBe(0);
    expect(identity).toBeGreaterThan(empty);
    expect(compare).toBeGreaterThan(identity);
    expect(version).toBeGreaterThan(compare);
    expect(block(script, empty)).toContain('exit 1');
    expect(block(script, compare)).toContain('exit 1');
    const arms = script.slice(script.indexOf('case "$cli_version" in', version));
    expect(arms[1]).toMatch(/^aws-cli\/2\.\*\) [^;]*;;$/);
    expect(arms[2]).toMatch(/^\*\) .*; exit 1 ;;$/);
    // The whole script, so that no line can end the step before a check.
    expect(script).toEqual([
      'if [ -z "$EXPECTED_ACCOUNT_ID" ]; then',
      'echo "::error::The environment has no AWS_ACCOUNT_ID variable."',
      'exit 1',
      'fi',
      'account_id="$(aws sts get-caller-identity --query Account --output text)"',
      'if [ "$account_id" != "$EXPECTED_ACCOUNT_ID" ]; then',
      `echo "::error::The credentials are for account $account_id, not for the environment's account $EXPECTED_ACCOUNT_ID."`,
      'exit 1',
      'fi',
      'cli_version="$(aws --version 2>&1)"',
      'case "$cli_version" in',
      'aws-cli/2.*) echo "$cli_version" ;;',
      '*) echo "::error::The AWS CLI is not version 2: $cli_version"; exit 1 ;;',
      'esac',
    ]);
  });

  it('packages infra/build/$SITE_ENV/app.yaml into the artifacts bucket', () => {
    const step = job.steps[4] as Step;
    expect(step.env).toEqual({ ARTIFACTS_BUCKET: '${{ vars.AWS_ARTIFACTS_BUCKET }}' });
    expect(lines(step.run)).toEqual([
      'aws cloudformation package --template-file "infra/build/$SITE_ENV/app.yaml" --s3-bucket "$ARTIFACTS_BUCKET" --s3-prefix site-app --output-template-file packaged.yaml',
    ]);
  });

  it('deploys site-app through the CloudFormation role with CAPABILITY_NAMED_IAM, no parameter override and its automatic rollback', () => {
    const step = job.steps[5] as Step;
    expect(step.env).toEqual({ ARTIFACTS_BUCKET: '${{ vars.AWS_ARTIFACTS_BUCKET }}', CFN_ROLE_ARN: '${{ vars.AWS_CFN_ROLE_ARN }}' });
    expect(lines(step.run)).toEqual([
      'aws cloudformation deploy --template-file packaged.yaml --stack-name site-app --region us-east-1 --role-arn "$CFN_ROLE_ARN" --capabilities CAPABILITY_NAMED_IAM --s3-bucket "$ARTIFACTS_BUCKET" --s3-prefix site-app --no-fail-on-empty-changeset',
    ]);
    expect(step.run).not.toMatch(/--parameter-overrides|--disable-rollback/);
  });

  it('deploys portal, admin and site, in that order, each with exactly APP_NAME and APP_ID_OUTPUT and one shared script', () => {
    expect(job.steps.slice(6, 9).map((step) => step.env)).toEqual(apps);
    const scripts = new Set(deployJobs.flatMap(([deployJob]) => (jobs[deployJob] as Job).steps.slice(6, 9).map((step) => step.run)));
    expect(scripts.size).toBe(1);
  });

  it("ends with the check of the deployed hosts, with this run's commit and the one shared script", () => {
    const last = job.steps.at(-1) as Step;
    expect(job.steps.filter((step) => step.name === 'Check the deployed hosts')).toEqual([last]);
    expect(Object.keys(last).sort()).toEqual(['env', 'name', 'run']);
    expect(last.env).toEqual({ EXPECTED_COMMIT: '${{ github.sha }}' });
    expect(last.run).toBe((jobs['deploy-dev'] as Job).steps.at(-1)?.run);
    const node = doc.getIn(['jobs', id, 'steps', job.steps.length - 1, 'run'], true);
    if (id === 'deploy-dev') expect(isScalar(node) ? node.anchor : undefined).toBe('check-hosts');
    else expect(isAlias(node) ? node.source : undefined).toBe('check-hosts');
  });
});

describe('the app deploy script', () => {
  const text = (jobs['deploy-dev'] as Job).steps[6]?.run ?? '';
  const script = lines(text);
  const index = (line: string): number => script.indexOf(line);
  const firstIndex = (pattern: RegExp): number => script.findIndex((line) => pattern.test(line));

  it('names the zip from APP_NAME and SITE_ENV only, and names neither environment', () => {
    expect(script[0]).toBe('app_zip="build/$APP_NAME-$SITE_ENV.zip"');
    expect(script.filter((line) => line.includes('.zip'))).toEqual([script[0]]);
    expect(text).not.toMatch(/msp-(?:dev|prod)/);
    const variables = new Set([...text.matchAll(/\$\{?([A-Z][A-Z0-9_]*)/g)].map((match) => match[1]));
    expect([...variables].sort()).toEqual(['APP_ID_OUTPUT', 'APP_NAME', 'SECONDS', 'SITE_ENV']);
  });

  it('fails on a missing zip before its first AWS call', () => {
    const guard = index('if ! [ -f "$app_zip" ]; then');
    const firstAws = firstIndex(awsCommand);
    expect(guard).toBeGreaterThan(0);
    expect(block(script, guard)).toContain('exit 1');
    expect(guard + block(script, guard).length + 1).toBeLessThan(firstAws);
  });

  it("reads the app's ID from the stack output APP_ID_OUTPUT, and fails on an invalid one", () => {
    const read = index(
      `app_id="$(aws cloudformation describe-stacks --stack-name site-app --query "Stacks[0].Outputs[?OutputKey=='$APP_ID_OUTPUT'].OutputValue" --output text)"`,
    );
    expect(read).toBeGreaterThan(0);
    expect(firstIndex(awsCommand)).toBe(read);
    expect(block(script, index('if ! [[ "$app_id" =~ ^d[a-z0-9]{1,19}$ ]]; then'))).toContain('exit 1');
  });

  it('creates, uploads, starts and polls the deployment in that order, on the main branch', () => {
    const steps = [
      `created="$(aws amplify create-deployment --app-id "$app_id" --branch-name main --query '[jobId, zipUploadUrl]' --output text)"`,
      `printf 'url = "%s"\\n' "$upload_url" | curl --fail --silent --show-error -X PUT -H 'Content-Type: application/zip' --data-binary "@$app_zip" -K -`,
      'aws amplify start-deployment --app-id "$app_id" --branch-name main --job-id "$job_id" --query jobSummary.status --output text',
      'status="$(aws amplify get-job --app-id "$app_id" --branch-name main --job-id "$job_id" --query job.summary.status --output text)"',
    ].map(index);
    expect(steps[0]).toBeGreaterThan(firstIndex(awsCommand));
    for (let i = 1; i < steps.length; i += 1) expect(steps[i]).toBeGreaterThan(steps[i - 1] as number);
  });

  it('masks the upload address before any other use of it, and only tests it, pipes it to curl and unsets it after that', () => {
    const created = firstIndex(/aws amplify create-deployment/);
    const mask = index('echo "::add-mask::$upload_url"');
    expect(created).toBeGreaterThan(0);
    expect(mask).toBeGreaterThan(created);
    const between = script.slice(created + 1, mask);
    expect(between.some((line) => line.startsWith('upload_url="${created'))).toBe(true);
    for (const line of between) expect(line).toMatch(/^(?:[a-z_]+="\$\{created[^"]*\}"|unset created)$/);
    const afterMask = [
      'if ! [[ "$job_id" =~ ^[0-9]+$ ]] || [[ "$upload_url" != https://* ]]; then',
      `printf 'url = "%s"\\n' "$upload_url" | curl --fail --silent --show-error -X PUT -H 'Content-Type: application/zip' --data-binary "@$app_zip" -K -`,
      'unset upload_url',
    ];
    script.forEach((line, at) => {
      if (!/upload_url|zipUploadUrl/.test(line) || at === mask || at === created) return;
      if (at < mask) expect(line, `line ${at} before the mask`).toMatch(/^upload_url="\$\{created[^"]*\}"$/);
      else expect(afterMask, `line ${at} after the mask`).toContain(line);
    });
    expect(block(script, index(afterMask[0] as string))).toContain('exit 1');
    expect(text).not.toMatch(/\bset\s+-[a-z]*x|xtrace/);
  });

  it('passes the upload address to curl on standard input, never as an argument', () => {
    const curl = script.filter((line) => /\bcurl\b/.test(line));
    expect(curl).toHaveLength(1);
    const [input, command] = (curl[0] ?? '').split(' | ');
    expect(input).toBe(`printf 'url = "%s"\\n' "$upload_url"`);
    expect(command).not.toContain('upload_url');
    expect(command).toMatch(/^curl --fail .* -K -$/);
  });

  it('passes on SUCCEED, fails on FAILED or CANCELLED, and fails after 15 minutes without either, reading every 10 seconds', () => {
    const arms = script.filter((line) => /^[A-Z][A-Z |]*\)/.test(line));
    expect(arms.map((arm) => arm.slice(0, arm.indexOf(')')))).toEqual(['SUCCEED', 'FAILED | CANCELLED']);
    expect(arms[0]).toMatch(/; exit 0 ;;$/);
    expect(arms[1]).toMatch(/; exit 1 ;;$/);
    expect(script).toContain('deadline=$((SECONDS + 900))');
    expect(block(script, index('if [ "$SECONDS" -ge "$deadline" ]; then'))).toContain('exit 1');
    expect(script).toContain('sleep 10');
  });

  it('holds exactly these lines, so that no added line can skip a check, end the step early or run anything else', () => {
    expect(script).toEqual([
      'app_zip="build/$APP_NAME-$SITE_ENV.zip"',
      'if ! [ -f "$app_zip" ]; then',
      'echo "::error::The release artifact has no $app_zip."',
      'exit 1',
      'fi',
      `app_id="$(aws cloudformation describe-stacks --stack-name site-app --query "Stacks[0].Outputs[?OutputKey=='$APP_ID_OUTPUT'].OutputValue" --output text)"`,
      'if ! [[ "$app_id" =~ ^d[a-z0-9]{1,19}$ ]]; then',
      'echo "::error::The site-app stack has no valid $APP_ID_OUTPUT output."',
      'exit 1',
      'fi',
      'echo "Deploying $app_zip to the $APP_NAME app, $app_id."',
      `created="$(aws amplify create-deployment --app-id "$app_id" --branch-name main --query '[jobId, zipUploadUrl]' --output text)"`,
      `upload_url="\${created#*$'\\t'}"`,
      `job_id="\${created%%$'\\t'*}"`,
      'unset created',
      'echo "::add-mask::$upload_url"',
      'if ! [[ "$job_id" =~ ^[0-9]+$ ]] || [[ "$upload_url" != https://* ]]; then',
      'echo "::error::Amplify returned no job ID or no upload URL for the $APP_NAME app."',
      'exit 1',
      'fi',
      `printf 'url = "%s"\\n' "$upload_url" | curl --fail --silent --show-error -X PUT -H 'Content-Type: application/zip' --data-binary "@$app_zip" -K -`,
      'unset upload_url',
      'aws amplify start-deployment --app-id "$app_id" --branch-name main --job-id "$job_id" --query jobSummary.status --output text',
      'deadline=$((SECONDS + 900))',
      'while :; do',
      'status="$(aws amplify get-job --app-id "$app_id" --branch-name main --job-id "$job_id" --query job.summary.status --output text)"',
      'case "$status" in',
      'SUCCEED) echo "The deployment of the $APP_NAME app succeeded."; exit 0 ;;',
      'FAILED | CANCELLED) echo "::error::The deployment of the $APP_NAME app ended with status $status."; exit 1 ;;',
      'esac',
      'if [ "$SECONDS" -ge "$deadline" ]; then',
      'echo "::error::The deployment of the $APP_NAME app did not finish within 15 minutes; its last status was $status."',
      'exit 1',
      'fi',
      'sleep 10',
      'done',
    ]);
  });
});

describe('the host check script', () => {
  const text = ((jobs['deploy-dev'] as Job).steps.at(-1) as Step).run ?? '';
  const script = lines(text).filter((line) => !line.startsWith('#'));
  const index = (line: string): number => script.indexOf(line);
  const firstIndex = (pattern: RegExp): number => script.findIndex((line) => pattern.test(line));

  it('runs with set -euo pipefail and never traces', () => {
    expect(script[0]).toBe('set -euo pipefail');
    expect(text).not.toMatch(/\bset\s+-[a-z]*x|xtrace/);
  });

  it('reads the hosts from build/hosts-$SITE_ENV.txt, names neither environment, and reads only SITE_ENV, EXPECTED_COMMIT and SECONDS', () => {
    expect(script[1]).toBe('hosts_file="build/hosts-$SITE_ENV.txt"');
    expect(text).not.toMatch(/msp-(?:dev|prod)|mspfleetservice/);
    const variables = new Set([...text.matchAll(/\$\{?([A-Z][A-Z0-9_]*)/g)].map((match) => match[1]));
    expect([...variables].sort()).toEqual(['EXPECTED_COMMIT', 'SECONDS', 'SITE_ENV']);
  });

  it('fails on a missing hosts file or an invalid commit before its first request', () => {
    const missing = index('if ! [ -f "$hosts_file" ]; then');
    const commit = index('if ! [[ "$EXPECTED_COMMIT" =~ ^[0-9a-f]{40}$ ]]; then');
    const firstRequest = firstIndex(/^status="\$\(get /);
    expect(missing).toBeGreaterThan(0);
    expect(commit).toBeGreaterThan(missing);
    expect(block(script, missing)).toContain('exit 1');
    expect(block(script, commit)).toContain('exit 1');
    expect(firstRequest).toBeGreaterThan(commit);
  });

  it('accepts the hosts of both environment files, and fails on any other host or name', () => {
    const pattern = /^host_pattern='(.*)'$/.exec(script.find((line) => line.startsWith('host_pattern=')) ?? '')?.[1] ?? '';
    const host = new RegExp(pattern);
    for (const name of SITE_ENV_NAMES) {
      for (const line of checkHosts(readSiteEnv(name)).trimEnd().split('\n')) expect(line.split(' ')[1], line).toMatch(host);
    }
    for (const bad of ['', 'example', 'example.test/path', 'example.test:443', 'https://example.test', 'a b.example', '-a.example', 'a-.example', 'A.example', 'a..example', 'a.example.']) {
      expect(bad).not.toMatch(host);
    }
    expect(block(script, index('if ! [[ "$host" =~ $host_pattern ]]; then'))).toContain('exit 1');
    expect(script).toContain('*) echo "::error::$hosts_file names an unknown host, $name."; exit 1 ;;');
    expect(block(script, index('if [ -z "$site_host" ] || [ -z "$portal_host" ] || [ -z "$admin_host" ] || [ -z "$api_host" ]; then'))).toContain('exit 1');
  });

  it('sends only GET requests over HTTPS, each with --max-time, and no body, no method, no redirect and no AWS call', () => {
    const curl = script.filter((line) => /\bcurl\b/.test(line));
    expect(curl).toHaveLength(1);
    expect(curl[0]).toMatch(/^curl .*--proto '=https' --max-time 10 .*"\$@" \|\| true$/);
    // The options of curl, and the options each call of get passes on to it.
    const requests = [...curl, ...script.filter((line) => /\$\(get /.test(line))];
    expect(requests).toHaveLength(4);
    for (const line of requests) {
      expect(line).not.toMatch(/\s(?:-X|--request|-d|--data[\w-]*|-F|--form[\w-]*|-T|--upload-file|-I|--head|-G|--get|-K|--config|-L|--location|-u|--user|-b|--cookie)(?=[\s=]|$)/);
    }
    expect(text).not.toMatch(/\b(?:PUT|POST|PATCH|DELETE|HEAD|OPTIONS)\b/);
    expect(text).not.toMatch(/\b(?:wget|nc|ncat|telnet|openssl)\s/);
    for (const line of script) expect(line).not.toMatch(awsCommand);
  });

  it('requests the home page and the marker of each app and /api/me, and no login route', () => {
    const urls = script.filter((line) => line.startsWith('url='));
    expect(urls).toEqual(['url="https://$app_host/"', 'url="https://$app_host/version.txt"', 'url="https://$api_host/api/me"']);
    expect(text).not.toMatch(/\/api\/auth\/|login/i);
    expect(script).toContain(
      'pending=("home $site_host" "marker $site_host" "home $portal_host" "marker $portal_host" "home $admin_host" "marker $admin_host" "me $portal_host" "me $admin_host")',
    );
  });

  it("passes a marker only when it holds exactly this run's commit and a newline", () => {
    const compare = index(`if ! printf '%s\\n' "$EXPECTED_COMMIT" | cmp -s - "$body"; then`);
    expect(compare).toBeGreaterThan(index('url="https://$app_host/version.txt"'));
    expect(block(script, compare)).toContain('return 1');
  });

  it('passes /api/me, sent as each app sends it, only on 401 with the JSON code signed_out and Cache-Control: no-store', () => {
    expect(script).toContain(`status="$(get -H "Origin: https://$app_host" -H 'X-Portal-Request: 1' "$url")"`);
    expect(script).toContain('if [ "$status" != 401 ]; then result="GET $url from https://$app_host answered $status, not 401."; return 1; fi');
    expect(
      block(script, index(`if ! has_header 'content-type: application/json; charset=utf-8' || ! [[ "$(cat "$body")" == *'"error":{"code":"signed_out"'* ]]; then`)),
    ).toContain('return 1');
    expect(block(script, index(`if ! has_header 'cache-control: no-store'; then`))).toContain('return 1');
  });

  it('tries a failed check again every 10 seconds, fails after 5 minutes, and passes only when every check has passed', () => {
    expect(script).toContain('deadline=$((SECONDS + 300))');
    expect(script).toContain('sleep 10');
    expect(block(script, index('if [ "$SECONDS" -ge "$deadline" ]; then'))).toContain('exit 1');
    expect(script.filter((line) => line === 'exit 0')).toHaveLength(1);
    expect(block(script, index('if [ "${#failed[@]}" -eq 0 ]; then'))).toContain('exit 0');
  });

  it('holds exactly these lines, so that no added line can skip a check, pass early or send anything else', () => {
    expect(script).toEqual([
      'set -euo pipefail',
      'hosts_file="build/hosts-$SITE_ENV.txt"',
      'if ! [ -f "$hosts_file" ]; then',
      'echo "::error::The release artifact has no $hosts_file."',
      'exit 1',
      'fi',
      'if ! [[ "$EXPECTED_COMMIT" =~ ^[0-9a-f]{40}$ ]]; then',
      'echo "::error::The run has no full commit ID to check the build markers against."',
      'exit 1',
      'fi',
      `host_pattern='^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'`,
      `site_host='' portal_host='' admin_host='' api_host=''`,
      'while read -r name host; do',
      'if ! [[ "$host" =~ $host_pattern ]]; then',
      'echo "::error::$hosts_file has no valid host for $name."',
      'exit 1',
      'fi',
      'case "$name" in',
      'site) site_host="$host" ;;',
      'portal) portal_host="$host" ;;',
      'admin) admin_host="$host" ;;',
      'api) api_host="$host" ;;',
      '*) echo "::error::$hosts_file names an unknown host, $name."; exit 1 ;;',
      'esac',
      'done < "$hosts_file"',
      'if [ -z "$site_host" ] || [ -z "$portal_host" ] || [ -z "$admin_host" ] || [ -z "$api_host" ]; then',
      'echo "::error::$hosts_file does not name all four hosts: site, portal, admin and api."',
      'exit 1',
      'fi',
      'body="$(mktemp)"',
      'headers="$(mktemp)"',
      `trap 'rm -f "$body" "$headers"' EXIT`,
      'get() {',
      `curl --silent --show-error --proto '=https' --max-time 10 --output "$body" --dump-header "$headers" --write-out '%{http_code}' "$@" || true`,
      '}',
      'has_header() {',
      'local text',
      `text="$(tr -d '\\r' < "$headers" | tr '[:upper:]' '[:lower:]')"`,
      `[[ $'\\n'"$text"$'\\n' == *$'\\n'"$1"$'\\n'* ]]`,
      '}',
      'check() {',
      'local kind="${1%% *}" app_host="${1#* }" url status found',
      'case "$kind" in',
      'home)',
      'url="https://$app_host/"',
      'status="$(get "$url")"',
      'if [ "$status" != 200 ]; then result="GET $url answered $status, not 200."; return 1; fi',
      'result="GET $url answered 200."',
      ';;',
      'marker)',
      'url="https://$app_host/version.txt"',
      'status="$(get "$url")"',
      'if [ "$status" != 200 ]; then result="GET $url answered $status, not 200."; return 1; fi',
      `if ! printf '%s\\n' "$EXPECTED_COMMIT" | cmp -s - "$body"; then`,
      `found="$(head -c 40 "$body" | tr -cd '0-9a-z')"`,
      `result="GET $url does not hold this run's commit $EXPECTED_COMMIT; it holds \${found:-nothing}."`,
      'return 1',
      'fi',
      `result="GET $url answered 200 with this run's commit."`,
      ';;',
      'me)',
      'url="https://$api_host/api/me"',
      `status="$(get -H "Origin: https://$app_host" -H 'X-Portal-Request: 1' "$url")"`,
      'if [ "$status" != 401 ]; then result="GET $url from https://$app_host answered $status, not 401."; return 1; fi',
      `if ! has_header 'content-type: application/json; charset=utf-8' || ! [[ "$(cat "$body")" == *'"error":{"code":"signed_out"'* ]]; then`,
      'result="GET $url from https://$app_host answered 401 without the JSON code signed_out."',
      'return 1',
      'fi',
      `if ! has_header 'cache-control: no-store'; then`,
      'result="GET $url from https://$app_host answered 401 without Cache-Control: no-store."',
      'return 1',
      'fi',
      'result="GET $url from https://$app_host answered 401 signed_out with Cache-Control: no-store."',
      ';;',
      'esac',
      '}',
      'pending=("home $site_host" "marker $site_host" "home $portal_host" "marker $portal_host" "home $admin_host" "marker $admin_host" "me $portal_host" "me $admin_host")',
      'deadline=$((SECONDS + 300))',
      'while :; do',
      'failed=()',
      'reasons=()',
      'for item in "${pending[@]}"; do',
      'if check "$item"; then',
      'echo "Passed: $result"',
      'else',
      'echo "Not yet: $result"',
      'failed+=("$item")',
      'reasons+=("$result")',
      'fi',
      'done',
      'if [ "${#failed[@]}" -eq 0 ]; then',
      `echo "The deployed hosts of $SITE_ENV answer as this run's build should."`,
      'exit 0',
      'fi',
      'if [ "$SECONDS" -ge "$deadline" ]; then',
      'for reason in "${reasons[@]}"; do',
      'echo "::error::$reason"',
      'done',
      'echo "::error::The deployed hosts of $SITE_ENV did not pass the check within 5 minutes. Nothing rolls back by itself."',
      'exit 1',
      'fi',
      'pending=("${failed[@]}")',
      'sleep 10',
      'done',
    ]);
  });
});
