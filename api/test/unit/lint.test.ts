/**
 * Only the logger writes output (section 4.1). No file in api/src other than
 * src/lib/log.ts uses `console`, `process.stdout` or `process.stderr`, so no
 * request value can reach a log line except through the logger's allow-list.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const apiRoot = fileURLToPath(new URL('../../', import.meta.url));
const sourceRoot = join(apiRoot, 'src');

/** The one file allowed to write output. */
const LOGGER = ['src', 'lib', 'log.ts'].join('/');

/** Every script file under a folder, as paths relative to api/ with forward slashes. */
function scriptFiles(folder: string): string[] {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(?:[cm]?[jt]s|tsx|jsx)$/.test(entry.name))
    .map((entry) => relative(apiRoot, join(entry.parentPath, entry.name)).split(sep).join('/'))
    .sort();
}

const OUTPUT = /\bconsole\s*(?:\.|\[|\?\.)|\bprocess\s*\.\s*(?:stdout|stderr)\b|\bprocess\s*\[\s*['"`](?:stdout|stderr)['"`]\s*\]/;

/** The 1-based numbers of the lines that write output. */
function outputLines(text: string): number[] {
  return text.split('\n').flatMap((line, index) => (OUTPUT.test(line) ? [index + 1] : []));
}

describe('the output rule', () => {
  const files = scriptFiles(sourceRoot);

  it('scans the API sources, the logger among them', () => {
    expect(files).toContain('src/routes.ts');
    expect(files).toContain(LOGGER);
    expect(files.length).toBeGreaterThan(2);
  });

  it('finds no console, process.stdout or process.stderr in api/src outside log.ts', () => {
    const offenders = files
      .filter((file) => file !== LOGGER)
      .flatMap((file) => outputLines(readFileSync(join(apiRoot, file), 'utf8')).map((line) => `${file}:${line}`));
    expect(offenders).toEqual([]);
  });

  it('would catch each way of writing output', () => {
    for (const sample of [
      'console.log(event)',
      'console .error(x)',
      "console['warn'](x)",
      'globalThis.console?.info(x)',
      'process.stdout.write(x)',
      'process . stderr.write(x)',
      "process['stdout'].write(x)",
    ]) {
      expect(outputLines(`const a = 1;\n${sample};`), sample).toEqual([2]);
    }
  });

  it('does not flag words that only contain the names', () => {
    expect(outputLines('const consoleLike = 1; const myprocess = { stdout: 1 }; myconsole.log(1);')).toEqual([]);
  });
});
