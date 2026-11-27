import { describe, expect, it } from 'vitest';
import { capitalized, listText, wholeParts } from '../src/lib/text';

describe('listText', () => {
  it('joins one, two and three items as running text, with no comma before "and"', () => {
    expect(listText(['a'])).toBe('a');
    expect(listText(['a', 'b'])).toBe('a and b');
    expect(listText(['a', 'b', 'c'])).toBe('a, b and c');
  });

  it('refuses an empty list', () => {
    expect(() => listText([])).toThrow();
  });
});

describe('capitalized', () => {
  it('capitalizes the first letter', () => {
    expect(capitalized('seven days a week')).toBe('Seven days a week');
  });

  it('leaves a text that starts with a capital, and an empty text, as they are', () => {
    expect(capitalized('Open')).toBe('Open');
    expect(capitalized('')).toBe('');
  });
});

describe('wholeParts', () => {
  it('marks each word joined by a hyphen or a dash as a whole part', () => {
    expect(wholeParts('one-off and north–south ok')).toEqual([
      { text: 'one-off', whole: true },
      { text: ' and ', whole: false },
      { text: 'north–south', whole: true },
      { text: ' ok', whole: false },
    ]);
  });

  it('ends a whole part at a no-break space', () => {
    expect(wholeParts('Minneapolis–Saint Paul area')).toEqual([
      { text: 'Minneapolis–Saint', whole: true },
      { text: ' Paul area', whole: false },
    ]);
  });

  it('gives a text without a hyphen or a dash as one plain part', () => {
    expect(wholeParts('By phone, text or email.')).toEqual([{ text: 'By phone, text or email.', whole: false }]);
  });

  it('gives the text back when the parts are joined', () => {
    for (const text of ['one-off and north–south ok', 'Minneapolis–Saint Paul area', 'Light-duty delivery vehicles', 'plain']) {
      expect(
        wholeParts(text)
          .map(({ text: part }) => part)
          .join(''),
      ).toBe(text);
    }
  });
});
