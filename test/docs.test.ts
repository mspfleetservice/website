/**
 * README.md and DESIGN.md describe the repository as it is. Every repository
 * path either document names, in backticks or as a relative link, exists; a
 * file named without its folder exists in one of the source folders. The
 * folders a build or a test run writes are exempt, and so is the one folder
 * the photo runbook creates. Neither document carries a date or a year, nor
 * the wording of a change log, such as "acceptance run", "was found",
 * "found that", "retest" or "showed": each describes how things are, not how they got there.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('..', import.meta.url));
const documents = ['README.md', 'DESIGN.md'];
const read = (path: string): string => readFileSync(join(root, path), 'utf8');
const shared = JSON.parse(read('infra/env/shared.json')) as { githubOwner: string; githubRepo: string };

/** The folders a build or a test run writes, which a document names before they exist. */
const written = /^(?:dist|build|coverage|test-results|playwright-report|_astro|api\/dist|infra\/build)(?:\/|$)/;

/** The folder the photo runbook tells the reader to create. */
const created = new Set(['src/assets/photos/']);

/** The repository's name on GitHub, which looks like a path. */
const repository = `${shared.githubOwner}/${shared.githubRepo}`;

/** The folders searched for a file or folder a document names without its parent. */
const sourceFolders = ['src', 'api/src', 'api/test', 'e2e', 'infra', 'test', 'public', 'public-app', '.github'];

function entries(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? [path, ...entries(path)] : [path];
  });
}

const names = new Set(sourceFolders.filter((dir) => existsSync(join(root, dir))).flatMap((dir) => entries(join(root, dir)).map((path) => basename(path))));

/** A token that names a file or a folder: path characters only, with a folder or a known extension. */
const pathLike = /^[\w.-]+(?:\/[\w.-]+)*\/?$/;
const fileExtension = /\.(?:md|ts|mjs|js|json|yaml|yml|astro|css|txt|svg|sh)$/;

/** The paths a document names: backticked tokens and relative link targets. */
function namedPaths(text: string): string[] {
  const tokens = [
    ...[...text.matchAll(/`([^`\s]+)`/g)].map((match) => match[1] ?? ''),
    ...[...text.matchAll(/\]\((?!https?:|mailto:|#)([^)\s#]+)/g)].map((match) => match[1] ?? ''),
  ];
  return [...new Set(tokens)].filter((token) => pathLike.test(token) && (token.includes('/') || fileExtension.test(token)));
}

/** Whether a named path is in the repository, or is one a build writes or a runbook creates. */
function resolves(path: string): boolean {
  if (written.test(path) || created.has(path) || path === repository) return true;
  if (existsSync(join(root, path))) return true;
  const bare = path.replace(/\/$/, '');
  return !bare.includes('/') && names.has(bare);
}

/** A year, a day of a month, a numeric date, or the words that introduce one. */
const datePatterns: RegExp[] = [
  /\b(?:19|20)\d{2}\b/,
  /\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+\d{1,2}\b/,
  /\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/,
  /\b(?:as of|prepared on|last updated|updated on|effective date)\b/i,
];

/** The wording of a change log, which a description of how things are never needs. */
const changelogPatterns: RegExp[] = [/\bacceptance run\b/i, /\bwas found\b/i, /\bfound that\b/i, /\bretest(?:s|ed|ing)?\b/i, /\bshowed\b/i];

const changelogLines = (text: string): string[] =>
  text.split('\n').filter((line) => changelogPatterns.some((pattern) => pattern.test(line)));

describe.each(documents)('%s', (document) => {
  const text = read(document);

  it('names only paths that exist', () => {
    expect(namedPaths(text).filter((path) => !resolves(path))).toEqual([]);
  });

  it('names paths, so the check above has something to check', () => {
    expect(namedPaths(text).length).toBeGreaterThan(0);
  });

  it('carries no date and no year', () => {
    const lines = text.split('\n');
    expect(lines.filter((line) => datePatterns.some((pattern) => pattern.test(line)))).toEqual([]);
  });

  it('carries no change-log wording', () => {
    expect(changelogLines(text)).toEqual([]);
  });
});

describe('the change-log check', () => {
  it('finds each phrase in any letter case', () => {
    const samples = ['The acceptance run showed it.', 'It was found on msp-dev.', 'A check found that it fails.', 'AN ACCEPTANCE RUN', 'The retest showed it.', 'The cutover SHOWED it.'];
    expect(changelogLines(samples.join('\n'))).toEqual(samples);
  });

  it('finds nothing in other words that hold the same letters', () => {
    expect(changelogLines(['the acceptance runs', 'This item was not found.', 'It was founded here.', 'an unfound thatch', 'a pretest step', 'msp-prod shows it'].join('\n'))).toEqual([]);
  });
});

describe('the exemptions', () => {
  it('cover a folder the repository does not hold', () => {
    expect([...created].filter((path) => existsSync(join(root, path)))).toEqual([]);
  });

  it('find a file named without its folder, and miss a name that is nowhere', () => {
    expect(resolves('site-env.ts')).toBe(true);
    expect(resolves('no-such-file.ts')).toBe(false);
    expect(resolves('src/lib/no-such-file.ts')).toBe(false);
  });
});

describe('the site-app names in README.md', () => {
  const templates = readdirSync(join(root, 'infra'))
    .filter((name) => name.endsWith('.yaml'))
    .map((name) => read(join('infra', name)))
    .join('\n');
  const names = [...new Set([...read('README.md').matchAll(/`(site-app-[\w-]+)`/g)].map((match) => match[1] ?? ''))];
  it('are each named in an infra template', () => {
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((name) => !new RegExp(`(?<![\\w-])${name}(?![\\w-])`).test(templates))).toEqual([]);
  });
});
