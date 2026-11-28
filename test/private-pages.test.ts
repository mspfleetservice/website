/**
 * Checks the five private and signed-out pages of the shipped build, as
 * section 9.1 of the portal specification asks: each page's shell (section
 * 6.2), the element hooks the page scripts meet it through, its one script,
 * and every fixed text of sections 6.4 to 6.7, character for character. The
 * texts the scripts write later (loading, errors, rows) are the scripts' own
 * tests' to check.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ELEMENT_NODE, TEXT_NODE } from 'ultrahtml';
import { beforeAll, describe, expect, inject, it } from 'vitest';
import { readSiteEnv, type SiteEnv } from '../src/lib/site-env';
import { attribute, classes, decode, descendants, elements, loadPage, squash, stylesheet, textContent, type AnyNode, type ElementNode, type Page } from './html';

const SHOP = 'MSP Fleet Service';
const PHONE = '(651) 384-0011';
const TEL = 'tel:+16513840011';
const NO_JS = 'This page needs JavaScript. Turn it on, then reload the page.';

const FILES = {
  portal: 'portal/index.html',
  admin: 'admin/index.html',
  customer: 'admin/customer/index.html',
  signedOut: 'signed-out/index.html',
  noAccess: 'signed-out/no-access/index.html',
} as const;
type Name = keyof typeof FILES;
const NAMES = Object.keys(FILES) as Name[];
const SIGNED_IN: Name[] = ['portal', 'admin', 'customer'];

const TITLES: Record<Name, string> = {
  portal: `Your receipts | ${SHOP}`,
  admin: `Customers | ${SHOP}`,
  customer: `Customer | ${SHOP}`,
  signedOut: `Signed out | ${SHOP}`,
  noAccess: `No access | ${SHOP}`,
};
const HEADINGS: Record<Name, string> = {
  portal: 'Your receipts',
  admin: 'Customers',
  customer: 'Customer',
  signedOut: 'You are signed out.',
  noAccess: 'This login cannot open any receipts.',
};

/**
 * A text each page's entry module holds and no other page's does. The menu
 * module holds "aria-expanded" (src/scripts/menu.ts).
 */
const ENTRY_MARK: Record<Exclude<Name, 'noAccess'>, string> = {
  portal: 'Loading your receipts',
  admin: 'Invitation sent to',
  customer: 'This customer was not found.',
  signedOut: 'Sign-in did not finish. Try again.',
};

let dist: string;
let env: SiteEnv;
let pages: Record<Name, Page>;
let notFound: Page;
let home: Page;

beforeAll(() => {
  dist = inject('distDir');
  env = readSiteEnv(inject('siteEnv'));
  pages = Object.fromEntries(NAMES.map((name) => [name, loadPage(dist, FILES[name])])) as Record<Name, Page>;
  notFound = loadPage(dist, '404.html');
  home = loadPage(dist, 'index.html');
});

/** The text of an element as it reads in a line: its text nodes joined, with no break at the edges of inner elements, white space collapsed. */
function words(node: AnyNode): string {
  const visit = (current: AnyNode): string => {
    if (current.type === TEXT_NODE) return decode(current.value);
    if (current.type !== ELEMENT_NODE) return '';
    return ((current.children ?? []) as AnyNode[]).map(visit).join('');
  };
  return squash(visit(node));
}

/** The markup of the one element of a tag, as the build wrote it. */
function outer(page: Page, tag: string): string {
  const start = page.html.indexOf(`<${tag}`);
  const end = page.html.indexOf(`</${tag}>`);
  expect(start).toBeGreaterThan(-1);
  expect(page.html.indexOf(`<${tag}`, start + 1)).toBe(-1);
  return page.html.slice(start, end + tag.length + 3);
}

/** Whether node lies inside root. */
const within = (root: ElementNode, node: ElementNode): boolean => descendants(root).some((entry) => entry.node === node);

/** The code of every module script a page runs, each with the code of the chunks it imports from the build. */
function moduleCode(page: Page): string[] {
  const withImports = (code: string, seen: Set<string>): string => {
    const imported = [...code.matchAll(/(?:from|import)\s*["']\.\/([\w.-]+\.js)["']/g)].map((match) => match[1]!);
    return [code, ...imported.filter((file) => !seen.has(file)).map((file) => {
      seen.add(file);
      return withImports(readFileSync(join(dist, '_astro', file), 'utf8'), seen);
    })].join('\n');
  };
  return page.all('script[type="module"]').map((script) => {
    const src = attribute(script, 'src');
    if (src === undefined) return withImports(textContent(script), new Set());
    expect(src).toMatch(/^\/_astro\/[\w.-]+\.js$/);
    expect(existsSync(join(dist, src))).toBe(true);
    return withImports(readFileSync(join(dist, src), 'utf8'), new Set());
  });
}

/** The group of a field: its label, then its hint if it has one, then its error placeholder, then the input. */
function field(page: Page, id: string): { group: ElementNode; label: ElementNode; input: ElementNode; error: ElementNode } {
  const input = page.one(`input#${id}`);
  const groups = page.all('div.field').filter((group) => within(group, input));
  expect(groups, id).toHaveLength(1);
  const group = groups[0]!;
  const label = page.one(`label[for="${id}"]`);
  const error = page.one(`#${id}-error`);
  const hint = page.all(`#${id}-hint`);
  expect(elements(group)).toEqual([label, ...hint, error, input]);
  expect(error.name).toBe('p');
  expect(classes(error)).toEqual(['field-error']);
  expect(attribute(error, 'hidden')).toBe('');
  expect(words(error)).toBe('');
  expect(attribute(input, 'aria-invalid')).toBeUndefined();
  expect(attribute(input, 'maxlength')).toBeUndefined();
  expect(attribute(input, 'required')).toBeUndefined();
  if (hint.length > 0) expect(attribute(input, 'aria-describedby')).toBe(`${id}-hint`);
  else expect(attribute(input, 'aria-describedby')).toBeUndefined();
  return { group, label, input, error };
}

/** The visible names and the order of a container's buttons, each a dark outline button. */
function buttons(page: Page, root: ElementNode): string[] {
  return page.all('button', root).map((button) => {
    expect(classes(button)).toEqual(expect.arrayContaining(['button', 'button-outline-dark']));
    return words(button);
  });
}

describe('the private page shell (section 6.2)', () => {
  it('has the html element, the title and the head of the public pages, with noindex and no description, canonical link or structured data', () => {
    for (const name of NAMES) {
      const page = pages[name];
      expect(page.one('html').attributes, name).toMatchObject({ lang: 'en-US', class: 'no-js' });
      expect(words(page.one('title')), name).toBe(TITLES[name]);
      expect(page.all('meta[name="robots"]').map((meta) => attribute(meta, 'content')), name).toEqual(['noindex']);
      expect(page.all('meta[name="description"]'), name).toHaveLength(0);
      expect(page.all('link[rel="canonical"]'), name).toHaveLength(0);
      expect(page.all('script[type="application/ld+json"]'), name).toHaveLength(0);
      for (const selector of ['meta[charset]', 'meta[name="viewport"]', 'meta[name="theme-color"]', 'link[rel="icon"]', 'link[rel="preload"]']) {
        expect(page.one(selector).attributes, `${name} ${selector}`).toEqual(notFound.one(selector).attributes);
      }
    }
  });

  it('keeps the public pages indexable', () => {
    expect(home.all('meta[name="robots"]')).toHaveLength(0);
    expect(notFound.all('meta[name="robots"]')).toHaveLength(0);
  });

  it('has the skip link, the header and the footer of the 404 page', () => {
    for (const name of NAMES) {
      const page = pages[name];
      const skip = elements(page.one('body'))[0]!;
      expect(skip.attributes, name).toEqual({ class: 'skip-link', href: '#main' });
      expect(words(skip)).toBe('Skip to main content');
      expect(outer(page, 'header'), name).toBe(outer(notFound, 'header'));
      expect(outer(page, 'footer'), name).toBe(outer(notFound, 'footer'));
    }
  });

  it('names the API origin on main, and holds the content in one white band with one wrap under an h1 in .section-title', () => {
    for (const name of NAMES) {
      const page = pages[name];
      const main = page.one('main');
      expect(main.attributes, name).toEqual({ id: 'main', 'data-api-origin': `https://${env.apiDomain}` });
      const [band, ...others] = elements(main);
      expect(others, name).toHaveLength(0);
      expect(band!.name).toBe('section');
      expect(classes(band!)).toContain('band');
      expect(attribute(band!, 'data-band')).toBe('light');
      const [wrap, ...more] = elements(band!);
      expect(more, name).toHaveLength(0);
      expect(classes(wrap!)).toEqual(['wrap']);
      const headings = page.all('h1');
      expect(headings, name).toHaveLength(1);
      const h1 = headings[0]!;
      expect(elements(wrap!)).toContain(h1);
      expect(classes(h1)).toContain('section-title');
      expect(attribute(band!, 'aria-labelledby')).toBe(attribute(h1, 'id'));
      expect(words(h1), name).toBe(HEADINGS[name]);
    }
  });

  it('runs the no-js class swap, the menu and only its own entry module; no-access runs no entry module', () => {
    for (const name of NAMES) {
      const page = pages[name];
      const classic = page.all('script').filter((script) => attribute(script, 'type') === undefined);
      expect(classic, name).toHaveLength(1);
      expect(textContent(classic[0]!)).toBe("document.documentElement.classList.replace('no-js', 'js');");
      const code = moduleCode(page);
      expect(code, name).toHaveLength(name === 'noAccess' ? 1 : 2);
      expect(code.filter((module) => module.includes('aria-expanded')), `${name} menu`).toHaveLength(1);
      for (const [entry, mark] of Object.entries(ENTRY_MARK)) {
        expect(code.some((module) => module.includes(mark)), `${name} runs ${entry}`).toBe(entry === name);
      }
    }
  });

  it('inlines portal.css after site.css on the private pages only', () => {
    for (const name of NAMES) {
      const css = stylesheet(pages[name]);
      expect(css, name).toMatch(/\.table-scroll\{[^}]*overflow-x:auto[^}]*\}/);
      expect(css.indexOf('.table-scroll'), name).toBeGreaterThan(css.indexOf('.skip-link'));
      expect(css, name).toMatch(/\[hidden\]\{display:none!important\}/);
    }
    expect(stylesheet(home)).not.toContain('.table-scroll');
    expect(stylesheet(notFound)).not.toContain('.table-scroll');
  });
});

describe('the hooks of every signed-in page (section 6.2)', () => {
  it('has the hidden session line with an empty name and the Sign out button', () => {
    for (const name of SIGNED_IN) {
      const page = pages[name];
      const session = page.one('#session');
      expect(attribute(session, 'hidden'), name).toBe('');
      expect(elements(page.one('.wrap', page.one('main')))[0], name).toBe(session);
      const [sessionName, signOut] = elements(session);
      expect(sessionName!.attributes).toEqual({ id: 'session-name' });
      expect(words(sessionName!)).toBe('');
      expect(signOut!.attributes).toEqual({ id: 'sign-out', type: 'button', class: 'button button-outline-dark' });
      expect(words(signOut!)).toBe('Sign out');
    }
  });

  it('has the two empty live regions from the start, and the no-js paragraph', () => {
    for (const name of SIGNED_IN) {
      const page = pages[name];
      const status = page.one('#status');
      const alert = page.one('#alert');
      expect(attribute(status, 'role'), name).toBe('status');
      expect(attribute(alert, 'role'), name).toBe('alert');
      for (const region of [status, alert]) {
        // Empty, with no white space either, so CSS :empty collapses it until a script writes a notice.
        expect(elements(region), name).toHaveLength(0);
        expect(textContent(region), name).toBe('');
        expect(attribute(region, 'hidden')).toBeUndefined();
        expect(attribute(region, 'data-notice')).toBeUndefined();
      }
      const noJs = page.one('#no-js');
      expect(noJs.name).toBe('p');
      expect(words(noJs), name).toBe(NO_JS);
      expect(stylesheet(page)).toMatch(/\.js #no-js[,{]/);
    }
  });

  it('gives every button a type, and every input a label', () => {
    for (const name of NAMES) {
      const page = pages[name];
      for (const button of page.all('button')) expect(['button', 'submit'], `${name} ${words(button)}`).toContain(attribute(button, 'type'));
      for (const input of page.all('input')) expect(page.all(`label[for="${attribute(input, 'id')}"]`), name).toHaveLength(1);
    }
  });

  it('has no session line, notices or no-js paragraph on the signed-out pages', () => {
    for (const name of ['signedOut', 'noAccess'] as const) {
      for (const id of ['session', 'status', 'alert', 'no-js']) expect(pages[name].all(`#${id}`), `${name} #${id}`).toHaveLength(0);
    }
  });
});

describe('/portal/ (section 6.4)', () => {
  it('has the hidden receipts block with its heading, the empty text and an empty list', () => {
    const page = pages.portal;
    const receipts = page.one('#receipts');
    expect(attribute(receipts, 'hidden')).toBe('');
    const [heading, empty, list] = elements(receipts);
    expect(heading!.name).toBe('h2');
    expect(words(heading!)).toBe('Receipts');
    expect(empty!.attributes).toMatchObject({ id: 'receipts-empty', hidden: '' });
    expect(empty!.name).toBe('p');
    expect(words(empty!)).toBe(`No receipts yet. When ${SHOP} adds a receipt for your company, it shows up here.`);
    expect(list!.name).toBe('ul');
    expect(list!.attributes).toMatchObject({ id: 'receipts-list', role: 'list' });
    expect(elements(list!)).toHaveLength(0);
  });

  it('has the hidden "Try again" button', () => {
    const retry = pages.portal.one('#retry');
    expect(retry.name).toBe('button');
    expect(retry.attributes).toMatchObject({ type: 'button', hidden: '' });
    expect(words(retry)).toBe('Try again');
  });

  it('says below the list whom to call and how to reset the password', () => {
    const page = pages.portal;
    const help = page.one('.help');
    expect(page.html.indexOf('class="help"')).toBeGreaterThan(page.html.indexOf('id="receipts-list"'));
    expect(elements(help).map(words)).toEqual([
      `Questions about a receipt? Call ${SHOP} at ${PHONE}.`,
      'Forgot your password? Sign out, then choose "Forgot your password?" on the sign-in page.',
    ]);
    expect(page.one('a', help).attributes).toEqual({ class: 'text-link tel', href: TEL });
  });
});

describe('/admin/ (section 6.5)', () => {
  it('has the hidden customer list with the empty text and the table of five columns and no rows', () => {
    const page = pages.admin;
    const customers = page.one('#customers');
    expect(attribute(customers, 'hidden')).toBe('');
    const empty = page.one('#customers-empty');
    expect(empty.name).toBe('p');
    expect(attribute(empty, 'hidden')).toBe('');
    expect(within(customers, empty)).toBe(true);
    expect(words(empty)).toBe('No customers yet. Add the first one below.');
    const table = page.one('table#customers-table');
    expect(within(customers, table)).toBe(true);
    const scroller = page.all('.table-scroll').find((wrapper) => within(wrapper, table));
    expect(scroller).toBeDefined();
    const caption = page.one('caption', table);
    expect(caption.attributes).toEqual({ class: 'visually-hidden' });
    expect(words(caption)).toBe('Customers');
    const headers = page.all('thead th', table);
    expect(headers.map(words)).toEqual(['Company', 'Contact', 'Email', 'Login', 'Open']);
    for (const header of headers) expect(attribute(header, 'scope')).toBe('col');
    expect(classes(page.one('span', headers[4]!))).toEqual(['visually-hidden']);
    const bodies = page.all('tbody', table);
    expect(bodies).toHaveLength(1);
    expect(elements(bodies[0]!)).toHaveLength(0);
  });

  it('has the hidden "Try again" button', () => {
    const retry = pages.admin.one('#retry');
    expect(retry.attributes).toMatchObject({ type: 'button', hidden: '' });
    expect(words(retry)).toBe('Try again');
  });

  it('has the "Add customer" form: four labelled fields with their error placeholders, and the button', () => {
    const page = pages.admin;
    const form = page.one('form#add-customer');
    expect(attribute(form, 'novalidate')).toBe('');
    expect(attribute(form, 'action')).toBeUndefined();
    const block = page.all('.block').find((candidate) => within(candidate, form))!;
    expect(words(page.one('h2', block))).toBe('Add customer');
    const fields = [
      ['company-name', 'Company name', 'text'],
      ['contact-name', 'Contact name', 'text'],
      ['email', 'Email', 'email'],
      ['phone', 'Phone (optional)', 'tel'],
    ] as const;
    expect(page.all('input', form).map((input) => attribute(input, 'id'))).toEqual(fields.map(([id]) => id));
    for (const [id, label, type] of fields) {
      const parts = field(page, id);
      expect(words(parts.label)).toBe(label);
      expect(attribute(parts.input, 'type')).toBe(type);
      expect(within(form, parts.group)).toBe(true);
    }
    expect(attribute(page.one('#email'), 'spellcheck')).toBe('false');
    const submit = page.one('#add-submit');
    expect(submit.attributes).toMatchObject({ type: 'submit', class: expect.stringContaining('button button-outline-dark') });
    expect(words(submit)).toBe('Add customer and send invitation');
    expect(page.all('button', form)).toEqual([submit]);
  });
});

describe('/admin/customer/ (section 6.6)', () => {
  it('starts with the customer hidden and "Back to customers" hidden', () => {
    const page = pages.customer;
    expect(attribute(page.one('#customer'), 'hidden')).toBe('');
    const back = page.one('#back');
    expect(back.name).toBe('a');
    expect(back.attributes).toMatchObject({ href: '/admin/', class: 'text-link back', hidden: '' });
    expect(words(back)).toBe('Back to customers');
    expect(within(page.one('#customer'), back)).toBe(false);
  });

  it('lists the details in a dl: company, contact, email, phone and the login sentence, each empty', () => {
    const page = pages.customer;
    const list = page.one('dl', page.one('#customer'));
    const rows = elements(list);
    expect(rows.map((row) => words(page.one('dt', row)))).toEqual(['Company', 'Contact', 'Email', 'Phone', 'Login']);
    expect(rows.map((row) => attribute(page.one('dd', row), 'id'))).toEqual(['c-company', 'c-contact', 'c-email', 'c-phone', 'c-login']);
    for (const row of rows) expect(words(page.one('dd', row))).toBe('');
  });

  it('has the three login actions, each hidden until the customer loads', () => {
    const page = pages.customer;
    const actions = [
      ['resend', 'Send invitation again'],
      ['turn-off', 'Turn off login'],
      ['turn-on', 'Turn login back on'],
    ] as const;
    for (const [id, label] of actions) {
      const button = page.one(`#${id}`);
      expect(button.name).toBe('button');
      expect(button.attributes).toMatchObject({ type: 'button', class: 'button button-outline-dark', hidden: '' });
      expect(words(button)).toBe(label);
      expect(within(page.one('#customer'), button)).toBe(true);
    }
  });

  it('has the two closed confirmation dialogs: the question, then the action, then "Cancel"', () => {
    const page = pages.customer;
    const dialogs = [
      ['confirm-off', 'Turn off'],
      ['confirm-delete', 'Delete'],
    ] as const;
    for (const [id, action] of dialogs) {
      const dialog = page.one(`dialog#${id}`);
      expect(attribute(dialog, 'open'), id).toBeUndefined();
      const question = page.one('p', dialog);
      expect(words(question), id).toBe('');
      expect(attribute(question, 'id'), id).toBe(`${id}-text`);
      expect(attribute(dialog, 'aria-labelledby'), id).toBe(`${id}-text`);
      expect(buttons(page, dialog), id).toEqual([action, 'Cancel']);
      for (const button of page.all('button', dialog)) expect(attribute(button, 'type')).toBe('button');
      expect(page.html.indexOf(`id="${attribute(question, 'id')}"`)).toBeLessThan(page.html.indexOf(`>${action}</button>`));
      expect(within(page.one('#customer'), dialog)).toBe(false);
    }
  });

  it('has the "Add a receipt" form: the PDF file with its hint, the receipt date and the title, with their error placeholders', () => {
    const page = pages.customer;
    const form = page.one('form#upload');
    expect(attribute(form, 'novalidate')).toBe('');
    expect(attribute(form, 'action')).toBeUndefined();
    const block = page.all('.block').find((candidate) => within(candidate, form))!;
    expect(words(page.one('h2', block))).toBe('Add a receipt');
    expect(page.all('input', form).map((input) => attribute(input, 'id'))).toEqual(['file', 'date', 'title']);
    const file = field(page, 'file');
    expect(words(file.label)).toBe('PDF file');
    expect(file.input.attributes).toMatchObject({ type: 'file', accept: 'application/pdf' });
    const hint = page.one('#file-hint');
    expect(hint.name).toBe('p');
    expect(words(hint)).toBe('PDF, 4 MB or smaller');
    const date = field(page, 'date');
    expect(words(date.label)).toBe('Receipt date');
    expect(attribute(date.input, 'type')).toBe('date');
    const title = field(page, 'title');
    expect(words(title.label)).toBe('Title');
    expect(attribute(title.input, 'type')).toBe('text');
    const submit = page.one('#upload-submit');
    expect(submit.attributes).toMatchObject({ type: 'submit' });
    expect(words(submit)).toBe('Upload receipt');
    expect(page.all('button', form)).toEqual([submit]);
  });

  it('has the receipts block with its heading, the hidden empty text and an empty list, inside the customer', () => {
    const page = pages.customer;
    const list = page.one('ul#receipts-list');
    expect(attribute(list, 'role')).toBe('list');
    expect(elements(list)).toHaveLength(0);
    const block = page.all('.block').find((candidate) => within(candidate, list))!;
    expect(within(page.one('#customer'), block)).toBe(true);
    const [heading, empty] = elements(block);
    expect(heading!.name).toBe('h2');
    expect(words(heading!)).toBe('Receipts');
    expect(empty!.attributes).toMatchObject({ id: 'receipts-empty', hidden: '' });
    expect(words(empty!)).toBe('No receipts for this customer yet.');
  });
});

describe('/signed-out/ and /signed-out/no-access/ (section 6.7)', () => {
  const LINKS = [
    { text: 'Sign in to see your receipts', href: '/portal/' },
    { text: 'Shop staff sign in', href: '/admin/' },
  ];
  const links = (page: Page): { text: string; href: string | undefined }[] =>
    page.all('a', page.one('main')).map((link) => {
      expect(classes(link)).toContain('text-link');
      return { text: words(link), href: attribute(link, 'href') };
    });

  it('gives /signed-out/ the heading the script changes, and the two sign-in links', () => {
    const page = pages.signedOut;
    expect(attribute(page.one('h1'), 'id')).toBe('heading');
    expect(links(page)).toEqual(LINKS);
    const wrap = page.one('.wrap', page.one('main'));
    expect(elements(wrap).map((child) => child.name)).toEqual(['h1', 'ul']);
  });

  it('gives /signed-out/no-access/ the sentence with the phone, then the two sign-in links', () => {
    const page = pages.noAccess;
    const main = page.one('main');
    const sentence = page.one('p', main);
    expect(words(sentence)).toBe(`It may be turned off. Call ${SHOP} at ${PHONE}.`);
    expect(page.one('a', sentence).attributes).toEqual({ class: 'text-link tel', href: TEL });
    expect(links(page)).toEqual([{ text: PHONE, href: TEL }, ...LINKS]);
    const wrap = page.one('.wrap', main);
    expect(elements(wrap)).toEqual([page.one('h1'), sentence, page.one('ul', main)]);
  });
});
