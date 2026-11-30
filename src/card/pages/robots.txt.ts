/**
 * The card's robots.txt: public/robots.txt, the site's one robots.txt,
 * served as it is. The card's own public folder, public-card/, holds only
 * its favicon, so both designs answer /robots.txt with the same file, and
 * test/not-found.test.ts checks each build's copy byte for byte. A build
 * writes the body of a static endpoint to the file its name gives
 * (https://docs.astro.build/en/guides/endpoints/).
 */
import robots from '../../../public/robots.txt?raw';

export const GET = (): Response => new Response(robots);
