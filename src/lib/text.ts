/**
 * Words in running text joined as a list: "a", "a and b", "a, b and c". No
 * comma before "and", as the owner writes the specialty.
 */
export function listText(items: readonly string[]): string {
  if (items.length === 0) throw new Error('Nothing to list');
  if (items.length === 1) return items[0]!;
  return `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

/** The text with its first letter capitalized, to start a sentence. */
export function capitalized(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Splits running text for the Whole Parts Rule in DESIGN.md: a word joined
 * by a hyphen or a dash ("one-off", "north–south") is a whole part, which
 * the page keeps on one line. Line breaking allows a break after a hyphen and
 * after an en dash (Unicode UAX #14), so without this "one-" could end a
 * line. A no-break space is not part of a word here; it holds the next word
 * on the same line by itself.
 */
export function wholeParts(text: string): { text: string; whole: boolean }[] {
  return text
    .split(/(\S+[-‐–]\S+)/u)
    .map((part, index) => ({ text: part, whole: index % 2 === 1 }))
    .filter(({ text: part }) => part !== '');
}
