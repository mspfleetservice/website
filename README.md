# MSP Fleet Service

The website of MSP Fleet Service, a vehicle repair shop in Bloomington, Minnesota. It is one static page built like a wayfinding sign. A head carries the name and a one-line description, and three full-width rows share the rest of the height: a red Call row, directions to the shop, and email.

The site is built with [Astro](https://docs.astro.build) into plain HTML, one inlined stylesheet, one small inlined script, two font files and a favicon. It loads nothing from another origin.

## Commands

Run these from the project root. They need Node 24 and pnpm 12.15.0, the version the `packageManager` field in `package.json` names.

| Command | What it does |
|---|---|
| `pnpm install` | Installs the exact versions in `pnpm-lock.yaml`. |
| `pnpm dev` | Starts the development server. |
| `pnpm build` | Writes the static site to `dist/`. |
| `pnpm preview` | Serves `dist/` locally on port 4321 (`--port` changes it). With `--background` it keeps running, and `pnpm astro preview stop` stops it. With `--host 0.0.0.0`, other devices on the same network can open it at this computer's network address; it serves only the built files in `dist/`. |
| `pnpm check` | Type-checks the project with `astro check`. |
| `pnpm test` | Runs the Vitest suite, including a test of the built page. |

Every script sets `ASTRO_TELEMETRY_DISABLED=1`, so Astro sends no usage data. Dependencies are pinned to exact versions. `pnpm-workspace.yaml` names the only package allowed to run an install script.

## Where things live

| Path | Holds |
|---|---|
| `astro.config.mjs` | The Astro settings, including `site`, the address the page is published at. |
| `src/data/business.ts` | Every business fact: name, legal name, description, phone, email and address. |
| `src/lib/links.ts` | The `tel:`, `mailto:` and Google Maps directions links. |
| `src/lib/address.ts` | The address on one line. |
| `src/lib/structuredData.ts` | The JSON-LD in the head. |
| `src/scripts/pressed.ts` | The page's one browser script. It lets iOS Safari show the pressed state of the link rows. |
| `src/pages/index.astro` | The page. |
| `src/styles/site.css` | The one stylesheet. |
| `public/favicon.svg` | The favicon: the red arrow on black. |
| `test/` | Unit tests, and a build test that builds the site into a temporary folder and checks the HTML. |
| `.htmlvalidate.json` | The settings for checking `dist/index.html` with [html-validate](https://html-validate.org) (`npx html-validate dist/index.html`). |
| `.github/workflows/deploy.yml` | The workflow that builds the site and publishes it to GitHub Pages. |

### Changing a fact

Edit `src/data/business.ts`. The page, the title, the meta description, the links and the structured data all read from it. `test/single-source.test.ts` fails if the phone number, the email or the street appears anywhere else under `src/` or `public/`. Run `pnpm test` and `pnpm build` after the change.

The legal name is kept in the data file, and the page does not show it.

## The page

- **Head.** The title ("MSP Fleet Service | Vehicle repair in Bloomington, MN"), the meta description, a canonical link to `https://mspfleetservice.com/`, `theme-color` `#0A0A0A`, the favicon, preloads for both font files, and JSON-LD of type `AutoRepair`, following [Google's LocalBusiness documentation](https://developers.google.com/search/docs/appearance/structured-data/local-business). The JSON-LD carries what the page shows, the name, description, phone in E.164 form, email and postal address, and the page's `url`, the same address as the canonical link. Both are built from `site` in `astro.config.mjs`. There is no Open Graph image, and no `geo` or `image` in the JSON-LD.
- **Header.** The `h1` with the name, and the description.
- **Main.** Three rows in this order: Call, address, email. They are the three links, in one `address` element, and the page's only tab stops. Each link's accessible name is its full purpose: "Call (651) 384-0011", "Directions to 7837 12th Ave S, Bloomington, MN 55425" and "Email service@mspfleetservice.com". Visually hidden words supply the "Directions to" and "Email" prefixes. Pictograms and arrows are `aria-hidden`.
- **Links.** The phone is a global `tel:` URI (RFC 3966). The email is a `mailto:` URI with the characters RFC 6068 reserves percent-encoded. Directions open the Google Maps URL `https://www.google.com/maps/dir/?api=1&destination=...` with the address URL-encoded.

## Deployment

The site is published with GitHub Pages from the public repository `mspfleetservice/mspfleetservice.github.io` and served at https://mspfleetservice.com. Every push to the `main` branch runs `.github/workflows/deploy.yml`, the workflow in [Astro's GitHub Pages guide](https://docs.astro.build/en/guides/deploy/github/): `withastro/action` installs the dependencies with the pnpm version in `packageManager`, builds the site and uploads `dist/`, and `actions/deploy-pages` publishes it. The workflow can also be started by hand from the repository's Actions tab.

The custom domain is set in the repository's Pages settings. The project has no `CNAME` file, because GitHub ignores one for a site published by a custom GitHub Actions workflow ([GitHub's custom domain documentation](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/managing-a-custom-domain-for-your-github-pages-site)). The repository is named `<account>.github.io`, so the site sits at the root path and Astro needs no `base`.

The site's source writes the domain once, as `site` in `astro.config.mjs`. The canonical link and the JSON-LD `url` are built from it. `test/page.test.ts` checks both against it, and `test/single-source.test.ts` fails if the site's address appears anywhere under `src/` or `public/`. The email address is at the same domain, so the domain name appears there once more, inside the email in `src/data/business.ts`.

## Design

[DESIGN.md](DESIGN.md) describes the visual system: the inks, the type, the module and grid, the pictograms, the states and the motion. Two engineering choices behind it are explained here, because the code alone does not say why.

- **The Call link and html-validate.** The phone number wraps as a unit and splits only when it alone is wider than its column (below 320px, or at 320px with increased text spacing), so it reflows instead of overflowing. html-validate's `tel-non-breaking` rule asks for a no-break space and a non-breaking hyphen in the number, which would stop that reflow and change the link's text. For that reason `.htmlvalidate.json` exempts the Call link (class `row-call`) from the rule.
- **`src/scripts/pressed.ts`.** The stylesheet turns the tap highlight off and lets the pressed state mark a tap instead. Safari on iOS applies `:active` only to an element that has a touch event listener, so the script sets an empty, passive `touchstart` listener on each link row.
