---
name: MSP Fleet Service
description: The website of a fleet repair shop, set on black and white with one red for what you press.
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
---

# Design System: MSP Fleet Service

## Overview

**Creative North Star: "The Shop Floor"**

A normal website for phones and desks, read from top to bottom in the order a visitor expects: a black header with the name, the menu and a red Call; a black opening with the headline, the lede, the hours and the two actions; white sections for the vehicles with their makes and for the services; one steel band for how a job goes; a white section for the location and hours; and a black footer. Nothing about the layout has to be learned. It is the conventional business website, made with care. The portal pages (the customer's receipts, the shop's customer list and one customer, and the two signed-out pages) keep the same header, footer, type and rules, with one white band between them.

Its own idea is the heavy rule things stand on, as vehicles stand on a shop floor. The three vehicle drawings stand on one ground rule, the three services sit under one rule, the four steps run on one track, each fact sits under a short rule, and while there is no photo the headline stands on a white rule across the opening. Structure comes from those rules and from hairlines, never from boxes. The system is flat: no shadows, gradients or cards.

**Key Characteristics:**
- Black and white grounds and one steel band; red only on what you press.
- Archivo variable, one family; display type at 700 and 106 percent width.
- Heavy rules (4px and 3px) and 1px hairlines for structure.
- Line drawings in one stroke, in the ink of their band.
- The makes as an open strip of their own logos, with nothing drawn around them.
- Fluid sizes: every type size is a rem value or a `clamp()` with a rem part, so text grows with browser zoom.

## Colors

Two grounds, black and white, one cool steel band between them, and one red that means "press here".

### Primary
- **Call Red** (`red`): fills the Call buttons (the header Call and the opening's Call), underlines the two fact links (the phone number and the email under Location and hours) and rings the skip link when it has focus. White text on it measures 5.88:1.
- **Pressed Red** (`red-press`): the Call buttons on hover and while pressed. White text on it measures 7.95:1.

### Neutral
- **Shop Black** (`black`): the header, the opening and the footer; every heavy rule on white and steel; the border and text of the dark outline button, and its fill on hover; the step markers; the line drawings and the service icons; the focus ring on light bands; the browser's theme color. On the portal pages, the input borders, the rules above a notice and the receipt list and under the customer table's head, the rule beside a field in error, and the dialog's border.
- **Ink** (`ink`): text on white and on steel, 18.74:1 on white and 16.14:1 on steel. At 99 percent opacity it is the ground of selected text on light bands.
- **White** (`white`): the white bands and text on black; the headline's rule in the opening; the border of the light outline button, and its fill on hover; the focus ring on dark bands; the ground of the skip link. At 99 percent opacity it is the ground of selected text on dark bands.
- **Steel** (`steel`): the How it works band, the one band that is neither black nor white; the ground of the location photo while it loads.
- **Panel** (`panel`): the open phone menu; the ground of the opening photo while it loads.
- **Muted on Dark** (`on-dark-muted`): secondary text on black: the lede, the footer's description, headings and notice, and the customer login link. It measures 10.92:1 on black and 9.32:1 on the panel.
- **Muted on Light** (`on-light-muted`): secondary text on white and steel: the service lines, the fact labels, the after-hours note and the sentence on the 404 page; on the portal pages, the session line, a loading notice, the receipt dates and sizes, field hints, the table's and the details' labels, the help text and the signed-out sentence. It measures 8.48:1 on white and 7.30:1 on steel.
- **Dark Hairline** (`rule-dark`): hairlines on black: under the header, under each link of the phone menu, under the footer's name and description, above the trademark notice, and before the login link in the wide header; the menu button's border at rest.
- **Light Hairline** (`rule-light`): hairlines on white: between the vehicle bays, between the services, and where one white section follows another; on the portal pages, under the session line, between receipt rows, table rows and details, and above the help text.

### Named Rules
**The One Red Rule.** Red fills the Call buttons, underlines the two fact links and rings the focused skip link. Nothing that is not pressed is red: no heading, rule, icon, drawing, ground or text selection. Selected text is the inversion of its band (ink on light bands, white on dark bands, each at 99 percent opacity, because WebKit paints an opaque selection ground translucent). The make logos keep their own colors; they are the makers' marks, shown unaltered.

**The Two Grounds Rule.** Black at the top and at the bottom of the page (the header, the opening, the footer), white between, and one steel band. Never a fourth ground.

## Typography

**Display Font:** Archivo (with Helvetica Neue, Arial, sans-serif)
**Body Font:** Archivo, the same family

**Character:** One variable grotesque, self-hosted from the npm package @fontsource-variable/archivo: the Latin subset, weight 100–900 and width 62–125 percent in one preloaded file, with `font-display: swap`. Display type is bold, a little wide, tight and balanced; running text is plain 400 with open leading (1.55).

### Hierarchy
The frontmatter records each size at its ceiling; the full value is listed here. `font-stretch` is 106% on display type, the brand and the service names from 30rem wide, and 100 percent below.
- **Display** (700, `--h1`: `clamp(2.125rem, 1.45rem + 2.6vw, 3.5rem)`, 1.08, -0.01em, 106 percent wide): the opening headline and the 404 headline.
- **Headline** (700, `--h2`: `clamp(1.75rem, 1.4rem + 1.4vw, 2.625rem)`, 1.08, -0.01em, 106 percent wide): the section headings.
- **Step number** (700, `--step`: `clamp(1.75rem, 1.45rem + 1.2vw, 2.625rem)`, line height 1, 106 percent wide): the numbers of the four steps.
- **Footer name** (700, `--footer-name`: `clamp(1.375rem, 1.1rem + 1.1vw, 2rem)`, 1.08, 106 percent wide): the name in the footer.
- **Title** (`--h3`: `clamp(1.25rem, 1.15rem + 0.4vw, 1.5rem)`): the vehicle names, the "Makes we service" heading and the block headings of the portal pages at 650 (1.2); the service names at 700, 106 percent wide (1.15); the fact values and the receipt titles at 600 (1.3).
- **Brand** (700, `--brand`: `clamp(1.0625rem, 0.98rem + 0.35vw, 1.3125rem)`, 1.1, -0.005em, 106 percent wide): the name in the header. Below 22.5rem wide it takes the Label size.
- **Body Large** (`--text-large`: `clamp(1.125rem, 1.04rem + 0.35vw, 1.3125rem)`): the lede at 400 in Muted on Dark and the 404 sentence at 400 in Muted on Light (1.55); the step sentences at 600 (1.35); the large buttons and the links of the phone menu at 650.
- **Body** (400, `--text`: `clamp(1.0625rem, 1rem + 0.2vw, 1.1875rem)`, 1.55): running text: the service lines, the after-hours note, the footer's description and columns; the opening's hours line at 600 (1.4).
- **Label** (`--text-small`: `1rem`): the buttons at 650 (1.2); the menu links in the wide header at 500; the menu button at 600; the fact labels (1.3) and the footer headings at 700, muted; the field labels at 700 in Ink, and the table's and the details' labels at 700, muted; the field hints at 400, muted.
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

**The two photo slots.** Each slot exists only when a photo is configured; this build has none.
- **Opening, no photo (shipped):** a masthead on black. The headline stands on a 4px white rule that spans the content width. Below 64rem one column follows it: the lede, the hours, the buttons. From 64rem the text is a grid of `minmax(0, 1fr) auto` with a column gap of `clamp(2rem, 4vw, 4.5rem)`: the headline spans both columns on one line, the lede and the hours take the left column under the rule, and the two buttons take the right column, top-aligned with the lede.
- **Opening, with a photo:** the headline has no rule. Below 64rem the photo follows the text at full width, 4:3 below 40rem and 16:9 from 40rem. From 64rem the band has four columns (`1fr`, seven twelfths of the content width, five twelfths of it, `1fr`): the text sits in the second, vertically centered, and the photo fills the third and the fourth to the right edge, as tall as the band and at least 28rem.
- **Location, no photo (shipped):** the four facts span the measure, one column below 40rem and two by two from 40rem, so they read as a spec sheet.
- **Location, with a photo:** below 64rem the photo follows the facts at the content width, 4:3, then 16:9 from 40rem. From 64rem the facts and the photo share `minmax(0, 7fr) minmax(0, 5fr)` with the heading across both, and the photo stretches to the facts' height, at least 20rem.
- **The photo box:** the layout sizes the box (a ratio, or the height of the text beside it); the image inside it is absolutely positioned and covers it (`object-fit: cover`, centered), so a photo never sets its band's height. While it loads, the box shows the Panel (opening) or Steel (location).

## Elevation & Depth

Flat. There are no shadows, gradients, glows or raised surfaces; depth is a ground or a rule. Three things are layered. The header is sticky from 30rem tall, and the page scrolls under it. The open phone menu drops from the header over the page, and the rest of the page dims to 60 percent black; the dim belongs to the header, so a tap on it closes the menu and reaches nothing under it. A confirmation dialog on a portal page opens over the same 60 percent dim, as a modal `dialog`.

### Named Rules
**The Flat Floor Rule.** Things stand on rules and grounds, not in boxes, and nothing casts a shadow. The sticky header, the open menu and a confirmation dialog are the only layers; the dialog is the one box, square, with a 2px black border and no shadow.

## Shapes

- **Corners:** 3px on controls only, the buttons, the menu button and the inputs (`rounded.control`). Everything else is square, the confirmation dialog too.
- **Rules:** 4px black for the vehicles' ground and above the services, beside a field in error, and 4px white under the headline when there is no photo; 3px black for the step track, above each fact, above a notice and the receipt list, and under the customer table's head; 1px hairlines everywhere else. The step markers are 15px black squares set on the track.
- **Line drawings:** the three vehicles are side views facing right, drawn to one scale on one ground line, in black with a 2.25 stroke that does not scale with the drawing (`vector-effect: non-scaling-stroke`), round joins and caps, and no fill.
- **Icons:** the interface icons (phone, pin, clock, person, menu, close) sit on a 24-unit grid with a 2-unit square stroke in `currentColor`, sized 1.25em beside their words. The three service icons (a drop, a wrench, a gauge) sit on the same grid with a 1.6-unit round stroke in black, 2.5rem square. Every drawing and icon is hidden from assistive technology; the words beside it say the same.

## Components

### Header and menu
One black row: the name at the left, then the Main navigation, then the red Call; a Dark Hairline under it.
- **Below 70rem:** the menu button (a 2px Dark Hairline border, 3px corners, the menu icon and the word "Menu"; the border turns white on hover, and the icon becomes a close icon while the menu is open) opens a panel that drops under the bar, full width, on the Panel ground. Each link is a 3.5rem row in Body Large at 650 with a Dark Hairline under it and an underline on hover; without the login link the last row has no hairline, so the panel's own bottom edge is the one line that closes it. When the customer login is configured, its link comes last, in Muted on Dark with the person icon, white and underlined on hover. The page under the panel dims to 60 percent black, and a tap or click on the dim closes the panel. The header Call stays on top and works while the panel is open.
- **From 70rem:** the four links sit inline in Label at 500, with a 2px underline 0.4em below on hover; when the login is configured, its link follows behind a 1px Dark Hairline divider. There is no menu button. The name never shrinks: when the row has no room, which happens only with the login link shown and wider text spacing (WCAG 1.4.12), the Call, or the menu and the Call, moves to a second row at the right.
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
Black. The name (Footer name) and the one-sentence description (Muted on Dark) over a Dark Hairline; then four columns: Address (with Get directions), Contact (the phone and the email), Hours, and the Footer navigation headed Menu. They are one column below 40rem, two from 40rem and four from 64rem, each headed in Label at 700 and Muted on Dark, with underlined text links. The hours sentence is balanced, as in the opening, so no word or two is left alone on its last line. Last comes the trademark notice in Fine and Muted on Dark, at most `64ch` wide (under 80 characters a line), under a Dark Hairline that spans the content width like the one under the name. The bottom padding adds the device's safe area.

### 404
One white band under the same header: the headline "Page not found" in Display, one sentence in Body Large and Muted on Light, and a large dark outline button, "Go to the home page". The header and the footer are the home page's, and their menu links lead to its sections.

### Skip link
"Skip to main content", the first thing on every page, off screen until it has focus; then it shows at the top, at the content's left edge over the name, white with black text, ringed in red 3px wide and 2px outside.

### Portal
The private pages under `/portal/`, `/admin/` and `/signed-out/` (`src/layouts/PrivatePage.astro`, `src/styles/portal.css`). Each is one white band under the home page's header and over its footer, named by its heading in Headline (the section titles' size and weight, 106 percent wide), with the content in the measure. They carry `noindex`. A script fills them; without one, a portal page shows its heading and a notice that the page needs JavaScript, and the customer's page keeps its help text.
- **Session line:** the first line of the band on a signed-in page: "Signed in as …" in Body and Muted on Light, and a dark outline Sign out button at the right edge (under the sentence when the row has no room), over a Light Hairline.
- **Notices:** a status region and an alert region sit empty under the heading from the start, so a screen reader announces what fills them. Loading text is plain Body in Muted on Light. A success, a failure and the JavaScript notice stand on a 3px black rule in Body at 600, at most 48rem wide; red is never used for them. "Try again" follows a failed load as a dark outline button.
- **Receipt rows:** under a 3px black rule, one row per receipt with a Light Hairline under it: the title in Title at 600 and the date and size under it in Muted on Light; the actions (Open and Download as text links, or Open and a dark outline Delete for the shop) follow below 40rem and sit at the right of the row from 40rem. The receipt list and its text are at most 48rem wide. Under the customer's receipts, the help text (the shop's phone as a text link, and how to reset a password) sits in Muted on Light over a Light Hairline: the last receipt's when there are receipts, its own when there are none.
- **Customer table:** the column labels in Label at 700, Muted on Light, over a 3px black rule; rows separated by Light Hairlines; Open, a text link, in the last column, aligned to the end. On a narrow screen the table is the one part that scrolls sideways, inside its own box; the page never does (WCAG 1.4.10).
- **Details:** one customer's company, contact, email, phone and login as label and value pairs between Light Hairlines, the label in Label at 700, Muted on Light, above its value below 40rem and in a 9rem column beside it from 40rem. A long value, such as an email address, breaks inside its column rather than widen the page. The login actions follow in a row of dark outline buttons.
- **Fields:** each field is a visible label in Label at 700 and Ink, an optional hint in Label at 400 and Muted on Light, the error message, then the input. An input is 2.75rem tall and as wide as its form, which is at most 48rem wide like the details and the receipt list, white with a 2px black border and 3px corners, Body text in Ink, and the black focus ring 3px outside (a date input shows it while any of its parts has focus). The file input's own button is set like a dark outline button inside the input's border. An optional field says "(optional)" in its label; no field carries a character limit. A field in error stands on a 4px black rule at its start, its message in Body at 700 in Ink; the first field in error takes focus, and a field that takes focus scrolls into view with its label and message below the sticky header, or 3rem clear of the window's lower edge when it comes from below. The form's button follows 2rem below the last field.
- **Confirmation dialog:** a modal `dialog` at most 32rem wide, white, a 2px black border, square, no shadow, over the 60 percent dim: the question in Body at 600, then the action and Cancel as dark outline buttons. Focus starts on Cancel; Escape closes it.
- **Signed-out pages:** the heading, one sentence in Muted on Light on the page for a login that is turned off, and the two sign-in links as text links, one under the other.
- **Buttons:** the dark outline button of the public page. While its request runs a button is disabled and keeps its rest look, with a progress cursor. A long label wraps inside a 320px column instead of overflowing it.

### Forced colors and print
- **Forced colors:** the rules, the step markers and the step track take the text color (`CanvasText`); the drawings and the service icons stroke in it; the makes strip keeps a white ground with 1rem of padding (`forced-color-adjust: none`), so the dark logos stay visible; a photo gets a `CanvasText` border. Everything else takes the system colors the browser forces. On the portal pages the rules, the hairlines, the input borders, the dialog's border and the focus ring take `CanvasText`.
- **Print:** dark text on white (black, Ink and Muted on Light), with no colored ground. The header is static and uncolored, without its controls; the menu, the header Call, the buttons, the footer menu, the skip link and any photo are left out; the headline's rule prints black and text links print without underlines. The opening's text, the drawings, the makes in their own colors, the services, the steps and the four facts print; each fact stays whole on one page, and no section heading is left alone at the foot of a page. A portal page prints its heading, its receipts or its customers, and one customer's details, all in black: no session line, buttons, forms, dialogs or loading notice; the customer table prints whole, and a receipt row or a detail never breaks across pages.

## Do's and Don'ts

### Do:
- **Do** keep red to what you press: the Call buttons, the fact links' underline and the focused skip link.
- **Do** stand new content on a rule (4px, 3px or a hairline) rather than in a box.
- **Do** size text with the ten type tokens; a new size is a token written as `clamp(rem, rem + vw, rem)` or rem.
- **Do** give every control the three states: hover, keyboard focus with the 3px ring of its band, and press.
- **Do** keep motion under `prefers-reduced-motion: no-preference`.
- **Do** keep the makes as logos, in their own colors, with nothing drawn around them.
- **Do** show a photo only when one is configured.

### Don't:
- **Don't** add shadows, gradients or cards.
- **Don't** add a second family or an italic.
- **Don't** put a placeholder where a photo would go.
- **Don't** add a label above a heading.
- **Don't** add motion that is not a reply to the visitor.
- **Don't** use red for anything that is not pressed.
