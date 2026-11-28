/**
 * The HTML-sink lint (sections 6 and 9.1 of the portal specification): the
 * pages show user data only as text or as elements a script creates, so no
 * file under src/ uses innerHTML, outerHTML, insertAdjacentHTML or
 * document.write. A page's scripts reach the document through a parameter
 * (doc), so a write on any receiver counts, and writeln with it.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('..', import.meta.url));

/** The sinks, each as it is written in source. */
const sinks = /\b(?:innerHTML|outerHTML|insertAdjacentHTML)\b|\.\s*write(?:ln)?\s*\(/;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

const sourceFiles = files(join(root, 'src')).map((path) => relative(root, path));

describe('HTML sinks', () => {
  it('finds each sink in any form', () => {
    for (const sample of [
      'row.innerHTML = title;',
      "row['outerHTML'] = title;",
      "list.insertAdjacentHTML('beforeend', title);",
      'document.write(title);',
      'doc.write (title);',
      'doc.writeln(title);',
    ]) {
      expect(sample).toMatch(sinks);
    }
  });

  it('lets text and created elements pass', () => {
    for (const sample of [
      'row.textContent = title;',
      'list.replaceChildren(row);',
      "doc.createElement('li');",
      "set:html={noJsScript}",
      'writeFileSync(path, text);',
      'This page needs JavaScript.',
    ]) {
      expect(sample).not.toMatch(sinks);
    }
  });

  it('scans every file under src/, the browser scripts among them', () => {
    for (const path of ['api.ts', 'portal.ts', 'admin.ts', 'admin-customer.ts', 'signed-out.ts', 'menu.ts', 'app-shell.ts']) {
      expect(sourceFiles).toContain(join('src', 'scripts', path));
    }
    expect(sourceFiles).toContain(join('src', 'lib', 'format.ts'));
  });

  it('appears in no file under src/', () => {
    const offenders = sourceFiles.filter((path) => sinks.test(readFileSync(join(root, path), 'utf8')));
    expect(offenders).toEqual([]);
  });
});
