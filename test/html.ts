/**
 * Reading a built page with ultrahtml, shared by test/page.test.ts,
 * test/options.test.ts and test/not-found.test.ts: entity decoding, the text
 * of a node in document order (section 3.13 of the site specification), and
 * small element helpers.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { COMMENT_NODE, ELEMENT_NODE, TEXT_NODE, parse, type ElementNode } from 'ultrahtml';
import { querySelector, querySelectorAll } from 'ultrahtml/selector';

export type AnyNode = ReturnType<typeof parse>;
export type { ElementNode };

export const NBSP = ' ';
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: NBSP };

export function decode(text: string): string {
  return text.replace(/&(#?\w+);/g, (match, name: string) => ENTITIES[name] ?? match);
}

export const classes = (node: ElementNode): string[] => (node.attributes['class'] ?? '').split(/\s+/).filter(Boolean);

/** Inline elements whose edges are not word boundaries. */
const INLINE = ['span', 'time', 'wbr'];

/**
 * The text of a node in document order. Scripts, styles and templates carry
 * no text. The edges of every other element count as spaces, since on the
 * page each one is a block or a whole word, except the inline span, time and
 * wbr: a span or a time sits inside running text ("9:00 PM, seven" has no
 * space before the comma), and wbr only marks where the email may break.
 * skip leaves out the elements it returns true for, with their content.
 */
export function textOf(node: AnyNode, skip: (element: ElementNode) => boolean = () => false): string {
  if (node.type === TEXT_NODE) return decode(node.value);
  if (node.type === COMMENT_NODE) return '';
  if (node.type === ELEMENT_NODE) {
    if (['script', 'style', 'template', 'head'].includes(node.name)) return '';
    if (skip(node)) return '';
  }
  const inner = (node.children ?? []).map((child: AnyNode) => textOf(child, skip)).join('');
  return node.type === ELEMENT_NODE && !INLINE.includes(node.name) ? ` ${inner} ` : inner;
}

/** Collapses white space, no-break spaces included, and trims the ends. */
export function squash(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** The text of a node as section 3.13 reads it: squash(textOf(node)). */
export const text = (node: AnyNode, skip?: (element: ElementNode) => boolean): string => squash(textOf(node, skip));

export const attribute = (node: ElementNode, name: string): string | undefined => {
  const value = node.attributes[name];
  return value === undefined ? undefined : decode(value);
};

/** The element children of a node. */
export const elements = (node: ElementNode): ElementNode[] =>
  (node.children as AnyNode[]).filter((child) => child.type === ELEMENT_NODE) as ElementNode[];

/** The raw text of a script or style element. */
export const textContent = (node: ElementNode): string => (node.children as AnyNode[]).map((child) => child.value as string).join('');

/** Every element under a node in document order, each with its ancestors, nearest last. */
export function descendants(root: AnyNode): { node: ElementNode; ancestors: ElementNode[] }[] {
  const found: { node: ElementNode; ancestors: ElementNode[] }[] = [];
  const visit = (node: AnyNode, ancestors: ElementNode[]): void => {
    for (const child of (node.children ?? []) as AnyNode[]) {
      if (child.type !== ELEMENT_NODE) continue;
      found.push({ node: child as ElementNode, ancestors });
      visit(child, [...ancestors, child as ElementNode]);
    }
  };
  visit(root, []);
  return found;
}

/** A parsed page with selector helpers. */
export interface Page {
  html: string;
  document: AnyNode;
  one(selector: string, root?: AnyNode): ElementNode;
  all(selector: string, root?: AnyNode): ElementNode[];
}

export function loadPage(dir: string, file: string): Page {
  const html = readFileSync(join(dir, file), 'utf8');
  const document = parse(html);
  const all = (selector: string, root: AnyNode = document): ElementNode[] => querySelectorAll(root, selector) as ElementNode[];
  const one = (selector: string, root: AnyNode = document): ElementNode => {
    const node = querySelector(root, selector) as ElementNode | undefined;
    if (!node) throw new Error(`No element matches ${selector}`);
    return node;
  };
  return { html, document, one, all };
}

/** The CSS of the page's inlined style elements, joined. */
export const stylesheet = (page: Page): string => page.all('style').map(textContent).join('');
