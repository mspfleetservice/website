# MSP Fleet Service

## What this is

The website of MSP Fleet Service, a fleet repair shop in Bloomington, Minnesota. It is one home page with a menu (Vehicles, Services, How it works, Location), a 404 page and `robots.txt`.

The site is built with [Astro](https://docs.astro.build) into static HTML with one inlined stylesheet, one inlined module script, one font file, the eight make logos and a favicon. Each page also carries a one-line inline script that marks the page as scripted, and the home page carries its structured data. The site loads nothing from another origin.

## Commands

Run these from the project root. They need Node 24 and pnpm 12.15.0, the version the `packageManager` field in `package.json` names.

| Command | What it does |
|---|---|
| `pnpm install` | Installs the exact versions in `pnpm-lock.yaml`. |
| `pnpm dev` | Starts the development server. |
| `pnpm build` | Writes the static site to `dist/`. |
| `pnpm preview` | Serves `dist/` locally on port 4321 (`--port` changes it). With `--background` it keeps running, and `pnpm astro preview stop` stops it. With `--host 0.0.0.0`, other devices on the same network can open it at this computer's network address; it serves only the built files in `dist/`. |
| `pnpm check` | Type-checks the project with `astro check`. |
| `pnpm test` | Runs the Vitest suite, including tests of the built pages. |
| `pnpm validate` | Checks `dist/index.html` and `dist/404.html` with [html-validate](https://html-validate.org) 11.21.1 and the settings in `.htmlvalidate.json`. Run it after `pnpm build`. |

Every Astro script sets `ASTRO_TELEMETRY_DISABLED=1`, so Astro sends no usage data. Dependencies are pinned to exact versions (`saveExact` in `pnpm-workspace.yaml`), and `pnpm-workspace.yaml` names the only package allowed to run an install script.

## Where things live

| Path | Holds |
|---|---|
| `astro.config.mjs` | The Astro settings: `site`, the address the site is published at, and the inlined stylesheet. |
| `src/data/business.ts` | Every business fact: the name, the legal name, the headline, the description, the lede, the specialty, the area, the vehicle classes, the makes, the services, the steps, the hours, the phone, the email, the address and the trademark notice. |
| `src/data/options.ts` | The two switches: the customer login path and the two photos. |
| `src/data/sections.ts` | The four page sections: the anchor, the menu label and the heading of each. |
| `src/lib/links.ts` | The `tel:`, `mailto:` and Google Maps directions links, and `sitePathHref` for a link to a page of this site. |
| `src/lib/address.ts` | The address on one line. |
| `src/lib/hours.ts` | Times as the pages and the structured data write them, and the words for the open days. |
| `src/lib/text.ts` | Lists, capitals and whole parts in running text. |
| `src/lib/photo.ts` | The checks a configured photo must pass, and the photo widths. |
| `src/lib/structuredData.ts` | The JSON-LD in the home page's head. |
| `src/layouts/Page.astro` | The document shell of both pages: the head, the skip link, the header, the slot for `main`, the footer and the scripts. |
| `src/components/Header.astro` | The sticky black header: the name, the Main navigation (the menu button and its panel with the menu) and the header Call. |
| `src/components/Footer.astro` | The black footer. |
| `src/components/Icon.astro` | The six interface icons: phone, pin, clock, person, menu and close. |
| `src/components/VehicleDrawing.astro` | The three vehicle line drawings, chosen by vehicle id. |
| `src/components/ServiceIcon.astro` | The three service icons: a drop, a wrench and a gauge. |
| `src/components/OpenHours.astro` | The hours sentence with its two `time` elements. |
| `src/components/Photo.astro` | One configured photo, rendered with Astro's `<Picture>`. |
| `src/components/Words.astro` | Running text with every hyphenated or dashed word kept whole. |
| `src/scripts/menu.ts` | The menu button's disclosure script and the menu links' move to a section of the same page, bundled into the pages' one module script. |
| `src/pages/index.astro` | The home page. |
| `src/pages/404.astro` | The 404 page. |
| `src/styles/site.css` | The one stylesheet. |
| `src/assets/makes/*.svg` | The eight make logos, one file per make, named by the make's id. |
| `public/favicon.svg` | The favicon: a white M on a black square. |
| `public/robots.txt` | Allows all crawling. |
| `test/global-setup.ts` | Builds the shipped site and the options build into one temporary folder before the tests, and deletes it afterward; `dist/` is never touched. |
| `test/astro.options.config.mjs` | The Astro settings of the options build, with both switches on. |
| `test/fixtures/options.ts` | The switches as the options build sets them: the login at `/portal/` and both photos. |
| `test/fixtures/test-photo.jpg` | A plain synthetic test image, 2400 by 1600 pixels, used only by the options build. It never ships. |
| `test/html.ts` | Shared helpers for reading a built page. |
| `test/page.test.ts` | The built home page: content, landmarks, headings, links, lists, hours, whole words, addresses, logos, head, scripts and stylesheet. |
| `test/options.test.ts` | The options build: the customer login, the two photos and the rest of the page. |
| `test/not-found.test.ts` | The 404 page and `robots.txt`. |
| `test/single-source.test.ts` | The single-source rules below, the logo files, and what `public/` and `src/assets/` hold. |
| `test/links.test.ts`, `test/hours.test.ts`, `test/text.test.ts`, `test/photo.test.ts`, `test/structuredData.test.ts` | Unit tests of the libraries. |
| `vitest.config.ts` | The Vitest settings. |
| `.htmlvalidate.json` | The html-validate settings for `pnpm validate`. |
| `tsconfig.json` | The TypeScript settings, Astro's strict preset. |
| `pnpm-workspace.yaml` | Exact versions, and the one package approved to run an install script. |
| `.github/workflows/deploy.yml` | The workflow that builds the site and publishes it to GitHub Pages. |
| `DESIGN.md` | The visual system. |

## Changing a fact

Edit `src/data/business.ts`. Both pages, their titles, the meta description, the header, the footer, the links and the structured data read from it. Run `pnpm test` and `pnpm build` after the change.

Each fact is written there and nowhere else. `test/single-source.test.ts` fails if another file under `src/` or `public/` spells one out: the name and the legal name; the phone number; the email; the street; the city, ZIP code and state name; the specialty; the area; the make names; the service names, the headline and the service lines; the steps; the lede; the trademark notice; the opening times; the day names; and the after-hours drop-off. The one exception is the words for the open days ("seven days a week"), which `src/lib/hours.ts` builds from the days in the data and is the only file allowed to write. The test also fails if a string in the data outside `hours` restates the hours.

A make's name is written only in the data file. Its id, the name in lowercase with spaces as hyphens (`mercedes-benz`), names the logo file, `src/assets/makes/{id}.svg`, and the CSS class `.make-{id}`; the test checks that every id is its name's slug, that there is exactly one logo file per make, and that no logo file carries a make's name in any letter case. A new make needs its logo file, or the build stops with "No logo file for the make …".

The hours are `business.hours`: the open days in week order, and the opening and closing times as `HH:MM` on the 24-hour clock. If the shop closes a day, `days` becomes the open days, and every sentence that names them follows. The legal name is kept in the data file, and the pages do not show it.

## The two switches

`src/data/options.ts` holds what the owner switches on. Each switch is set there and nowhere else, and while it is `null` the pages show its off state. Both are off in this build, and `test/single-source.test.ts` checks that they are.

- **The customer login.** Set `customerLoginPath` to the site path of the login page, such as `/portal/`. A "Customer login" link then appears last in the header menu, with a person icon, and last in the footer menu, on both pages. The value must be a path on this site, one leading slash and no white space; a full URL, a protocol-relative `//host` or a relative path stops the build with "Not a site path: …". While it is `null`, nothing about the login renders.
- **The photos.** Each of the two slots, `photos.opening` and `photos.location`, takes `{ image, alt }`:
  1. Put the photo in `src/assets/photos/` (for example `opening.jpg` or `location.jpg`): JPEG or PNG, landscape, at least 2400 by 1600 pixels, with the subject inside the middle 60 percent of the frame, because the crops run from about 0.9:1 to 16:9.
  2. Import it in `src/data/options.ts` and set `image` to it and `alt` to a short sentence that says what the photo shows, such as "A shuttle van on a lift in the service bay." The alternative text does not start with "Photo of", "Image of" or "Picture of".
  3. Build. `src/lib/photo.ts` stops the build with a message that names the slot when the photo is portrait, smaller than 2400 by 1600, or has empty alternative text or text that starts by saying it is an image.

  `Photo.astro` writes AVIF and WebP at 640, 960, 1280, 1600, 1920 and 2400 pixels wide, with a fallback in the photo's own format. The opening's photo loads at once with high priority, because it is the largest element of the first screen; the location's photo loads lazily. A slot without a photo shows its designed no-photo layout, never a placeholder. `src/assets/` holds only the logos and the photos `src/data/options.ts` imports.

## The page

- **Head.** The language is `en-US`. The title is "MSP Fleet Service | Fleet maintenance and repair in Bloomington, MN", and the meta description "Maintenance and repair for limousines, shuttle vans and light-duty delivery vehicles in the Minneapolis–Saint Paul area. Open 6:00 AM to 9:00 PM, seven days a week." Then a canonical link to `https://mspfleetservice.com/`, `theme-color` `#000000`, the favicon, one font preload, and JSON-LD of type `AutoRepair`, following [Google's LocalBusiness documentation](https://developers.google.com/search/docs/appearance/structured-data/local-business). The JSON-LD carries what the page shows: the name, the description, the page's `url` (the same address as the canonical link), the phone in E.164 form, the email, the postal address and the opening hours as one `openingHoursSpecification` entry (the open days, `06:00:00` to `21:00:00`, in the `hh:mm:ss` format the documentation asks for). The canonical link and the `url` are built from `site` in `astro.config.mjs`. There are no Open Graph tags, no `robots` meta, and no `image`, `logo` or `geo` in the JSON-LD.
- **Landmarks.** The `header` is the banner and holds the navigation landmark "Main" at every width, with the panel open or closed. `main` holds five named regions: the opening, named by its `h1`, and the four sections, named by their `h2` headings. The `footer` is the contentinfo and holds the navigation landmark "Footer".
- **Headings.** `h1` "Fleet maintenance and repair"; `h2` "Vehicles we service" with an `h3` for each vehicle class and "Makes we service"; `h2` "Services" with an `h3` for each service; `h2` "How it works"; `h2` "Location and hours" with the `h3` headings Address, Hours, Phone and Email; and in the footer the `h2` headings Address, Contact, Hours and Menu. Nothing is deeper than `h3`.
- **Links.** Nineteen links, in this order, by accessible name:

  | # | Name | Goes to |
  |---|---|---|
  | 1 | Skip to main content | `#main` |
  | 2 | MSP Fleet Service | `/` |
  | 3–6 | Vehicles, Services, How it works, Location | `#vehicles`, `#services`, `#how-it-works`, `#location` |
  | 7, 8 | Call (651) 384-0011 (the header Call, the opening's Call) | `tel:+16513840011` |
  | 9, 10 | Get directions (the opening, the address fact) | the Google Maps directions link |
  | 11, 12 | (651) 384-0011; service@mspfleetservice.com (the facts) | `tel:`; `mailto:` |
  | 13–15 | Get directions; (651) 384-0011; service@mspfleetservice.com (the footer) | the same three |
  | 16–19 | Vehicles, Services, How it works, Location (the footer menu) | as 3–6 |

  With the customer login on, "Customer login" follows link 6 and link 19. The one button is the menu button. No link opens a new window or carries `tabindex`, each link's name contains its visible text, and links with the same name always go to the same place. Icons are `aria-hidden`. The phone is a global `tel:` URI (RFC 3966). The email is a `mailto:` URI with the characters RFC 6068 reserves percent-encoded. Directions open `https://www.google.com/maps/dir/?api=1&destination=...` with the address URL-encoded, and the visitor's own location is the start. On the 404 page the menu links lead to `/#vehicles` and the other sections of the home page.
- **Lists.** The menu (4 links), the vehicle classes (3), the makes (8), the services (3), the steps (4, an `ol`, because their order is the information, each number real text in its step) and the footer menu (4). Below 70rem the closed panel is not rendered, so its list appears when the panel opens.
- **Hours.** The opening, the Hours fact and the footer state the hours in one sentence from `OpenHours.astro`, with the times in `time` elements, `datetime="06:00"` and `datetime="21:00"`. The after-hours drop-off note follows in the Hours fact and in the footer.
- **The 404 page.** `src/pages/404.astro` is written to `dist/404.html`: the same header and footer, the headline "Page not found", the sentence "There is no page at this address." and a link styled as a button, "Go to the home page". Its title is "Page not found | MSP Fleet Service"; it has no description, canonical link or JSON-LD. Every asset address is root-relative, so the page is styled at any depth.
- **`robots.txt`.** Two lines, `User-agent: *` and `Allow: /`, which [Google's robots.txt guide](https://developers.google.com/search/docs/crawling-indexing/robots/create-robots-txt) describes as allowing the whole site to be crawled. There is no sitemap, so there is no `Sitemap:` line.

The site has no analytics, embeds, map or cookie banner, and it sets no cookies.

## The logos

The makes are shown as their logos. Each file comes from Wikimedia Commons:

| Make | Source page | License on Commons | Trademark tag on Commons |
|---|---|---|---|
| Ford | https://commons.wikimedia.org/wiki/File:Ford_logo_flat.svg | Public domain | Yes |
| Chevrolet | https://commons.wikimedia.org/wiki/File:Chevrolet-logo.svg | Public domain | Yes |
| Cadillac | https://commons.wikimedia.org/wiki/File:Cadillac_Logo_2021.svg | Public domain (below the threshold of originality) | No tag on the Commons page |
| Mercedes-Benz | https://commons.wikimedia.org/wiki/File:Mercedes-Benz_Star_2022.svg | Public domain | Yes |
| Dodge | https://commons.wikimedia.org/wiki/File:Dodge_black_logo.svg | Public domain | Yes |
| Ram | https://commons.wikimedia.org/wiki/File:Ram_Trucks_2025_wordmark.svg | Public domain | Yes |
| GMC | https://commons.wikimedia.org/wiki/File:GMC-Logo.svg | Public domain | Yes |
| Volvo | https://commons.wikimedia.org/wiki/File:Volvo-Iron-Mark-Black.svg | Public domain | Yes |

Public domain on Commons covers copyright only. The names and logos remain their owners' trademarks, and the footer says so: "Manufacturer names and logos are trademarks of their owners. MSP Fleet Service is an independent repair shop and is not affiliated with these manufacturers." The logos keep their own colors and are shown unaltered.

- **Optimization.** The files were optimized with SVGO 4.1.0, the copy Astro installs. Comments, metadata, editor data, titles and descriptions and the root's `class`, `id`, `version`, `x` and `y` were stripped, and the default preset ran at five decimals with every plugin that moves geometry turned off: `mergePaths`, `convertPathData`, `convertTransform`, `collapseGroups`, `moveGroupAttrsToElems`, `convertShapeToPath`, `removeHiddenElems`, `cleanupNumericValues`, `removeUselessStrokeAndFill`, `removeUnknownsAndDefaults`, `convertColors` and `inlineStyles`. Each of those changed edge pixels, so none ran. `chevrolet.svg` carries a `viewBox` the Commons file lacks, so it scales; every other file keeps its source geometry.
- **Verifying a replacement.** The comparison script `compare-logos.mjs`, kept with the local working materials and not published, draws each original and its optimized copy at 1×, 2×, 3× and 8× of the largest box the page draws it in, in Chromium and WebKit, and compares every pixel. The shipped files scored a largest difference of 0 in all 64 comparisons, and a replacement passes only with the same result.
- **Size limits.** `test/single-source.test.ts` allows no file over 112,000 bytes, Chevrolet at most 34,000, every other make except GMC at most 11,000, and the eight together at most 180,000 bytes. GMC is the heavy one (110,707 bytes): its chrome effect is drawn with many gradients, and making it lighter would mean redrawing it. The test also refuses a script, a style element, a foreign object, an embedded image or any `href` that leaves the file.
- **On the page.** Each logo is an `img` whose alternative text is the make's name, with the `width` and `height` Astro reads from the file, `loading="lazy"` and `decoding="async"`. Astro writes each file unchanged under `/_astro/`.

## The font

The one family is Archivo, from `@fontsource-variable/archivo` 5.3.0, pinned exactly. The site ships one file, `archivo-latin-wdth-normal.woff2` (90,104 bytes), which holds the Latin subset with both axes, weight 100–900 and width 62–125 percent. The stylesheet's `@font-face` and the preload in `Page.astro` name the same hashed file, and the face uses `font-display: swap`. Archivo is licensed under the SIL Open Font License 1.1, as the package's `LICENSE` file states.

## Deployment

The site is published with GitHub Pages from the public repository `mspfleetservice/mspfleetservice.github.io` and served at https://mspfleetservice.com. Every push to the `main` branch runs `.github/workflows/deploy.yml`, the workflow in [Astro's GitHub Pages guide](https://docs.astro.build/en/guides/deploy/github/): `withastro/action` installs the dependencies with the pnpm version in `packageManager`, builds the site and uploads `dist/`, and `actions/deploy-pages` publishes it. The workflow can also be started by hand from the repository's Actions tab.

The custom domain is set in the repository's Pages settings. The project has no `CNAME` file, because GitHub ignores one for a site published by a custom GitHub Actions workflow ([GitHub's custom domain documentation](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/managing-a-custom-domain-for-your-github-pages-site)). The repository is named `<account>.github.io`, so the site sits at the root path and Astro needs no `base`.

GitHub Pages answers any missing address with the root `404.html` and status 404 ([GitHub's custom 404 documentation](https://docs.github.com/en/pages/getting-started-with-github-pages/creating-a-custom-404-page-for-your-github-pages-site)). Google does not index an address that answers 404, so the page needs no `noindex`.

The site's source writes the domain once, as `site` in `astro.config.mjs`. The canonical link and the JSON-LD `url` are built from it. `test/page.test.ts` checks both against it, and `test/single-source.test.ts` fails if the site's address appears anywhere under `src/` or `public/`. The email address is at the same domain, so the domain name appears there once more, inside the email in `src/data/business.ts`.

## Design

[DESIGN.md](DESIGN.md) describes the visual system: the colors, the type, the layout and its breakpoints, the rules, the drawings and icons, the components, their states and the motion. Some engineering choices behind it are explained here, because the code alone does not say why.

- **The menu is a disclosure, not a menu widget.** Below 70rem the menu button opens and closes the panel as in the [WAI-ARIA APG disclosure navigation example](https://www.w3.org/WAI/ARIA/apg/patterns/disclosure/examples/disclosure-navigation/): a real `button` with `aria-expanded` and `aria-controls`. The panel holds ordinary site links, so it has no `role="menu"`, no arrow-key movement and no focus trap, which the APG keeps for application menus. Enter and Space toggle it, focus stays on the button when it opens, Escape closes it and returns focus to the button, focus that leaves the header closes it, following a link closes it, and crossing 70rem resets it to closed.
- **The button sits inside the `nav`.** The button and the panel it controls are both inside `nav[aria-label="Main"]`, as in the APG example and [GOV.UK's service navigation](https://design-system.service.gov.uk/components/service-navigation/), so the Main navigation landmark exists at every width, with the panel closed too.
- **The dim closes on `click`, on the header.** The dim over the page is the header's `::after`, so a tap on it targets the header itself. `src/scripts/menu.ts` closes the panel on `click`, not on `pointerdown`: the dim is still in place when the browser dispatches the click, so the tap never reaches the link under it. The listener sits on the header, not on the document, so the element a tap targets carries the listener: [Apple's Safari event handling guide](https://developer.apple.com/library/archive/documentation/AppleApplications/Reference/SafariWebContent/HandlingEvents/HandlingEvents.html) says that on iOS "If the user taps a nonclickable element, no events are generated", but it does not define clickable, and headless WebKit does not reproduce iOS, so this placement is an engineering choice, not a tested fact.
- **Menu links move to a section by script.** A link of the header menu or the footer menu to a section of the same page is handled by `src/scripts/menu.ts`: it puts the section's fragment in the address (once, however often the same link is pressed), moves focus to the section, and scrolls with `window.scrollTo` from where the page is to the section's top less the page's `scroll-padding-top`, gliding unless the visitor asked for reduced motion. The link's own jump was replaced because on an iPhone it went to the top of the page first and came down from there; desktop engines do not show that, so the cause is not established and the script's move is an engineering choice. The section takes `tabindex="-1"` to be focusable and loses it when focus leaves, as [GOV.UK Frontend's `setFocus`](https://github.com/alphagov/govuk-frontend/blob/main/packages/govuk-frontend/src/govuk/common/index.mjs) does; a focused section shows no focus ring, because it is not a control. Without script, and on the 404 page, the links are plain links.
- **A page that opens at a section lands there at once.** The stylesheet glides only while focus is in the page (`html:focus-within { scroll-behavior: smooth; }`, under `prefers-reduced-motion: no-preference`). A page opened at an address with a fragment, such as a menu link of the 404 page, has no focus yet, so it jumps to the section and stays on it while the font loads; a glide that started before the font arrived stopped short of the section in Chromium.
- **The header row wraps rather than shrinking the name.** From 70rem the name never shrinks and stays on one line, and the bar may wrap to the right (`flex-wrap: wrap; justify-content: flex-end`). When the row has no room, which happens only with the login link shown and wider text spacing ([WCAG 1.4.12](https://www.w3.org/WAI/WCAG22/Understanding/text-spacing.html)), the Call, or the menu and the Call, moves to a second row at the right instead of overlapping the name.
- **The header is sticky only from 30rem tall, and not without script.** The [Reflow Understanding document](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html) asks for sticky parts to become static at small sizes, and [technique C34](https://www.w3.org/WAI/WCAG22/Techniques/css/C34) turns stickiness on with a `min-height` media query, so the header sticks only when the viewport is at least 30rem tall. The page's `scroll-padding-top` is the header's height plus the top safe area plus 1rem, so an anchor jump or a focused element never ends under it ([WCAG 2.4.11](https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum.html)). The inline script in `Page.astro` swaps the `no-js` class for `js` before the first paint, as the [GOV.UK page template](https://design-system.service.gov.uk/styles/page-template/) does. Without script the class stays: the menu button is hidden, and below 70rem the links wrap in a row under the name and the header scrolls with the page, so the open links never cover the content.
- **The header Call keeps its number.** Below 37.5rem the header Call shows only the word Call. The number is visually hidden there, not removed, so the link's name is "Call (651) 384-0011" at every width and still begins with its visible word ([WCAG 2.5.3](https://www.w3.org/WAI/WCAG22/Understanding/label-in-name.html)). The menu button's word "Menu" is hidden the same way below 25rem.
- **The photo `img` is absolutely positioned.** The layout sizes each photo's box, by a ratio or by the height of the text beside it, and the image fills the box with `object-fit: cover`. Because the image is out of the flow, a photo never sets its band's height, whatever its own size, and the band keeps the height its text gives it.
- **The one row of makes sets each logo's width.** From 72rem the eight logos are a flex row spread with `justify-content: space-between`, so the gaps between them are equal. A row item is as wide as its content, so a percentage `max-width` on the logo has nothing to resolve against, and the Mercedes-Benz and Volvo files, which carry only a `viewBox`, drew 0 px wide. Each logo is therefore `width: var(--logo-w)` with `object-fit: contain`, which keeps its ratio inside its box limit.
- **`role="list"`.** Safari does not expose a list as a list when its `list-style` is `none`, unless it is inside `nav` ([MDN on `list-style` and accessibility](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/list-style#accessibility)), so the four styled lists outside `nav` (the bays, the makes, the services and the steps) carry `role="list"`, and `.htmlvalidate.json` excludes `list` from html-validate's [`no-redundant-role`](https://html-validate.org/rules/no-redundant-role.html) rule.
- **Whole words in running text.** Line breaking allows a break after a hyphen and an en dash ([Unicode UAX #14](https://www.unicode.org/reports/tr14/)), so `src/components/Words.astro` wraps each hyphenated or dashed word in a span with `white-space: nowrap`. It stays plain inline text, not an inline block, so the sentence remains one run for assistive technology. "Saint Paul" is joined by a no-break space in the data, the state and the ZIP code by a no-break space in the markup, and `timeText` in `src/lib/hours.ts` writes a no-break space before AM or PM (newer ICU data writes a narrow no-break space there; the function makes the output the same on every Node version).
- **The `tel` class and html-validate.** A phone link carries the class `tel`, which keeps the number on one line with `white-space: nowrap`. html-validate's [`tel-non-breaking`](https://html-validate.org/rules/tel-non-breaking.html) rule asks for no-break characters inside the number instead, which would change the link's text, so `.htmlvalidate.json` exempts the class `tel` from the rule.
- **`address` holds only the street address.** The HTML Living Standard allows no heading inside [`address`](https://html.spec.whatwg.org/multipage/sections.html#the-address-element), so the facts are plain blocks and only the street address, the shop's own contact information, is an `address` element, in the Location section and in the footer.
- **The options build.** The tests build the site a second time with both switches on. `test/astro.options.config.mjs` extends the shipped settings with a Vite plugin whose `resolveId` hands `test/fixtures/options.ts` to every import of `src/data/options.ts`, so the shipped settings and the shipped switches stay unchanged, and the test image never reaches `src/` or `dist/`.
