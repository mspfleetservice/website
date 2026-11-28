/**
 * .github/workflows/deploy.yml keeps the shape section 8.5 of the portal
 * specification gives it, and the pipeline controls of section 7. Nothing
 * else reads this file before GitHub runs it, and some wrong edits would not
 * show even there: a dropped mask of the upload address, a widened
 * permission, an unpinned action, another environment's zip or template.
 *
 * The test reads the workflow and changes nothing. TEST_WORKFLOW_FILE, a path
 * relative to the repository root or an absolute one, points it at another
 * copy of the file, so a deliberately broken copy can be shown to fail.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isScalar, parseDocument } from 'yaml';
import { describe, expect, it } from 'vitest';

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
      { env: { SITE_ENV: 'msp-dev' }, run: 'pnpm build\npnpm validate\nmkdir -p build/site && mv dist build/site/msp-dev\n' },
      { env: { SITE_ENV: 'msp-prod' }, run: 'pnpm build\npnpm validate\nmkdir -p build/site && mv dist build/site/msp-prod\n' },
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
          path: 'build/*-msp-dev.zip\nbuild/*-msp-prod.zip\nbuild/SHA256SUMS\napi/dist/\ninfra/build/\n',
          'retention-days': 30,
          'if-no-files-found': 'error',
        },
      },
      { env: { DIGEST: '${{ steps.upload.outputs.artifact-digest }}' }, run: expect.stringContaining('GITHUB_STEP_SUMMARY') },
    ]);
  });

  it('lints the rendered templates of both environments with cfn-lint 1.60.1', () => {
    const lint = build.steps.filter((step) => (step.run ?? '').includes('cfn-lint'));
    expect(lint.map((step) => lines(step.run))).toEqual([
      ['pipx run --spec cfn-lint==1.60.1 cfn-lint infra/build/msp-dev/*.yaml infra/build/msp-prod/*.yaml'],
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

  it('writes the checksum list over the six zips, named one by one, the API bundles and the templates', () => {
    const sums = build.steps.find((step) => /> build\/SHA256SUMS$/m.test(step.run ?? ''));
    const script = lines(sums?.run);
    const sha256sum = script.filter((line) => line.startsWith('sha256sum '));
    expect(sha256sum).toHaveLength(1);
    const listed = sha256sum[0]?.split(' ').slice(1) ?? [];
    expect([...listed].sort()).toEqual([...zips].sort());
    expect(script).toContain('find api/dist infra/build -type f -print0 | LC_ALL=C sort -z | xargs -0 sha256sum');
    expect(script[0]).toBe('{');
    expect(script).toContain('} > build/SHA256SUMS');
    // The whole script, so that no line can drop a listed file after the list is written.
    expect(script).toEqual([
      '{',
      `sha256sum ${zips.join(' ')}`,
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

  it('downloads the release, checks it, gets credentials, checks them, updates the stack, then deploys the apps', () => {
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
    expect(job.steps.slice(6).map((step) => step.env)).toEqual(apps);
    const scripts = new Set(deployJobs.flatMap(([deployJob]) => (jobs[deployJob] as Job).steps.slice(6).map((step) => step.run)));
    expect(scripts.size).toBe(1);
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
