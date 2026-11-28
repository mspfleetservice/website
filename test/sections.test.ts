/** src/data/sections.ts: the home page's four sections, which the header menu, the footer menu and the page read. */
import { describe, expect, it } from 'vitest';
import { sections } from '../src/data/sections';

describe('sections', () => {
  it('lists the four sections in page order, with their menu labels and headings', () => {
    expect(sections).toEqual([
      { id: 'vehicles', label: 'Vehicles', title: 'Vehicles we service' },
      { id: 'services', label: 'Services', title: 'Services' },
      { id: 'how-it-works', label: 'How it works', title: 'How it works' },
      { id: 'location', label: 'Location', title: 'Location and hours' },
    ]);
  });

  it('gives each section a distinct id that a fragment names as written', () => {
    const ids = sections.map(({ id }) => id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(encodeURIComponent(id), id).toBe(id);
    for (const id of ids) expect(id, id).toMatch(/^[a-z]+(?:-[a-z]+)*$/);
  });
});
