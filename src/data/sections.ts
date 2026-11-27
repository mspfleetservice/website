/** The page's four sections, in page order: the id is the anchor, the label is the menu's, the title is the heading. */
export const sections = [
  { id: 'vehicles', label: 'Vehicles', title: 'Vehicles we service' },
  { id: 'services', label: 'Services', title: 'Services' },
  { id: 'how-it-works', label: 'How it works', title: 'How it works' },
  { id: 'location', label: 'Location', title: 'Location and hours' },
] as const;
export type SectionId = (typeof sections)[number]['id'];
