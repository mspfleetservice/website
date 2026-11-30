---
name: MSP Fleet Service
description: The website and the two apps of a fleet repair shop, set on black and white with one red for what you press.
colors:
  red: "#C8102E"
  red-press: "#A30D25"
  black: "#000000"
  ink: "#111214"
  white: "#FFFFFF"
  steel: "#EDEEF0"
  panel: "#16171A"
  on-dark-muted: "#B9BBBF"
  on-light-muted: "#4A4D53"
  rule-dark: "rgb(255 255 255 / 0.22)"
  rule-light: "rgb(0 0 0 / 0.16)"
typography:
  display:
    fontFamily: "Archivo, Helvetica Neue, Arial, sans-serif"
    fontSize: "3.5rem"
    fontWeight: 700
    lineHeight: 1.08
    letterSpacing: "-0.01em"
    fontVariation: "'wdth' 106"
  headline:
    fontFamily: "Archivo, Helvetica Neue, Arial, sans-serif"
    fontSize: "2.625rem"
    fontWeight: 700
    lineHeight: 1.08
    letterSpacing: "-0.01em"
    fontVariation: "'wdth' 106"
  title:
    fontFamily: "Archivo, Helvetica Neue, Arial, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 650
    lineHeight: 1.2
  body-large:
    fontFamily: "Archivo, Helvetica Neue, Arial, sans-serif"
    fontSize: "1.3125rem"
    fontWeight: 400
    lineHeight: 1.55
  body:
    fontFamily: "Archivo, Helvetica Neue, Arial, sans-serif"
    fontSize: "1.1875rem"
    fontWeight: 400
    lineHeight: 1.55
  label:
    fontFamily: "Archivo, Helvetica Neue, Arial, sans-serif"
    fontSize: "1rem"
    fontWeight: 700
    lineHeight: 1.3
  fine:
    fontFamily: "Archivo, Helvetica Neue, Arial, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.55
rounded:
  control: "3px"
spacing:
  gutter: "3rem"
  measure: "80rem"
  band: "6.5rem"
  header: "4.75rem"
components:
  header:
    backgroundColor: "{colors.black}"
    textColor: "{colors.white}"
    height: "{spacing.header}"
  button-call:
    backgroundColor: "{colors.red}"
    textColor: "{colors.white}"
    rounded: "{rounded.control}"
    padding: "0.75rem 1.375rem"
    height: "3.25rem"
  button-call-hover:
    backgroundColor: "{colors.red-press}"
    textColor: "{colors.white}"
  button-outline-light:
    textColor: "{colors.white}"
    rounded: "{rounded.control}"
    padding: "0.75rem 1.375rem"
  button-outline-dark:
    textColor: "{colors.black}"
    rounded: "{rounded.control}"
    padding: "0.625rem 1.25rem"
  menu-panel:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.white}"
  band:
    backgroundColor: "{colors.white}"
    textColor: "{colors.ink}"
    padding: "{spacing.band} 0"
  band-steel:
    backgroundColor: "{colors.steel}"
    textColor: "{colors.ink}"
  footer:
    backgroundColor: "{colors.black}"
    textColor: "{colors.white}"
  field-input:
    backgroundColor: "{colors.white}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "0.375rem 0.625rem"
    height: "2.75rem"
  confirm-dialog:
    backgroundColor: "{colors.white}"
    textColor: "{colors.ink}"
    padding: "2.25rem"
  app-bar:
    backgroundColor: "{colors.black}"
    textColor: "{colors.white}"
    height: "4rem"
  app-sidebar:
    backgroundColor: "{colors.black}"
    textColor: "{colors.white}"
    width: "16rem"
  app-rail:
    backgroundColor: "{colors.black}"
    textColor: "{colors.white}"
    width: "4rem"
  app-drawer:
    backgroundColor: "{colors.black}"
    textColor: "{colors.white}"
    width: "20rem"
---

# Design System: MSP Fleet Service

The site has two designs, and the `fullSite` switch of `src/data/options.ts` picks the one it publishes. While the switch is off, the site is the one-screen card, whose rules are in **The card** at the end. Everything else here, and the tokens above, is the system of the full site, which the site shows once the switch is on, and of the two apps.

## Overview

**Creative North Star: "The Shop Floor"**

The full site is a normal website for phones and desks, read from top to bottom in the order a visitor expects: a black header with the name, the menu and a red Call; a black opening with the headline, the lede, the hours and the two actions; white sections for the vehicles with their makes and for the services; one steel band for how a job goes; a white section for the location and hours; and a black footer. Nothing about the layout has to be learned. It is the conventional business website, made with care.

The two apps, the customer app with a customer's receipts and the admin app with the shop's customers, are tools rather than pages to read, so they have an application shell of their own instead of the full site's header and footer: a black sidebar at the left with the shop's name, the app's entries and, last, Sign out; a rail of icons on a tablet; a drawer behind a "Menu" button on a phone. Beside it each page is one white band. They keep the full site's type, tokens, buttons, links, rules and focus rings, so the shop looks the same everywhere.

Its own idea is the heavy rule things stand on, as vehicles stand on a shop floor. The three vehicle drawings stand on one ground rule, the three services sit under one rule, the four steps run on one track, each fact sits under a short rule, and while there is no photo the headline stands on a white rule across the opening. Structure comes from those rules and from hairlines, never from boxes. The system is flat: no shadows, gradients or cards.

**Key Characteristics:**
- Black and white grounds and one steel band; red only on what you press.
- Archivo variable, one family; display type at 700 and 106 percent width.
- Heavy rules (4px and 3px) and 1px hairlines for structure.
- Line drawings in one stroke, in the ink of their band.
- The makes as an open strip of their own logos, with nothing drawn around them.
- Fluid sizes: every type size is a rem value or a `clamp()` with a rem part, so text grows with browser zoom.
- In the apps, a black sidebar beside one white band, with the current entry marked by a white rule.

## Colors

Two grounds, black and white, one cool steel band between them, and one red that means "press here".

### Primary
- **Call Red** (`red`): fills the Call buttons (the header Call and the opening's Call), underlines the two fact links (the phone number and the email under Location and hours) and rings the skip link when it has focus. White text on it measures 5.88:1.
- **Pressed Red** (`red-press`): the Call buttons on hover and while pressed. White text on it measures 7.95:1.

### Neutral
- **Shop Black** (`black`): the header, the opening and the footer; every heavy rule on white and steel; the border and text of the dark outline button, and its fill on hover; the step markers; the line drawings and the service icons; the focus ring on light bands; the browser's theme color. In the apps, the bar, the sidebar, the rail's tooltips and the drawer; on their white band, the input borders, the file button's divider, the rules above a notice and the receipt list and under the customer table's head, the rule beside a field in error, and the dialog's border.
- **Ink** (`ink`): text on white and on steel, 18.74:1 on white and 16.14:1 on steel. At 99 percent opacity it is the ground of selected text on light bands.
- **White** (`white`): the white bands and text on black; the headline's rule in the opening; the border of the light outline button, and its fill on hover; the focus ring on dark bands; the ground of the skip link; in the apps, the sidebar's text and the 4px rule beside its current entry. At 99 percent opacity it is the ground of selected text on dark bands.
- **Steel** (`steel`): the How it works band, the one band that is neither black nor white; the ground of the location photo while it loads; the page ground of the sign-in pages in light mode.
- **Panel** (`panel`): the open phone menu; the ground of the opening photo while it loads.
- **Muted on Dark** (`on-dark-muted`): secondary text on black: the lede, the footer's description, headings and notice, and the customer login link. It measures 10.92:1 on black and 9.32:1 on the panel.
- **Muted on Light** (`on-light-muted`): secondary text on white and steel: the service lines, the fact labels, the after-hours note and the sentence on the 404 page; on the apps' white band, a loading notice, the receipt dates and sizes, field hints, the table's and the details' labels, the help text and the sentence of the signed-out, no-access and 404 pages. It measures 8.48:1 on white and 7.30:1 on steel.
- **Dark Hairline** (`rule-dark`): hairlines on black: under the header, under each link of the phone menu, under the footer's name and description, above the trademark notice, and before the login link in the wide header; the menu button's border at rest, and in the apps the border of "Menu" and "Close menu".
- **Light Hairline** (`rule-light`): hairlines on white: between the vehicle bays, between the services, and where one white section follows another; in the apps, between receipt rows, table rows and details, and above the help text.

### Named Rules
**The One Red Rule.** Red fills the Call buttons, underlines the two fact links and rings the focused skip link. Nothing that is not pressed is red: no heading, rule, icon, drawing, ground or text selection. Selected text is the inversion of its band (ink on light bands, white on dark bands, each at 99 percent opacity, because WebKit paints an opaque selection ground translucent). The make logos keep their own colors; they are the makers' marks, shown unaltered.

**The Two Grounds Rule.** Black at the top and at the bottom of the page (the header, the opening, the footer), white between, and one steel band. Never a fourth ground. In the apps the black is the sidebar, or the bar and the drawer on a phone, and the white is the one band beside it; the apps use no steel and no panel. The sign-in pages, which Cognito draws, stand their white form on a steel ground at desktop width; at phone width the form fills the width, so the ground seen is the form's white.

## Typography

**Display Font:** Archivo (with Helvetica Neue, Arial, sans-serif)
**Body Font:** Archivo, the same family

**Character:** One variable grotesque, self-hosted from the npm package @fontsource-variable/archivo: the Latin subset, weight 100–900 and width 62–125 percent in one preloaded file, with `font-display: swap`. Display type is bold, a little wide, tight and balanced; running text is plain 400 with open leading (1.55).

### Hierarchy
The frontmatter records each size at its ceiling; the full value is listed here. `font-stretch` is 106% on display type, the brand and the service names from 30rem wide, and 100 percent below.
- **Display** (700, `--h1`: `clamp(2.125rem, 1.45rem + 2.6vw, 3.5rem)`, 1.08, -0.01em, 106 percent wide): the opening headline and the 404 headline.
- **Headline** (700, `--h2`: `clamp(1.75rem, 1.4rem + 1.4vw, 2.625rem)`, 1.08, -0.01em, 106 percent wide): the section headings, and the heading of every app page.
- **Step number** (700, `--step`: `clamp(1.75rem, 1.45rem + 1.2vw, 2.625rem)`, line height 1, 106 percent wide): the numbers of the four steps.
- **Footer name** (700, `--footer-name`: `clamp(1.375rem, 1.1rem + 1.1vw, 2rem)`, 1.08, 106 percent wide): the name in the footer.
- **Title** (`--h3`: `clamp(1.25rem, 1.15rem + 0.4vw, 1.5rem)`): the vehicle names, the "Makes we service" heading and the block headings of the app pages at 650 (1.2); the service names at 700, 106 percent wide (1.15); the fact values and the receipt titles at 600 (1.3).
- **Brand** (700, `--brand`: `clamp(1.0625rem, 0.98rem + 0.35vw, 1.3125rem)`, 1.1, -0.005em, 106 percent wide): the name in the header. Below 22.5rem wide it takes the Label size. The apps set the shop's name smaller, in Body at 700.
- **Body Large** (`--text-large`: `clamp(1.125rem, 1.04rem + 0.35vw, 1.3125rem)`): the lede at 400 in Muted on Dark and the 404 sentence at 400 in Muted on Light (1.55); the step sentences at 600 (1.35); the large buttons and the links of the phone menu at 650.
- **Body** (400, `--text`: `clamp(1.0625rem, 1rem + 0.2vw, 1.1875rem)`, 1.55): running text: the service lines, the after-hours note, the footer's description and columns; the opening's hours line at 600 (1.4). In the apps: the text of an input (1.4); a notice at 600 and a field's error at 700; the question of a confirmation dialog at 600 (1.45); the shop's name in the bar and atop the sidebar at 700 (1.1), which below 22.5rem takes the Label size in the bar.
- **Label** (`--text-small`: `1rem`): the buttons at 650 (1.2); the menu links in the wide header at 500; the menu button at 600; the fact labels (1.3) and the footer headings at 700, muted; in the apps, the sidebar's entries at 500 and the current entry at 700 (1.3), the rail's tooltips at 600, the session line at 400, the field labels at 700 in Ink, the table's and the details' labels at 700, muted, the field hints at 400, muted, and the file input's button at 650.
- **Fine** (400, `--text-fine`: `0.875rem`, 1.55): the trademark notice in the footer.

Every size is `clamp(rem, rem + vw, rem)` or rem, and every `font-size` names one of these ten tokens, so browser zoom grows all text (WCAG 1.4.4; failure F94: https://www.w3.org/WAI/WCAG22/Techniques/failures/F94).

### Named Rules
**The One Family Rule.** One family, Archivo, at the weights 400, 500, 600, 650 and 700. No italic and no second family.

**The Whole Parts Rule.** A word joined by a hyphen or a dash ("light-duty", "Minneapolis–Saint", "After-hours", "drop-off") never breaks at the join: it is held with `white-space: nowrap` on plain inline text, never an inline block, so the sentence stays one run for assistive technology. A phone number stays on one line; a no-break space joins Saint and Paul, each time and its AM or PM, and the state and its ZIP code; the email offers a line break after the `@`.

## Layout

The content sits in one centered column: the measure (`80rem`, `spacing.measure`) with a side gutter of `clamp(1rem, 4vw, 3rem)` or the device's safe area, whichever is larger (3rem at its ceiling, `spacing.gutter`). Grounds run the full width; content stays in the measure.

**Bands, in order:** the black header; the black opening; the white Vehicles we service band; the white Services band; the steel How it works band; the white Location and hours band; the black footer. A band has `clamp(3.5rem, 2.25rem + 5vw, 6.5rem)` of padding above and below (6.5rem at its ceiling, `spacing.band`). Where one white band follows another, the second gives up its top padding, and its content starts with a Light Hairline across the measure with the band padding under it, so the two read as one white ground divided by a line.

**The header** bar is at least `4rem` tall below 70rem and `4.75rem` from 70rem (`spacing.header`), under the device's top safe area. The page's scroll padding is the header's height plus the top safe area plus 1rem, so an anchor jump or a focused element never ends under it.

**Breakpoints** (in rem, so they follow the text size):
- **22.5rem wide:** below it the brand takes the Label size.
- **25rem wide:** below it the menu button shows its icon only; the word "Menu" is visually hidden, never removed.
- **30rem wide:** from it display type, the brand and the service names are 106 percent wide, and the opening's two buttons sit side by side; below it they stack at full width.
- **30rem tall:** from it the header is sticky; below it the header scrolls with the page.
- **36rem and 72rem wide:** the makes go from two across to four, and from four to one row of eight with equal gaps.
- **37.5rem wide:** from it the header Call shows the phone number beside the word Call.
- **40rem wide:** the facts and the footer columns go two by two; the photo boxes change from 4:3 to 16:9.
- **48rem wide:** the vehicles go from one column to three equal bays.
- **64rem wide:** the services become three plates, the steps four on a track, the opening's text two columns, and the footer four columns; a configured photo moves beside the text.
- **70rem wide:** the menu sits inline in the header, and the header grows to 4.75rem.

**The apps' breakpoints**, also in rem:
- **22.5rem wide:** below it the "Menu" button shows its icon only, and the bar's name takes the Label size.
- **30rem tall:** from it the phone's bar is sticky; below it the bar scrolls with the page.
- **40rem wide:** below it a phone has the bar and the drawer; from it the sidebar is fixed at the left as a rail, the receipt actions sit at the right of their row, and the details set their labels in a column.
- **64rem wide:** from it the rail opens into the 16rem sidebar with the words beside the icons.

An app page's content is the measure inside the white band, beside the rail or the sidebar, which takes `4rem` or `16rem` of the width plus the left safe area. Below 40rem the page's scroll padding is the bar's 4rem plus the top safe area plus 1rem; from 40rem nothing sits above the content, and it is 1rem.

**The two photo slots.** Each slot exists only when a photo is configured; this build has none.
- **Opening, no photo (shipped):** a masthead on black. The headline stands on a 4px white rule that spans the content width. Below 64rem one column follows it: the lede, the hours, the buttons. From 64rem the text is a grid of `minmax(0, 1fr) auto` with a column gap of `clamp(2rem, 4vw, 4.5rem)`: the headline spans both columns on one line, the lede and the hours take the left column under the rule, and the two buttons take the right column, top-aligned with the lede.
- **Opening, with a photo:** the headline has no rule. Below 64rem the photo follows the text at full width, 4:3 below 40rem and 16:9 from 40rem. From 64rem the band has four columns (`1fr`, seven twelfths of the content width, five twelfths of it, `1fr`): the text sits in the second, vertically centered, and the photo fills the third and the fourth to the right edge, as tall as the band and at least 28rem.
- **Location, no photo (shipped):** the four facts span the measure, one column below 40rem and two by two from 40rem, so they read as a data sheet.
- **Location, with a photo:** below 64rem the photo follows the facts at the content width, 4:3, then 16:9 from 40rem. From 64rem the facts and the photo share `minmax(0, 7fr) minmax(0, 5fr)` with the heading across both, and the photo stretches to the facts' height, at least 20rem.
- **The photo box:** the layout sizes the box (a ratio, or the height of the text beside it); the image inside it is absolutely positioned and covers it (`object-fit: cover`, centered), so a photo never sets its band's height. While it loads, the box shows the Panel (opening) or Steel (location).

## Elevation & Depth

Flat. There are no shadows, gradients, glows or raised surfaces; depth is a ground or a rule. On the full site two things are layered. The header is sticky from 30rem tall, and the page scrolls under it. The open phone menu drops from the header over the page, and the rest of the page dims to 60 percent black; the dim belongs to the header, so a tap on it closes the menu and reaches nothing under it.

In the apps: the phone's bar is sticky from 30rem tall, as the full site's header; from 40rem the rail or the sidebar is fixed at the left, and the page scrolls beside it; a rail's tooltip lies over the content next to its entry; the drawer slides over the page from the left, and a confirmation dialog opens over it, each a modal `dialog` over the same 60 percent dim.

### Named Rules
**The Flat Floor Rule.** Things stand on rules and grounds, not in boxes, and nothing casts a shadow. The sticky header and the open menu of the full site, and the bar, the fixed sidebar, the tooltips, the drawer and a confirmation dialog of the apps are the only layers; the dialog is the one box, square, with a 2px black border and no shadow.

## Shapes

- **Corners:** 3px on controls only, the buttons, the menu button and the inputs (`rounded.control`). Everything else is square, the confirmation dialog, the drawer, the sidebar's entries and the tooltips too.
- **Rules:** 4px black for the vehicles' ground and above the services, beside a field in error, and 4px white under the headline when there is no photo and beside the apps' current entry; 3px black for the step track, above each fact, above a notice and the receipt list, and under the customer table's head; 1px hairlines everywhere else. The step markers are 15px black squares set on the track.
- **Line drawings:** the three vehicles are side views facing right, drawn to one scale on one ground line, in black with a 2.25 stroke that does not scale with the drawing (`vector-effect: non-scaling-stroke`), round joins and caps, and no fill.
- **Icons:** the interface icons sit on a 24-unit grid with a 2-unit square stroke in `currentColor`, sized 1.25em beside their words (`src/components/Icon.astro`). Phone, pin, clock, person, menu and close are the full site's own drawings. Receipt, users and log-out, the apps' Receipts, Customers and Sign out, are the path data of the [Lucide](https://lucide.dev/icons/) icons of those names, drawn with the same stroke; Lucide is under the ISC License and its log-out derives from Feather, under the MIT License, and both notices are kept in the component. The three service icons (a drop, a wrench, a gauge) sit on the same grid with a 1.6-unit round stroke in black, 2.5rem square. Every drawing and icon is hidden from assistive technology; the words beside it say the same.

## Components

### Header and menu
One black row: the name at the left, then the Main navigation, then the red Call; a Dark Hairline under it.
- **Below 70rem:** the menu button (a 2px Dark Hairline border, 3px corners, the menu icon and the word "Menu"; the border turns white on hover, and the icon becomes a close icon while the menu is open) opens a panel that drops under the bar, full width, on the Panel ground. Each link is a 3.5rem row in Body Large at 650 with a Dark Hairline under it and an underline on hover; the last row has no hairline, so the panel's own bottom edge is the one line that closes it. The customer login link comes last, in Muted on Dark with the person icon, white and underlined on hover; with the login switched off, Location is the last row. The page under the panel dims to 60 percent black, and a tap or click on the dim closes the panel. The header Call stays on top and works while the panel is open.
- **From 70rem:** the four links sit inline in Label at 500, with a 2px underline 0.4em below on hover; the customer login link follows behind a 1px Dark Hairline divider. There is no menu button. The name never shrinks: when the row has no room, which happens only with the login link shown and wider text spacing (WCAG 1.4.12), the Call, or the menu and the Call, moves to a second row at the right.
- **The header Call:** a red button with the phone icon. It shows the word Call, and the number beside it from 37.5rem; its accessible name holds the number at every width.
- **Without script:** no menu button; below 70rem the links wrap in a row under the name and the header scrolls with the page.
- **Motion:** the panel drops open over 200ms (`clip-path`) under `prefers-reduced-motion: no-preference`, and menu links glide to their section under the same condition, from where the page is; a page that opens at a section lands there at once; with reduced motion the panel appears at once and links jump.

### Buttons
Square controls with 3px corners, weight 650 and a 2px border, the icon and the words 0.625rem apart: 2.75rem tall at the Label size (padding 0.625rem 1.25rem), or 3.25rem tall at Body Large (padding 0.75rem 1.375rem) in the opening and on the 404 page.

| Element | Rest | Hover | Keyboard focus | Press |
|---|---|---|---|---|
| Red button | Call Red, white text | Pressed Red | 3px ring 3px outside, white on dark bands, black on light | Pressed Red, moves down 1px |
| Outline light (on black) | 2px white border, white text | fills white, black text | white ring | the same as hover, down 1px |
| Outline dark (on white) | 2px black border, black text | fills black, white text | black ring | the same, down 1px |
| Menu button | 2px Dark Hairline border | white border | white ring | the system tap highlight on iOS |
| Menu link, wide header | white, no underline | 2px underline 0.4em below | white ring | |
| Menu link, panel | 3.5rem row | underline | white ring | |
| Login link | Muted on Dark | white, underline | white ring | |
| Text links (facts, footer) | 1px underline 0.22em below (facts: 2px red underline) | 2px (facts: 3px) | ring of the band | |
| Skip link | off screen | | on screen, white, with a red ring 2px outside | |

Colors change over 160ms on `cubic-bezier(0.16, 1, 0.3, 1)`. The transitions and the 1px press exist only under `prefers-reduced-motion: no-preference`; with reduced motion the colors change at once. On iOS the press shows the system tap highlight.

### Opening
The black band under the header, named by its headline. The headline in Display; the lede in Body Large, Muted on Dark, at most 32em wide, its lines balanced; the hours line with the clock icon in Body at 600, balanced too, so it breaks after "9:00 PM," when it needs two lines; then the actions: the red Call with the number and "Get directions" as a light outline button, both large. Without a photo it is the masthead of the Layout section; with one, the photo takes the right five twelfths from 64rem and sits under the text below it.

### Vehicle bays
Three bays, each a line drawing standing on its floor, a 4px black rule, with the vehicle name in Title under it. Below 48rem the bays stack, each on its own rule. From 48rem they are three equal bays whose floors join into one continuous rule through the gaps, with Light Hairlines rising between the bays.

### Makes strip
The "Makes we service" heading in Title at 650, then the eight logos as images in an open grid: two across and four from 36rem, each centered in its cell; from 72rem one row of eight spread edge to edge with equal gaps between the logos; with no border, ground, outline or separator around any of them. Each logo keeps its own colors and ratio and is drawn as large as its box allows (`max-width: min(100%, var(--logo-w))`, `max-height: var(--logo-h)`), so emblems, ovals and wordmarks carry about the same weight and each shrinks with its column (in the one row each is as wide as its box limit, `object-fit: contain`):

| Make | Box limit (width, height) |
|---|---|
| Ford | 7.5rem, 2.75rem |
| Chevrolet | 6.5rem, 3.4rem |
| Cadillac | 7.5rem, 3.1rem |
| Mercedes-Benz | 3.75rem, 3.75rem |
| Dodge | 8rem, 1.25rem |
| Ram | 8rem, 0.8rem |
| GMC | 7rem, 1.6rem |
| Volvo | 3.75rem, 3.75rem |

A make without its own limit gets 7rem by 3rem. The alternative text of each logo is the make's name.

### Service plates
Under one 4px black rule. Below 64rem each service is a row: the icon beside the name (Title at 700, 106 percent wide), the line under the name in Body and Muted on Light, at most 26em wide, and a Light Hairline under the row. From 64rem the three are plates side by side, the icon above the name, with Light Hairlines between them and the first plate flush with the measure.

### Steps
On the steel band. Below 64rem each step is a row under a 3px black rule: the number (Step number) in a 2.75rem column and the sentence beside it in Body Large at 600, at most 22em wide. From 64rem the four steps stand in four columns on one 3px track that continues through the gaps, each starting at a 15px black square marker. The numbers are real text, read with their step.

### Facts
Location and hours holds four facts (Address, Hours, Phone, Email), each under a 3px black rule: the label in Label at 700 and Muted on Light, then the value in Title at 600. Under the address sits a dark outline "Get directions" button; under the hours, the after-hours note in Body and Muted on Light. The phone number and the email are text links with a 2px red underline, 3px on hover.

### Footer
Black. The name (Footer name) and the one-sentence description (Muted on Dark) over a Dark Hairline; then four columns: Address (with Get directions), Contact (the phone and the email), Hours, and the Footer navigation headed Menu (the four menu links, then Customer login). They are one column below 40rem, two from 40rem and four from 64rem, each headed in Label at 700 and Muted on Dark, with underlined text links. The hours sentence is balanced, as in the opening, so no word or two is left alone on its last line. Last comes the trademark notice in Fine and Muted on Dark, at most `64ch` wide (under 80 characters a line), under a Dark Hairline that spans the content width like the one under the name. The bottom padding adds the device's safe area.

### 404
One white band under the same header: the headline "Page not found" in Display, one sentence in Body Large and Muted on Light, and a large dark outline button, "Go to the home page". The header and the footer are the home page's, and their menu links lead to its sections.

### Skip link
"Skip to main content", the first thing on every page, off screen until it has focus; then it shows at the top, at the content's left edge over the name, white with black text, ringed in red 3px wide and 2px outside.

### Apps
The pages of the customer app and the admin app (`src/layouts/AppPage.astro`, and `src/styles/app.css`, which loads after `site.css`). They have none of the full site's header, menu, Call button or footer, and carry `noindex`. `app.css` adds no color, shadow, gradient, card, font weight or type size: every value is a token of `site.css`.

#### The app shell
The shell is a left sidebar, because both apps are tools a person comes back to, and a vertical navigation that stays visible suits that ([Nielsen Norman Group, vertical navigation](https://www.nngroup.com/articles/vertical-nav/)). Sign out is always its last entry, at the bottom, by the owner's rule, never a control at the top right.

- **The sidebar** (`nav#app-nav`, the page's one navigation landmark, labelled "MSP Fleet Service customer app" or "MSP Fleet Service admin app"; [WAI-ARIA APG, landmark regions](https://www.w3.org/WAI/ARIA/apg/practices/landmark-regions/)): Shop Black with white text. From the top: the shop's name as a link to the app's root, in Body at 700, 1.25rem above the entries; the entries, 0.25rem apart; and on a signed-in page, at the bottom, the session line "Signed in as …" in Label and then Sign out. The session line and Sign out stay hidden until the API answers who is signed in.
- **The entries:** the customer app has Receipts (the receipt icon) and the help entry "Call (651) 384-0011" (the phone icon, a `tel:` link); the admin app has Customers (the users icon); Sign out has the log-out icon. Each is at least 2.75rem tall, in Label at 500, the icon 0.75rem before the words, with a 4px transparent rule on its start side. A page that is not signed in (a signed-out, no-access or 404 page) shows the name and, in the customer app, the help entry, with no Sign out. The help entry stays in the same place on every page of the customer app ([WCAG 3.2.6](https://www.w3.org/WAI/WCAG22/Understanding/consistent-help.html)).
- **The current entry:** a 4px white rule on its start side and weight 700, so it is never marked by color alone ([WCAG 1.4.1](https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html)). On the app's root the name and the entry are both the current page (`aria-current="page"`); on a page under an entry, one customer, the entry carries `aria-current="true"`, as [GOV.UK's service navigation](https://design-system.service.gov.uk/components/service-navigation/) marks the section a page belongs to. Hover underlines an entry's words; keyboard focus shows the white ring.
- **From 64rem, the sidebar:** fixed at the left, 16rem wide, full height, scrolling on its own when it is taller than the window; the band sits beside it.
- **From 40rem to 64rem, the rail:** fixed at the left, 4rem wide. Each entry is a 3rem square holding its icon; the name shows as the 2rem favicon mark. The words and the session line are visually hidden, never removed, and each entry's `aria-label` is its words, so its name holds while only its icon shows. On hover and keyboard focus the words show as a tooltip: Shop Black, white text in Label at 600, 0.5rem from the entry and centered on it. The gap belongs to the tooltip, so the pointer can move onto it, and Escape hides the tooltips until focus or the pointer reaches another entry ([WCAG 1.4.13](https://www.w3.org/WAI/WCAG22/Understanding/content-on-hover-or-focus.html)).
- **Below 40rem, the bar and the drawer:** a black bar at least 4rem tall holds the "Menu" button at its start and the shop's name, as a top app bar holds its navigation button and the app's name ([Material Design 3, top app bar](https://m3.material.io/components/top-app-bar/guidelines)). "Menu" and "Close menu" wear the full site's menu button: a 2px Dark Hairline border, 3px corners, the icon and the word. "Menu" opens the drawer: a modal `dialog` from the left, `min(20rem, 100% - 3rem)` wide and full height, in Shop Black over the 60 percent dim, with "Close menu" in a 4rem bar at its top and the sidebar under it. Focus starts on "Close menu" and stays inside, and the page behind neither reacts nor scrolls ([WAI-ARIA APG, modal dialog](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/)). Escape, "Close menu", a tap on the dim and a chosen link close it, as a modal navigation drawer closes ([Material Design 3, navigation drawer](https://m3.material.io/components/navigation-drawer/guidelines)), and focus returns to "Menu". Sign out is an action, not a place, so the drawer stays open while it reads "Signing out…"; a failure closes it before the alert shows. Widening the window to 40rem closes it and leaves focus where it was.
- **Without script:** below 40rem there is no bar and no drawer; the sidebar is a plain black list at the top of the page and scrolls with it. From 40rem the rail and the sidebar look the same as with script.
- **Safe areas:** the bar's, the rail's and the sidebar's ground reach under the device's safe areas, and their entries stay inside them ([WebKit, designing websites for iPhone X](https://webkit.org/blog/7929/designing-websites-for-iphone-x/)).
- **Motion:** the drawer slides in over 200ms under `prefers-reduced-motion: no-preference`; with reduced motion it appears at once.

#### The pages
Each page is one white band, named by its heading in Headline, with the content in the measure. Every part under the heading (a list, a form, the details) starts `clamp(2rem, 1.25rem + 3vw, 3.5rem)` below what precedes it, headed in Title at 650, and text, lists and forms are at most 48rem wide.

- **Notices:** a status region and an alert region sit empty under the heading from the start, so a screen reader announces what fills them; an empty one takes no room. Loading text is plain Body in Muted on Light. A success, a failure and the note "This page needs JavaScript. Turn it on, then reload the page." stand on a 3px black rule in Body at 600; red is never used for them. "Try again" follows a failed load as a dark outline button. Without script a page shows its heading and that note, and the customer's page keeps its help text.
- **Empty lists:** one sentence in Body: "No receipts yet. When MSP Fleet Service adds a receipt for your company, it shows up here." or "No customers yet. Add the first one below."
- **Receipt rows:** under a 3px black rule, one row per receipt with a Light Hairline under it: the title in Title at 600 and the date and size under it in Muted on Light; the actions (Open and Download as text links for the customer, or Open as a text link and a dark outline Delete for the shop) follow below 40rem and sit at the right of the row from 40rem.
- **Help text:** under the customer's receipts, the shop's phone as a text link and how to reset a password, in Muted on Light over a Light Hairline: the last receipt's when there are receipts, its own when there are none, so two rules never frame an empty gap.
- **Customer table:** the column labels (Company, Contact, Email, Login, and a visually hidden "Open") in Label at 700, Muted on Light, on one line each, over a 3px black rule; rows separated by Light Hairlines; Open, a text link, in the last column, aligned to the end. On a narrow screen the table is the one part that scrolls sideways, inside its own box; the page never does ([WCAG 1.4.10](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html)).
- **Details:** one customer's company, contact, email, phone and login as label and value pairs between Light Hairlines, the label in Label at 700, Muted on Light, above its value below 40rem and in a 9rem column beside it from 40rem. A long value, such as an email address, breaks inside its column rather than widen the page. "Back to customers" is a text link above them, and the login actions follow in a row of dark outline buttons, 0.75rem apart.
- **Fields:** each field is a visible label in Label at 700 and Ink, an optional hint in Label at 400 and Muted on Light ("PDF, 4 MB or smaller"), the error message, then the input. An input is at least 2.75rem tall and as wide as its form, which is at most 48rem wide like the details and the receipt list, so an input is never as wide as the whole page ([GOV.UK, text input](https://design-system.service.gov.uk/components/text-input/)): white with a 2px black border and 3px corners, Body text in Ink, and the black focus ring 3px outside. A date input shows the ring while any of its parts has focus, because focus sits on its month, day or year, which `:focus-visible` on the input does not reach. The file input's own button is set like a dark outline button at 650 inside the input's border, with a 2px black divider, and inverts on hover. An optional field says "(optional)" in its label; no field carries a character limit. A field in error stands on a 4px black rule at its start with 1rem of padding, and its message, which starts with a visually hidden "Error: ", is in Body at 700 in Ink; the first field in error takes focus ([WCAG 3.3.1](https://www.w3.org/WAI/WCAG22/Understanding/error-identification.html)). A field that takes focus scrolls into view with its label and message below the sticky bar, or 3rem clear of the window's lower edge, where a phone's browser bar may cover it, when it comes from below. The form's button follows 2rem below the last field.
- **Confirmation dialog:** a modal `dialog`, `min(100% - 2 × gutter, 32rem)` wide, white, a 2px black border, square, no shadow, over the 60 percent dim: the question in Body at 600, then the action ("Turn off" or "Delete") and Cancel as dark outline buttons. Focus starts on Cancel, the least destructive choice, as the [APG modal dialog pattern](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/) advises for an action that is hard to undo; Escape closes it.
- **Signed-out, no-access and 404 pages:** the heading ("You are signed out.", or "Sign-in did not finish. Try again." after a failed sign-in; "This login cannot open any receipts." or "This login has no staff access."; "Page not found"), one sentence in Body and Muted on Light where the page has one, then text links one under the other: "Sign in to see your receipts" or "Sign in again", and on a 404 page "Go to your receipts" or "Go to the customer list".
- **Buttons:** the dark outline button of the full site. While its request runs a button is disabled and keeps its rest look, with a progress cursor; Sign out does the same. A long label wraps inside the column instead of overflowing it at 320 CSS pixels wide.

#### The sign-in pages
Both apps sign in on Cognito's managed login pages. Cognito styles them from a settings object and a set of images, not from `site.css`, so they keep Cognito's layout, type, shapes and words, and take the shop's mark and colors ([Cognito, managed login branding editor](https://docs.aws.amazon.com/cognito/latest/developerguide/managed-login-brandingeditor.html)).

- **The mark:** the favicon mark, `public/favicon.svg`, is the form logo above the form and the page's only favicon, the same image in light and dark mode, as on the full site.
- **Light mode,** the mode the pages show: the page ground is Steel, a plain color, so at desktop width the white form stands on it as a white panel does on the full site's steel band, and at phone width the form fills the width; the primary button is Shop Black with white words, at rest, on hover and when pressed; links are Ink; the focus ring is Shop Black, as on a light band.
- **Dark mode,** set to the mirror so the pages are right if they ever follow the browser's preference: a White button with Shop Black words, White links and a White focus ring, as on a dark band, on Cognito's dark page ground.
- **No red:** red stays on the Call buttons, the fact links and the skip link (the One Red Rule), so the sign-in button is black, as the apps' own buttons are.
- **None of Cognito's pictures:** no picture behind the form or inside it, no graphics on the form's steps, no header or footer, and no Cognito favicon: the shop's mark is the one brand image.
- **Everything else** is Cognito's default: the form ground, the dark page ground, the inputs, the secondary buttons, the text and the disabled button.
- **Contrast:** the button words, the links and the page text are at least 4.5:1 against what they sit on, the form and the page ground, and the button and the focus ring at least 3:1, measured by `infra/test/app-template.test.ts` ([WCAG 1.4.3](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html), [WCAG 1.4.11](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html)).

### Forced colors and print
- **Forced colors:** the rules, the step markers and the step track take the text color (`CanvasText`); the drawings and the service icons stroke in it; the makes strip keeps a white ground with 1rem of padding (`forced-color-adjust: none`), so the dark logos stay visible; a photo gets a `CanvasText` border. Everything else takes the system colors the browser forces. In the apps the rules, the hairlines, the input borders, the file button's divider, the dialog's border and the focus ring take `CanvasText`; a sidebar entry that is not current draws its start rule in `Canvas`, so only the current entry shows its rule, and a shown tooltip gets a `CanvasText` border.
- **Print:** dark text on white (black, Ink and Muted on Light), with no colored ground. The header is static and uncolored, without its controls; the menu, the header Call, the buttons, the footer menu, the skip link and any photo are left out; the headline's rule prints black and text links print without underlines. The opening's text, the drawings, the makes in their own colors, the services, the steps and the four facts print; each fact stays whole on one page, and no section heading is left alone at the foot of a page. An app page prints only its white band, across the whole page: its heading, its receipts or its customers, one customer's details and the help text, all in black. The bar, the drawer, the sidebar, the skip link, the buttons, the forms, the dialogs and a loading notice are left out; the customer table prints whole, a receipt row or a detail never breaks across pages, and a block heading is never left alone at the foot of a page.

## Do's and Don'ts

### Do:
- **Do** keep red to what you press: the Call buttons, the fact links' underline and the focused skip link.
- **Do** stand added content on a rule (4px, 3px or a hairline) rather than in a box.
- **Do** size text with the ten type tokens; any other size is a token written as `clamp(rem, rem + vw, rem)` or rem.
- **Do** give every control the three states: hover, keyboard focus with the 3px ring of its band, and press.
- **Do** keep motion under `prefers-reduced-motion: no-preference`.
- **Do** keep the makes as logos, in their own colors, with nothing drawn around them.
- **Do** show a photo only when one is configured.
- **Do** keep Sign out the last entry of the apps' sidebar, and mark the current entry with its white rule and weight, never with color alone.

### Don't:
- **Don't** add shadows, gradients or cards.
- **Don't** add a second family or an italic.
- **Don't** put a placeholder where a photo would go.
- **Don't** add a label above a heading.
- **Don't** add motion that is not a reply to the visitor.
- **Don't** use red for anything that is not pressed.
- **Don't** put the full site's header, menu, Call button or footer on an app page.

## The card

**Creative North Star: "The Terminal Wayfinding Sign"**

The design the site publishes while `fullSite` is off. The page is one satin black sign face: a head with the name as the largest legend and the card's own description under it, then three full-width blades of one height that share the rest of the screen, the red Call blade first, then directions, then email. Each blade is a pictogram tile, a white legend and an arrow at the far end, and pressing it goes where it points. Its source is `src/card/` and its stylesheet `src/card/styles/card.css`; the tokens and components of the full site do not apply to it.

- **Three Inks.** Sign Black `#0A0A0A` is the ground, Legend White `#FFFFFF` every legend and the focus ring, Signal Red `#C8102E` the one color. Anything quieter is white at 72% (the description), 60% (tile outlines) or 24% (the one seam), never a grey or a fourth hue.
- **One Red.** Red fills the Call blade and draws the arrows on the black blades, and nothing else. Selected text is the white inversion, white at 99% under black ink, on every blade.
- **Two Weights.** Hind 600 sets the name and the Call legend, Hind 500 everything else; no third weight, no italic, no second family.
- **Fluid Ceiling.** Every type size is `clamp(floor, rem + vw, ceiling)`, the straight line through its sizes at 390px and 1440px wide, so browser zoom grows the text: the name `clamp(2.6rem, 1.3371rem + 5.181vw, 6rem)`, the Call legend `clamp(1.7rem, 0.894rem + 3.3067vw, 4rem)`, the other legends `clamp(1.16rem, 0.6623rem + 2.0419vw, 2.5rem)`, the description `clamp(1.1rem, 0.8771rem + 0.9143vw, 1.7rem)`.
- **Whole Parts.** The phone number, the street, the city line and the state with its ZIP code each wrap as a unit, and the email breaks only after the "@".
- **One Module.** The tile, `clamp(3rem, 6.4vw, 5.75rem)`, sizes every gap, blade height, padding, corner, arrow and arrow travel. The gutter is `clamp(1.25rem, 3.9vw, 3.5rem)` plus the safe area, content stops widening at the 100rem measure while the fills run edge to edge, and the one width breakpoint shrinks the arrows below 40rem.
- **Flat Face.** No shadows, gradients or cards. Separation is the red blade's own edges and one 1px seam, above the email blade.
- **Its Own Mark.** The favicon is a Signal Red arrow pointing right on a Sign Black square, `public-card/favicon.svg`, the card's own and not the full site's mark; the 404 page uses it too.
- **States.** Hover (on devices with a fine pointer), keyboard focus and press invert the tile and advance the arrow, and keyboard focus draws a 3px white ring 4px inside the blade. The one load animation is the red wipe that fills the Call blade from the left over 700ms; it and every transition run only under `prefers-reduced-motion: no-preference`. In forced colors the blades keep outlines and `LinkText` arrows, and print outlines the Call blade in red instead of filling it.
- **The 404 page.** The same head with the name, then "Page not found" in the Call legend's size and weight with its sentence in the description's style, and one black blade, "Go to the home page", a legend and an arrow with no tile.
